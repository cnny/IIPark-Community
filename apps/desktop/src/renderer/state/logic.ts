import { getLanguage } from './i18n.js'
import { isDeliveryState } from '../../shared/employees.js'
import type {
  AgentModelSelection,
  CompanyCommandResult,
  CompanyProjectEntry,
  CompanyStreamEvent,
  DispatchMountSpec,
  EscalationItem,
  MemoryEntry,
  MeetingSummary,
  SecretaryEntry,
  RosterEntry,
  SecretaryCard,
  SecretaryMessage,
  SecretaryThreadSummary,
  TaskSummary,
  TurnSource
} from '../../shared/company.js'
import type { ReviewFile } from '../../shared/git-review.js'
import { agentEnabled, configuredAgents } from '../../shared/agents.js'
import type { AgentKind, AgentModelCatalog, AppSettings, LocalMessage, LocalSession } from '../../shared/types.js'

export function createTimeFormatter(options: Intl.DateTimeFormatOptions) {
  let previous: string | undefined
  let formatter: Intl.DateTimeFormat | undefined
  return (iso: string) => {
    const date = new Date(iso)
    // Intl.format throws for invalid dates, unlike Date.toLocaleString.
    if (Number.isNaN(date.getTime())) return date.toString()
    const { intlLocale } = getLanguage()
    if (!formatter || previous !== intlLocale) {
      formatter = new Intl.DateTimeFormat(intlLocale, options)
      previous = intlLocale
    }
    return formatter.format(date)
  }
}

export const shortTime = createTimeFormatter({ hour: '2-digit', minute: '2-digit', hour12: false })

// The HUD keeps recent activity first. Within an open dialog, refresh the
// summaries in place so a reply cannot move a different tab under the pointer.
export function secretaryTabs(order: readonly string[], recent: readonly SecretaryThreadSummary[]) {
  const remaining = new Map(recent.map(t => [t.id, t]))
  const tabs: SecretaryThreadSummary[] = []
  for (const id of order) {
    const thread = remaining.get(id)
    if (!thread) continue
    tabs.push(thread)
    remaining.delete(id)
  }
  return [...tabs, ...remaining.values()]
}

