import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { agentExecutable, childEnvironment } from './agent-environment.js'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { redactSecretsInText } from '@iipark/protocol'
import { OFFICE_TOOLS, type EmployeeWorkItem } from '../../shared/employees.js'
import { uiFailure } from '../ui-error.js'
import type { LocalSession } from '../../shared/types.js'

const text = z.string().trim().min(1)
const command = z.object({
  action: z.enum(['list', 'show', 'add', 'comment', 'set', 'answer', 'done', 'cancel']),
  item_id: text.optional(),
  question_id: text.optional(),
  title: text.optional(),
  done_means: text.optional(),
  expected_version: z.number().int().positive().optional(),
  status: z.enum(['in_progress', 'waiting', 'needs_you']).optional(),
  note: text.optional(),
  force: z.boolean().optional(),
  reason: text.optional(),
  wake_at: z.string().datetime({ offset: true }).optional(),
  links: z.array(text.url()).optional(),
  asks: z.array(z.object({
    question: text,
    options: z.array(text).optional(),
    recommended: z.number().int().positive().optional(),
    recommendation_reason: text.optional(),
    allow_multiple: z.boolean().optional()
  }).strict()).optional()
}).strict()
const { $schema, ...inputSchema } = zodToJsonSchema(command, { $refStrategy: 'none' })
export const workItemTool = {
  name: OFFICE_TOOLS.item,
  description: 'Track one deliverable or decision. list across your chats, show by item_id. add requires title and done_means. ' +
    'Use item_id for later actions in its chat. comment adds note or links. set status in_progress, waiting (note and optional ISO wake_at), ' +
    'or needs_you (note and independent asks). Prefer actionable options for decisions. Each set of options requires a 1-based recommended index ' +
    'and a concise recommendation_reason. Set allow_multiple only for choices that can be combined. Omit options for open-ended input. New asks replace open asks. ' +
    'done delivers a report meeting done_means to the owner. Use office_accept_delivery for sign-off or office_return_delivery for requested changes. Only the owner may archive or restore. cancel requires a reason. ' +
    'Closing checks linked GitHub PRs, workers and waits. Only if intentionally closing anyway, supply force and reason. ' +
    'answer records the latest owner message for question_id. Use expected_version when updating after a read. Only needs_you and done request an audience.',
  inputSchema
}

export const openItem = (item: EmployeeWorkItem) => item.status !== 'done' && item.status !== 'cancelled'
export const keepOnChatDeletion = (item: EmployeeWorkItem) =>
  openItem(item) || (item.status === 'done' && !item.archivedAt)

export function lastDelivery(item: EmployeeWorkItem) {
  return item.delivery ?? (item.status === 'done' ? { count: 1, at: item.updatedAt } : undefined)
}

// A commit notification only needs the transition, never task text, answers,
// reports or worker logs. Capture primitive values before the asynchronous save.
export function workSnapshot(item: EmployeeWorkItem) {
  const delivery = lastDelivery(item)
  return {
    id: item.id, status: item.status, at: item.updatedAt, delivery: delivery?.count, deliveredAt: delivery?.at,
    workerCount: item.workerIds.length, linkCount: item.links.length,
    questions: item.questions.map(q => q.questionId),
    decisions: item.comments.reduce((n, c) => n + Number(c.author === 'owner'), 0)
  }
}
export type WorkSnapshot = ReturnType<typeof workSnapshot>

export function newItem(title: string, doneMeans: string): EmployeeWorkItem {
  const now = new Date().toISOString()
  return {
    id: randomUUID(), title: redactSecretsInText(title), doneMeans: redactSecretsInText(doneMeans),
    createdAt: now, updatedAt: now, status: 'in_progress', version: 1,
    workerIds: [], links: [], comments: [], questions: []
  }
}

