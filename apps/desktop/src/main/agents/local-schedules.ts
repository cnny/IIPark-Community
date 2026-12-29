import { uiError } from '../ui-error.js'
import { isAgentKind } from '@iipark/protocol'
import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { EFFORT_ORDER } from '../../shared/agents.js'
import { PERMISSION_MODES, resolvePermissionMode, type AgentKind, type AgentStreamEvent, type LocalSession, type Project } from '../../shared/types.js'
import {
  nextCalendarTime,
  type LocalSchedule, type ScheduleChange, type ScheduleContext, type ScheduleDraft, type ScheduleQuery,
  type ScheduleRun, type ScheduleSnapshot, type ScheduleTarget, type StandaloneTarget
} from '../../shared/local-schedules.js'
import { writeAtomicFile } from '../company/store-base.js'
import { getMainLocale } from '../i18n.js'
import { PERSONAL_SPACE_KEY } from '../spaces/manager.js'
import { localBranches, type PersonalWorktrees } from '../worktrees/personal.js'
import { privateFile, readPrivate } from './orca-accounts/private-path.js'
import type { LocalAgentEngine } from './engine.js'
import { suggestSchedule } from './schedule-draft.js'

const ScheduleCalendarSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  hour: z.number().int().min(0).max(23),
  minute: z.number().int().min(0).max(59)
})

const ScheduleAgentSchema = z.string().refine((value): value is AgentKind => isAgentKind(value))
const ScheduleEffortSchema = z.enum(EFFORT_ORDER as [typeof EFFORT_ORDER[number], ...typeof EFFORT_ORDER[number][]]).nullable()
const ScheduleTierSchema = z.enum(['default', 'priority'])

const StandaloneTargetSchema = z.object({
  kind: z.literal('standalone'),
  projectId: z.string().nullable(),
  worktree: z.boolean().optional(),
  agent: ScheduleAgentSchema,
  model: z.string().nullable(),
  effort: ScheduleEffortSchema,
  tier: ScheduleTierSchema,
  permission: z.string().min(1)
})

const ScheduleContextSchema = z.object({
  agent: ScheduleAgentSchema,
  effort: ScheduleEffortSchema.optional(),
  tier: ScheduleTierSchema.optional(),
  account: z.string().nullable(),
  workspace: z.string().min(1),
  additionalDirectories: z.array(z.string()).optional(),
  permission: z.string().min(1),
  model: z.string().nullable(),
  binding: z.string().nullable()
})

const ScheduleRunSchema = z.object({
  id: z.string().optional(),
  unread: z.boolean().optional(),
  due: z.number(),
  sessionId: z.string().optional(),
  worktreeBranch: z.string().optional(),
  manual: z.boolean().optional(),
  error: z.string().optional(),
  state: z.enum(['running', 'finished', 'failed', 'interrupted', 'offline', 'busy', 'space', 'changed', 'missing']),
  messageId: z.string().optional()
})

const LocalScheduleSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().nullable(),
  standalone: StandaloneTargetSchema.optional(),
  calendar: ScheduleCalendarSchema.optional(),
  title: z.string(),
  prompt: z.string(),
  context: ScheduleContextSchema,
  next: z.number().nullable(),
  intervalMinutes: z.number().int().min(0),
  paused: z.boolean(),
  cancelled: z.boolean(),
  runs: z.array(ScheduleRunSchema)
})

const LocalSchedulesFileSchema = z.array(LocalScheduleSchema)

interface ScheduleOptions {
  root: string
  scratch: string
  spaceKey: string
  isActive: () => boolean
  canRun: () => boolean
  canUseSession: (session: LocalSession) => boolean
  project: (id: string) => Project | undefined
  online: () => boolean
  account: (agent: AgentKind) => { id: string | null; label: string | null }
  engine: Pick<LocalAgentEngine, 'getSession' | 'openSession' | 'sendMessage' | 'runFastUtilityTurn'>
  worktrees: PersonalWorktrees
  changed: (change: ScheduleChange) => void
}

const invalid = () => uiError('schedule', new Error(getMainLocale().startsWith('zh')
  ? '请检查任务时间、运行目标和当前订阅账号。'
  : 'Check the run time, destination and active subscription account.'))

