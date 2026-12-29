import type { CampusCell, WalkSurface } from '../../shared/landmarkPaths.js'
import type { Camera, Drag } from './campusScene.js'
import type { useCampusScene, ServicePlot } from './edition-scene.js'
import { at } from './pixels.js'

type View = ReturnType<typeof useCampusScene>
type Point = { x: number; y: number }
type Layer = Partial<Record<'shell' | 'desk' | 'land' | 'back' | 'front' | 'floor' | 'cell'
  | 'railing' | 'partition' | 'secretaryDesk' | 'entrance' | 'sofa', never>>
type CellHit = { type: 'cell'; cell?: CampusCell }
type Interactions = {
  begin(time: number, environment: object, people: Point[], interactive: boolean, reduced: boolean): void
  reset(scene: object): void
  visit(scope: string, actor: 'employee' | 'boss', point: Point, entered: boolean): void
  end(): void
  hit(x: number, y: number, isOccluded?: (hit: { key: string; scope: string; entryId?: string; origin: Point }) => boolean): string | undefined
  entryOf(key: string): string | undefined
  scopeOf(key: string): string | undefined
  hover(key?: string): void
  click(key: string): void
  dispose?(): void
}

export function sceneBounds(_view: View) {
  return { extent: 0, bounds: [] as { left: number; top: number; right: number; bottom: number }[] }
}
export function createInteractions(): Interactions | undefined { return undefined }
// Optional scene callbacks. A community campus uses the native walking clock.
export class CharacterStage {
  constructor(_runtime: Interactions) {}
  travel(_id: string, _avatar: unknown, dt: number) { return dt }
  begin(_time: number, _reduced: boolean) {}
  place(_id: string, _point: Point, ..._detail: unknown[]) {}
  robot<T>(_robot: unknown, avatar: T, ..._transform: unknown[]) { return avatar }
  drawGround(_ctx: CanvasRenderingContext2D) {}
  finishPainting(_ctx: CanvasRenderingContext2D) {}
  end() {}
}
export function createAnimation(): {
  builder: { draw(ctx: CanvasRenderingContext2D): void }
  cache: { beginFrame(): void; clear(): void; readonly cachedPixels: number }
  cadence: { sample(ms: number): number; painted(duration: number): void }
} | undefined { return undefined }

const facilities = new Map<string, Layer>()
const landmarks: (import('./edition-scene.js').SceneryPoint & { front?: never })[] = []
const fixed = {
  visibleScene: (_id: string) => ({ facilities }),
  roomArt: (_id: string): Layer | undefined => undefined,
  stage: (_id: string) => 0,
  landmarks, actor: undefined as Point | undefined, moving: false,
  camera: (_camera: Camera, _goal: number): { gx: number; gy: number; goal: number } | undefined => undefined
}
export function advanceScene(_player: ReturnType<typeof createAnimation>, view: View, _dt: number, _reduced: boolean) {
  return { ...fixed, currentArt: view.terrain }
}

export function atBuilding(ctx: CanvasRenderingContext2D, site: Point, paint: () => void) {
  at(ctx, site.x, site.y, paint)
}
export function deckDrawing(_ctx: CanvasRenderingContext2D, _frame: object, _id: ServicePlot['roomId'], _parts?: Layer): undefined { return undefined }
export function drawArt(_ctx: CanvasRenderingContext2D, _art: undefined, _frame: object, _id: string, _stage?: number) {}
export function drawAttachments(_ctx: CanvasRenderingContext2D, _site: Point, _frame: object, _inside: boolean, _stage: number) {}
export function baseLayer(_ctx: CanvasRenderingContext2D, _next: ReturnType<typeof advanceScene>, _frame: object, _cam: Camera) {}
export function groundLayers(_ctx: CanvasRenderingContext2D, _view: View, _next: ReturnType<typeof advanceScene>,
  _frame: object, _cam: Camera, _draw: (layer: 'land' | 'front') => void) {}
export function drawSelection(_ctx: CanvasRenderingContext2D, _view: View, _cam: Camera, _drag: Drag | null) {}
export function cellAt(_x: number, _y: number, _surface: WalkSurface | undefined, _size: number): CampusCell | undefined { return undefined }
export function pickCell(_view: View, _x: number, _y: number, _adjust: boolean, _interactive: string | false | undefined): CellHit | undefined { return undefined }
export function selectCell(_view: View, _hit: CellHit, _drag: Drag) {}

export function drawPublicLayer(_ctx: CanvasRenderingContext2D, _next: ReturnType<typeof advanceScene>, _frame: object,
  _powered: boolean, _platformArt: object, _layer: 'land' | 'front') {}

export function drawRoomFloor(_ctx: CanvasRenderingContext2D, _office: boolean, _floor: undefined,
  _frame: object, _roomId: string) {}

export function isSurfaceCurrent(_surface: WalkSurface | undefined): boolean { return true }
export function isRulesResetError(_error: unknown): boolean { return false }
export function clearEditionCaches() {}

export function drawDecorationSite(
  _ctx: CanvasRenderingContext2D,
  _view: View,
  _pod: import('./edition-scene.js').SceneryPoint,
  _frame: object,
  _stage: number,
  _options: object
) { return false }

export function pickWorldPlace(_view: View, _cell: CampusCell | undefined, _selectedRoomId?: string): { type: 'place'; id: string } | undefined {
  return undefined
}

export function isInsideSpaceFloor(_view: View, _cell: CampusCell | undefined, _selectedRoomId?: string): boolean {
  return false
}

export function hasCustomRoomFurniture(_view: View, _roomId: string): boolean {
  return false
}

export function createArtOcclusionPredicate(
  _view: View, _x: number, _y: number, _selectedRoomId?: string
): ((hit: { key: string; scope: string; entryId?: string; origin: Point }) => boolean) | undefined {
  return undefined
}
