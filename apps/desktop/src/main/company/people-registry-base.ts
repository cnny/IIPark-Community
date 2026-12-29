import { appearanceError } from './tools-base.js'
import { uiError } from '../ui-error.js'
import { validProfile, validateRevisions, newProfileFields, rosterFields,
  storedProps, checkSpace, type EditionStorePort } from './edition-profiles.js'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { AgentKindSchema, ReasoningEffortSchema, redactSecretsInText } from '@iipark/protocol'
import {
  COMPANY_PRESETS,
  COMPANY_SCHEMA,
  DEFAULT_LOOK_AROUND_CONFIG,
  LOOK_AROUND_INTERVALS,
  MEETING_ROOM_ID,
  MEETING_ROOM_SEATS,
  DEFAULT_EMPLOYEE_AVATAR,
  DEFAULT_SECRETARY_AVATAR,
  DEFAULT_SECRETARY_NAME,
  DEFAULT_SECRETARY_TITLE,
  PRESET_IDS,
  SECRETARY_ID,
  SECRETARY_PRESETS,
  type AgentModelSelection,
  type AvatarSpec,
  type CompanyLayout,
  type DeskProp,
  type EmployeeDefaultsUpdate,
  type EmployeeFeedback,
  type EmployeeFeedbackPatchRef,
  type EmployeeProfile,
  type LookAroundConfig,
  type PresetId,
  type RoomId,
  type RoomSlot,
  type RosterEntry,
  type SecretaryEntry,
  type SecretaryProfile
} from '../../shared/company.js'
import { employeeModelSettings, isChatAutoArchiveDays, type EmployeeConfig } from '../../shared/employees.js'
import { PERMISSION_MODES, resolvePermissionMode } from '../../shared/types.js'
import { validateAvatar, validateDeskProps } from '../../shared/company-logic.js'
import { CompanyStoreBase, writeAtomicFile, type JsonFileReadResult } from './store-base.js'
import { TOPIC_MEMORY_SLUG_RE } from './soul.js'
import { MAX_DESK_PROPS, employeePersonaSchema, validateShortLabel } from './tools.js'

export interface PeopleState {
  schemaVersion: typeof COMPANY_SCHEMA
  rooms: RoomSlot[]
  employees: EmployeeProfile[]
  secretary: SecretaryProfile
}

export interface PeopleStorePort extends EditionStorePort {
  readPeople(): Promise<PeopleState | null>
  readJsonWithPresence?<T = unknown>(relPath: string): Promise<JsonFileReadResult<T>>
  writePeople(state: PeopleState): Promise<void>
}

export interface StudioPlacement {
  withLock<T>(run: () => Promise<T>): Promise<T>
  save(rooms: RoomSlot[], savePeople: () => Promise<void>): Promise<void>
}

export interface ActiveColleagueSummary {
  botId: string
  name: string
  title: string
  purpose: string
}

/** Read-only access to active employees and their profiles. */
export interface PeopleLookup {
  getEmployee(botId: string): {
    botId: string
    name: string
    title: string
    purpose?: string
    config?: EmployeeConfig
    lookAround?: LookAroundConfig
    retired: boolean
  } | null
  listActiveIds(): string[]
  listActiveColleagues?(excludeBotId?: string): ActiveColleagueSummary[]
  withBotLifecycleLock?<T>(botId: string, fn: () => Promise<T>): Promise<T>
}

export interface PeopleHireInput {
  quick?: boolean
  persona?: EmployeeProfile['persona']
  preset?: PresetId
  name?: string
  title?: string
  purpose?: string
  avatar?: AvatarSpec
  deskProps?: DeskProp[]
  config?: EmployeeConfig | null
  inheritedPermissionMode?: EmployeeConfig['permissionMode']
  cardId?: string
}

export interface PeopleRegistryDeps {
  root: string
  store?: PeopleStorePort
  zh?: () => boolean
  now?: () => string
  validateConfig?: (config: EmployeeConfig) => EmployeeConfig
  validateSelection?: (selection: AgentModelSelection) => AgentModelSelection
}

async function writeAtomicJson(filePath: string, payload: unknown, rootDir?: string): Promise<void> {
  await writeAtomicFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, rootDir ? { rootDir } : undefined)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

const VALID_ROOM_KINDS = new Set(['boss_office', 'reception', 'studio', 'meeting_room', 'pantry'])
const VALID_ROOM_STATUSES = new Set(['active', 'vacant', 'reserved_p2'])
export const MAX_MEETING_ROOMS = 1
const VALID_PRESET_IDS = new Set<string>(PRESET_IDS)
const VALID_SECRETARY_PRESET_IDS = new Set<unknown>(SECRETARY_PRESETS.map(p => p.id))
const VALID_SERVICE_TIERS = new Set(['default', 'priority'])
const VALID_PERMISSION_MODES = new Set<string>(PERMISSION_MODES)
const MODEL_SELECTION_KEYS = new Set(['agentType', 'modelId', 'reasoningEffort', 'serviceTier'])
const EMPLOYEE_CONFIG_KEYS = new Set(['agentType', 'modelId', 'reasoningEffort', 'serviceTier', 'permissionMode'])
const VALID_LOOK_AROUND_INTERVALS = new Set<string>(LOOK_AROUND_INTERVALS)
const LOOK_AROUND_KEYS = new Set([
  'enabled',
  'interval',
  'weekdaysOnly',
  'focus',
  'lastRunAt',
  'consecutiveFailures',
  'turnedOffReason'
])

function isValidLookAroundConfig(raw: unknown): raw is LookAroundConfig {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, LOOK_AROUND_KEYS)) return false
  if (typeof raw.enabled !== 'boolean') return false
  if (typeof raw.interval !== 'string' || !VALID_LOOK_AROUND_INTERVALS.has(raw.interval)) return false
  if (raw.weekdaysOnly !== undefined && typeof raw.weekdaysOnly !== 'boolean') return false
  if (raw.focus !== undefined && (typeof raw.focus !== 'string' || raw.focus.length > 500)) return false
  if (raw.lastRunAt !== undefined && (typeof raw.lastRunAt !== 'string' || !raw.lastRunAt.trim())) return false
  if (raw.consecutiveFailures !== undefined && !isNonNegativeInt(raw.consecutiveFailures)) return false
  if (
    raw.turnedOffReason !== undefined &&
    (typeof raw.turnedOffReason !== 'string' || !raw.turnedOffReason.trim() || raw.turnedOffReason.length > 500)
  ) {
    return false
  }
  return true
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return false
  }
  return true
}

function isValidAgentModelSelection(raw: unknown): boolean {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, MODEL_SELECTION_KEYS)) return false
  if (!AgentKindSchema.safeParse(raw.agentType).success) return false
  if (raw.modelId !== null && (typeof raw.modelId !== 'string' || !raw.modelId.trim())) return false
  if (raw.reasoningEffort !== null && !ReasoningEffortSchema.safeParse(raw.reasoningEffort).success) return false
  if (typeof raw.serviceTier !== 'string' || !VALID_SERVICE_TIERS.has(raw.serviceTier)) return false
  return true
}

