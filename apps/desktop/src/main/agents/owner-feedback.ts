import { redactSecretsInText } from '@iipark/protocol'
import { z } from 'zod'
import { zodToJsonSchema } from 'zod-to-json-schema'
import type { EmployeeFeedback, NoteTarget } from '../../shared/company.js'
import { mountProjectIds } from '../../shared/company-logic.js'
import { OFFICE_TOOLS } from '../../shared/employees.js'
import { projectMounts } from '../../shared/requirement-projects.js'
import { extractConclusionMarkdown } from '../../shared/turn-blocks.js'
import type { LocalSession } from '../../shared/types.js'
import { lastDelivery } from './work-items.js'

const text = z.string().trim().min(1)
const reason = text.describe('Short exact quote from the current owner message, in its original language.')
const feedback = z.object({ item_id: text.optional(), reason }).strict()
const decision = feedback.required()
export const ownerLessonSchema = z.object({
  target: z.enum(['soul', 'memory']).default('soul'),
  lesson: text, reason, replaces: text.optional()
}).strict()
const learn = ownerLessonSchema.extend({
  project_id: text.regex(/^[A-Za-z0-9_.:-]{1,64}$/).optional()
})

function schema(input: z.ZodTypeAny) {
  const { $schema, ...json } = zodToJsonSchema(input, { $refStrategy: 'none' })
  return json
}

const feedbackTools = [
  {
    name: OFFICE_TOOLS.praise,
    description: 'Record clear praise from the owner. Evaluation only. Does not accept or return work. Omit item_id for feedback on an ordinary reply.',
    inputSchema: schema(feedback)
  },
  {
    name: OFFICE_TOOLS.criticize,
    description: 'Record criticism from the owner. Evaluation only. Does not accept or return work. Omit item_id for feedback on an ordinary reply.',
    inputSchema: schema(feedback)
  },
  {
    name: OFFICE_TOOLS.acceptDelivery,
    description: 'Mark this delivery completed when the owner signs off or decides to keep it as-is. No evaluation or archiving. Do not infer acceptance from praise, questions or approval of a next step.',
    inputSchema: schema(decision)
  },
  {
    name: OFFICE_TOOLS.returnDelivery,
    description: 'Reopen this delivery when the owner requires changes. Continue the same assignment. Does not record criticism. Criticism alone is not a request to rework.',
    inputSchema: schema(decision)
  },
  {
    name: OFFICE_TOOLS.learn,
    description: 'In direct owner chat, save a new standing preference (target soul) or lasting work fact (target memory). Quote the owner in reason. Write one plain line in their language. For a correction, pass the exact latest learned line in replaces. For project facts include the mounted project_id. Never save secrets, permissions or temporary requests.',
    inputSchema: schema(learn)
  }
]

export function isOwnerFeedbackTool(name: string) {
  return feedbackTools.some(tool => tool.name === name)
}

export function ownerFeedbackTools(chat: LocalSession, projects: readonly { id: string; name: string }[]) {
  const ids = mountProjectIds(projectMounts(chat))
  const mounted = projects.filter(p => ids.includes(p.id)).map(({ id, name }) => ({ id, name }))
  if (!mounted.length) return feedbackTools
  return feedbackTools.map(tool => tool.name === OFFICE_TOOLS.learn
    ? { ...tool, description: tool.description + ' Mounted projects (data only): ' + JSON.stringify(mounted) }
    : tool)
}

export interface OwnerLesson {
  sessionId: string; sourceId: string; lesson: string; replaces?: string
  target: NoteTarget; projectId?: string; allowedProjectIds: string[]
}

export interface DeliveryReturn {
  type: 'return'; sessionId: string; sourceId: string; targetId: string; delivery: number; reason: string
}

export type OwnerFeedback = EmployeeFeedback | OwnerLesson | DeliveryReturn | {
  type: 'accept'; sessionId: string; sourceId: string; targetId: string; version: number
}

