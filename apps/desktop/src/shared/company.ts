import { propRules, type EditionCommand, type EditionEvent, type EditionFields } from './edition-company.js'
export type * from './edition-company.js'
import type { AgentKind, LocalAttachment, LocalMessageBlock, PermissionMode, PlanStep, SessionUsage } from './types.js'
import type {
  DispatchMountSpec,
  EmployeeConfig,
  EmployeeState,
  EmployeeWorkItem,
  PromptSelection,
  ProjectMountAccess
} from './employees.js'

export type {
  DispatchMountSpec,
  ProjectMountAccess
}

export const COMPANY_SCHEMA = 1 as const
/** Maximum robots rendered simultaneously inside one studio; extras fold into +N. */
export const COMPANY_STUDIO_VISIBLE_ROBOTS = 6
export const SECRETARY_ID = 'secretary' as const
export const MAX_SECRETARY_THREADS = 20
export const MEETING_ROOM_ID = 'meeting-1'
export const MEETING_ROOM_SEATS = 6
export const MAX_MEETING_PEOPLE = 64
export const BOSS_ID = 'boss' as const

export const DEFAULT_SECRETARY_NAME = { zh: '林汐', en: 'Linxi' } as const
export const DEFAULT_SECRETARY_TITLE = { zh: '首席秘书', en: 'Chief Secretary' } as const
export const DEFAULT_BOSS_NAME = { zh: '我', en: 'Boss' } as const

// ─── Configuration & Model Selection ───────────────────────────────────────

export type BossStyle = 'lively' | 'mentor' | 'silent'

export interface CampusCity {
  name: string
  region: string
  latitude: number
  longitude: number
  timezone: string
}

/** Provider / model / effort / tier selection without execution permissionMode. */
export type AgentModelSelection = Pick<
  EmployeeConfig,
  'agentType' | 'modelId' | 'reasoningEffort' | 'serviceTier'
>

export type EmployeeDefaultsUpdate =
  | { model: AgentModelSelection | null }
  | {
      config: EmployeeConfig | null
      inheritedPermissionMode?: PermissionMode
      workerConfig: AgentModelSelection | null
      chatAutoArchiveDays?: number
    }

type CompanyConfigFields = EditionFields['CompanyConfig']
export interface CompanyConfig extends CompanyConfigFields {
  schemaVersion: typeof COMPANY_SCHEMA
  name: string
  bossStyle: BossStyle
  bossName: string
  bossAvatar?: AvatarSpec
  bossDeskProps?: DeskProp[]
  ui: EditionFields['UI'] & {
    mode: 'office' | 'ops'
    sidebarFolded: boolean
    teamFolded: boolean
    soundEnabled: boolean
    /** Only manually selected cities are saved. Null or absent follows this device. */
    city?: CampusCity | null
  }
  createdAt: string
}

// ─── Geometry-Agnostic Room Layout ─────────────────────────────────────────

export type RoomId = string
export type RoomKind = 'boss_office' | 'reception' | 'meeting_room' | 'pantry' | 'studio'
export type RoomStatus = 'active' | 'vacant' | 'reserved_p2'

export interface RoomSlot {
  lighting?: number
  curtains?: 'open' | 'closed'
  id: RoomId
  kind: RoomKind
  status: RoomStatus
  order: number
  botId?: string | null
  seats?: number
  name?: string
  /** Legacy exclusive binding, cleared when loading the room layout. */
  meetingId?: string | null
  createdAt: string
}

export interface CompanyLayout {
  schemaVersion: typeof COMPANY_SCHEMA
  rooms: RoomSlot[]
}

// ─── Paper-Doll Avatar & Desk Props Catalog ────────────────────────────────

type AvatarSpecFields = EditionFields['AvatarSpec']
export interface AvatarSpec extends AvatarSpecFields {
  /** A built-in form replaces the entire paper doll, including its motion. */
  form?: 'demonKing'
  v: 1
  skin: number
  hair: { style: HairStyle; color: PaletteKey }
  outfit: { style: OutfitStyle; color: PaletteKey }
  accessory: AccessoryId | null
  hat: HatId | null
}

export type PropSlot = 'desk_left' | 'desk_right' | 'monitor' | 'wall' | 'floor'

export interface DeskProp {
  kind: PropKind
  slot: PropSlot
  variant?: number
}

export const COMPANY_CATALOG = {
  skins: 4,
  hair: ['fringe', 'bun', 'bob', 'spiky', 'long', 'buzz'],
  outfit: ['tee', 'hoodie', 'shirt', 'overall'],
  accessory: ['glasses', 'phones', 'scarf', 'badge'],
  hat: ['cap', 'beanie', 'crown'],
  palette: ['teal', 'amber', 'rose', 'navy', 'moss', 'plum', 'rust', 'ink'],
  props: {
    plant:    { slots: ['desk_left', 'desk_right', 'floor'], variants: 3 },
    mug:      { slots: ['desk_left', 'desk_right'], variants: 4 },
    figurine: { slots: ['desk_left', 'desk_right', 'monitor'], variants: 3 },
    poster:   { slots: ['wall'], variants: 4 },
    lamp:     { slots: ['desk_left', 'desk_right'], variants: 2 },
    trophy:   { ...propRules.trophy, slots: ['desk_left', 'desk_right'], variants: 1 },
    catbed:   { ...propRules.catbed, slots: ['floor'], variants: 1 }
  }
} as const satisfies {
  skins: number
  hair: readonly string[]
  outfit: readonly string[]
  accessory: readonly string[]
  hat: readonly string[]
  palette: readonly string[]
  props: Record<string, { slots: readonly PropSlot[]; variants: number; unlock?: { praised: number } }>
}

export type HairStyle = (typeof COMPANY_CATALOG.hair)[number]
export type OutfitStyle = (typeof COMPANY_CATALOG.outfit)[number]
export type AccessoryId = (typeof COMPANY_CATALOG.accessory)[number]
export type HatId = (typeof COMPANY_CATALOG.hat)[number]
export type PaletteKey = (typeof COMPANY_CATALOG.palette)[number]
export type PropKind = keyof typeof COMPANY_CATALOG.props