function firstRun(draft: ScheduleDraft, now: number): number {
  const { calendar, start, intervalMinutes } = draft
  if (calendar !== undefined) {
    if (!calendar || intervalMinutes !== 0 || !Array.isArray(calendar.days) ||
        !calendar.days.length || calendar.days.length > 7 || new Set(calendar.days).size !== calendar.days.length ||
        !calendar.days.every(day => Number.isInteger(day) && day >= 0 && day <= 6) ||
        !Number.isInteger(calendar.hour) || calendar.hour < 0 || calendar.hour > 23 ||
        !Number.isInteger(calendar.minute) || calendar.minute < 0 || calendar.minute > 59) throw invalid()
    return nextCalendarTime(calendar, now)
  }
  if (!Number.isSafeInteger(start) || start <= now || !Number.isFinite(new Date(start).getTime()) ||
      !Number.isInteger(intervalMinutes) || intervalMinutes < 0 || intervalMinutes > 525600) throw invalid()
  return start
}

const MAX_SCHEDULE_RUNS_PER_TASK = 60

/**
 * Caps historical runs per scheduled task while unconditionally preserving
 * all active (`running`) and `unread` entries.
 */
function pruneTaskRuns(runs: ScheduleRun[]): ScheduleRun[] {
  if (runs.length <= MAX_SCHEDULE_RUNS_PER_TASK) return runs
  let preservedCount = 0
  for (const run of runs) {
    if (run.state === 'running' || run.unread) preservedCount++
  }
  let remainingHistorical = Math.max(0, MAX_SCHEDULE_RUNS_PER_TASK - preservedCount)
  const kept: ScheduleRun[] = []
  for (const run of runs) {
    if (run.state === 'running' || run.unread) {
      kept.push(run)
    } else if (remainingHistorical > 0) {
      kept.push(run)
      remainingHistorical--
    }
  }
  return kept
}

// Only the running desktop owns these timers. Never reconstruct or replay a missed turn.
export class LocalSchedules {
  private readonly file: string
  private tasks: LocalSchedule[] = []
  private timer?: NodeJS.Timeout
  private pending: Promise<unknown> = Promise.resolve()
  private ready = false
  private onlineSince = Date.now()

  constructor(private readonly options: ScheduleOptions) {
    this.file = path.join(options.root, 'scheduled-tasks.json')
  }

  private serialize<T>(work: () => Promise<T>) {
    const result = this.pending.then(work, work)
    this.pending = result.catch(() => {})
    return result
  }

  private loading?: Promise<void>

  public start(): Promise<void> {
    return this.loading ??= this.load()
  }

