import type { CampusPlot } from '../../shared/campusLayout.js'
import { plotCenter, type CampusCell } from '../../shared/landmarkPaths.js'

export const CELL_STEP = 74
export const OFFICE_RADIUS = 164
export const STANDARD_POD_RADIUS = 102
export const HALL_SCALE = 1.15
export const SERVICE_DECK_RADIUS = 88
export const LANDMARK_CELL_RADIUS = 148
export const DEFAULT_ACTOR_RADIUS = 19
export const POD_BEHIND_CLEARANCE = 22
export const LANDMARK_BEHIND_CLEARANCE = 2

export interface Camera {
  w: number; h: number; cx: number; cy: number; scale: number
  manual: boolean; hoveredCell?: CampusCell
}

export type Drag = { anchor?: CampusCell; adjust: boolean }
export type BindPlate = (key: string) => (el: HTMLButtonElement | null) => void

export interface CampusPod extends CampusPlot {
  x: number
  y: number
  top: number
}

export function projectPlot(plot: CampusPlot): CampusPod {
  const [x, y] = plotCenter(plot)
  return { ...plot, x, y, top: y }
}

export function podVisualRadius(kind: CampusPlot['kind'] | 'service' | 'decoration'): number {
  switch (kind) {
    case 'boss': return OFFICE_RADIUS
    case 'meeting': return Math.ceil(STANDARD_POD_RADIUS * HALL_SCALE)
    case 'service': return SERVICE_DECK_RADIUS
    case 'decoration': return LANDMARK_CELL_RADIUS
    default: return STANDARD_POD_RADIUS
  }
}

export function cellDiamondBehind(cells: readonly CampusCell[], x: number, y: number, z = 0): boolean {
  const stepX = 2 * CELL_STEP
  return cells.some(([u, v]) => {
    const dx = Math.abs(x - stepX * (u - v))
    return dx <= stepX && y + z < CELL_STEP * (u + v) + (stepX - dx) / 2 - LANDMARK_BEHIND_CLEARANCE
  })
}

export function behindPod(
  pod: Pick<CampusPod, 'kind' | 'x' | 'top' | 'z' | 'cells'>,
  point: { x: number; y: number; z?: number }
): boolean {
  const radius = podVisualRadius(pod.kind)
  if (Math.abs(point.x - pod.x) <= radius && point.y + (point.z ?? 0) < pod.top + (pod.z ?? 0) - POD_BEHIND_CLEARANCE) {
    return true
  }
  return !!pod.cells && pod.cells.length > 1 && cellDiamondBehind(pod.cells.slice(1), point.x, point.y, point.z ?? 0)
}

type SortableEntity = {
  roomId: string
  y: number
  z?: number
  cells?: readonly CampusCell[]
}

function footprintSpan(cells: readonly CampusCell[]) {
  let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity
  for (const [u, v] of cells) {
    if (u < minU) minU = u
    if (v < minV) minV = v
    if (u > maxU) maxU = u
    if (v > maxV) maxV = v
  }
  return { minU, minV, maxU, maxV, centerDepth: (CELL_STEP / 2) * (minU + maxU + minV + maxV) }
}

function cellsPrecedes(a: readonly CampusCell[], b: readonly CampusCell[]) {
  for (const [ua, va] of a) {
    for (const [ub, vb] of b) {
      if (ua <= ub && va <= vb && (ua < ub || va < vb)) return true
    }
  }
  return false
}

const sortedBaseCache = new WeakMap<readonly SortableEntity[], readonly SortableEntity[]>()

