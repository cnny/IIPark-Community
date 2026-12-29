import { getLanguage, subscribeLanguage, t } from './i18n.js'
import { actionError, errorText, ipcError, resultError } from './useLocalizedError.js'
import { applyEditionEvent, cloneEditionHud } from './editionEvents.js'
import type { SkillLibraryAction, SkillLibrarySnapshot } from '../../shared/skill-library.js'
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { isCustomAgentKind } from '@iipark/protocol/agents'
import { hasLocalAccountStatus, isDedicatedProvider } from '../../shared/agents.js'
import { cliInstalled, jobBusy, type ProviderAction, type ProviderJob } from './providerAccess.js'
import { mergeMeetings } from './logic.js'
import type {
  ActorState,
  AgentModelSelection,
  CompanyCommand,
  CompanyCommandResult,
  CompanyRuntimeSnapshot,
  CompanyStreamEvent,
  Meeting,
  Pulse,
  RobotState,
  RobotTraceResult,
  RosterEntry,
  SecretaryMessage,
  SoulPatchEvent,
  TaskDetail
} from '../../shared/company.js'
import { employeeHireSettings, employeeModelSelection, type PromptSelection } from '../../shared/employees.js'
import { IIPARK_IPC, type DesktopUpdateState, type IIParkAppInfo, type IIParkDesktopApi } from '../../shared/iipark-api.js'
import type {
  AgentAccountMutationResult,
  AgentAccountsState,
  AgentKind,
  AgentModelCatalog,
  AiProviderStatus,
  AppSettings,
  CreateProjectInput,
  GetModelCatalogOptions,
  ListAgentAccountsOptions,
  ListProvidersOptions,
  LocalAttachment,
  PermissionMode,
  Project,
  QuotaSummaryState,
  RefreshQuotaOptions,
  SelectAgentAccountInput,
  UpdateAppSettingsPatch,
  UpdateProjectPatch
} from '../../shared/types.js'

export type IIParkHud = Omit<
  CompanyRuntimeSnapshot,
  'actors' | 'robots' | 'seq' | 'spaceKey' | 'at'
>

export interface IIParkDestination {
  botId: string
  taskId?: string
  line?: string | (() => string)
}

/** Immediate display only. Cache ipcError(err) for UI that outlives the current locale. */
export function ipcMessage(err: unknown): string {
  return errorText(ipcError(err))
}

export type IIParkCueKind = 'approve' | 'revise' | 'soul' | 'knock' | 'hire' | 'send'

type Listener = () => void

// ─── WebAudio Subtle Sound Cues (Zero External Assets) ────────────────────

let sharedAudioCtx: AudioContext | null = null

export function playIIParkCue(kind: IIParkCueKind, enabled = true): void {
  if (!enabled || typeof window === 'undefined') return
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return
  try {
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor()
    const ctx = sharedAudioCtx
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {})
    }
    const now = ctx.currentTime
    const notes: Record<IIParkCueKind, Array<[number, number, number, OscillatorType]>> = {
      approve: [
        [523.25, 0, 0.09, 'triangle'],
        [659.25, 0.07, 0.1, 'triangle'],
        [783.99, 0.14, 0.16, 'sine']
      ],
      revise: [
        [349.23, 0, 0.11, 'sine'],
        [293.66, 0.09, 0.14, 'sine']
      ],
      soul: [
        [880, 0, 0.08, 'sine'],
        [1318.5, 0.07, 0.18, 'sine']
      ],
      knock: [
        [240, 0, 0.05, 'triangle'],
        [320, 0.07, 0.06, 'triangle']
      ],
      hire: [
        [440, 0, 0.08, 'triangle'],
        [554.37, 0.07, 0.09, 'triangle'],
        [659.25, 0.14, 0.12, 'triangle'],
        [880, 0.21, 0.18, 'sine']
      ],
      send: [[600, 0, 0.045, 'sine']]
    }
    for (const [freq, offset, dur, type] of notes[kind]) {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = type
      osc.frequency.setValueAtTime(freq, now + offset)
      gain.gain.setValueAtTime(0.0001, now + offset)
      gain.gain.exponentialRampToValueAtTime(0.06, now + offset + 0.012)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur)
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.start(now + offset)
      osc.stop(now + offset + dur + 0.02)
    }
  } catch {
    // Ignore autoplay/device failures cleanly
  }
}

export const MAX_PENDING_EVENTS = 512
export const MAX_RESYNC_PASSES = 4
export const RESYNC_BACKOFF_BASE_MS = 500
export const RESYNC_BACKOFF_MAX_MS = 10_000
export const MAX_SOUL_TOAST_QUEUE = 32
const MAX_SEEN_SOUL_KEYS = 512
const DEFAULT_SOUL_TOAST_MS = 6500

function soulEventKey(event: Pick<SoulPatchEvent, 'id' | 'status' | 'at'>): string {
  return `${event.id}:${event.status}:${event.at}`
}

// ─── Central Reactive Store ───────────────────────────────────────────────

export class IIParkStore {
  readonly spaceKey: string
  seq = -1
  epoch = 0
  private errorText: string | (() => string) = ''
  get error() { return errorText(this.errorText) }

  private _snapshot: CompanyRuntimeSnapshot | null = null
  private _snapshotDirty = false
  private _snapshotAt = 0
  hud: IIParkHud | undefined = undefined

  // High-frequency mutable rendering buffers read directly by the Canvas loop
  actors = new Map<string, ActorState>()
  robots = new Map<string, RobotState>()
  pulses: Array<Pulse & { at: number }> = []

  // Desktop-wide metadata & provider state
  appInfo: IIParkAppInfo | null = null
  desktopUpdate?: DesktopUpdateState
  projects: Project[] = []
  library?: SkillLibrarySnapshot
  private libraryFailure: string | (() => string) = ''
  get libraryError() { return errorText(this.libraryFailure) }
  private libraryRequest = 0
  providers: AiProviderStatus[] = []
  providerJob?: ProviderJob
  private providerRequest = 0
  private catalogRequest = 0
  catalog: Partial<Record<AgentKind, AgentModelCatalog>> = {}
  accounts: AgentAccountsState | null = null
  quota: QuotaSummaryState | null = null
  settings: AppSettings | null = null

