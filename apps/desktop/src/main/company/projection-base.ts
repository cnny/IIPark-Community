import { matchesToolPreview, renderToolTitle, type ToolTitleNotice } from '../../shared/main-display.js'
import { isDeliveryState } from '../../shared/employees.js'
import { redactSecretsInText } from '@iipark/protocol'
import {
  SECRETARY_ID,
  type ActorActivity,
  type ActorState,
  type CompanyCapacity,
  type CompanyConfig,
  type CompanyLayout,
  type CompanyProjectEntry,
  type CompanyStreamEvent,
  type EmployeeSuggestion,
  type EscalationItem,
  type EscalationTone,
  type MeetingMessage,
  type MeetingSummary,
  type PrWatchSummary,
  type Pulse,
  type RobotState,
  type RosterEntry,
  type SecretaryCard,
  type SecretaryEntry,
  type SecretaryMessage,
  type SecretaryThreadSummary,
  type SoulPatchEvent,
  type TaskDetail,
  type TaskSummary
} from '../../shared/company.js'
import {
  RATE_LIMIT_RE,
  activityForTool,
  classifyTool
} from '../../shared/company-logic.js'
import type { AgentStreamEvent, LocalSession } from '../../shared/types.js'
import { botConversations, collectChatRobots, subagentRobotState } from './robot-trace.js'
import { chatSummary, pendingChatPrompts } from './task-detail.js'

const FRAME_COALESCE_MS = 150
const RECENT_COMPLETED_WINDOW_MS = 24 * 60 * 60 * 1000
const MAX_RECENT_COMPLETED_PER_BOT = 5
const LIVE_RING_LIMIT = 20
const ACTIVITY_PRIORITY: Record<ActorActivity, number> = {
  knocking: 100,
  blocked: 90,
  rate_limited: 88,
  typing: 75,
  terminal: 74,
  reading: 73,
  browsing: 72,
  talking: 71,
  thinking: 70,
  reviewing: 65,
  planning: 64,
  queued: 50,
  waiting_reply: 40,
  paused: 30,
  reflecting: 20,
  idle: 0
}

const TONE_PRIORITY: Record<EscalationTone, number> = {
  red: 3,
  gold: 2,
  green: 1
}

function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function parseRetryAt(error: string, now: number): number {
  const m = /(\d+)\s*(?:s|sec|secs|second|seconds|秒)/i.exec(error)
  const seconds = m ? Math.max(5, Math.min(3600, Number(m[1]))) : 60
  return now + seconds * 1000
}

function taskPriorityScore(task: TaskSummary): number {
  const base = ACTIVITY_PRIORITY[task.activity] * 10
  const toneBonus = task.tone ? TONE_PRIORITY[task.tone] : 0
  return base + toneBonus
}

function isLiveRobot(state: RobotState['state']): boolean {
  return state === 'queued' || state === 'running' || state === 'asking'
}

function shallowEqualJson(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a == null || b == null || typeof a !== typeof b) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function sameCapacity(a: CompanyCapacity, b: CompanyCapacity): boolean {
  return (
    a.jobs.used === b.jobs.used &&
    a.jobs.max === b.jobs.max &&
    a.workers.used === b.workers.used &&
    a.workers.max === b.workers.max
  )
}

function sameActor(a: ActorState, b: ActorState): boolean {
  return (
    a.botId === b.botId &&
    a.activity === b.activity &&
    a.taskId === b.taskId &&
    a.taskCount === b.taskCount &&
    a.label === b.label &&
    a.tone === b.tone &&
    a.since === b.since &&
    a.retryAt === b.retryAt &&
    a.robotCount === b.robotCount &&
    a.thought === b.thought
  )
}

function sameRobot(a: RobotState, b: RobotState): boolean {
  return (
    a.id === b.id &&
    a.botId === b.botId &&
    a.taskId === b.taskId &&
    a.source === b.source &&
    a.agentType === b.agentType &&
    a.title === b.title &&
    a.state === b.state &&
    a.tool === b.tool &&
    a.readOnly === b.readOnly &&
    a.branch === b.branch &&
    a.workspaceMode === b.workspaceMode &&
    a.since === b.since
  )
}

function sameTaskSummary(a: TaskSummary | undefined, b: TaskSummary): boolean {
  if (!a) return false
  if (
    a.chatSessionId !== b.chatSessionId ||
    a.taskId !== b.taskId ||
    a.botId !== b.botId ||
    a.sessionId !== b.sessionId ||
    a.title !== b.title ||
    a.state !== b.state ||
    a.activity !== b.activity ||
    a.label !== b.label ||
    a.tone !== b.tone ||
    a.since !== b.since ||
    a.updatedAt !== b.updatedAt ||
    a.closedAt !== b.closedAt ||
    a.robotCount !== b.robotCount ||
    a.mounts.length !== b.mounts.length ||
    a.progress?.met !== b.progress?.met ||
    a.progress?.total !== b.progress?.total
  ) {
    return false
  }
  for (let i = 0; i < a.mounts.length; i++) {
    const am = a.mounts[i]!
    const bm = b.mounts[i]!
    if (am.projectId !== bm.projectId || am.access !== bm.access) return false
  }
  if (a.labelNotice !== b.labelNotice && !shallowEqualJson(a.labelNotice, b.labelNotice)) {
    return false
  }
  return true
}

function sameTaskList(a: readonly TaskSummary[], b: readonly TaskSummary[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!sameTaskSummary(a[i], b[i]!)) return false
  }
  return true
}

