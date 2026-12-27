import type { Approach, CampusCell, CampusNetwork, Corner, LandmarkPaths, Paving, WalkSurface } from './landmarkPaths.js'

export function createSurface(_levels: readonly [number, number, number][] | undefined, _size: number): WalkSurface | undefined { return undefined }

export function registerStreets(_grid: Corner[][], _roads?: readonly CampusCell[][]): [Corner, Corner][] {
  return []
}

export function streetStops(_streets: [Corner, Corner][], _approach: Approach, _road: Paving): LandmarkPaths['roadStops'] {
  return []
}

export function authoredPaths(_network: CampusNetwork): LandmarkPaths | undefined { return undefined }