  // Transient UI state
  soulToast: SoulPatchEvent | null = null
  private soulToastQueue: Array<{ event: SoulPatchEvent; autoHideMs: number }> = []
  private soulToastAutoHideMs = 0
  private soulToastPaused = false
  private soulToastUndoingId: string | null = null
  private seenSoulKeys = new Set<string>()
  private hasSoulBaseline = false
  destination: IIParkDestination | undefined = undefined
  readonly secretaryProgress = new Map<string, SecretaryMessage>()
  secretaryReplies: ReadonlyMap<string, { id: string; unread: boolean }> = new Map()
  savingEmployeeId: string | null = null

  private listeners = new Set<Listener>()
  private secretaryProgressListeners = new Set<Listener>()
  private events = new Set<(event: CompanyStreamEvent) => void>()
  private api: IIParkDesktopApi | null = null
  private soulTimer: ReturnType<typeof setTimeout> | null = null
  private connected = false
  private loadingSnapshot = false
  private pendingEvents: CompanyStreamEvent[] = []
  private pendingSecretaryReplies: Array<{
    seq: number
    thread: { id: string; archived?: boolean }
    message?: Pick<SecretaryMessage, 'id' | 'role'>
  }> = []
  private pendingSoulEvents: Array<{ seq: number; event: SoulPatchEvent }> = []
  private observedSeq = -1
  private resyncPending = false
  private resyncFailures = 0
  private nextResyncAt = 0
  private resyncTimer: ReturnType<typeof setTimeout> | null = null
  private stopStream: (() => void) | null = null

  constructor(spaceKey = 'personal') {
    this.spaceKey = spaceKey
  }

  get snapshot(): CompanyRuntimeSnapshot | null {
    if (!this._snapshotDirty) return this._snapshot
    if (!this.hud) return null
    this._snapshot = {
      spaceKey: this.spaceKey,
      seq: this.seq,
      at: this._snapshotAt || Date.now(),
      actors: [...this.actors.values()],
      robots: [...this.robots.values()],
      ...this.hud
    }
    this._snapshotDirty = false
    return this._snapshot
  }

  set snapshot(value: CompanyRuntimeSnapshot | null) {
    this._snapshot = value
    this._snapshotDirty = false
    this._snapshotAt = value?.at ?? 0
  }