function isValidEmployeeConfig(raw: unknown): boolean {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, EMPLOYEE_CONFIG_KEYS)) return false
  if (!AgentKindSchema.safeParse(raw.agentType).success) return false
  if (raw.modelId !== null && (typeof raw.modelId !== 'string' || !raw.modelId.trim())) return false
  if (raw.reasoningEffort !== null && !ReasoningEffortSchema.safeParse(raw.reasoningEffort).success) return false
  if (typeof raw.serviceTier !== 'string' || !VALID_SERVICE_TIERS.has(raw.serviceTier)) return false
  if (typeof raw.permissionMode !== 'string' || !VALID_PERMISSION_MODES.has(raw.permissionMode)) return false
  return true
}

export const MAX_FEEDBACK_PATCH_SOURCES = 50
const MAX_FEEDBACK_PATCHES_PER_SOURCE = 50
const VALID_NOTE_TARGETS = new Set<string>(['soul', 'memory'])
const FEEDBACK_PATCH_KEYS = new Set(['target', 'topic', 'patchId'])

function isValidFeedbackPatchRef(raw: unknown): raw is EmployeeFeedbackPatchRef {
  if (!isPlainObject(raw) || !hasOnlyAllowedKeys(raw, FEEDBACK_PATCH_KEYS)) return false
  if (typeof raw.target !== 'string' || !VALID_NOTE_TARGETS.has(raw.target)) return false
  if (typeof raw.patchId !== 'string' || !raw.patchId.trim()) return false
  if (raw.topic !== undefined) {
    if (raw.target !== 'memory' || typeof raw.topic !== 'string' || !TOPIC_MEMORY_SLUG_RE.test(raw.topic)) {
      return false
    }
  }
  return true
}

function isValidFeedbackPatches(raw: unknown): raw is Record<string, EmployeeFeedbackPatchRef[]> {
  if (!isPlainObject(raw)) return false
  const keys = Object.keys(raw)
  if (keys.length > MAX_FEEDBACK_PATCH_SOURCES) return false
  for (const key of keys) {
    if (!key.trim()) return false
    const list = raw[key]
    if (!Array.isArray(list) || list.length > MAX_FEEDBACK_PATCHES_PER_SOURCE || !list.every(isValidFeedbackPatchRef)) {
      return false
    }
  }
  return true
}

function isValidFeedbackEntry(entry: unknown): entry is EmployeeFeedback {
  return (
    isPlainObject(entry) &&
    (entry.type === 'praise' || entry.type === 'revise') &&
    (entry.undone === undefined || typeof entry.undone === 'boolean') &&
    [entry.sessionId, entry.sourceId, entry.targetId, entry.reason, entry.at].every(
      value => typeof value === 'string' && value.trim().length > 0
    ) &&
    isOptionalNonEmptyString(entry.ownerMessageId) &&
    (entry.delivery === undefined || isNonNegativeInt(entry.delivery))
  )
}

function isValidRoomLighting(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1
}

function isValidRoomCurtains(value: unknown): value is 'open' | 'closed' {
  return value === 'open' || value === 'closed'
}

function isOptionalNonEmptyString(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.trim().length > 0)
}

function validatePeopleState(raw: unknown): PeopleState {
  if (!isPlainObject(raw)) {
    throw uiError('peopleData', new Error('Corrupted people.json: root must be a JSON object.'))
  }
  if (raw.schemaVersion !== COMPANY_SCHEMA) {
    throw uiError('peopleSchema', new Error(`Corrupted people.json: unsupported schemaVersion (${String(raw.schemaVersion)}).`), String(raw.schemaVersion))
  }
  if (!Array.isArray(raw.rooms)) {
    throw uiError('roomData', new Error('Corrupted people.json: rooms must be an array.'))
  }
  for (const room of raw.rooms) {
    if (
      !isPlainObject(room) ||
      typeof room.id !== 'string' ||
      !room.id.trim() ||
      typeof room.kind !== 'string' ||
      !VALID_ROOM_KINDS.has(room.kind) ||
      typeof room.status !== 'string' ||
      !VALID_ROOM_STATUSES.has(room.status) ||
      !isNonNegativeInt(room.order) ||
      typeof room.createdAt !== 'string' ||
      !room.createdAt.trim() ||
      (room.botId !== undefined && room.botId !== null && (typeof room.botId !== 'string' || !room.botId.trim())) ||
      (room.seats !== undefined && !isNonNegativeInt(room.seats)) ||
      (room.lighting !== undefined && !isValidRoomLighting(room.lighting)) ||
      (room.curtains !== undefined && !isValidRoomCurtains(room.curtains)) ||
      (room.name !== undefined && (typeof room.name !== 'string' || !room.name.trim() || room.name.trim().length > 24)) ||
      (room.meetingId !== undefined && room.meetingId !== null && (typeof room.meetingId !== 'string' || !room.meetingId.trim()))
    ) {
      throw uiError('roomData', new Error('Corrupted people.json: invalid room entry.'))
    }
  }
  if (!Array.isArray(raw.employees)) {
    throw uiError('employeeData', new Error('Corrupted people.json: employees must be an array.'))
  }
  for (const emp of raw.employees) {
    if (isPlainObject(emp)) {
      if (isPlainObject(emp.config)) emp.config.permissionMode = resolvePermissionMode(emp.config.permissionMode)
      if (emp.inheritedPermissionMode !== undefined) {
        emp.inheritedPermissionMode = resolvePermissionMode(emp.inheritedPermissionMode) ?? emp.inheritedPermissionMode
      }
    }
    if (
      !isPlainObject(emp) ||
      emp.schemaVersion !== COMPANY_SCHEMA ||
      typeof emp.botId !== 'string' ||
      !emp.botId.trim() ||
      typeof emp.name !== 'string' ||
      !emp.name.trim() ||
      typeof emp.title !== 'string' ||
      !emp.title.trim() ||
      typeof emp.hiredAt !== 'string' ||
      !emp.hiredAt.trim() ||
      // Strict structural validation of EVERY declared optional field BEFORE any ensurePublicRooms or writePeople!
      (emp.awaitingProfile !== undefined && emp.awaitingProfile !== 'full' && emp.awaitingProfile !== 'persona') ||
      (emp.persona !== undefined && !employeePersonaSchema.safeParse(emp.persona).success) ||
      (emp.purpose !== undefined && typeof emp.purpose !== 'string') ||
      (emp.preset !== undefined && (typeof emp.preset !== 'string' || !VALID_PRESET_IDS.has(emp.preset))) ||
      (emp.config !== undefined && !isValidEmployeeConfig(emp.config)) ||
      (emp.workerConfig !== undefined && !isValidAgentModelSelection(emp.workerConfig)) ||
      (emp.skillProjects !== undefined && (!Array.isArray(emp.skillProjects) ||
        emp.skillProjects.some(id => typeof id !== 'string' || !id.trim()))) ||
      (emp.chatAutoArchiveDays !== undefined && !isChatAutoArchiveDays(emp.chatAutoArchiveDays)) ||
      (emp.lookAround !== undefined && !isValidLookAroundConfig(emp.lookAround)) ||
      (emp.inheritedPermissionMode !== undefined &&
        (typeof emp.inheritedPermissionMode !== 'string' || !VALID_PERMISSION_MODES.has(emp.inheritedPermissionMode))) ||
      !isOptionalNonEmptyString(emp.retired) ||
      !isOptionalNonEmptyString(emp.lastStudioId) ||
      !isOptionalNonEmptyString(emp.hiredByCardId) ||
      !isOptionalNonEmptyString(emp.retiredAt) ||
      !isOptionalNonEmptyString(emp.createdAt) ||
      !validateAvatar(emp.avatar).ok ||
      !Array.isArray(emp.deskProps) ||
      !validateDeskProps(emp.deskProps, { maxProps: MAX_DESK_PROPS, ...storedProps }).ok ||
      (emp.feedback !== undefined && (!Array.isArray(emp.feedback) || !emp.feedback.every(isValidFeedbackEntry))) ||
      (emp.feedbackPatches !== undefined && !isValidFeedbackPatches(emp.feedbackPatches)) ||
      !isPlainObject(emp.stats) ||
      !isNonNegativeInt(emp.stats.praised) ||
      !isNonNegativeInt(emp.stats.revised) ||
      !isNonNegativeInt(emp.stats.delivered) ||
      !validProfile(emp)
    ) {
      throw uiError('employeeData', new Error('Corrupted people.json: invalid employee entry.'))
    }
    validateRevisions(emp, isPlainObject, isOptionalNonEmptyString)
  }
  if (
    !isPlainObject(raw.secretary) ||
    raw.secretary.schemaVersion !== COMPANY_SCHEMA ||
    raw.secretary.id !== SECRETARY_ID ||
    raw.secretary.role !== 'secretary' ||
    raw.secretary.builtIn !== true ||
    typeof raw.secretary.name !== 'string' ||
    !raw.secretary.name.trim() ||
    typeof raw.secretary.title !== 'string' ||
    !raw.secretary.title.trim() ||
    typeof raw.secretary.createdAt !== 'string' ||
    !raw.secretary.createdAt.trim() ||
    !validateAvatar(raw.secretary.avatar).ok ||
    (raw.secretary.presetId != null && !VALID_SECRETARY_PRESET_IDS.has(raw.secretary.presetId)) ||
    (raw.secretary.persona !== undefined && !employeePersonaSchema.safeParse(raw.secretary.persona).success) ||
    (raw.secretary.delivered !== undefined && !isNonNegativeInt(raw.secretary.delivered)) ||
    (raw.secretary.config !== undefined &&
      raw.secretary.config !== null &&
      !isValidAgentModelSelection(raw.secretary.config))
  ) {
    throw uiError('secretaryData', new Error('Corrupted people.json: missing or invalid secretary profile.'))
  }
  return raw as unknown as PeopleState
}

