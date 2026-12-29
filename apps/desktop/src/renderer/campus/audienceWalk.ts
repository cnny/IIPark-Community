import { getLanguage, t as tr } from '../state/i18n.js'
import type { EscalationItem, EscalationTone } from '../../shared/company.js'
import { GATE_JUNCTION, OFFICE_JUNCTION, OFFICE_AISLE_U, type CampusCell, type LandmarkPaths } from '../../shared/landmarkPaths.js'
import type { buildPublicWalks, PublicStop } from './publicWalk.js'
import {
  BOSS_GUEST_V, BOSS_SEAT, GATE, SECRETARY_SEAT, SOFA_SEATS, OFFICE_DOOR, STUDIO_SEAT_X, easeSmooth, project
} from './pixels.js'

export interface Visitor {
  botId: string
  taskId: string
  tone: EscalationTone
  kind: EscalationItem['kind']
  seat: number | 'boss'
}

export type WalkPoint = [number, number, number?]
type Point = WalkPoint
type Pod = { roomId: string; u: number; v: number }

function path(points: Point[]) {
  // A stop at the network origin is a valid, stationary segment.
  if (points.length === 1) points = [points[0], points[0]]
  let distance = 0
  return points.map(([x, y, z = 0], i) => {
    if (i) distance += Math.hypot(x - points[i - 1][0], y - points[i - 1][1])
    return { x, y, z, distance }
  })
}

// Routes share the same junction so a visitor can switch destinations without
// walking back to check-in.
const junction = project(...OFFICE_JUNCTION)
// The gate opens onto the cross street, between the second and third rows.
export const CHECK_IN = project(GATE.u, GATE.v)
const entry = project(...GATE_JUNCTION)
const officeEntrance = [OFFICE_DOOR, project(OFFICE_AISLE_U, 28)]
// Both desk routes go through the same door and aisle, then around the desk to the chair.
const officeDesks = {
  boss: [...officeEntrance, project(OFFICE_AISLE_U, 5), project(-36, 5), BOSS_SEAT],
  secretary: [...officeEntrance, project(-8, 28), project(-29, 28), SECRETARY_SEAT]
}
export const OFFICE_DESK_STEPS = officeDesks.boss.length

export function projectRoute(points: CampusCell[], paths?: LandmarkPaths): WalkPoint[] {
  const surface = paths?.surface
  if (!surface) return points.map(([u, v]) => project(u, v))
  if (points.length === 1) {
    const [u, v] = points[0]
    const z = surface.sample(u, v)
    return [[...project(u, v, z), z]]
  }
  const route: WalkPoint[] = []
  for (let i = 1; i < points.length; i++) {
    const span = surface.trace(points[i - 1], points[i])
    for (let k = i === 1 ? 0 : 1; k < span.length; k++) {
      const [u, v, z] = span[k]
      route.push([2 * (u - v), u + v - z, z])
    }
  }
  return route
}

function studioPath({ roomId, u, v }: Pod, paths?: LandmarkPaths, arriving = false): Point[] {
  const dest = paths?.destinations.get(roomId)
  const z = paths?.surface?.height(u, v) ?? 0
  const [x, y] = project(u * 74, v * 74, z)
  const side = dest?.side ?? 1
  const aisle = u * 74 - 37
  const door = project(aisle, v * 74 + 12)
  const direct = arriving && paths?.arrivals.get(roomId)
  const hall = dest?.points ?? paths?.approaches.get(u + ',' + v)
  let approach: Point[]
  if (direct) approach = projectRoute(direct, paths)
  else if (hall) approach = [...(arriving ? [entry] : []), ...projectRoute(hall, paths)]
  else if (arriving) approach = [entry, ...(u ? [project(aisle, GATE.v)] : []), door]
  else approach = [junction, project(-37, 37), ...(u ? [project(aisle, 37)] : []), door]
  return [...approach, [x - side * 63, y - 9, z], [x - side * 39, y - 9, z], [x + side * STUDIO_SEAT_X, y - 9, z]]
}