  get ready(): boolean {
    return (this._snapshot !== null || this._snapshotDirty) && this.hud !== undefined
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  subscribeSecretaryProgress = (fn: Listener): (() => void) => {
    this.secretaryProgressListeners.add(fn)
    return () => {
      this.secretaryProgressListeners.delete(fn)
    }
  }

  onEvent = (fn: (event: CompanyStreamEvent) => void): (() => void) => {
    this.events.add(fn)
    return () => {
      this.events.delete(fn)
    }
  }

  private notify() {
    for (const fn of this.listeners) fn()
  }

  private notifySecretaryProgress() {
    for (const fn of this.secretaryProgressListeners) fn()
  }

  private requireApi(): IIParkDesktopApi {
    const api = this.api ?? (typeof window !== 'undefined' ? window.iipark : null)
    if (!api) throw actionError(tr => tr('app.bridge'))
    this.api = api
    return api
  }

  fail(message: Error | string | (() => string)) {
    this.errorText = typeof message === 'function' ? message : ipcError(message)
    this.notify()
  }

  visit(botId: string, taskId?: string, line?: IIParkDestination['line']) {
    this.destination = { botId, taskId, line }
    this.notify()
  }

  clearDestination() {
    if (!this.destination) return
    this.destination = undefined
    this.notify()
  }

  // A committed reply can arrive while the turn is still pending. The later
  // idle event has no message, and may arrive after the reply was viewed.
  private trackSecretaryReply({ thread, message }: {
    thread: { id: string; archived?: boolean }
    message?: Pick<SecretaryMessage, 'id' | 'role'>
  }) {
    if (thread.archived) {
      const replies = new Map(this.secretaryReplies)
      replies.delete(thread.id)
      this.secretaryReplies = replies
    } else if (message?.role === 'secretary' && this.secretaryReplies.get(thread.id)?.id !== message.id) {
      this.secretaryReplies = new Map(this.secretaryReplies).set(thread.id, { id: message.id, unread: true })
    }
  }

  markSecretaryReplyRead(threadId: string, id: string) {
    const reply = this.secretaryReplies.get(threadId)
    if (!reply?.unread || reply.id !== id) return
    this.secretaryReplies = new Map(this.secretaryReplies).set(threadId, { id, unread: false })
    this.notify()
  }

  get soulToastPendingCount(): number {
    return this.soulToastQueue.length
  }

  private recordSeenSoul(event: Pick<SoulPatchEvent, 'id' | 'status' | 'at'>) {
    const key = soulEventKey(event)
    if (this.seenSoulKeys.has(key)) return
    this.seenSoulKeys.add(key)
    if (this.seenSoulKeys.size > MAX_SEEN_SOUL_KEYS) {
      const oldest = this.seenSoulKeys.values().next().value
      if (oldest !== undefined) this.seenSoulKeys.delete(oldest)
    }
  }

  private startSoulTimer(eventId: string, autoHideMs: number) {
    if (this.soulTimer) {
      clearTimeout(this.soulTimer)
      this.soulTimer = null
    }
    if (autoHideMs > 0 && !this.soulToastPaused && this.soulToastUndoingId !== eventId) {
      this.soulTimer = setTimeout(() => {
        if (this.soulToast?.id === eventId) {
          this.dismissSoulToast(eventId)
        }
      }, autoHideMs)
    }
  }

  private ensureSoulToastTimer() {
    if (
      !this.soulToast ||
      this.soulTimer !== null ||
      this.soulToastPaused ||
      this.soulToastUndoingId === this.soulToast.id ||
      this.soulToastAutoHideMs <= 0
    ) {
      return
    }
    this.startSoulTimer(this.soulToast.id, this.soulToastAutoHideMs)
  }

  pauseSoulToastTimer() {
    this.soulToastPaused = true
    if (this.soulTimer) {
      clearTimeout(this.soulTimer)
      this.soulTimer = null
    }
  }

  resumeSoulToastTimer() {
    if (!this.soulToastPaused) return
    this.soulToastPaused = false
    this.ensureSoulToastTimer()
  }

  private activateSoulToast(event: SoulPatchEvent, autoHideMs: number) {
    this.soulToast = event
    this.soulToastAutoHideMs = autoHideMs
    this.startSoulTimer(event.id, autoHideMs)
  }

  private enqueueSoulToast(event: SoulPatchEvent, autoHideMs = DEFAULT_SOUL_TOAST_MS): boolean {
    this.recordSeenSoul(event)
    if (this.soulToast?.id === event.id || this.soulToastQueue.some((item) => item.event.id === event.id)) {
      return false
    }
    if (!this.soulToast) {
      this.activateSoulToast(event, autoHideMs)
      return true
    }
    if (this.soulToastQueue.length >= MAX_SOUL_TOAST_QUEUE) {
      this.soulToastQueue.shift()
    }
    this.soulToastQueue.push({ event, autoHideMs })
    return true
  }

  private removeSoulToast(id?: string): boolean {
    if (id !== undefined) {
      const before = this.soulToastQueue.length
      this.soulToastQueue = this.soulToastQueue.filter((item) => item.event.id !== id)
      const removedQueued = this.soulToastQueue.length !== before
      if (this.soulToast?.id !== id) return removedQueued
    }
    if (this.soulTimer) {
      clearTimeout(this.soulTimer)
      this.soulTimer = null
    }
    if (!this.soulToast && this.soulToastQueue.length === 0) return false
    const removedId = this.soulToast?.id ?? null
    if (removedId && this.soulToastUndoingId === removedId) {
      this.soulToastUndoingId = null
    }
    const next = this.soulToastQueue.shift()
    if (next) {
      this.activateSoulToast(next.event, next.autoHideMs)
    } else {
      this.soulToast = null
      this.soulToastAutoHideMs = 0
      this.soulToastPaused = false
    }
    return true
  }

  showSoulToast(event: SoulPatchEvent, autoHideMs = DEFAULT_SOUL_TOAST_MS) {
    if (this.enqueueSoulToast(event, autoHideMs)) {
      this.notify()
    }
  }

  dismissSoulToast(expectedId?: string) {
    if (expectedId !== undefined && this.soulToast?.id !== expectedId) return
    if (this.removeSoulToast(expectedId)) {
      this.notify()
    }
  }

  async undoSoulToast(expectedId?: string): Promise<void> {
    const toast = this.soulToast
    if (!toast) return
    if (expectedId !== undefined && toast.id !== expectedId) return
    if (this.soulToastUndoingId === toast.id) return
    const autoHideMs = this.soulToastAutoHideMs
    this.soulToastUndoingId = toast.id
    if (this.soulTimer) {
      clearTimeout(this.soulTimer)
      this.soulTimer = null
    }
    try {
      await this.command({
        action: 'undo_note',
        botId: toast.botId,
        patchId: toast.id,
        target: toast.target,
        ...(toast.topic ? { topic: toast.topic } : {})
      })
      if (this.soulToastUndoingId === toast.id) this.soulToastUndoingId = null
      if (this.soulToast?.id === toast.id) this.dismissSoulToast(toast.id)
    } catch (err) {
      if (this.soulToastUndoingId === toast.id) this.soulToastUndoingId = null
      if (this.soulToast?.id === toast.id && autoHideMs > 0) {
        this.ensureSoulToastTimer()
      }
      throw err
    }
  }

  syncFrame(snapshot: NonNullable<CompanyCommandResult['frame']>) {
    if (snapshot.spaceKey !== this.spaceKey || snapshot.seq < this.seq) return
    this.actors = new Map(snapshot.actors.map((a) => [a.botId, a]))
    this.robots = new Map(snapshot.robots.map((r) => [r.id, r]))
  }

  restore(snapshot: CompanyRuntimeSnapshot) {
    if (snapshot.spaceKey !== this.spaceKey || snapshot.seq < this.seq) return
    const { actors, robots, seq, spaceKey, at, ...hud } = snapshot
    hud.meetings = mergeMeetings(hud.meetings ?? [])
    // A resync can absorb live events before accept() sees them. Never infer
    // replies from historical text, timestamps or pending state in a snapshot.
    if (this.pendingSecretaryReplies.length > 0) {
      const absorbed = this.pendingSecretaryReplies
        .filter((entry) => entry.seq > this.seq && entry.seq <= seq)
        .sort((a, b) => a.seq - b.seq)
      for (const entry of absorbed) this.trackSecretaryReply(entry)
      this.pendingSecretaryReplies = this.pendingSecretaryReplies.filter((entry) => entry.seq > seq)
    }

    // Reconcile soul events absorbed by this snapshot without re-toasting cold-start history.
    const absorbedSoul = this.pendingSoulEvents
      .filter((entry) => entry.seq > this.seq && entry.seq <= seq)
      .sort((a, b) => a.seq - b.seq)
      .map((entry) => entry.event)
    this.pendingSoulEvents = this.pendingSoulEvents.filter((entry) => entry.seq > seq)

    const recentChronological = [...(hud.recentSoul ?? [])].reverse()
    const absorbedKeys = new Set(absorbedSoul.map(soulEventKey))
    if (!this.hasSoulBaseline) {
      // Cold start: seed baseline from historical snapshot entries so they do not pop on boot.
      for (const item of recentChronological) {
        if (!absorbedKeys.has(soulEventKey(item))) this.recordSeenSoul(item)
      }
      this.hasSoulBaseline = true
    }

    const candidates: SoulPatchEvent[] = []
    for (const item of absorbedSoul) {
      if (!this.seenSoulKeys.has(soulEventKey(item))) candidates.push(item)
    }
    for (const item of recentChronological) {
      const key = soulEventKey(item)
      if (!this.seenSoulKeys.has(key) && !absorbedKeys.has(key)) candidates.push(item)
    }
    const undoneIds = new Set(candidates.filter((item) => item.status === 'undone').map((item) => item.id))
    let queuedApplied = false
    for (const item of candidates) {
      this.recordSeenSoul(item)
      if (item.status === 'undone') {
        this.removeSoulToast(item.id)
      } else if (item.status === 'applied' && !undoneIds.has(item.id)) {
        if (this.enqueueSoulToast(item)) queuedApplied = true
      }
    }
    if (queuedApplied) playIIParkCue('soul', hud.config.ui.soundEnabled)
    this.ensureSoulToastTimer()

    this.secretaryProgress.clear()
    for (const thread of hud.threads) {
      if (thread.pending && thread.progress) this.secretaryProgress.set(thread.id, thread.progress)
    }
    const live = new Set(hud.threads.map(t => t.id))
    this.secretaryReplies = new Map([...this.secretaryReplies].filter(([id]) => live.has(id)))
    this.syncFrame(snapshot)
    this.hud = cloneEditionHud(hud)
    this._snapshot = null
    this._snapshotDirty = true
    this._snapshotAt = at
    this.seq = seq
    if (seq > this.observedSeq) this.observedSeq = seq
    this.epoch++
    this.errorText = ''
    this.notifySecretaryProgress()
    this.notify()
  }

  /**
   * Applies an incremental stream event. Returns `false` when a seq gap is detected
   * so the transport triggers a clean snapshot resync.
   */
  accept(e: CompanyStreamEvent): boolean {
    if (e.spaceKey !== this.spaceKey || e.seq <= this.seq) return true
    const h = this.hud
    if (!h || !this.ready || e.seq !== this.seq + 1) return false

    this.seq = e.seq
    if (e.seq > this.observedSeq) this.observedSeq = e.seq
    if (this.pendingSecretaryReplies.length > 0) {
      this.pendingSecretaryReplies = this.pendingSecretaryReplies.filter((entry) => entry.seq > this.seq)
    }
    if (this.pendingSoulEvents.length > 0) {
      this.pendingSoulEvents = this.pendingSoulEvents.filter((entry) => entry.seq > this.seq)
    }
    const soundEnabled = h.config.ui.soundEnabled

    // Live blocks are full replacements. Keep the summary stable and notify only
    // dedicated secretary-progress subscribers so chunks never evaluate the full store tree.
    if (e.type === 'secretary' && e.progress) {
      this.secretaryProgress.set(e.thread.id, e.progress)
      this.events.forEach(fn => fn(e))
      this.notifySecretaryProgress()
      return true
    }

    if (e.type === 'frame') {
      e.actors?.forEach((a) => this.actors.set(a.botId, a))
      e.robots?.forEach((r) => this.robots.set(r.id, r))
      e.gone?.forEach((id) => this.robots.delete(id))
      if (e.pulses?.length) {
        const now = performance.now()
        for (const pulse of e.pulses) {
          this.pulses.push({ ...pulse, at: now })
        }
        if (this.pulses.length > 48) {
          this.pulses = this.pulses.slice(-48)
        }
      }
      this.events.forEach((fn) => fn(e))
      return true
    }

    const nextHud: IIParkHud = { ...h }

    switch (e.type) {
      case 'tasks': {
        if (e.recentCompleted) nextHud.recentCompleted = e.recentCompleted
        if (e.tasks.length || e.goneTasks?.length) {
          const map = new Map(nextHud.tasks.map((t) => [t.taskId, t]))
          e.tasks.forEach((t) => map.set(t.taskId, t))
          e.goneTasks?.forEach(id => map.delete(id))
          nextHud.tasks = [...map.values()]
        }
        break
      }
      case 'queue': {
        const prevCount = nextHud.queue.reduce((acc, q) => acc + q.count, 0)
        const nextCount = e.queue.reduce((acc, q) => acc + q.count, 0)
        nextHud.queue = e.queue
        nextHud.capacity = e.capacity
        if (nextCount > prevCount) playIIParkCue('knock', soundEnabled)
        break
      }
      case 'roster': {
        const prevProjIds = nextHud.projects.map((p) => p.id).join(',')
        nextHud.roster = e.roster
        nextHud.layout = e.layout
        if (e.config) nextHud.config = e.configPartial ? { ...h.config, ...e.config } : e.config
        if (e.projects) nextHud.projects = e.projects
        if (e.secretary) nextHud.secretary = e.secretary
        const activeIds = new Set(nextHud.roster.filter((r) => !r.retired).map((r) => r.botId))
        for (const id of this.actors.keys()) {
          if (id !== nextHud.secretary.id && !activeIds.has(id)) {
            this.actors.delete(id)
          }
        }
        if (e.projects && e.projects.map((p) => p.id).join(',') !== prevProjIds) {
          void this.refreshProjects()
        }
        break
      }
      case 'meeting': {
        // Full summaries are authoritative, including absent lastMentions on a new turn.
        nextHud.meetings = mergeMeetings(h.meetings, e.meeting)
        break
      }
      case 'soul': {
        this.recordSeenSoul(e.event)
        nextHud.recentSoul = [
          e.event,
          ...nextHud.recentSoul.filter((item) => item.id !== e.event.id)
        ].slice(0, 8)
        if (e.event.status === 'applied') {
          this.enqueueSoulToast(e.event)
          playIIParkCue('soul', soundEnabled)
        } else if (e.event.status === 'undone') {
          this.removeSoulToast(e.event.id)
        }
        break
      }
      case 'secretary': {
        let progressCleared = false
        if (!e.thread.pending || e.thread.archived || e.message?.id === this.secretaryProgress.get(e.thread.id)?.id) {
          progressCleared = this.secretaryProgress.delete(e.thread.id)
        }
        this.trackSecretaryReply(e)
        const remaining = nextHud.threads.filter((t) => t.id !== e.thread.id)
        nextHud.threads = e.thread.archived
          ? remaining
          : [e.thread, ...remaining]
        if (progressCleared) this.notifySecretaryProgress()
        break
      }
      case 'suggestions': {
        nextHud.suggestions = e.suggestions
        break
      }
      case 'pr_watches': {
        nextHud.prWatches = e.prWatches
        break
      }
    }

    applyEditionEvent(nextHud, e)
    this.hud = nextHud
    this._snapshotDirty = true
    this._snapshotAt = Date.now()

    this.events.forEach((fn) => fn(e))
    this.notify()
    return true
  }

  // ─── Connection Lifecycle ────────────────────────────────────────────────

  connect(api: IIParkDesktopApi): () => void {
    this.api = api
    this.connected = true
    this.pendingEvents = []
    this.pendingSecretaryReplies = []
    this.pendingSoulEvents = []
    this.observedSeq = this.seq
    this.resyncPending = false
    this.resyncFailures = 0
    this.nextResyncAt = 0
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer)
      this.resyncTimer = null
    }