// Keep open tabs in place as speakers send messages. Only archives follow recent activity.
export function mergeMeetings(current: readonly MeetingSummary[], incoming?: MeetingSummary) {
  const list = [...current]
  if (incoming) {
    const index = list.findIndex(m => m.id === incoming.id)
    if (index < 0) list.push(incoming)
    else list[index] = incoming
  }
  const archives = list.filter(m => m.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return [...list.filter(m => !m.archived), ...archives.slice(0, 10)]
}

export function meetingPeople(roster: readonly RosterEntry[], secretary: SecretaryEntry) {
  return [
    ...roster.filter(r => !r.retired),
    { ...secretary, botId: secretary.id }
  ]
}

export type MeetingPerson = Pick<ReturnType<typeof meetingPeople>[number], 'botId' | 'name' | 'title' | 'avatar' | 'config'>
  & { agentType?: RosterEntry['agentType'] }

// ─── Project Linkage & Mount Helpers ───────────────────────────────────────

type QueueRef = Pick<EscalationItem, 'chatSessionId'>

export function linked(task: Pick<TaskSummary, 'mounts'>, projectId: string): boolean {
  return task.mounts.some((m) => m.projectId === projectId)
}

export function projectActivity(
  tasks: readonly TaskSummary[],
  projectId: string,
  queue: readonly QueueRef[]
): { tasks: TaskSummary[]; members: string[] } {
  const pending = new Set(queue.map(q => q.chatSessionId))
  const active = tasks.filter(
    (task) =>
      linked(task, projectId) &&
      (!isDeliveryState(task.state) || pending.has(task.taskId))
  )
  return {
    tasks: active,
    members: [...new Set(active.map((task) => task.botId))]
  }
}

export function selectMounts(
  mounts: readonly DispatchMountSpec[],
  ids: readonly string[],
  defaultAccess: DispatchMountSpec['access'] = 'read'
): DispatchMountSpec[] {
  const seen = new Set<string>()
  const next: DispatchMountSpec[] = []
  for (const projectId of ids) {
    if (!projectId || seen.has(projectId)) continue
    seen.add(projectId)
    const existing = mounts.find((m) => m.projectId === projectId)
    next.push(existing ? { ...existing } : { projectId, access: defaultAccess })
  }
  return next
}

export function toggleMount(
  mounts: readonly DispatchMountSpec[],
  projectId: string
): DispatchMountSpec[] {
  return mounts.map((m) =>
    m.projectId === projectId
      ? { ...m, access: m.access === 'write' ? 'read' : 'write' }
      : m
  )
}

// ─── Secretary Card State & Idempotent Request Tracking ────────────────────

export type RetryFirstMode = 'recover' | 'retry' | null

/**
 * Distinguishes two partial hire_proposal states when the employee was already hired (`result.botId`):
 * - `'retry'`: first-task dispatch explicitly failed (`failedIndexes.length > 0`) -> allow editing goal/mounts & retry.
 * - `'recover'`: crashed before first-task receipt settled -> read-only recovery confirm without re-editing.
 * - `null`: not a partial hire_proposal.
 */
export function retryFirstMode(
  card: Pick<SecretaryCard, 'status' | 'action' | 'result'>
): RetryFirstMode {
  if (
    card.status !== 'pending' ||
    card.action.kind !== 'hire_proposal' ||
    !card.action.then ||
    !card.result?.botId ||
    card.result.taskIds.length > 0
  ) {
    return null
  }
  return card.result.failedIndexes?.length ? 'retry' : 'recover'
}

export type DispatchPlanItem = Extract<
  SecretaryCard['action'],
  { kind: 'dispatch_plan' }
>['items'][number]

export function dispatchPlanItemLocked(
  card: Pick<SecretaryCard, 'action' | 'result'>,
  index: number
): boolean {
  if (card.action.kind !== 'dispatch_plan') return false
  return card.result?.items?.[index]?.status === 'dispatched'
}

export function dispatchPlanAllDispatched(
  card: Pick<SecretaryCard, 'status' | 'action' | 'result'>
): boolean {
  if (card.status !== 'pending' || card.action.kind !== 'dispatch_plan') return false
  if (!card.action.items.length) return false
  return card.action.items.every((_, i) => card.result?.items?.[i]?.status === 'dispatched')
}

export function dispatchRows(
  card: Pick<SecretaryCard, 'action' | 'result'>,
  drafts: readonly DispatchPlanItem[]
): Array<{ item: DispatchPlanItem; locked: boolean; error?: string }> {
  if (card.action.kind !== 'dispatch_plan') return []
  return card.action.items.map((original, i) => {
    const receipt = card.result?.items?.[i]
    const locked = receipt?.status === 'dispatched'
    return {
      item: locked ? original : (drafts[i] ?? original),
      locked,
      error: receipt?.status === 'failed' ? receipt.error : undefined
    }
  })
}

export function dispatchRecovery(
  card: Pick<SecretaryCard, 'status' | 'action' | 'result'>
): 'retryDispatch' | 'syncDispatch' | null {
  if (card.status !== 'pending') return null
  if (card.action.kind === 'direct' && !(card.result?.taskIds.length ?? 0)) {
    return 'retryDispatch'
  }
  if (dispatchPlanAllDispatched(card)) {
    return 'syncDispatch'
  }
  return null
}

export function directTaskId(sent: CompanyCommandResult): string | undefined {
  if (
    sent.card?.status === 'pending' ||
    sent.failedIndexes?.length ||
    sent.card?.result?.failedIndexes?.length
  ) {
    return undefined
  }
  return sent.card?.result?.taskIds[0] ?? sent.taskIds?.[0] ?? sent.taskId
}

export function directSendSucceeded(sent: CompanyCommandResult): boolean {
  return Boolean(directTaskId(sent))
}

export interface RequestTracker {
  selectThread(threadId?: string): void
  reset(): void
  completeCard(threadId: string, cardId: string): boolean
  currentRequestId(threadId?: string): string | undefined
  send(
    threadId: string,
    kind: 'chat' | 'direct',
    submit: (requestId: string) => Promise<CompanyCommandResult>
  ): Promise<{ sent: CompanyCommandResult; taskId?: string; clearDraft: boolean }>
}

/**
 * Keeps an idempotent `requestId` alive across retries of a failed direct dispatch,
 * and clears it upon success, user edit (`reset`), thread change, or explicit card settlement.
 */
export function createRequestTracker(
  makeId: () => string = () => crypto.randomUUID()
): RequestTracker {
  let pending: { threadId: string; requestId: string; cardId?: string; chat?: Promise<CompanyCommandResult> } | undefined

  function selectThread(threadId?: string) {
    if (pending?.threadId !== threadId) pending = undefined
  }

  return {
    selectThread,
    reset() {
      pending = undefined
    },
    completeCard(threadId: string, cardId: string) {
      if (pending?.threadId !== threadId || pending.cardId !== cardId) return false
      pending = undefined
      return true
    },
    currentRequestId(threadId?: string) {
      if (!pending) return undefined
      if (threadId !== undefined && pending.threadId !== threadId) return undefined
      return pending.requestId
    },
    async send(threadId, kind, submit) {
      selectThread(threadId)
      const request: NonNullable<typeof pending> = (pending ??= { threadId, requestId: makeId() })
      // Chat admission has no dispatch card. Share only the in-flight IPC for this unchanged draft.
      const sent = kind === 'chat'
        ? await (request.chat ??= submit(request.requestId).finally(() => { delete request.chat }))
        : await submit(request.requestId)
      const taskId = kind === 'direct' ? directTaskId(sent) : undefined
      const clearDraft = pending === request && (kind === 'chat' || directSendSucceeded(sent))
      // A late response from an older thread/request must not clobber a newer retry.
      if (pending === request) {
        if (clearDraft) pending = undefined
        else if (sent.card) pending.cardId = sent.card.id
      }
      return { sent, taskId, clearDraft }
    }
  }
}

/** Maps each `cardId` to the latest message ID referencing it so a card renders only once. */
export function latestCardMessageIds(
  messages: readonly Pick<SecretaryMessage, 'id' | 'cardId'>[]
): Map<string, string> {
  const latest = new Map<string, string>()
  for (const { id, cardId } of messages) {
    if (cardId) latest.set(cardId, id)
  }
  return latest
}

// ─── Direct @Employee #Project Parser ──────────────────────────────────────

type DirectEmployee = Pick<RosterEntry, 'name' | 'botId' | 'retired'>
type DirectProject = Pick<CompanyProjectEntry, 'id' | 'name'>

export type ParsedDirectCommand =
  | { kind: 'chat'; text: string }
  | { kind: 'choose'; people: DirectEmployee[] }
  | { kind: 'invalidProject' }
  | { kind: 'direct'; botId: string; mounts: DispatchMountSpec[]; text: string }

export function parseDirect(
  input: string,
  employees: readonly DirectEmployee[],
  projects: readonly DirectProject[],
  selectedBotId?: string
): ParsedDirectCommand {
  const raw = input.trim()
  if (!raw.startsWith('@')) return { kind: 'chat', text: raw }

  const matchesPrefix = (value: string, name: string) =>
    value === name || (value.startsWith(name) && /\s/.test(value[name.length]))

  const candidates = employees.filter(
    (e) => !e.retired && matchesPrefix(raw.slice(1), e.name)
  )
  if (!candidates.length) return { kind: 'choose', people: [] }

  const maxLen = Math.max(...candidates.map((e) => e.name.length))
  const people = candidates.filter((e) => e.name.length === maxLen)
  const person = people.length === 1 ? people[0] : people.find((e) => e.botId === selectedBotId)
  if (!person) return { kind: 'choose', people }

  let body = raw.slice(maxLen + 1).trimStart()
  const projectIds: string[] = []
  while (body.startsWith('#')) {
    const matched = projects
      .filter((p) => matchesPrefix(body.slice(1), p.name))
      .sort((a, b) => b.name.length - a.name.length)
    if (!matched.length || matched[1]?.name === matched[0].name) {
      return { kind: 'invalidProject' }
    }
    if (!projectIds.includes(matched[0].id)) projectIds.push(matched[0].id)
    body = body.slice(matched[0].name.length + 1).trimStart()
  }

  return {
    kind: 'direct',
    botId: person.botId,
    mounts: selectMounts([], projectIds, 'write'),
    text: body
  }
}

// ─── Studio, Ops, Model & Notebook Helpers ─────────────────────────────────

export function affectsStudioDetail(event: CompanyStreamEvent, taskId: string, botId: string): boolean {
  switch (event.type) {
    case 'tasks':
      return event.tasks.some(task => task.taskId === taskId)
    case 'frame':
      return Boolean(
        event.actors?.some(actor => actor.taskId === taskId) ||
        event.robots?.some(robot => robot.taskId === taskId) ||
        event.pulses?.some(pulse => pulse.botId === botId)
      )
    default:
      return false
  }
}

export function studioTasks(
  tasks: readonly TaskSummary[],
  botId: string,
  queue: readonly QueueRef[]
): TaskSummary[] {
  const queuedIds = new Set(queue.map(item => item.chatSessionId))
  return tasks
    .filter(
      (task) =>
        task.botId === botId &&
        (!isDeliveryState(task.state) || queuedIds.has(task.taskId))
    )
    .sort((a, b) => Number(isDeliveryState(a.state)) - Number(isDeliveryState(b.state)))
}

export function opsGroups(
  tasks: readonly TaskSummary[],
  recent: readonly TaskSummary[],
  queue: readonly EscalationItem[]
) {
  const all = new Map<string, TaskSummary>([
    ...recent.map((t) => [t.taskId, t] as const),
    ...tasks.map((t) => [t.taskId, t] as const)
  ])
  const waiting: TaskSummary[] = []
  for (const entry of queue) {
    if (!entry.chatSessionId) continue
    const chat = all.get(entry.chatSessionId)
    if (chat) {
      waiting.push(chat)
      all.delete(entry.chatSessionId)
    }
  }
  const rows = [...all.values()]
  return [
    { key: 'waiting' as const, rows: waiting },
    {
      key: 'work' as const,
      rows: rows.filter((t) => !isDeliveryState(t.state))
    },
    {
      key: 'recentDelivery' as const,
      rows: rows.filter((t) => isDeliveryState(t.state))
    }
  ] as const
}

type DefaultSettings = Pick<AppSettings, 'enabledAgents' | 'defaultAgentType' | 'defaultModelByAgent' | 'defaultEffortByAgent' | 'defaultServiceTier'> | null
type ModelCatalogs = Partial<Record<AgentKind, AgentModelCatalog>>

/** Match the secretary service's fallback order and model capability check. */
export function secretaryDefault(settings: DefaultSettings, catalog: ModelCatalogs): AgentModelSelection
export function secretaryDefault(settings: DefaultSettings, catalog: ModelCatalogs, available: AgentKind[]): AgentModelSelection | null
export function secretaryDefault(settings: DefaultSettings, catalog: ModelCatalogs, available?: AgentKind[]): AgentModelSelection | null {
  if (available?.length === 0) return null
  const enabled = settings?.enabledAgents
  const candidates: AgentKind[] = [
    settings?.defaultAgentType ?? 'codex', 'codex', 'claude', 'antigravity', ...configuredAgents(enabled)
  ]
  const agentType = available
    ? candidates.find(kind => available.includes(kind)) ?? available[0]
    : candidates.find(kind => agentEnabled(enabled, kind)) ?? candidates[0]
  const modelId = settings?.defaultModelByAgent?.[agentType] ?? null
  const models = catalog[agentType]?.models ?? []
  const model = modelId ? models.find(item => item.id === modelId) : models.find(item => item.isDefault) ?? models[0]
  return {
    agentType,
    modelId,
    reasoningEffort: settings?.defaultEffortByAgent?.[agentType] ?? null,
    serviceTier: settings?.defaultServiceTier === 'priority' && model?.supportsFastTier ? 'priority' : 'default'
  }
}

export function effectiveModel(
  thread: AgentModelSelection | null | undefined,
  profile: AgentModelSelection | null | undefined,
  app: AgentModelSelection
): { source: 'thread' | 'profile' | 'app'; config: AgentModelSelection } {
  const chosen = thread ?? profile ?? app
  return {
    source: thread ? 'thread' : profile ? 'profile' : 'app',
    config: {
      agentType: chosen.agentType,
      modelId: chosen.modelId,
      reasoningEffort: chosen.reasoningEffort,
      serviceTier: chosen.serviceTier
    }
  }
}

export function memoryVisible(entry: Pick<MemoryEntry, 'projectId'>, filter: string): boolean {
  return !filter || (filter === '*' ? !entry.projectId : entry.projectId === filter)
}

// ─── Multi-Root Longest-Prefix Turn Diff Grouping & Review Helpers ─────────

interface ParsedDiffLine {
  type: 'hunk' | 'add' | 'del' | 'context' | 'meta'
  oldLine?: number
  newLine?: number
  text: string
  raw: string
}

export function parseUnifiedDiff(diffText?: string): ParsedDiffLine[] {
  if (!diffText) return []
  const lines = diffText.split(/\r?\n/)
  const out: ParsedDiffLine[] = []
  let oldLn = 1
  let newLn = 1
  let inHunk = false

  for (const raw of lines) {
    if (
      raw.startsWith('diff --git ') ||
      raw.startsWith('index ') ||
      (!inHunk && (raw.startsWith('--- ') || raw.startsWith('+++ ')))
    ) {
      continue
    }
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw)
    if (hunkMatch) {
      inHunk = true
      oldLn = Number(hunkMatch[1])
      newLn = Number(hunkMatch[2])
      out.push({ type: 'hunk', text: raw, raw })
      continue
    }
    if (raw.startsWith('+')) {
      out.push({ type: 'add', newLine: newLn++, text: raw.slice(1), raw })
    } else if (raw.startsWith('-')) {
      out.push({ type: 'del', oldLine: oldLn++, text: raw.slice(1), raw })
    } else if (raw.startsWith(' ')) {
      out.push({ type: 'context', oldLine: oldLn++, newLine: newLn++, text: raw.slice(1), raw })
    } else if (raw.trim()) {
      out.push({ type: 'meta', text: raw, raw })
    }
  }
  return out
}

