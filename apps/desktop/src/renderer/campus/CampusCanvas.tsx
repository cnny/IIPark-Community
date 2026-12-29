import { getLanguage, t as tr, useLanguage } from '../state/i18n.js'
import { displayMeetingLastText } from '../../shared/main-display.js'
import { ChevronRight, Crown, Footprints, Map as MapIcon, MessageCircle, Minus, Monitor } from 'lucide-react'
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type JSX,
  type Ref,
  type RefObject
} from 'react'
import {
  BOSS_ID,
  COMPANY_STUDIO_VISIBLE_ROBOTS,
  DEFAULT_BOSS_AVATAR,
  DEFAULT_SECRETARY_AVATAR,
  SECRETARY_ID,
  type ActorActivity,
  type ActorState,
  type AvatarSpec,
  type CompanyRuntimeSnapshot,
  type EscalationItem,
  type RosterEntry,
  type SecretaryThreadSummary,
  type RobotState
} from '../../shared/company.js'
import { audienceIds, botMeetingPresence } from '../../shared/company-logic.js'
import type { AgentKind, LocalSessionSummary } from '../../shared/types.js'
import { PowerStation, type PowerMember } from '../components/PowerStation.js'
import { CampusWeather } from '../components/CampusWeather.js'
import { interviewHint } from '../components/editionForms.js'
import type { CampusQuota } from '../components/campusQuota.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import { projectActivity, studioTasks } from '../state/logic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { bossChatStatus } from '../state/bossChats.js'
import { employeeActivity } from '../state/employeeSession.js'
import {
  at,
  BotMark,
  clearCampusCaches,
  PixelAvatar,
  BOSS_DESK,
  BOSS_MONITOR,
  BOSS_SEAT,
  clipStudioEntrance,
  EMPLOYEE_GREETING_END,
  GREETING_SECONDS,
  STUDIO_SEAT_X,
  drawOfficePartition,
  drawOfficeSteps,
  drawAisle,
  drawWalkJunction,
  drawBridge,
  drawCat,
  drawCelebration,
  drawCheckInGate,
  GATE,
  drawDeskScene,
  drawFolder,
  drawGreeting,
  drawLibrary,
  drawMeetingScene,
  meetingSeats,
  receptionAvatar,
  drawOpenDoor,
  drawPacket,
  drawPerson,
  drawPersonMark,
  drawPlant,
  drawPowerStation,
  drawSecretaryDesk,
  SECRETARY_DESK,
  SECRETARY_SEAT,
  drawRoomShade,
  drawRobot,
  drawRobotNotice,
  ROBOT_NOTICE,
  drawSign,
  drawSkyline,
  drawThoughtMark,
  drawOfficeSofa,
  OFFICE_CENTER_Y,
  OFFICE_RADIUS,
  OFFICE_TOP,
  SOFA_SEATS,
  easeSmooth,
  engineColor,
  engineLabel,
  getRoomSurface,
  halo,
  oval,
  IIParkIcon,
  LinxiPortrait,
  project,
  rect,
  releaseCanvas,
  star,
  strokeC,
  toneToFolderIndex,
  type PersonPose
} from './pixels.js'
import {
  advanceBoss, advanceVisit, audienceRoute, bossMeetingRoute, bossRoute, bossSpaceRoute, CHECK_IN, deskRoute, dispatchRoute, meetingRoute,
  startVisit, activityRoute, interviewRoute, pickCampusEntity, pickCampusWalk, rejoinNetwork, reroutePublicStop, type BossWalk, type Visitor
} from './audienceWalk.js'
import { advanceArrivals, drawArrival, startArrivals, type ArrivalSequence } from './arrivals.js'
import { Interview, drawInterview, type InterviewGuest } from './interview.js'
import { useCampusEnvironment, type CampusLight } from './environment.js'
import { clearWeatherArtCache, drawPlaza, drawPlazaRipples, drawGround, drawOutdoorWeather, drawSunShadow } from './weatherArt.js'
import { OFFICE_JUNCTION, type CampusCell } from '../../shared/landmarkPaths.js'
import { LIBRARY_ID, type CampusPlot } from '../../shared/campusLayout.js'
import {
  behindPod, cameraViewport, HALL_SCALE, handleRoomClick, podVisualRadius,
  screenToWorld, sortCampusEntities, worldToScreen, type CampusPod
} from './campusScene.js'
import { requestsBoss } from './edition-activity.js'
import { CampusDirectory, roomSession, studioInfo, type DirectoryHandle, type RoomLink } from './CampusDirectory.js'
import { useShortcuts } from '../state/shortcuts.js'
import {
  type SceneProps, type ServicePlot, useSceneSnapshot, useCampusScene, robotAvatar, nextEmptyPlot, isAvailable
} from './edition-scene.js'
import {
  sceneBounds, createAnimation, createInteractions, CharacterStage, advanceScene, drawPublicLayer, groundLayers, baseLayer,
  drawSelection, pickCell, selectCell, atBuilding, drawArt, drawDecorationSite, drawRoomFloor, deckDrawing, cellAt,
  clearEditionCaches, createArtOcclusionPredicate, hasCustomRoomFurniture, isInsideSpaceFloor, isRulesResetError, isSurfaceCurrent, pickWorldPlace
} from './edition-frame.js'
import { behindLandmark, clipTerrain, coveredAt } from './edition-visibility.js'
import { publicBoss, publicVisit, type PublicStop } from './publicWalk.js'
import { IdleStrolls, isIdleEmployee, type Stroller } from './stroll.js'

function groundLayer(canvas: HTMLCanvasElement) {
  const layer = document.createElement('canvas')
  layer.width = canvas.width
  layer.height = canvas.height
  return layer.getContext('2d')!
}

function copyGround(canvas: HTMLCanvasElement) {
  const layer = groundLayer(canvas)
  layer.drawImage(canvas, 0, 0)
  return layer.canvas
}

const AQUA = '#91f8ed'
const BRASS = '#ffb236'
const directionKeys = new Map<string, [number, number]>([
  ['ArrowLeft', [-1, 0]], ['KeyA', [-1, 0]], ['ArrowRight', [1, 0]], ['KeyD', [1, 0]],
  ['ArrowUp', [0, -1]], ['KeyW', [0, -1]], ['ArrowDown', [0, 1]], ['KeyS', [0, 1]]
])

const ROBOT_SLOTS: readonly [number, number][] = [
  [-41, 16],
  [41, 16],
  [-14, 31],
  [14, 31],
  [-65, 3],
  [65, 3]
]

// Leave the sofa, the aisle and the spot across from the desk clear.
const BOSS_ROBOT_SLOTS: readonly [number, number][] = [
  [-54, -68], [-76, -57], [-98, -46], [-120, -35], [45, -70], [67, -59]
]

export interface CampusCanvasHandle {
  fit(): void
  toggleDirectory: DirectoryHandle['toggle']
  focusRoom(roomId?: string): void
  celebrate(botId: string, kind: 'approve' | 'revise'): void
}

type Point = { x: number; y: number }
type SceneProgram = NonNullable<ReturnType<typeof useCampusScene>['program']>
type ProgramHit = Point & { type: 'entity'; program: SceneProgram; id: string }
/** Inputs for an isolated canvas. Never dispatch simulated events to the company store. */
export interface CampusRehearsal {
  steps: { time: number; capture: boolean }[]
  sample: (time: number, seats: Map<string, Point>, actors: ReadonlyMap<string, ActorState>,
    robots: ReadonlyMap<string, RobotState>, roster: readonly RosterEntry[]) => {
    focus?: Point
    zoom: number
    environment: { light: Partial<CampusLight>; hour?: number; month?: number; temperature?: number }
    actors: ReadonlyMap<string, ActorState>
    robots: Iterable<RobotState>
    stats: Map<string, RosterEntry['stats']>
    positions: Map<string, Point & { dir: number; moving: boolean }>
    effects: CelebrationFx[]
    setup: (stage: CharacterStage) => void
  }
}

/** A single rendering, or a time series from the same isolated scene. */
export interface CampusStillFrame {
  width: number
  height: number
  /** Simulated conditions belong only to this isolated preview. */
  weather?: Partial<CampusLight>
  /** Centre and visible width in projected world coordinates. Omit for the overview. */
  area?: { x: number; y: number; width: number }
  rehearsal?: CampusRehearsal
  /** Resolved position from a separate walk in an isolated preview. */
  walkPosition?: ReturnType<typeof advanceBoss>
  /** Only a profiling preview asks for further samples of the same mounted scene. */
  profile?: {
    sample: (ms: number, cachedPixels: { ground: number; art: number; world: number }) => boolean
    failed: () => void
  }
  onFrame: (canvas: HTMLCanvasElement, camera: { x: number; y: number; scale: number; time?: number; focused?: boolean }) => void
}

export interface CampusCanvasProps extends SceneProps {
  stillFrame?: CampusStillFrame
  /** Suspend the live render loop while an opaque modal or full-viewport overlay covers the viewport. */
  paused?: boolean
  /** Optional read-only observation of the camera and walking state actually painted. */
  onSceneFrame?: (frame: {
    originX: number; originY: number; scale: number
    surface?: import('../../shared/landmarkPaths.js').WalkSurface
    walking: boolean; moving: boolean; paused: boolean; room?: string
    boss?: { x: number; y: number; z: number }
  }) => void
  ref?: Ref<CampusCanvasHandle>
  canWalk: boolean
  walkChatId?: string
  onWalkChat: (botId: string) => void
  onOpenChat: (botId: string) => void
  arrivals: RefObject<ArrivalSequence | null | undefined>
  quotas: CampusQuota[]
  onOpenSettings: (kind?: AgentKind) => void
  onOpenCampusSettings: () => void
  selectedRoomId?: string
  meetingId?: string
  selectedTaskId?: string
  highlightProjectId?: string
  audience?: EscalationItem
  onSelectRoom: (roomId?: string, taskId?: string, robotId?: string) => void
  bossSessions: readonly LocalSessionSummary[]
  onOpenBossComputer: (sessionId?: string) => void
  onOpenSecretary: () => void
  onOpenAudience: (taskId?: string) => void
  onOpenProjects: () => void
  onOpenHire: () => void
  interview?: SecretaryThreadSummary
  watchingInterview?: boolean
  onLeaveInterview?: () => void
  onCandidateArrived?: (threadId: string) => void
  onQuickHire?: () => void
  onDirectoryChange?: (open: boolean) => void
  onOverviewReady?: () => void
}

interface BotHitBox {
  roomId: string
  taskId: string
  robotId: string
  hint: string
  noticeX?: number
  x: number
  y: number
}

function pickRobot(robots: BotHitBox[], x: number, y: number) {
  return robots.find(b => b.noticeX !== undefined && Math.abs(x - b.noticeX) <= 9 &&
    Math.abs(y - b.y - ROBOT_NOTICE.y) <= 9) ??
    robots.find(b => Math.abs(x - b.x) < 12 && Math.abs(y - b.y + 10) < 13)
}

interface CelebrationFx {
  botId: string
  kind: 'approve' | 'revise'
  startedAt: number
}

function activityToPose(activity?: ActorActivity): PersonPose {
  if (employeeActivity(activity) === 'thinking') return 'think'
  switch (activity) {
    case 'typing':
    case 'reading':
    case 'terminal':
    case 'browsing':
    case 'talking':
      return 'type'
    case 'knocking':
      return 'raise'
    default:
      return 'idle'
  }
}

export function CampusCanvas(props: CampusCanvasProps): JSX.Element | null {
  const snapshot = useIIParkState(s => s.snapshot)
  // An unloaded workspace has no usable dimensions for a draft.
  if (props.stillFrame && !snapshot) return null
  return <CampusView {...props} currentSnapshot={snapshot} />
}