function sameEscalationItem(a: EscalationItem, b: EscalationItem): boolean {
  if (
    a.id !== b.id ||
    a.source !== b.source ||
    a.sessionId !== b.sessionId ||
    a.chatSessionId !== b.chatSessionId ||
    a.messageId !== b.messageId ||
    a.sessionTitle !== b.sessionTitle ||
    a.promptId !== b.promptId ||
    a.workItemId !== b.workItemId ||
    a.doneMeans !== b.doneMeans ||
    a.anchorMessageId !== b.anchorMessageId ||
    a.deliveryItemVersion !== b.deliveryItemVersion ||
    a.kind !== b.kind ||
    a.tone !== b.tone ||
    a.count !== b.count ||
    a.blockKey !== b.blockKey ||
    a.title !== b.title ||
    a.titleNotice !== b.titleNotice ||
    a.summary !== b.summary ||
    a.summaryNotice !== b.summaryNotice ||
    a.since !== b.since ||
    a.updatedAt !== b.updatedAt ||
    a.botIds.length !== b.botIds.length
  ) {
    return false
  }
  for (let i = 0; i < a.botIds.length; i++) {
    if (a.botIds[i] !== b.botIds[i]) return false
  }
  if (a.prompt !== b.prompt && !shallowEqualJson(a.prompt, b.prompt)) return false
  return true
}

function sameEscalationQueue(a: readonly EscalationItem[], b: readonly EscalationItem[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!sameEscalationItem(a[i]!, b[i]!)) return false
  }
  return true
}

function cloneSummary(t: TaskSummary): TaskSummary {
  return {
    ...t,
    mounts: t.mounts.map(m => ({ ...m })),
    ...(t.labelNotice && { labelNotice: structuredClone(t.labelNotice) }),
    ...(t.progress ? { progress: { ...t.progress } } : {})
  }
}

interface SessionOwner {
  botId: string
  taskId: string
  subagentId?: string
}

interface MicroOverride {
  activity: ActorActivity
  label?: string
  tool?: {
    sessionId: string
    messageId: string
    blockId: string
    subagentId?: string
    notice: ToolTitleNotice
    seenInSnapshot?: boolean
  }
  retryAt?: number
}

function projectedToolNotice(event: Extract<AgentStreamEvent, { type: 'tool_call_started' }>,
  title: string): ToolTitleNotice | undefined {
  const notice = event.titleNotice
  if (!notice || Object.keys(notice).some(key => key !== 'source' && key !== 'parts')) return
  try {
    const { source, parts } = notice
    // Compare the complete original before either projection. A matching
    // prefix alone cannot establish the identity of a long built-in title.
    if (renderToolTitle(source, parts) !== event.title) return
    const preview = { source, parts: structuredClone([...parts]), limit: 80 as const }
    return matchesToolPreview(title, preview) ? preview : undefined
  } catch {
    return
  }
}

function applyMicro(summary: TaskSummary, micro: MicroOverride) {
  summary.activity = micro.activity
  delete summary.labelNotice
  if (!micro.label) return
  summary.label = truncate(micro.label, 40)
  if (micro.tool && matchesToolPreview(summary.label, micro.tool.notice)) summary.labelNotice = micro.tool.notice
  else delete micro.tool
}

// A refreshed session may already have advanced even if the terminal event
// was missed. A snapshot can invalidate an event but never supply its marker.
function supersededTool(branch: readonly LocalSession[], micro: MicroOverride): boolean {
  const tool = micro.tool
  if (!tool) return false
  const session = branch.find(row => row.id === tool.sessionId)
  if (!session) return true
  const reply = session.messages.at(-1)
  if (!reply) return !!tool.seenInSnapshot
  if (reply.id !== tool.messageId || reply.role !== 'assistant') return true
  const blocks = tool.subagentId && tool.subagentId !== session.subagentMeta?.subagentId
    ? reply.subagents?.find(agent => agent.id === tool.subagentId)?.blocks : reply.blocks
  const block = blocks?.find(item => item.id === tool.blockId)
  if (block?.type !== 'tool_call' || block.status !== 'running' ||
      block.title !== renderToolTitle(tool.notice.source, tool.notice.parts) ||
      block.titleNotice?.source !== tool.notice.source || Object.keys(block.titleNotice).length !== 2 ||
      !shallowEqualJson(block.titleNotice.parts, tool.notice.parts)) return true
  tool.seenInSnapshot = true
  return false
}

interface TurnActivity {
  activity: ActorActivity
  thought?: string
  blockKey?: string
}

function thinkingUpdate(
  previous: TurnActivity | undefined,
  event: Extract<AgentStreamEvent, { type: 'thinking_delta' | 'text_delta' }>
): TurnActivity {
  const displayable = event.type === 'thinking_delta' ? event.summary === true : event.commentary === true
  if (!displayable) return { activity: 'thinking' }
  const blockKey = `${event.sessionId}\0${event.messageId}\0${event.subagentId ?? ''}\0${event.type}\0${event.blockId ?? ''}`
  const prefix = previous?.blockKey === blockKey ? previous.thought ?? '' : ''
  const thought = redactSecretsInText(prefix + event.delta)
  return { activity: 'thinking', blockKey, thought: thought.slice(-512) }
}

function thoughtPreview(micro: TurnActivity): string | undefined {
  const text = micro.thought?.replace(/\s+/g, ' ').trim()
  return text && text.length > 160 ? '…' + text.slice(-159) : text || undefined
}

export interface ProjectionOptions {
  onNewRequest?: () => void
  spaceKey: string
  emit: (event: CompanyStreamEvent) => void
  now?: () => number
  frameWindowMs?: number
}

export class CompanyRuntimeProjectionBase {
  protected readonly spaceKey: string
  private readonly onNewRequest?: () => void
  protected readonly emit: (event: CompanyStreamEvent) => void
  private readonly now: () => number
  private readonly frameWindowMs: number

  private seq = 0
  private visible = false
  protected disposed = false

  private sessionOwners = new Map<string, SessionOwner>()
  private subagentSessionOwners = new Map<string, SessionOwner>()
  private microByTask = new Map<string, MicroOverride>()
  // Worker tool calls belong to their own activity trace.
  private employeeTurns = new Map<string, TurnActivity & {
    botId: string; taskId: string; since: number
  }>()
  private liveRings = new Map<string, TaskDetail['live']>()