    this.stopStream?.()
    let awaitingUpdate = true
    const receiveUpdate = (state: DesktopUpdateState) => {
      awaitingUpdate = false
      this.desktopUpdate = state
      this.notify()
    }
    const stopUpdates = api.updates?.onChange(receiveUpdate)
    void api.updates?.status().then(state => {
      if (awaitingUpdate) receiveUpdate(state)
    }).catch(() => {})
    const stopLanguage = subscribeLanguage(() => {
      if (this.settings && this.settings.language !== getLanguage().preference) {
        this.settings = this.withLanguage(this.settings)
      } else if (typeof this.errorText !== 'function' && typeof this.libraryFailure !== 'function') return
      // A system locale change can leave the preference unchanged, including during startup.
      this.notify()
    })
    const stopAccounts = api.providers.onAccounts?.(state => this.updateAccounts(state))
    const stopProviders = api.providers.onProviderUpdate?.(update => {
      if ('providers' in update) this.mergeProviders(update.providers)
      else this.mergeCatalog(update.catalog)
      this.notify()
    })
    const stopQuota = api.providers.onQuota?.(state => {
      this.quota = state
      this.notify()
    })
    this.stopStream = api.company.onEvent((event) => {
      if (!this.connected || event.spaceKey !== this.spaceKey || event.seq <= this.seq) return
      if (event.seq > this.observedSeq) this.observedSeq = event.seq
      if (
        this.loadingSnapshot ||
        !this.ready ||
        this.pendingEvents.length > 0 ||
        !this.accept(event)
      ) {
        this.enqueuePendingEvent(event)
        this.resyncPending = true
        this.scheduleRefresh()
      }
    })