export interface ReviewSource {
  sessionId: string
  messageId: string
  projectId?: string
  root: string | null
}

export interface ReviewReference extends ReviewSource {
  path: string
  line: number
  side: string
  text: string
}

export interface ChangeGroup extends ReviewSource {
  files: ReviewFile[]
}

const cleanPath = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '')
const dirPrefix = (root: string) => cleanPath(root).replace(/\/+$/, '') + '/'

function relativeToRoot(file: string, root: string | null): string {
  const normalized = cleanPath(file)
  if (!root) return normalized
  const pref = dirPrefix(root)
  return normalized.startsWith(pref) ? normalized.slice(pref.length) : normalized
}

function longestRootIndex(file: string, roots: readonly (string | null)[]): number {
  const normalized = cleanPath(file)
  let best = -1
  let bestLength = 0
  roots.forEach((root, index) => {
    if (!root) return
    const pref = dirPrefix(root)
    if (pref.length > bestLength && normalized.startsWith(pref)) {
      best = index
      bestLength = pref.length
    }
  })
  return best
}

/**
 * Groups an assistant message's file_change blocks and unified `turnDiff` patches
 * across 1..N mounted roots using longest-prefix matching. Ambiguous shared basenames
 * across multiple roots are never misattributed.
 */
export function turnChangesForMessage(
  message: LocalMessage | undefined,
  roots: readonly (string | null)[]
): ReviewFile[][] {
  const groups = roots.map(() => new Map<string, ReviewFile>())
  if (!message || message.role !== 'assistant' || !roots.length) {
    return groups.map(() => [])
  }

  const owners = new Map<string, number>()
  const blocks = message.blocks.filter(
    (b): b is Extract<LocalMessage['blocks'][number], { type: 'file_change' }> =>
      b.type === 'file_change'
  )

  for (const block of blocks) {
    const index = longestRootIndex(block.path, roots)
    if (index < 0) continue
    const rel = relativeToRoot(block.path, roots[index])
    owners.set(rel, owners.has(rel) && owners.get(rel) !== index ? -1 : index)
  }

  const locate = (file: string) => {
    const index = longestRootIndex(file, roots)
    if (index >= 0) return { index, path: relativeToRoot(file, roots[index]) }
    const normalized = cleanPath(file)
    const isAbsolute = /^(?:\/|[a-z]:\/)/i.test(normalized)
    return {
      index: isAbsolute ? -1 : (owners.get(normalized) ?? 0),
      path: normalized
    }
  }

  const add = (name: string, diff: string | undefined, kind: ReviewFile['kind']) => {
    const { index, path } = locate(name)
    if (index < 0 || !groups[index]) return
    groups[index].set(path, {
      path,
      diff,
      kind,
      area: 'working',
      source: 'agent',
      updatedAt: message.createdAt
    })
  }

  for (const block of blocks) {
    add(block.path, block.diff, block.kind)
  }

  for (const diff of message.turnDiff?.split(/(?=^diff --git )/m) ?? []) {
    if (!diff.trim()) continue
    const target = /^\+\+\+ b\/(.+)$/m.exec(diff)?.[1]
    const original = /^--- a\/(.+)$/m.exec(diff)?.[1]
    const path = target || original || /^diff --git a\/(.+) b\/\1$/m.exec(diff)?.[1]
    if (!path) continue
    const kind: ReviewFile['kind'] = /^new file mode /m.test(diff)
      ? 'added'
      : /^deleted file mode /m.test(diff)
        ? 'deleted'
        : 'modified'
    add(path, diff, kind)
  }

  return groups.map((files) => [...files.values()])
}