  private actors = new Map<string, ActorState>()
  private robots = new Map<string, RobotState>()
  private tasks = new Map<string, TaskSummary>()
  private recentCompleted: TaskSummary[] = []
  private chatPrompts = new Map<string, EscalationItem[]>()
  private suggestions: EmployeeSuggestion[] = []
  private prWatches: PrWatchSummary[] = []
  private capacity: CompanyCapacity = {
    jobs: { used: 0, max: null },
    workers: { used: 0, max: null }
  }
  private secretaryBusyThreads = 0

  // Coalesced canvas-only frame buffers (strictly decoupled from business `tasks` events).
  private dirtyActors = new Set<string>()
  private dirtyRobots = new Set<string>()
  private dirtyGone = new Set<string>()
  private pendingNextGone = new Set<string>()
  private pendingPulses: Pulse[] = []
  private frameTimer: ReturnType<typeof setTimeout> | null = null

  constructor(opts: ProjectionOptions) {
    this.spaceKey = opts.spaceKey
    this.emit = opts.emit
    this.onNewRequest = opts.onNewRequest
    this.now = opts.now ?? (() => Date.now())
    this.frameWindowMs = opts.frameWindowMs ?? FRAME_COALESCE_MS

    this.actors.set(SECRETARY_ID, {
      botId: SECRETARY_ID,
      activity: 'idle',
      taskCount: 0,
      label: '',
      since: this.now(),
      robotCount: 0
    })
  }

  public currentSeq(): number {
    return this.seq
  }

  protected nextSeq(): number {
    this.seq += 1
    return this.seq
  }

  // Pure read-only accessors (NEVER mutate state or emit events).
  public getActors(): ActorState[] {
    return Array.from(this.actors.values(), a => this.visibleActor(a))
  }

  public getRobots(): RobotState[] {
    return Array.from(this.robots.values(), r => ({ ...r }))
  }

  public getTasks(): TaskSummary[] {
    return Array.from(this.tasks.values(), cloneSummary)
  }

  public getRecentCompleted(): TaskSummary[] {
    return this.recentCompleted.map(cloneSummary)
  }

  private collectQueueRefs(): EscalationItem[] {
    const chats: EscalationItem[] = []
    for (const list of this.chatPrompts.values()) {
      for (const item of list) chats.push(item)
    }
    chats.sort((a, b) =>
      Number(b.kind === 'approval') - Number(a.kind === 'approval') || a.since.localeCompare(b.since))
    return chats
  }

  public getQueue(): EscalationItem[] {
    return structuredClone(this.collectQueueRefs())
  }

  public getSuggestions(): EmployeeSuggestion[] {
    return this.suggestions.map(s => ({ ...s }))
  }

  public setSuggestions(suggestions: readonly EmployeeSuggestion[], emitEvents = true): void {
    if (this.disposed) return
    const next = suggestions.map(s => ({ ...s }))
    if (shallowEqualJson(this.suggestions, next)) return
    this.suggestions = next
    if (!emitEvents) return
    this.emit({
      type: 'suggestions',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      suggestions: this.getSuggestions()
    })
  }

  public getPrWatches(): PrWatchSummary[] {
    return this.prWatches.map(w => ({ ...w }))
  }

  public setPrWatches(prWatches: readonly PrWatchSummary[], emitEvents = true): void {
    if (this.disposed) return
    const next = prWatches.map(w => ({ ...w }))
    if (shallowEqualJson(this.prWatches, next)) return
    this.prWatches = next
    if (!emitEvents) return
    this.emit({
      type: 'pr_watches',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      prWatches: this.getPrWatches()
    })
  }

  private emitQueue(queueItems?: EscalationItem[]): void {
    this.emit({
      type: 'queue', spaceKey: this.spaceKey, seq: this.nextSeq(),
      queue: structuredClone(queueItems ?? this.collectQueueRefs()), capacity: this.getCapacity()
    })
  }

  /** Read the same pending blocks that the originating conversation answers. */
  private syncChatPrompts(branch: readonly LocalSession[]): boolean {
    const chat = branch[0]!
    const botId = chat.employeeChatBotId!
    const pending = new Map<string, EscalationItem>()
    for (const { session, message, prompt } of pendingChatPrompts(branch)) {
      const promptId = prompt.type === 'approval' ? prompt.approvalId : prompt.questionId
      const id = `chat:${session.id}:${prompt.type}:${promptId}`
      pending.set(id, {
        id, source: 'chat', sessionId: session.id, chatSessionId: chat.id, sessionTitle: session.title,
        promptId, prompt: structuredClone(prompt),
        kind: 'approval', tone: prompt.type === 'approval' ? 'red' : 'gold',
        botIds: [botId], count: 1, title: prompt.title || session.title,
        ...(prompt.title && prompt.titleNotice && { titleNotice: prompt.titleNotice }),
        summary: prompt.type === 'approval' ? prompt.summary : prompt.question,
        ...(prompt.summaryNotice && { summaryNotice: prompt.summaryNotice }),
        since: message.createdAt, updatedAt: message.createdAt
      })
    }
    const hasPrompt = pending.size > 0
    // Only actionable requests and explicit item reports belong in reception.
    // A chat unread counter changes independently, even while workers are still running.
    for (const item of chat.workItems ?? []) {
      const common = {
        source: 'chat' as const, sessionId: chat.id, chatSessionId: chat.id, sessionTitle: chat.title,
        workItemId: item.id, doneMeans: item.doneMeans, botIds: [botId], title: item.title,
        count: 1, summary: item.note ?? '', since: item.updatedAt, updatedAt: item.updatedAt
      }
      if (item.status === 'needs_you') for (const question of item.questions) {
        pending.set(question.questionId, {
          ...common, id: question.questionId, promptId: question.questionId, prompt: structuredClone(question),
          tone: 'gold', kind: 'approval'
        })
      }
      if (item.noticeId && (item.status === 'done' || item.status === 'needs_you')) {
        pending.set(item.noticeId, {
          ...common, id: item.noticeId, anchorMessageId: item.anchorMessageId,
          deliveryItemVersion: item.status === 'done' ? item.version : undefined,
          kind: 'delivered', tone: item.status === 'done' ? 'green' : 'gold'
        })
      }
    }
    if (pending.size) this.chatPrompts.set(chat.id, [...pending.values()])
    return hasPrompt
  }