function createDefaultPeopleStore(root: string): PeopleStorePort {
  const store = new CompanyStoreBase(root)
  const filePath = store.peoplePath()
  return {
    async readPeople() {
      const res = await store.readPeopleWithPresence()
      if (!res.exists) return null
      if (res.value === null || typeof res.value !== 'object' || Array.isArray(res.value)) {
        throw uiError('peopleData', new Error('Corrupted people.json: root must be a JSON object.'))
      }
      return res.value as PeopleState
    },
    readJsonWithPresence<T = unknown>(relPath: string) {
      return store.readJsonWithPresence<T>(relPath)
    },
    async writePeople(state) {
      await writeAtomicJson(filePath, state, store.companyDir)
    }
  }
}

export function ensurePublicRooms(rooms: RoomSlot[], now: string): boolean {
  let changed = false
  if (!rooms.some(r => r.kind === 'boss_office')) {
    rooms.push({ id: 'boss', kind: 'boss_office', status: 'active', order: 0, createdAt: now })
    changed = true
  }
  if (reconcileMeetingRoomSlots(rooms, undefined, now)) changed = true
  if (!rooms.some(r => r.kind === 'pantry')) {
    rooms.push({ id: 'pantry-1', kind: 'pantry', status: 'reserved_p2', order: 0, createdAt: now })
    changed = true
  }
  return changed
}

// A meeting never owns the room. Only initialize its physical slot if missing.
export function allocateMeetingRoomSlot(
  rooms: RoomSlot[],
  _meetingId?: string,
  _preferredRoomId?: RoomId,
  now = new Date().toISOString()
): { roomId: RoomId; changed: boolean } {
  const room = rooms.find(r => r.kind === 'meeting_room' && r.id === MEETING_ROOM_ID)
  if (!room) {
    rooms.push({ id: MEETING_ROOM_ID, kind: 'meeting_room', status: 'active', order: 0, seats: MEETING_ROOM_SEATS, createdAt: now })
    return { roomId: MEETING_ROOM_ID, changed: true }
  }
  const changed = room.status !== 'active' || room.seats !== MEETING_ROOM_SEATS
  room.status = 'active'
  room.seats = MEETING_ROOM_SEATS
  return { roomId: room.id, changed }
}

// Only older layouts have an exclusive meeting binding to release.
export function releaseMeetingRoomSlot(rooms: RoomSlot[], meetingId: string): { roomId: RoomId | null; changed: boolean } {
  const room = rooms.find(r => r.kind === 'meeting_room' && r.meetingId === meetingId)
  if (!room) return { roomId: null, changed: false }
  delete room.meetingId
  return { roomId: room.id, changed: true }
}

export function reconcileMeetingRoomSlots(
  rooms: RoomSlot[],
  _activeRoomToMeeting?: ReadonlyMap<RoomId, string>,
  now = new Date().toISOString()
): boolean {
  // Keep the original room and its decor. Meetings themselves live in separate files.
  let { changed } = allocateMeetingRoomSlot(rooms, undefined, undefined, now)
  const primary = rooms.find(r => r.kind === 'meeting_room' && r.id === MEETING_ROOM_ID)!
  for (let i = rooms.length - 1; i >= 0; i--) {
    const room = rooms[i]!
    if (room.kind === 'meeting_room' && room !== primary) {
      rooms.splice(i, 1)
      changed = true
    }
  }
  if (primary.meetingId) {
    releaseMeetingRoomSlot(rooms, primary.meetingId)
    changed = true
  }
  return changed
}

export function allocateStudio(
  rooms: RoomSlot[],
  botId: string,
  preferredStudioId?: RoomId,
  now = new Date().toISOString()
): { studioId: RoomId; changed: boolean } {
  const existing = rooms.find(r => r.kind === 'studio' && r.botId === botId)
  if (existing) {
    if (existing.status !== 'active') {
      existing.status = 'active'
      return { studioId: existing.id, changed: true }
    }
    return { studioId: existing.id, changed: false }
  }

  if (preferredStudioId) {
    const preferred = rooms.find(
      r => r.id === preferredStudioId && r.kind === 'studio' && r.status === 'vacant' && !r.botId
    )
    if (preferred) {
      preferred.status = 'active'
      preferred.botId = botId
      return { studioId: preferred.id, changed: true }
    }
  }

  const vacant = rooms
    .filter(r => r.kind === 'studio' && r.status === 'vacant' && !r.botId)
    .sort((a, b) => a.order - b.order)[0]
  if (vacant) {
    vacant.status = 'active'
    vacant.botId = botId
    return { studioId: vacant.id, changed: true }
  }

  const maxOrder = rooms
    .filter(r => r.kind === 'studio')
    .reduce((max, r) => Math.max(max, r.order), 0)
  let order = maxOrder + 1
  const usedIds = new Set(rooms.map(r => r.id))
  let id = `s${String(order).padStart(3, '0')}`
  while (usedIds.has(id)) {
    order++
    id = `s${String(order).padStart(3, '0')}`
  }
  rooms.push({
    id,
    kind: 'studio',
    status: 'active',
    order,
    botId,
    createdAt: now
  })
  return { studioId: id, changed: true }
}