function officePath(inside: Point[], paths?: LandmarkPaths, arriving = false): Point[] {
  const office = paths?.destinations.get('boss')
  const { x, y, side } = office ?? { x: 0, y: 0, side: 1 }
  const direct = arriving && paths?.arrivals.get('boss')
  const hall = direct ? projectRoute(direct, paths)
    : office ? [...(arriving ? [entry] : []), ...projectRoute(office.points, paths)]
    : [arriving ? entry : junction, project(-37, 37), project(OFFICE_AISLE_U, 37)]
  for (const [dx, dy] of inside) hall.push([x + side * dx, y + dy, office?.z])
  return hall
}

export function sample(route: ReturnType<typeof path>, distance: number, sign: number) {
  let i = 1
  while (i < route.length - 1 && route[i].distance < distance) i++
  const b = route[i]
  const a = route[i - 1]
  const t = b.distance === a.distance ? 1 : (distance - a.distance) / (b.distance - a.distance)
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
    dir: (b.x - a.x) * sign < 0 ? -1 : 1
  }
}

export function arrivalRoute(destination: 'boss' | 'secretary' | Pod, paths?: LandmarkPaths) {
  const route = typeof destination === 'string' ? officePath(officeDesks[destination], paths, true) : studioPath(destination, paths, true)
  return path([CHECK_IN, ...route])
}

// Leave the room along its own entrance and turn at the last shared road
// corner. A remote office must not force every walk to pass through [0,0].
function fromOffice(destination: Point[], paths?: LandmarkPaths) {
  const home = officePath(officeDesks.boss, paths)
  let fork = 0
  while (fork + 1 < home.length - OFFICE_DESK_STEPS && fork + 1 < destination.length &&
    home[fork + 1][0] === destination[fork + 1][0] &&
    home[fork + 1][1] === destination[fork + 1][1] &&
    (home[fork + 1][2] ?? 0) === (destination[fork + 1][2] ?? 0)) fork++
  return path([...home.slice(fork).reverse(), ...destination.slice(fork + 1)])
}

function studioGuestPath({ roomId, u, v }: Pod, paths?: LandmarkPaths): Point[] {
  const hall = studioPath({ roomId, u, v }, paths).slice(0, -2)
  const z = paths?.surface?.height(u, v) ?? 0
  const [x, y] = project(u * 74, v * 74, z)
  const side = paths?.destinations.get(roomId)?.side ?? 1
  return [...hall, [x - side * 48, y - 2, z]]
}

export function bossRoute(roomId: string, u: number, v: number, paths?: LandmarkPaths) {
  const points = fromOffice(studioGuestPath({ roomId, u, v }, paths), paths)
  return { roomId, points, length: points.at(-1)!.distance }
}

type Route = ReturnType<typeof bossRoute> & { publicStop?: PublicStop; entryDistance?: number }
export interface BossWalk {
  route?: Route
  target?: Route
  distance: number
}

// A road switch does not move a person. Re-anchor the journey at their
// current position on the new network. Someone still on a closed segment
// retraces the old path to the last shared turn through commonDistance.
export function rejoinNetwork<R extends Route>(
  walk: { route?: R; target?: R; distance: number }, target: R | undefined,
  routeAt: (position: { x: number; y: number; z: number }) => PublicStop | undefined,
  toRoute: (stop: PublicStop) => R
) {
  const route = walk.route
  if (!route) return
  if (target && walk.distance === route.length && target.roomId === route.roomId) {
    const a = route.points.at(-1)!, b = target.points.at(-1)!
    if (a.x === b.x && a.y === b.y && a.z === b.z) {
      walk.route = walk.target = target
      walk.distance = target.length
      return
    }
  }
  const stop = routeAt(sample(route.points, walk.distance, 1))
  if (stop) {
    walk.route = toRoute(stop)
    walk.distance = walk.route.length
  }
  walk.target = target
}

// On departure the indoor points are reversed, ending at the door before the landing.
const officeLanding = OFFICE_DESK_STEPS
const WALK_SPEED = 92