  public getCapacity(): CompanyCapacity {
    return { jobs: { ...this.capacity.jobs }, workers: { ...this.capacity.workers } }
  }

  public getLiveEvents(taskId: string): TaskDetail['live'] {
    return structuredClone(this.liveRings.get(taskId) ?? [])
  }

  public setPresence(visible: boolean): void {
    if (this.disposed || this.visible === visible) return
    this.visible = visible
    if (!visible) {
      if (this.frameTimer) {
        clearTimeout(this.frameTimer)
        this.frameTimer = null
      }
      this.clearFrameBuffers()
      return
    }
    // Returning to visible canvas: flush stale terminal/orphaned robots cleanly.
    let needFrame = false
    if (this.pendingNextGone.size > 0) {
      for (const id of this.pendingNextGone) {
        this.robots.delete(id)
        this.dirtyGone.add(id)
        needFrame = true
      }
      this.pendingNextGone.clear()
    }
    for (const [id, robot] of this.robots) {
      if (!this.tasks.has(robot.taskId) || !isLiveRobot(robot.state)) {
        this.robots.delete(id)
        this.dirtyGone.add(id)
        needFrame = true
      }
    }
    if (needFrame) this.scheduleFrame()
  }

  public setSecretaryBusyThreads(busyThreads: number): void {
    if (this.secretaryBusyThreads === busyThreads) return
    this.secretaryBusyThreads = busyThreads
    const prev = this.actors.get(SECRETARY_ID)
    const activity: ActorActivity = busyThreads > 0 ? 'thinking' : 'idle'
    this.upsertActor({
      botId: SECRETARY_ID,
      activity,
      taskCount: busyThreads,
      label: '',
      since: prev && prev.activity === activity ? prev.since : this.now(),
      robotCount: 0
    })
  }

  public emitRoster(payload: {
    roster: RosterEntry[]
    layout: CompanyLayout
    config?: CompanyConfig
    configPartial?: boolean
    projects?: CompanyProjectEntry[]
    secretary?: SecretaryEntry
  }): void {
    if (this.disposed) return
    this.emit({
      type: 'roster',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      roster: payload.roster,
      layout: payload.layout,
      ...(payload.config ? { config: payload.config } : {}),
      ...(payload.configPartial ? { configPartial: true } : {}),
      ...(payload.projects !== undefined ? { projects: payload.projects } : {}),
      ...(payload.secretary ? { secretary: payload.secretary } : {})
    })
  }

  public emitSoul(event: SoulPatchEvent): void {
    if (this.disposed) return
    this.emit({
      type: 'soul',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      event
    })
  }

  public emitSecretary(payload: {
    thread: SecretaryThreadSummary
    progress?: SecretaryMessage
    message?: SecretaryMessage
    card?: SecretaryCard
  }): void {
    if (this.disposed) return
    this.emit({
      type: 'secretary',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      thread: payload.thread,
      ...(payload.progress ? { progress: payload.progress } : {}),
      ...(payload.message ? { message: payload.message } : {}),
      ...(payload.card ? { card: payload.card } : {})
    })
  }

  public emitMeeting(payload: {
    meeting: MeetingSummary
    message?: MeetingMessage
  }): void {
    if (this.disposed) return
    this.emit({
      type: 'meeting',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      meeting: payload.meeting,
      ...(payload.message ? { message: payload.message } : {})
    })
  }