function computeBaseOrder<T extends SortableEntity>(items: readonly T[]): readonly T[] {
  const n = items.length
  if (n <= 1) return items
  const cached = sortedBaseCache.get(items) as readonly T[] | undefined
  if (cached && cached.length === n) return cached

  const meta = items.map((item, index) => {
    const cells = item.cells?.length ? item.cells : undefined
    const span = cells ? footprintSpan(cells) : undefined
    const depth = span && cells!.length > 1 ? span.centerDepth : item.y + (item.z ?? 0)
    return { item, index, cells, span, depth }
  })
  const hasMultiCell = meta.some(entry => (entry.cells?.length ?? 0) > 1)
  if (!hasMultiCell) {
    meta.sort((a, b) => a.depth - b.depth || a.index - b.index)
    const out = meta.map(entry => entry.item)
    sortedBaseCache.set(items, out)
    return out
  }
  const outEdges: number[][] = Array.from({ length: n }, () => [])
  const inDegree = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const a = meta[i]
    if (!a.cells || !a.span) continue
    for (let j = i + 1; j < n; j++) {
      const b = meta[j]
      if (!b.cells || !b.span) continue
      // Only test dominance when bounding boxes can overlap in projected X/Y.
      const ab = a.span.minU <= b.span.maxU && a.span.minV <= b.span.maxV && cellsPrecedes(a.cells, b.cells)
      const ba = b.span.minU <= a.span.maxU && b.span.minV <= a.span.maxV && cellsPrecedes(b.cells, a.cells)
      if (ab && !ba) {
        outEdges[i].push(j)
        inDegree[j]++
      } else if (ba && !ab) {
        outEdges[j].push(i)
        inDegree[i]++
      }
    }
  }
  const placed = new Uint8Array(n)
  const result = new Array<T>(n)
  for (let count = 0; count < n; count++) {
    let pick = -1
    for (let i = 0; i < n; i++) {
      if (placed[i] || inDegree[i] !== 0) continue
      if (pick < 0 || meta[i].depth < meta[pick].depth || (meta[i].depth === meta[pick].depth && i < pick)) pick = i
    }
    if (pick < 0) {
      for (let i = 0; i < n; i++) {
        if (placed[i]) continue
        if (pick < 0 || meta[i].depth < meta[pick].depth || (meta[i].depth === meta[pick].depth && i < pick)) pick = i
      }
    }
    placed[pick] = 1
    result[count] = meta[pick].item
    for (const next of outEdges[pick]) inDegree[next]--
  }
  sortedBaseCache.set(items, result)
  return result
}

// Topological isometric depth sort: multi-cell rooms and landmarks order cleanly
// by strict cell dominance, falling back to footprint center depth on ties/cycles.
// Memoizes the base topological sort per layout array and lifts `focusedId` in O(N).
export function sortCampusEntities<T extends SortableEntity>(items: readonly T[], focusedId?: string): T[] {
  const base = computeBaseOrder(items)
  const n = base.length
  if (!focusedId || n <= 1) return base.slice()
  let focusedIdx = -1
  for (let i = 0; i < n; i++) {
    if (base[i].roomId === focusedId) {
      focusedIdx = i
      break
    }
  }
  if (focusedIdx < 0 || focusedIdx === n - 1) return base.slice()
  const out = new Array<T>(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    if (i !== focusedIdx) out[k++] = base[i]
  }
  out[k] = base[focusedIdx]
  return out
}

export function cameraViewport(cam: Pick<Camera, 'w' | 'h' | 'cx' | 'cy' | 'scale'>) {
  const scale = Math.fround(cam.scale)
  return {
    originX: Math.round(cam.w / 2 - cam.cx * scale),
    originY: Math.round(cam.h / 2 - cam.cy * scale),
    scale
  }
}

export function worldToScreen(cam: Pick<Camera, 'w' | 'h' | 'cx' | 'cy' | 'scale'>, wx: number, wy: number) {
  const { originX, originY, scale } = cameraViewport(cam)
  return { x: Math.round(originX + wx * scale), y: Math.round(originY + wy * scale) }
}

export function screenToWorld(cam: Pick<Camera, 'w' | 'h' | 'cx' | 'cy' | 'scale'>, sx: number, sy: number) {
  const { originX, originY, scale } = cameraViewport(cam)
  return { x: (sx - originX) / scale, y: (sy - originY) / scale }
}

export function handleRoomClick(
  hit: { type: 'room'; roomId: string } | null,
  selectedRoomId: string | undefined,
  onSelectRoom: (roomId?: string) => void
) {
  if (!hit || hit.roomId !== selectedRoomId) onSelectRoom(hit?.roomId)
}