export function vacateStudio(rooms: RoomSlot[], botId: string): { studioId: RoomId | null; changed: boolean } {
  const room = rooms.find(r => r.kind === 'studio' && r.botId === botId)
  if (!room) return { studioId: null, changed: false }
  room.status = 'vacant'
  room.botId = null
  return { studioId: room.id, changed: true }
}

/**
 * Single authoritative source of truth for employees, chief secretary, and room slots.
 * Every mutation persists `<spaceRoot>/company/people.json` atomically before updating
 * in-memory state — eliminating dual-store drift, digest polling, and split-brain hires.
 */
export class PeopleRegistryBase {
  private readonly store: PeopleStorePort
  private state: PeopleState | null = null
  private loaded = false
  private loading: Promise<void> | null = null
  private serial: Promise<unknown> = Promise.resolve()
  private readonly botLifecycleLocks = new Map<string, Promise<unknown>>()

  constructor(protected readonly deps: PeopleRegistryDeps) {
    this.store = deps.store ?? createDefaultPeopleStore(deps.root)
  }

  private zh(): boolean {
    return this.deps.zh?.() ?? true
  }

  protected msg(zh: string, en: string): string {
    return this.zh() ? zh : en
  }

  protected now(): string {
    return this.deps.now ? this.deps.now() : new Date().toISOString()
  }