  public syncBotSessions(
    sessions: readonly LocalSession[],
    activeBotIds: string[],
    emitEvents = true,
    precomputedConversations?: ReadonlyMap<string, LocalSession[]>
  ): void {
    if (this.disposed) return
    const ts = this.now()
    const previousQueue = this.collectQueueRefs()
    const active = new Set(activeBotIds)
    const liveRobots = new Set<string>()
    const changed: TaskSummary[] = []
    const ongoing = new Map<string, TaskSummary>()
    const recent = new Map<string, TaskSummary[]>()
    // Aggregate per-bot actor stats in a single O(T) pass instead of O(bots * tasks).
    const botAgg = new Map<string, { count: number; robotCount: number; top: TaskSummary; topScore: number }>()
    let runningJobs = 0
    this.sessionOwners.clear()
    this.subagentSessionOwners.clear()
    this.chatPrompts.clear()
    const conversations = precomputedConversations ?? botConversations(sessions)
    for (const [id, branch] of conversations) {
      const chat = branch[0]!
      const botId = chat.employeeChatBotId!
      if (!active.has(botId) || chat.spaceKey !== this.spaceKey) continue
      this.sessionOwners.set(id, { botId, taskId: id })
      for (const session of branch) {
        const subagentId = session.subagentMeta?.subagentId
        if (subagentId) this.subagentSessionOwners.set(session.id, { botId, taskId: id, subagentId })
      }
      const robots = collectChatRobots(branch)
      for (const robot of robots) {
        if (!isLiveRobot(robot.state)) continue
        const prev = this.robots.get(robot.robotId)
        this.pendingNextGone.delete(robot.robotId)
        liveRobots.add(robot.robotId)
        this.upsertRobot({
          id: robot.robotId, botId, taskId: id, source: robot.source,
          agentType: robot.agentType, title: truncate(robot.title, 32), state: robot.state,
          ...(prev?.tool && { tool: prev.tool }),
          ...(robot.branch && { branch: robot.branch, workspaceMode: 'isolated' as const }),
          since: prev?.state === robot.state ? prev.since : ts
        }, emitEvents)
      }
      const summary = chatSummary(branch, robots, this.syncChatPrompts(branch))
      const prev = this.tasks.get(id)
      const cached = this.microByTask.get(id)
      if (prev?.botId !== botId || (cached?.tool && (summary.state !== 'running' || supersededTool(branch, cached)))) {
        this.microByTask.delete(id)
      }
      if (summary.state === 'idle' || summary.state === 'cancelled') continue
      if (isDeliveryState(summary.state)) {
        // Ordinary conversation is not a completed work item.
        if (ts - Date.parse(summary.updatedAt) <= RECENT_COMPLETED_WINDOW_MS) {
          const list = recent.get(botId) ?? []
          list.push(summary)
          recent.set(botId, list)
        }
        continue
      }
      const micro = summary.state === 'running' ? this.microByTask.get(id) : undefined
      if (micro) applyMicro(summary, micro)
      if (prev && prev.activity === summary.activity && prev.state === summary.state) summary.since = prev.since
      ongoing.set(id, summary)
      if (summary.state === 'running') runningJobs += 1
      const score = taskPriorityScore(summary)
      const agg = botAgg.get(botId)
      if (!agg) {
        botAgg.set(botId, { count: 1, robotCount: summary.robotCount, top: summary, topScore: score })
      } else {
        agg.count += 1
        agg.robotCount += summary.robotCount
        if (score > agg.topScore) {
          agg.top = summary
          agg.topScore = score
        }
      }
      if (!sameTaskSummary(prev, summary)) changed.push(cloneSummary(summary))
    }
    for (const id of this.robots.keys()) {
      if (liveRobots.has(id) || this.pendingNextGone.has(id)) continue
      this.robots.delete(id)
      this.dirtyRobots.delete(id)
      if (emitEvents) this.dirtyGone.add(id)
    }
    const goneTasks = [...this.tasks.keys()].filter(id => !ongoing.has(id))
    this.tasks = ongoing
    for (const id of goneTasks) this.microByTask.delete(id)
    for (const id of this.liveRings.keys()) if (!this.sessionOwners.has(id)) this.liveRings.delete(id)
    const newest = (a: TaskSummary, b: TaskSummary) => b.updatedAt.localeCompare(a.updatedAt)
    const completed = [...recent.values()].flatMap(list => list.sort(newest).slice(0, MAX_RECENT_COMPLETED_PER_BOT)).sort(newest)
    const recentChanged = !sameTaskList(this.recentCompleted, completed)
    this.recentCompleted = completed
    if (emitEvents && (changed.length || goneTasks.length || recentChanged)) {
      this.emit({
        type: 'tasks', spaceKey: this.spaceKey, seq: this.nextSeq(), tasks: changed,
        ...(goneTasks.length && { goneTasks }),
        ...(recentChanged && { recentCompleted: this.getRecentCompleted() })
      })
    }
    for (const botId of activeBotIds) {
      const agg = botAgg.get(botId)
      const top = agg?.top
      const activity = top?.activity ?? 'idle'
      const prev = this.actors.get(botId)
      this.upsertActor({
        botId, activity, taskId: top?.taskId, taskCount: agg?.count ?? 0, label: top?.label ?? '', tone: top?.tone,
        since: prev?.activity === activity && prev.taskId === top?.taskId ? prev.since : ts,
        robotCount: agg?.robotCount ?? 0
      }, emitEvents)
    }
    for (const id of this.actors.keys()) {
      if (id === SECRETARY_ID || active.has(id)) continue
      this.actors.delete(id)
      this.dirtyActors.delete(id)
    }
    for (const id of this.employeeTurns.keys()) if (!this.sessionOwners.has(id)) this.employeeTurns.delete(id)
    const capacity: CompanyCapacity = {
      jobs: { used: runningJobs, max: null },
      workers: { used: liveRobots.size, max: null }
    }
    const queue = this.collectQueueRefs()
    const queueChanged = !sameEscalationQueue(previousQueue, queue)
    const capacityChanged = !sameCapacity(this.capacity, capacity)
    this.capacity = capacity
    if (emitEvents && (queueChanged || capacityChanged)) {
      this.emitQueue(queue)
      if (queueChanged) {
        const previousIds = new Set(previousQueue.map(item => item.id))
        for (const item of previousQueue) this.dirtyActors.add(item.botIds[0]!)
        let hasNew = false
        for (const item of queue) {
          this.dirtyActors.add(item.botIds[0]!)
          if (!previousIds.has(item.id)) hasNew = true
        }
        if (hasNew) this.onNewRequest?.()
      }
    }
    if (emitEvents) this.scheduleFrame()
  }

  public onEmployeeActivity(botId: string, sessionId: string, event: AgentStreamEvent | null): void {
    if (this.disposed || (event && 'subagentId' in event && event.subagentId)) return
    if (!event && this.tasks.get(sessionId)?.botId === botId) this.clearToolNotice(sessionId)
    const previous = this.employeeTurns.get(sessionId)
    let update: TurnActivity | undefined
    switch (event?.type) {
      case undefined:
      case 'turn_completed':
      case 'turn_failed':
      case 'approval_requested':
      case 'ask_question_requested':
        if (!previous) return
        break
      case 'approval_resolved':
      case 'ask_question_resolved':
        if (event.sessionStatus !== 'running') return
        update = { activity: 'thinking' }
        break
      case 'turn_preparing':
      case 'turn_started':
        update = { activity: 'thinking' }
        break
      case 'thinking_delta':
        update = thinkingUpdate(previous, event)
        break
      case 'text_delta':
        update = event.commentary ? thinkingUpdate(previous, event) : { activity: 'talking' }
        break
      case 'file_changed':
        update = { activity: 'typing' }
        break
      case 'tool_call_started':
        update = { activity: activityForTool(classifyTool(event.name, event.kind)) }
        break
      default:
        return
    }
    if (previous && previous.activity === update?.activity && previous.thought === update.thought &&
      previous.blockKey === update.blockKey) return
    this.employeeTurns.delete(sessionId)
    if (update && this.actors.has(botId)) {
      this.employeeTurns.set(sessionId, {
        ...update, botId, taskId: sessionId, since: previous?.activity === update.activity ? previous.since : this.now()
      })
    }
    this.dirtyActors.add(botId)
    this.scheduleFrame()
  }