    this.ensureSoulToastTimer()
    void this.bootstrap()

    return () => {
      this.connected = false
      this.pendingEvents = []
      this.pendingSecretaryReplies = []
      this.pendingSoulEvents = []
      this.observedSeq = this.seq
      this.resyncPending = false
      this.resyncFailures = 0
      this.nextResyncAt = 0
      if (this.resyncTimer) {
        clearTimeout(this.resyncTimer)
        this.resyncTimer = null
      }
      awaitingUpdate = false
      stopUpdates?.()
      stopLanguage()
      stopAccounts?.()
      stopProviders?.()
      stopQuota?.()
      this.stopStream?.()
      this.stopStream = null
      if (this.soulTimer) {
        clearTimeout(this.soulTimer)
        this.soulTimer = null
      }
    }
  }

  private recordPendingSecretaryReply(event: CompanyStreamEvent) {
    if (event.type !== 'secretary' || event.progress) return
    if (!event.thread.archived && event.message?.role !== 'secretary') return
    if (this.pendingSecretaryReplies.some((entry) => entry.seq === event.seq)) return
    if (this.pendingSecretaryReplies.length >= MAX_PENDING_EVENTS) {
      this.pendingSecretaryReplies = this.pendingSecretaryReplies.filter((entry) => entry.seq > this.seq)
      if (this.pendingSecretaryReplies.length >= MAX_PENDING_EVENTS) {
        this.pendingSecretaryReplies = this.pendingSecretaryReplies.slice(-(MAX_PENDING_EVENTS - 1))
      }
    }
    this.pendingSecretaryReplies.push({
      seq: event.seq,
      thread: { id: event.thread.id, archived: event.thread.archived },
      message: event.message ? { id: event.message.id, role: event.message.role } : undefined
    })
  }

  private recordPendingSoulEvent(event: CompanyStreamEvent) {
    if (event.type !== 'soul') return
    if (event.event.status !== 'applied' && event.event.status !== 'undone') return
    if (this.pendingSoulEvents.some((entry) => entry.seq === event.seq)) return
    if (this.pendingSoulEvents.length >= MAX_PENDING_EVENTS) {
      this.pendingSoulEvents = this.pendingSoulEvents.filter((entry) => entry.seq > this.seq)
      if (this.pendingSoulEvents.length >= MAX_PENDING_EVENTS) {
        this.pendingSoulEvents = this.pendingSoulEvents.slice(-(MAX_PENDING_EVENTS - 1))
      }
    }
    this.pendingSoulEvents.push({ seq: event.seq, event: event.event })
  }

  private enqueuePendingEvent(event: CompanyStreamEvent) {
    this.recordPendingSecretaryReply(event)
    this.recordPendingSoulEvent(event)
    if (this.pendingEvents.length >= MAX_PENDING_EVENTS) {
      this.pendingEvents = this.pendingEvents.filter((ev) => ev.seq > this.seq)
      if (this.pendingEvents.length >= MAX_PENDING_EVENTS) {
        this.pendingEvents = this.pendingEvents.slice(-(MAX_PENDING_EVENTS - 1))
      }
    }
    this.pendingEvents.push(event)
  }

  private recordResyncFailure() {
    this.resyncFailures = Math.min(this.resyncFailures + 1, 16)
    const delay = Math.min(
      RESYNC_BACKOFF_MAX_MS,
      RESYNC_BACKOFF_BASE_MS * Math.pow(2, this.resyncFailures - 1)
    )
    this.nextResyncAt = Date.now() + delay
  }

  private scheduleRefresh() {
    if (!this.connected || this.loadingSnapshot) return
    const delay = Math.max(0, this.nextResyncAt - Date.now())
    if (delay === 0) {
      void this.refresh()
      return
    }
    if (!this.resyncTimer) {
      this.resyncTimer = setTimeout(() => {
        this.resyncTimer = null
        if (this.connected && !this.loadingSnapshot) void this.refresh()
      }, delay)
    }
  }

  private async bootstrap() {
    await Promise.allSettled([
      this.refresh(),
      this.refreshAppInfo(),
      this.refreshProjects(),
      this.refreshSettings(),
      this.refreshProviders(),
      this.refreshCatalog(),
      this.refreshAccounts(),
      this.refreshQuota()
    ])
  }

  refresh = async (): Promise<void> => {
    if (!this.connected || this.loadingSnapshot) return
    if (this.resyncTimer) {
      clearTimeout(this.resyncTimer)
      this.resyncTimer = null
    }
    const api = this.requireApi()
    this.loadingSnapshot = true
    let succeeded = false
    try {
      let previous = -1
      let passes = 0
      do {
        const snapshot = await api.company.snapshot(this.spaceKey)
        if (!this.connected) {
          this.pendingEvents = []
          return
        }
        if (
          snapshot.spaceKey !== this.spaceKey ||
          snapshot.seq < this.seq ||
          snapshot.seq === previous ||
          (snapshot.seq <= this.seq &&
            ((this.pendingEvents.length > 0 && passes > 0) ||
              (this.pendingEvents.length === 0 && this.seq < this.observedSeq)))
        ) {
          this.pendingEvents = []
          this.resyncPending = true
          this.recordResyncFailure()
          this.fail(() => t('app.sync') + ' · ' + t('common.failed'))
          return
        }
        previous = snapshot.seq
        this.restore(snapshot)
        const queued = this.pendingEvents
        this.pendingEvents = []
        let gap = -1
        for (let i = 0; i < queued.length; i++) {
          if (!this.accept(queued[i]!)) {
            gap = i
            break
          }
        }
        if (gap >= 0) {
          const remainder = queued.slice(gap)
          for (const ev of remainder) this.enqueuePendingEvent(ev)
        }
        passes++
      } while ((this.pendingEvents.length > 0 || this.seq < this.observedSeq) && passes < MAX_RESYNC_PASSES)

      if (this.pendingEvents.length > 0 || this.seq < this.observedSeq) {
        this.pendingEvents = []
        this.resyncPending = true
        this.recordResyncFailure()
        this.fail(() => t('app.sync') + ' · ' + t('common.failed'))
        return
      }

      succeeded = true
      this.resyncPending = false
      this.resyncFailures = 0
      this.nextResyncAt = 0
    } catch (err) {
      this.pendingEvents = []
      if (this.connected) {
        this.resyncPending = true
        this.recordResyncFailure()
        this.fail(err instanceof Error ? err : String(err))
      }
    } finally {
      this.loadingSnapshot = false
      if (this.connected && (this.resyncPending || (succeeded && this.pendingEvents.length > 0))) {
        this.scheduleRefresh()
      }
    }
  }

  // ─── Company & Employee Commands ─────────────────────────────────────────

  command = async (input: CompanyCommand): Promise<CompanyCommandResult> => {
    // Never queue a confirmation behind a save that could still fail.
    if (input.action === 'secretary_confirm' && this.savingEmployeeId) throw actionError(tr => tr('common.saving'))
    const api = this.requireApi()
    try {
      return await api.company.command({ ...input, spaceKey: this.spaceKey })
    } catch (err) {
      if (err instanceof Error) {
        const prefix = `Error invoking remote method '${IIPARK_IPC.COMPANY_COMMAND}': Error: `
        if (err.message.startsWith(prefix)) throw new Error(err.message.slice(prefix.length))
      }
      throw err
    }
  }

  // Keep the write lock across dialog closes. An assignment reads the employee at dispatch time.
  async saveEmployeeDefaults(member: RosterEntry, model: AgentModelSelection | null, options?: {
    permission: PermissionMode
    worker: AgentModelSelection | null
    days: number
  }) {
    if (this.savingEmployeeId) throw actionError(tr => tr('common.saving'))
    this.savingEmployeeId = member.botId
    this.notify()
    try {
      const roster = this.hud?.roster
      const result = await this.command({
        action: 'set_employee_defaults', botId: member.botId,
        ...(options
          ? { ...employeeHireSettings(model, options.permission), workerConfig: options.worker, chatAutoArchiveDays: options.days }
          : { model: model && employeeModelSelection(model) })
      })
      // Normally the roster event arrives first. Recover a missed event without guessing the saved config.
      if (result.ok && !result.errors?.length && roster && this.hud?.roster === roster) await this.refresh()
      return result
    } finally {
      this.savingEmployeeId = null
      this.notify()
    }
  }

  private async meetingCommand(input: Extract<CompanyCommand, { action: `meeting_${string}` }>) {
    const result = await this.command(input)
    if (!result.meeting) throw new Error(result.errors?.join(' · ') || t('app.meeting') + ' · ' + t('common.unavailable'))
    return result.meeting
  }

  meetingCreate = (input: Omit<Extract<CompanyCommand, { action: 'meeting_create' }>, 'action'>) =>
    this.meetingCommand({ action: 'meeting_create', ...input })

  meetingGet = (meetingId: string, options?: Omit<Extract<CompanyCommand, { action: 'meeting_get' }>, 'action' | 'meetingId'>): Promise<Meeting> =>
    this.meetingCommand({ ...options, action: 'meeting_get', meetingId })

  meetingSend = (meetingId: string, text: string, mentionIds?: string[], attachments?: LocalAttachment[], selection?: PromptSelection) =>
    this.meetingCommand({ action: 'meeting_send', meetingId, text, mentionIds, attachments, ...selection })

  meetingPause = (meetingId: string) =>
    this.meetingCommand({ action: 'meeting_pause', meetingId })

  meetingResume = (meetingId: string, speakerId?: string) =>
    this.meetingCommand({ action: 'meeting_resume', meetingId, speakerId })

  meetingParticipants = (meetingId: string, changes: { add?: string[]; remove?: string[] }) =>
    this.meetingCommand({ action: 'meeting_participants', meetingId, ...changes })

  meetingConclude = (meetingId: string, prompt?: string) =>
    this.meetingCommand({ action: 'meeting_conclude', meetingId, prompt })

  meetingDispatch = (meetingId: string, itemIds: string[],
    edits?: Extract<CompanyCommand, { action: 'meeting_dispatch' }>['edits']) => {
    // The service treats an empty list as "all". Never send an empty selection.
    if (!itemIds.length) throw new Error(t('app.selectActions'))
    return this.meetingCommand({ action: 'meeting_dispatch', meetingId, itemIds, edits })
  }

  meetingArchive = (meetingId: string) =>
    this.meetingCommand({ action: 'meeting_archive', meetingId })

  taskDetail = async (taskId: string): Promise<TaskDetail> => {
    return this.requireApi().company.taskDetail(this.spaceKey, taskId)
  }

  robotTrace = async (taskId: string, robotId: string): Promise<RobotTraceResult> => {
    return this.requireApi().company.robotTrace(this.spaceKey, taskId, robotId)
  }

  setPresence = async (visible: boolean): Promise<void> => {
    const { frame } = await this.command({ action: 'presence', visible })
    if (frame) this.syncFrame(frame)
  }

  // ─── App, Projects, Providers, Accounts, Quota & Settings ────────────────

  refreshAppInfo = async (): Promise<IIParkAppInfo | null> => {
    try {
      this.appInfo = await this.requireApi().app.info()
      this.notify()
      return this.appInfo
    } catch {
      return this.appInfo
    }
  }

  refreshLibrary = async (action?: SkillLibraryAction) => {
    const request = ++this.libraryRequest
    try {
      const api = this.requireApi().skills
      const snapshot = action ? await api.change(this.spaceKey, action) : await api.list(this.spaceKey)
      // A folder picker can return focus to the app before the import has finished.
      if (!action && request !== this.libraryRequest) return
      if (action) this.libraryRequest++
      this.library = snapshot
      this.libraryFailure = ''
    } catch (err) {
      if (action) throw err
      if (request !== this.libraryRequest) return
      this.libraryFailure = ipcError(err)
    }
    this.notify()
  }

  refreshProjects = async (): Promise<Project[]> => {
    try {
      this.projects = await this.requireApi().projects.list(this.spaceKey)
      this.notify()
      return this.projects
    } catch {
      return this.projects
    }
  }

  createProject = async (input: CreateProjectInput): Promise<Project> => {
    const created = await this.requireApi().projects.create({
      ...input,
      spaceKey: input.spaceKey ?? this.spaceKey
    })
    await Promise.allSettled([this.refreshProjects(), this.refresh()])
    return created
  }

  updateProject = async (id: string, patch: UpdateProjectPatch): Promise<Project | null> => {
    const updated = await this.requireApi().projects.update(id, patch)
    await Promise.allSettled([this.refreshProjects(), this.refresh()])
    return updated
  }

  deleteProject = async (id: string): Promise<{ ok: boolean }> => {
    const res = await this.requireApi().projects.delete(id)
    await Promise.allSettled([this.refreshProjects(), this.refresh()])
    return res
  }

  // Slow provider/settings responses can predate a different window's switch.
  private withLanguage(settings: AppSettings): AppSettings {
    const { preference, revision } = getLanguage()
    return revision < 0 || preference === settings.language ? settings : { ...settings, language: preference }
  }

  refreshSettings = async (): Promise<AppSettings | null> => {
    try {
      const previous = this.settings
      const settings = await this.requireApi().settings.get()
      if (previous !== this.settings) return this.settings
      this.settings = this.withLanguage(settings)
      this.notify()
      return this.settings
    } catch {
      return this.settings
    }
  }

  updateSettings = async (patch: UpdateAppSettingsPatch): Promise<AppSettings> => {
    const next = await this.requireApi().settings.update(patch)
    this.settings = this.withLanguage(next)
    this.notify()
    return next
  }

  private mergeProviders(rows: AiProviderStatus[], target?: AgentKind) {
    this.providers = rows.map(row => {
      const old = this.providers.find(p => p.id === row.id)
      if (!old) return row
      if (target === row.id) {
        if (row.checkedAt && old.checkedAt > row.checkedAt) return { ...old, enabled: false }
        return row
      }
      if (jobBusy(this.providerJob) && this.providerJob?.kind === row.id) return old
      return old.checkedAt && (!row.checkedAt || old.checkedAt >= row.checkedAt) ? old : row
    })
  }

  refreshProviders = async (opts?: ListProvidersOptions): Promise<AiProviderStatus[] | null> => {
    try {
      const request = ++this.providerRequest
      const previous = this.providers
      const providers = await this.requireApi().providers.list(opts)
      if (request === this.providerRequest && this.providers === previous) {
        this.mergeProviders(providers)
        this.notify()
      }
      return this.providers
    } catch {
      return null
    }
  }

  private async refreshEnabledAuth(provider: AiProviderStatus) {
    const kind = provider.id
    const local = hasLocalAccountStatus(kind)
    if (!local && (!isDedicatedProvider(kind) || provider.authStatus !== 'unknown')) return
    const activeAccount = () => {
      const snapshot = this.accounts?.providers[kind]
      if (!snapshot?.supported || snapshot.loadError) return
      return snapshot.accounts.find(account => account.id === snapshot.activeAccountId && !account.needsSignIn)
    }
    const active = activeAccount()
    if (local ? active && !active.local : !active) return

    const rows = await this.requireApi().providers.list({ agentType: kind, refresh: true, probeAuth: true })
    const checked = rows.find(row => row.id === kind)
    // A local status check can discover or remove the native account. Never
    // overwrite a newer provider row or a switch to a managed account.
    const current = activeAccount()
    if (!checked?.enabled || !cliInstalled(checked) || checked.checkedAt < provider.checkedAt ||
        !provider.enabled || !this.providers.includes(provider) ||
        (local ? current && !current.local : current?.id !== active?.id)) return
    this.providers = this.providers.map(row => row === provider ? checked : row)
    this.notify()
  }

  private mergeCatalog(rows: typeof this.catalog) {
    const next = { ...rows }
    for (const id of Object.keys(rows) as AgentKind[]) {
      const old = this.catalog[id]
      if (old && old.fetchedAt > (rows[id]?.fetchedAt ?? '')) next[id] = old
    }
    this.catalog = next
  }

  refreshCatalog = async (
    opts?: GetModelCatalogOptions
  ): Promise<Partial<Record<AgentKind, AgentModelCatalog>> | null> => {
    try {
      const request = ++this.catalogRequest
      const previous = this.catalog
      const catalog = await this.requireApi().providers.catalog(opts)
      if (request === this.catalogRequest && this.catalog === previous) {
        this.mergeCatalog(catalog)
        this.notify()
      }
      return this.catalog
    } catch {
      return null
    }
  }

  private accountsUpdatedAt?: AgentAccountsState['updatedAt']
  updateAccounts(state: AgentAccountsState) {
    if (this.accountsUpdatedAt && state.updatedAt < this.accountsUpdatedAt) return
    this.accountsUpdatedAt = state.updatedAt
    this.accounts = state
    this.notify()
  }

  private accountRequest = 0
  refreshAccounts = async (opts?: ListAgentAccountsOptions): Promise<AgentAccountsState | null> => {
    const request = ++this.accountRequest
    const previous = this.accounts
    try {
      const state = await this.requireApi().providers.accounts(opts)
      if (request === this.accountRequest) this.updateAccounts(state)
      return this.accounts
    } catch {
      if (request === this.accountRequest && previous === this.accounts) {
        this.accounts = null
        this.notify()
      }
      return null
    }
  }

  selectAccount = async (input: SelectAgentAccountInput): Promise<AgentAccountMutationResult> => {
    const res = await this.requireApi().providers.selectAccount(input)
    this.updateAccounts(res.state)
    return res
  }

  // The store survives SettingsModal unmounts. Never replay a confirmation on retry.
  toggleProvider = async (
    kind: AgentKind, action: ProviderAction, isOpen: () => boolean, path?: string
  ) => {
    if (jobBusy(this.providerJob)) return
    const enabled = action !== 'disable'
    const expiredCheck = Symbol('expired provider check')
    let retryPath = path
    const report = (phase: ProviderJob['phase'], message: string | (() => string)) => {
      this.providerJob = { kind, action, phase, retryPath,
        get message() { return errorText(message) }
      }
      this.notify()
    }
    report('checking', () => enabled ? 'CLI · ' + t('common.checking') : t('providers.disable') + '…')
    ++this.providerRequest
    let unsubscribe: (() => void) | undefined
    try {
      const api = this.requireApi().providers
      if (path !== undefined) {
        if (isCustomAgentKind(kind)) {
          const agents = this.settings?.customAcpAgents
          if (!agents?.[kind] || !path) return report('error', () => t('settings.fields'))
          await this.updateSettings({ customAcpAgents: { ...agents, [kind]: { ...agents[kind], command: path } } })
        } else {
          await this.updateSettings({ agentBinaryOverrides: { [kind]: path || null } })
        }
        retryPath = undefined
      }
      const toggle = async (request = false) => {
        const previous = this.settings
        const result = request ? await api.toggle(kind, true, { requestInstall: true }) : await api.toggle(kind, enabled)
        ++this.providerRequest
        this.settings = previous === this.settings || !this.settings ? this.withLanguage(result.settings) : {
          ...this.settings, enabledAgents: { ...this.settings.enabledAgents, [kind]: result.settings.enabledAgents[kind] }
        }
        const snapshot = result.providers.map(p => p.id === kind && enabled &&
          (result.cancelled || result.error || result.installPlan || !cliInstalled(p) || !result.settings.enabledAgents[kind])
          ? { ...p, enabled: false } : p)
        const received = snapshot.find(p => p.id === kind)
        const existing = this.providers.find(p => p.id === kind)
        this.mergeProviders(snapshot, kind)
        if (received?.checkedAt && existing && existing.checkedAt > received.checkedAt) {
          throw expiredCheck
        }
        this.notify()
        return result
      }
      let result = await toggle()
      if (result.cancelled) return report('cancelled', () => t('providers.install') + ' · ' + t('common.cancelled') + ' · ' + t('providers.disabled'))
      const plan = result.installPlan
      if (plan?.manualReason) return report('manual', resultError(plan.manualReason, plan.mainNotice))
      if (result.error) return report('error', resultError(result.error, result.mainNotice))
      if (enabled && plan) {
        const provider = result.providers.find(p => p.id === kind)
        if (!provider || provider.cliState !== 'missing' || isCustomAgentKind(kind) || !plan.source || !plan.target) {
          return report('manual', () => t('settings.manualHint'))
        }
        if (!isOpen()) return report('cancelled', () => t('providers.install') + ' · ' + t('common.cancelled') + ' · ' + t('providers.disabled'))
        report('waiting', () => t('providers.confirmInstall'))
        unsubscribe = api.onInstallProgress(({ agentType, phase }) => {
          if (agentType === kind && this.providerJob?.phase !== 'verifying') {
            report(phase, () => phase === 'installing' ? t('providers.install') + '…' : t('providers.recheck'))
          }
        })
        result = await toggle(true)
        if (result.cancelled) return report('cancelled', () => t('providers.install') + ' · ' + t('common.cancelled') + ' · ' + t('providers.disabled'))
        const nextPlan = result.installPlan
        if (nextPlan?.manualReason) return report('manual', resultError(nextPlan.manualReason, nextPlan.mainNotice))
        if (result.error) return report('error', resultError(result.error, result.mainNotice))
      }
      const current = this.providers.find(p => p.id === kind)
      if (!current || current.enabled !== enabled || enabled && !cliInstalled(current)) {
        const failure = resultError(current?.cliError, current?.cliNotice)
        if (failure) return report('error', failure)
        if (enabled && plan) return report('error', () => t('providers.recheckFailed'))
        return report('error', () => t(enabled ? 'providers.checkEnable' : 'providers.disable') + ' · ' + t('common.failed'))
      }
      report('success', () => enabled ? (plan ? t('providers.install') + ' · ' : '') + t('providers.checkEnable') + ' · ' + t('common.done') : t('providers.disabled'))
      if (enabled) {
        void this.refreshCatalog({ agentType: kind, refresh: true })
        void this.refreshEnabledAuth(current).catch(() => undefined)
      }
    } catch (error) {
      report('error', error === expiredCheck ? () => t('providers.expiredCheck') : error instanceof Error ? ipcError(error) : () => t('common.failed') + ' · ' + t('common.retry'))
    } finally {
      unsubscribe?.()
    }
  }

  refreshQuota = async (opts?: RefreshQuotaOptions): Promise<QuotaSummaryState | null> => {
    try {
      const previous = this.quota
      const state = opts
        ? await this.requireApi().providers.refreshQuota(opts)
        : await this.requireApi().providers.quota()
      // A pushed snapshot (including an account reset) supersedes an earlier read.
      if (this.quota === previous) {
        this.quota = state
        this.notify()
      }
      return this.quota
    } catch {
      return null
    }
  }
}