export const LEGACY_BOSS_AVATAR: AvatarSpec = {
  v: 1,
  skin: 0,
  hair: { style: 'fringe', color: 'ink' },
  outfit: { style: 'shirt', color: 'navy' },
  accessory: 'glasses',
  hat: null
}

export const DEFAULT_BOSS_AVATAR: AvatarSpec = { ...LEGACY_BOSS_AVATAR, form: 'demonKing' }

export const DEFAULT_EMPLOYEE_AVATAR: AvatarSpec = {
  v: 1,
  skin: 1,
  hair: { style: 'bob', color: 'rust' },
  outfit: { style: 'hoodie', color: 'teal' },
  accessory: 'phones',
  hat: null
}

export const DEFAULT_SECRETARY_AVATAR: AvatarSpec = {
  v: 1,
  skin: 0,
  hair: { style: 'bun', color: 'ink' },
  outfit: { style: 'shirt', color: 'teal' },
  accessory: 'badge',
  hat: null
}

// ─── Company Project Library ───────────────────────────────────────────────

export interface CompanyProjectEntry {
  id: string
  name: string
  description?: string
  folderPath: string | null
  color: string
  icon: string
}

// ─── Dual-Layer Employee Notebook (soul.md + memory.md) ────────────────────

export type NoteTarget = 'soul' | 'memory'
export type SoulSection = 'style' | 'quality' | 'communication' | 'avoid'
export type MemorySection = 'project' | 'pitfall' | 'convention'

export const SOUL_SECTIONS: readonly SoulSection[] = ['style', 'quality', 'communication', 'avoid'] as const
export const MEMORY_SECTIONS: readonly MemorySection[] = ['project', 'pitfall', 'convention'] as const

/** Internal targets for automatic feedback edits, never required in Markdown. */
export interface SoulLine {
  key: string
  text: string
}

export interface SoulEntry extends SoulLine {
  section: SoulSection
}

export interface MemoryEntry extends SoulLine {
  projectId?: string
}

export interface NotebookHistoryEntry {
  file: string
  at: string
  patchId: string
  source: 'manual' | 'learner'
  beforeSha: string
  afterSha: string
  undonePatchId?: string
}

export interface NotebookDocument {
  markdown: string
  sha: string
  bytes: number
  history: NotebookHistoryEntry[]
}

export interface TopicMemoryDoc {
  slug: string
  title: string
  content: string
  sha: string
  lineCount: number
  updatedAt?: string
}

export type SoulSkipReason = 'one_off' | 'low_confidence' | 'unsafe' | 'full' | 'unchanged' | 'error'

interface SoulPatchEventBase {
  id: string
  botId: string
  taskId: string
  feedbackId: string
  at: string
  scope: 'employee'
  status: 'applied' | 'undone' | 'skipped'
  skipReason?: SoulSkipReason
  op?: 'upsert' | 'remove'
  topic?: string
  beforeSha?: string
  afterSha?: string
  snapshot?: string
}

export type SoulPatchEvent =
  | (SoulPatchEventBase & {
      target: 'soul'
      entry?: SoulLine
      replaced?: SoulLine
    })
  | (SoulPatchEventBase & {
      target: 'memory'
      entry?: MemoryEntry
      replaced?: MemoryEntry
    })
  | (SoulPatchEventBase & {
      target?: undefined
      status: 'skipped'
      entry?: undefined
      replaced?: undefined
    })

// ─── People Registry (Single Source of Truth) & Presets ────────────────────

export type PresetId = 'lead' | 'frontend' | 'backend' | 'qa' | 'writer' | 'researcher'
export const PRESET_IDS: readonly PresetId[] = ['lead', 'frontend', 'backend', 'qa', 'writer', 'researcher'] as const

export interface EmployeePersona {
  age: number
  gender: 'male' | 'female' | 'nonbinary'
  personality: string
}

export function employeePersonaLabel(persona: EmployeePersona): string {
  const gender = { male: '男', female: '女', nonbinary: '非二元' }[persona.gender]
  return `${gender} · ${persona.age} 岁`
}

/** Single authoritative employee record owned by PeopleRegistry (no split with tasks store). */
export interface EmployeeWorkPatch {
  name?: string
  title?: string
  purpose?: string
  config?: EmployeeConfig | null
}

export interface EmployeeFeedback {
  type: 'praise' | 'revise'
  undone?: boolean
  sessionId: string
  sourceId: string
  /** Original owner message ID that triggered this feedback, used for reflection deduplication. */
  ownerMessageId?: string
  /** Work item and delivery number, or the original reply for ordinary chat. */
  targetId: string
  delivery?: number
  reason: string
  at: string
}

export const LOOK_AROUND_INTERVALS = ['every-2h', 'every-4h', 'twice-daily', 'mornings'] as const
export type LookAroundInterval = (typeof LOOK_AROUND_INTERVALS)[number]

export interface LookAroundConfig {
  enabled: boolean
  interval: LookAroundInterval
  weekdaysOnly?: boolean
  focus?: string
  lastRunAt?: string
  consecutiveFailures?: number
  turnedOffReason?: string
}

export const DEFAULT_LOOK_AROUND_CONFIG: LookAroundConfig = {
  enabled: false,
  interval: 'twice-daily',
  weekdaysOnly: true
}

export interface EmployeeFeedbackPatchRef {
  target: NoteTarget
  topic?: string
  patchId: string
}

export interface EmployeeSuggestion {
  id: string
  botId: string
  title: string
  why: string
  ask: string
  link?: string
  itemId?: string
  status: 'open' | 'started' | 'dismissed'
  createdAt: string
  updatedAt: string
}

export interface PrWatchSummary {
  id: string
  botId: string
  chatId: string
  itemId: string
  workerId?: string
  prUrl: string
  ownerRepo: string
  prNumber: number
  attempt: number
  maxAttempts: number
  state: 'active' | 'paused' | 'completed' | 'expired' | 'cancelled'
  expiresAt: string
  lastCheckedAt?: string
  createdAt: string
  updatedAt: string
}

