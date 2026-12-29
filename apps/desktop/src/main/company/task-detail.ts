import { liveErrorNotice, uiError } from '../ui-error.js'
import { redactSecretsInText } from '@iipark/protocol'
import type { RobotTraceEntry, SecretaryThread, TaskDetail, TaskSummary } from '../../shared/company.js'
import { activityForState } from '../../shared/company-logic.js'
import type { EmployeeState } from '../../shared/employees.js'
import { projectMounts } from '../../shared/requirement-projects.js'
import { extractConclusionMarkdown } from '../../shared/turn-blocks.js'
import type { LocalMessage, LocalSession } from '../../shared/types.js'
import { botConversations, collectChatRobots } from './robot-trace.js'

/** Only in-progress employee chats may receive direct secretary feedback without boss confirmation. */
export const ACTIVE_CORRECTION_STATES: ReadonlySet<EmployeeState> = new Set([
  'running',
  'queued',
  'waiting',
  'approval'
])

export function messageText(message?: LocalMessage): string {
  if (!message) return ''
  return message.role === 'assistant'
    ? extractConclusionMarkdown(message.blocks) || message.text || ''
    : message.text || extractConclusionMarkdown(message.blocks)
}

function goalOf(chat: LocalSession) {
  return chat.messages.find(m => m.role === 'user' && !m.automated)
    ?? chat.messages.find(m => m.role === 'user')
}

// Child mirrors can lag behind their session. Only the original request can be answered.
export function* pendingChatPrompts(branch: readonly LocalSession[]) {
  for (const session of branch) for (const message of session.messages) {
    const groups = [message.blocks, ...(message.subagents ?? []).filter(agent => !agent.childSessionId).map(agent => agent.blocks ?? [])]
    for (const blocks of groups) for (const prompt of blocks) {
      if ((prompt.type === 'approval' || prompt.type === 'ask_question') && prompt.status === 'pending') {
        yield { session, message, prompt }
      }
    }
  }
}

// A campus row is a read-only view of the native chat and its workers.
export function chatSummary(
  branch: readonly LocalSession[], robots: RobotTraceEntry[], hasPrompt = !pendingChatPrompts(branch).next().done
): TaskSummary {
  const chat = branch[0]!
  const working = robots.filter(r => r.state === 'running' || r.state === 'queued' || r.state === 'asking')
  const items = chat.workItems?.filter(item => !item.archivedAt) ?? []
  const decision = items.find(i => i.status === 'needs_you' && (i.questions.length || i.noticeId))
  const open = items.find(i => i.status === 'in_progress' && working.some(w => w.sessionId && i.workerIds.includes(w.sessionId))) ??
    items.find(i => i.status === 'in_progress')
  const waiting = items.find(i => i.status === 'waiting')
  const planned = items.find(i => i.status === 'planned')
  const delivered = items.filter(item => item.status === 'done')
  const unacceptedDelivered = delivered.filter(item => !item.acceptedAt).at(-1)
  const current = decision ?? open ?? waiting ?? unacceptedDelivered ?? planned ?? delivered.at(-1) ?? items.at(-1)
  const closed = Boolean(chat.closedAt)
  const state = decision || hasPrompt ? 'approval'
    : chat.status === 'running' || working.length ? 'running'
    : !closed && (chat.status === 'error' || chat.interrupted) ? 'interrupted'
    : chat.queuedMessages.length ? 'queued'
    : open ? 'interrupted' : waiting ? 'waiting'
    : current?.status === 'done' ? (current.acceptedAt ? 'completed' : 'delivered')
    : current?.status === 'cancelled' ? 'cancelled' : 'idle'
  const title = current?.title || (chat.titleSource !== 'default' && chat.title) || messageText(goalOf(chat)) || chat.title
  const latest = chat.messages.at(-1)
  const plan = latest?.planSteps
  const text = state === 'interrupted' ? chat.lastError || current?.note || title :
    decision?.note || working[0]?.latestProgress || working[0]?.title || current?.note || messageText(latest) || title
  return {
    taskId: chat.id, sessionId: chat.id, chatSessionId: chat.id, botId: chat.employeeChatBotId!,
    title: redactSecretsInText(title).slice(0, 80), label: redactSecretsInText(text).slice(0, 160),
    state, activity: activityForState(state), robotCount: working.length,
    ...(plan?.length && { progress: { met: plan.filter(step => step.status === 'completed').length, total: plan.length } }),
    ...(state === 'approval' ? { tone: 'gold' } : state === 'interrupted' ? { tone: 'red' } : {}),
    since: Date.parse(latest?.createdAt ?? chat.createdAt), updatedAt: current && current.updatedAt > chat.updatedAt ? current.updatedAt : chat.updatedAt,
    ...(chat.closedAt ? { closedAt: chat.closedAt } : {}),
    mounts: projectMounts(chat).map(m => ({ projectId: m.projectId, access: m.access ?? 'write' }))
  }
}