  private visibleActor(actor: ActorState): ActorState {
    let current
    for (const turn of this.employeeTurns.values()) {
      if (turn.botId === actor.botId) current = turn
    }
    for (const items of this.chatPrompts.values()) {
      const item = items.find(i => i.kind === 'approval') ?? items[0]
      if (item?.botIds[0] === actor.botId && (!current || item.kind === 'approval')) {
        return { ...actor, activity: 'knocking', label: item.title, tone: item.tone, taskId: item.chatSessionId, since: Date.parse(item.since) }
      }
    }
    if (!current) return { ...actor }
    const task = this.tasks.get(current.taskId)
    return {
      ...actor,
      taskId: current.taskId,
      label: task?.label ?? '',
      tone: task?.tone,
      activity: current.activity,
      since: current.since,
      thought: thoughtPreview(current)
    }
  }

  public onAgentEvent(event: AgentStreamEvent): void {
    if (this.disposed) return
    const owner =
      ('sessionId' in event && event.sessionId
        ? (this.sessionOwners.get(event.sessionId) ?? this.subagentSessionOwners.get(event.sessionId))
        : undefined) ??
      (event.rootSessionId ? this.sessionOwners.get(event.rootSessionId) : undefined) ??
      (event.parentSessionId ? this.sessionOwners.get(event.parentSessionId) : undefined)
    if (!owner) return

    const ts = this.now()
    const { botId, taskId } = owner
    const subId = ('subagentId' in event && event.subagentId ? event.subagentId : undefined) ?? owner.subagentId
    const robotId = subId ? `s:${subId}` : undefined
    const task = this.tasks.get(taskId)
    const canApplyMicro = task?.state === 'running'
    const currentTool = this.microByTask.get(taskId)?.tool

    switch (event.type) {
      case 'turn_preparing':
      case 'turn_started':
        if (currentTool && (!subId || currentTool.subagentId === subId)) {
          this.clearToolNotice(taskId)
          this.microByTask.delete(taskId)
        }
        break
      case 'thinking_delta': {
        if (canApplyMicro) this.setTaskMicro(taskId, botId, { activity: 'thinking' }, ts)
        const ring = this.liveRings.get(taskId)
        if (!ring || ring.at(-1)?.kind !== 'thinking') {
          this.pushLive(taskId, { at: ts, kind: 'thinking', title: 'Thinking…', ...(robotId ? { robotId } : {}) })
        }
        break
      }
      case 'text_delta': {
        if (canApplyMicro) this.setTaskMicro(taskId, botId, { activity: event.commentary ? 'thinking' : 'talking' }, ts)
        break
      }
      case 'tool_call_started': {
        const tool = classifyTool(event.name, event.kind)
        const safeTitle = redactSecretsInText(event.title || event.name)
        const title = truncate(safeTitle, 80)
        const titleNotice = projectedToolNotice(event, title)
        const notice = titleNotice && { ...titleNotice, limit: 40 as const }
        if (canApplyMicro) this.setTaskMicro(taskId, botId, {
          activity: activityForTool(tool), label: title,
          ...(notice && { tool: {
            sessionId: event.sessionId, messageId: event.messageId, blockId: event.blockId, subagentId: subId, notice
          } })
        }, ts)
        if (robotId) {
          const robot = this.robots.get(robotId)
          if (robot && isLiveRobot(robot.state)) this.upsertRobot({ ...robot, tool }, true)
        }
        this.pushLive(taskId, { at: ts, kind: tool, title, ...(titleNotice && { titleNotice }), status: 'running', ...(robotId ? { robotId } : {}) })
        break
      }
      case 'tool_call_completed': {
        if (currentTool && currentTool.sessionId === event.sessionId && currentTool.messageId === event.messageId &&
            currentTool.blockId === event.blockId && currentTool.subagentId === subId) this.clearToolNotice(taskId)
        const failed = event.status === 'failed' || (event.exitCode != null && event.exitCode !== 0)
        if (this.visible) {
          this.pendingPulses.push({ botId, ...(robotId ? { robotId } : {}), kind: failed ? 'tool_fail' : 'tool_ok', n: 1 })
        }
        const ring = this.liveRings.get(taskId)
        if (ring) {
          for (let i = ring.length - 1; i >= 0; i--) {
            if (ring[i]!.status === 'running' && ring[i]!.robotId === robotId) {
              ring[i] = { ...ring[i]!, status: failed ? 'failed' : 'completed' }
              break
            }
          }
        }
        this.scheduleFrame()
        break
      }
      case 'file_changed': {
        const title = truncate(redactSecretsInText(`${event.change.kind} ${event.change.path}`), 80)
        if (canApplyMicro) this.setTaskMicro(taskId, botId, { activity: 'typing', label: title }, ts)
        if (robotId) {
          const robot = this.robots.get(robotId)
          if (robot && isLiveRobot(robot.state)) this.upsertRobot({ ...robot, tool: 'edit' }, true)
        }
        if (this.visible) {
          this.pendingPulses.push({ botId, ...(robotId ? { robotId } : {}), kind: 'file', n: 1 })
        }
        this.pushLive(taskId, { at: ts, kind: 'edit', title, status: 'completed', ...(robotId ? { robotId } : {}) })
        this.scheduleFrame()
        break
      }
      case 'subagent_updated': {
        const agent = event.agent
        const subRobotId = `s:${agent.id}`
        const mapped = subagentRobotState(agent.status)
        if (currentTool?.subagentId === agent.id && (mapped === 'gone' || !isLiveRobot(mapped))) {
          this.clearToolNotice(taskId)
        }
        const existing = this.robots.get(subRobotId)
        if (mapped === 'gone') {
          if (agent.childSessionId) this.subagentSessionOwners.delete(agent.childSessionId)
          if (existing) {
            this.robots.delete(subRobotId)
            this.dirtyRobots.delete(subRobotId)
            this.pendingNextGone.delete(subRobotId)
            this.dirtyGone.add(subRobotId)
            this.refreshRobotCounts(botId, taskId)
          }
          break
        }
        if (mapped === 'done' || mapped === 'failed') {
          if (agent.childSessionId) this.subagentSessionOwners.delete(agent.childSessionId)
          if (existing && isLiveRobot(existing.state)) {
            if (this.visible) {
              this.robots.set(subRobotId, { ...existing, state: mapped })
              this.dirtyRobots.add(subRobotId)
              this.pendingNextGone.add(subRobotId)
              this.scheduleFrame()
            } else {
              this.robots.delete(subRobotId)
            }
            this.refreshRobotCounts(botId, taskId)
          } else if (!existing && mapped === 'failed' && this.visible) {
            this.robots.set(subRobotId, {
              id: subRobotId,
              botId,
              taskId,
              source: agent.source === 'iipark' ? 'subagent' : 'native',
              ...(agent.agentType ? { agentType: agent.agentType } : {}),
              title: truncate(agent.title || agent.role || agent.id, 32),
              state: 'failed',
              ...(agent.worktreeBranch ? { branch: agent.worktreeBranch, workspaceMode: 'isolated' as const } : {}),
              since: ts
            })
            this.dirtyRobots.add(subRobotId)
            this.pendingNextGone.add(subRobotId)
            this.scheduleFrame()
          }
          break
        }
        if (agent.childSessionId) {
          this.subagentSessionOwners.set(agent.childSessionId, { botId, taskId, subagentId: agent.id })
        }
        const nextSub: RobotState = {
          id: subRobotId,
          botId,
          taskId,
          source: agent.source === 'iipark' ? 'subagent' : 'native',
          ...(agent.agentType ? { agentType: agent.agentType } : {}),
          title: truncate(agent.title || agent.role || agent.id, 32),
          state: mapped,
          ...(existing?.tool ? { tool: existing.tool } : {}),
          ...(agent.worktreeBranch ? { branch: agent.worktreeBranch, workspaceMode: 'isolated' as const } : {}),
          since: existing && existing.state === mapped ? existing.since : ts
        }
        this.upsertRobot(nextSub, true)
        this.refreshRobotCounts(botId, taskId)
        break
      }
      case 'approval_requested':
      case 'ask_question_requested': {
        if (canApplyMicro) this.setTaskMicro(taskId, botId, { activity: 'thinking' }, ts)
        if (robotId) {
          const robot = this.robots.get(robotId)
          if (robot && isLiveRobot(robot.state)) this.upsertRobot({ ...robot, state: 'asking' }, true)
        }
        break
      }
      case 'turn_completed': {
        if (!currentTool || !subId || currentTool.subagentId === subId) {
          this.clearToolNotice(taskId)
          if (event.sessionStatus !== 'waiting_approval') this.microByTask.delete(taskId)
        }
        if (event.sessionStatus === 'waiting_approval') break
        if (robotId) {
          const robot = this.robots.get(robotId)
          if (robot && isLiveRobot(robot.state)) {
            if (this.visible) {
              this.robots.set(robotId, { ...robot, state: 'done' })
              this.dirtyRobots.add(robotId)
              this.pendingNextGone.add(robotId)
            } else {
              this.robots.delete(robotId)
            }
            this.refreshRobotCounts(botId, taskId)
          }
        }
        break
      }
      case 'turn_failed': {
        const isRateLimit = RATE_LIMIT_RE.test(event.error)
        const retryAt = isRateLimit ? parseRetryAt(event.error, ts) : undefined
        const safeErr = truncate(redactSecretsInText(event.error), 80)
        if (!subId) {
          this.setTaskMicro(taskId, botId, {
            activity: isRateLimit ? 'rate_limited' : 'blocked',
            label: safeErr,
            ...(retryAt ? { retryAt } : {})
          }, ts)
        } else if (currentTool?.subagentId === subId) {
          this.clearToolNotice(taskId)
        }
        this.pushLive(taskId, { at: ts, kind: 'error', title: safeErr, status: 'failed', ...(robotId ? { robotId } : {}) })
        if (robotId) {
          const robot = this.robots.get(robotId)
          if (robot && isLiveRobot(robot.state)) {
            if (this.visible) {
              this.robots.set(robotId, { ...robot, state: 'failed' })
              this.dirtyRobots.add(robotId)
              this.pendingNextGone.add(robotId)
            } else {
              this.robots.delete(robotId)
            }
            this.refreshRobotCounts(botId, taskId)
          }
        }
        break
      }
      default:
        break
    }
  }