export function publicBoss(stop: PublicStop, paths?: LandmarkPaths): Route {
  const points = fromOffice(stop.points, paths)
  return { roomId: stop.landmarkId ?? 'public', points, length: points.at(-1)!.distance, publicStop: stop }
}

type Park = ReturnType<typeof buildPublicWalks>
type WalkProgram = { readonly paused: boolean; pick(x: number, y: number): string | undefined }

export function pickCampusEntity<P extends WalkProgram>(program: P | undefined, x: number, y: number) {
  if (!program || program.paused) return null
  const id = program.pick(x, y)
  return id ? { type: 'entity' as const, program, id, x, y } : null
}

// Both the live canvas and a play session resolve a tap on the same roads.
// Elevated landmarks and entrances keep their normal walk-to-door behavior.
export function pickCampusWalk<P extends WalkProgram>(program: P | undefined, park: Park,
  x: number, y: number, landmarkId?: string, pixelX = x, pixelY = y) {
  const stop = program?.paused ? undefined : park.pick(x, y, landmarkId)
  if (!landmarkId && !stop?.landmarkId) {
    const hit = pickCampusEntity(program, pixelX, pixelY)
    if (hit) return hit
  }
  return { type: 'walk' as const, stop }
}

export function reroutePublicStop(previous: PublicStop, park: Park, paths?: LandmarkPaths) {
  const stop = previous.landmarkId ? park.pick(previous.x, previous.y, previous.landmarkId) : park.routeAt(previous)
  return stop && { stop, route: publicBoss(stop, paths) }
}

export function bossSpaceRoute(roomId: string, entrance: PublicStop, standing: Point, paths?: LandmarkPaths): Route {
  const points = fromOffice([...entrance.points, standing], paths)
  // The public route ends exactly at the threshold. Only the last leg is indoors.
  return { roomId, points, length: points.at(-1)!.distance, entryDistance: points.at(-2)!.distance }
}

// Splice an unobstructed shortcut onto the far end of the new route. Walking
// back along this last segment reaches the destination from the current pose,
// without first returning to the common junction.
function shortcut<R extends Route>(walk: { route?: R; distance: number }, target: R) {
  const stop = target.publicStop
  if (!stop || !walk.route?.publicStop) return
  const { x, y, z } = sample(walk.route.points, walk.distance, 1)
  if (!stop.clearFrom(x, y, z)) return
  const length = target.length + Math.hypot(x - stop.x, y - stop.y)
  walk.route = length === target.length ? target : {
    ...target, length, points: [...target.points, { x, y, z, distance: length }]
  }
  walk.distance = length
}

// Two studios can share part of one straight aisle. Turn at its nearer
// doorway, even when the user changes the destination halfway down it.
function commonDistance(a: Route, b: Route) {
  for (let i = 1; i < a.points.length && i < b.points.length; i++) {
    const p = a.points[i - 1], end = a.points[i], next = b.points[i]
    if (end.x === next.x && end.y === next.y && end.z === next.z) continue
    const dx = end.x - p.x, dy = end.y - p.y
    const nx = next.x - p.x, ny = next.y - p.y
    const dz = end.z - p.z, nz = next.z - p.z
    return dx * ny === dy * nx && dx * nz === dz * nx && dy * nz === dz * ny && dx * nx + dy * ny > 0
      ? Math.min(end.distance, next.distance) : p.distance
  }
  return Math.min(a.length, b.length)
}

// The final segment can be paced to an arrival. A fork is not a destination.
export type TravelStep = number | ((remainingSeconds: number) => number)