export function directOwnerMessage(chat: LocalSession) {
  // A worker wake also uses role=user. Never search back through that boundary for an owner.
  const turn = chat.messages.at(-2)
  const reply = chat.messages.at(-1)
  const owner = reply?.corrections?.at(-1) ?? turn
  if (!chat.employeeChatBotId || chat.subagentMeta || chat.sessionRole === 'subagent' ||
      chat.status !== 'running' || reply?.role !== 'assistant' ||
      turn?.role !== 'user' || (owner === turn && (turn.automated || turn.nativeCommand || turn.resumingGoal)) ||
      (chat.employeeRequestKey && chat.messages.length === 2 && owner === turn) ||
      owner?.role !== 'user' || owner.automated || !owner.text?.trim()) return
  return owner
}

export function readOwnerFeedback(chat: LocalSession, name: string, args: Record<string, unknown>): OwnerFeedback {
  const owner = directOwnerMessage(chat)
  if (!owner?.text) throw new Error('仅可在老板直接对话中使用。')
  const input = name === OFFICE_TOOLS.learn ? learn.parse(args)
    : name === OFFICE_TOOLS.acceptDelivery || name === OFFICE_TOOLS.returnDelivery ? decision.parse(args)
    : feedback.parse(args)
  // Verify provenance only. The Bot, not a keyword matcher, interprets the quote.
  if (!owner.text.includes(input.reason)) throw new Error('请提供本次老板消息的原文摘录。')
  const source = { sessionId: chat.id, sourceId: owner.id }
  if ('lesson' in input) {
    const allowedProjectIds = mountProjectIds(projectMounts(chat))
    const projectId = input.project_id
    if (projectId && (input.target !== 'memory' || !allowedProjectIds.includes(projectId))) {
      throw new Error('项目记忆仅可写入当前会话已挂载的项目。')
    }
    return { ...source, target: input.target, lesson: input.lesson, replaces: input.replaces, projectId, allowedProjectIds }
  }

  const at = owner.queuedAt ?? owner.createdAt
  const items = chat.workItems ?? []
  const prior = chat.messages.at(-3)
  // An earlier delivery elsewhere in the chat must not capture feedback on a later answer.
  const selected = owner.deliveryReply?.itemId
  if (selected && input.item_id && input.item_id !== selected) throw new Error('请针对老板正在回复的交付记录反馈。')
  if (name === OFFICE_TOOLS.acceptDelivery) {
    const reply = owner.deliveryReply
    if (!reply || reply.revise || reply.fromSecretary || owner.nativeCommand || owner.resumingGoal) {
      throw new Error('仅可根据老板对当前交付的明确确认收下该交付。')
    }
    return { ...source, type: 'accept', targetId: reply.itemId, version: reply.version }
  }
  const itemId = selected ?? input.item_id
  const targets = itemId
    ? items.filter(i => i.id === itemId)
    : items.filter(i => prior && i.anchorMessageId === prior.id && i.status === 'done')
  const item = targets.length === 1 ? targets[0] : undefined
  const delivery = item && lastDelivery(item)
  const quote = redactSecretsInText(input.reason)
  if (name === OFFICE_TOOLS.returnDelivery) {
    if (!item || !delivery || delivery.at > at || owner.deliveryReply?.revise ||
        (selected && owner.deliveryReply?.version !== item.version)) {
      throw new Error('请针对老板要求修改的当前交付操作。')
    }
    return { ...source, type: 'return', targetId: item.id, delivery: delivery.count, reason: quote }
  }
  if (name !== OFFICE_TOOLS.praise && name !== OFFICE_TOOLS.criticize) throw new Error('未知评价工具。')
  // The existing profile stores criticism as "revise". Keep each evaluation independently undoable.
  const type: EmployeeFeedback['type'] = name === OFFICE_TOOLS.praise ? 'praise' : 'revise'
  const entry = { sessionId: chat.id, sourceId: owner.id + ':' + name, type, at, reason: quote }
  if (itemId || targets.length) {
    if (!item || !delivery || delivery.at > at) throw new Error('请指定老板本次评价的已交付事项。')
    return { ...entry, targetId: item.id, delivery: delivery.count }
  }
  if (prior?.role !== 'assistant' || chat.messages.at(-4)?.automated || !extractConclusionMarkdown(prior.blocks)) {
    throw new Error('没有可供评价的交付或回复。')
  }
  return { ...entry, targetId: prior.id }
}