type EmployeeProfileFields = EditionFields['EmployeeProfile']
export interface EmployeeProfile extends EmployeeProfileFields {
  schemaVersion: typeof COMPANY_SCHEMA
  botId: string
  name: string
  title: string
  purpose?: string
  persona?: EmployeePersona
  /** A quick hire has not received a first assignment yet. */
  awaitingProfile?: 'full' | 'persona'
  preset?: PresetId
  avatar: AvatarSpec
  deskProps: DeskProp[]
  config?: EmployeeConfig
  inheritedPermissionMode?: PermissionMode
  workerConfig?: AgentModelSelection
  /** Projects explicitly linked for skills only. Does not mount their workspaces. */
  skillProjects?: string[]
  chatAutoArchiveDays?: number
  lookAround?: LookAroundConfig
  retired?: string
  lastStudioId?: RoomId
  hiredAt: string
  /** A secretary proposal or quick candidate can be hired only once. */
  hiredByCardId?: string
  feedback?: EmployeeFeedback[]
  feedbackPatches?: Record<string, EmployeeFeedbackPatchRef[]>
  stats: { praised: number; revised: number; delivered: number }
}

export interface CompanyPreset {
  id: PresetId
  name: { zh: string; en: string }
  title: { zh: string; en: string }
  purpose: { zh: string; en: string }
  soulSeed: SoulEntry[]
  avatar: AvatarSpec
  deskProps: DeskProp[]
}

export const COMPANY_PRESETS: readonly CompanyPreset[] = [
  {
    id: 'lead',
    name: { zh: '阿舟', en: 'Kai' },
    title: { zh: '全栈组长', en: 'Full-Stack Lead' },
    purpose: {
      zh: '拆解跨模块需求、把关架构与接口一致性，确保端到端交付可验证。',
      en: 'Break down cross-module work, guard architecture and contract consistency, and deliver verified end-to-end results.'
    },
    soulSeed: [
      { key: 'plan-first', section: 'quality', text: '动手前先列验收标准和边界' }
    ],
    avatar: {
      v: 1,
      skin: 0,
      hair: { style: 'spiky', color: 'navy' },
      outfit: { style: 'shirt', color: 'teal' },
      accessory: 'glasses',
      hat: null
    },
    deskProps: [
      { kind: 'lamp', slot: 'desk_left', variant: 0 },
      { kind: 'mug', slot: 'desk_right', variant: 1 },
      { kind: 'poster', slot: 'wall', variant: 2 }
    ]
  },
  {
    id: 'frontend',
    name: { zh: '小满', en: 'Mina' },
    title: { zh: '前端工匠', en: 'Frontend Engineer' },
    purpose: {
      zh: '负责界面交互、样式与可用性实现，兼顾深浅色主题、键盘导航和窄窗适配。',
      en: 'Build polished UI interactions and layouts with dark/light themes, keyboard accessibility, and responsive sizing.'
    },
    soulSeed: [
      { key: 'pixel-perfect', section: 'quality', text: '交付前对照设计检查间距、对齐和深浅色表现' }
    ],
    avatar: {
      v: 1,
      skin: 0,
      hair: { style: 'bob', color: 'rust' },
      outfit: { style: 'hoodie', color: 'teal' },
      accessory: 'phones',
      hat: null
    },
    deskProps: [
      { kind: 'plant', slot: 'desk_left', variant: 0 },
      { kind: 'figurine', slot: 'monitor', variant: 2 },
      { kind: 'poster', slot: 'wall', variant: 0 }
    ]
  },
  {
    id: 'backend',
    name: { zh: '栗子', en: 'Hazel' },
    title: { zh: '后端守门人', en: 'Backend Engineer' },
    purpose: {
      zh: '负责接口契约、数据持久化、并发安全与核心业务逻辑，坚持最小改动原则。',
      en: 'Own contracts, persistence, concurrency safety, and core server logic with minimal, well-tested changes.'
    },
    soulSeed: [
      { key: 'min-change', section: 'style', text: '优先最小改动，不顺手重构无关代码' }
    ],
    avatar: {
      v: 1,
      skin: 1,
      hair: { style: 'bun', color: 'ink' },
      outfit: { style: 'hoodie', color: 'navy' },
      accessory: 'glasses',
      hat: null
    },
    deskProps: [
      { kind: 'mug', slot: 'desk_right', variant: 0 },
      { kind: 'lamp', slot: 'desk_left', variant: 1 },
      { kind: 'plant', slot: 'floor', variant: 1 }
    ]
  },
  {
    id: 'qa',
    name: { zh: '阿澈', en: 'Finn' },
    title: { zh: '测试猎手', en: 'QA Engineer' },
    purpose: {
      zh: '负责缺陷复现、边界测试与回归验证，所有结论必须附直接实测证据。',
      en: 'Reproduce defects, cover edge cases, and validate regressions with direct runtime evidence.'
    },
    soulSeed: [
      { key: 'repro-first', section: 'quality', text: '先写稳定复现步骤再定位和验证修复' }
    ],
    avatar: {
      v: 1,
      skin: 0,
      hair: { style: 'buzz', color: 'ink' },
      outfit: { style: 'overall', color: 'moss' },
      accessory: 'badge',
      hat: 'cap'
    },
    deskProps: [
      { kind: 'figurine', slot: 'desk_left', variant: 1 },
      { kind: 'mug', slot: 'desk_right', variant: 2 }
    ]
  },
  {
    id: 'writer',
    name: { zh: '小禾', en: 'Reed' },
    title: { zh: '文档写手', en: 'Technical Writer' },
    purpose: {
      zh: '整理技术方案、变更说明、使用手册与中英文产品文案，力求准确克制。',
      en: 'Write technical specs, release notes, guides, and crisp product copy.'
    },
    soulSeed: [
      { key: 'plain-words', section: 'communication', text: '用短句和朴素准确的用词，先给结论' }
    ],
    avatar: {
      v: 1,
      skin: 0,
      hair: { style: 'long', color: 'amber' },
      outfit: { style: 'shirt', color: 'rose' },
      accessory: 'scarf',
      hat: null
    },
    deskProps: [
      { kind: 'lamp', slot: 'desk_left', variant: 0 },
      { kind: 'plant', slot: 'desk_right', variant: 0 },
      { kind: 'poster', slot: 'wall', variant: 1 }
    ]
  },
  {
    id: 'researcher',
    name: { zh: '南星', en: 'Nova' },
    title: { zh: '调研员', en: 'Research Analyst' },
    purpose: {
      zh: '负责竞品分析、源码调研与技术选型对比，清晰区分事实、推断与取舍。',
      en: 'Conduct codebase, architecture, and technical comparisons with cited sources and explicit tradeoffs.'
    },
    soulSeed: [
      { key: 'cite-source', section: 'communication', text: '关键结论附上来源、文件路径或核实日期' }
    ],
    avatar: {
      v: 1,
      skin: 2,
      hair: { style: 'fringe', color: 'plum' },
      outfit: { style: 'tee', color: 'amber' },
      accessory: 'glasses',
      hat: 'beanie'
    },
    deskProps: [
      { kind: 'figurine', slot: 'desk_left', variant: 0 },
      { kind: 'mug', slot: 'desk_right', variant: 3 },
      { kind: 'poster', slot: 'wall', variant: 3 }
    ]
  }
] as const

