import { t } from '../state/i18n.js'
import { useMemo, type RefObject } from 'react'
import type { ActorActivity, AvatarSpec, CompanyConfig, CompanyRuntimeSnapshot, MeetingSummary, RobotState, RosterEntry } from '../../shared/company.js'
import { CAMPUS_SIZE, servicePlot, campusPlots, nextEmptyPlot as vacant } from '../../shared/campusLayout.js'
import type { CampusCell, LandmarkPaths, WalkSurface } from '../../shared/landmarkPaths.js'
import type { advanceBoss, BossWalk } from './audienceWalk.js'
import { projectPlot, type BindPlate } from './campusScene.js'
import { buildPublicWalks } from './publicWalk.js'
import type { Greeting } from './pixels.js'
import type { StrollDirector } from './stroll.js'
import type { PaintedLight } from './weatherArt.js'

export type SceneProps = Record<never, never>
export type { ServicePlot } from '../../shared/campusLayout.js'

const services = { power: servicePlot('power') }
const platforms = Object.values(services)
const places = new Map<string, { id: string; name: string; cells: CampusCell[] }>()
const sessions = new Map<string, MeetingSummary & { locationId?: string }>()
const owners = new Map<string, string>()
export type SceneryPoint = {
  kind: 'decoration'; x: number; y: number; z?: number; roomId: string; cells: CampusCell[]; u: number; v: number
  space?: {
    standing: [number, number]
    interior: never
    world?: boolean
    bounds: { left: number; right: number; top: number; bottom: number }
  }
}
const landmarks = new Map<string, SceneryPoint>()
type WorldPoint = { x: number; y: number; hit?: string }
const worldDraw = {
  cachedPixels: 0,
  camera: (_site: SceneryPoint, _frame: undefined): { x: number; y: number; zoom: number } | undefined => undefined,
  pointer: (_site: SceneryPoint, _frame: undefined, _x: number, _y: number, _captured: boolean): WorldPoint | undefined => undefined,
  draw: (_ctx: CanvasRenderingContext2D, _site: SceneryPoint, _frame: undefined, _time: number,
    _avatar: (id: string) => AvatarSpec | undefined, _onVisible?: () => void, _matrix?: DOMMatrix) => false
}
const worldParticipants: readonly string[] = []
type ScenePoint = { x: number; y: number }
interface SceneProgram {
  readonly paused: boolean
  readonly camera?: ScenePoint & { scale: number }
  attach(invalidate: () => void): () => void
  readonly observePeople: boolean
  sample(boss: ReturnType<typeof advanceBoss>, walk: BossWalk, nearby?: number): void
  sprites(surface?: WalkSurface): (ScenePoint & { z: number; paintProgram(ctx: CanvasRenderingContext2D): void })[]
  pick(x: number, y: number): string | undefined
  hit(id: string, x: number, y: number): void
}
type SceneObservers = {
  needsPeople(): boolean
  actorPoints(landmarks: ReadonlyMap<string, ScenePoint>, seated: ReadonlyMap<string, string>, bossRoom?: string): Map<string, ScenePoint>
  enter(roomId: string, actor: 'boss' | 'employee'): void
  sample(people: ScenePoint[], landmarks: ReadonlyMap<string, ScenePoint>): void
}
const invitation: {
  id: string; turn: number; botId: string; opened: boolean; thinking: boolean
  expression: 'smile'; approach: boolean; greeting?: Greeting
  onPositioned?: (positioned: boolean) => void
} | undefined = undefined

const strollGreetings = [
  ['campus.strollAir', 'campus.strollLap', 'campus.strollBye'],
  ['campus.strollCount', 'campus.strollJustOut', 'campus.strollChance'],
  ['campus.strollQuiet', 'campus.strollLeisure'],
  ['campus.strollCoffee', 'campus.strollLater']
]

// Only these local bubbles have translation keys. IdleStrolls keeps the same
// turns during an encounter, so resolve the line when the canvas reads it.
export const strollDirector: StrollDirector = {
  begin(pair, place) {
    const keys = place ? ['campus.strollToo', 'campus.strollPlace', 'campus.strollView']
      : strollGreetings[Math.floor(Math.random() * strollGreetings.length)]
    const params = place ? { name: '\u2068' + place + '\u2069' } : undefined
    return { turns: keys.map((key, index) => ({
      speaker: pair[index % 2], get line() { return t(key, params) },
      pose: 'wave', expression: 'smile', seconds: 2.1
    })) }
  }
}

export function useSceneSnapshot(snapshot: CompanyRuntimeSnapshot | null, _props: SceneProps) {
  return snapshot
}

export function useCampusScene(snapshot: CompanyRuntimeSnapshot | null, activeRoster: RosterEntry[],
  _props: SceneProps, _anchor: RefObject<HTMLDivElement | null>, _selectedRoomId?: string) {
  const pods = useMemo(() => campusPlots(snapshot?.layout.rooms ?? [], activeRoster).map(projectPlot),
    [snapshot?.layout.rooms, activeRoster])
  const terrain = useMemo(() => ({
    buildings: pods, services, platforms, landmarks,
    weather: (light: PaintedLight) => light,
    footprint: pods.map(p => p.roomId).join(','), paths: undefined as LandmarkPaths | undefined,
    lanes: undefined as ((ctx: CanvasRenderingContext2D, color?: string) => void) | undefined,
    paving: undefined, baseKey: '', behaviorKey: '', sky: undefined, path: undefined, staticGround: true
  }), [pods])
  const grid = useMemo(() => new Set(terrain.buildings.map(p => p.u + ',' + p.v)), [terrain])
  const park = useMemo(() => buildPublicWalks(terrain.buildings, []), [terrain])
  return {
    campusSize: CAMPUS_SIZE, scene: { art: terrain, previous: terrain }, terrain, paths: terrain.paths, pods, park, grid, owners,
    pendingLayout: false, recoverWasmReset: undefined as (() => void) | undefined, sessions, places, invitation, greeting: undefined as Greeting | undefined, strollDirector,
    idleGreeting: undefined as ((id: string, arrival?: number) => Greeting | undefined) | undefined,
    design: undefined as { landmarks?: {id: string; name: string}[] } | undefined,
    editing: false, activityLabel: '→ ' + t('campus.activity'), selecting: false, animating: false, busy: false, pickingPhase: '', extraAisle: false,
    placeScreen: (_roomId: string | undefined, _x: number, _y: number, _scale: number) => {},
    worldDraw, worldFrame: (_roomId: string) => undefined, worldParticipants: (_roomId: string) => worldParticipants,
    observers: undefined as SceneObservers | undefined,
    program: undefined as SceneProgram | undefined,
    worldCadence: (_roomId: string): number | undefined => undefined,
    requestWorldFrame: (_roomId: string) => {},
    worldInput: (_roomId: string, _pointer: WorldPoint & { down: boolean }) => {},
    openPlace: (_id: string) => {}, panel: null, buttons: null, roomLinks: [], plates: (_bindPlate: BindPlate) => null
  }
}

export function robotAvatar(_config: CompanyConfig, _robot: RobotState): AvatarSpec | undefined { return undefined }
export function nextEmptyPlot(cells: Set<string>, _design: unknown, _size: number) { return vacant(cells) }
export function isAvailable(_snapshot: CompanyRuntimeSnapshot | null, _id: string, _activity?: ActorActivity) { return false }