// ─── React Provider & Hooks ───────────────────────────────────────────────

const IIParkStoreContext = createContext<IIParkStore | null>(null)

export function IIParkProvider({
  store,
  connect = true,
  children
}: {
  store: IIParkStore
  connect?: boolean
  children: ReactNode
}) {
  useEffect(() => {
    if (!connect) return
    if (typeof window === 'undefined' || !window.iipark?.company) {
      store.fail(() => t('app.bridge'))
      return
    }
    return store.connect(window.iipark)
  }, [store, connect])

  return createElement(IIParkStoreContext.Provider, { value: store }, children)
}

export function useIIParkStore(): IIParkStore {
  const store = useContext(IIParkStoreContext)
  if (!store) {
    throw new Error('useIIParkStore must be used inside <IIParkProvider>')
  }
  return store
}

export function useIIParkState<T>(selector: (store: IIParkStore) => T): T {
  const store = useIIParkStore()
  return useSyncExternalStore(store.subscribe, () => selector(store), () => selector(store))
}

export function useHud<K extends keyof IIParkHud>(key: K): IIParkHud[K] {
  const store = useIIParkStore()
  return useSyncExternalStore(store.subscribe, () => store.hud![key])
}

export function useHudSlice<K extends keyof IIParkHud>(key: K): IIParkHud[K] | undefined {
  const store = useIIParkStore()
  return useSyncExternalStore(store.subscribe, () => store.hud?.[key])
}

export function useSecretaryProgress(threadId: string | null | undefined): SecretaryMessage | undefined {
  const store = useIIParkStore()
  return useSyncExternalStore(
    store.subscribeSecretaryProgress,
    () => threadId ? store.secretaryProgress.get(threadId) : undefined,
    () => threadId ? store.secretaryProgress.get(threadId) : undefined
  )
}