// ─── Escalation Queue ──────────────────────────────────────────────────────

export type EscalationKind = 'approval' | 'delivered'
export type EscalationTone = 'red' | 'gold' | 'green'

export interface EscalationItem {
  id: string
  /** The prompt belongs to sessionId. Its owning bot chat receives the reply. */
  chatSessionId?: string
  messageId?: string
  source?: 'chat'
  workItemId?: string
  /** Only formal deliveries can be accepted. */
  deliveryItemVersion?: number
  doneMeans?: string
  anchorMessageId?: string
  sessionId?: string
  sessionTitle?: string
  promptId?: string
  prompt?: Extract<LocalMessageBlock, { type: 'approval' | 'ask_question' }>
  kind: EscalationKind
  tone: EscalationTone
  botIds: string[]
  count: number
  blockKey?: string
  title: string
  titleNotice?: string
  summary: string
  summaryNotice?: string
  since: string
  updatedAt: string
}

export interface TurnSource {
  sessionId: string
  messageIds: string[]
  workDir?: string
  projectId?: string
}

// ─── Runtime Projection ────────────────────────────────────────────────────

export type ToolClass = 'edit' | 'read' | 'shell' | 'browse' | 'other'

export type ActorActivity =
  | 'idle'
  | 'queued'
  | 'planning'
  | 'reviewing'
  | 'thinking'
  | 'typing'
  | 'reading'
  | 'terminal'
  | 'browsing'
  | 'talking'
  | 'waiting_reply'
  | 'knocking'
  | 'blocked'
  | 'rate_limited'
  | 'paused'
  | 'reflecting'

export interface ActorState {
  botId: string
  activity: ActorActivity
  /** Current public reasoning summary or progress narration, never raw reasoning. */
  thought?: string
  taskId?: string
  taskCount: number
  label: string
  tone?: EscalationTone
  since: number
  retryAt?: number
  robotCount: number
}

export interface RobotState {
  id: string
  botId: string
  taskId: string
  source: 'subagent' | 'native'
  agentType?: AgentKind
  title: string
  state: 'queued' | 'running' | 'asking' | 'done' | 'failed'
  tool?: ToolClass
  readOnly?: boolean
  branch?: string | null
  workspaceMode?: 'shared' | 'isolated'
  since: number
}

export interface Pulse {
  botId: string
  robotId?: string
  kind: 'file' | 'tool_ok' | 'tool_fail' | 'secretary_dispatch'
  n: number
}

type RosterEntryFields = EditionFields['RosterEntry']
export interface RosterEntry extends RosterEntryFields {
  botId: string
  name: string
  title: string
  purpose?: string
  persona?: EmployeePersona
  avatar: AvatarSpec
  deskProps: DeskProp[]
  studioId: RoomId | null
  preset?: PresetId
  retired: boolean
  config?: EmployeeConfig
  inheritedPermissionMode?: PermissionMode
  workerConfig?: AgentModelSelection
  chatAutoArchiveDays?: number
  lookAround?: LookAroundConfig
  agentType?: AgentKind
  modelId?: string | null
  stats: EmployeeProfile['stats']
  soulBytes: number
  memoryBytes: number
  soulSha?: string
  memorySha?: string
}

export interface CompanyCapacity {
  /** A null maximum means the scheduler imposes no fixed limit. */
  jobs: { used: number; max: number | null }
  workers: { used: number; max: number | null }
}

// ─── Multi-Task Summary, In-Progress Detail & Unified Read-Only Robot Trace ─

/** Read-only campus view. taskId identifies the actual bot chat session. */
export interface TaskSummary {
  chatSessionId?: string
  taskId: string
  botId: string
  sessionId: string
  mounts: DispatchMountSpec[]
  title: string
  state: EmployeeState
  activity: ActorActivity
  label: string
  labelNotice?: import('./main-display.js').ToolTitleNotice
  tone?: EscalationTone
  progress?: { met: number; total: number }
  robotCount: number
  since: number
  updatedAt: string
  closedAt?: string
}

/** Read-only trace of an actual child session or provider subagent. */
export interface RobotTraceEntry {
  sessionTitle?: string
  robotId: string
  workerRobotId?: string
  source: 'subagent' | 'native'
  title: string
  state: RobotState['state']
  status?: string
  readOnly?: boolean
  agentType?: AgentKind
  modelId?: string | null
  branch?: string | null
  sessionId?: string
  report?: string
  latestProgress?: string
}