export function updateItem(item: EmployeeWorkItem, patch: Partial<EmployeeWorkItem>, comment?: string, author: 'owner' | 'bot' = 'bot'): EmployeeWorkItem {
  const at = new Date().toISOString()
  const comments = comment ? [...item.comments, { at, author, text: redactSecretsInText(comment) }] : item.comments
  const previous = lastDelivery(item)
  const delivery = patch.status === 'done' && item.status !== 'done'
    ? { count: (previous?.count ?? 0) + 1, at }
    : previous
  return { ...item, ...patch, ...(delivery && { delivery }),
    acceptedAt: patch.status && patch.status !== item.status ? undefined : item.acceptedAt,
    comments, updatedAt: at, version: item.version + 1 }
}

export function describeItem(chat: LocalSession, item: EmployeeWorkItem) {
  return { chat_id: chat.id, item_id: item.id, version: item.version, title: item.title, done_means: item.doneMeans,
    status: item.status, accepted_at: item.acceptedAt, archived_at: item.archivedAt, note: item.note, wake_at: item.wakeAt, worker_ids: item.workerIds, links: item.links,
    asks: item.questions.map(q => ({
      id: q.questionId, question: q.question,
      // Keep renderer-only metadata out of tool results and subsequent model context.
      options: q.options.map(({ labelNotice, descriptionNotice, ...option }) => option),
      allow_multiple: !!q.allowMultiple
    })) }
}

export function parseItemCommand(input: Record<string, unknown>) {
  return command.parse(input)
}

const execute = promisify(execFile)

// Only query an explicitly linked GitHub PR, in the Bot's isolated account.
// A link to a file, workflow or issue is not a pull request.
export async function verifyItemPullRequests(links: string[], account: () => NodeJS.ProcessEnv) {
  const requests = new Set<string>()
  for (const link of links) {
    const url = new URL(link)
    if (url.hostname !== 'github.com') continue
    const path = url.pathname.match(/^\/([a-zA-Z0-9_-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9]\d*)(?:\/|$)/)
    if (path) requests.add('https://github.com/' + path[1])
  }
  for (const url of requests) {
    let state: unknown
    try {
      const input = account()
      const { HOME, PATH, XDG_CONFIG_HOME, USERPROFILE, TMPDIR, SystemRoot, APPDATA } = childEnvironment(input)
      const { stdout } = await execute(agentExecutable('gh', input), ['pr', 'view', url, '--json', 'state'], {
        cwd: HOME, env: { HOME, PATH, XDG_CONFIG_HOME, USERPROFILE, TMPDIR, SystemRoot, APPDATA,
          GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }, timeout: 15000
      })
      state = JSON.parse(stdout).state
    } catch {
      // CLI unavailable or account lacks access. Never treat a failed lookup as a closed PR.
    }
    if (state === 'OPEN') throw new Error('关联的 PR 仍未关闭或合并，请继续跟进。' + url)
    if (state !== 'CLOSED' && state !== 'MERGED') throw new Error('无法核实关联的 PR，请检查园区账号的 GitHub CLI 和访问权限。' + url)
  }
}