function CampusView({
  ref,
  stillFrame,
  paused: canvasPaused = false,
  currentSnapshot,
  arrivals: liveArrivals,
  canWalk,
  walkChatId,
  onWalkChat,
  onOpenChat,
  quotas,
  onOpenSettings,
  onOpenCampusSettings,
  selectedRoomId,
  meetingId,
  selectedTaskId,
  highlightProjectId,
  audience,
  onSelectRoom,
  bossSessions,
  onOpenBossComputer,
  onOpenSecretary,
  onOpenAudience,
  onOpenProjects,
  onOpenHire,
  interview,
  watchingInterview,
  onLeaveInterview,
  onCandidateArrived,
  onQuickHire,
  onDirectoryChange,
  onOverviewReady,
  onSceneFrame,
  ...sceneProps
}: CampusCanvasProps & { currentSnapshot: CompanyRuntimeSnapshot | null }): JSX.Element {
  const store = useIIParkStore()
  const { locale, intlLocale } = useLanguage()
  const number = (value: number) => value.toLocaleString(intlLocale)
  const directory = useRef<DirectoryHandle>(null)
  const { label: shortcutLabel, title: shortcutTitle } = useShortcuts()
  const audienceKey = shortcutLabel('audience')
  const skillCount = useIIParkState(s => s.library?.count)
  const libraryLabel = tr('campus.skills') + (skillCount === undefined ? '' : ' · ' + number(skillCount))
  const audienceTaskId = audience?.id
  const captured = useRef<CampusStillFrame | null>(null)
  const noArrivals = useRef<ArrivalSequence | null>(null)
  const arrivals = stillFrame ? noArrivals : liveArrivals
  const { light, timezone, point, current } = useCampusEnvironment()
  const environment = { light, timezone, latitude: point?.latitude, temperature: current?.temperature_2m }
  const artRuntime = useMemo(createInteractions, [])
  useEffect(() => () => { artRuntime?.dispose?.() }, [artRuntime])
  const characters = useMemo(() => artRuntime && new CharacterStage(artRuntime), [artRuntime])
  const artPointer = useRef<[number, number] | undefined>(undefined)
  // Keep the rooms, art and avatars, without projecting work or meeting content.
  const sceneSnapshot = useMemo(() => stillFrame && currentSnapshot
    ? { ...currentSnapshot, meetings: [], tasks: [], queue: [], recentCompleted: [] }
    : currentSnapshot, [currentSnapshot, stillFrame])
  const snapshot = useSceneSnapshot(sceneSnapshot, sceneProps)
  const [manualWalk, setManualWalk] = useState(false)
  const walkingBoss = manualWalk && (canWalk || !!walkChatId)
  const order = useRef<{ stop: PublicStop; route: ReturnType<typeof publicBoss>; arrived: boolean; talkTo?: string } | null>(null)
  const [nearbyId, setNearbyId] = useState<string>()
  const nearby = useRef<{ botId?: string; until: number }>({ until: 0 })
  const walkersRef = useRef<Stroller[]>([])
  const walkNames = useRef(new Map<string, HTMLButtonElement>())
  const speechRef = useRef<HTMLDivElement>(null)
  const [zoomText, setZoomText] = useState(100)
  const [quotaAgent, setQuotaAgent] = useState<AgentKind>()
  const powerAnchor = useRef<HTMLDivElement>(null)
  const defaultAgent = useProviderChoices().selection?.agentType
  const powerCells = useMemo(() => quotas.map(row => ({
    id: row.id,
    color: engineColor(row.id),
    levels: stillFrame || row.status ? [] : row.groups.map(g => Math.min(...g.windows.map(w => w.remaining)))
  })), [quotas, stillFrame])
  const hasStation = powerCells.length > 0
  const bossRobots = useMemo(() => bossSessions.flatMap(session => {
    const status = bossChatStatus(session)
    return status ? [{ id: session.id, agentType: session.agentType, ...status }] : []
  }), [bossSessions, locale])

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const canvasBoxRef = useRef<{ left: number; top: number; width: number; height: number } | null>(null)
  const pausedRef = useRef(canvasPaused)
  pausedRef.current = canvasPaused
  const loopControlRef = useRef<{ sync: () => void; wake: () => void }>({ sync() {}, wake() {} })
  const pendingHoverRef = useRef<{ clientX: number; clientY: number; shiftKey: boolean; sx: number; sy: number } | null>(null)
  const hoverRafRef = useRef(0)
  const hintMeasureRef = useRef({ text: '', robot: false, width: 0, height: 0 })
  const platesRef = useRef<HTMLDivElement | null>(null)
  const plateEls = useRef<Map<string, HTMLButtonElement>>(new Map())

  const refreshCanvasBox = useCallback(() => {
    const el = canvasRef.current
    if (!el) return null
    const r = el.getBoundingClientRect()
    const box = { left: r.left, top: r.top, width: r.width, height: r.height }
    canvasBoxRef.current = box
    return box
  }, [])

  const getCanvasBox = useCallback(() => canvasBoxRef.current ?? refreshCanvasBox(), [refreshCanvasBox])

  const hideHint = useCallback(() => {
    const hint = hintRef.current
    if (hint && !hint.hidden) hint.hidden = true
  }, [])

  const showHint = useCallback((text: string, robot: boolean, sx: number, sy: number, boxWidth: number) => {
    const hint = hintRef.current
    if (!hint) return
    const m = hintMeasureRef.current
    const changed = m.text !== text || m.robot !== robot || m.width === 0
    if (changed) {
      if (hint.textContent !== text) hint.textContent = text
      hint.classList.toggle('robot-hint', robot)
    }
    if (hint.hidden) hint.hidden = false
    if (changed) {
      m.text = text
      m.robot = robot
      m.width = hint.offsetWidth
      m.height = hint.offsetHeight
    }
    const offset = robot ? 12 + cameraRef.current.scale * 17 : 12
    hint.style.left = Math.max(8, Math.min(sx + offset, boxWidth - m.width - 8)) + 'px'
    hint.style.top = Math.max(8, sy - m.height - 9) + 'px'
  }, [])

  const cancelHover = useCallback(() => {
    pendingHoverRef.current = null
    if (hoverRafRef.current) {
      cancelAnimationFrame(hoverRafRef.current)
      hoverRafRef.current = 0
    }
  }, [])

  const cameraRef = useRef({
    w: 0,
    h: 0,
    dpr: 1,
    cx: 0,
    cy: 0,
    gx: 0,
    gy: 0,
    scale: 0,
    base: 1,
    goal: 1,
    selectedAt: 0,
    manual: false,
    focusId: undefined as string | undefined,
    hoverOfficeItem: undefined as 'projects' | 'computer' | 'robot' | undefined,
    hoveredRoom: undefined as string | undefined,
    hoveredCell: undefined as CampusCell | undefined
  })
  // Tracks the exact camera used by the latest painted frame (including
  // temporary program shots) so hit-testing and plates stay in sync.
  const paintedCamRef = useRef(cameraRef.current)
  const seatHits = useRef<{ x: number; y: number; hint: string; roomId: string }[]>([])
  const visitorHits = useRef<{ x: number; y: number; taskId: string }[]>([])
  const thoughtRef = useRef<HTMLDivElement>(null)
  const invitationRef = useRef<HTMLDivElement>(null)
  const hintRef = useRef<HTMLDivElement>(null)
  const botHitsRef = useRef<BotHitBox[]>([])
  const celebrationsRef = useRef<CelebrationFx[]>([])
  const droppedRef = useRef<{ botId: string; at: number } | null>(null)
  const knownBotsRef = useRef<Set<string> | null>(null)
  const pointerRef = useRef<{
    start: [number, number]
    prev: [number, number]
    moved: boolean
    anchor?: CampusCell
    adjust: boolean
    pressed?: { type: 'person'; botId: string } | ProgramHit
    world?: { roomId: string; pointerId: number }
  } | null>(null)
  const activeWorld = useRef<string | undefined>(undefined)
  const lastZoomTextRef = useRef(100)

  const activeRoster = useMemo(
    () => (snapshot?.roster ?? []).filter((entry) => !entry.retired),
    [snapshot?.roster]
  )

  const participants = useMemo(() => new Map(snapshot?.roster.map(p => [p.botId, p])), [snapshot?.roster])
  const walkContacts = useMemo(() => snapshot?.secretary
    ? [...activeRoster, { botId: SECRETARY_ID, name: snapshot.secretary.name }]
    : activeRoster, [activeRoster, snapshot?.secretary])
  const neighbor = nearbyId && walkContacts.find(member => member.botId === nearbyId)
  const tasksByBot = useMemo(() => {
    const tasks = snapshot?.tasks
    const queue = snapshot?.queue
    return new Map(activeRoster.map(({ botId }) =>
      [botId, tasks && queue ? studioTasks(tasks, botId, queue) : []]))
  }, [snapshot?.tasks, snapshot?.queue, activeRoster])

  const roomMeeting = useMemo(() => {
    const meeting = snapshot?.meetings.find(m => m.id === meetingId && !m.archived)
    return meeting && { ...meeting, seats: meetingSeats(meeting) }
  }, [snapshot?.meetings, meetingId])
  const roomSlots = useMemo(() => new Map(snapshot?.layout.rooms.map(room => [room.id, room])), [snapshot?.layout.rooms])


  const campus = useCampusScene(snapshot, activeRoster, sceneProps, invitationRef, selectedRoomId)
  const programDirty = useRef(false)
  useEffect(() => {
    if (!campus.program || stillFrame) return
    programDirty.current = true
    loopControlRef.current.wake()
    return campus.program.attach(() => {
      programDirty.current = true
      loopControlRef.current.wake()
    })
  }, [campus.program, stillFrame])
  const { scene, terrain, paths, pods, park, grid, sessions, selecting, pickingPhase, activityLabel } = campus
  const showInterview = !!(watchingInterview && interview?.recruitment && interview.recruitment.stage !== 'failed' &&
    !stillFrame && !selectedRoomId && !audienceTaskId && !selecting)
  const interviewPath = useMemo(() => interviewRoute(paths), [paths])

  // Detect newly hired employee for bouncy drop-in animation
  useEffect(() => {
    const ids = new Set(activeRoster.map((e) => e.botId))
    if (knownBotsRef.current === null) {
      knownBotsRef.current = ids
      return
    }
    for (const id of ids) {
      if (!knownBotsRef.current.has(id)) {
        droppedRef.current = { botId: id, at: performance.now() / 1000 }
        break
      }
    }
    knownBotsRef.current = ids
  }, [activeRoster])

  const members = useMemo<PowerMember[]>(() => {
    const people = activeRoster.map(e => ({ id: e.botId, name: e.name, agent: e.config?.agentType ?? e.agentType ?? defaultAgent }))
    const secretary = snapshot?.secretary
    if (secretary) people.unshift({ id: secretary.id, name: secretary.name, agent: secretary.config?.agentType ?? defaultAgent })
    return people.filter((person): person is PowerMember => !!person.agent)
  }, [activeRoster, snapshot?.secretary, defaultAgent])

  const highlightedBots = useMemo(() => {
    if (quotaAgent && quotas.some(row => row.id === quotaAgent)) {
      return new Set(members.filter(m => m.agent === quotaAgent).map(m => m.id))
    }
    if (!highlightProjectId || !snapshot) return new Set<string>()
    const activity = projectActivity(snapshot.tasks, highlightProjectId, snapshot.queue)
    return new Set(activity.members)
  }, [highlightProjectId, snapshot, quotaAgent, quotas, members])

  const visitors = useMemo(() => {
    const byBot = new Map<string, Visitor>()
    // Grouped escalations have unique botIds, not one botId per task.
    const owners = new Map(snapshot?.tasks.map(task => [task.taskId, task.botId]))
    for (const task of snapshot?.recentCompleted ?? []) owners.set(task.taskId, task.botId)
    const queue = snapshot?.queue ?? []
    const present = audience && !queue.some(item => item.id === audience.id) ? [audience, ...queue] : queue
    for (const item of present) {
      for (const taskId of audienceIds(item)) {
        const botId = owners.get(taskId) ?? (item.botIds.length === 1 ? item.botIds[0] : undefined)
        if (!botId || !activeRoster.some(entry => entry.botId === botId)) continue
        const active = taskId === audience?.id
        if (active || !byBot.has(botId)) {
          byBot.set(botId, { taskId, botId, tone: item.tone, kind: item.kind, seat: active ? 'boss' : 0 })
        }
      }
    }
    return [...byBot.values()]
  }, [snapshot?.queue, snapshot?.tasks, snapshot?.recentCompleted, activeRoster, audience])

  const studios = useMemo(() => {
    const alerts = new Map(visitors.map(visitor => [visitor.botId, visitor]))
    const byRoom = new Map<string, ReturnType<typeof studioInfo>>()
    for (const { roomId, entry } of pods) {
      if (entry) byRoom.set(roomId, studioInfo(entry, tasksByBot.get(entry.botId) ?? [], alerts.get(entry.botId)))
    }
    return byRoom
  }, [pods, tasksByBot, visitors, locale])

  const waitingCount = useMemo(
    () => (snapshot?.queue ?? []).reduce((sum, q) => sum + Math.max(1, q.count), 0),
    [snapshot?.queue]
  )

  // A pending invitation can bring the boss to a seat only when no other room is being visited.
  const bossRoomId = selectedRoomId ?? (roomMeeting && requestsBoss(roomMeeting) ? roomMeeting.roomId : undefined)
  const bossSeat = bossRoomId && bossRoomId === roomMeeting?.roomId ? roomMeeting.seats.get(BOSS_ID) : undefined
  const bossTarget = useMemo(() => {
    if (audienceTaskId || walkingBoss || !bossRoomId) return
    const site = terrain.landmarks.get(bossRoomId)
    if (site?.space) {
      const [dx, dy] = site.space.standing
      const entrance = park.pick(site.x + dx, site.y + 74, bossRoomId)
      if (entrance) return bossSpaceRoute(bossRoomId, entrance, [site.x + dx, site.y + dy, site.z], paths)
      return
    }
    const pod = pods.find(p => p.roomId === bossRoomId)
    if (pod?.kind === 'studio') return bossRoute(pod.roomId, pod.u, pod.v, paths)
    if (pod?.kind !== 'meeting' || !bossSeat) return
    return bossMeetingRoute(meetingRoute(pod, [bossSeat.x * HALL_SCALE, bossSeat.y * HALL_SCALE], paths), paths)
  }, [pods, paths, terrain, park, bossRoomId, bossSeat?.x, bossSeat?.y, audienceTaskId, walkingBoss])

  const desks = useMemo(() => {
    const desks = new Map<string, ReturnType<typeof deskRoute>>()
    for (const pod of pods) if (pod.botId) desks.set(pod.botId, deskRoute(pod, paths))
    desks.set(SECRETARY_ID, deskRoute(undefined, paths))
    return desks
  }, [pods, paths])
  const meetingVisits = useMemo(() => {
    const pod = pods.find(p => p.kind === 'meeting')
    const visits = new Map<string, ReturnType<typeof meetingRoute>>()
    const waiting = new Set(visitors.map(v => v.botId))
    // Opening reception covers the room. Closing it brings the same meeting back to the front.
    const viewed = audienceTaskId ? undefined : selectedRoomId
    // Resolve physical presence once, even when a guest is also invited to a meeting.
    // Other live tabs still take their attendees away from work, but only the
    // displayed tab can call in a paused meeting or put people in visible seats.
    const attending = snapshot?.meetings.filter(m => m.status === 'active' || m.id === meetingId)
    const gatherings = [...(attending ?? []), ...sessions.values()]
    for (const id of desks.keys()) {
      const roomId = botMeetingPresence(id, gatherings, viewed, waiting.has(id))
      if (roomId && sessions.has(roomId)) {
        const location = sessions.get(roomId)?.locationId ?? roomId
        const site = terrain.landmarks.get(location)
        const entrance = site && park.pick(site.x, site.y + 74, location)
        if (entrance) visits.set(id, activityRoute(roomId, entrance, activityLabel))
        continue
      }
      if (!pod || roomId !== pod.roomId) continue
      const seat = roomMeeting?.seats.get(id)
      visits.set(id, meetingRoute(pod, seat && [seat.x * HALL_SCALE, seat.y * HALL_SCALE], paths))
    }
    return visits
  }, [desks, pods, paths, roomMeeting, meetingId, snapshot?.meetings, visitors, selectedRoomId, audienceTaskId, sessions, terrain, park, activityLabel])

  const spaceVisits = useMemo(() => {
    const routes = new Map<string, ReturnType<typeof activityRoute>>()
    for (const site of terrain.landmarks.values()) {
      if (!site.space?.world) continue
      const entrance = park.pick(site.x + site.space.standing[0], site.y + 74, site.roomId)
      if (entrance) routes.set(site.roomId, activityRoute(site.roomId, entrance, activityLabel))
    }
    return routes
  }, [terrain, park, activityLabel])

  // Latest props ref for rAF loop (zero stale closures, zero unnecessary restarts)
  const liveRef = useRef({
    campus, walkingBoss, canWalk, park, walkChatId, onWalkChat,
    interview, showInterview, interviewPath, onCandidateArrived, onOverviewReady, onSceneFrame,
    bossRobots,
    receiving: !!audienceTaskId,
    environment,
    pods,
    powerCells,
    grid,
    roomMeeting,
    participants,
    tasksByBot,
    roomSlots,
    desks,
    meetingVisits,
    spaceVisits,
    selectedRoomId,
    bossTarget,
    selectedTaskId,
    highlightedBots,
    visitors,
    snapshot,
    onSelectRoom,
    onOpenSecretary,
    onOpenAudience,
    onOpenProjects
  })
  liveRef.current = {
    campus, walkingBoss, canWalk, park, walkChatId, onWalkChat,
    interview, showInterview, interviewPath, onCandidateArrived, onOverviewReady, onSceneFrame,
    bossRobots,
    receiving: !!audienceTaskId,
    environment,
    pods,
    powerCells,
    grid,
    roomMeeting,
    participants,
    tasksByBot,
    roomSlots,
    desks,
    meetingVisits,
    spaceVisits,
    selectedRoomId,
    bossTarget,
    selectedTaskId,
    highlightedBots,
    visitors,
    snapshot,
    onSelectRoom,
    onOpenSecretary,
    onOpenAudience,
    onOpenProjects
  }

  const walkTo = useCallback((stop: PublicStop, talkTo?: string) => {
    if (liveRef.current.campus.program?.paused) return
    order.current = { stop, route: publicBoss(stop, paths), arrived: false, talkTo }
  }, [paths])

  function approachEmployee(botId: string) {
    if (botId === SECRETARY_ID) return onOpenSecretary()
    const person = walkersRef.current.find(w => w.botId === botId)
    if (!person || !canWalk || !walkingBoss) return
    canvasRef.current?.focus({ preventScroll: true })
    if (nearby.current.botId === botId) {
      onWalkChat(botId)
      return
    }
    const stop = park.beside(person, order.current?.stop ?? park.officeExit ?? pods[0])
    if (stop) walkTo(stop, botId)
  }

  useEffect(() => {
    if (!canWalk && !walkChatId) setManualWalk(false)
    if (!walkingBoss) order.current = null
    else if (!walkChatId) canvasRef.current?.focus({ preventScroll: true })
  }, [canWalk, walkChatId, walkingBoss])

  const computeCameraTarget = useCallback((focusId?: string, snap = false, preserve = false) => {
    const cam = cameraRef.current
    const { pods, campus, showInterview } = liveRef.current
    if (showInterview && !focusId) focusId = pods[0]?.roomId
    const { scene, selecting } = campus
    const currentPods = [...pods, ...scene.art.landmarks.values()]
    if (!cam.w || !cam.h || !currentPods.length) return

    // Reserve the supply platform and its labels only when a provider is enabled.
    const powered = liveRef.current.powerCells.length > 0
    const { extent, bounds } = sceneBounds(campus)
    const [gateX, gateY] = CHECK_IN
    bounds.push({ left: gateX - 166, right: gateX + 96, top: gateY - 104, bottom: gateY + 58 })
    for (const deck of scene.art.platforms) {
      if (deck.roomId === 'power' && !powered) continue
      const w = 118
      bounds.push({ left: deck.x - w, right: deck.x + w, top: deck.y - 90, bottom: deck.y + 84 })
    }
    const size = (p: typeof currentPods[number]) => p.kind === 'meeting' ? HALL_SCALE : 1
    let minX = -extent, maxX = extent
    let minY = selecting ? -148 : -74, maxY = Math.max(extent - 74, 104)
    for (const b of bounds) {
      minX = Math.min(minX, b.left)
      maxX = Math.max(maxX, b.right)
      minY = Math.min(minY, b.top)
      maxY = Math.max(maxY, b.bottom)
    }
    for (const p of currentPods) {
      const scale = size(p)
      const radius = p.kind === 'boss' ? OFFICE_RADIUS : 102 * scale
      minX = Math.min(minX, p.x - (p.kind === 'studio' && !p.u ? 132 : radius))
      maxX = Math.max(maxX, p.x + radius)
      minY = Math.min(minY, p.y - (p.kind === 'boss' ? OFFICE_TOP : 88 * scale))
      maxY = Math.max(maxY, p.y + 68 * scale)
    }
    const room = focusId && !selecting ? scene.art.landmarks.get(focusId)?.space?.bounds : undefined
    if (stillFrame && (stillFrame.area || !room)) {
      // No HUD or dock. Leave room for rooftops and overhanging landscape art.
      const { area } = stillFrame
      const top = minY - 148
      const bottom = maxY + 48
      const scale = area ? cam.w / area.width
        : Math.min(cam.w / (maxX - minX + 148), cam.h / (bottom - top))
      cam.cx = cam.gx = area?.x ?? (minX + maxX) / 2
      cam.cy = cam.gy = area?.y ?? (top + bottom) / 2
      cam.scale = cam.goal = cam.base = scale
      cam.manual = true
      return
    }
    const dock = stillFrame || liveRef.current.receiving ? 0 : showInterview ? 158 : cam.w < 690 ? 69 : 80
    const available = Math.max(120, cam.h - dock - 32)
    cam.base = Math.min((cam.w - 32) / (maxX - minX), available / (maxY - minY))
    if (preserve && cam.manual && cam.focusId === focusId && cam.scale) return
    if (hintRef.current) hintRef.current.hidden = true
    cam.manual = false
    cam.focusId = focusId
    const focused = focusId && !selecting ? currentPods.find(p => p.roomId === focusId) : undefined
    const office = focused?.kind === 'boss'
    if (room) {
      cam.goal = Math.min((cam.w - 32) / (room.right - room.left), available / (room.bottom - room.top))
      cam.gx = (room.left + room.right) / 2
      cam.gy = (room.top + room.bottom) / 2 + dock / (2 * cam.goal)
    } else {
      cam.goal = focused ? Math.min(cam.w / (office ? 2 * OFFICE_RADIUS + 26 : 237), available / (office ? OFFICE_TOP + 94 : 162)) / size(focused) : cam.base
      cam.gx = focused?.x ?? (minX + maxX) / 2
      cam.gy = (focused ? focused.y - (office ? 42 : 12) : (minY + maxY) / 2) + dock / (2 * cam.goal)
    }

    if (snap || !cam.scale) {
      cam.cx = cam.gx
      cam.cy = cam.gy
      cam.scale = cam.goal
    }
    loopControlRef.current.wake()
  }, [stillFrame])

  const takeCamera = useCallback(() => {
    const cam = cameraRef.current
    if (activeWorld.current && !cam.manual) {
      cam.gx = cam.cx
      cam.gy = cam.cy
      cam.goal = cam.scale
    }
    cam.manual = true
  }, [])

  const zoomBy = useCallback((mult: number, x?: number, y?: number) => {
    const cam = cameraRef.current
    if (!cam.w || !cam.h || !cam.goal) return
    hideHint()
    takeCamera()
    const px = x ?? cam.w / 2
    const py = y ?? cam.h / 2
    const next = Math.max(cam.base * 0.55, Math.min(7, cam.goal * mult))
    cam.gx += (px - cam.w / 2) * (1 / cam.goal - 1 / next)
    cam.gy += (py - cam.h / 2) * (1 / cam.goal - 1 / next)
    cam.goal = next
    loopControlRef.current.wake()
  }, [hideHint, takeCamera])

  useImperativeHandle(
    ref,
    () => ({
      fit() {
        setManualWalk(false)
        arrivals.current = null
        computeCameraTarget(undefined, false)
      },
      toggleDirectory(menu) {
        directory.current?.toggle(menu)
      },
      focusRoom(roomId?: string) {
        cameraRef.current.selectedAt = performance.now() / 1000
        computeCameraTarget(roomId, false)
      },
      celebrate(botId: string, kind: 'approve' | 'revise') {
        celebrationsRef.current.push({
          botId,
          kind,
          startedAt: performance.now() / 1000
        })
        loopControlRef.current.wake()
      }
    }),
    [arrivals, computeCameraTarget]
  )

  useEffect(() => {
    pausedRef.current = canvasPaused
    loopControlRef.current.sync()
  }, [canvasPaused])

  useEffect(() => {
    if (!stillFrame) loopControlRef.current.wake()
  }, [
    stillFrame, snapshot, light, selectedRoomId, pods, quotas, bossRobots,
    walkChatId, walkingBoss, locale, campus.terrain, campus.design,
    campus.invitation, campus.selecting, campus.animating, showInterview, highlightedBots
  ])

  useEffect(() => cancelHover, [cancelHover])

  // Re-focus camera smoothly whenever selectedRoomId or pod count changes
  useEffect(() => {
    if (selectedRoomId || audienceTaskId || showInterview) arrivals.current = null
    if (cameraRef.current.focusId !== selectedRoomId) cameraRef.current.selectedAt = performance.now() / 1000
    computeCameraTarget(selectedRoomId, false, !audienceTaskId)
  }, [selectedRoomId, pods, selecting, hasStation, computeCameraTarget, arrivals, audienceTaskId, showInterview])

  useEffect(() => {
    cameraRef.current.hoveredCell = undefined
    if (selecting || campus.animating) computeCameraTarget()
  }, [selecting, pickingPhase, campus.campusSize, computeCameraTarget])

  // Notify backend of canvas presence for frame streaming efficiency
  useEffect(() => {
    if (stillFrame) return
    const syncPresence = () => {
      void store.setPresence(!document.hidden).catch(() => {})
    }
    syncPresence()
    document.addEventListener('visibilitychange', syncPresence)
    return () => {
      document.removeEventListener('visibilitychange', syncPresence)
      void store.setPresence(false).catch(() => {})
    }
  }, [store, stillFrame])

  // ResizeObserver + 60fps isometric render loop
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || (stillFrame && captured.current === stillFrame)) return
    const rehearsal = stillFrame?.rehearsal
    const reducedMotion = rehearsal ? { matches: false } : window.matchMedia('(prefers-reduced-motion: reduce)')
    const REHEARSAL_SLICE_MS = 8
    let disposed = false
    let rehearsalTimer: number | undefined

    const runRehearsal = (steps: CampusRehearsal['steps'], index = 0) => {
      if (disposed) return
      const sliceStart = performance.now()
      while (index < steps.length) {
        drawFrame(steps[index].time * 1000, true, steps[index])
        index++
        if (disposed) return
        if (index < steps.length && performance.now() - sliceStart >= REHEARSAL_SLICE_MS) {
          rehearsalTimer = window.setTimeout(() => runRehearsal(steps, index), 0)
          return
        }
      }
      releaseBuffers()
    }

    const handleResize = () => {
      const cam = cameraRef.current
      if (!stillFrame) refreshCanvasBox()
      const w = stillFrame?.width ?? canvas.clientWidth
      const h = stillFrame?.height ?? canvas.clientHeight
      if (!w || !h) return
      const dpr = stillFrame ? 1 : Math.min(2, window.devicePixelRatio || 1)
      if (!stillFrame && cam.w === w && cam.h === h && cam.dpr === dpr) return
      cam.w = w
      cam.h = h
      cam.dpr = dpr
      canvas.width = Math.round(w * cam.dpr)
      canvas.height = Math.round(h * cam.dpr)
      computeCameraTarget(liveRef.current.selectedRoomId, cam.scale === 0, true)
      // Changing the backing size erases the canvas. Repaint before the
      // browser presents the resized studio, without starting another loop.
      if (rehearsal) {
        window.clearTimeout(rehearsalTimer)
        runRehearsal(rehearsal.steps, 0)
      } else drawFrame(performance.now(), true)
    }

    const plateRects: { x: number; y: number; w: number }[] = []
    const speakers: Stroller[] = []
    const placePlate = (key: string, worldX: number, worldY: number, hidden: boolean) => {
      const el = plateEls.current.get(key)
      if (!el) return
      const cam = paintedCamRef.current
      const { x: sx, y: sy } = worldToScreen(cam, worldX, worldY)
      if (!hidden && speakers.some(p =>
        Math.abs(p.x - worldX) * cam.scale < 76 + 14 * cam.scale &&
        Math.abs(p.y - 22 - worldY) * cam.scale < 18 + 16 * cam.scale)) hidden = true
      if (!hidden && cam.scale < 0.85 && !liveRef.current.selectedRoomId) {
        const w = key.startsWith('__') || key === LIBRARY_ID ? 56 : 39
        if (plateRects.some(r => Math.abs(r.x - sx) < r.w + w && Math.abs(r.y - sy) < 26)) hidden = true
        else plateRects.push({ x: sx, y: sy, w })
      }
      if (el.hidden !== hidden) el.hidden = hidden
      if (!hidden) {
        const transform = `translate(${sx}px, ${sy}px) translate(-50%, -50%)`
        if (el.style.transform !== transform) el.style.transform = transform
      }
    }

    const walks = new Map<string, ReturnType<typeof startVisit>>()
    const interviews = new Interview()
    // Reserve a visitor's cushion during their report so everyone else stays put.
    const sofa = new Map<string, number>()
    let inAisleToDesk: string | undefined
    const strolls = new IdleStrolls()
    const strollRoutes = new WeakMap<PublicStop, ReturnType<typeof publicVisit>>()
    const animation = createAnimation()
    let sceneMoving = false
    const bossWalk: BossWalk = { distance: 0 }
    let lastFootprint: string | undefined
    let openConnections: string | undefined
    let lastArt = ''
    let walking = false
    let arrivedSpace: string | undefined
    let arrivedAt = 0
    let employeeTurn = 0
    let resumedWork = false
    const handoffs = new Map<string, { key: string; at: number }>()
    // Live deliveries only. Several assignments to one desk share a single visit.
    const dispatchQueue = new Set<string>()
    let assignment: { botId: string; route: ReturnType<typeof dispatchRoute>; elapsed: number } | undefined
    const off = stillFrame ? undefined : store.onEvent(event => {
      if (event.type === 'frame' && !reducedMotion.matches) {
        for (const pulse of event.pulses ?? []) {
          if (pulse.kind === 'secretary_dispatch') dispatchQueue.add(pulse.botId)
        }
      }
      if (event.type === 'meeting') {
        const m = event.meeting
        if (m.archived) handoffs.delete(m.id)
        else if (event.message) handoffs.set(m.id, {
          key: `${m.messageCount}:${m.lastSpeakerId}:${m.lastText}`, at: performance.now() / 1000
        })
      }
      wakeLoop()
    })

    let lastView = ''
    let hintLocale = getLanguage().locale
    let paintedLocale = hintLocale
    let lastScale = 0
    let lastLight: typeof light | undefined
    let lastInviteEl: HTMLElement | null = null
    let lastInviteTransform = ''
    let lastInviteTailOffset = Number.NaN
    let lastInviteW = 0
    let lastInvitePositioned = false
    let lastInviteNotify: ((positioned: boolean) => void) | undefined
    const inviteObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(entries => {
      const entry = entries.at(-1)
      if (!entry) return
      const width = entry.borderBoxSize?.[0]?.inlineSize || entry.contentRect.width
      if (width > 0) {
        lastInviteW = width
        lastInviteTailOffset = Number.NaN
      }
    })
    let base: { canvas: HTMLCanvasElement; key: string } | undefined
    let ground: { canvas: HTMLCanvasElement; art: typeof scene.art; powered: boolean } | undefined
    let lastSortPods: typeof pods | undefined
    let lastSortLandmarks: unknown
    let lastSortPlatforms: unknown
    let lastSortPowered = false
    let cachedSortEntities: { roomId: string; kind: string; y: number; z?: number; cells?: readonly CampusCell[] }[] = []
    let rafId = 0
    let idleTimer: number | undefined
    let sampleTimer: number | undefined
    let prevMs = 0
    let worldTarget: { gx: number; gy: number; goal: number } | undefined
    let lastHz = 0
    let nextPaint = 0
    let lastInvitation: { id: string; turn: number; started: number } | undefined

    const isSuspended = () => !stillFrame && (document.hidden || pausedRef.current)
    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
      if (idleTimer !== undefined) {
        window.clearTimeout(idleTimer)
        idleTimer = undefined
      }
    }
    const scheduleNext = (delayMs = 0) => {
      if (disposed || stillFrame || isSuspended()) {
        stopLoop()
        return
      }
      if (rafId || idleTimer !== undefined) return
      if (delayMs > 20) {
        idleTimer = window.setTimeout(() => {
          idleTimer = undefined
          if (!disposed && !stillFrame && !isSuspended() && !rafId) {
            rafId = requestAnimationFrame(drawFrame)
          }
        }, Math.max(0, Math.floor(delayMs - 8)))
      } else {
        rafId = requestAnimationFrame(drawFrame)
      }
    }
    const wakeLoop = () => {
      if (disposed || stillFrame || isSuspended()) return
      nextPaint = 0
      if (idleTimer !== undefined) {
        window.clearTimeout(idleTimer)
        idleTimer = undefined
      }
      if (!rafId) rafId = requestAnimationFrame(drawFrame)
    }
    const syncLoop = () => {
      if (disposed || stillFrame) return
      if (isSuspended()) {
        stopLoop()
        prevMs = 0
      } else {
        prevMs = 0
        wakeLoop()
      }
    }
    loopControlRef.current = { sync: syncLoop, wake: wakeLoop }

    const renderErrors = new Map<string, number>()
    const REPORT_INTERVAL_MS = 5_000
    const reportRenderError = (label: string, error: unknown) => {
      if (isRulesResetError(error)) {
        liveRef.current.campus.recoverWasmReset?.()
        return
      }
      const now = performance.now()
      const last = renderErrors.get(label) ?? -Infinity
      if (now - last >= REPORT_INTERVAL_MS) {
        renderErrors.set(label, now)
        console.error(`[CampusCanvas] isolated render failure (${label})`, error)
      }
    }
    const paintIsolated = <R,>(ctx: CanvasRenderingContext2D, label: string, fn: () => R): R | undefined => {
      ctx.save()
      try {
        return fn()
      } catch (error) {
        reportRenderError(label, error)
        return undefined
      } finally {
        ctx.restore()
      }
    }

    const drawFrame = (ms: number, resized = false, step?: CampusRehearsal['steps'][number]) => {
      if (!resized) rafId = 0
      if (!stillFrame && isSuspended()) return
      let scheduleDelay: number | null = 0
      try {
        scheduleDelay = paintFrame(ms, resized, step)
      } catch (error) {
        if (stillFrame) throw error
        reportRenderError('drawFrame', error)
      }
      if (!resized && !stillFrame && !isSuspended() && scheduleDelay !== null) {
        scheduleNext(scheduleDelay)
      }
    }

    const paintFrame = (ms: number, resized = false, step?: CampusRehearsal['steps'][number]): number | null => {
      let cam = cameraRef.current
      if (!cam.w || !cam.h) return null

      const nowSec = step?.time ?? ms / 1000
      const interval = resized ? 0 : animation?.cadence.sample(ms) ?? 0
      // A space can frame a different point or zoom than the lot's default.
      // Compare with the target actually used by the camera, until the user takes it.
      const worldId = activeWorld.current
      const aim = !cam.manual && worldId && worldTarget ? worldTarget : cam
      const moving =
        sceneMoving || liveRef.current.campus.animating ||
        arrivals.current !== null ||
        // An automatic return in the overview moves like other campus walkers.
        // advanceBoss uses elapsed time, so the route and speed are unchanged.
        (walking && !!bossWalk.target) ||
        Math.abs(aim.goal - cam.scale) > 0.001 ||
        Math.abs(aim.gx - cam.cx) + Math.abs(aim.gy - cam.cy) > 0.2 ||
        nowSec - cam.selectedAt < 1.1 ||
        celebrationsRef.current.length > 0 ||
        (droppedRef.current !== null && nowSec - droppedRef.current.at < 1.8)

      // Keep the campus clock running for people and weather even when a space
      // pauses. Carry the deadline across rAF ticks on non-60 Hz displays.
      const worldHz = worldId ? liveRef.current.campus.worldCadence(worldId) ?? 60 : 0
      const hz = moving ? 0 : worldHz || 20
      // Repaint on the first visible frame after a switch, even for a slow
      // world. Keep the current camera, walks and animation loop intact.
      const frameLocale = getLanguage().locale
      if (hz) {
        const period = 1000 / hz
        if (resized || programDirty.current || frameLocale !== paintedLocale || hz !== lastHz || !nextPaint || ms - nextPaint >= period) nextPaint = ms
        if (ms + 1 < nextPaint) return nextPaint - ms
        nextPaint += period
      }
      lastHz = hz
      programDirty.current = false
      paintedLocale = frameLocale

      const paintStart = animation || stillFrame?.profile ? performance.now() : 0
      animation?.cache.beginFrame()
      const dt = prevMs ? Math.max(0, Math.min(0.07, (ms - prevMs) / 1000)) : 0.016
      prevMs = ms

      const { snapshot: snap, pods: currentPods, campus, park, walkingBoss, walkChatId } = liveRef.current
      const { design, selecting, animating: building, places, invitation, scene } = campus
      const transition = advanceScene(animation, campus, dt, reducedMotion.matches)
      const { currentArt, visibleScene, roomArt, stage, landmarks, actor: sceneActor } = transition
      sceneMoving = transition.moving
      const rawSurface = currentArt.paths?.surface
      let surface = rawSurface
      if (rawSurface && !isSurfaceCurrent(rawSurface)) {
        campus.recoverWasmReset?.()
        surface = undefined
      }
      const officeSite = currentPods[0]
      const { power: station } = currentArt.services
      const bossHome = { x: officeSite.x + (officeSite.facing === 'right' ? -1 : 1) * BOSS_SEAT[0], y: officeSite.y + BOSS_SEAT[1] }
      const take = rehearsal?.sample(nowSec, new Map([
        [BOSS_ID, bossHome] as const,
        ...Array.from(liveRef.current.desks, ([id, route]) => [id, route.points.at(-1)!] as const)
      ]), store.actors, store.robots, snap?.roster ?? [])
      const actors = take?.actors ?? store.actors
      if (lastFootprint !== undefined && lastFootprint !== currentArt.footprint) {
        walks.clear()
        assignment = undefined
        strolls.reset()
        order.current = null
        bossWalk.route = undefined
        bossWalk.target = undefined
        bossWalk.distance = 0
        arrivals.current = null
      }
      const connections = currentArt.paths?.access?.openConnections
      const reroute = lastFootprint === currentArt.footprint && connections !== openConnections
      lastFootprint = currentArt.footprint
      openConnections = connections
      if (reroute && order.current) {
        const updated = reroutePublicStop(order.current.stop, park, currentArt.paths)
        order.current = updated ? { ...order.current, ...updated } : null
      }
      if (cam.manual || reducedMotion.matches) arrivals.current = null
      if (arrivals.current === undefined && snap) arrivals.current = startArrivals(snap, currentPods, currentArt.paths)
      const pending = arrivals.current?.people
      const T = reducedMotion.matches ? 1 : nowSec
      const opening = arrivals.current && advanceArrivals(arrivals.current, dt, T)
      if (!opening?.closeUp) liveRef.current.onOverviewReady?.()
      if (opening && !opening.closeUp && !opening.checkInAlpha && !pending?.size) arrivals.current = null

      if (lastArt !== scene.art.behaviorKey) {
        artRuntime?.reset(scene.art)
        lastArt = scene.art.behaviorKey
      }
      const observers = building || stillFrame ? undefined : campus.observers
      function visit(roomId: string, actor: 'boss' | 'employee', point: { x: number; y: number }, entered: boolean, interior = false) {
        artRuntime?.visit(interior ? 'inside:' + roomId : roomId, actor, point, entered)
        if (entered) observers?.enter(roomId, actor)
      }
      const trip = walkingBoss ? order.current : null
      const program = stillFrame ? undefined : campus.program
      const paused = walkingBoss && program?.paused
      const target = trip?.route ?? (pending?.has(BOSS_ID) ? undefined : liveRef.current.bossTarget)
      if (reroute) rejoinNetwork(bossWalk, target, park.routeAt, stop => publicBoss(stop, currentArt.paths))
      const bossAvatar = snap?.config.bossAvatar ?? DEFAULT_BOSS_AVATAR
      const positioned = take?.positions.get(BOSS_ID)
      const traveling = positioned ? undefined : stillFrame?.walkPosition ?? advanceBoss(bossWalk, target,
        paused || walkChatId ? 0 : characters?.travel(BOSS_ID, bossAvatar, dt) ?? dt,
        (reducedMotion.matches && !paused) || !!stillFrame)
      const boss = positioned ? {
        ...positioned, z: 0, roomId: '', distance: 0, returning: false, public: true,
        arrived: !positioned.moving, remaining: 0, behindDesk: false, atOffice: false,
        inStudio: false, insideDoor: false, door: 0, officeDoor: 0
      } : traveling
      if (trip && boss?.arrived) {
        if (trip.stop.landmarkId) visit(trip.stop.landmarkId, 'boss', boss, !trip.arrived)
        trip.arrived = true
      }
      if (walking && boss?.arrived) arrivedAt = nowSec
      walking = !!boss && !boss.arrived && !paused
      if (!boss?.insideDoor) resumedWork = false
      if (!boss?.inStudio) employeeTurn = 0
      // Keep the user's zoom and pan. Only scroll when a new destination
      // would take the boss beyond the visible ground or under the dock.
      if (trip && !trip.arrived && !paused && !pointerRef.current) {
        const w = Math.max(1, cam.w / 2 - 64) / cam.goal
        const h = Math.max(1, cam.h / 2 - 98) / cam.goal
        cam.gx = Math.max(trip.stop.x - w, Math.min(trip.stop.x + w, cam.gx))
        cam.gy = Math.max(trip.stop.y - h, Math.min(trip.stop.y + h, cam.gy))
      }
      const focusedId = liveRef.current.showInterview ? officeSite.roomId : liveRef.current.selectedRoomId
      const site = focusedId ? currentArt.landmarks.get(focusedId) : undefined
      // A disconnected building can still be inspected without inventing an arrival.
      const inside = site?.space && (!target || (boss?.insideDoor && boss.roomId === site.roomId)) ? site : undefined
      const visitor = inside && boss?.arrived && boss.roomId === inside.roomId ? boss : undefined
      const readyRoom = inside && (visitor || !target) ? inside : undefined
      activeWorld.current = readyRoom?.space?.world ? readyRoom.roomId : undefined
      let { gx, gy, goal } = cam
      worldTarget = undefined
      if (readyRoom?.space?.world && !cam.manual && !stillFrame && !building) {
        const view = campus.worldDraw.camera(readyRoom, campus.worldFrame(readyRoom.roomId))
        if (view) {
          goal *= view.zoom
          gx = view.x
          gy = view.y + (cam.w < 690 ? 69 : 80) / (2 * goal)
          worldTarget = { gx, gy, goal }
        }
      }
      const cameraTarget = transition.camera(cam, goal)
      if (cameraTarget) ({ gx, gy, goal } = cameraTarget)
      if (opening?.closeUp) {
        const dock = cam.w < 690 ? 69 : 80
        const scale = Math.min(cam.w / 414, Math.max(120, cam.h - dock) / 236)
        gx += (CHECK_IN[0] + 8 - gx) * opening.closeUp
        gy += (CHECK_IN[1] - 35 + dock / (2 * scale) - gy) * opening.closeUp
        goal += (scale - goal) * opening.closeUp
      }
      const lerp = reducedMotion.matches || opening?.closeUp ? 1 : 1 - Math.exp(-dt * 8)
      cam.cx += (gx - cam.cx) * lerp
      cam.cy += (gy - cam.cy) * lerp
      cam.scale += (goal - cam.scale) * lerp
      if (take?.focus) {
        cam.cx = take.focus.x
        cam.cy = take.focus.y
        cam.scale = take.zoom
      }
      // A temporary program shot is paint-only. Preserve the user's actual
      // pan, zoom, goals and the camera used for campus navigation.
      const shot = campus.program?.camera
      if (shot && !take && !focusedId && !building) {
        cam = { ...cam, cx: shot.x, cy: shot.y, scale: shot.scale * Math.min(cam.w / 900, cam.h / 600) }
      }
      paintedCamRef.current = cam

      const ctx = canvas.getContext('2d')
      if (!ctx) {
        if (stillFrame) throw new Error(tr('campus.previewFailed'))
        return null
      }
      ctx.imageSmoothingEnabled = false
      ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0)
      ctx.clearRect(0, 0, cam.w, cam.h)

      const {
        environment: ambient,
        bossRobots,
        powerCells: cellsOnDeck,
        grid: cells,
        roomMeeting: displayedMeeting,
        participants,
        tasksByBot,
        roomSlots: slots,
        desks: homeRoutes,
        meetingVisits: reserved,
        spaceVisits,
        selectedTaskId: selTaskId,
        highlightedBots: hiBots,
        visitors: queuedVisitors
      } = liveRef.current

      const override = take?.environment.light ?? stillFrame?.weather
      const environment = override ? { ...ambient, ...take?.environment,
        light: { ...ambient.light, ...override } } : ambient
      const light = currentArt.weather(environment.light)

      // Employees enter along the same public aisles used for shared activity invitations.
      // Only arrived participants transfer to the moving object or seat.
      let meetings = reserved
      if (!building && !stillFrame) for (const [id, route] of spaceVisits) {
        for (const employee of campus.worldParticipants(id)) {
          if (!participants.has(employee) || meetings.has(employee) || queuedVisitors.some(v => v.botId === employee)) continue
          if (meetings === reserved) meetings = new Map(reserved)
          meetings.set(employee, route)
        }
      }

      // Expire finished celebrations
      celebrationsRef.current = take?.effects ?? celebrationsRef.current.filter((fx) => nowSec - fx.startedAt < 2.2)

      const robotsByBot = new Map<string, RobotState[]>()
      for (const robot of take?.robots ?? store.robots.values()) {
        if (robot.state === 'done' || robot.state === 'failed') continue
        const list = robotsByBot.get(robot.botId)
        if (list) list.push(robot)
        else robotsByBot.set(robot.botId, [robot])
      }

      botHitsRef.current = []
      seatHits.current = []
      plateRects.length = 0
      const destinations = new Map<string, Visitor>()
      visitorHits.current = []
      for (const id of sofa.keys()) {
        if (!queuedVisitors.some(v => v.botId === id)) sofa.delete(id)
      }
      // On a switch, let the previous visitor clear the aisle before the next stands up.
      const previousGuest = inAisleToDesk
      inAisleToDesk = undefined
      const receiving = queuedVisitors.some(visitor => visitor.seat === 'boss')
      let queue = 0
      let waitingAtDesk = 0
      let studioHost: string | undefined
      for (const visitor of queuedVisitors) {
        if (pending?.has(visitor.botId) || meetings.has(visitor.botId)) continue
        const id = visitor.botId
        // A studio visit takes precedence over waiting on the sofa. Keep the
        // pending item and reserved seat so the employee can return afterwards.
        const home = homeRoutes.get(id)
        if (home?.kind === 'studio' && home.roomId === liveRef.current.bossTarget?.roomId) {
          studioHost = id
          continue
        }
        // Keep a returning speaker's cushion, but only assign new seats to people waiting.
        if (visitor.seat === 'boss' && (!previousGuest || previousGuest === id || reducedMotion.matches)) {
          destinations.set(id, visitor)
          continue
        }
        queue++
        if (!sofa.has(id) && sofa.size < SOFA_SEATS.length) {
          const taken = new Set(sofa.values())
          sofa.set(id, SOFA_SEATS.findIndex((_, i) => !taken.has(i)))
        }
        const seat = sofa.get(id)
        if (seat !== undefined) destinations.set(id, { ...visitor, seat })
        // A visitor called in from an overflow desk has no cushion to return to.
        // Hold their place while they have more to report, until the next person is called.
        else if (!receiving && walks.get(id)?.target.kind === 'office') destinations.set(id, { ...visitor, seat: 'boss' })
        else waitingAtDesk++
      }

      type Traveler = NonNullable<ReturnType<typeof advanceVisit>> & {
        botId: string; visitor?: Visitor; avatar?: AvatarSpec; beat: number
      }
      const travelers = new Map<string, Traveler>()
      const seated = new Map<string, string>()
      const guest = interviews.advance(liveRef.current.interview, liveRef.current.showInterview,
        liveRef.current.interviewPath, dt, reducedMotion.matches, characters)
      let officeDoor = Math.max(boss?.officeDoor ?? 0, guest?.officeDoor ?? 0)
      const entering = new Map(opening?.walkers.map(w => [w.person.id, w]))
      for (const walker of entering.values()) officeDoor = Math.max(officeDoor, walker.officeDoor)
      const bossArrival = entering.get(BOSS_ID)
      const secretaryArrival = entering.get(SECRETARY_ID)
      const inHall = new Set(opening?.walkers.filter(w => !w.behindDesk && !w.inStudio && !w.atOffice))
      const hidePlates = walkingBoss || selecting || !!opening?.closeUp || liveRef.current.showInterview
      let greeting = false
      const speakerId = invitation?.botId
      const canGreet = speakerId && !boss && !focusedId && !queuedVisitors.length && !pending?.has(BOSS_ID)
        && !meetings.has(speakerId) && !robotsByBot.has(speakerId)
        && isAvailable(snap, speakerId, actors.get(speakerId)?.activity)
      const visitBoss = canGreet && invitation?.approach
      if (invitation && (lastInvitation?.id !== invitation.id || lastInvitation.turn !== invitation.turn)) {
        lastInvitation = { id: invitation.id, turn: invitation.turn, started: nowSec }
      }
      const invitationGreeting = canGreet && lastInvitation && !invitation?.thinking && !reducedMotion.matches &&
        nowSec - lastInvitation.started < GREETING_SECONDS ? invitation?.greeting : undefined
      const idleGreeting = !invitation && !queuedVisitors.length && !opening && !stillFrame && !take &&
        !building && !selecting && !reducedMotion.matches ? campus.idleGreeting : undefined
      const parkGreeting = !focusedId && !boss ? idleGreeting : undefined
      for (const id of walks.keys()) {
        if (!homeRoutes.has(id)) walks.delete(id)
      }
      const waiting = new Set(queuedVisitors.map(person => person.botId))
      // The task is already running. Wait for the overview and an available studio
      // without taking either person out of a real meeting, interview or audience.
      if (reducedMotion.matches) dispatchQueue.clear()
      const occupied = (id: string) => meetings.has(id) || pending?.has(id) || waiting.has(id) || speakerId === id
      const canDeliver = !guest && !opening && !building && !selecting && !occupied(SECRETARY_ID)
      if (assignment && (!canDeliver || !dispatchQueue.has(assignment.botId) || occupied(assignment.botId) ||
        homeRoutes.get(assignment.botId)?.roomId !== assignment.route.roomId || boss?.roomId === assignment.route.roomId)) {
        assignment = undefined
      }
      if (!assignment && canDeliver && liveRef.current.canWalk && !walkingBoss && !focusedId) {
        for (const botId of dispatchQueue) {
          if (occupied(botId)) continue
          const pod = currentPods.find(p => p.kind === 'studio' && p.botId === botId)
          if (!pod) {
            dispatchQueue.delete(botId)
            continue
          }
          if (boss?.roomId === pod.roomId) continue
          assignment = { botId, route: dispatchRoute(pod, currentArt.paths), elapsed: 0 }
          break
        }
      }
      const walkers: Stroller[] = []
      const director = campus.strollDirector
      const chat = !director?.inForeground || (liveRef.current.canWalk && !focusedId && !reroute && !opening &&
        !building && !selecting && !queuedVisitors.length && !stillFrame && !reducedMotion.matches &&
        participants.size > 1 && !!speechRef.current && director.inForeground())
        ? director : undefined
      const idle = (id: string) => !pending?.has(id) && !waiting.has(id) && !meetings.has(id) &&
        participants.has(id) && isIdleEmployee(id, actors.get(id), tasksByBot.get(id), robotsByBot.has(id))
      const secretaryActor = actors.get(SECRETARY_ID)
      const busy = secretaryActor ? secretaryActor.activity !== 'idle' || secretaryActor.taskCount > 0
        : (snap?.secretary.busyThreads ?? 0) > 0
      const secretaryIdle = !!snap && snap.secretary.presetId !== null && !busy && !guest && !queuedVisitors.length &&
        !pending?.has(SECRETARY_ID) && !meetings.has(SECRETARY_ID) && focusedId !== officeSite.roomId
      const company = chat?.inForeground && chat.available?.() !== false ? { park, idle, chooseCompanion: chat.chooseCompanion } : undefined
      strolls.begin(dt, park, homeRoutes.keys(), company && chat?.lookingFor ? id => {
        const wanted = chat.lookingFor?.(id)
        return wanted && idle(id) && idle(wanted) ? wanted : undefined
      } : undefined)
      // One body at a time: walking, seated in a meeting, visiting the boss or at its desk.
      for (const [botId, home] of homeRoutes) {
        const placement = take?.positions.get(botId)
        if (placement) {
          travelers.set(botId, {
            ...placement, botId, z: 0, beat: T, arrived: !placement.moving, scale: .91, public: true,
            behindDesk: false, inStudio: false, atOffice: false, onSofa: false, door: 0, officeDoor: 0, label: '',
            avatar: botId === SECRETARY_ID ? snap?.secretary.avatar : participants.get(botId)?.avatar
          })
          continue
        }
        const delivery = botId === SECRETARY_ID ? assignment?.route : undefined
        const available = !delivery && assignment?.botId !== botId && !stillFrame && !reducedMotion.matches && !building && !selecting && !opening &&
          (speakerId !== botId || (!visitBoss && walks.has(botId))) &&
          home.roomId !== focusedId && boss?.roomId !== home.roomId && (botId === SECRETARY_ID ? secretaryIdle : idle(botId))
        const paused = available && (speakerId === botId || strolls.chatting(botId) || walkChatId === botId || trip?.talkTo === botId ||
          (walkingBoss && nearby.current.botId === botId && nearby.current.until > nowSec))
        const stop = strolls.plan(botId, available, !walks.has(botId), paused ? dt : 0, botId === SECRETARY_ID ? undefined : company)
        if (pending?.has(botId)) continue
        const visitor = destinations.get(botId)
        const meeting = meetings.get(botId)
        const visiting = visitBoss && botId === speakerId
        let destination = meeting ?? (visitor ? audienceRoute(visitor.seat, currentArt.paths) : visiting ? audienceRoute('boss', currentArt.paths) : delivery)
        if (!destination && stop) {
          destination = strollRoutes.get(stop) ?? publicVisit(stop)
          strollRoutes.set(stop, destination)
        }
        let walk = walks.get(botId)
        if (!walk) {
          if (!destination) continue
          walk = startVisit(home)
          walks.set(botId, walk)
        } else if (reroute) rejoinNetwork(walk, destination ?? home, park.routeAt, publicVisit)
        const avatar = botId === SECRETARY_ID ? receptionAvatar(snap?.secretary.avatar ?? DEFAULT_SECRETARY_AVATAR)
          : participants.get(botId)?.avatar
        const beat = T + (typeof visitor?.seat === 'number' ? visitor.seat * 1.67 : 0)
        const travelTime = paused && stop ? 0 : characters?.travel(botId, avatar, dt) ?? dt
        const position = advanceVisit(walk, destination ?? home, travelTime, reducedMotion.matches, botId === studioHost)
        if (!position) {
          walks.delete(botId)
          if (botId === studioHost && boss?.arrived) arrivedAt = nowSec
          continue
        }
        if (stop && position.public && position.arrived) {
          const entered = strolls.arrive(botId)
          if (stop.landmarkId) visit(stop.landmarkId, 'employee', position, entered)
        }
        if (position.arrived && meeting) {
          seated.set(botId, meeting.roomId)
          continue
        }
        if (visiting && position.arrived) position.label = tr('campus.talking')
        travelers.set(botId, { ...position, botId, visitor, avatar, beat })
        if (stop && position.public && !position.inStudio && !position.behindDesk && !position.atOffice) {
          walkers.push({ botId, x: position.x, y: position.y, z: position.z })
        }
        officeDoor = Math.max(officeDoor, position.officeDoor)
        if (position.atOffice && !position.onSofa) {
          if (visitor?.seat === 'boss' || previousGuest === botId) inAisleToDesk = botId
          if (position.arrived) greeting = true
        }
      }

      const secretary = travelers.get(SECRETARY_ID)
      const secretaryRoute = walks.get(SECRETARY_ID)?.route
      const dispatchRoom = secretary?.inStudio && secretaryRoute?.kind === 'dispatch' ? secretaryRoute.roomId : undefined
      const briefing = assignment && secretary?.arrived && dispatchRoom === assignment.route.roomId &&
        !travelers.has(assignment.botId) && !seated.has(assignment.botId) ? assignment : undefined
      if (briefing) {
        briefing.elapsed += dt
        if (briefing.elapsed >= 2.6) {
          dispatchQueue.delete(briefing.botId)
          assignment = undefined
        }
      }
      const explaining = briefing && briefing.elapsed < 1.4
      const greetingAge = boss?.arrived && !reducedMotion.matches ? nowSec - arrivedAt : undefined
      walkersRef.current = walkers
      const requested = trip?.talkTo
      const inReach = boss?.public && boss.arrived && walkingBoss
        ? walkers.filter(w => park.withinReach(boss, w)).sort((a, b) =>
          Math.hypot(a.x - boss.x, a.y - boss.y) - Math.hypot(b.x - boss.x, b.y - boss.y))
        : []
      if (program) {
        let nearby: number | undefined
        if (program.observePeople && trip && traveling) {
          nearby = inReach.length
          if (!traveling.arrived) for (const person of walkers) {
            if (park.withinReach(traveling, person)) nearby++
          }
        }
        program.sample(trip ? traveling : undefined, bossWalk, nearby)
      }
      const closest = inReach.find(w => w.botId === (walkChatId ?? requested)) ?? inReach[0]
      if (closest?.botId !== nearby.current.botId) {
        nearby.current = { botId: closest?.botId, until: nowSec + 4 }
        setNearbyId(closest?.botId)
      }
      if (trip && requested && (trip.arrived || !walkers.some(w => w.botId === requested))) {
        trip.talkTo = undefined
        if (closest?.botId === requested && !walkChatId) liveRef.current.onWalkChat(requested)
      }
      const talkingToBoss = walkChatId ?? requested ?? (nearby.current.until > nowSec ? closest?.botId : undefined)
      const encounter = strolls.meet(walkers.filter(w => {
        if (w.botId === SECRETARY_ID || w.botId === talkingToBoss || w.botId === speakerId) return false
        if (!chat?.inForeground) return true
        const x = cam.w / 2 + (w.x - cam.cx) * cam.scale
        const y = cam.h / 2 + (w.y - cam.cy) * cam.scale
        const margin = Math.min(132, cam.w * .4)
        return x > margin && x < cam.w - margin && y > 39 * cam.scale + 90 && y < cam.h - 65 &&
          !(surface && coveredAt(surface, w, w.x, w.y - 31))
      }), park, chat, design?.landmarks)
      const strollTurn = encounter?.turn
      const strollLine = strollTurn?.line
      speakers.length = 0
      const facing = new Map<string, number>()
      if (briefing) facing.set(SECRETARY_ID, homeRoutes.get(briefing.botId)!.points.at(-1)!.x)
      if (encounter) {
        const [a, b] = encounter.pair.map(id => travelers.get(id)!)
        speakers.push(a, b)
        facing.set(a.botId, b.x)
        facing.set(b.botId, a.x)
        a.label = b.label = strollLine ? tr('campus.talking') : tr('campus.stopped')
      }
      if (talkingToBoss && boss && walkers.some(w => w.botId === talkingToBoss)) {
        facing.set(talkingToBoss, boss.x)
        if (walkChatId) travelers.get(talkingToBoss)!.label = tr('campus.talking')
      }

      if (visitor) visit(visitor.roomId, 'boss', visitor, arrivedSpace !== visitor.roomId, true)
      arrivedSpace = visitor?.roomId
      // Ignore the sub-pixel tail of the zoom easing once the canvas transform settles.
      const { originX, originY, scale } = cameraViewport(cam)
      liveRef.current.onSceneFrame?.({
        originX, originY, scale, surface,
        walking: walkingBoss, moving: walking, paused: !!program?.paused, room: focusedId, boss
      })
      if (readyRoom) campus.placeScreen(readyRoom.roomId, originX + readyRoom.x * scale, originY + readyRoom.y * scale, scale)
      else campus.placeScreen(undefined, 0, 0, scale)
      const viewKey = [frameLocale, cam.w, cam.h, cam.dpr, originX, originY, scale].join(',')
      const stationary = lastView === viewKey
      lastView = viewKey
      const powered = cellsOnDeck.length > 0
      const stableScale = lastScale === scale
      lastScale = scale
      const baseValid = stationary && lastLight === light
      const dry = baseValid && !light.rain
      const staticGround = dry && !building
      lastLight = light
      if (!baseValid || base?.key !== currentArt.baseKey) {
        if (base) { releaseCanvas(base.canvas); base = undefined }
      }
      if (!staticGround || ground?.art !== currentArt || ground.powered !== powered) {
        if (ground) { releaseCanvas(ground.canvas); ground = undefined }
      }
      const backing = currentArt.staticGround && ground ? ground : base
      if (backing) {
        ctx.resetTransform()
        ctx.drawImage(backing.canvas, 0, 0)
        ctx.setTransform(cam.dpr, 0, 0, cam.dpr, 0, 0)
      } else if (currentArt.sky) {
        ctx.fillStyle = currentArt.sky
        ctx.fillRect(0, 0, cam.w, cam.h)
      } else drawPlaza(ctx, cam, light, T, false)

      let inAisle = boss && !boss.atOffice && !boss.inStudio
      const paintWalker = (walker: NonNullable<typeof opening>['walkers'][number]) => {
        const clipped = surface && clipTerrain(ctx, surface, walker)
        drawArrival(ctx, walker, T)
        if (clipped) ctx.restore()
      }
      const paintBoss = (x: number, y: number, employeePresent = false) => {
        if (!boss) return
        const clipped = surface && inAisle && clipTerrain(ctx, surface, boss)
        oval(ctx, Math.round(x), Math.round(y), 10, 3, '#06112888')
        if (boss.arrived && employeePresent) drawGreeting(ctx, bossAvatar, x, y, T, greetingAge, true)
        else drawPerson(ctx, x, y, bossAvatar, T, boss.arrived || paused ? 'idle' : 'walk', '',
          boss.arrived ? (closest && closest.x < x ? -1 : 1) : boss.dir, 1, 0, true)
        if (clipped) ctx.restore()
      }

      // Paint each visitor once, behind any desk or wall between them and the camera.
      type Figure = Traveler | InterviewGuest | ReturnType<SceneProgram['sprites']>[number]
      const visitors: Figure[] = [...travelers.values()]
      if (guest) visitors.push(guest)
      // Preview programs supply a completed frame. Never feed them live movement.
      if (campus.program) visitors.push(...campus.program.sprites(surface))
      const unpainted = new Set(visitors.sort((a, b) => a.y - b.y))
      // Guests inside the office are painted with it, never behind a nearby room.
      const canBeOccluded = (person: Figure) =>
        'paintProgram' in person || (!person.inStudio && !person.behindDesk && !person.atOffice)
      const paintVisitor = (person: Figure) => {
        unpainted.delete(person)
        const clipped = surface && canBeOccluded(person) && clipTerrain(ctx, surface, person)
        if ('paintProgram' in person) {
          paintIsolated(ctx, 'program-sprite', () => person.paintProgram(ctx))
          if (clipped) ctx.restore()
          return
        }
        if ('interview' in person) {
          drawInterview(ctx, person, T, officeSite.facing === 'right' ? -1 : 1)
          if (clipped) ctx.restore()
          return
        }
        const { x, scale, arrived, atOffice, visitor, dir, avatar, beat } = person
        // Anchor the seated sprite's hips on the cushion above the floor.
        const y = person.onSofa ? person.y - 4 : person.y
        const actor = actors.get(person.botId)
        // A worker handling a different task cannot speak for this visitor.
        const delivering = person === secretary && (assignment || briefing)
        const current = !delivering && (!visitor || !actor?.taskId || visitor.taskId === actor.taskId)
          ? employeeActivity(actor?.activity) : undefined
        const seated = person.onSofa
        if (!seated) oval(ctx, Math.round(x), Math.round(y), 9, 3, '#06112888')
        const reporting = arrived && atOffice && !seated
        const side = officeSite.facing === 'right' ? -1 : 1
        if (visitor && (seated || (reporting && !receiving))) visitorHits.current.push({ x, y, taskId: visitor.taskId })
        const peerX = facing.get(person.botId)
        const turn = strollTurn?.speaker === person.botId ? strollTurn : undefined
        const pose = peerX !== undefined ? 'idle' :
          !arrived ? 'walk' : seated ? 'sit' : 'idle'
        const chat = visitBoss && person.botId === speakerId && atOffice && arrived ? invitation : undefined
        const hello = !arrived || visitor || seated ? undefined : person.botId === speakerId ? invitationGreeting :
          parkGreeting && person.public && !current && peerX === undefined && !encounter?.pair.includes(person.botId) &&
          idle(person.botId) ? parkGreeting(person.botId) : undefined
        const activity = chat?.thinking ? 'thinking'
          : delivering && briefing ? explaining ? 'speaking' : 'listening'
          : turn && strollLine ? 'speaking'
          : encounter?.pair.includes(person.botId) ? 'listening'
          : current ?? (arrived && visitor?.seat === 'boss' ? 'waiting' : undefined)
        drawPerson(ctx, x, y, avatar, beat, chat?.opened || chat?.thinking ? 'idle' : pose,
          hello?.expression ?? chat?.expression ?? turn?.expression ??
            (peerX !== undefined && (!encounter?.pair.includes(person.botId) || !director?.inForeground) ? 'smile' : ''),
          peerX !== undefined ? (peerX < x ? -1 : 1) : seated || reporting ? -side : dir,
          scale, 0, false, activity, seated ? 'sofa' : reporting ? 'side' : undefined, undefined,
          hello?.pose ?? (encounter?.acting ? turn?.pose : undefined))
        const folderX = seated ? -11 * side : reporting ? -13 * side : dir * 7
        if (visitor) drawFolder(ctx, x + folderX, y - 11,
          toneToFolderIndex(visitor.tone), reporting, seated ? 0.47 : reporting ? 0.78 : 0.53)
        if (delivering) {
          const hand = peerX === undefined ? dir : peerX < x ? -1 : 1
          drawFolder(ctx, x + hand * (briefing ? 13 : 7), y - 11, 0, !!briefing, briefing ? 0.72 : 0.53)
          if (explaining) at(ctx, x, y - 48 * scale, () => drawPersonMark(ctx, 0, 0, 'speaking', T), scale)
        }
        if (current === 'thinking') at(ctx, x, y + 13, () => drawThoughtMark(ctx, T), scale)
        else if (reporting && visitor && activity) at(ctx, x, y - 48 * scale, () => drawPersonMark(ctx, 0, 0, activity, T), scale)
        if (clipped) ctx.restore()
      }

      // Use the same coordinates as the actors being painted. An employee in transit
      // must not also trigger their desk, and an arrival must not start at their seat.
      const people: { x: number; y: number }[] = []
      const artworkNeedsPeople = lastArt || currentArt.behaviorKey
      const observePeople = observers?.needsPeople()
      const positions = characters || celebrationsRef.current.length ? new Map<string, Point>() : undefined
      if (artworkNeedsPeople || observePeople || positions) {
        const riding = (observePeople || positions) && (visitor || seated.size)
          ? observers?.actorPoints(currentArt.landmarks, seated, visitor?.roomId) : undefined
        people.push(...entering.values(), ...travelers.values())
        if (positions) {
          for (const [id, person] of entering) positions.set(id, person)
          for (const [id, person] of travelers) positions.set(id, person)
        }
        if (!pending?.has(BOSS_ID)) {
          const point = riding?.get(BOSS_ID) ?? boss ?? bossHome
          people.push(point)
          positions?.set(BOSS_ID, point)
        }
        for (const [id, home] of homeRoutes) {
          if (pending?.has(id) || travelers.has(id)) continue
          const seat = riding?.get(id) ?? (meetings.get(id) ?? home).points.at(-1)
          if (seat) {
            people.push(seat)
            positions?.set(id, seat)
          }
        }
      }
      observers?.sample(people, currentArt.landmarks)
      if (artworkNeedsPeople && sceneActor) people.push(sceneActor)
      const secretaryAway = !!secretary || seated.has(SECRETARY_ID) || !!pending?.has(SECRETARY_ID)
      const powerArt = powered ? visibleScene('deck:power').facilities.get('power') : undefined
      artRuntime?.begin(nowSec, { ...environment, queue, reception: secretaryAway ? 'away' : busy ? 'busy' : 'ready' }, people,
        !!take || (!building && !selecting && !campus.busy), reducedMotion.matches)
      if (characters && positions) {
        characters.begin(nowSec, reducedMotion.matches)
        take?.setup(characters)
        if (guest) characters.place(guest.id, guest, guest.avatar)
        for (const [id, point] of positions) {
          const person = participants.get(id)
          const avatar = entering.get(id)?.person.avatar ?? (id === BOSS_ID ? bossAvatar :
            id === SECRETARY_ID ? snap?.secretary.avatar : person?.avatar)
          characters.place(id, point, avatar, actors.get(id), take?.stats.get(id) ?? person?.stats,
            celebrationsRef.current.find(fx => fx.botId === id))
        }
      }
      let thought = ''
      let thoughtX = 0
      let thoughtY = 0
      at(
        ctx,
        originX,
        originY,
        () => {
          const world = ctx.getTransform()
          const inWorld = (paint: () => void) => {
            ctx.save()
            ctx.setTransform(world)
            paint()
            ctx.restore()
          }
          const frame = {
            runtime: artRuntime, reduced: reducedMotion.matches, time: T, toWorld: artRuntime && world.inverse(),
            cache: stableScale ? animation?.cache : undefined,
            interval: reducedMotion.matches || !interval ? 0 : moving ? interval : interval * 2,
            cssScale: scale
          }
          const platformArt = { power: powerArt }
          const drawPublic = (layer: 'land' | 'front') =>
            paintIsolated(ctx, 'public:' + layer, () => drawPublicLayer(ctx, transition, frame, powered, platformArt, layer))
          if (!ground || !currentArt.staticGround) {
            if (!base) {
              paintIsolated(ctx, 'baseLayer', () => baseLayer(ctx, transition, frame, cam))
              if (baseValid && (design || light.rain > 0)) base = { canvas: copyGround(canvas), key: currentArt.baseKey }
            }
            if (!currentArt.sky && light.rain > 0) {
              drawPlazaRipples(ctx, cam, light, T)
            }
            paintIsolated(ctx, 'groundLayers', () => groundLayers(ctx, campus, transition, frame, cam, drawPublic))
            // Dry paths and shadows remain still even when a lake underneath ripples.
            // In rain the reflections and splashes are part of the live painter.
            if (!ground) {
              const overlay = staticGround && !currentArt.staticGround ? groundLayer(canvas) : undefined
              const ink = overlay ?? ctx
              if (overlay) ink.setTransform(ctx.getTransform())
              if (powered) {
                const clippedDeck = surface && clipTerrain(ink, surface, station, podVisualRadius('service'))
                drawGround(ink, station.x, station.y, 84, 12, light, T)
                if (clippedDeck) ink.restore()
              }
              // Include the longest sun shadow, wet reflections, glows and adjoining bridges.
              const halfWidth = cam.w / (2 * scale)
              const halfHeight = cam.h / (2 * scale)
              const visiblePods = currentPods.filter(p =>
                Math.abs(p.x - cam.cx) <= halfWidth + 210 && Math.abs(p.y - cam.cy) <= halfHeight + 140)
              for (const pod of visiblePods) {
                const office = pod.kind === 'boss'
                const clippedShadow = surface && clipTerrain(ink, surface, pod, podVisualRadius(pod.kind))
                drawGround(ink, pod.x, pod.y + (office ? OFFICE_CENTER_Y : 0), office ? OFFICE_RADIUS : 96, office ? 28 : 12, light, T)
                if (clippedShadow) ink.restore()
              }
              for (const pod of visiblePods) {
                const office = pod.kind === 'boss'
                const clippedShadow = surface && clipTerrain(ink, surface, pod, podVisualRadius(pod.kind))
                drawSunShadow(ink, pod.x, pod.y + (office ? OFFICE_CENTER_Y + 28 : 12), light, office ? OFFICE_RADIUS - 1 : 94)
                if (clippedShadow) ink.restore()
              }
              if (!currentArt.paths) {
                for (const pod of visiblePods) {
                  for (const dir of [0, 1] as const) {
                    const u = pod.u - dir, v = pod.v - (1 - dir)
                    if (!cells.has(`${u},${v}`)) continue
                    drawBridge(ink, pod.x + (dir ? -74 : 74), pod.y - 37, dir, light, T, currentArt.path)
                  }
                }
              }

              // Walkable corridors run in the gaps between rooms, never across a desk.
              const paintAisle = (u: number, v: number, w: number, d: number, z = 0) => {
                const [x, y] = project(u + w / 2, v + d / 2, z)
                if (Math.abs(x - cam.cx) > halfWidth + w + d + 12 ||
                    Math.abs(y - cam.cy) > halfHeight + (w + d) / 2 + 12) return
                if (z) ink.translate(0, -z)
                drawAisle(ink, u, v, w, d, light, T, currentArt.path)
                if (z) ink.translate(0, z)
              }
              if (currentArt.lanes) paintIsolated(ink, 'lanes', () => currentArt.lanes!(ink, currentArt.path))
              light.paint?.ground(ink, cam, light, T)
              if (!currentArt.lanes && currentArt.paths) {
                for (const aisle of currentArt.paths.aisles) paintAisle(...aisle)
              } else if (!currentArt.lanes) {
                const aisles = new Map<number, number>([[OFFICE_JUNCTION[0], GATE.v]])
                for (const pod of [...currentPods, ...landmarks]) {
                  if (pod.kind === 'boss') continue
                  const u = pod.u * 74 - 37
                  const v = pod.v * 74 + 12
                  aisles.set(u, Math.max(aisles.get(u) ?? GATE.v, v))
                  paintAisle(u - 5, v - 5, 20, 10)
                }
                for (const [u, end] of aisles) {
                  const from = u === -37 ? 21 : 7
                  paintAisle(u - 5, from, 10, end - from + 5)
                }
                if (aisles.size > 1) {
                  const width = Math.max(...aisles.keys()) + 47
                  paintAisle(-42, 32, width, 10)
                  paintAisle(-42, GATE.v - 8, width + 18, 16)
                }
                if (!currentArt.path) {
                  for (const [u, end] of aisles) drawWalkJunction(ink, u, end)
                }
              }

              if (staticGround) ground = { canvas: overlay?.canvas ?? copyGround(canvas), art: currentArt, powered }
            }
            if (ground && !currentArt.staticGround) {
              ctx.save()
              ctx.resetTransform()
              ctx.drawImage(ground.canvas, 0, 0)
              ctx.restore()
            }
          }

          characters?.drawGround(ctx)
          if (trip && !trip.arrived) {
            const { x, y } = trip.stop
            const size = (10 + (reducedMotion.matches ? 0 : 2 * Math.sin(T * 6))) / cam.scale
            ctx.save()
            ctx.strokeStyle = AQUA
            ctx.fillStyle = '#69efd644'
            ctx.lineWidth = 2 / cam.scale
            ctx.beginPath()
            ctx.ellipse(x, y, size, size * 0.5, 0, 0, Math.PI * 2)
            ctx.fill()
            ctx.stroke()
            ctx.restore()
          }

          const paintPlatform = (site: ServicePlot) => {
            const id = site.roomId
            const custom = deckDrawing(ctx, frame, id, platformArt[id])
            atBuilding(ctx, site, () => drawPowerStation(ctx, cellsOnDeck, T, light, custom))
          }

          let worker: { x: number; y: number; z?: number } | undefined = sceneActor
          const paintWorker = () => {
            if (!worker) return
            const clipped = surface && clipTerrain(ctx, surface, worker)
            animation?.builder.draw(ctx)
            if (clipped) ctx.restore()
            worker = undefined
          }

          const paintGate = () => {
            at(ctx, ...CHECK_IN, () => {
              const art = roomArt('gate')
              const gateOpen = sceneActor ? easeSmooth(1 - Math.hypot(sceneActor.x - CHECK_IN[0], sceneActor.y - CHECK_IN[1]) / 44) : 0
              drawCheckInGate(ctx, T, Math.max(opening?.gateOpen ?? 0, gateOpen), opening?.checkInAlpha ?? 0, opening?.stamp, {
                weather: (light.rain && light.paint?.rain) || (light.snow && light.paint?.snow) ? light : undefined,
                customApproach: !!currentArt.paving || !!currentArt.paths?.access,
                shell: art?.shell ? () => paintIsolated(ctx, 'gate:shell', () => drawArt(ctx, art.shell, frame, 'gate')) : undefined,
                front: art?.front ? () => paintIsolated(ctx, 'gate:front', () => drawArt(ctx, art.front, frame, 'gate')) : undefined,
                passing: () => {
                  for (const walker of inHall) {
                    if (!walker.passingGate) continue
                    at(ctx, -CHECK_IN[0], -CHECK_IN[1], () => drawArrival(ctx, walker, T))
                    inHall.delete(walker)
                  }
                }
              })
            })
          }

          // 4. Depth-sorted rooms, landmarks, platforms and gate, with selected room painted last on top of dim spotlight
          if (
            lastSortPods !== currentPods ||
            lastSortLandmarks !== landmarks ||
            lastSortPlatforms !== currentArt.platforms ||
            lastSortPowered !== powered
          ) {
            const platforms = currentArt.platforms.filter(p => powered || p.roomId !== 'power')
            const gateEntry = { roomId: '__gate__', kind: 'gate' as const, x: CHECK_IN[0], y: CHECK_IN[1], z: 0 }
            cachedSortEntities = [...currentPods, ...landmarks, ...platforms, gateEntry]
            lastSortPods = currentPods
            lastSortLandmarks = landmarks
            lastSortPlatforms = currentArt.platforms
            lastSortPowered = powered
          }
          const sorted = sortCampusEntities(
            cachedSortEntities as (CampusPod | (typeof landmarks)[number] | ServicePlot | { roomId: string; kind: 'gate'; x: number; y: number; z: number })[],
            focusedId
          )
          let outdoorWeatherPainted = false
          const flushOutdoorBeforeSpotlight = () => {
            if (outdoorWeatherPainted) return
            for (const person of unpainted) if (canBeOccluded(person)) paintVisitor(person)
            for (const walker of inHall) {
              if (walker.inStudio || walker.behindDesk || walker.atOffice) continue
              paintWalker(walker)
              inHall.delete(walker)
            }
            if (inAisle && boss) {
              paintBoss(boss.x, boss.y)
              inAisle = false
            }
            if (worker) paintWorker()
            drawPublic('front')
            paintIsolated(ctx, 'outdoorWeather', () => drawOutdoorWeather(ctx, cam, light, T))
            outdoorWeatherPainted = true
          }

          const dropped = droppedRef.current
          const dropElapsed = dropped ? nowSec - dropped.at : 99

          for (const pod of sorted) {
            if (pod.kind === 'gate') {
              const gateRadius = podVisualRadius('service')
              const behindGate = (p: { x: number; y: number; z?: number }) =>
                Math.abs(p.x - pod.x) < gateRadius && p.y + (p.z ?? 0) < pod.y
              for (const person of unpainted) if (canBeOccluded(person) && behindGate(person)) paintVisitor(person)
              for (const walker of inHall) {
                if (walker.passingGate || walker.inStudio || walker.behindDesk || !behindGate(walker)) continue
                paintWalker(walker)
                inHall.delete(walker)
              }
              if (inAisle && boss && behindGate(boss)) {
                paintBoss(boss.x, boss.y)
                inAisle = false
              }
              if (worker && behindGate(worker)) paintWorker()
              paintGate()
              continue
            }
            if (pod.kind === 'service') {
              const serviceRadius = podVisualRadius('service')
              const behind = (p: { x: number; y: number; z?: number }) =>
                Math.abs(p.x - pod.x) < serviceRadius && p.y + (p.z ?? 0) < pod.y + (pod.z ?? 0) - 20
              for (const person of unpainted) if (canBeOccluded(person) && behind(person)) paintVisitor(person)
              for (const walker of inHall) {
                if (walker.inStudio || walker.behindDesk || !behind(walker)) continue
                paintWalker(walker)
                inHall.delete(walker)
              }
              if (inAisle && boss && behind(boss)) {
                paintBoss(boss.x, boss.y)
                inAisle = false
              }
              if (worker && behind(worker)) paintWorker()
              const clipped = surface && clipTerrain(ctx, surface, pod, serviceRadius)
              paintPlatform(pod)
              if (clipped) ctx.restore()
              continue
            }
            if (pod.kind === 'decoration') {
              const interior = inside?.roomId === pod.roomId ? pod.space?.interior : undefined
              if (places.has(pod.roomId)) {
                placePlate(pod.roomId, pod.x, pod.y + 43, hidePlates || !!interior || Boolean(focusedId && focusedId !== pod.roomId))
              }
              if (pod.space?.world && interior && !stillFrame) {
                flushOutdoorBeforeSpotlight()
              } else {
                for (const person of unpainted) {
                  if (canBeOccluded(person) && behindLandmark(pod, person.x, person.y, person.z)) paintVisitor(person)
                }
                for (const walker of inHall) {
                  if (!walker.behindDesk && !walker.inStudio && behindLandmark(pod, walker.x, walker.y, walker.z)) {
                    paintWalker(walker)
                    inHall.delete(walker)
                  }
                }
                if (inAisle && boss && behindLandmark(pod, boss.x, boss.y, boss.z)) {
                  paintBoss(boss.x, boss.y)
                  inAisle = false
                }
                if (worker && behindLandmark(pod, worker.x, worker.y, worker.z)) paintWorker()
              }
              const clipped = surface && !interior && clipTerrain(ctx, surface, pod, podVisualRadius('decoration'))
              const bound = !!paintIsolated(ctx, 'decoration:' + pod.roomId, () => drawDecorationSite(
                ctx, campus, pod, frame, stage(pod.roomId), {
                  interior, stillFrame: !!stillFrame, building, reducedMotion: reducedMotion.matches,
                  cam, nowSec, time: T, world, visitorRoomId: visitor?.roomId,
                  bossAvatar: snap?.config.bossAvatar ?? DEFAULT_BOSS_AVATAR, seated, participants
                }
              ))
              if (!bound && interior && boss?.insideDoor && boss.roomId === pod.roomId) paintBoss(boss.x, boss.y)
              if (clipped) ctx.restore()
              continue
            }
            const isSelected = pod.roomId === focusedId
            const isHighlighted = pod.botId ? hiBots.has(pod.botId) : false
            const isDropped = pod.botId !== undefined && dropped?.botId === pod.botId
            const focused = reducedMotion.matches ? 1 : easeSmooth((nowSec - cam.selectedAt) / 0.34)
            const drop =
              isDropped && !reducedMotion.matches
                ? 126 * (1 - easeSmooth(dropElapsed / 0.55))
                : 0
            pod.top = pod.y - drop

            // Keep the location on the studio plate current even when zooming in on
            // another room culls the employee’s desk before their walk finishes.
            const botId = pod.botId
            const actor = botId ? actors.get(botId) : undefined
            const botTasks = botId ? tasksByBot.get(botId) ?? [] : []
            const meetingRoom = botId ? seated.get(botId) : undefined
            const traveler = botId ? travelers.get(botId) : undefined
            const arrival = botId ? entering.get(botId) : undefined
            const arriving = !!botId && pending?.has(botId)
            const away = arriving || !!traveler || !!meetingRoom
            const pose = activityToPose(actor?.activity)
            const thinking = pose === 'think'
            const plate = botId && plateEls.current.get(pod.roomId)
            if (plate) {
              const label = arriving ? tr('campus.arriving') : traveler ? (thinking ? traveler.label + ' · ' + tr('campus.thinking') : traveler.label)
                : meetingRoom && places.has(meetingRoom) ? tr('campus.inMeeting') + ' · ' + places.get(meetingRoom)!.name
                : meetingRoom ? tr('campus.inMeeting')
                : thinking ? tr('campus.thinking') : !botTasks.length && pose === 'type' ? tr('common.working') : ''
              if (plate.dataset.away !== label) plate.dataset.away = label
            }
            const aboveWalk = !isSelected && pod.kind !== 'boss' && pod.v * 74 + 37 === GATE.v
            placePlate(pod.roomId, pod.x + (aboveWalk ? 22 : 0), pod.top + (pod.kind === 'boss' ? 66 : aboveWalk ? 36 : 43), hidePlates || Boolean(focusedId && !isSelected))

            if (isSelected) {
              // Flush outdoor walkers and weather beneath the spotlight veil so
              // non-focused characters dim cleanly and the inspected room stays dry.
              flushOutdoorBeforeSpotlight()
              rect(
                ctx,
                cam.cx - cam.w / scale,
                cam.cy - cam.h / scale,
                (2 * cam.w) / scale,
                (2 * cam.h) / scale,
                `rgba(5, 14, 32, ${0.53 * focused})`
              )
            }

            // Frustum cull offscreen pods
            if (!roomArt(pod.roomId) && (
              Math.abs(pod.x - cam.cx) * scale > cam.w / 2 + scale * OFFICE_RADIUS ||
              Math.abs(pod.top - cam.cy) * scale > cam.h / 2 + scale * OFFICE_TOP
            )) {
              continue
            }

            const behind = (p: { x: number; y: number; z?: number }) => behindPod(pod, p)
            for (const person of unpainted) {
              if (canBeOccluded(person) && behind(person)) paintVisitor(person)
            }
            for (const walker of inHall) {
              if (!walker.inStudio && !walker.behindDesk && behind(walker)) {
                paintWalker(walker)
                inHall.delete(walker)
              }
            }
            if (worker && behind(worker)) paintWorker()
            if (inAisle && boss && (pod.kind !== 'boss' || currentArt.paths?.access) && behind(boss)) {
              paintBoss(boss.x, boss.y)
              inAisle = false
            }

            const side = pod.facing === 'right' ? -1 : 1
            const clipped = surface && !isSelected && clipTerrain(ctx, surface, pod, podVisualRadius(pod.kind))
            at(ctx, pod.x, pod.top, () => {
              if (side < 0) ctx.scale(-1, 1)
              if (pod.kind === 'meeting') ctx.scale(HALL_SCALE, HALL_SCALE)
              if (isSelected) halo(ctx, 0, -11, 138 + 15 * focused, '#8ff5d750')
              else if (cam.hoveredRoom === pod.roomId) halo(ctx, 0, -8, 121, '#8ff5d742')
              else if (isHighlighted) halo(ctx, 0, -11, 140, '#ffd18a48')

              const art = roomArt(pod.roomId)
              const office = pod.kind === 'boss'
              const room = slots.get(pod.roomId)
              const meeting = pod.kind === 'meeting' ? displayedMeeting : undefined
              const closed = (meeting?.scene?.curtains ?? room?.curtains) === 'closed'
              const dim = 1 - (meeting?.scene?.lighting ?? room?.lighting ?? 1)
              const drawFurniture = art?.desk ? () => paintIsolated(ctx, 'room:desk:' + pod.roomId, () => drawArt(ctx, art.desk, frame, pod.roomId)) : undefined
              if (office && !art?.shell && !closed) drawSkyline(ctx, light, false, T)
              if (art?.shell) paintIsolated(ctx, 'room:shell:' + pod.roomId, () => drawArt(ctx, art.shell, frame, pod.roomId))
              if (art?.floor) paintIsolated(ctx, 'room:floor:' + pod.roomId, () => drawRoomFloor(ctx, office, art.floor, frame, pod.roomId))
              const streetView = !art?.shell && !isSelected && !office && side > 0 && pod.v * 74 - 37 === GATE.v &&
                (!currentArt.paths || currentArt.paths.aisles.some(([u, v, w, d]) =>
                  v + d / 2 === GATE.v && u <= pod.u * 74 && u + w >= pod.u * 74))
              if (!art?.shell) {
                const surface = getRoomSurface(pod.kind === 'studio' ? pod.pigmentIndex : pod.kind, light, !!art?.floor, closed, streetView, !!art?.railing)
                ctx.drawImage(surface, -surface.width / 2, office ? -OFFICE_TOP : pod.kind === 'library' ? -98 : -88)
              }
              if (office && art?.railing) paintIsolated(ctx, 'room:railing:' + pod.roomId, () => drawArt(ctx, art.railing, frame, pod.roomId))
              if (art?.back) paintIsolated(ctx, 'room:back:' + pod.roomId, () => drawArt(ctx, art.back, frame, pod.roomId))
              const shade = (opacity: number) => {
                if (!opacity) return
                if (office) at(ctx, 0, OFFICE_CENTER_Y, () => drawRoomShade(ctx, opacity, OFFICE_RADIUS, 68))
                else drawRoomShade(ctx, opacity, 95, 35)
              }
              shade(Math.max(.72 * dim, art?.shell && closed ? .28 : 0))

              if (office) {
                at(ctx, ...BOSS_DESK, () => drawDeskScene(ctx, {
                  drawFurniture,
                  avatar: snap?.config.bossAvatar ?? DEFAULT_BOSS_AVATAR,
                  deskProps: snap?.config.bossDeskProps,
                  t: T,
                  isBoss: true,
                  away: !!boss || pending?.has(BOSS_ID),
                  drawBehindDesk: bossArrival?.behindDesk
                    ? () => inWorld(() => drawArrival(ctx, bossArrival, T))
                    : boss?.behindDesk ? () => inWorld(() => paintBoss(boss.x, boss.y)) : undefined,
                  pose: greeting ? 'raise' : 'type',
                  showProjectRackGlow: cam.hoverOfficeItem === 'projects' && !art?.shell && !art?.desk
                }))
                if (art?.partition) paintIsolated(ctx, 'room:partition:' + pod.roomId, () => drawArt(ctx, art.partition, frame, pod.roomId))
                else if (!art?.shell) drawOfficePartition(ctx)
                drawSecretaryDesk(ctx, T, snap?.secretary.avatar ?? DEFAULT_SECRETARY_AVATAR, busy, secretaryAway,
                  secretaryArrival?.behindDesk
                    ? () => inWorld(() => drawArrival(ctx, secretaryArrival, T))
                    : secretary?.behindDesk ? () => inWorld(() => paintVisitor(secretary)) : undefined,
                  art?.secretaryDesk ? () => paintIsolated(ctx, 'room:secDesk:' + pod.roomId, () => drawArt(ctx, art.secretaryDesk, frame, pod.roomId)) : undefined,
                  guest?.arrived && guest.greeting > .32 && guest.greeting < .86 ? { pose: 'nod', expression: 'smile' } :
                    !busy && speakerId === SECRETARY_ID ? invitationGreeting :
                      parkGreeting && !secretaryAway && !busy && !guest && !meetings.has(SECRETARY_ID) &&
                      isAvailable(snap, SECRETARY_ID, actors.get(SECRETARY_ID)?.activity) ? parkGreeting(SECRETARY_ID) : undefined)
                if (art?.entrance) paintIsolated(ctx, 'room:entrance:' + pod.roomId, () => drawArt(ctx, art.entrance, frame, pod.roomId))
                else if (!art?.shell) drawOfficeSteps(ctx, officeDoor, light, T)
                const drawGuests = () => inWorld(() => {
                  for (const person of unpainted) if ('onSofa' in person && person.onSofa) paintVisitor(person)
                })
                if (art?.sofa) {
                  paintIsolated(ctx, 'room:sofa:' + pod.roomId, () => drawArt(ctx, art.sofa, frame, pod.roomId))
                  drawGuests()
                } else drawOfficeSofa(ctx, drawGuests)
                if (waitingAtDesk) drawSign(ctx, 109, -76, tr('campus.desk') + ' · ' + tr('common.waiting') + ' ' + waitingAtDesk.toLocaleString(getLanguage().intlLocale), '#10243d', BRASS, 7)
                const [mx, my] = BOSS_MONITOR
                if (cam.hoverOfficeItem === 'computer' && !art?.desk) halo(ctx, mx, my - 17, 24, '#91f8edab')
                const visible = Math.min(bossRobots.length, BOSS_ROBOT_SLOTS.length)
                for (let i = visible - 1; i >= 0; i--) {
                  const robot = bossRobots[i]
                  const [rx, ry] = BOSS_ROBOT_SLOTS[i]
                  const color = engineColor(robot.agentType)
                  if (robot.kind === 'working') {
                    drawPacket(ctx, rx, ry - 10, mx, my - 15, T * .78 + i * .33, color)
                  }
                  drawRobot(ctx, rx, ry, color, robot.kind === 'working' ? T + i : 1, .9, rx < mx ? 1 : -1)
                  if (robot.kind !== 'working') drawRobotNotice(ctx, rx, ry, robot.kind, T + i)
                }
                if (bossRobots.length > visible) drawSign(ctx, 0, 47, `+${bossRobots.length - visible}`, '#10243d', AQUA, 7)
              } else if (pod.kind === 'library') {
                if (drawFurniture) drawFurniture()
                else drawLibrary(ctx, store.library?.count ?? 0)
              } else if (pod.kind === 'meeting') {
                const visiting = boss?.inStudio && boss.roomId === pod.roomId
                if (visiting && boss.arrived) seated.set(BOSS_ID, pod.roomId)
                let handoffAge = -1
                if (meeting?.lastMentions?.length) {
                  const key = `${meeting.messageCount}:${meeting.lastSpeakerId}:${meeting.lastText}`
                  const previous = handoffs.get(meeting.id)
                  if (previous?.key !== key) handoffs.set(meeting.id, { key, at: nowSec })
                  handoffAge = nowSec - handoffs.get(meeting.id)!.at
                }
                drawMeetingScene(ctx, {
                  drawFurniture, customShell: !!art?.shell, streetView,
                  meeting,
                  seats: [...(meeting?.seats ?? [])].flatMap(([botId, seat]) => {
                    if (seated.get(botId) !== pod.roomId) return []
                    const person = botId === BOSS_ID && snap
                      ? { name: snap.config.bossName, avatar: snap.config.bossAvatar ?? DEFAULT_BOSS_AVATAR }
                      : botId === snap?.secretary.id ? snap.secretary : participants.get(botId)
                    if (!person) return []
                    const hint = person.name + ' · ' + (seat.seat ? '#' + seat.seat.toLocaleString(getLanguage().intlLocale) : tr('campus.host')) + ' · ' + (meeting!.title || meeting!.topic)
                    return [{ ...seat, botId, avatar: person.avatar, hint }]
                  }),
                  t: T, handoffAge, motion: !reducedMotion.matches,
                  detail: isSelected || cam.hoveredRoom === pod.roomId,
                  hit: (x, y, hint) => seatHits.current.push({ roomId: pod.roomId, x: pod.x + side * x * HALL_SCALE, y: pod.top + y * HALL_SCALE, hint })
                })
                if (visiting && !boss.arrived) paintBoss(side * (boss.x - pod.x) / HALL_SCALE, (boss.y - pod.top) / HALL_SCALE)
              } else if (pod.kind === 'studio' && pod.botId && pod.entry) {
                const activeTaskId =
                  selTaskId && botTasks.some((t) => t.taskId === selTaskId)
                    ? selTaskId
                    : botTasks[0]?.taskId
                const visiting = boss?.inStudio && boss.roomId === pod.roomId
                if (visiting && !away) {
                  // Finish one wave before returning to live work. Walking out
                  // or a brief pause between tasks must not restart the greeting.
                  const working = pose === 'type' || thinking
                  if (working && boss.arrived && (greetingAge === undefined || greetingAge >= EMPLOYEE_GREETING_END)) {
                    resumedWork = true
                  }
                  const turnStep = reducedMotion.matches ? 1 : dt / 0.24
                  employeeTurn = boss.insideDoor && !resumedWork
                    ? Math.min(1, employeeTurn + turnStep)
                    : Math.max(0, employeeTurn - turnStep)
                }
                const greetingBoss = visiting && !away && employeeTurn > 0
                const messenger = dispatchRoom === pod.roomId ? secretary : undefined
                const exchange = !away && briefing?.botId === pod.botId ? briefing : undefined
                const activity = exchange ? explaining ? 'listening' : 'speaking' : employeeActivity(actor?.activity)
                const door = Math.max(arrival?.door ?? 0, traveler?.door ?? 0, messenger?.door ?? 0, visiting ? boss.door : 0)
                if (door && !art?.shell) drawOpenDoor(ctx, door)
                if (arrival?.inStudio && !arrival.behindDesk) {
                  ctx.save()
                  if (!art?.shell && side * (arrival.x - pod.x) < -58) clipStudioEntrance(ctx, door)
                  inWorld(() => drawArrival(ctx, arrival, T))
                  ctx.restore()
                }
                if (messenger) {
                  ctx.save()
                  if (!art?.shell && side * (messenger.x - pod.x) < -58) clipStudioEntrance(ctx, door)
                  inWorld(() => paintVisitor(messenger))
                  ctx.restore()
                }
                if (visiting) {
                  const x = side * (boss.x - pod.x)
                  ctx.save()
                  if (!art?.shell && x < -58) clipStudioEntrance(ctx, door)
                  paintBoss(x, boss.y - pod.top, !away)
                  ctx.restore()
                }
                if (thinking && !exchange && isSelected && !away && !greetingBoss) {
                  const task = botTasks.find(t => t.taskId === actor?.taskId)
                  thought = actor?.thought || tr('campus.thinking') + (task ? ' · ' + task.title : '…')
                  thoughtX = pod.x + side * STUDIO_SEAT_X
                  thoughtY = pod.top - 49
                } else if (thinking && !exchange && !away && !greetingBoss) {
                  drawThoughtMark(ctx, T + pod.pigmentIndex)
                } else if (activity && !away && !greetingBoss) {
                  at(ctx, STUDIO_SEAT_X, -60, () => drawPersonMark(ctx, 0, 0, activity, T), 1.5)
                }

                const visitGreeting = greetingBoss && isSelected && !meetings.has(pod.botId) && !queuedVisitors.length &&
                  !robotsByBot.has(pod.botId) && isAvailable(snap, pod.botId, actor?.activity)
                  ? campus.greeting ?? (greetingAge !== undefined && greetingAge < EMPLOYEE_GREETING_END && idle(pod.botId)
                    ? idleGreeting?.(pod.botId, arrivedAt) : undefined)
                  : undefined
                drawDeskScene(ctx, {
                  drawFurniture,
                  avatar: pod.entry.avatar,
                  deskProps: pod.entry.deskProps,
                  stationaryPod: stationary && scale <= Math.fround(cam.base) ? pod : undefined,
                  t: T,
                  isBoss: false,
                  away,
                  visit: greetingBoss ? { turn: employeeTurn, greetingAge, greeting: visitGreeting }
                    : exchange ? { turn: Math.min(1, exchange.elapsed / 0.24), greetingAge: exchange.elapsed - 1 } : undefined,
                  greeting: !activity && pose === 'idle' && !away ? (speakerId === pod.botId ? invitationGreeting :
                    parkGreeting && !closed && idle(pod.botId) ? parkGreeting(pod.botId) : undefined) : undefined,
                  drawBehindDesk: arrival?.behindDesk
                    ? () => inWorld(() => drawArrival(ctx, arrival, T))
                    : traveler?.behindDesk ? () => inWorld(() => paintVisitor(traveler)) : undefined,
                  pose: activity === 'speaking' ? 'idle' : pose,
                  activity,
                  phaseOffset: pod.pigmentIndex + 1
                })

                const allBotRobots = robotsByBot.get(pod.botId) ?? []
                const extraRobots = Math.max(0, allBotRobots.length - COMPANY_STUDIO_VISIBLE_ROBOTS)
                if (extraRobots) {
                  const priority = (r: RobotState) => r.state === 'asking' ? 0
                    : r.state === 'running' ? 1 : 2
                  allBotRobots.sort((a, b) => priority(a) - priority(b))
                }
                const botRobots = allBotRobots.slice(0, COMPANY_STUDIO_VISIBLE_ROBOTS)
                if (!botRobots.length && !art?.shell) {
                  if (!pod.entry.deskProps?.some(p => p.slot === 'floor')) drawPlant(ctx, 60, 7, 0.9, true)
                  drawCat(ctx, -29, 20, T, false)
                } else {
                  for (let i = botRobots.length - 1; i >= 0; i--) {
                    const r = botRobots[i]
                    const [rx, ry] = ROBOT_SLOTS[i]
                    const color = engineColor(r.agentType)
                    const lit = isSelected && r.taskId === activeTaskId
                    const notice = r.state === 'asking' ? 'waiting' : r.state === 'done' ? 'unread'
                      : r.state === 'failed' ? 'error' : undefined
                    const isRunning = r.state === 'running'
                    const label = notice === 'waiting' ? tr('campus.waitFor', { name: pod.entry.name })
                      : notice === 'unread' ? tr('campus.review') + ' · ' + pod.entry.name
                      : notice === 'error' ? tr('common.failed') + ' · ' + tr('common.attention') + ' · ' + pod.entry.name
                      : isRunning ? tr('common.working') : tr('common.queued')
                    const look = snap && robotAvatar(snap.config, r)
                    const pulse =
                      !look && lit && !reducedMotion.matches && isRunning
                        ? Math.round((Math.sin(T * 5 + i * 0.6) + 1) * 1.6)
                        : 0
                    const py = ry - 2 - pulse

                    botHitsRef.current.push({
                      roomId: pod.roomId,
                      taskId: r.taskId,
                      robotId: r.id,
                      hint: engineLabel(r.agentType) + ' · ' + label,
                      noticeX: notice ? pod.x + side * (rx + ROBOT_NOTICE.x) : undefined,
                      x: pod.x + side * rx,
                      y: pod.top + py
                    })

                    ctx.save()
                    if (isSelected && !lit && !notice) ctx.globalAlpha = 0.29
                    if (isRunning) drawPacket(ctx, rx, ry - 2, 0, -1, T * 0.78 + i * 0.33, color)
                    halo(ctx, rx, ry - 6, lit ? 24 : 14, lit ? '#70ffeeb0' : color + '8a')
                    oval(ctx, rx, ry, 11, 4, '#152337af')
                    if (lit) {
                      oval(ctx, rx, ry, 12, 4, AQUA)
                      oval(ctx, rx, ry, 10, 3, '#235269')
                      if (!notice) {
                        for (let j = 0; j < 3; j++) rect(ctx, rx - 3 + j, py - 30 + j, 7 - 2 * j, 1, AQUA)
                      }
                    } else {
                      rect(ctx, rx - 7, ry + 1, 14, 1, color)
                    }
                    const clock = isRunning ? T + i : 1
                    const facing = rx < 0 ? 1 : -1
                    if (look) drawPerson(ctx, rx, py, characters?.robot(r, look, ctx, rx, py) ?? look, T + i, isRunning ? 'type' : 'idle', '', facing, .58)
                    else drawRobot(ctx, rx, py, color, clock, .9, facing)
                    if (notice) drawRobotNotice(ctx, rx, py, notice, T + i)
                    ctx.restore()
                  }
                  if (extraRobots > 0) {
                    drawSign(ctx, 72, 22, `+${extraRobots}`, '#10243d', '#84f2d1', 7, '#4e9d96')
                  }
                }
              }

              drawArt(ctx, art?.front, frame, pod.roomId)
              shade(.42 * dim)

              // Active / highlighted / freshly-hired rim glow
              if (isSelected || cam.hoveredRoom === pod.roomId || isHighlighted || (isDropped && dropElapsed < 3)) {
                const rimCol = office || (isHighlighted && !isSelected) ? BRASS : AQUA
                const half = office ? OFFICE_RADIUS / 2 : 48
                const bottom = office ? 26 : 11
                const center = office ? OFFICE_CENTER_Y : 0
                for (const d of [1, -1]) {
                  strokeC(ctx, [0, center + half + 1], [2 * half * d, center + 1], rimCol, 1)
                  strokeC(ctx, [0, center + half + bottom], [2 * half * d, center + bottom], rimCol, 1)
                }
              }

              if (isDropped && !reducedMotion.matches && dropElapsed > 0.55 && dropElapsed < 1.45) {
                const a = (dropElapsed - 0.55) / 0.9
                for (let i = 0; i < 23; i++) {
                  star(
                    ctx,
                    Math.sin(i * 3.5) * (72 + 35 * a),
                    24 + Math.cos(i * 3.5) * 25 - 60 * a,
                    i % 2 ? BRASS : AQUA,
                    Math.max(1, Math.round(3 * (1 - a)))
                  )
                }
              }
            })
            if (clipped) ctx.restore()
            if (pod.kind === 'boss') {
              for (const walker of [bossArrival, secretaryArrival]) {
                if (walker?.atOffice && !walker.behindDesk) drawArrival(ctx, walker, T)
              }
              if (boss?.atOffice && !boss.behindDesk) paintBoss(boss.x, boss.y)
              for (const person of unpainted) if ('atOffice' in person && person.atOffice) paintVisitor(person)
            }
          }

          for (const person of unpainted) paintVisitor(person)
          for (const walker of inHall) paintWalker(walker)
          if (inAisle && boss) paintBoss(boss.x, boss.y)
          if (worker) paintWorker()
          if (!outdoorWeatherPainted) {
            drawPublic('front')
            paintIsolated(ctx, 'outdoorWeather', () => drawOutdoorWeather(ctx, cam, light, T))
          }
          if (walkingBoss || positioned) {
            // A screen-sized gold pointer keeps the player visible beneath roofs.
            const x = boss?.x ?? bossHome.x
            const y = (boss?.y ?? bossHome.y) - 35
            ctx.save()
            ctx.translate(x, y)
            ctx.scale(1 / scale, 1 / scale)
            ctx.translate(0, reducedMotion.matches ? 0 : Math.sin(T * 4) * 1.5)
            ctx.beginPath()
            ctx.roundRect(-22, -26, 44, 19, 8)
            ctx.fillStyle = '#241e21'
            ctx.strokeStyle = '#ffd376'
            ctx.lineWidth = 1.4
            ctx.fill()
            ctx.stroke()
            ctx.fillStyle = '#ffe1a2'
            ctx.font = 'bold 11px system-ui'
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(tr('campus.boss'), 0, -16)
            ctx.beginPath()
            ctx.moveTo(-5, -7)
            ctx.lineTo(5, -7)
            ctx.lineTo(0, -1)
            ctx.closePath()
            ctx.fill()
            ctx.restore()
          }
          if (characters) paintIsolated(ctx, 'characters:finish', () => characters.finishPainting(ctx))
          // Attach feedback to the employee, including while visiting the boss or walking home.
          if (positions && !reducedMotion.matches) for (const fx of celebrationsRef.current) {
            const person = positions.get(fx.botId)
            if (person) drawCelebration(ctx, person.x, person.y - (fx.kind === 'approve' ? 32 : 48), nowSec - fx.startedAt, fx.kind)
          }
          if (!stillFrame) paintIsolated(ctx, 'selection', () => drawSelection(ctx, campus, cam, pointerRef.current))
        },
        scale
      )

      characters?.end()
      artRuntime?.end()
      if (stillFrame) {
        if (step && !step.capture) return null
        const profile = stillFrame.profile
        if (profile && !rehearsal) {
          const pixels = (c?: HTMLCanvasElement) => c ? c.width * c.height : 0
          const more = profile.sample(performance.now() - paintStart, {
            ground: pixels(base?.canvas) + pixels(ground?.canvas),
            art: animation?.cache.cachedPixels ?? 0, world: campus.worldDraw.cachedPixels
          })
          if (more) {
            // Yield between draws, reuse camera and caches, encode only the final image.
            sampleTimer = window.setTimeout(() => {
              try { drawFrame(performance.now(), true) } catch { profile.failed() }
            }, 0)
            return null
          }
        }
        // React can replay mount effects. Deliver the completed canvas only once.
        captured.current = stillFrame
        stillFrame.onFrame(canvas, {
          x: (cam.w / 2 - originX) / scale, y: (cam.h / 2 - originY) / scale, scale,
          ...(take && { time: nowSec, focused: !!take.focus })
        })
        return null
      }
      if (guest?.notify) liveRef.current.onCandidateArrived?.(guest.notify)
      // A moving target can enter or leave a stationary pointer even between mouse events.
      const pointer = artPointer.current
      if (pointer && !pointerRef.current) {
        const { x: wx, y: wy } = screenToWorld(cam, pointer[0], pointer[1])
        artRuntime?.hover(artRuntime?.hit(wx, wy, createArtOcclusionPredicate(campus, wx, wy, liveRef.current.selectedRoomId)))
        const hint = hintRef.current
        if (hint && !hint.hidden && hintLocale !== frameLocale) {
          const box = getCanvasBox()
          const hit = box ? hitTest(box.left + pointer[0], box.top + pointer[1]) : null
          if (hit && 'hint' in hit && hit.hint && box) {
            const robot = hit.type === 'robot' || (hit.type === 'computer' && !!hit.sessionId)
            hintMeasureRef.current.text = ''
            showHint(hit.hint, robot, pointer[0], pointer[1], box.width)
          } else hideHint()
        }
        hintLocale = frameLocale
        if (cam.hoverOfficeItem === 'robot' && hint && !hint.hidden) {
          const robot = pickRobot(botHitsRef.current, wx, wy)
          if (!robot) hideHint()
          else if (hint.textContent !== robot.hint) {
            const box = getCanvasBox()
            hintMeasureRef.current.text = ''
            if (box) showHint(robot.hint, true, pointer[0], pointer[1], box.width)
            else hint.textContent = robot.hint
          }
        }
      }

      const positionAbove = (el: HTMLElement, p: Stroller, offset: number) => {
        const { x, y } = worldToScreen(cam, p.x, p.y - 39)
        const transform = `translate(${x}px, ${y - offset}px) translate(-50%, -100%)`
        if (el.style.transform !== transform) el.style.transform = transform
      }
      const speech = speechRef.current
      if (speech) {
        if (speech.hidden !== !strollLine) speech.hidden = !strollLine
        if (strollTurn && strollLine) {
          const actor = travelers.get(strollTurn.speaker)!
          // Keep the tail over the speaker, but clear both faces on a diagonal path.
          const top = Math.min(speakers[0].y, speakers[1].y)
          positionAbove(speech, actor, 8 + (actor.y - top) * scale)
          const name = participants.get(actor.botId)!.name
          if (speech.firstElementChild!.textContent !== name) speech.firstElementChild!.textContent = name
          if (speech.lastElementChild!.textContent !== strollLine) speech.lastElementChild!.textContent = strollLine
        }
      }
      for (const [id, button] of walkNames.current) {
        const person = travelers.get(id)
        const visible = person?.public && !person.inStudio && !person.behindDesk && !person.atOffice &&
          !encounter?.pair.includes(id) && !walkChatId && !(surface && coveredAt(surface, person, person.x, person.y - 31))
        if (button.hidden !== !visible) button.hidden = !visible
        if (visible) positionAbove(button, person, closest?.botId === id ? 31 : 3)
      }

      const bubble = thoughtRef.current
      if (bubble) {
        if (bubble.hidden !== !thought) bubble.hidden = !thought
        if (thought) {
          const { x, y } = worldToScreen(cam, thoughtX, thoughtY)
          const transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`
          if (bubble.style.transform !== transform) bubble.style.transform = transform
          const text = bubble.firstElementChild!
          if (text.textContent !== thought) text.textContent = thought
        }
      }

      const invite = invitationRef.current
      if (!invite) {
        if (lastInviteEl) inviteObserver?.unobserve(lastInviteEl)
        if (lastInvitePositioned) {
          lastInvitePositioned = false
          lastInviteNotify?.(false)
        }
        lastInviteEl = null
        lastInviteTransform = ''
        lastInviteTailOffset = Number.NaN
        lastInviteW = 0
        lastInviteNotify = undefined
      } else if (speakerId) {
        const isNewInvite = invite !== lastInviteEl
        if (isNewInvite) {
          if (lastInviteEl) inviteObserver?.unobserve(lastInviteEl)
          inviteObserver?.observe(invite)
          lastInviteW = parseFloat(getComputedStyle(invite).width) || invite.getBoundingClientRect().width || 0
        }
        if (isNewInvite || !invite.matches(':hover, :focus-within')) {
          const point = travelers.get(speakerId) ?? meetings.get(speakerId)?.points.at(-1)
            ?? homeRoutes.get(speakerId)?.points.at(-1)
          const screen = point ? worldToScreen(cam, point.x, point.y - 43) : undefined
          const x = screen ? screen.x : Math.round(cam.w / 2)
          const y = screen ? screen.y : Math.round(cam.h * 0.45)
          const bubbleW = lastInviteW
          const clampedLeft = Math.round(Math.max(12, Math.min(x - bubbleW / 2, cam.w - bubbleW - 12)))
          const thinking = Boolean(liveRef.current.campus.invitation?.thinking)
          const clampedTop = Math.round(thinking
            ? Math.max(12, Math.min(y - 34, cam.h - 124))
            : Math.max(12, Math.min(y - 92, cam.h - 196)))
          const transform = `translate(${clampedLeft}px, ${clampedTop}px)`
          const tailOffset = Math.round(Math.max(12, Math.min(x - clampedLeft - 7, Math.max(12, bubbleW - 26))))
          if (isNewInvite || transform !== lastInviteTransform) {
            invite.style.transform = transform
            lastInviteTransform = transform
          }
          if (isNewInvite || tailOffset !== lastInviteTailOffset) {
            invite.style.setProperty('--tail-offset', tailOffset + 'px')
            lastInviteTailOffset = tailOffset
          }
          if (invite.dataset.positioned !== 'true') invite.dataset.positioned = 'true'
          lastInviteEl = invite
        }
        const invitation = liveRef.current.campus.invitation
        const ready = Boolean(invitation && !invitation.thinking && invite.dataset.positioned === 'true')
        const notify = invitation?.onPositioned
        if (lastInvitePositioned !== ready || lastInviteNotify !== notify) {
          if (lastInvitePositioned && lastInviteNotify && lastInviteNotify !== notify) lastInviteNotify(false)
          lastInvitePositioned = ready
          lastInviteNotify = notify
          notify?.(ready)
        }
      } else if (lastInvitePositioned) {
        lastInvitePositioned = false
        lastInviteNotify?.(false)
      }

      // Keep the secretary label anchored to the office, including mirrored layouts.
      if (plateEls.current.has('__hire__')) {
        const free = nextEmptyPlot(cells, design, campus.campusSize)
        const [x, y] = free ? project(free[0] * 74, free[1] * 74, surface?.height(...free)) : [0, 0]
        placePlate('__hire__', x, y, !free || hidePlates || Boolean(focusedId))
      }
      const officeSide = officeSite.facing === 'right' ? -1 : 1
      const secretaryPlate = plateEls.current.get('__secretary__')
      const secretaryStatus = secretary?.label ?? ''
      if (secretaryPlate && secretaryPlate.dataset.away !== secretaryStatus) secretaryPlate.dataset.away = secretaryStatus
      placePlate('__secretary__', officeSite.x + officeSide * SECRETARY_SEAT[0], officeSite.top + 32, hidePlates || Boolean(focusedId))
      const power = powerAnchor.current
      if (power) {
        const hidden = hidePlates || Boolean(focusedId)
        if (power.hidden !== hidden) power.hidden = hidden
        const { x, y } = worldToScreen(cam, station.x, station.y)
        const transform = `translate(${x}px, ${y}px) scale(${scale.toFixed(3)})`
        if (power.style.transform !== transform) power.style.transform = transform
        power.classList.toggle('compact', scale < 0.85)
        power.classList.toggle('custom', !!(powerArt?.shell || powerArt?.cell))
        const powerFont = Math.round(Math.max(6.5, Math.min(11.5, 14 / scale)) * 2) / 2
        const size = `${powerFont}px`
        if (power.style.fontSize !== size) power.style.fontSize = size
      }

      if (platesRef.current) {
        const compact = !focusedId && scale < 0.85
        if (platesRef.current.classList.contains('compact') !== compact)
          platesRef.current.classList.toggle('compact', compact)
        const font = focusedId
          ? 15
          : Math.round(Math.min(16, Math.max(Math.min(9, cam.w / 44), scale * 8.6)))
        const size = `${font}px`
        if (platesRef.current.style.fontSize !== size) platesRef.current.style.fontSize = size
      }

      const pct = Math.round((scale / Math.max(0.01, cam.base)) * 100)
      if (pct !== lastZoomTextRef.current) {
        lastZoomTextRef.current = pct
        setZoomText(pct)
      }
      if (!resized && animation) animation.cadence.painted(performance.now() - paintStart)
      if (reducedMotion.matches && !moving && !worldHz) return null
      return hz ? Math.max(0, nextPaint - performance.now()) : 0
    }

    const releaseBuffers = () => {
      animation?.cache.clear()
      if (base) {
        releaseCanvas(base.canvas)
        base = undefined
      }
      if (ground) {
        releaseCanvas(ground.canvas)
        ground = undefined
      }
    }

    handleResize()
    if (stillFrame?.profile || rehearsal) return () => {
      disposed = true
      window.clearTimeout(sampleTimer)
      window.clearTimeout(rehearsalTimer)
      releaseBuffers()
    }
    if (stillFrame) {
      releaseBuffers()
      return
    }
    const observer = new ResizeObserver(handleResize)
    observer.observe(canvas)
    const interrupt = () => strolls.cancel(true)
    const onVisibility = () => {
      strolls.cancel(true)
      if (document.hidden) {
        stopLoop()
        prevMs = 0
        releaseBuffers()
        clearCampusCaches()
        clearWeatherArtCache()
        clearEditionCaches()
      } else {
        syncLoop()
      }
    }
    const onReducedMotionChange = () => wakeLoop()
    if ('addEventListener' in reducedMotion) {
      reducedMotion.addEventListener('change', onReducedMotionChange)
    }
    window.addEventListener('resize', refreshCanvasBox)
    window.addEventListener('blur', interrupt)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', interrupt)
    syncLoop()
    return () => {
      disposed = true
      loopControlRef.current = { sync() {}, wake() {} }
      if ('removeEventListener' in reducedMotion) {
        reducedMotion.removeEventListener('change', onReducedMotionChange)
      }
      window.removeEventListener('resize', refreshCanvasBox)
      window.removeEventListener('blur', interrupt)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', interrupt)
      strolls.cancel()
      off?.()
      stopLoop()
      window.clearTimeout(sampleTimer)
      window.clearTimeout(rehearsalTimer)
      observer.disconnect()
      inviteObserver?.disconnect()
      if (lastInvitePositioned) {
        lastInvitePositioned = false
        lastInviteNotify?.(false)
      }
      releaseBuffers()
    }
  }, [store, computeCameraTarget, arrivals, artRuntime, characters, stillFrame, refreshCanvasBox, getCanvasBox, showHint, hideHint])

  // A pressed pointer belongs to its original space until release, including
  // motion beyond its bounds. Invert the same rounded camera origin used by draw.
  const spacePoint = useCallback((sx: number, sy: number, captured?: string) => {
    const id = activeWorld.current
    const { campus, selectedRoomId } = liveRef.current
    if (!id || selectedRoomId !== id || (captured && captured !== id)) return
    const site = campus.terrain.landmarks.get(id)
    const cam = paintedCamRef.current
    if (!site || !cam.scale) return
    const { x, y } = screenToWorld(cam, sx, sy)
    const point = campus.worldDraw.pointer(site, campus.worldFrame(id), x, y, !!captured)
    if (point) return { type: 'world' as const, id, ...point }
  }, [])

  // World-space hit testing (foreground rooms/robots -> custom art -> background places)
  const hitTest = useCallback((clientX: number, clientY: number, adjust = false) => {
    const box = getCanvasBox()
    if (!box) return null
    const cam = paintedCamRef.current
    if (!cam.scale) return null
    const sx = clientX - box.left
    const sy = clientY - box.top
    const { x, y } = screenToWorld(cam, sx, sy)

    const { campus, walkingBoss, park } = liveRef.current
    const { scene, terrain, places, selecting } = campus
    const selected = liveRef.current.selectedRoomId
    const rawSurface = terrain.paths?.surface
    const surface = rawSurface && isSurfaceCurrent(rawSurface) ? rawSurface : undefined
    const isArtOccluded = createArtOcclusionPredicate(campus, x, y, selected)
    const interactive = !selecting && !adjust && artRuntime?.hit(x, y, isArtOccluded)
    if (interactive && artRuntime?.scopeOf(interactive)?.startsWith('character:')) {
      return { type: 'art' as const, key: interactive }
    }
    if (walkingBoss || (!campus.editing && !adjust)) {
      const walker = walkersRef.current.find(w =>
        Math.abs(x - w.x) < Math.max(14, 11 / cam.scale) && y > w.y - 35 && y < w.y + 3 &&
        !(surface && coveredAt(surface, w, x, y)))
      if (walker) return { type: 'person' as const, botId: walker.botId }
    }
    const program = !adjust && !selecting ? campus.program : undefined
    if (walkingBoss) {
      if (!program && campus.program?.paused) return { type: 'walk' as const, stop: undefined }
      const scope = interactive ? artRuntime?.scopeOf(interactive) : undefined
      const landmarkId = scope && scene.art.landmarks.has(scope) ? scope : undefined
      return pickCampusWalk(program, park, x, y, landmarkId, x, y)
    }
    const point = adjust ? undefined : spacePoint(sx, sy)
    if (point?.hit) return point
    if (point && (!interactive || artRuntime?.scopeOf(interactive) !== 'inside:' + selected)) return point
    const cellHit = pickCell(campus, x, y, adjust, interactive)
    if (cellHit) return cellHit
    if (interactive && selected && artRuntime?.scopeOf(interactive) === 'inside:' + selected) {
      return { type: 'art' as const, key: interactive }
    }

    const cell = cellAt(x, y, surface, campus.campusSize)
    const inExtension = (site: CampusPlot) =>
      cell && site.cells.some(([u, v], index) => index > 0 && u === cell[0] && v === cell[1])

    const sorted = sortCampusEntities(liveRef.current.pods, selected)
    let pod: CampusPod | undefined
    for (let i = sorted.length - 1; i >= 0; i--) {
      const p = sorted[i]
      if (surface && p.roomId !== selected && coveredAt(surface, p, x, y, podVisualRadius(p.kind))) continue
      const h = y - p.top
      let hitPod = false
      if (p.kind === 'boss') {
        const dx = Math.abs(x - p.x)
        hitPod = dx <= OFFICE_RADIUS && h >= -OFFICE_TOP + dx / 2 && h <= 90 - dx / 2
      } else if (p.kind === 'library') {
        const dx = Math.abs(x - p.x)
        hitPod = dx <= 97 && h >= -101 + Math.max(0, dx - 19) / 2 && h <= 58 - dx / 2
      } else {
        const ratio = p.kind === 'meeting' ? HALL_SCALE : 1
        hitPod = Math.abs(x - p.x) / ratio + Math.max(h / ratio - 10, -h / ratio - 35, 0) * 2 <= 97
      }
      if (hitPod) {
        pod = p
        break
      }
    }
    if (!pod) {
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (inExtension(sorted[i])) {
          pod = sorted[i]
          break
        }
      }
    }

    // Allow object/landmark entry hotspots unless a nearer foreground room occludes the click.
    const entry = interactive && artRuntime?.entryOf(interactive)
    if (entry) {
      const entryScope = artRuntime?.scopeOf(interactive)
      const entrySite = entryScope ? terrain.landmarks.get(entryScope.replace(/^inside:/, '')) : undefined
      const entryDepth = entrySite ? entrySite.y + (entrySite.z ?? 0) : Infinity
      const podDepth = pod ? pod.y + (pod.z ?? 0) : -Infinity
      if (!pod || pod.roomId === selected && entryScope === 'inside:' + selected || entryDepth >= podDepth) {
        return { type: 'place' as const, id: entry }
      }
    }

    // Only allow a studio robot hit if it belongs to the topmost hit room (or no foreground room covers it)
    // and is not hidden behind foreground terrain.
    const hitBot = pickRobot(botHitsRef.current, x, y)
    if (hitBot && (!pod || hitBot.roomId === pod.roomId)) {
      const botPod = liveRef.current.pods.find(p => p.roomId === hitBot.roomId)
      const botHidden = surface && botPod && botPod.roomId !== selected &&
        coveredAt(surface, botPod, x, y, podVisualRadius(botPod.kind))
      if (!botHidden) return { type: 'robot' as const, ...hitBot }
    }

    const action = interactive ? { type: 'art' as const, key: interactive } : null
    if (!pod) {
      const worldPlace = pickWorldPlace(campus, cell, selected)
      if (worldPlace) return worldPlace
      if (isInsideSpaceFloor(campus, cell, selected)) return { type: 'floor' as const }
      if (!action && !campus.editing && cell) {
        const place = [...places.values()].find(v => v.cells.some(([u, v]) => u === cell[0] && v === cell[1]))
        if (place) return { type: 'place' as const, id: place.id }
      }
      // Preserve built-in interactions (including rooms, robots and app entries)
      // even when an outdoor entity is painted over them.
      return action ?? pickCampusEntity(program, x, y)
    }

    // Visitors, the computer and its robots work from the overview too. The rack stays close-up only.
    if (pod.kind === 'boss') {
      const customBossFurniture = hasCustomRoomFurniture(campus, pod.roomId)
      const lx = (x - pod.x) * (pod.facing === 'right' ? -1 : 1)
      const ly = y - pod.top
      if (!selected || pod.roomId === selected) {
        const guest = visitorHits.current.find(person => Math.abs(person.x - x) <= 12 && y >= person.y - 31 && y <= person.y + 3)
        if (guest) return { type: 'visitor' as const, taskId: guest.taskId }
      }
      if (action && customBossFurniture && artRuntime?.scopeOf(action.key) === pod.roomId) {
        return action
      }
      const [mx, my] = BOSS_MONITOR
      if (Math.abs(lx - mx) <= 13 && ly >= my - 33 && ly <= my + 2) {
        return { type: 'computer' as const, roomId: pod.roomId, hint: tr('app.computer') + ' · AI ' + tr('app.chat') }
      }
      const robot = liveRef.current.bossRobots.find((item, i) => {
        if (i >= BOSS_ROBOT_SLOTS.length) return false
        const [rx, ry] = BOSS_ROBOT_SLOTS[i]
        const body = Math.abs(lx - rx) < 12 && Math.abs(ly - ry + 11) < 13
        const badge = item.kind !== 'working' && Math.abs(lx - rx - ROBOT_NOTICE.x) <= 9 && Math.abs(ly - ry - ROBOT_NOTICE.y) <= 9
        return body || badge
      })
      if (robot) {
        return { type: 'computer' as const, roomId: pod.roomId, sessionId: robot.id, hint: engineLabel(robot.agentType) + ' · ' + robot.label }
      }
      const [sx, sy] = SECRETARY_SEAT
      const [dx, dy] = SECRETARY_DESK
      if ((Math.abs(lx - sx) <= 16 && ly >= sy - 44 && ly <= sy + 3) ||
        (lx >= dx - 17 && lx <= dx + 30 && ly >= dy - 29 && ly <= dy + 10)) {
        return { type: 'secretary' as const, hint: tr('app.callSecretary') }
      }
      if (pod.roomId === liveRef.current.selectedRoomId && lx >= 80 && lx <= 133 && ly >= -67 && ly <= -14) {
        return { type: 'projects' as const, roomId: pod.roomId }
      }
    }

    let seat: typeof seatHits.current[number] | undefined
    let nearest = 13
    for (const h of seatHits.current) {
      if (h.roomId !== pod.roomId) continue
      const d = Math.hypot(h.x - x, h.y - y)
      if (d < nearest) { nearest = d; seat = h }
    }
    if (action && !seat) return action
    return { type: 'room' as const, roomId: pod.roomId, hint: pod.kind === 'library' ? tr('app.library') + ' · ' + tr('campus.skills') : seat?.hint }
  }, [artRuntime, spacePoint, getCanvasBox])

  const flushHover = useCallback(() => {
    hoverRafRef.current = 0
    const pending = pendingHoverRef.current
    pendingHoverRef.current = null
    const canvas = canvasRef.current
    if (!pending || pointerRef.current || !canvas) return
    const box = getCanvasBox()
    if (!box) return
    const hit = hitTest(pending.clientX, pending.clientY, pending.shiftKey)
    if (hit?.type === 'world') liveRef.current.campus.worldInput(hit.id, { x: hit.x, y: hit.y, down: false })
    const cam = cameraRef.current
    const nextCell = hit?.type === 'cell' ? hit.cell : undefined
    const nextOfficeItem = hit?.type === 'projects' || hit?.type === 'computer' || hit?.type === 'robot' ? hit.type : undefined
    const nextRoom = hit && 'roomId' in hit ? hit.roomId : undefined
    const hoverChanged = cam.hoveredCell !== nextCell || cam.hoverOfficeItem !== nextOfficeItem || cam.hoveredRoom !== nextRoom
    cam.hoveredCell = nextCell
    cam.hoverOfficeItem = nextOfficeItem
    cam.hoveredRoom = nextRoom
    if ((hit?.type === 'room' || hit?.type === 'computer' || hit?.type === 'robot' || hit?.type === 'secretary') && hit.hint) {
      const robot = hit.type === 'robot' || (hit.type === 'computer' && !!hit.sessionId)
      showHint(hit.hint, robot, pending.sx, pending.sy, box.width)
    } else {
      hideHint()
    }
    artRuntime?.hover(hit?.type === 'art' ? hit.key : undefined)
    canvas.style.cursor = hit?.type === 'walk' ? (hit.stop ? 'crosshair' : 'not-allowed')
      : hit?.type === 'world' ? (hit.hit ? 'pointer' : 'default')
      : hit?.type === 'cell' ? (hit.cell ? 'crosshair' : 'grab') : hit && hit.type !== 'floor' ? 'pointer' : 'grab'
    if (hoverChanged || hit?.type === 'art') loopControlRef.current.wake()
  }, [artRuntime, getCanvasBox, hideHint, hitTest, showHint])

  // A finished or read conversation can leave the slot while the pointer stays still.
  useEffect(() => {
    const pointer = artPointer.current
    const hint = hintRef.current
    const cam = cameraRef.current
    if (cam.hoverOfficeItem !== 'computer' || !pointer || pointerRef.current || !hint || hint.hidden) return
    const box = getCanvasBox()
    if (!box) return
    const hit = hitTest(box.left + pointer[0], box.top + pointer[1])
    if (hit?.type === 'computer') {
      hintMeasureRef.current.text = ''
      showHint(hit.hint, !!hit.sessionId, pointer[0], pointer[1], box.width)
    } else {
      hideHint()
      cam.hoverOfficeItem = undefined
    }
  }, [bossRobots, getCanvasBox, hideHint, hitTest, showHint])

  // Wheel zoom listener (non-passive so preventDefault suppresses page bounce)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || stillFrame) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const rectBox = getCanvasBox()
      if (!rectBox) return
      zoomBy(Math.exp(-e.deltaY * 0.0016), e.clientX - rectBox.left, e.clientY - rectBox.top)
    }
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', onWheel)
  }, [zoomBy, stillFrame, getCanvasBox])

  if (stillFrame) return <canvas ref={canvasRef} hidden />

  const office = pods.find(pod => pod.kind === 'boss')
  const rooms: RoomLink[] = []
  for (const pod of pods) {
    if (pod.kind !== 'meeting') continue
    const meeting = roomMeeting
    rooms.push({
      roomId: pod.roomId, name: pod.roomName || tr('campus.meetingRoom'),
      ...(meeting ? roomSession(meeting).link : { description: tr('campus.meetingStart') }),
      icon: <IIParkIcon name="meeting" />, onSelect: () => onSelectRoom(pod.roomId)
    })
  }
  rooms.push({ roomId: LIBRARY_ID, name: tr('app.library'), description: libraryLabel,
    icon: <IIParkIcon name="book" />, onSelect: () => onSelectRoom(LIBRARY_ID) })
  rooms.push(...campus.roomLinks)

  const bindPlate = (key: string) => (el: HTMLButtonElement | null) => {
    if (el) plateEls.current.set(key, el)
    else plateEls.current.delete(key)
  }

  return (
    <section id="viewport" aria-label={'IIPark · ' + tr('campus.overview')} onKeyDown={e => {
      if (!walkingBoss || !canWalk || e.metaKey || e.ctrlKey || e.altKey || e.nativeEvent.isComposing) return
      if (e.code === 'KeyE' && nearbyId && !e.repeat) {
        e.preventDefault()
        approachEmployee(nearbyId)
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        setManualWalk(false)
        return
      }
      const dir = directionKeys.get(e.code)
      if (!dir || e.target !== canvasRef.current) return
      e.preventDefault()
      const trip = order.current
      if (e.repeat && trip && !trip.arrived) return
      const { x, y } = trip?.stop ?? park.officeExit ?? pods[0]
      const [dx, dy] = dir
      const stop = park.pick(x + 148 * dx, y + 74 * dy)
      if (stop && (stop.x - x) * dx + (stop.y - y) * dy > 1) walkTo(stop)
    }}>
      <canvas
        ref={canvasRef}
        id="world"
        tabIndex={0}
        aria-label={walkingBoss ? [tr('campus.move'), 'E · ' + tr('app.chat'), 'Esc · ' + tr('campus.return')].join(' · ') :
          'IIPark · ' + tr('campus.pan') + (audienceKey ? ' · ' + audienceKey + ' · ' + tr('app.audience') : '')}
        onPointerEnter={() => { refreshCanvasBox() }}
        onPointerDown={(e) => {
          const canvas = canvasRef.current
          if (!canvas || e.button !== 0 || !e.isPrimary) return
          cancelHover()
          canvas.focus()
          canvas.setPointerCapture(e.pointerId)
          const box = refreshCanvasBox()
          if (!box) return
          const p: [number, number] = [e.clientX - box.left, e.clientY - box.top]
          const hit = hitTest(e.clientX, e.clientY, e.shiftKey)
          if (hit?.type === 'world') {
            const world = { roomId: hit.id, pointerId: e.pointerId }
            pointerRef.current = { start: p, prev: p, moved: false, adjust: false, world }
            campus.worldInput(hit.id, { x: hit.x, y: hit.y, down: true, hit: hit.hit })
            return
          }
          const anchor = (selecting || e.shiftKey) && hit?.type === 'cell' ? hit.cell : undefined
          if (anchor) cameraRef.current.hoveredCell = anchor
          // A moving target can leave the pointer before release.
          const pressed = hit?.type === 'person' || hit?.type === 'entity' ? hit : undefined
          pointerRef.current = { start: p, prev: p, moved: false, anchor, adjust: e.shiftKey, pressed }
        }}
        onPointerMove={(e) => {
          const canvas = canvasRef.current
          if (!canvas) return
          const box = getCanvasBox()
          if (!box) return
          const p: [number, number] = [e.clientX - box.left, e.clientY - box.top]
          artPointer.current = p
          const drag = pointerRef.current
          if (!drag) {
            pendingHoverRef.current = {
              clientX: e.clientX,
              clientY: e.clientY,
              shiftKey: e.shiftKey,
              sx: p[0],
              sy: p[1]
            }
            if (!hoverRafRef.current) hoverRafRef.current = requestAnimationFrame(flushHover)
            return
          }
          cancelHover()
          hideHint()
          if (drag.world) {
            if (e.pointerId !== drag.world.pointerId) return
            const point = spacePoint(...p, drag.world.roomId)
            if (point) campus.worldInput(point.id, { x: point.x, y: point.y, down: true })
            drag.prev = p
            return
          }
          if (drag.anchor) {
            const hit = hitTest(e.clientX, e.clientY, drag.adjust)
            cameraRef.current.hoveredCell = hit?.type === 'cell' ? hit.cell : undefined
            canvas.style.cursor = cameraRef.current.hoveredCell ? 'crosshair' : 'not-allowed'
            loopControlRef.current.wake()
            return
          }
          if (Math.hypot(p[0] - drag.start[0], p[1] - drag.start[1]) > 4) {
            canvas.style.cursor = 'grabbing'
            cameraRef.current.hoveredRoom = undefined
            cameraRef.current.hoverOfficeItem = undefined
            drag.moved = true
          }
          if (drag.moved) {
            const cam = cameraRef.current
            takeCamera()
            cam.gx -= (p[0] - drag.prev[0]) / Math.max(0.1, cam.goal)
            cam.gy -= (p[1] - drag.prev[1]) / Math.max(0.1, cam.goal)
            loopControlRef.current.wake()
          }
          drag.prev = p
        }}
        onPointerLeave={() => {
          cancelHover()
          artPointer.current = undefined
          artRuntime?.hover()
          hideHint()
          cameraRef.current.hoveredRoom = undefined
          cameraRef.current.hoveredCell = undefined
          cameraRef.current.hoverOfficeItem = undefined
          loopControlRef.current.wake()
        }}
        onPointerCancel={e => {
          cancelHover()
          const drag = pointerRef.current
          if (drag?.world) {
            if (e.pointerId !== drag.world.pointerId) return
            const point = spacePoint(...drag.prev, drag.world.roomId)
            if (point) campus.worldInput(point.id, { x: point.x, y: point.y, down: false })
          }
          artPointer.current = undefined
          artRuntime?.hover()
          pointerRef.current = null
        }}
        onPointerUp={(e) => {
          cancelHover()
          const drag = pointerRef.current
          if (drag?.world && e.pointerId !== drag.world.pointerId) return
          pointerRef.current = null
          e.currentTarget.style.cursor = 'grab'
          if (drag?.world) {
            const box = getCanvasBox()
            const point = box ? spacePoint(e.clientX - box.left, e.clientY - box.top, drag.world.roomId) : undefined
            if (point) campus.worldInput(point.id, { x: point.x, y: point.y, down: false })
            return
          }
          if (!drag || drag.moved) return
          const hit = drag.pressed ?? hitTest(e.clientX, e.clientY, drag.adjust)
          if (drag.anchor && hit?.type !== 'cell') return
          if (!hit || hit.type === 'room') {
            handleRoomClick(hit, selectedRoomId, onSelectRoom)
          } else if (hit.type === 'person') {
            if (walkingBoss || hit.botId === SECRETARY_ID) approachEmployee(hit.botId)
            else {
              const studio = desks.get(hit.botId)
              if (studio) onSelectRoom(studio.roomId)
            }
          } else if (hit.type === 'entity') {
            if (campus.program === hit.program) hit.program.hit(hit.id, hit.x, hit.y)
          } else if (hit.type === 'walk') {
            if (hit.stop) walkTo(hit.stop)
            e.currentTarget.style.cursor = hit.stop ? 'crosshair' : 'not-allowed'
          } else if (hit.type === 'place') {
            campus.openPlace(hit.id)
          } else if (hit.type === 'art') {
            artRuntime?.click(hit.key)
            e.currentTarget.style.cursor = 'pointer'
          } else if (hit.type === 'cell') {
            selectCell(campus, hit, drag)
          } else if (hit.type === 'robot') {
            if (hintRef.current) hintRef.current.hidden = true
            cameraRef.current.hoverOfficeItem = undefined
            onSelectRoom(hit.roomId, hit.taskId, hit.robotId)
          } else if (hit.type === 'secretary') {
            onOpenSecretary()
          } else if (hit.type === 'visitor') {
            onOpenAudience(hit.taskId)
          } else if (hit.type === 'computer') {
            if (hintRef.current) hintRef.current.hidden = true
            cameraRef.current.hoverOfficeItem = undefined
            onOpenBossComputer(hit.sessionId)
          } else if (hit.type === 'projects') {
            onOpenProjects()
          }
        }}
      />

      <CampusWeather onOpenSettings={onOpenCampusSettings} />
      {campus.panel}
      <div ref={thoughtRef} className="employee-thought" role="status" hidden><span /></div>
      <div ref={hintRef} className="meeting-hint" hidden />
      {hasStation && !selectedRoomId && <PowerStation anchor={powerAnchor} rows={quotas} members={members} mirrored={terrain.services.power.facing === 'right'}
        onHighlight={setQuotaAgent} onSettings={onOpenSettings} />}
      {/* Room labels follow the camera. */}
      <div id="plates" ref={platesRef}>
        <button
          ref={bindPlate('__secretary__')}
          type="button"
          className={`plate${snapshot && highlightedBots.has(snapshot.secretary.id) ? ' highlighted' : ''}`}
          data-kind="secretary"
          data-away=""
          data-id="-3"
          onClick={onOpenSecretary}
        >
          <b>{snapshot?.secretary.name ?? tr('app.secretary')}</b>
          <span>{snapshot?.secretary.title ?? tr('app.secretary')}</span>
        </button>

        {campus.plates(bindPlate)}
        {pods.map((pod) => {
          const isSelected = pod.roomId === selectedRoomId
          const isHighlighted = pod.botId ? highlightedBots.has(pod.botId) : false

          if (pod.kind === 'boss') {
            const receive = isSelected && waitingCount > 0
            return (
              <button
                key={pod.roomId}
                ref={bindPlate(pod.roomId)}
                type="button"
                className={`plate${isSelected ? ' active' : ''}`}
                data-kind="boss"
                data-id="-1"
                title={receive ? shortcutTitle('audience', tr('app.audience')) : isSelected ? tr('app.overview') : shortcutTitle('office', tr('app.office'))}
                onClick={() => receive ? onOpenAudience() : onSelectRoom(isSelected ? undefined : pod.roomId)}
              >
                <b>{receive ? tr('app.audience') : tr('app.office')}</b>
                {receive && audienceKey && <kbd>{audienceKey}</kbd>}
              </button>
            )
          }

          if (pod.kind === 'library') {
            return <button key={pod.roomId} ref={bindPlate(pod.roomId)} type="button"
              className="plate" data-kind="library" aria-label={tr('app.library') + ' · ' + libraryLabel}
              title={shortcutTitle('library', tr('app.library') + ' · ' + libraryLabel)} onClick={() => onSelectRoom(pod.roomId)}>
              <b>{tr('app.library')}</b><strong>{skillCount === undefined ? '…' : number(skillCount)}<span>{tr('campus.skills')}</span></strong>
            </button>
          }
          if (pod.kind === 'meeting') {
            const m = roomMeeting
            const label = pod.roomName || tr('campus.meetingRoom')
            return (
              <button
                key={pod.roomId}
                ref={bindPlate(pod.roomId)}
                type="button"
                className={`plate${isSelected ? ' active' : ''}`}
                data-kind="meeting"
                data-status={m?.status ?? 'idle'}
                title={m ? `${label} · ${m.title || m.topic}\n${displayMeetingLastText(locale, m)}` : label + ' · ' + tr('campus.meetingStart')}
                onClick={() => onSelectRoom(isSelected ? undefined : pod.roomId)}
              >
                <b>{label}</b>
                {m ? roomSession(m).status : <span>{tr('campus.meetingStart')}</span>}
                {m && <strong aria-label={tr('campus.participants') + ' · ' + number(m.participantIds.length)}>{number(m.participantIds.length)}</strong>}
              </button>
            )
          }

          const { entry, totalRobots, status, toneClass } = studios.get(pod.roomId)!

          return (
            <button
              key={pod.roomId}
              ref={bindPlate(pod.roomId)}
              type="button"
              className={`plate${isSelected ? ' active' : ''}${isHighlighted ? ' highlighted' : ''}`}
              data-kind="studio"
              data-away=""
              title={`${entry.name} · ${entry.title}`}
              aria-label={`${entry.name} · ${entry.title} · ${status} · ${number(totalRobots)} ${tr('campus.subagents')}`}
              onClick={() => onSelectRoom(isSelected ? undefined : pod.roomId)}
            >
              <i className={toneClass} />
              <b>{entry.name}</b>
              <span>{status}</span>
              {totalRobots > 0 && <strong>{number(totalRobots)} <BotMark /></strong>}
            </button>
          )
        })}
      </div>

      {!activeRoster.length && !selectedRoomId && (
        <button ref={bindPlate('__hire__')} type="button" className="first-hire" onClick={onOpenHire}>
          <IIParkIcon name="plus" /> {tr('campus.firstHire')}
        </button>
      )}

      <div ref={speechRef} className="walk-speech" role="status" hidden><b dir="auto" /><span dir="auto" /></div>
      {walkingBoss && walkContacts.map(member => (
        <button key={member.botId} className="walk-person" type="button" hidden
          ref={el => {
            if (el) walkNames.current.set(member.botId, el)
            else walkNames.current.delete(member.botId)
          }}
          aria-label={member.botId === SECRETARY_ID ? tr('app.callSecretary') : tr('campus.walk') + ' · ' + tr('campus.chatWith', { name: member.name })} onClick={() => approachEmployee(member.botId)}>
          <MessageCircle size={13} /> <span>{member.name}</span>
        </button>
      ))}
      {walkingBoss && <div className="walk-hint" role="status">
        <Footprints size={15} />
        {neighbor ? <button type="button" onClick={() => approachEmployee(neighbor.botId)}>
          <kbd>E</kbd> {tr('campus.chatWith', { name: neighbor.name })}
        </button> : tr('campus.move')}
        <kbd>Esc</kbd>{tr('campus.return')}
      </div>}
      <footer>
        {office && !selectedRoomId && !showInterview && !walkingBoss && !campus.editing && waitingCount > 0 &&
          <button type="button" className="reception-link" title={tr('app.office') + ' · ' + tr('campus.waiting')} onClick={() => onSelectRoom(office.roomId)}>
            <span className="reception-faces" aria-hidden>
              {visitors.slice(0, 3).map(({ botId }) =>
                <PixelAvatar key={botId} pixelOnly avatar={participants.get(botId)?.avatar} size={30} />)}
            </span>
            <span><b>{number(waitingCount)}</b> {tr('campus.waiting')}</span>
            <ChevronRight size={15} />
          </button>}
        <div className="campus-counts">
          <span><b>{number(activeRoster.length)}</b> {tr('campus.staff')}</span>
          <span><b>{number(snapshot?.tasks.reduce((sum, task) => sum + task.robotCount, 0) ?? 0)}</b> {tr('campus.subagents')}</span>
        </div>
        {showInterview && <div className="campus-interview">
          <div className="interview-portrait"><LinxiPortrait id="interview-portrait" avatar={snapshot?.secretary.avatar} mood="hire" ariaLabel={snapshot?.secretary.name} /></div>
          <div role="status">
            <b>{snapshot?.secretary.name ?? tr('app.secretary')} · {tr('campus.interview')}</b>
            <small>{interview?.recruitment?.stage === 'ready' ? tr('campus.finalizing') : interviewHint}</small>
          </div>
          <button type="button" className="small" onClick={onLeaveInterview}>{tr('campus.later')}</button>
        </div>}
        <nav id="pods" aria-label={tr('settings.navigation')} onClickCapture={showInterview ? onLeaveInterview : undefined}>
          <button
            type="button"
            data-guide="overview"
            aria-pressed={!selectedRoomId && !walkingBoss}
            title={shortcutTitle('overview', tr('app.overview'))}
            className={!selectedRoomId && !walkingBoss ? 'active' : ''}
            onClick={() => {
              setManualWalk(false)
              onSelectRoom(undefined)
              computeCameraTarget(undefined, false)
            }}
          >
            <MapIcon size={16} />{tr('campus.overview')}
          </button>
          {canWalk && <button
            type="button"
            data-guide="walk"
            title={walkingBoss ? tr('campus.return') : tr('campus.walk')}
            className={walkingBoss ? 'active' : ''}
            aria-pressed={walkingBoss}
            onClick={() => {
              if (!walkingBoss) {
                if (campus.program?.paused) return
                arrivals.current = null
                if (park.officeExit) walkTo(park.officeExit)
              }
              setManualWalk(!walkingBoss)
              canvasRef.current?.focus({ preventScroll: true })
            }}
          >
            <Footprints size={16} />{walkingBoss ? tr('campus.return') : tr('campus.walk')}
          </button>}

          {campus.buttons}
          {office && <button type="button" data-guide="office" aria-pressed={office.roomId === selectedRoomId}
            title={shortcutTitle('office', tr('app.office'))}
            className={office.roomId === selectedRoomId ? 'active' : ''} onClick={() => onSelectRoom(office.roomId)}>
            <Crown size={16} />{tr('campus.office')}{office.roomId !== selectedRoomId && waitingCount > 0 && <b id="queue" aria-label={`${number(waitingCount)} ${tr('campus.waiting')}`}>{number(waitingCount)}</b>}
          </button>}
          {office && office.roomId === selectedRoomId && (
            <button type="button" title={shortcutTitle('computer', tr('app.computer'))} onClick={() => onOpenBossComputer()}><Monitor size={16} />{tr('app.computer')}</button>
          )}
          <CampusDirectory ref={directory} rooms={rooms} studios={studios} selectedRoomId={selectedRoomId} onOpenChange={onDirectoryChange}
            onSelectRoom={onSelectRoom} onOpenChat={onOpenChat} onQuickHire={onQuickHire} />
        </nav>

        <div id="zoom">
          <button
            type="button"
            aria-label={tr('campus.zoomOut')}
            onClick={() => zoomBy(1 / 1.2)}
          >
            <Minus size={16} aria-hidden />
          </button>
          <button
            type="button"
            data-act="fit"
            aria-label={tr('app.overview')}
            onClick={() => {
              if (showInterview) onLeaveInterview?.()
              onSelectRoom(undefined)
              computeCameraTarget(undefined, false)
            }}
          >
            {(zoomText / 100).toLocaleString(intlLocale, { style: 'percent' })}
          </button>
          <button
            type="button"
            aria-label={tr('campus.zoomIn')}
            onClick={() => zoomBy(1.2)}
          >
            <IIParkIcon name="plus" />
          </button>
        </div>
      </footer>
    </section>
  )
}