export function advanceBoss(walk: BossWalk, target: Route | undefined, dt: TravelStep, reduced: boolean) {
  // Reduced motion skips animation, but public walks still traverse the
  // resolved route, including a shortcut or a return to a shared junction.
  const instantWalk = reduced && !!target?.publicStop
  if ((reduced && !instantWalk) || !walk.route) {
    walk.route = target
    walk.distance = reduced && !instantWalk && target ? target.length : 0
  }
  if (target && (!reduced || instantWalk) && walk.route && walk.target !== target && walk.distance >= walk.route.points[officeLanding].distance) {
    shortcut(walk, target)
  }
  walk.target = target
  if (!walk.route) return
  let goal = 0
  let firstLeg: { points: Route['points']; fromDistance: number; distance: number } | undefined
  if (target) {
    const fork = walk.route === target ? target.length : commonDistance(walk.route, target)
    if (instantWalk && walk.distance > fork) {
      firstLeg = { points: walk.route.points, fromDistance: walk.distance, distance: fork }
      walk.distance = fork
    }
    if (walk.distance <= fork) walk.route = target
    goal = walk.route === target ? target.length : fork
  }
  const { points, length, roomId, publicStop } = walk.route
  const landing = points[officeLanding].distance
  const entry = walk.route.entryDistance ?? (publicStop ? length : points.at(-3)!.distance)
  const door = points.at(-2)!.distance
  const delta = goal - walk.distance
  const returning = delta < 0
  const inHall = walk.distance > landing && walk.distance < entry
  // A public shortcut is sampled backwards even while heading to a new stop.
  const speed = returning && !target?.publicStop ? WALK_SPEED
    : publicStop && walk.distance >= landing ? Math.max(175, Math.min((length - landing) / 2.5, Math.abs(delta) * 2))
    : inHall ? Math.max(145, (entry - landing) / 1.7) : 103
  const step = instantWalk ? Infinity
    : speed * (typeof dt === 'number' ? dt : dt(!target || walk.route === target ? Math.abs(delta) / speed : Infinity))
  // Distances refer to the resolved route, including any shortcut taken this frame.
  const fromDistance = walk.distance
  walk.distance = Math.abs(delta) <= step ? goal : walk.distance + Math.sign(delta) * step
  if (!target && !walk.distance) {
    walk.route = undefined
    return
  }

  const distance = walk.distance
  return {
    ...sample(points, distance, returning ? -1 : 1),
    roomId, distance, fromDistance, firstLeg, returning,
    public: !!publicStop,
    arrived: walk.route === target && distance === length,
    remaining: length - distance,
    behindDesk: distance <= points[1].distance,
    atOffice: distance <= landing,
    inStudio: !publicStop && distance >= entry,
    insideDoor: !publicStop && distance >= door,
    door: publicStop || length === door ? 0 : distance < door ? easeSmooth(1 - (door - distance) / 36) : easeSmooth((length - distance) / (length - door)),
    officeDoor: easeSmooth(1 - Math.abs(distance - points[officeLanding - 1].distance) / 32)
  }
}

// Every employee has one path from the central junction to a seat. Switching
// rooms mid-walk turns at the shared aisle, just as a boss changing studios does.
type VisitRoute = Route & {
  label?: string
  officeDoor?: { approach: number; distance: number }
  kind: 'studio' | 'dispatch' | 'reception' | 'meeting' | 'activity' | 'office' | 'sofa' | 'service' | 'public'
}

function visitRoute(kind: VisitRoute['kind'], roomId: string, points: Route['points']): VisitRoute {
  return { kind, roomId, points, length: points.at(-1)!.distance }
}

export function publicVisit(stop: PublicStop): VisitRoute {
  return { ...visitRoute('public', stop.landmarkId ?? 'public', path(stop.points)), publicStop: stop }
}

export function activityRoute(roomId: string, entrance: PublicStop, label: string) {
  const inside: Point = entrance.inside ?? [entrance.x, entrance.y, entrance.z]
  return { ...visitRoute('activity', roomId, path([...entrance.points, inside])), label }
}

function officeVisit(kind: 'reception' | 'office' | 'sofa', roomId: string, inside: Point[], paths?: LandmarkPaths) {
  const route = visitRoute(kind, roomId, path(officePath(inside, paths)))
  const door = route.points.length - inside.length
  route.officeDoor = {
    approach: route.points[door - 1].distance,
    distance: route.points[door].distance
  }
  return route
}