export function groupTurnChanges(source: TurnSource, session: LocalSession): ChangeGroup[] {
  const roots = [
    {
      projectId: source.projectId ?? session.projectId ?? undefined,
      root: source.workDir ?? session.workspacePath
    },
    ...(session.additionalProjects ?? []).map((p) => ({
      projectId: p.projectId,
      root: p.workspacePath
    }))
  ]
  const messages = new Map(session.messages.map((m) => [m.id, m]))
  const perMessage = source.messageIds.map((messageId) => ({
    messageId,
    groups: turnChangesForMessage(
      messages.get(messageId),
      roots.map((r) => r.root)
    )
  }))

  return roots.flatMap(({ root, projectId }, i) =>
    perMessage.flatMap(({ messageId, groups }) => {
      const files = groups[i] ?? []
      return files.length
        ? [{ root, projectId, sessionId: source.sessionId, messageId, files }]
        : []
    })
  )
}

export function referenceKey(ref: ReviewReference): string {
  return JSON.stringify([ref.root, ref.sessionId, ref.messageId, ref.path, ref.line, ref.side])
}

export function reviewProject(
  source: Pick<ReviewSource, 'projectId' | 'root'>,
  projects?: readonly Pick<CompanyProjectEntry, 'id' | 'name'>[]
): string | undefined {
  const name =
    projects?.find((p) => p.id === source.projectId)?.name ??
    (!projects ? source.projectId : undefined)
  return name ? `#${name}` : source.root?.split(/[/\\]/).filter(Boolean).pop()
}

export function audienceEscape(
  editing: boolean,
  manualFull: boolean,
  expandedRed: boolean
): 'edit' | 'fullscreen' | 'compact' | 'close' {
  return editing ? 'edit' : manualFull ? 'fullscreen' : expandedRed ? 'compact' : 'close'
}

export function nextMerged(
  ids: readonly string[],
  current: string,
  settled: ReadonlySet<string>
): string | undefined {
  const pos = ids.indexOf(current)
  if (pos < 0) return undefined
  return [...ids.slice(pos + 1), ...ids.slice(0, pos)].find((id) => !settled.has(id))
}

export function formatReviewText(
  text: string,
  refs: readonly ReviewReference[],
  projects?: readonly Pick<CompanyProjectEntry, 'id' | 'name'>[]
): string {
  return [
    text.trim(),
    ...refs.map((r) => {
      const root = reviewProject(r, projects)
      return (
        [root, `${r.path}:${r.line}${r.side === '-' ? ' (−)' : ''}`].filter(Boolean).join(' · ') +
        `\n> ${r.text}`
      )
    })
  ]
    .filter(Boolean)
    .join('\n\n')
}
