import { authoredPaths, createSurface, registerStreets, streetStops } from './edition-paths.js'

export const CAMPUS_SIZE = 10
export type CampusCell = [number, number]
export type PathRoom = {
  roomId: string
  kind: 'studio' | 'boss' | 'meeting' | 'library' | 'service'
  u: number
  v: number
  cells?: CampusCell[]
  z?: number
  facing?: 'left' | 'right'
}

type Point = [number, number]
export type Approach = (a: Corner, b: Corner, u: number, v: number) => Point[]
export type Paving = ReturnType<typeof paving>
export type Corner = {
  u: number
  v: number
  neighbors: Corner[]
  closed?: boolean
  preferred?: Set<Corner>
  distance: number
  points: Point[]
}

export interface WalkSurface {
  height(i: number, j: number): number
  pick(x: number, y: number): [number, number, number] | undefined
  offsets: readonly number[]
  sample(u: number, v: number): number
  impassable(u: number, v: number): boolean
  climb(a: Point, b: Point): number
  trace(a: Point, b: Point): [number, number, number][]
}

export type PathLandmark = { roomId: string; cells: CampusCell[]; entrance?: Point }

export interface CampusNetwork {
  landmarks: readonly PathLandmark[]
  rooms: readonly PathRoom[]
  roads: readonly Point[][]
  reservedRoads?: readonly Point[][]
  walkable: readonly Point[][]
  width: number
  size: number
  surface?: WalkSurface
}

export interface LandmarkPaths {
  /** Optional ground routing for a site with explicit pedestrian boundaries. */
  access?: {
    route(point: Point): Point[] | undefined
    clear(a: Point, b: Point): boolean
    openConnections?: string
  }
  surface?: WalkSurface
  /** Ground-plane coordinates, before isometric projection. */
  aisles: [number, number, number, number][]
  approaches: Map<string, Point[]>
  /** Direct gate-to-door routes, independent of the office's circulation paths. */
  arrivals: Map<string, Point[]>
  /** Projected anchor and orientation, plus the ground-plane route to the door. */
  destinations: Map<string, { x: number; y: number; z?: number; side: 1 | -1; points: Point[] }>
  edges: Map<string, { u: number; v: number; points: Point[] }[]>
  roadStops: Point[][]
  blocked: Set<string>
  /** Vacant plots reachable only from a right-facing (v-edge) entrance. */
  rightOnlyPlots?: Set<string>
  unreachable: string[]
  /** Reachable corners and intermediate approaches for each plot. */
  entries: Pick<Corner, 'points' | 'distance'>[][][]
}

const step = 74
const half = step / 2
const GATE_GRID_U = 0
const GATE_GRID_V = 2
const OFFICE_GRID_U = 0
const OFFICE_GRID_V = 1
export const STUDIO_DOOR_OFFSET = 12
export const OFFICE_JUNCTION: Point = [-half, 26]
export const GATE_JUNCTION: Point = [-half, step + half]
export const GATE = { u: -97, v: GATE_JUNCTION[1] } as const
// The office entrance is centered on the aisle between desk and sofa.
export const OFFICE_AISLE_U = 7

export function project(u: number, v: number, z = 0): [number, number] {
  return [2 * (u - v), u + v - z]
}

export function plotCenter({ u, v, z = 0 }: Pick<PathRoom, 'u' | 'v' | 'z'>): CampusCell {
  return project(u * step, v * step, z)
}

// Collect and join collinear stretches before painting. Each paved strip follows
// an actual route or an exposed landmark edge, including the turn at each corner.
function paving() {
  const horizontal = new Map<number, Point[]>()
  const vertical = new Map<number, Point[]>()
  function segment([u, v]: Point, [x, y]: Point) {
    const lines = v === y ? horizontal : vertical
    const axis = v === y ? v : u
    const runs = lines.get(axis) ?? []
    runs.push(v === y ? [Math.min(u, x), Math.max(u, x)] : [Math.min(v, y), Math.max(v, y)])
    lines.set(axis, runs)
  }
  function route(points: Point[]) {
    for (let i = 1; i < points.length; i++) segment(points[i - 1], points[i])
  }
  function aisles() {
    const result: LandmarkPaths['aisles'] = []
    for (const lines of [horizontal, vertical]) {
      for (const [axis, runs] of lines) {
        runs.sort((a, b) => a[0] - b[0])
        for (let i = 0; i < runs.length; i++) {
          let [start, end] = runs[i]
          while (i + 1 < runs.length && runs[i + 1][0] <= end) end = Math.max(end, runs[++i][1])
          result.push(lines === horizontal
            ? [start - 5, axis - 5, end - start + 10, 10]
            : [axis - 5, start - 5, 10, end - start + 10])
        }
      }
    }
    return result
  }
  return { segment, route, aisles }
}