/** Unified read-only trace response returned by company.robotTrace(spaceKey, taskId, robotId). */
export interface RobotTraceResult {
  robotId: string
  /** Origin of the selected mirror. A worker in handover may have no associated turn yet. */
  parentSessionId?: string
  parentMessageId?: string
  source: 'subagent' | 'native'
  title: string
  status?: string
  agentType?: AgentKind
  modelId?: string | null
  branch?: string | null
  sessionId?: string
  blocks: LocalMessageBlock[]
  turnDiff?: string
  instruction?: string
  planSteps?: PlanStep[]
  planExplanation?: string
  report?: string
  error?: string
  /** Only a live application error. Native provider diagnostics are opaque. */
  errorNotice?: string
}

export interface TaskDetail {
  sessionTitle?: string
  workItems?: EmployeeWorkItem[]
  feedback?: EmployeeFeedback[]
  summary: TaskSummary
  attachments?: LocalAttachment[]
  statusText: string
  /** Present only when statusText is the complete, unmodified application error. */
  statusNotice?: string
  goal: string
  workDir?: string
  mounts: DispatchMountSpec[]
  timeline: { at: string; text: string; state?: EmployeeState }[]
  live: {
    at: number
    kind: ToolClass | 'thinking' | 'talking' | 'error'
    title: string
    titleNotice?: import('./main-display.js').ToolTitleNotice
    status?: 'running' | 'completed' | 'failed'
    robotId?: string
  }[]
  robots: RobotTraceEntry[]
}

// ─── Chief Secretary ──────────────────────────────────────────────────────

export const SECRETARY_PRESETS = [
  {
    id: 'linxi', name: DEFAULT_SECRETARY_NAME, style: '细致周全',
    persona: { age: 27, gender: 'female', personality: '细致、有条理。先给建议，再把分工和时间排清楚，最后提醒我容易漏掉的细节。' },
    avatar: DEFAULT_SECRETARY_AVATAR
  },
  {
    id: 'shenyu', name: { zh: '沈屿', en: 'Shen Yu' }, style: '冷静果断',
    persona: { age: 31, gender: 'male', personality: '冷静直接，惜字如金。方案有分歧时，先告诉我你选哪个，再讲最重要的取舍。' },
    avatar: { v: 1, skin: 1, hair: { style: 'fringe', color: 'navy' }, outfit: { style: 'shirt', color: 'navy' }, accessory: 'glasses', hat: null }
  },
  {
    id: 'tangli', name: { zh: '唐梨', en: 'Tang Li' }, style: '开朗灵动',
    persona: { age: 24, gender: 'female', personality: '热情好奇，喜欢打个生动的比方。遇到没头绪的事，先抛出两个不同的点子，陪我一起挑。' },
    avatar: { v: 1, skin: 0, hair: { style: 'bob', color: 'rust' }, outfit: { style: 'shirt', color: 'rose' }, accessory: 'phones', hat: null }
  },
  {
    id: 'guyan', name: { zh: '顾言', en: 'Gu Yan' }, style: '温和耐心',
    persona: { age: 32, gender: 'male', personality: '温和耐心，善于倾听。我说得乱时，先用一句话理清我最在意的事，再陪我把难题拆成小步。' },
    avatar: { v: 1, skin: 2, hair: { style: 'buzz', color: 'amber' }, outfit: { style: 'shirt', color: 'moss' }, accessory: 'scarf', hat: null }
  },
  {
    id: 'chengyao', name: { zh: '程遥', en: 'Cheng Yao' }, style: '严谨敏锐',
    persona: { age: 29, gender: 'female', personality: '严谨，敢说不同意见。把事实和推测分开，发现计划有漏洞时，直说风险并给出补救办法。' },
    avatar: { v: 1, skin: 1, hair: { style: 'long', color: 'plum' }, outfit: { style: 'shirt', color: 'plum' }, accessory: 'scarf', hat: null }
  },
  {
    id: 'jiangye', name: { zh: '江野', en: 'Jiang Ye' }, style: '爽快幽默',
    persona: { age: 26, gender: 'male', personality: '爽快有干劲，偶尔开个小玩笑。事情堆在一起时，先找出最能推动进度的一步，说清楚谁来做。' },
    avatar: { v: 1, skin: 1, hair: { style: 'spiky', color: 'moss' }, outfit: { style: 'shirt', color: 'amber' }, accessory: 'phones', hat: null }
  }
] as const satisfies readonly {
  id: string
  name: { zh: string; en: string }
  style: string
  persona: EmployeePersona
  avatar: AvatarSpec
}[]

export type SecretaryPresetId = typeof SECRETARY_PRESETS[number]['id']

export interface SecretaryProfile {
  schemaVersion: typeof COMPANY_SCHEMA
  id: typeof SECRETARY_ID
  role: 'secretary'
  builtIn: true
  /** Only a newly created, unconfirmed profile has null. Existing campuses omit this field. */
  presetId?: SecretaryPresetId | null
  persona?: EmployeePersona
  name: string
  title: string
  avatar: AvatarSpec
  config?: AgentModelSelection | null
  createdAt: string
}

export interface SecretaryEntry extends Pick<SecretaryProfile, 'presetId' | 'persona'> {
  id: typeof SECRETARY_ID
  name: string
  title: string
  avatar: AvatarSpec
  config?: AgentModelSelection | null
  soulBytes: number
  memoryBytes: number
  soulSha?: string
  memorySha?: string
  busyThreads: number
}

export type SecretaryAction =
  | { kind: 'clarify'; questions: string[] }
  | {
      kind: 'dispatch_plan'
      items: {
        botId: string
        goal: string
        mounts: DispatchMountSpec[]
        reason: string
      }[]
    }
  | {
      kind: 'hire_proposal'
      candidate?: { persona: EmployeePersona; introduction: string }
      preset?: PresetId
      name: string
      title: string
      purpose: string
      soulSeed: { text: string }[]
      avatar: AvatarSpec
      config: EmployeeConfig | null
      inheritedPermissionMode?: PermissionMode
      reason: string
      then?: { goal: string; mounts: DispatchMountSpec[] }
    }
  | (EditionFields['Proposal'] & {
      kind: 'meeting_proposal'
      topic: string
      agenda?: string
      participantIds: string[]
      projectIds: string[]
      openingPrompt?: string
      reason: string
    })

