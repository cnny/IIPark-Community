import type { CampusCell, WalkSurface } from '../../shared/landmarkPaths.js'

export type TerrainAnchor = { x: number; y: number; z?: number; cells?: readonly CampusCell[] }

// All Community plots use unobstructed single-cell approaches.
export function behindLandmark(_site: { cells: CampusCell[] }, _x: number, _y: number, _z?: number) {
  return false
}

export function clipTerrain(_ctx: CanvasRenderingContext2D, _surface: WalkSurface,
  _point: TerrainAnchor, _radius?: number) { return false }

export function coveredAt(_surface: WalkSurface, _point: TerrainAnchor,
  _x: number, _y: number, _radius?: number) { return false }

export function resolveGroundHeight(_surface: WalkSurface, _x: number, _y: number) { return 0 }