// Only return Bot replies for conversations explicitly linked to this secretary thread or meeting.
export function linkedTaskContext(sessions: readonly LocalSession[], ids: readonly string[]) {
  const chats = botConversations(sessions)
  return ids.flatMap(id => {
    const branch = chats.get(id)
    if (!branch) return []
    const chat = branch[0]!
    const { taskId, botId, title, state, mounts, label, updatedAt, closedAt } = chatSummary(branch, collectChatRobots(branch))
    const delivery = chat.workItems?.filter(item => item.status === 'done').map(item => item.note).join('\n')
    const items = chat.workItems?.map(({ id, title, doneMeans, status, note, wakeAt, acceptedAt, archivedAt, assignedTo }) =>
      ({ id, title, doneMeans, status, note, wakeAt, acceptedAt, archivedAt, ...(assignedTo ? { assignedTo } : {}) }))
    return [{ taskId, botId, title, state, mounts, label, updatedAt, items,
      ...(closedAt ? { closedAt } : {}),
      ...(delivery && { delivery: redactSecretsInText(delivery) }) }]
  })
}

export type ReadLinkedTasks = (ids: readonly string[]) => ReturnType<typeof linkedTaskContext>

export interface SecretaryHistoryQuery {
  taskId?: string
  threadId?: string
  botId?: string
  order?: 'created' | 'updated'
  offset?: number
}

function excerpt(text: string, length: number) {
  const safe = redactSecretsInText(text)
  return safe.length > length ? safe.slice(0, length) + '…' : safe
}