export type SecretaryCardAction =
  | Exclude<SecretaryAction, { kind: 'clarify' }>
  | { kind: 'direct'; botId: string; goal: string; mounts: DispatchMountSpec[] }

export interface SecretaryCardItemReceipt {
  itemKey: string
  taskId?: string
  status: 'pending' | 'dispatched' | 'failed'
  error?: string
  mainNotice?: string
}

export interface SecretaryDispatchErrors {
  errors?: string[]
  /** Same positions as errors, not item indexes. Omitted when no error has a display marker. */
  errorNotices?: (string | null)[]
}

export interface SecretaryCard {
  id: string
  action: SecretaryCardAction
  /** Only the owner messages that generated this proposal. Retained across edits and retries. */
  materials?: PromptSelection & { attachments?: LocalAttachment[] }
  status: 'pending' | 'confirmed' | 'dismissed' | 'invalid'
  result?: SecretaryDispatchErrors & {
    taskIds: string[]
    botId?: string
    failedIndexes?: number[]
    items?: SecretaryCardItemReceipt[]
    requestMessageId?: string
    meetingId?: string
    roomId?: RoomId
  }
  createdAt: string
  settledAt?: string
}

/** Display-only parts of an office reply. Kept separate from prompt attachments and proposals. */
export interface OfficeResponse {
  id: string
  /** References already shown by image blocks below the speaker's Markdown. */
  imagePaths?: string[]
  blocks: Extract<LocalMessageBlock, { type: 'text' | 'generated_image' | 'media' }>[]
}

export type SecretaryBlock = Extract<LocalMessageBlock, { type: 'thinking' | 'text' | 'tool_call' }>

export interface SecretaryMessage extends PromptSelection {
  /** Display only. Never included in the office prompt or the final response text. */
  activity?: SecretaryBlock[]
  /** Display metadata for an app-generated interview or secretary turn failure. */
  reasonNotice?: string
  response?: OfficeResponse
  attachments?: LocalAttachment[]
  id: string
  role: 'boss' | 'secretary' | 'system'
  text: string
  at: string
  cardId?: string
  /** Snapshot for a built-in direct-dispatch receipt. The card can change on retry. */
  dispatchFailure?: { targetName: string; error?: string; mainNotice?: string }
  questions?: string[]
}

/** Native provider state owned by a private conversation or one participant in one meeting. */
export interface OfficeConversation {
  /** Native Codex tool definitions are fixed at thread/start. */
  toolSignature?: string
  threadAccountId?: string | null
  agentType: AgentKind
  modelId: string | null
  externalThreadId: string
  usage: SessionUsage | null
  lastMessageId?: string
}

export type Recruitment = EditionFields['Recruitment'] & {
  request: string
  stage: 'interviewing' | 'ready' | 'failed'
  cardId?: string
}

export interface SecretaryThread {
  /** Last explicit pick in this thread. Reusing a blank may change config without changing this choice. */
  modelChoice?: { order: number; config: AgentModelSelection | null }
  /** Only an explicitly generated placeholder, independent of first-reply scheduling. */
  titleKind?: 'new' | 'interview'
  awaitingFirstReply?: boolean
  recruitment?: Recruitment
  context?: OfficeConversation
  schemaVersion: typeof COMPANY_SCHEMA
  id: string
  title: string
  config?: AgentModelSelection | null
  createdAt: string
  updatedAt: string
  archived?: boolean
  messages: SecretaryMessage[]
  cards: SecretaryCard[]
  linkedTaskIds: string[]
}

export interface SecretaryThreadSummary {
  /** Snapshot of an in-flight reply, absent from durable thread history. */
  progress?: SecretaryMessage
  titleKind?: SecretaryThread['titleKind']
  recruitment?: Pick<Recruitment, 'stage' | 'cardId'> & { name?: string; avatar?: AvatarSpec }
  id: string
  title: string
  isEmpty: boolean
  config?: AgentModelSelection | null
  updatedAt: string
  lastText: string
  pending: boolean
  openCards: number
  archived?: boolean
}

// ─── Meeting Room & Multi-AI Group Chat ───────────────────────────

export type MeetingStatus = 'active' | 'paused' | 'concluded'

export interface MeetingActionItem {
  id: string
  botId: string
  goal: string
  mounts: DispatchMountSpec[]
  reason: string
  dispatchedTaskId?: string
  dispatchError?: string
  /** Display handle for an application error. Older and external errors have only dispatchError. */
  dispatchErrorNotice?: string
}

export type PersonActivity = 'thinking' | 'request' | 'speaking' | 'listening' | 'whisper' | 'writing' | 'submitted' | 'waiting'

type MeetingBodyFields = EditionFields['MeetingBody']
export interface MeetingBody extends MeetingBodyFields {
  eyes?: 'open' | 'closed'
  pose?: 'sit' | 'stand' | 'lean' | 'rest' | 'raise' | 'clap' | 'wave' | 'point' | 'nod' | 'shake' | 'cover' | 'write'
  lookAt?: string
  expression?: 'neutral' | 'happy' | 'surprised' | 'confused' | 'nervous' | 'angry' | 'proud' | 'shy'
}

type MeetingSceneFields = EditionFields['MeetingScene']
export interface MeetingScene extends MeetingSceneFields {
  lighting?: number
  curtains?: 'open' | 'closed'
  projection?: string
  whiteboard?: string
  focusId?: string
  people?: Record<string, MeetingBody>
}

type MeetingMessageFields = EditionFields['MeetingMessage']
export interface MeetingMessage extends MeetingMessageFields {
  /** Display metadata for an app-generated pause reason only. */
  reasonNotice?: string
  /** System entry preserving a concluded round when the meeting reopens. */
  previousConclusion?: true
  body?: MeetingBody
  scene?: MeetingScene
  response?: OfficeResponse
  /** Agent references are distinct from participant IDs in mentions. */
  agentPrompt?: PromptSelection & { speakerId: string }
  attachments?: LocalAttachment[]
  id: string
  senderId: string
  senderRole: 'boss' | 'secretary' | 'employee' | 'system'
  senderName: string
  text: string
  mentions: string[]
  replyToId?: string
  at: string
}

