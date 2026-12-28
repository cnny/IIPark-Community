import { getLanguage, subscribeLanguage, t } from './i18n.js'
import { actionError, errorText, ipcError, resultError } from './useLocalizedError.js'
import { applyEditionEvent } from './editionEvents.js'
import type { SkillLibraryAction, SkillLibrarySnapshot } from '../../shared/skill-library.js'
import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { isCustomAgentKind } from '@iipark/protocol'
import { hasLocalAccountStatus, isDedicatedProvider } from '../../shared/agents.js'
import { cliInstalled, jobBusy, type ProviderAction, type ProviderJob } from './providerAccess.js'
import { mergeMeetings } from './logic.js'
import type {
  ActorState,
  CompanyCommand,
  CompanyCommandResult,
  CompanyRuntimeSnapshot,
  CompanyStreamEvent,
  Meeting,
  Pulse,
  RobotState,
  RobotTraceResult,
  SoulPatchEvent,
  TaskDetail
} from '../../shared/company.js'
import type { PromptSelection } from '../../shared/employees.js'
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

// ─── Central Reactive Store ───────────────────────────────────────────────

export class IIParkStore {
  readonly spaceKey: string
  seq = -1
  epoch = 0
  private errorText: string | (() => string) = ''
  get error() { return errorText(this.errorText) }

  snapshot: CompanyRuntimeSnapshot | null = null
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
  destination: IIParkDestination | undefined = undefined
  secretaryReplies: ReadonlyMap<string, { id: string; unread: boolean }> = new Map()

  private listeners = new Set<Listener>()
  private events = new Set<(event: CompanyStreamEvent) => void>()
  private api: IIParkDesktopApi | null = null
  private soulTimer: ReturnType<typeof setTimeout> | null = null
  private connected = false
  private loadingSnapshot = false
  private pendingEvents: CompanyStreamEvent[] = []
  private stopStream: (() => void) | null = null

  constructor(spaceKey = 'personal') {
    this.spaceKey = spaceKey
  }

  get ready(): boolean {
    return this.snapshot !== null && this.hud !== undefined
  }

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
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
  private trackSecretaryReply({ thread, message }: Extract<CompanyStreamEvent, { type: 'secretary' }>) {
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

  showSoulToast(event: SoulPatchEvent, autoHideMs = 6500) {
    if (this.soulTimer) clearTimeout(this.soulTimer)
    this.soulToast = event
    this.notify()
    if (autoHideMs > 0) {
      this.soulTimer = setTimeout(() => {
        if (this.soulToast?.id === event.id) {
          this.soulToast = null
          this.notify()
        }
      }, autoHideMs)
    }
  }

  dismissSoulToast() {
    if (this.soulTimer) {
      clearTimeout(this.soulTimer)
      this.soulTimer = null
    }
    if (!this.soulToast) return
    this.soulToast = null
    this.notify()
  }

  async undoSoulToast(): Promise<void> {
    const toast = this.soulToast
    if (!toast) return
    if (this.soulTimer) clearTimeout(this.soulTimer)
    await this.command({
      action: 'undo_note',
      botId: toast.botId,
      patchId: toast.id,
      target: toast.target
    })
    if (this.soulToast?.id === toast.id) this.dismissSoulToast()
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
    for (const event of this.pendingEvents) {
      if (event.type === 'secretary' && event.seq > this.seq && event.seq <= seq) this.trackSecretaryReply(event)
    }
    const live = new Set(hud.threads.map(t => t.id))
    this.secretaryReplies = new Map([...this.secretaryReplies].filter(([id]) => live.has(id)))
    this.syncFrame(snapshot)
    this.hud = { ...hud }
    this.snapshot = { ...snapshot, actors: [...actors], robots: [...robots] }
    this.seq = seq
    this.epoch++
    this.errorText = ''
    this.notify()
  }

  /**
   * Applies an incremental stream event. Returns `false` when a seq gap is detected
   * so the transport triggers a clean snapshot resync.
   */
  accept(e: CompanyStreamEvent): boolean {
    if (e.spaceKey !== this.spaceKey || e.seq <= this.seq) return true
    const h = this.hud
    if (!h || !this.snapshot || e.seq !== this.seq + 1) return false

    this.seq = e.seq
    const soundEnabled = h.config.ui.soundEnabled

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
        if (e.config) nextHud.config = e.config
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
        nextHud.recentSoul = [
          e.event,
          ...nextHud.recentSoul.filter((item) => item.id !== e.event.id)
        ].slice(0, 8)
        if (e.event.status === 'applied') {
          this.showSoulToast(e.event)
          playIIParkCue('soul', soundEnabled)
        } else if (e.event.status === 'undone' && this.soulToast?.id === e.event.id) {
          this.dismissSoulToast()
        }
        break
      }
      case 'secretary': {
        this.trackSecretaryReply(e)
        const remaining = nextHud.threads.filter((t) => t.id !== e.thread.id)
        nextHud.threads = e.thread.archived
          ? remaining
          : [e.thread, ...remaining]
        break
      }
    }

    applyEditionEvent(nextHud, e)
    this.hud = nextHud
    this.snapshot = {
      spaceKey: this.spaceKey,
      seq: this.seq,
      at: Date.now(),
      actors: [...this.actors.values()],
      robots: [...this.robots.values()],
      ...nextHud
    }

    this.events.forEach((fn) => fn(e))
    this.notify()
    return true
  }

  // ─── Connection Lifecycle ────────────────────────────────────────────────

  connect(api: IIParkDesktopApi): () => void {
    this.api = api
    this.connected = true
    this.pendingEvents = []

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
      if (
        this.loadingSnapshot ||
        !this.ready ||
        this.pendingEvents.length > 0 ||
        !this.accept(event)
      ) {
        this.pendingEvents.push(event)
        void this.refresh()
      }
    })

    void this.bootstrap()

    return () => {
      this.connected = false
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
    const api = this.requireApi()
    this.loadingSnapshot = true
    try {
      let previous = -1
      do {
        const snapshot = await api.company.snapshot(this.spaceKey)
        if (!this.connected) return
        if (
          snapshot.spaceKey !== this.spaceKey ||
          snapshot.seq < this.seq ||
          snapshot.seq === previous
        ) {
          this.fail(() => t('app.sync') + ' · ' + t('common.failed'))
          return
        }
        previous = snapshot.seq
        this.restore(snapshot)
        const gap = this.pendingEvents.findIndex((ev) => !this.accept(ev))
        this.pendingEvents = gap < 0 ? [] : this.pendingEvents.slice(gap)
      } while (this.pendingEvents.length > 0)
    } catch (err) {
      if (this.connected) {
        this.fail(err instanceof Error ? err : String(err))
      }
    } finally {
      this.loadingSnapshot = false
    }
  }

  // ─── Company & Employee Commands ─────────────────────────────────────────

  command = async (input: CompanyCommand): Promise<CompanyCommandResult> => {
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
  children
}: {
  store: IIParkStore
  children: ReactNode
}) {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.iipark?.company) {
      store.fail(() => t('app.bridge'))
      return
    }
    return store.connect(window.iipark)
  }, [store])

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