export function createSecretaryHistory(
  readSessions: () => readonly LocalSession[], readThreads: () => Iterable<SecretaryThread>
) {
  // Saved receipts are read from JSON. A missing task list is not evidence of a dispatch.
  function receiptTasks(card?: SecretaryThread['cards'][number]) {
    const ids = card?.result?.taskIds
    return Array.isArray(ids) ? ids : []
  }

  const conversations = () => botConversations(readSessions().filter(s => {
    if (s.groupSessionId || s.sessionRole === 'requirement_bot') return false
    if (!s.employeeChatBotId) return s.sessionRole === 'subagent'
    return s.sessionRole !== 'subagent' && (s.messages.length || s.workItems?.length || s.queuedMessages.length)
  }))

  function read({ taskId, threadId, botId, order = 'created', offset = 0 }: SecretaryHistoryQuery) {
    if (taskId && threadId) throw uiError('chatId', new Error('Choose one taskId or one threadId.'))
    const chats = conversations()
    const threads = [...readThreads()].filter(t => !t.archived).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    const end = offset + 6
    const next = (...sizes: number[]) => Math.max(...sizes) > end ? { nextOffset: end } : {}
    const forBot = (id: string) => chats.has(id) && (!botId || chats.get(id)![0]!.employeeChatBotId === botId)

    if (threadId) {
      const thread = threads.find(t => t.id === threadId)
      if (!thread) throw uiError('secretaryChat', new Error('Secretary conversation unavailable.'))
      const messages = thread.messages.filter(m => m.role !== 'system').reverse()
      const taskIds = thread.linkedTaskIds.filter(forBot).reverse()
      return {
        threadId, title: excerpt(thread.title, 80), taskIds: taskIds.slice(offset, end),
        messages: messages.slice(offset, end).map(({ role, at, text, cardId }) => ({
          role, at, text: excerpt(text, 500),
          ...(cardId && { taskIds: receiptTasks(thread.cards.find(c => c.id === cardId)).filter(forBot) })
        })),
        ...next(messages.length, taskIds.length)
      }
    }

    if (taskId) {
      if (!forBot(taskId)) throw uiError('employeeChat', new Error('Employee conversation unavailable.'))
      const branch = chats.get(taskId)!
      const chat = branch[0]!
      const robots = collectChatRobots(branch)
      const { title, state, label, mounts, closedAt } = chatSummary(branch, robots)
      const messages = chat.messages.flatMap(m => [m, ...(m.corrections ?? [])])
        .filter(m => m.role !== 'system' && !m.automated).reverse()
      const items = [...(chat.workItems ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      const page = items.slice(offset, end)
      const owner = chat.employeeChatBotId!
      return {
        taskId, botId: owner, title, state, label, mounts,
        ...(closedAt ? { closedAt } : {}),
        goal: excerpt(messageText(goalOf(chat)), 500),
        messages: messages.slice(offset, end).map(m => ({ role: m.role, at: m.createdAt, text: excerpt(messageText(m), 400) })),
        items: page.map(i => ({
          workItemId: i.id, title: excerpt(i.title, 100), status: i.status, acceptedAt: i.acceptedAt, archivedAt: i.archivedAt,
          ...(i.assignedTo ? { assignedTo: i.assignedTo } : {}),
          doneMeans: excerpt(i.doneMeans, 240), note: i.note && excerpt(i.note, 160)
        })),
        robots: robots.slice(offset, end).map(r => ({
          robotId: r.robotId, workerRobotId: r.workerRobotId, title: excerpt(r.title, 100), state: r.state,
          workItemId: r.source === 'subagent' ? items.find(i => r.sessionId && i.workerIds.includes(r.sessionId))?.id : undefined
        })),
        ...next(messages.length, items.length, robots.length)
      }
    }

    // A worker's progress updates its chat repeatedly. Preserve dispatch order by default.
    const sortBy = order === 'created' ? 'createdAt' : 'updatedAt'
    const recent = [...chats.values()].filter(branch => forBot(branch[0]!.id))
      .sort((a, b) => b[0]![sortBy].localeCompare(a[0]![sortBy]))
    const sources = botId ? threads.filter(t => t.linkedTaskIds.some(forBot)) : threads
    return {
      tasks: recent.slice(offset, end).map(branch => {
        const chat = branch[0]!
        const { taskId, botId, title, state, updatedAt, closedAt } = chatSummary(branch, collectChatRobots(branch))
        return {
          taskId, botId, title, state, createdAt: chat.createdAt, updatedAt,
          ...(closedAt ? { closedAt } : {}),
          request: excerpt(messageText(goalOf(chat)), 100),
          threadId: sources.find(t => t.cards.some(c => receiptTasks(c).includes(taskId)))?.id
        }
      }),
      threads: sources.slice(offset, end).map(t => ({
        threadId: t.id, title: excerpt(t.title, 60), updatedAt: t.updatedAt, taskIds: t.linkedTaskIds.filter(forBot).slice(-3)
      })),
      ...next(recent.length, sources.length)
    }
  }

  function resolve(
    taskId: string,
    workItemId?: string,
    options?: { activeOnly?: boolean; allowedTaskIds?: readonly string[] }
  ) {
    if (options?.allowedTaskIds && !options.allowedTaskIds.includes(taskId)) {
      throw uiError('employeeChat', new Error('Task is not linked to this secretary thread; propose a dispatch card for boss confirmation instead.'))
    }
    const branch = conversations().get(taskId)
    const chat = branch?.[0]
    if (!branch || !chat?.employeeChatBotId) {
      throw uiError('employeeChat', new Error('Employee conversation unavailable.'))
    }
    const state = chatSummary(branch, collectChatRobots(branch)).state
    if (options?.activeOnly && (chat.closedAt || !ACTIVE_CORRECTION_STATES.has(state))) {
      throw uiError('employeeChat', new Error('Employee conversation is not active; cannot wake idle or finished conversations without boss confirmation.'))
    }
    if (workItemId && !chat.workItems?.some(item => item.id === workItemId)) {
      throw uiError('employeeChat', new Error('Work item not found in this employee conversation.'))
    }
    return { taskId, botId: chat.employeeChatBotId, workItemId, state }
  }

  return { recent: () => read({}), read, resolve }
}

export function buildTaskDetail(branch: LocalSession[], live: TaskDetail['live']): TaskDetail {
  const chat = branch[0]!
  const robots = collectChatRobots(branch)
  const summary = chatSummary(branch, robots)
  const goal = goalOf(chat)
  // A note, title or progress update can equal the error by coincidence. Never undo redaction or truncation.
  const statusNotice = summary.state === 'interrupted' && chat.lastError && summary.label === chat.lastError
    ? liveErrorNotice(chat) : undefined
  return {
    summary, robots, live, workItems: chat.workItems,
    ...(chat.titleSource !== 'default' && { sessionTitle: chat.title }),
    statusText: summary.label, ...(statusNotice && { statusNotice }),
    goal: redactSecretsInText(messageText(goal)) || summary.title,
    attachments: goal?.attachments, workDir: chat.workspacePath ?? undefined,
    mounts: summary.mounts,
    timeline: chat.messages.filter(m => m.role !== 'system' && !m.automated)
      .map(m => ({ at: m.createdAt, text: redactSecretsInText(messageText(m)) }))
      .filter(row => row.text)
  }
}