function junctionAt(u: number, v: number): Corner {
  return { u, v, neighbors: [], distance: Infinity, points: [] }
}

function link(a: Corner, b: Corner) {
  a.neighbors.push(b)
  b.neighbors.push(a)
}
// An entrance belongs to a reachable exterior edge. Apply the same rule to
// automatic streets and hand-drawn networks before any renderer sees them.
function resolveEntrances(landmarks: readonly PathLandmark[], paths: LandmarkPaths) {
  for (const { roomId, entrance } of landmarks) {
    if (!entrance) continue
    const [x, y] = entrance
    const chosen = paths.edges.get(roomId)?.find(({ u, v }) => u === x * step - half && v === y * step - half)
    if (!chosen) throw new Error(`${roomId} 的入口 [${x},${y}] 必须位于可达的建筑外边中点。`)
    paths.edges.set(roomId, [chosen])
  }
  return paths
}

export function buildLandmarkPaths(
  landmarks: readonly PathLandmark[],
  rooms: readonly PathRoom[],
  includePublicGround = false,
  roads?: readonly CampusCell[][],
  elevations?: readonly [number, number, number][],
  size = CAMPUS_SIZE,
  walkable?: readonly CampusCell[][],
  width = 10,
  reservedRoads?: readonly Point[][]
): LandmarkPaths | undefined {
  const custom = rooms.some(room => (room.kind === 'boss' && (room.u || room.v)) ||
    room.facing === 'right' || (room.cells?.length ?? 0) > 1)
  const surface = createSurface(elevations, size)
  if (walkable) {
    const paths = authoredPaths({ landmarks, rooms, roads: roads ?? [], reservedRoads, walkable, size, width, surface })
    return paths && resolveEntrances(landmarks, paths)
  }
  if (!surface && !includePublicGround && !custom && !roads?.length && !landmarks.some(plot => plot.cells.length > 1 || plot.entrance)) return
  const owner = new Map<string, string>()
  const borders = new Map<string, [Corner, Corner][]>()
  for (const { roomId, cells } of landmarks) {
    borders.set(roomId, [])
    for (const cell of cells) owner.set(cell.join(','), roomId)
  }
  for (const { roomId, u, v, cells } of rooms) {
    for (const cell of cells ?? [[u, v]]) owner.set(cell.join(','), roomId)
  }

  const grid: Corner[][] = Array.from({ length: size + 1 }, (_, u) =>
    Array.from({ length: size + 1 }, (_, v) => junctionAt(u * step - half, v * step - half)))
  const join = (a: Corner, b: Corner, left?: string, right?: string) => {
    if (surface?.impassable((a.u + b.u) / 2, (a.v + b.v) / 2)) {
      // A shared corner cannot join walkers on opposite sides of a wall.
      a.closed = b.closed = true
      return
    }
    if (left && left === right) return
    link(a, b)
    if (left) borders.get(left)?.push([a, b])
    if (right) borders.get(right)?.push([a, b])
  }
  for (let u = 0; u <= size; u++) {
    for (let v = 0; v <= size; v++) {
      const at = owner.get(u + ',' + v)
      if (u < size) join(grid[u][v], grid[u + 1][v], owner.get(u + ',' + (v - 1)), at)
      if (v < size) join(grid[u][v], grid[u][v + 1], owner.get((u - 1) + ',' + v), at)
    }
  }

  const streets = registerStreets(grid, roads)

  // At a blocked corner, allow a turn through the centre of adjacent open
  // ground. This also keeps a one-plot-wide ramp between two walls usable.
  const midpoints = new Map<string, Corner>()
  const edgeKey = (a: Corner, b: Corner) => (a.u + b.u) + ',' + (a.v + b.v)
  const entries: Corner[][][] = Array.from({ length: size }, (_, i) => Array.from({ length: size }, (_, j) => {
    const corners = [grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]]
    if (!corners.some(c => c.closed)) return corners
    const open = corners.filter(c => !c.closed)
    const centre = !owner.has(i + ',' + j) ? junctionAt(i * step, j * step) : undefined
    for (let n = 0; n < corners.length; n++) {
      const a = corners[n], b = corners[(n + 1) % corners.length]
      if (!a.neighbors.includes(b)) continue
      const key = edgeKey(a, b)
      let mid = midpoints.get(key)
      if (!mid) {
        mid = junctionAt((a.u + b.u) / 2, (a.v + b.v) / 2)
        midpoints.set(key, mid)
        if (!a.closed) link(a, mid)
        if (!b.closed) link(b, mid)
      }
      if (centre) link(centre, mid)
      open.push(mid)
    }
    return open
  }))

  // Keep through traffic off the rear corner of the default office.
  const officeRear = rooms.some(r => r.kind === 'boss' && !r.u && !r.v && !r.z && r.facing !== 'right')
    ? grid[0][0] : undefined
  // The gate serves arrivals. Ordinary meetings, visits and strolls keep their
  // office-side origin. Solve both over the same edges, inclines and streets.
  function routeFrom(start: Corner, origin: Point) {
    type HeapEntry = { corner: Corner; distance: number; seq: number }
    const heap: HeapEntry[] = []
    let seq = 0
    const before = (a: HeapEntry, b: HeapEntry) =>
      a.distance !== b.distance ? a.distance < b.distance : a.seq < b.seq
    const pushHeap = (corner: Corner, distance: number) => {
      let i = heap.length
      heap.push({ corner, distance, seq: seq++ })
      while (i > 0) {
        const parent = (i - 1) >> 1
        if (!before(heap[i], heap[parent])) break
        ;[heap[i], heap[parent]] = [heap[parent], heap[i]]
        i = parent
      }
    }
    const popHeap = (): HeapEntry => {
      const top = heap[0]
      const last = heap.pop()!
      if (heap.length > 0) {
        heap[0] = last
        let i = 0
        for (;;) {
          const left = (i << 1) + 1
          const right = left + 1
          let best = i
          if (left < heap.length && before(heap[left], heap[best])) best = left
          if (right < heap.length && before(heap[right], heap[best])) best = right
          if (best === i) break
          ;[heap[i], heap[best]] = [heap[best], heap[i]]
          i = best
        }
      }
      return top
    }

    const reached: Corner[] = []
    const office = origin === OFFICE_JUNCTION
    if (!start.closed) {
      start.distance = start.v - origin[1]
      start.points = office ? [origin, [start.u, start.v]] : [origin]
      pushHeap(start, start.distance)
    }
    while (heap.length) {
      const entry = popHeap()
      const current = entry.corner
      if (entry.distance > current.distance) continue
      reached.push(current)
      if (current === officeRear) continue
      for (const next of current.neighbors) {
        if (next.closed) continue
        const length = Math.abs(current.u - next.u) + Math.abs(current.v - next.v)
        const onMain = !office && current.v === origin[1] && next.v === origin[1]
        const levelCost = current.distance + length * (current.preferred?.has(next) ? 0.5 : onMain ? 0.95 : 1)
        if (levelCost >= next.distance) continue
        const cost = levelCost + (surface?.climb([current.u, current.v], [next.u, next.v]) ?? 0)
        if (cost >= next.distance) continue
        next.distance = cost
        next.points = [...current.points, [next.u, next.v]]
        pushHeap(next, cost)
      }
    }
    const approach: Approach = (a, b, u, v) => {
      if (!a.neighbors.includes(b)) return []
      if (office && !start.closed && u === origin[0] && v < start.v && (a === start || b === start)) return [origin, [u, v]]
      const factor = a.preferred?.has(b) ? 0.5 : 1
      const distance = (c: Corner) => c.distance + (Math.abs(c.u - u) + Math.abs(c.v - v)) * factor +
        (surface?.climb([c.u, c.v], [u, v]) ?? 0)
      let best = distance(a) <= distance(b) ? a : b
      const mid = midpoints.get(edgeKey(a, b))
      if (mid && distance(mid) < distance(best)) best = mid
      if (!best.points.length) return []
      return best.u === u && best.v === v ? best.points : [...best.points, [u, v]]
    }
    return { approach, reached }
  }

  function doorPath(room: PathRoom, approach: Approach) {
    const { u, v } = room
    const right = room.facing === 'right'
    const a = grid[u][v]
    const b = right ? grid[u + 1][v] : grid[u][v + 1]
    if (room.kind === 'boss') {
      // The boss office entrance sits on the v+1 edge (left) or u+1 edge (right):
      // always validate and route along the actual entrance edge b <-> grid[u+1][v+1].
      const landing: Point = right ? [b.u, v * step + OFFICE_AISLE_U] : [u * step + OFFICE_AISLE_U, b.v]
      return approach(b, grid[u + 1][v + 1], ...landing)
    }
    return right
      ? approach(a, b, u * step + STUDIO_DOOR_OFFSET, a.v)
      : approach(a, b, a.u, v * step + STUDIO_DOOR_OFFSET)
  }

  const arrivals = new Map<string, Point[]>()
  const gate = size >= GATE_GRID_V ? grid[GATE_GRID_U][GATE_GRID_V] : undefined
  if (gate && !gate.closed) {
    const trips = routeFrom(gate, GATE_JUNCTION)
    for (const room of rooms) {
      if (room.kind === 'service') continue
      const points = doorPath(room, trips.approach)
      if (points.length) arrivals.set(room.roomId, points)
    }
    // Keep the recorded point arrays and reuse the graph for ordinary trips.
    for (const corner of trips.reached) {
      corner.distance = Infinity
      corner.points = []
    }
  }
  const officeStart = size >= OFFICE_GRID_V ? grid[OFFICE_GRID_U][OFFICE_GRID_V] : grid[0][0]
  const { approach } = routeFrom(officeStart, OFFICE_JUNCTION)
  const road = paving()
  const roadStops = streetStops(streets, approach, road)
  road.segment(GATE_JUNCTION, OFFICE_JUNCTION)
  for (const points of arrivals.values()) road.route(points)
  const approaches: LandmarkPaths['approaches'] = new Map()
  const blocked = new Set<string>()
  const rightOnlyPlots = new Set<string>()
  for (let u = 0; u < size; u++) {
    for (let v = 0; v < size; v++) {
      const key = u + ',' + v
      if (owner.has(key)) continue
      const corner = grid[u][v]
      const leftPoints = approach(corner, grid[u][v + 1], corner.u, v * step + STUDIO_DOOR_OFFSET)
      if (leftPoints.length) {
        approaches.set(key, leftPoints)
        continue
      }
      const rightPoints = approach(corner, grid[u + 1][v], u * step + STUDIO_DOOR_OFFSET, corner.v)
      if (rightPoints.length) {
        approaches.set(key, rightPoints)
        rightOnlyPlots.add(key)
      } else {
        blocked.add(key)
      }
    }
  }
  const unreachable: string[] = []
  const destinations: LandmarkPaths['destinations'] = new Map()
  for (const room of rooms) {
    const { u, v } = room
    const right = room.facing === 'right'
    const points = doorPath(room, approach)
    if (!points.length) {
      unreachable.push(room.roomId)
      continue
    }
    approaches.set(u + ',' + v, points)
    const [cx, cy] = plotCenter(room)
    destinations.set(room.roomId, { x: cx, y: cy, z: room.z, side: right ? -1 : 1, points })
    road.route(points)
    if (room.kind === 'boss') continue
    const [x, y] = points.at(-1)!
    road.segment([x, y], right ? [x, y + 10] : [x + 10, y])
  }
  const edges: LandmarkPaths['edges'] = new Map()
  for (const [roomId, sides] of borders) {
    const stops = []
    for (const [a, b] of sides) {
      const u = (a.u + b.u) / 2
      const v = (a.v + b.v) / 2
      const points = approach(a, b, u, v)
      if (!points.length) continue
      stops.push({ u, v, points })
      road.route(points)
      if (!a.closed && !b.closed) road.segment([a.u, a.v], [b.u, b.v])
    }
    edges.set(roomId, stops)
    if (!stops.length) unreachable.push(roomId)
  }
  return resolveEntrances(landmarks, { surface, approaches, arrivals, destinations, blocked, rightOnlyPlots, unreachable, edges, roadStops, aisles: road.aisles(), entries })
}
