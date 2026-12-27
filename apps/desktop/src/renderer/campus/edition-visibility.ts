import type { CampusCell, WalkSurface } from '../../shared/landmarkPaths.js'

// All Community plots use unobstructed single-cell approaches.
export function behindLandmark(_site: { cells: CampusCell[] }, _x: number, _y: number, _z?: number) {
  return false
}

export function clipTerrain(_ctx: CanvasRenderingContext2D, _surface: WalkSurface,
  _point: { x: number; y: number; z?: number }, _radius?: number) { return false }

export function coveredAt(_surface: WalkSurface, _point: { x: number; y: number; z?: number },
  _x: number, _y: number, _radius?: number) { return false }