  private async load() {
    const raw = readPrivate(this.file)
    if (raw !== null) {
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        throw invalid()
      }
      const validated = LocalSchedulesFileSchema.safeParse(parsed)
      if (!validated.success) throw invalid()
      this.tasks = validated.data as LocalSchedule[]
    }
    let prunedOnLoad = false
    for (const task of this.tasks) {
      const { context, standalone } = task
      context.permission = resolvePermissionMode(context.permission) ?? context.permission
      if (standalone) standalone.permission = resolvePermissionMode(standalone.permission) ?? standalone.permission
      const pruned = pruneTaskRuns(task.runs)
      if (pruned.length !== task.runs.length) {
        task.runs = pruned
        prunedOnLoad = true
      }
    }
    await this.markInterrupted(prunedOnLoad)
    this.onlineSince = Date.now()
    this.ready = true
    this.arm()
  }

  // Signing out disposes the team's running sessions without a final turn event.
  public interruptRuns() {
    return this.serialize(() => this.markInterrupted())
  }

  private async markInterrupted(forceSave = false) {
    let interrupted = false
    for (const task of this.tasks) {
      for (const run of task.runs) {
        // Older chat-only records kept the destination on the task. Preserve it across edits.
        if (!run.sessionId && run.messageId && task.sessionId) run.sessionId = task.sessionId
        if (run.state === 'running') {
          run.state = 'interrupted'
          if (run.id) run.unread = true
          interrupted = true
        }
      }
    }
    if (interrupted || forceSave) await this.save()
  }

  public resumed() {
    this.onlineSince = Date.now()
    this.arm()
  }

  public async stop() {
    await this.loading?.catch(() => {})
    this.ready = false
    clearTimeout(this.timer)
    await this.pending
  }

  private accepts(session: LocalSession | null): session is LocalSession {
    return !!session && session.spaceKey === this.options.spaceKey && this.options.canUseSession(session)
  }

  private chatContext(session: LocalSession): ScheduleContext {
    const { id, label } = this.options.account(session.agentType)
    const workspace = session.workspacePath || this.options.scratch
    const binding = id ? createHash('sha256').update(JSON.stringify([
      id, session.id, session.agentType, workspace, session.additionalDirectories ?? [],
      session.permissionMode, session.modelId, session.reasoningEffort, session.serviceTier,
      ...(session.spaceKey === PERSONAL_SPACE_KEY ? [] : [
        session.spaceKey, session.projectId, session.requirementId, session.requirementStageId,
        session.enterpriseProjectId, session.enterpriseDepartmentId
      ])
    ])).digest('hex') : null
    return {
      agent: session.agentType, account: label, permission: session.permissionMode,
      model: session.modelId, effort: session.reasoningEffort, tier: session.serviceTier,
      workspace, additionalDirectories: session.additionalDirectories, binding
    }
  }

  private standaloneContext(target: StandaloneTarget): ScheduleContext | null {
    const { agent, projectId, model, effort, permission, tier } = target
    if (!isAgentKind(agent) ||
        (model !== null && (typeof model !== 'string' || !model.trim())) ||
        (effort !== null && !EFFORT_ORDER.includes(effort)) ||
        !PERMISSION_MODES.includes(permission) ||
        (tier !== 'default' && tier !== 'priority')) return null
    const project = projectId ? this.options.project(projectId) : undefined
    if (projectId !== null && !project) return null
    if (target.worktree !== undefined && typeof target.worktree !== 'boolean') return null
    if (target.worktree && !project?.folderPath) return null
    const { id, label } = this.options.account(agent)
    const workspace = project?.folderPath || this.options.scratch
    const binding = id ? createHash('sha256').update(JSON.stringify([
      'standalone', this.options.spaceKey, id, projectId, workspace, agent, model, effort, permission, tier,
      ...(target.worktree ? ['worktree'] : [])
    ])).digest('hex') : null
    return { agent, account: label, workspace, permission, model, effort, tier, binding }
  }

  private async preview(target: ScheduleTarget): Promise<ScheduleContext> {
    if (target?.kind === 'standalone') {
      const context = this.standaloneContext(target)
      if (context && target.worktree) await localBranches(context.workspace)
      if (context) return context
    } else if (target?.kind === 'chat') {
      const session = await this.options.engine.getSession(target.sessionId)
      if (this.accepts(session)) return this.chatContext(session)
    }
    throw invalid()
  }

  private async save() {
    await writeAtomicFile(this.file, JSON.stringify(this.tasks), {
      beforeRename: async () => {
        privateFile(this.file)
      }
    })
  }

  private summary() {
    let unread = 0
    for (const task of this.tasks) {
      for (const run of task.runs) if (run.unread) unread++
    }
    return { spaceKey: this.options.spaceKey, unread }
  }

  private notifyRun(run: ScheduleRun) {
    this.options.changed({
      ...this.summary(), sessionId: run.sessionId,
      outcome: run.id && run.state !== 'running' ? { id: run.id, state: run.state } : undefined
    })
  }

  private async suggest(input: Extract<ScheduleQuery, { action: 'suggest' }>): Promise<ScheduleSnapshot> {
    const { target, binding } = input
    const validate = async () => {
      const { context } = await this.request({ action: 'preview', target })
      if (!this.options.isActive() || !binding || context?.binding !== binding) throw invalid()
      return context
    }
    const context = await validate()
    // Keep timer dispatch and turn-completion events independent of model latency.
    const suggestion = await suggestSchedule(this.options.engine, this.options.spaceKey, context, input)
    await validate()
    return { ...this.summary(), suggestion, tasks: [] }
  }

  public request(input: ScheduleQuery): Promise<ScheduleSnapshot> {
    if (input.action === 'suggest') return this.suggest(input)
    return this.serialize(async () => {
      if (!this.ready || !this.options.isActive()) throw invalid()
      if (input.action === 'list') return { ...this.summary(), tasks: input.summary ? [] : this.tasks }
      if (input.action === 'preview') return { ...this.summary(), context: await this.preview(input.target), tasks: [] }
      const task = 'id' in input ? this.tasks.find(row => row.id === input.id) : undefined
      const running = task?.runs.some(run => run.state === 'running')
      if (input.action !== 'create' && input.action !== 'read' && !task) throw invalid()
      if (input.action === 'run' && task) {
        if (running) throw invalid()
        await this.dispatch(task, Date.now(), true)
        return { ...this.summary(), tasks: this.tasks }
      }
      const before = structuredClone(this.tasks)
      if (input.action === 'read') {
        const ids = new Set(input.runIds)
        for (const row of this.tasks) {
          for (const run of row.runs) if (run.id && run.unread && ids.has(run.id)) delete run.unread
          row.runs = pruneTaskRuns(row.runs)
        }
      } else if (input.action === 'create' || input.action === 'update') {
        const { target, title, prompt, binding, calendar, intervalMinutes } = input.draft
        if (running || !title?.trim() || !prompt?.trim()) throw invalid()
        const context = await this.preview(target)
        if (!this.ready || !this.options.isActive() || !binding || context.binding !== binding) throw invalid()
        const next = firstRun(input.draft, Date.now())
        const fields = {
          sessionId: target.kind === 'chat' ? target.sessionId : null,
          standalone: target.kind === 'standalone' ? target : undefined,
          title: title.trim(), prompt: prompt.trim(), context, next, intervalMinutes, calendar, cancelled: false
        }
        if (task) Object.assign(task, fields)
        else this.tasks.unshift({ ...fields, id: randomUUID(), paused: false, runs: [] })
      } else if (task) {
        if (input.action === 'delete' && !running) {
          this.tasks = this.tasks.filter(row => row !== task)
        } else if (input.action === 'cancel' && task.next !== null) {
          task.next = null
          task.paused = false
          task.cancelled = true
        } else if (input.action === 'pause' && task.next !== null) {
          task.paused = true
        } else if (input.action === 'resume' && task.paused && task.next !== null) {
          const now = Date.now()
          task.paused = false
          if (task.next <= now) this.advance(task, now)
        } else throw invalid()
      }
      try {
        await this.save()
      } catch (error) {
        this.tasks = before
        throw error
      }
      this.arm()
      const summary = this.summary()
      this.options.changed(summary)
      return { ...summary, tasks: this.tasks }
    })
  }

  private advance(task: LocalSchedule, now: number) {
    if (task.calendar) {
      task.next = nextCalendarTime(task.calendar, now)
      return
    }
    const period = task.intervalMinutes * 60_000
    const due = task.next!
    task.next = period ? due + (Math.floor((now - due) / period) + 1) * period : null
  }

  private arm() {
    clearTimeout(this.timer)
    if (!this.ready) return
    const next = Math.min(...this.tasks.filter(t => !t.paused && t.next !== null).map(t => t.next!))
    if (!Number.isFinite(next)) return
    this.timer = setTimeout(() => {
      void this.serialize(async () => {
        for (const task of this.tasks) {
          const now = Date.now()
          if (this.ready && !task.paused && task.next !== null && task.next <= now) await this.dispatch(task, now)
        }
      }).catch(() => {
        // A run must never be started if its due time could not be consumed on disk.
        this.ready = false
      }).finally(() => this.arm())
    }, Math.min(2 ** 31 - 1, Math.max(0, next - Date.now())))
    this.timer.unref()
  }

  private async dispatch(task: LocalSchedule, now: number, manual = false) {
    const due = manual ? now : task.next!
    if (!manual) this.advance(task, now)
    const target = task.standalone
    const run: ScheduleRun = { id: randomUUID(), due, state: 'running', manual }
    const matches = (session: LocalSession) => {
      if (!this.ready || !this.options.canRun() || !this.options.online() || !this.accepts(session) ||
          session.id !== run.sessionId || !task.context.binding) return false
      if (!target) return this.chatContext(session).binding === task.context.binding
      const checkout = session.personalWorktree
      const locationMatches = target.worktree
        ? checkout?.sourcePath === task.context.workspace && checkout.workspacePath === session.workspacePath &&
          checkout.branch === run.worktreeBranch && checkout.root === session.worktreePath
        : (session.workspacePath || this.options.scratch) === task.context.workspace
      return this.standaloneContext(target)?.binding === task.context.binding &&
        session.projectId === target.projectId && session.agentType === target.agent &&
        locationMatches &&
        !session.additionalDirectories?.length && session.permissionMode === target.permission &&
        session.modelId === target.model && session.reasoningEffort === target.effort && session.serviceTier === target.tier
    }

    if ((!manual && (due <= this.onlineSince || now - due > 60_000)) || !this.options.online()) run.state = 'offline'
    else if (!this.options.canRun()) run.state = 'space'
    else if (task.runs.some(row => row.state === 'running')) run.state = 'busy'
    else if (!(await stat(task.context.workspace).catch(() => null))?.isDirectory()) run.state = 'missing'
    else if (target) {
      const context = this.standaloneContext(target)
      if (!context) run.state = 'missing'
      else if (!context.binding || context.binding !== task.context.binding) run.state = 'changed'
    } else {
      const session = task.sessionId && await this.options.engine.getSession(task.sessionId)
      if (!this.options.canRun()) run.state = 'space'
      else if (!session || !this.accepts(session)) run.state = 'missing'
      else if (session.status === 'running' || session.status === 'waiting_approval' ||
        (session.agentType === 'codex' && session.goal?.status === 'active') || session.queuedMessages.length > 0 || session.interrupted) run.state = 'busy'
      else {
        run.sessionId = session.id
        if (!matches(session)) run.state = 'changed'
      }
    }
    if (!manual && run.state === 'missing') task.next = null
    if (run.state !== 'running') run.unread = true
    const prevRuns = task.runs
    task.runs = pruneTaskRuns([run, ...prevRuns])
    // Persist the consumed slot before creating a chat or submitting any work.
    try {
      await this.save()
    } catch (error) {
      task.runs = prevRuns
      throw error
    }
    if (run.state === 'running') {
      try {
        if (!this.options.canRun()) run.state = 'space'
        else if (!this.ready || !this.options.online()) run.state = 'offline'
        else if (target) {
          if (this.standaloneContext(target)?.binding !== task.context.binding) run.state = 'changed'
          else {
            const { session } = await this.options.engine.openSession({
              spaceKey: this.options.spaceKey, titleSource: 'default',
              projectId: target.projectId, agentType: target.agent, modelId: target.model,
              ...(target.worktree && { workspacePath: task.context.workspace, isolate: { copyChanges: false } }),
              reasoningEffort: target.effort, serviceTier: target.tier, permissionMode: target.permission
            }, { worktrees: this.options.worktrees })
            run.sessionId = session.id
            run.worktreeBranch = session.personalWorktree?.branch
          }
        }
        if (run.state === 'running' && run.sessionId) {
          const sent = await this.options.engine.sendMessage(run.sessionId, { text: task.prompt }, matches)
          if (sent.ok && sent.assistantMessageId) run.messageId = sent.assistantMessageId
          else {
            run.state = 'failed'
            run.error = sent.error
          }
        }
      } catch (error) {
        run.state = 'failed'
        run.error = error instanceof Error ? error.message : String(error)
      }
      if (run.state !== 'running') run.unread = true
      task.runs = pruneTaskRuns(task.runs)
      await this.save()
    }
    this.notifyRun(run)
  }

  public onEvent(event: AgentStreamEvent) {
    if (event.type !== 'turn_completed' && event.type !== 'turn_failed') return
    if (!event.messageId || !this.tasks.some(task =>
      task.runs.some(run => run.sessionId === event.sessionId && run.state === 'running' &&
        (!run.messageId || run.messageId === event.messageId))
    )) return
    // An adapter can finish before sendMessage returns its message ID.
    void this.serialize(async () => {
      for (const task of this.tasks) {
        const run = task.runs.find(row => row.state === 'running' &&
          row.sessionId === event.sessionId && row.messageId === event.messageId)
        if (!run) continue
        run.state = event.type === 'turn_failed' ? 'failed' : event.stopped ? 'interrupted' : 'finished'
        run.unread = true
        if (event.type === 'turn_failed') run.error = event.error
        task.runs = pruneTaskRuns(task.runs)
        await this.save()
        this.notifyRun(run)
        break
      }
    })
    return true
  }
}