  protected withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.serial.catch(() => undefined).then(fn)
    this.serial = next.catch(() => undefined)
    return next
  }

  /**
   * Serializes per-employee lifecycle transitions.
   * Lock hierarchy: `withBotLifecycleLock(botId)` is ALWAYS outer; `withLock` is inner.
   */
  public withBotLifecycleLock<T>(botId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.botLifecycleLocks.get(botId) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    const settled = next.then(() => undefined, () => undefined)
    this.botLifecycleLocks.set(botId, settled)
    void settled.finally(() => {
      if (this.botLifecycleLocks.get(botId) === settled) this.botLifecycleLocks.delete(botId)
    })
    return next
  }

  public async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    if (this.loading) return this.loading
    this.loading = this.withLock(async () => {
      if (this.loaded) return
      const now = this.now()
      let existsOnDisk: boolean
      let existing: unknown
      if (this.store.readJsonWithPresence) {
        const res = await this.store.readJsonWithPresence<unknown>('people.json')
        existsOnDisk = res.exists
        existing = res.exists ? res.value : null
      } else {
        const raw = await this.store.readPeople()
        existsOnDisk = raw !== null
        existing = raw
      }

      if (!existsOnDisk) {
        const rooms: RoomSlot[] = []
        ensurePublicRooms(rooms, now)
        const initial: PeopleState = {
          schemaVersion: COMPANY_SCHEMA,
          rooms,
          employees: [],
          secretary: {
            schemaVersion: COMPANY_SCHEMA,
            id: SECRETARY_ID,
            role: 'secretary',
            builtIn: true,
            presetId: null,
            name: this.zh() ? DEFAULT_SECRETARY_NAME.zh : DEFAULT_SECRETARY_NAME.en,
            title: this.zh() ? DEFAULT_SECRETARY_TITLE.zh : DEFAULT_SECRETARY_TITLE.en,
            avatar: structuredClone(DEFAULT_SECRETARY_AVATAR),
            config: null,
            createdAt: now
          }
        }
        await this.store.writePeople(initial)
        this.state = initial
      } else {
        // Existing file on disk MUST pass complete runtime schema validation BEFORE any room backfill or write!
        const next = validatePeopleState(structuredClone(existing))
        const roomsChanged = ensurePublicRooms(next.rooms, now)
        if (roomsChanged) {
          await this.store.writePeople(next)
        }
        this.state = next
      }
      this.loaded = true
    }).finally(() => {
      this.loading = null
    })
    return this.loading
  }

  protected requireState(): PeopleState {
    if (!this.state) throw new Error('PeopleRegistry not loaded; call ensureLoaded() first')
    return this.state
  }

  protected async commit(next: PeopleState): Promise<void> {
    validatePeopleState(next)
    await this.store.writePeople(next)
    this.state = next
  }

  protected async editEmployee(
    botId: string,
    edit: (draft: EmployeeProfile) => EmployeeProfile
  ): Promise<EmployeeProfile> {
    await this.ensureLoaded()
    return this.withLock(async () => {
      const current = this.requireState()
      const index = current.employees.findIndex(employee => employee.botId === botId)
      if (index < 0) throw uiError('employeeMissing', new Error(this.msg('找不到该员工档案。', 'Employee profile not found.')))
      const next = structuredClone(current)
      const employee = edit(next.employees[index]!)
      next.employees[index] = employee
      await this.commit(next)
      return structuredClone(employee)
    })
  }

  public setSkillProject(botId: string, projectId: string, linked: boolean) {
    return this.withBotLifecycleLock(botId, () => this.editEmployee(botId, draft => {
      if (draft.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
      const ids = new Set(draft.skillProjects)
      if (linked) ids.add(projectId)
      else ids.delete(projectId)
      if (ids.size) draft.skillProjects = [...ids]
      else delete draft.skillProjects
      return draft
    }))
  }

  public setEmployeeDefaults(botId: string, settings: EmployeeDefaultsUpdate) {
    return this.withBotLifecycleLock(botId, () => this.editEmployee(botId, draft => {
      if (draft.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
      // A quick change can come from an older roster. Resolve permissions from the locked profile.
      const modelOnly = 'model' in settings
      if (modelOnly && settings.model !== null && !isValidAgentModelSelection(settings.model)) {
        throw uiError('employeeSettings', new Error(this.msg('请检查员工设置。', 'Invalid employee configuration.')))
      }
      const { config, inheritedPermissionMode } = modelOnly ? employeeModelSettings(draft, settings.model) : settings
      const chatAutoArchiveDays = modelOnly ? undefined : settings.chatAutoArchiveDays
      if (chatAutoArchiveDays !== undefined) {
        if (!isChatAutoArchiveDays(chatAutoArchiveDays)) {
          throw uiError('days', new Error(this.msg('自动归档天数必须为正整数。', 'Enter a positive whole number of days.')))
        }
        draft.chatAutoArchiveDays = chatAutoArchiveDays
      }
      if ((config !== null && !isValidEmployeeConfig(config)) ||
          (inheritedPermissionMode !== undefined && !VALID_PERMISSION_MODES.has(inheritedPermissionMode)) ||
          (!modelOnly && settings.workerConfig !== null && !isValidAgentModelSelection(settings.workerConfig))) {
        throw uiError('workSettings', new Error(this.msg('请检查员工和机器人的设置。', 'Check employee and worker settings.')))
      }
      if (config) draft.config = this.deps.validateConfig?.(config) ?? structuredClone(config)
      else delete draft.config
      if (!config && inheritedPermissionMode) draft.inheritedPermissionMode = inheritedPermissionMode
      else delete draft.inheritedPermissionMode
      if (!modelOnly) {
        const { workerConfig } = settings
        if (workerConfig) draft.workerConfig = this.deps.validateSelection?.(workerConfig) ?? structuredClone(workerConfig)
        else delete draft.workerConfig
      }
      return draft
    }))
  }

  public setLookAround(botId: string, patch: Partial<LookAroundConfig>): Promise<LookAroundConfig> {
    if (!isPlainObject(patch) || !hasOnlyAllowedKeys(patch, LOOK_AROUND_KEYS)) {
      throw uiError('employeeSettings', new Error(this.msg('请检查巡查设置。', 'Invalid look-around configuration.')))
    }
    return this.withBotLifecycleLock(botId, async () => {
      const updated = await this.editEmployee(botId, draft => {
        if (draft.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
        const base: LookAroundConfig = draft.lookAround
          ? { ...draft.lookAround }
          : { ...DEFAULT_LOOK_AROUND_CONFIG }
        const wasEnabled = base.enabled
        const next: LookAroundConfig = {
          ...base,
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
          ...(patch.interval !== undefined ? { interval: patch.interval } : {}),
          ...(patch.weekdaysOnly !== undefined ? { weekdaysOnly: patch.weekdaysOnly } : {}),
          ...(patch.lastRunAt !== undefined ? { lastRunAt: patch.lastRunAt } : {}),
          ...(patch.consecutiveFailures !== undefined ? { consecutiveFailures: patch.consecutiveFailures } : {})
        }
        if ('focus' in patch) {
          if (patch.focus === undefined) {
            delete next.focus
          } else {
            if (typeof patch.focus !== 'string') {
              throw uiError('employeeSettings', new Error(this.msg('请检查巡查关注点设置。', 'Invalid look-around focus.')))
            }
            const trimmed = patch.focus.trim()
            if (trimmed) {
              if (trimmed.length > 500) {
                throw uiError('employeeSettings', new Error(this.msg('巡查关注点过长。', 'Look-around focus is too long.')))
              }
              next.focus = redactSecretsInText(trimmed)
            } else {
              delete next.focus
            }
          }
        }
        if ('turnedOffReason' in patch) {
          if (patch.turnedOffReason === undefined) {
            delete next.turnedOffReason
          } else {
            if (typeof patch.turnedOffReason !== 'string') {
              throw uiError('employeeSettings', new Error(this.msg('请检查巡查关闭原因。', 'Invalid look-around reason.')))
            }
            const trimmed = patch.turnedOffReason.trim()
            if (trimmed) next.turnedOffReason = redactSecretsInText(trimmed).slice(0, 500)
            else delete next.turnedOffReason
          }
        } else if (patch.enabled === true && !wasEnabled) {
          delete next.turnedOffReason
        }
        if (patch.enabled === true && !wasEnabled && patch.consecutiveFailures === undefined) {
          next.consecutiveFailures = 0
        }
        if (!isValidLookAroundConfig(next)) {
          throw uiError('employeeSettings', new Error(this.msg('请检查巡查设置。', 'Invalid look-around configuration.')))
        }
        draft.lookAround = next
        return draft
      })
      return structuredClone(updated.lookAround!)
    })
  }

  /** Persist the receipt and the count together, including concurrent or replayed calls. */
  public async recordFeedback(botId: string, input: EmployeeFeedback): Promise<boolean> {
    if (input.ownerMessageId !== undefined && typeof input.ownerMessageId !== 'string') {
      throw uiError('feedback', new Error(this.msg('评价信息不完整或无效。', 'Invalid or incomplete employee feedback.')))
    }
    const trimmedOwnerMessageId = input.ownerMessageId?.trim()
    const normalizedInput: EmployeeFeedback = {
      ...input,
      sessionId: typeof input.sessionId === 'string' ? input.sessionId.trim() : input.sessionId,
      sourceId: typeof input.sourceId === 'string' ? input.sourceId.trim() : input.sourceId,
      targetId: typeof input.targetId === 'string' ? input.targetId.trim() : input.targetId,
      reason: typeof input.reason === 'string' ? input.reason.trim() : input.reason,
      at: typeof input.at === 'string' ? input.at.trim() : input.at
    }
    if (trimmedOwnerMessageId) {
      normalizedInput.ownerMessageId = trimmedOwnerMessageId
    } else {
      delete normalizedInput.ownerMessageId
    }
    if (!isValidFeedbackEntry(normalizedInput)) {
      throw uiError('feedback', new Error(this.msg('评价信息不完整或无效。', 'Invalid or incomplete employee feedback.')))
    }
    await this.ensureLoaded()
    return this.withBotLifecycleLock(botId, () =>
      this.withLock(async () => {
        const next = structuredClone(this.requireState())
        const employee = next.employees.find(e => e.botId === botId && !e.retired)
        if (!employee) throw uiError('employee', new Error(this.msg('员工已不可用。', 'Employee unavailable.')))
        const history = employee.feedback ??= []
        if (history.some(entry => entry.sourceId === normalizedInput.sourceId ||
            (!entry.undone && entry.targetId === normalizedInput.targetId && entry.delivery === normalizedInput.delivery && entry.type === normalizedInput.type))) {
          return false
        }
        history.push(normalizedInput)
        if (normalizedInput.type === 'praise') employee.stats.praised++
        else employee.stats.revised++
        await this.commit(next)
        return true
      })
    )
  }

  public async recordFeedbackPatch(
    botId: string,
    sourceId: string,
    entry: EmployeeFeedbackPatchRef
  ): Promise<void> {
    const cleanSourceId = sourceId.trim()
    const normalizedEntry: EmployeeFeedbackPatchRef = {
      target: entry.target,
      patchId: typeof entry.patchId === 'string' ? entry.patchId.trim() : entry.patchId,
      ...(entry.topic !== undefined ? { topic: entry.topic } : {})
    }
    if (!cleanSourceId || !isValidFeedbackPatchRef(normalizedEntry)) {
      throw uiError('feedback', new Error(this.msg('评价关联记录无效。', 'Invalid feedback patch reference.')))
    }
    await this.ensureLoaded()
    await this.withBotLifecycleLock(botId, () =>
      this.withLock(async () => {
        const current = this.requireState()
        const idx = current.employees.findIndex(e => e.botId === botId)
        if (idx < 0) throw uiError('employeeMissing', new Error(this.msg('找不到该员工档案。', 'Employee profile not found.')))
        const existingEmp = current.employees[idx]!
        if (existingEmp.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
        if (existingEmp.feedback?.some(f => f.sourceId === cleanSourceId && f.undone)) {
          return
        }
        const next = structuredClone(current)
        const draft = next.employees[idx]!
        const map: Record<string, EmployeeFeedbackPatchRef[]> = { ...(draft.feedbackPatches ?? {}) }
        const existing = map[cleanSourceId] ? [...map[cleanSourceId]!] : []
        const duplicate = existing.some(
          item =>
            item.target === normalizedEntry.target &&
            item.topic === normalizedEntry.topic &&
            item.patchId === normalizedEntry.patchId
        )
        if (!duplicate) {
          existing.push(normalizedEntry)
          if (existing.length > MAX_FEEDBACK_PATCHES_PER_SOURCE) {
            existing.splice(0, existing.length - MAX_FEEDBACK_PATCHES_PER_SOURCE)
          }
        }
        // Re-insert so key order tracks most recently recorded sourceIds for bounded retention.
        delete map[cleanSourceId]
        map[cleanSourceId] = existing
        const keys = Object.keys(map)
        while (keys.length > MAX_FEEDBACK_PATCH_SOURCES) {
          const oldest = keys.shift()!
          delete map[oldest]
        }
        draft.feedbackPatches = map
        await this.commit(next)
      })
    )
  }

  public async takeFeedbackPatches(botId: string, sourceId: string): Promise<EmployeeFeedbackPatchRef[]> {
    const cleanSourceId = sourceId.trim()
    if (!cleanSourceId) return []
    await this.ensureLoaded()
    return this.withBotLifecycleLock(botId, () =>
      this.withLock(async () => {
        const current = this.requireState()
        const idx = current.employees.findIndex(e => e.botId === botId)
        if (idx < 0) return []
        const emp = current.employees[idx]!
        const existing = emp.feedbackPatches?.[cleanSourceId]
        if (!existing?.length) return []
        const next = structuredClone(current)
        const draft = next.employees[idx]!
        const taken = (draft.feedbackPatches?.[cleanSourceId] ?? []).map(entry => ({ ...entry }))
        if (draft.feedbackPatches) {
          delete draft.feedbackPatches[cleanSourceId]
          if (Object.keys(draft.feedbackPatches).length === 0) {
            delete draft.feedbackPatches
          }
        }
        await this.commit(next)
        return taken
      })
    )
  }

  public async undoFeedback(botId: string, sourceId: string): Promise<void> {
    await this.withBotLifecycleLock(botId, () =>
      this.editEmployee(botId, employee => {
        if (employee.retired) throw uiError('retired', new Error(this.msg('员工已离任。', 'Employee has retired.')))
        const entry = employee.feedback?.find(f => f.sourceId === sourceId && !f.undone)
        if (!entry) throw uiError('feedback', new Error(this.msg('该评价不存在或已撤销。', 'Feedback missing or already undone.')))
        // Retain the source ID so a repeated tool call cannot undo the owner's choice.
        entry.undone = true
        const counter = entry.type === 'praise' ? 'praised' : 'revised'
        if (employee.stats[counter] > 0) employee.stats[counter]--
        return employee
      })
    )
  }

  public getSecretaryDelivered(): number {
    const sec = this.state?.secretary as (SecretaryProfile & { delivered?: number }) | undefined
    return typeof sec?.delivered === 'number' && Number.isInteger(sec.delivered) && sec.delivered >= 0
      ? sec.delivered
      : 0
  }

  /** Monotonically persist cumulative delivery counts so deleting chats never regresses totals. */
  public async recordDelivered(
    floors: ReadonlyMap<string, number>,
    secretaryFloor?: number
  ): Promise<boolean> {
    const cleanSecFloor = secretaryFloor !== undefined && Number.isFinite(secretaryFloor)
      ? Math.max(0, Math.floor(secretaryFloor))
      : undefined
    if (!floors.size && cleanSecFloor === undefined) return false
    await this.ensureLoaded()
    return this.withLock(async () => {
      const current = this.requireState()
      let changed = false
      const next = structuredClone(current)
      for (const emp of next.employees) {
        const floor = Math.max(0, Math.floor(floors.get(emp.botId) ?? 0))
        if (floor > emp.stats.delivered) {
          emp.stats.delivered = floor
          changed = true
        }
      }
      if (cleanSecFloor !== undefined) {
        const sec = next.secretary as SecretaryProfile & { delivered?: number }
        const prevSec = typeof sec.delivered === 'number' && Number.isInteger(sec.delivered) && sec.delivered >= 0
          ? sec.delivered
          : 0
        if (cleanSecFloor > prevSec) {
          sec.delivered = cleanSecFloor
          changed = true
        }
      }
      if (!changed) return false
      await this.commit(next)
      return true
    })
  }

  public getLayout(): CompanyLayout {
    const s = this.requireState()
    return {
      schemaVersion: COMPANY_SCHEMA,
      // Earlier saves can still contain the separate reception room. The
      // secretary now shares the office's floor plan, lighting and curtains.
      rooms: structuredClone(s.rooms.filter(room => room.kind !== 'reception'))
    }
  }

  public getEmployee(botId: string): EmployeeProfile | null {
    const found = this.requireState().employees.find(e => e.botId === botId)
    return found ? structuredClone(found) : null
  }

  public listEmployees(): EmployeeProfile[] {
    return this.requireState().employees.map(e => structuredClone(e))
  }

  public listActiveColleagues(excludeBotId?: string): ActiveColleagueSummary[] {
    return (this.state?.employees ?? [])
      .filter(emp => !emp.retired && (!excludeBotId || emp.botId !== excludeBotId))
      .map(emp => ({
        botId: emp.botId,
        name: emp.name,
        title: emp.title,
        purpose: emp.purpose ?? ''
      }))
  }

  public getSecretaryProfile(): SecretaryProfile {
    return structuredClone(this.requireState().secretary)
  }

  public getPeopleLookup(): PeopleLookup {
    return {
      getEmployee: botId => {
        const found = this.state?.employees.find(e => e.botId === botId)
        if (!found) return null
        return {
          botId: found.botId,
          name: found.name,
          title: found.title,
          ...(found.purpose ? { purpose: found.purpose } : {}),
          ...(found.config ? { config: structuredClone(found.config) } : {}),
          ...(found.lookAround ? { lookAround: { ...found.lookAround } } : {}),
          retired: Boolean(found.retired)
        }
      },
      listActiveIds: () =>
        (this.state?.employees ?? []).filter(e => !e.retired).map(e => e.botId),
      listActiveColleagues: excludeBotId => this.listActiveColleagues(excludeBotId),
      withBotLifecycleLock: <T>(botId: string, fn: () => Promise<T>) =>
        this.withBotLifecycleLock(botId, fn)
    }
  }

  public getRoster(
    notebookBytes?: (botId: string) => {
      soulBytes: number
      memoryBytes: number
      soulSha?: string
      memorySha?: string
    }
  ): RosterEntry[] {
    const s = this.requireState()
    return s.employees.map(emp => {
      const studio = s.rooms.find(r => r.kind === 'studio' && r.botId === emp.botId)
      const nb = notebookBytes?.(emp.botId) ?? { soulBytes: 0, memoryBytes: 0 }
      return {
        botId: emp.botId,
        name: emp.name,
        title: emp.title,
        ...(emp.purpose ? { purpose: emp.purpose } : {}),
        ...(emp.persona ? { persona: { ...emp.persona } } : {}),
        avatar: structuredClone(emp.avatar),
        deskProps: emp.deskProps.map(p => ({ ...p })),
        studioId: emp.retired ? null : (studio?.id ?? null),
        ...(emp.preset ? { preset: emp.preset } : {}),
        retired: Boolean(emp.retired),
        ...(emp.config ? { config: structuredClone(emp.config) } : {}),
        ...(emp.inheritedPermissionMode ? { inheritedPermissionMode: emp.inheritedPermissionMode } : {}),
        ...(emp.workerConfig ? { workerConfig: structuredClone(emp.workerConfig) } : {}),
        ...(emp.chatAutoArchiveDays !== undefined && { chatAutoArchiveDays: emp.chatAutoArchiveDays }),
        ...(emp.lookAround ? { lookAround: { ...emp.lookAround } } : {}),
        ...(emp.config?.agentType ? { agentType: emp.config.agentType } : {}),
        ...(emp.config !== undefined ? { modelId: emp.config.modelId } : {}),
        stats: { ...emp.stats },
        soulBytes: nb.soulBytes,
        ...rosterFields(emp),
        memoryBytes: nb.memoryBytes,
        ...(nb.soulSha ? { soulSha: nb.soulSha } : {}),
        ...(nb.memorySha ? { memorySha: nb.memorySha } : {})
      }
    })
  }

  public getSecretaryEntry(extra?: {
    soulBytes?: number
    memoryBytes?: number
    soulSha?: string
    memorySha?: string
    busyThreads?: number
  }): SecretaryEntry {
    const sec = this.requireState().secretary
    return {
      id: SECRETARY_ID,
      name: sec.name,
      title: sec.title,
      presetId: sec.presetId,
      persona: sec.persona && { ...sec.persona },
      avatar: structuredClone(sec.avatar),
      config: sec.config ?? null,
      soulBytes: extra?.soulBytes ?? 0,
      memoryBytes: extra?.memoryBytes ?? 0,
      ...(extra?.soulSha ? { soulSha: extra.soulSha } : {}),
      ...(extra?.memorySha ? { memorySha: extra.memorySha } : {}),
      busyThreads: extra?.busyThreads ?? 0
    }
  }

  private hireDraft(input: PeopleHireInput): EmployeeProfile {
    const preset = input.preset ? COMPANY_PRESETS.find(p => p.id === input.preset) : undefined
    const zh = this.zh()
    const name = (input.name ?? (preset ? (zh ? preset.name.zh : preset.name.en) : '')).trim()
    const title = (
      input.title ?? (preset ? (zh ? preset.title.zh : preset.title.en) : (zh ? 'AI 工程师' : 'AI Engineer'))
    ).trim()
    const purpose = (input.purpose ?? (preset ? (zh ? preset.purpose.zh : preset.purpose.en) : '')).trim()

    if (!name || name.length > 24 || !title || title.length > 24 || purpose.length > 1000) {
      throw uiError('profile', new Error(this.msg('请检查员工姓名、职位和职责长度。', 'Check employee name, title, and purpose length.')))
    }
    if (
      redactSecretsInText(name) !== name ||
      redactSecretsInText(title) !== title ||
      redactSecretsInText(purpose) !== purpose
    ) {
      throw uiError('employeeSecret', new Error(this.msg('员工资料包含敏感信息。', 'Employee details contain sensitive values.')))
    }

    let avatar: AvatarSpec = preset ? structuredClone(preset.avatar) : structuredClone(DEFAULT_EMPLOYEE_AVATAR)
    if (input.avatar !== undefined) {
      const checked = validateAvatar(input.avatar)
      if (!checked.ok) throw appearanceError(checked.error)
      avatar = checked.avatar
    }

    let deskProps: DeskProp[] = preset ? preset.deskProps.map(p => ({ ...p })) : []
    if (input.deskProps !== undefined) {
      const checked = validateDeskProps(input.deskProps, { maxProps: MAX_DESK_PROPS })
      if (!checked.ok) throw appearanceError(checked.error)
      deskProps = checked.props
    }

    let config: EmployeeConfig | undefined
    if (input.config !== undefined && input.config !== null) {
      if (!isValidEmployeeConfig(input.config)) throw uiError('employeeSettings', new Error(this.msg('请检查员工设置。', 'Invalid employee configuration.')))
      config = this.deps.validateConfig ? this.deps.validateConfig(input.config) : structuredClone(input.config)
    }

    if (input.inheritedPermissionMode !== undefined && !VALID_PERMISSION_MODES.has(input.inheritedPermissionMode)) {
      throw uiError('permission', new Error(this.msg('请检查员工执行权限。', 'Invalid employee permission mode.')))
    }
    const cardId = input.cardId?.trim()
    return {
      schemaVersion: COMPANY_SCHEMA,
      botId: randomUUID(),
      name,
      title,
      ...(purpose ? { purpose } : {}),
      ...(preset ? { preset: preset.id } : {}),
      ...(input.quick && { awaitingProfile: 'full' as const }),
      ...(input.persona && { persona: employeePersonaSchema.parse(input.persona) }),
      avatar,
      deskProps,
      ...(config ? { config } : input.inheritedPermissionMode ? { inheritedPermissionMode: input.inheritedPermissionMode } : {}),
      hiredAt: this.now(),
      ...(cardId ? { hiredByCardId: cardId } : {}),
      stats: { praised: 0, revised: 0, delivered: 0 },
      ...newProfileFields()
    }
  }

  // Keep config outside the people lock, just like applying a new layout.
  // The optional design turn must finish before either lock is taken.
  private withStudioLock<T>(placement: StudioPlacement | undefined,
    work: (save: (state: PeopleState) => Promise<void>) => Promise<T>) {
    const save = async (state: PeopleState) => {
      if (placement) return placement.save(state.rooms, () => this.commit(state))
      await checkSpace(state.rooms, this.store)
      await this.commit(state)
    }
    const run = () => this.withLock(() => work(save))
    return placement ? placement.withLock(run) : run()
  }

  public async hire(
    input: PeopleHireInput,
    design?: (draft: EmployeeProfile) => Promise<{
      line: string
      apply: (profile: EmployeeProfile) => { ok: true; profile: EmployeeProfile } | { ok: false; error: string }
    }>,
    placement?: StudioPlacement
  ): Promise<{
    botId: string
    profile: EmployeeProfile
    created: boolean
    studioId: RoomId
    line?: string
  }> {
    await this.ensureLoaded()
    // Never hold the registry lock across a model turn or publish a half-designed hire.
    const draft = design ? this.hireDraft(input) : undefined
    const proposal = draft && design ? await design(draft) : undefined
    return this.withStudioLock(placement, async save => {
      const current = this.requireState()
      const cardId = input.cardId?.trim() || undefined
      if (cardId) {
        const existing = current.employees.find(e => e.hiredByCardId === cardId)
        if (existing) {
          const studio = current.rooms.find(r => r.kind === 'studio' && r.botId === existing.botId)
          return {
            botId: existing.botId,
            profile: structuredClone(existing),
            created: false,
            studioId: studio?.id ?? existing.lastStudioId ?? ''
          }
        }
      }

      let profile = draft ?? this.hireDraft(input)
      if (input.quick && (profile.name === current.secretary.name || current.employees.some(e => e.name === profile.name))) {
        throw uiError('duplicateName', new Error(this.msg('已有人使用这个名字，请换一位。', 'Name already in use. Choose another candidate.')))
      }
      if (proposal) {
        const applied = proposal.apply(profile)
        if (!applied.ok) throw new Error(applied.error)
        profile = applied.profile
      }
      const { botId } = profile
      const next = structuredClone(current)
      const { studioId } = allocateStudio(next.rooms, botId, undefined, profile.hiredAt)
      profile.lastStudioId = studioId
      next.employees.push(profile)
      await save(next)
      return { botId, profile: structuredClone(profile), created: true, studioId, ...(proposal && { line: proposal.line }) }
    })
  }

  public async completeQuickHire(botId: string, profile: {
    title: string; purpose: string; persona: NonNullable<EmployeeProfile['persona']>
  }): Promise<boolean> {
    const title = profile.title?.trim() ?? ''
    if (!title || title.length > 24 || redactSecretsInText(title) !== title) {
      throw uiError('employeeData', new Error(this.msg('员工职位无效。', 'Invalid employee title.')))
    }
    const persona = employeePersonaSchema.parse(profile.persona)
    await this.ensureLoaded()
    return this.withBotLifecycleLock(botId, () =>
      this.withLock(async () => {
        const next = structuredClone(this.requireState())
        const employee = next.employees.find(e => e.botId === botId)
        if (!employee?.awaitingProfile || employee.retired || employee.persona) return false
        if (employee.awaitingProfile === 'full') employee.title = title
        if (!employee.purpose && typeof profile.purpose === 'string') employee.purpose = profile.purpose
        employee.persona = persona
        delete employee.awaitingProfile
        await this.commit(next)
        return true
      })
    )
  }

  public async retire(
    botId: string,
    hasActiveConversation: (botId: string) => boolean,
    afterRetire?: () => Promise<void>
  ): Promise<{ botId: string; studioId: RoomId | null }> {
    if (botId === SECRETARY_ID) {
      throw uiError('chief', new Error(this.msg('首席秘书不可辞退。', 'The chief secretary cannot be retired.')))
    }
    await this.ensureLoaded()
    return this.withBotLifecycleLock(botId, async () => {
      const retired = await this.withLock(async () => {
        const current = this.requireState()
        const idx = current.employees.findIndex(e => e.botId === botId)
        if (idx < 0) throw uiError('employeeMissing', new Error(this.msg('找不到该员工。', 'Employee not found.')))
        if (current.employees[idx]!.retired) {
          return { botId, studioId: null }
        }
        if (hasActiveConversation(botId)) {
          throw uiError('busy', new Error(this.msg('请先结束该员工的对话或处理待确认请求，再办理离任。', 'Finish the employee conversation or pending prompts before retirement.')))
        }

        const next = structuredClone(current)
        const emp = next.employees[idx]!
        const { studioId } = vacateStudio(next.rooms, botId)
        emp.retired = this.now()
        if (studioId) emp.lastStudioId = studioId
        await this.commit(next)
        return { botId, studioId }
      })
      if (afterRetire) await afterRetire()
      return retired
    })
  }

  public async rehire(botId: string, placement?: StudioPlacement): Promise<{ botId: string; studioId: RoomId }> {
    await this.ensureLoaded()
    return this.withBotLifecycleLock(botId, () =>
      this.withStudioLock(placement, async save => {
        const current = this.requireState()
        const idx = current.employees.findIndex(e => e.botId === botId)
        if (idx < 0) throw uiError('employeeMissing', new Error(this.msg('找不到该员工。', 'Employee not found.')))

        const next = structuredClone(current)
        const emp = next.employees[idx]!
        delete emp.retired
        const { studioId } = allocateStudio(next.rooms, botId, emp.lastStudioId, this.now())
        emp.lastStudioId = studioId
        await save(next)
        return { botId, studioId }
      })
    )
  }

  public async updateSecretaryProfile(
    patch: Partial<Pick<SecretaryProfile, 'name' | 'title' | 'config' | 'avatar' | 'presetId' | 'persona'>>
  ): Promise<SecretaryProfile> {
    await this.ensureLoaded()
    return this.withLock(async () => {
      const current = this.requireState()
      const next = structuredClone(current)
      const sec = next.secretary

      if (patch.name !== undefined) {
        const name = patch.name.trim()
        if (!name || name.length > 24 || redactSecretsInText(name) !== name) {
          throw uiError('secretaryName', new Error(this.msg('请检查秘书姓名长度和敏感信息。', 'Check secretary name length and sensitive content.')))
        }
        sec.name = name
      }
      if (patch.title !== undefined) {
        const title = patch.title.trim()
        if (!title || title.length > 24 || redactSecretsInText(title) !== title) {
          throw uiError('secretaryJob', new Error(this.msg('请检查秘书职位长度和敏感信息。', 'Check secretary title length and sensitive content.')))
        }
        sec.title = title
      }
      if (patch.avatar !== undefined) {
        const checked = validateAvatar(patch.avatar)
        if (!checked.ok) throw appearanceError(checked.error)
        sec.avatar = checked.avatar
      }
      if (patch.presetId !== undefined) {
        if (sec.presetId !== null) throw uiError('selected', new Error(this.msg('已选择秘书，不能再次选择。', 'A secretary has already been selected.')))
        sec.presetId = patch.presetId
      }
      if (patch.persona !== undefined) sec.persona = employeePersonaSchema.parse(patch.persona)
      if (patch.config !== undefined) {
        sec.config =
          patch.config === null
            ? null
            : this.deps.validateSelection
              ? this.deps.validateSelection(patch.config)
              : structuredClone(patch.config)
      }

      await this.commit(next)
      return structuredClone(sec)
    })
  }

  public async setRoom(roomId: string, patch: Pick<RoomSlot, 'lighting'|'curtains'>) {
    if (patch.lighting !== undefined && !isValidRoomLighting(patch.lighting)) {
      throw uiError('roomData', new Error(this.msg('房间亮度必须在 0 到 1 之间。', 'Room lighting must be a finite number between 0 and 1.')))
    }
    if (patch.curtains !== undefined && !isValidRoomCurtains(patch.curtains)) {
      throw uiError('roomData', new Error(this.msg('窗帘状态只能为 open 或 closed。', 'Room curtains must be "open" or "closed".')))
    }
    if (patch.lighting === undefined && patch.curtains === undefined) {
      throw uiError('roomData', new Error(this.msg('请指定要调整的房间属性。', 'Specify lighting or curtains to update.')))
    }
    await this.ensureLoaded()
    return this.withLock(async () => {
      const next = structuredClone(this.requireState())
      const room = next.rooms.find(r => r.id === roomId && r.status === 'active' && r.kind !== 'reception')
      if (!room) throw uiError('room', new Error('房间不存在或未启用。'))
      if (patch.lighting !== undefined) room.lighting = patch.lighting
      if (patch.curtains !== undefined) room.curtains = patch.curtains
      await this.commit(next)
    })
  }
}