export function deskRoute(pod?: Pod, paths?: LandmarkPaths) {
  if (!pod) return officeVisit('reception', 'secretary', officeDesks.secretary, paths)
  return visitRoute('studio', pod.roomId, path(studioPath(pod, paths)))
}

export function dispatchRoute(pod: Pod, paths?: LandmarkPaths) {
  return visitRoute('dispatch', pod.roomId, path(studioGuestPath(pod, paths)))
}

export function interviewRoute(paths?: LandmarkPaths) {
  // Take the public entrance, then stop on the visitor's side of the secretary's desk.
  return officeVisit('office', 'interview', [
    ...officeEntrance, project(OFFICE_AISLE_U, 14), project(-6, 14)
  ], paths)
}

export function meetingRoute(pod: Pod & { x: number; y: number }, seat: Point | undefined, paths?: LandmarkPaths) {
  const points = studioPath(pod, paths).slice(0, -2)
  // Off-screen attendees enter through the same door without occupying a chair.
  if (!seat) return visitRoute('meeting', pod.roomId, path(points))
  const [x, y] = seat
  const facing = paths?.destinations.get(pod.roomId)?.side ?? 1
  const z = paths?.surface?.height(pod.u, pod.v)
  // Enter by the aisle, then take the near or far side of the table.
  const side = y < 0 ? -15 : 24
  points.push([pod.x - facing * 51, pod.y + side, z])
  if (x > 40) points.push([pod.x + facing * 38, pod.y + side, z])
  points.push([pod.x + facing * x, pod.y + y, z])
  return visitRoute('meeting', pod.roomId, path(points))
}

export function bossMeetingRoute(seat: ReturnType<typeof meetingRoute>, paths?: LandmarkPaths): Route {
  const points = fromOffice(seat.points.map(({ x, y, z }): Point => [x, y, z]), paths)
  return { roomId: seat.roomId, points, length: points.at(-1)!.distance }
}

export function landmarkRoute(roomId: string, paths: LandmarkPaths, edgeIndex = 0) {
  const stop = paths.edges.get(roomId)![edgeIndex]
  return visitRoute('meeting', roomId, path(projectRoute(stop.points, paths)))
}

// The fixed station is outside the regular door graph. Follow the two
// rear edges from the current network origin to its inner landing, projected
// onto the active terrain surface so the worker follows slopes instead of clipping.
export function facilityRoute(site: { x: number; y: number; z?: number }, paths?: LandmarkPaths) {
  const edge = GATE_JUNCTION[0]
  const groundWaypoints: CampusCell[] = [
    paths?.access ? GATE_JUNCTION : OFFICE_JUNCTION,
    [edge, edge],
    [GATE.v, edge]
  ]
  const projected = projectRoute(groundWaypoints, paths)
  const landingX = site.x - 42, landingY = site.y + 21
  const landingZ = site.z ?? projected.at(-1)?.[2] ?? 0
  return visitRoute('meeting', 'deck:power', path([...projected, [landingX, landingY, landingZ]]))
}

export function gateApproach(authored = false) {
  return visitRoute('service', 'gate', path(authored ? [entry] : [junction, entry]))
}

export function audienceRoute(seat: Visitor['seat'], paths?: LandmarkPaths): VisitRoute {
  // A single aisle separates the sofa from the desk. A seated visitor can
  // turn straight into the aisle without going back to the entrance.
  const across = seat === 'boss'
  const v = across ? BOSS_GUEST_V : SOFA_SEATS[seat]
  const inside = [...officeEntrance, project(OFFICE_AISLE_U, v), project(across ? 2 : 23, v)]
  return officeVisit(across ? 'office' : 'sofa', across ? 'boss' : 'sofa-' + seat, inside, paths)
}

export function startVisit(home: VisitRoute) {
  return { route: home, target: home, distance: home.length, speed: 0 }
}