export function editWorkItem(
  chat: LocalSession, item: EmployeeWorkItem, input: z.infer<typeof command>, hasLiveWorker: boolean
): EmployeeWorkItem {
  if (item.archivedAt) throw new Error('该事项已由老板归档，需先移回已完成。')
  if (input.expected_version !== undefined && input.expected_version !== item.version) {
    throw new Error('工作事项已变化，请重新查看。')
  }
  const status = input.action === 'done' ? 'done' : input.action === 'cancel' ? 'cancelled' : input.status
  const closing = status === 'done' || status === 'cancelled'
  if (input.force && (!closing || !input.reason)) throw new Error('强制结束事项时请明确说明原因。')
  const detail = input.note ?? (status === 'cancelled' ? input.reason : undefined)
  const note = detail && redactSecretsInText(detail)
  const links = input.links ? [...new Set([...item.links, ...input.links.map(url => {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('请提供有效的工作链接。')
    return redactSecretsInText(url)
  })])] : item.links
  if (input.action === 'answer') {
    const question = item.questions.find(q => q.questionId === input.question_id)
    const anchor = chat.messages.findIndex(m => m.id === item.anchorMessageId)
    const message = chat.messages.slice(Math.max(0, anchor)).flatMap(m => [m, ...(m.corrections ?? [])])
      .filter(m => m.role === 'user' && !m.automated && m.createdAt >= (item.askedAt ?? item.updatedAt)).at(-1)
    if (!question || !message?.text?.trim()) throw new Error('没有可记录的老板答复。')
    return answeredItem(item, question, message.text)
  }
  if (input.action === 'comment') {
    if (!note && !input.links?.length) throw new Error('请提供说明或工作链接。')
    return updateItem(item, { links }, note)
  }
  if (!status) throw new Error('请指定工作状态。')
  if (!openItem(item) && status !== 'in_progress') throw new Error('事项已结束，请先明确恢复工作。')
  if (item.questions.length && status !== 'needs_you' && status !== 'cancelled') throw new Error('仍有待老板回答的问题。')
  if (hasLiveWorker && (status === 'waiting' || (closing && !input.force))) {
    throw new Error('仍有机器人正在处理该事项，请先处理未结束的工作。')
  }
  if (status !== 'needs_you' && input.asks?.length) throw new Error('只有需要老板决策时才能提交问题。')
  if (status !== 'waiting' && input.wake_at) throw new Error('只有等待外部结果时才能设置唤醒时间。')
  if ((status === 'done' || status === 'needs_you' || status === 'waiting') && !note) {
    throw new Error('请说明交付结果、待定问题或等待原因。')
  }
  if (status === 'cancelled' && !note) throw new Error('请说明取消原因。')
  if (closing && item.status === 'waiting' && !input.force) throw new Error('请先结束外部等待，确认完成条件。')
  const wakeAt = status === 'waiting' ? input.wake_at ?? new Date(Date.now() + 3 * 86400000).toISOString() : undefined
  if (wakeAt && Date.parse(wakeAt) <= Date.now()) throw new Error('请选择未来的唤醒时间。')
  const questions: EmployeeWorkItem['questions'] = (input.asks ?? []).map(ask => {
    const options = ask.options ?? []
    if (ask.allow_multiple && options.length < 2) throw new Error('多选问题至少需要两个选项。')
    if (ask.recommended && ask.recommended > options.length) throw new Error('推荐选项不存在。')
    if (options.length && (!ask.recommended || !ask.recommendation_reason)) {
      throw new Error('提供选项时，请用 recommended 指定推荐项序号（从 1 开始），并用 recommendation_reason 说明理由。')
    }
    if (!options.length && ask.recommendation_reason) throw new Error('请先提供选项再说明推荐理由。')
    const id = 'item-ask:' + randomUUID()
    const reason = ask.recommended ? redactSecretsInText(ask.recommendation_reason!) : undefined
    return { id, questionId: id, type: 'ask_question', status: 'pending', allowFreeText: true,
      allowMultiple: ask.allow_multiple,
      title: item.title, question: redactSecretsInText(ask.question),
      options: options.map((choice, i) => ({
        optionId: String(i + 1), label: redactSecretsInText(choice),
        ...(ask.recommended === i + 1 && reason !== undefined && {
          recommended: true, description: '推荐 · ' + reason,
          descriptionNotice: uiFailure('recommendation', reason).mainNotice
        })
      })) }
  })
  const notify = status === 'done' || (status === 'needs_you' && !questions.length)
  return updateItem(item, { status, note, links, wakeAt, questions,
    title: input.title ? redactSecretsInText(input.title) : item.title,
    doneMeans: input.done_means ? redactSecretsInText(input.done_means) : item.doneMeans,
    noticeId: notify ? 'item-report:' + randomUUID() : undefined,
    askedAt: questions.length ? new Date().toISOString() : undefined,
    anchorMessageId: notify || questions.length ? chat.messages.at(-1)?.id : undefined
  }, input.force ? [note !== input.reason && note, '强制结束原因：' + input.reason].filter(Boolean).join('\n') : note)
}

export function answeredItem(item: EmployeeWorkItem, question: EmployeeWorkItem['questions'][number], answer: string) {
  const questions = item.questions.filter(q => q !== question)
  return updateItem(item, { questions, status: questions.length ? 'needs_you' : 'in_progress',
    ...(!questions.length && { note: undefined, askedAt: undefined, anchorMessageId: undefined })
  },
    question.question + '\n' + answer, 'owner')
}