export interface MeetingConclusion {
  response?: OfficeResponse
  summary: string
  decisions: string[]
  actionItems: MeetingActionItem[]
  generatedAt: string
  generatedBy: string
}

type MeetingFields = EditionFields['Meeting']
export interface Meeting extends MeetingFields {
  /** Display title only. The original topic remains the discussion brief. */
  title?: string
  awaitingFirstReply?: true
  scene?: MeetingScene
  speakerContexts?: Record<string, OfficeConversation>
  schemaVersion: typeof COMPANY_SCHEMA
  id: string
  roomId: RoomId | null
  topic: string
  agenda?: string
  status: MeetingStatus
  archived?: boolean
  participantIds: string[]
  projectIds: string[]
  hostId?: string
  activeSpeakerIds: string[]
  queuedSpeakerIds: string[]
  hopCount: number
  maxAutoHops: number
  autoPausedReason?: 'max_hops' | 'all_quiet' | 'error' | null
  messages: MeetingMessage[]
  conclusion?: MeetingConclusion
  linkedTaskIds: string[]
  /** Optional secretary meeting_proposal cardId for crash/restart-safe create idempotency. */
  createdByCardId?: string
  createdAt: string
  updatedAt: string
}

export function defaultMeetingSpeaker(meeting: Meeting): string | undefined {
  const { participantIds, hostId } = meeting
  const last = [...meeting.messages].reverse().find(m =>
    (m.senderRole === 'employee' || m.senderRole === 'secretary') && participantIds.includes(m.senderId))
  if (!last) return hostId && participantIds.includes(hostId) ? hostId : participantIds[0]
  return participantIds[(participantIds.indexOf(last.senderId) + 1) % participantIds.length]
}

type MeetingSummaryFields = EditionFields['MeetingSummary']
export interface MeetingSummary extends MeetingSummaryFields {
  title?: string
  speech?: { at: string; ids: string[]; length: number }
  hostId?: string
  scene?: MeetingScene
  id: string
  roomId: RoomId | null
  topic: string
  status: MeetingStatus
  archived?: boolean
  participantIds: string[]
  projectIds: string[]
  activeSpeakerIds: string[]
  queuedSpeakerIds: string[]
  hopCount: number
  maxAutoHops: number
  autoPausedReason?: Meeting['autoPausedReason']
  messageCount: number
  lastSpeakerId?: string
  lastMentions?: string[]
  lastText: string
  lastNotice?: import('./main-display.js').MeetingNoticePart[]
  hasConclusion: boolean
  undispatchedActionCount: number
  updatedAt: string
}

// ─── Snapshot & Stream Events (Business Stream Decoupled from Canvas Frame) ─

type CompanyRuntimeSnapshotFields = EditionFields['CompanyRuntimeSnapshot']
export interface CompanyRuntimeSnapshot extends CompanyRuntimeSnapshotFields {
  spaceKey: string
  seq: number
  at: number
  config: CompanyConfig
  layout: CompanyLayout
  projects: CompanyProjectEntry[]
  roster: RosterEntry[]
  actors: ActorState[]
  robots: RobotState[]
  tasks: TaskSummary[]
  /** Recent completed/stopped tasks per employee so Studio & Ops share CompanyStore without dual snapshots. */
  recentCompleted: TaskSummary[]
  queue: EscalationItem[]
  capacity: CompanyCapacity
  secretary: SecretaryEntry
  threads: SecretaryThreadSummary[]
  meetings: MeetingSummary[]
  recentSoul: SoulPatchEvent[]
  suggestions?: EmployeeSuggestion[]
  prWatches?: PrWatchSummary[]
}

export type CompanyStreamEvent =
  | EditionEvent
  | {
      /** Pure canvas animation frame; suspended while office canvas is not visible. */
      type: 'frame'
      spaceKey: string
      seq: number
      at: number
      actors?: ActorState[]
      robots?: RobotState[]
      gone?: string[]
      pulses?: Pulse[]
    }
  | {
      /** Live bot conversation changes, including when the campus canvas is hidden. */
      type: 'tasks'
      spaceKey: string
      seq: number
      tasks: TaskSummary[]
      goneTasks?: string[]
      recentCompleted?: TaskSummary[]
    }
  | {
      type: 'queue'
      spaceKey: string
      seq: number
      queue: EscalationItem[]
      capacity: CompanyCapacity
    }
  | {
      type: 'roster'
      spaceKey: string
      seq: number
      roster: RosterEntry[]
      layout: CompanyLayout
      config?: CompanyConfig
      /** When true, merge `config` onto the existing config instead of replacing omitted heavy fields. */
      configPartial?: boolean
      projects?: CompanyProjectEntry[]
      secretary?: SecretaryEntry
    }
  | {
      type: 'soul'
      spaceKey: string
      seq: number
      event: SoulPatchEvent
    }
  | {
      type: 'secretary'
      spaceKey: string
      seq: number
      thread: SecretaryThreadSummary
      /** Progress alone does not change history, unread receipts or tab order. */
      progress?: SecretaryMessage
      message?: SecretaryMessage
      card?: SecretaryCard
    }
  | {
      type: 'meeting'
      spaceKey: string
      seq: number
      meeting: MeetingSummary
      message?: MeetingMessage
    }
  | {
      type: 'suggestions'
      spaceKey: string
      seq: number
      suggestions: EmployeeSuggestion[]
    }
  | {
      type: 'pr_watches'
      spaceKey: string
      seq: number
      prWatches: PrWatchSummary[]
    }

// ─── Commands & Desktop API ────────────────────────────────────────────────

export interface QuickCandidate {
  id: string
  name: string
  avatar: AvatarSpec
}