export function advanceVisit(
  walk: ReturnType<typeof startVisit>,
  destination: VisitRoute,
  dt: TravelStep,
  reducedMotion: boolean,
  receivingBoss = false
) {
  const last = walk.target
  const previousSeat = last.points.at(-1)!
  const nextSeat = destination.points.at(-1)!
  if (last.kind !== destination.kind || last.roomId !== destination.roomId || previousSeat.x !== nextSeat.x || previousSeat.y !== nextSeat.y) {
    if (!reducedMotion) shortcut(walk, destination)
    const fork = commonDistance(walk.route, destination)
    const remaining = walk.distance + destination.length - 2 * Math.min(walk.distance, fork)
    const toMeeting = destination.kind === 'meeting' || walk.route.kind === 'meeting' ||
      destination.kind === 'activity' || walk.route.kind === 'activity'
    const strolling = destination.kind === 'public' ||
      (last.kind === 'public' && (destination.kind === 'studio' || destination.kind === 'reception'))
    if (toMeeting || receivingBoss) walk.speed = Math.max(135, remaining / 1.35)
    else if (destination.kind === 'dispatch' || walk.route.kind === 'dispatch') walk.speed = Math.max(112, remaining / 4)
    else if (strolling) walk.speed = WALK_SPEED
    else walk.speed = walk.route.kind === 'public' ? Math.max(135, remaining / 1.8) : 0
    walk.target = destination
  }
  const target = walk.target
  const fork = walk.route === target ? target.length : commonDistance(walk.route, target)
  if (walk.distance <= fork || reducedMotion) walk.route = target
  const { kind, points, length } = walk.route
  const delta = (walk.route === target ? target.length : fork) - walk.distance
  const speed = walk.speed || (length - walk.distance < 92 ? 76 : Math.max(108, length / 5))
  const step = typeof dt === 'number' ? dt : dt(walk.route === target ? Math.abs(delta) / speed : Infinity)
  walk.distance += reducedMotion ? delta : Math.sign(delta) * Math.min(Math.abs(delta), speed * step)
  const distance = walk.distance
  const officeDoor = walk.route.officeDoor
  const atOffice = officeDoor !== undefined && distance >= officeDoor.approach
  const arrived = walk.route === target && distance === length
  if (arrived && (kind === 'studio' || kind === 'reception')) return
  // A guest stops in front of the desk, one path segment before the employee's seat.
  const doorIndex = kind === 'dispatch' ? -2 : -3
  const door = points.at(doorIndex)?.distance ?? 0
  const atStudio = kind === 'studio' || kind === 'dispatch'
  const arrow = getLanguage().dir === 'rtl' ? '← ' : '→ '
  const returning = target.kind === 'studio' || target.kind === 'reception'
  return {
    ...sample(points, distance, Math.sign(delta)),
    arrived,
    public: target.kind === 'public',
    behindDesk: (kind === 'studio' || kind === 'reception') && distance >= points.at(-2)!.distance,
    inStudio: atStudio && distance >= points.at(doorIndex - 1)!.distance,
    atOffice,
    onSofa: arrived && kind === 'sofa',
    scale: kind === 'sofa' ? 0.91 - 0.17 * easeSmooth(1 - (length - distance) / 65) : 0.91,
    door: atStudio ? easeSmooth(1 - Math.abs(distance - door) / 31) : 0,
    officeDoor: officeDoor ? easeSmooth(1 - Math.abs(distance - officeDoor.distance) / 32) : 0,
    label: target.kind === 'dispatch' ? arrived ? tr('campus.dispatch') : arrow + tr('app.studio')
      : receivingBoss ? arrow + tr('app.studio') : returning ? tr('campus.desk') : target.kind === 'public' ? tr('campus.walk') : arrived ? (kind === 'office' ? tr('campus.receiving') : tr('campus.waiting'))
      : target.officeDoor !== undefined ? arrow + tr('app.office') : target.kind === 'activity' ? target.label ?? arrow + tr('campus.activity')
      : target.kind === 'meeting' ? arrow + tr('campus.meetingRoom') : arrow + tr('campus.entrance')
  }
}