  private clearToolNotice(taskId: string): void {
    const micro = this.microByTask.get(taskId)
    if (micro) delete micro.tool
    const task = this.tasks.get(taskId)
    if (!task?.labelNotice) return
    const next = { ...task }
    delete next.labelNotice
    this.upsertTaskLive(next)
  }

  private setTaskMicro(taskId: string, botId: string, micro: MicroOverride, ts: number): void {
    this.microByTask.set(taskId, micro)
    const task = this.tasks.get(taskId)
    if (task && (task.activity !== micro.activity || micro.label || task.labelNotice)) {
      const nextTask: TaskSummary = {
        ...task,
        since: task.activity === micro.activity ? task.since : ts
      }
      applyMicro(nextTask, micro)
      // Tool events do not trigger a session resync. Publish marker changes
      // immediately while keeping ordinary streaming deltas in memory.
      if (task.labelNotice || nextTask.labelNotice) this.upsertTaskLive(nextTask)
      else this.tasks.set(taskId, nextTask)
    }
    // A failed task can surface a wait. Its workers' keystrokes and thoughts never drive the employee.
    if (micro.activity !== 'rate_limited' && micro.activity !== 'blocked') return
    const actor = this.actors.get(botId)
    if (actor && (!actor.taskId || actor.taskId === taskId)) {
      this.upsertActor({
        ...actor,
        activity: micro.activity,
        ...(micro.label ? { label: truncate(micro.label, 40) } : {}),
        ...(micro.retryAt ? { retryAt: micro.retryAt } : {}),
        since: actor.activity === micro.activity ? actor.since : ts
      }, true)
    }
  }