export type CompanyCommand =
  | EditionCommand
  | { action: 'confirm_quick_hire'; candidate: QuickCandidate }
  | { action: 'recruit'; request: string }
  | (EditionFields['Recruitment'] & { action: 'recruit_next'; threadId: string; cardId?: string })
  | { action: 'recruit_stop'; threadId: string }
  | (EditionFields['Hire'] & {
      action: 'hire'
      preset?: PresetId
      name?: string
      title?: string
      purpose?: string
      avatar?: AvatarSpec
      config?: EmployeeConfig | null
      inheritedPermissionMode?: PermissionMode
      soulMarkdown?: string
    })
  | (EmployeeDefaultsUpdate & { action: 'set_employee_defaults'; botId: string })
  | { action: 'retire'; botId: string }
  | { action: 'rehire'; botId: string }
  | { action: 'secretary_open'; title?: string; config?: AgentModelSelection | null; availableAgents?: AgentKind[] }
  | { action: 'secretary_thread'; threadId: string }
  | (PromptSelection & {
      action: 'secretary_send'
      attachments?: LocalAttachment[]
      threadId: string
      text: string
      requestId?: string
      config?: AgentModelSelection | null
      direct?: { botId: string; mounts?: DispatchMountSpec[] }
    })
  | { action: 'secretary_thread_config'; threadId: string; config: AgentModelSelection | null }
  | {
      action: 'secretary_confirm'
      threadId: string
      cardId: string
      edits?: EditionFields['Confirmation'] & {
        items?: { botId: string; goal: string; mounts: DispatchMountSpec[] }[]
        name?: string
        title?: string
        config?: EmployeeConfig | null
        inheritedPermissionMode?: PermissionMode
        then?: { goal: string; mounts: DispatchMountSpec[] }
      }
    }
  | { action: 'secretary_dismiss'; threadId: string; cardId: string }
  | { action: 'secretary_archive'; threadId: string }
  | (EditionFields['Secretary'] & {
      action: 'secretary_profile'
      presetId?: SecretaryPresetId
      personality?: string
      name?: string
      title?: string
      config?: AgentModelSelection | null
    })
  | { action: 'soul'; botId: string }
  | { action: 'undo_note'; botId: string; patchId: string; target?: NoteTarget; topic?: string }
  | { action: 'undo_feedback'; botId: string; sourceId: string }
  | { action: 'edit_soul'; botId: string; markdown: string; baseSha: string }
  | { action: 'edit_memory'; botId: string; markdown: string; baseSha: string }
  | (EditionFields['Preferences'] & {
      action: 'set_ui'
      ui?: Partial<CompanyConfig['ui']>
      bossStyle?: BossStyle
      bossName?: string
      name?: string
    })
  | { action: 'presence'; visible: boolean }
  | {
      action: 'meeting_create'
      hostId?: string
      topic: string
      agenda?: string
      participantIds: string[]
      projectIds?: string[]
      roomId?: RoomId
      openingPrompt?: string
      maxAutoHops?: number
      autoStart?: boolean
    }
  | (EditionFields['MeetingQuery'] & { action: 'meeting_get'; meetingId: string })
  | (PromptSelection & { action: 'meeting_send'; meetingId: string; attachments?: LocalAttachment[]; text: string; mentionIds?: string[] })
  | { action: 'meeting_pause'; meetingId: string }
  | { action: 'meeting_resume'; meetingId: string; speakerId?: string }
  | { action: 'meeting_participants'; meetingId: string; add?: string[]; remove?: string[] }
  | { action: 'meeting_conclude'; meetingId: string; prompt?: string }
  | {
      action: 'meeting_dispatch'
      meetingId: string
      itemIds?: string[]
      edits?: Array<{ id: string; botId?: string; goal?: string; mounts?: DispatchMountSpec[] }>
    }
  | { action: 'meeting_archive'; meetingId: string }
  | {
      action: 'reassign_work_item'
      fromSessionId: string
      itemId: string
      toBotId?: string
      toOwner?: boolean
      note?: string
      expectedVersion?: number
    }
  | { action: 'set_look_around'; botId: string; config: Partial<LookAroundConfig> }
  | { action: 'run_look_around'; botId: string }
  | { action: 'start_suggestion'; suggestionId: string }
  | { action: 'dismiss_suggestion'; suggestionId: string }

export type CompanyQuery = CompanyCommand & { spaceKey: string }

type CompanyCommandResultFields = EditionFields['CompanyCommandResult']
export interface CompanyCommandResult extends CompanyCommandResultFields {
  /** Full canvas state when returning to visible presence. Business data stays on the stream. */
  frame?: Pick<CompanyRuntimeSnapshot, 'spaceKey' | 'seq' | 'actors' | 'robots'>
  ok: true
  botId?: string
  taskId?: string
  taskIds?: string[]
  sessionId?: string
  itemId?: string
  lookAround?: LookAroundConfig
  suggestionId?: string
  /** Created tasks still own their idempotency keys even if execution immediately stopped. */
  interruptedTaskIds?: string[]
  failedIndexes?: number[]
  threadId?: string
  messageId?: string
  thread?: SecretaryThread
  card?: SecretaryCard
  line?: string
  soul?: NotebookDocument
  memory?: NotebookDocument
  topics?: TopicMemoryDoc[]
  meetingId?: string
  roomId?: RoomId
  meeting?: Meeting
  meetings?: MeetingSummary[]
  errors?: string[]
  /** Secretary dispatch only, aligned with errors. */
  errorNotices?: SecretaryDispatchErrors['errorNotices']
}

export interface CompanyDesktopApi {
  snapshot(spaceKey: string): Promise<CompanyRuntimeSnapshot>
  command(input: CompanyQuery): Promise<CompanyCommandResult>
  taskDetail(spaceKey: string, taskId: string): Promise<TaskDetail>
  robotTrace(spaceKey: string, taskId: string, robotId: string): Promise<RobotTraceResult>
  onStream(cb: (event: CompanyStreamEvent) => void): () => void
}
