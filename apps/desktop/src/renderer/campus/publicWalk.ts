import { buildLandmarkPaths, CAMPUS_SIZE, type CampusCell, type LandmarkPaths, type PathRoom } from '../../shared/landmarkPaths.js'
import { projectRoute, type WalkPoint } from './audienceWalk.js'
import { project } from './pixels.js'
import { behindLandmark } from './edition-visibility.js'

export { publicBoss, publicVisit } from './audienceWalk.js'

type Point = [number, number]
type Position = { x: number; y: number; z?: number }
type Landmark = { roomId: string; u: number; v: number; cells: CampusCell[] }
export interface PublicStop {
  x: number
  y: number
  landmarkId?: string
  inside?: WalkPoint
  z?: number
  points: WalkPoint[]
  clearFrom: (x: number, y: number, z: number) => boolean
}

const step = 74
const half = step / 2
const ground = (x: number, y: number): Point => [(y + x / 2) / 2, (y - x / 2) / 2]

export function buildPublicWalks(rooms: readonly PathRoom[], landmarks: Landmark[], paths?: LandmarkPaths, size = CAMPUS_SIZE) {
  // Use the same reachable corners even on a small campus whose original
  // pavement is drawn without a landmark network.
  const network = paths ?? buildLandmarkPaths(landmarks, rooms, true, undefined, undefined, size)!
  const { surface, access } = network
  const occupied = new Map<string, string>()
  for (const { roomId, u, v, cells } of rooms) {
    for (const cell of cells ?? [[u, v]]) occupied.set(String(cell), roomId)
  }
  for (const site of landmarks) for (const cell of site.cells) occupied.set(String(cell), site.roomId)

  // Test each section between grid crossings. Public paths may follow an edge
  // between two buildings, but never a seam inside the same building.
  function clear(a: number, b: number, u: number, v: number, flatZ?: number) {
    if (access && !access.clear([a, b], [u, v])) return false
    if (surface?.trace([a, b], [u, v]).some(([x, y, z]) =>
      surface.impassable(x, y) || (flatZ !== undefined && z !== flatZ))) return false
    const cuts = [0, 1]
    for (let i = 1; i < size; i++) {
      const line = step * i - half
      const tu = (line - a) / (u - a)
      const tv = (line - b) / (v - b)
      if (tu > 0 && tu < 1) cuts.push(tu)
      if (tv > 0 && tv < 1) cuts.push(tv)
    }
    cuts.sort((p, q) => p - q)
    for (let i = 1; i < cuts.length; i++) {
      if (cuts[i] - cuts[i - 1] < 1e-8) continue
      const t = (cuts[i] + cuts[i - 1]) / 2
      const x = (a + t * (u - a) + half) / step
      const y = (b + t * (v - b) + half) / step
      const col = Math.floor(x + 1e-8), row = Math.floor(y + 1e-8)
      const owner = occupied.get(col + ',' + row)
      if (!owner) continue
      if (Math.abs(x - col) < 1e-8 && owner !== occupied.get((col - 1) + ',' + row)) continue
      if (Math.abs(y - row) < 1e-8 && owner !== occupied.get(col + ',' + (row - 1))) continue
      return false
    }
    return true
  }

  const stop = (points: Point[], landmarkId?: string): PublicStop => {
    const route = projectRoute(points, network)
    const [u, v] = points.at(-1)!
    const [x, y, z = 0] = route.at(-1)!
    return { x, y, z, landmarkId, points: route,
      clearFrom: (sx, sy, sz) => {
        const start = ground(sx, sy + sz)
        // Shortcuts are straight in screen space. A slope must be sampled
        // along the normal route instead of skipping a rise or a hollow.
        if (surface && sz !== z) return false
        return clear(...start, u, v, z)
      } }
  }
  const stops = network.roadStops.map(points => stop(points))
    .filter(p => !landmarks.some(site => behindLandmark(site, p.x, p.y, p.z)))
  const entrances = new Map<string, PublicStop[]>()
  for (const site of landmarks) {
    const edges = network.edges.get(site.roomId) ?? []
    const doors = edges.map(edge => {
      const door = stop(edge.points, site.roomId)
      // Step across this edge towards its actual cell, including on a rear
      // entrance or an inside corner of a nonrectangular footprint.
      const cell = site.cells.find(([u, v]) => Math.abs(u * step - edge.u) + Math.abs(v * step - edge.v) === half)
      if (cell) {
        const [x, y] = project(cell[0] * step, cell[1] * step, door.z)
        door.inside = [door.x + (x - door.x) / 4, door.y + (y - door.y) / 4, door.z]
      }
      return door
    })
    entrances.set(site.roomId, doors)
    // Occlusion affects where idle walkers linger, never whether a door works.
    stops.push(...doors.filter(p => !behindLandmark(site, p.x, p.y, p.z)))
  }

  // On a building stay on the requested edge. On open ground any
  // reachable entry can serve as the last turn.
  function approach(i: number, j: number, u: number, v: number, room: boolean) {
    if (access) {
      const points = access.route([u, v])
      return points && stop(points)
    }
    let best: Point[] | undefined
    let distance = Infinity
    if (surface?.impassable(u, v)) return
    for (const { points, distance: cost } of network.entries[i][j]) {
      if (!points.length) continue
      const [a, b] = points.at(-1)!
      if (room && !(a === u && Math.abs(a - i * step) === half) &&
          !(b === v && Math.abs(b - j * step) === half)) continue
      const length = cost + Math.hypot(a - u, b - v) + (surface?.climb([a, b], [u, v]) ?? 0)
      if (length >= distance) continue
      distance = length
      best = a === u && b === v ? points : [...points, [u, v]]
    }
    if (best && best.length > 1) return stop(best)
  }

  // Let idle walkers linger near visible buildings rather than wandering
  // to distant empty plots outside the normal overview.
  for (const { roomId, u, v, cells } of rooms) {
    const perimeter: PublicStop[] = []
    for (const [a, b] of cells ?? [[u, v]]) {
      for (const [du, dv] of [[half, 0], [0, half]]) {
        const i = a + du / half, j = b + dv / half
        const adjacent = i + ',' + j
        if (occupied.get(adjacent) === roomId) continue
        const open = i < size && j < size && !occupied.has(adjacent) && (surface || !network.blocked.has(adjacent))
        const p = open
          ? approach(i, j, step * a + du + 17, step * b + dv + 17, false)
          : approach(a, b, step * a + du, step * b + dv, true)
        if (p && !landmarks.some(site => behindLandmark(site, p.x, p.y, p.z))) perimeter.push(p)
      }
    }
    // A tap anywhere on a multi-cell floor resolves to the building's
    // perimeter, never to an internal seam between two of its cells.
    if (cells && cells.length > 1) entrances.set(roomId, perimeter)
    stops.push(...perimeter)
  }

  function nearest(id: string, x: number, y: number) {
    const distance = (p: PublicStop) => Math.hypot(p.x - x, p.y - y)
    return entrances.get(id)?.reduce<PublicStop | undefined>((p, q) => !p || distance(q) < distance(p) ? q : p, undefined)
  }

  function routeAt({ x, y, z = 0 }: Position) {
    const points = access?.route(ground(x, y + z))
    return points && stop(points)
  }

  function pick(x: number, y: number, landmarkId?: string) {
    // An elevated hotspot can project outside the ground footprint.
    if (landmarkId) return nearest(landmarkId, x, y)
    const hit = surface ? surface.pick(x, y) : ground(x, y)
    if (!hit) return
    const [u, v] = hit
    if (Math.min(u, v) < -half || Math.max(u, v) > size * step - half) return
    const i = Math.min(size - 1, Math.round(u / step))
    const j = Math.min(size - 1, Math.round(v / step))
    const key = i + ',' + j
    // A building may have no room for a door on its default side while
    // the open plot remains reachable from another side.
    if (!access && !surface && network.blocked.has(key)) return
    const id = occupied.get(key)
    if (access) {
      const points = access.route([u, v])
      if (points) return stop(points)
      // A room tap goes to its actual door, never to an unplanned side.
      if (!id) return
      const door = network.destinations.get(id)
      return door ? stop(door.points) : nearest(id, x, y)
    }
    if (!id) return approach(i, j, u, v, false)
    if (entrances.has(id)) return nearest(id, x, y)
    const du = u - i * step, dv = v - j * step
    return Math.abs(du) > Math.abs(dv)
      ? approach(i, j, i * step + Math.sign(du) * half, v, true)
      : approach(i, j, u, j * step + (dv < 0 ? -half : half), true)
  }

  // Two sprites can look adjacent even across a wall.
  function withinReach(a: Position, b: Position) {
    const az = a.z ?? 0, bz = b.z ?? 0
    return Math.abs(az - bz) <= 12 && Math.hypot(a.x - b.x, 2 * (a.y + az - b.y - bz)) <= 82 &&
      clear(...ground(a.x, a.y + az), ...ground(b.x, b.y + bz))
  }

  function beside(person: Position, from: Position) {
    // Approach one step along either isometric axis.
    const dx = from.x < person.x ? -36 : 36
    const dy = from.y < person.y ? -18 : 18
    for (const x of [person.x + dx, person.x - dx]) {
      for (const y of [person.y + dy, person.y - dy]) {
        const target = pick(x, y)
        if (target && !target.landmarkId && Math.abs(target.x - person.x) >= 22 && withinReach(person, target)) return target
      }
    }
  }

  const office = network.destinations.get('boss')
  const officeExit = office ? stop(office.points) : pick(0, 74)
  return { stops, pick, routeAt, withinReach, beside, officeExit }
}