  private refreshRobotCounts(botId: string, taskId: string): void {
    let taskCount = 0
    let botCount = 0
    for (const robot of this.robots.values()) {
      if (!isLiveRobot(robot.state)) continue
      if (robot.botId === botId) botCount++
      if (robot.taskId === taskId) taskCount++
    }
    const task = this.tasks.get(taskId)
    if (task && task.robotCount !== taskCount) {
      this.upsertTaskLive({ ...task, robotCount: taskCount })
    }
    const actor = this.actors.get(botId)
    if (actor && actor.robotCount !== botCount) {
      this.upsertActor({ ...actor, robotCount: botCount }, true)
    }
  }

  private upsertTaskLive(next: TaskSummary): void {
    const prev = this.tasks.get(next.taskId)
    if (prev && sameTaskSummary(prev, next)) return
    this.tasks.set(next.taskId, next)
    this.emit({
      type: 'tasks',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      tasks: [cloneSummary(next)]
    })
  }

  private pushLive(taskId: string, entry: TaskDetail['live'][number]): void {
    let ring = this.liveRings.get(taskId)
    if (!ring) {
      ring = []
      this.liveRings.set(taskId, ring)
    }
    ring.push(entry)
    if (ring.length > LIVE_RING_LIMIT) ring.splice(0, ring.length - LIVE_RING_LIMIT)
  }

  private upsertActor(next: ActorState, schedule = true): void {
    const prev = this.actors.get(next.botId)
    if (prev && sameActor(prev, next)) return
    this.actors.set(next.botId, next)
    if (schedule) {
      this.dirtyActors.add(next.botId)
      this.scheduleFrame()
    }
  }

  private upsertRobot(next: RobotState, schedule = true): void {
    const prev = this.robots.get(next.id)
    if (prev && sameRobot(prev, next)) return
    this.robots.set(next.id, next)
    this.dirtyGone.delete(next.id)
    if (schedule) {
      this.dirtyRobots.add(next.id)
      this.scheduleFrame()
    }
  }

  private hasDirtyFrame(): boolean {
    return (
      this.dirtyActors.size > 0 ||
      this.dirtyRobots.size > 0 ||
      this.dirtyGone.size > 0 ||
      this.pendingPulses.length > 0
    )
  }

  public onSecretaryDispatch(botId: string): void {
    if (this.disposed || !this.visible) return
    this.pendingPulses.push({ kind: 'secretary_dispatch', botId, n: 1 })
    this.scheduleFrame()
  }

  private scheduleFrame(): void {
    if (this.disposed || !this.visible || this.frameTimer || !this.hasDirtyFrame()) return
    this.frameTimer = setTimeout(() => {
      this.frameTimer = null
      this.flushFrame()
    }, this.frameWindowMs)
    this.frameTimer.unref?.()
  }

  public flushFrame(): void {
    if (this.disposed || !this.visible) {
      this.clearFrameBuffers()
      return
    }
    if (!this.hasDirtyFrame()) return

    const actors: ActorState[] = []
    for (const id of this.dirtyActors) {
      const a = this.actors.get(id)
      if (a) actors.push(this.visibleActor(a))
    }
    const robots: RobotState[] = []
    for (const id of this.dirtyRobots) {
      const r = this.robots.get(id)
      if (r) robots.push({ ...r })
    }
    const gone = [...this.dirtyGone]
    const pulses = this.pendingPulses.length ? [...this.pendingPulses] : []

    this.clearFrameBuffers()

    if (!actors.length && !robots.length && !gone.length && !pulses.length) return

    this.emit({
      type: 'frame',
      spaceKey: this.spaceKey,
      seq: this.nextSeq(),
      at: this.now(),
      ...(actors.length ? { actors } : {}),
      ...(robots.length ? { robots } : {}),
      ...(gone.length ? { gone } : {}),
      ...(pulses.length ? { pulses } : {})
    })

    // Terminal robots emitted as done/failed above are removed on the next frame.
    if (this.pendingNextGone.size > 0) {
      const toRemove = [...this.pendingNextGone]
      this.pendingNextGone.clear()
      for (const id of toRemove) {
        const cur = this.robots.get(id)
        if (cur && (cur.state === 'done' || cur.state === 'failed')) {
          this.robots.delete(id)
          this.dirtyGone.add(id)
        }
      }
      this.scheduleFrame()
    }
  }

  private clearFrameBuffers(): void {
    this.dirtyActors.clear()
    this.dirtyRobots.clear()
    this.dirtyGone.clear()
    this.pendingPulses = []
  }

  public dispose(): void {
    this.disposed = true
    if (this.frameTimer) {
      clearTimeout(this.frameTimer)
      this.frameTimer = null
    }
    this.clearFrameBuffers()
    this.employeeTurns.clear()
    this.microByTask.clear()
    for (const task of this.tasks.values()) delete task.labelNotice
  }
}
