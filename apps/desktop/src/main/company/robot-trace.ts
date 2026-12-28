import { liveErrorNotice, nativeErrorNotice, uiError } from '../ui-error.js'
import type {
  RobotState,
  RobotTraceEntry,
  RobotTraceResult
} from '../../shared/company.js'
import type { LocalMessageBlock, LocalSession, NativeSubagent } from '../../shared/types.js'

export function subagentRobotState(status?: string): RobotState['state'] | 'gone' {
  switch (status) {
    case 'cancelled': case 'canceled': case 'stopped': case 'shutdown': return 'gone'
    case 'completed': case 'succeeded': case 'done': return 'done'
    case 'failed': case 'error': case 'errored': case 'interrupted': return 'failed'
    case 'requires_action': case 'waiting_approval': case 'waiting_parent': case 'asking': return 'asking'
    case 'queued': case 'pending': return 'queued'
    default: return 'running'
  }
}

/** Only the native parent relation can grant access to a child session. */
export function botConversations(sessions: readonly LocalSession[]) {
  const children = new Map<string, LocalSession[]>()
  for (const session of sessions) {
    const parent = session.subagentMeta?.parentSessionId
    if (!parent || session.sessionRole !== 'subagent') continue
    const list = children.get(parent) ?? []
    list.push(session)
    children.set(parent, list)
  }
  const chats = new Map<string, LocalSession[]>()
  for (const session of sessions) {
    if (!session.employeeChatBotId || session.subagentMeta) continue
    const branch = [session]
    for (const node of branch) branch.push(...(children.get(node.id) ?? []))
    chats.set(session.id, branch)
  }
  return chats
}

function childModel(agent: NativeSubagent, child?: LocalSession | null) {
  if (child) return { agentType: child.agentType, modelId: child.modelId }
  return {
    ...(agent.agentType && { agentType: agent.agentType }),
    ...(agent.model && { modelId: agent.model })
  }
}

type TraceTurn = Pick<NativeSubagent, 'blocks' | 'planSteps' | 'planExplanation'>

function turnDiffs(turns: Pick<NativeSubagent, 'turnDiff' | 'blocks'>[]): Pick<RobotTraceResult, 'turnDiff'> {
  const diff = turns.filter(turn => !turn.blocks?.some(b => b.type === 'file_change' && b.diff))
    .map(turn => turn.turnDiff).filter(Boolean).join('\n')
  return diff ? { turnDiff: diff } : {}
}

function latestProgress(turns: TraceTurn[]): string | undefined {
  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]!
    const blocks = turn.blocks ?? []
    for (let j = blocks.length - 1; j >= 0; j--) {
      const block = blocks[j]!
      if ((block.type === 'text' && block.commentary) || (block.type === 'thinking' && block.summary === true)) {
        const text = block.text.trim()
        if (text) return text.slice(0, 240)
      }
    }
    const explanation = turn.planExplanation?.trim()
    if (explanation) return explanation.slice(0, 240)
  }
}

function latestPlan(turns: TraceTurn[]): Pick<RobotTraceResult, 'planSteps' | 'planExplanation'> {
  for (let i = turns.length - 1; i >= 0; i--) {
    const { planSteps, planExplanation } = turns[i]!
    if (planSteps?.length || planExplanation?.trim()) {
      return {
        ...(planSteps?.length ? { planSteps: structuredClone(planSteps) } : {}),
        ...(planExplanation?.trim() ? { planExplanation } : {})
      }
    }
  }
  return {}
}

// The same worker can be reported by several turns. Its most recent mirror wins.
function agentsIn(branch: readonly LocalSession[]) {
  const entries = new Map<string, { parent: LocalSession; messageId?: string; agent: NativeSubagent; child?: LocalSession }>()
  const sessions = new Map(branch.map(s => [s.id, s]))
  for (const parent of branch) {
    for (const message of parent.messages) {
      for (const agent of message.subagents ?? []) {
        const child = agent.childSessionId ? sessions.get(agent.childSessionId) : undefined
        if (agent.childSessionId && (child?.subagentMeta?.parentSessionId !== parent.id ||
          (child.subagentMeta.subagentId || child.id) !== agent.id)) continue
        entries.set(agent.id, { parent, messageId: message.id, agent, child })
      }
    }
  }
  // Handover may move a live worker to Home before it sends its next update.
  for (const child of branch) {
    const meta = child.subagentMeta
    if (!meta || entries.has(meta.subagentId)) continue
    const parent = sessions.get(meta.parentSessionId)
    if (!parent) continue
    const status = child.subagentStopped ? 'cancelled' : child.status !== 'idle' ? child.status :
      child.subagentReportDone?.outcome ?? (child.queuedMessages.length ? 'queued' : 'completed')
    entries.set(meta.subagentId, { parent, child, agent: {
      id: meta.subagentId, title: meta.assignmentTitle || child.title, role: meta.role, source: 'iipark', status,
      childSessionId: child.id, worktreeBranch: child.worktreeBranch
    } })
  }
  return entries
}

export function collectChatRobots(branch: readonly LocalSession[]): RobotTraceEntry[] {
  const robots: RobotTraceEntry[] = []
  for (const { parent, agent, child } of agentsIn(branch).values()) {
    const state = subagentRobotState(agent.status)
    if (state === 'gone') continue
    robots.push({
      robotId: `s:${agent.id}`, source: child ? 'subagent' : 'native',
      ...(parent.subagentMeta && { workerRobotId: `s:${parent.subagentMeta.subagentId}` }),
      title: child?.subagentMeta?.assignmentTitle || agent.title || agent.role || agent.id, state, status: agent.status,
      ...(child && child.titleSource !== 'default' && { sessionTitle: child.title }),
      sessionId: child?.id ?? parent.id, branch: child?.worktreeBranch ?? agent.worktreeBranch,
      ...childModel(agent, child),
      report: child?.subagentReportDone?.summary ?? agent.message ?? undefined,
      latestProgress: latestProgress([agent, ...(child?.messages.slice(-1) ?? [])])
    })
  }
  return robots
}

export async function readRobotTrace(
  branch: readonly LocalSession[], robotId: string,
  readSubagentTrace?: (parentSessionId: string, subagentId: string) => Promise<LocalMessageBlock[] | null>
): Promise<RobotTraceResult> {
  const match = agentsIn(branch).get(robotId.startsWith('s:') ? robotId.slice(2) : robotId)
  if (!match) throw uiError('worker', new Error('当前会话中没有该执行者。'))
  const { parent, agent, child } = match
  const turns = child?.messages.filter(m => m.role === 'assistant') ?? []
  const blocks = child ? turns.flatMap(turn => turn.blocks) : await readSubagentTrace?.(parent.id, agent.id)
  const trace = blocks?.length ? blocks : agent.blocks ?? []
  const errorNotice = child ? liveErrorNotice(child) : nativeErrorNotice(agent)
  return {
    robotId: `s:${agent.id}`, source: child ? 'subagent' : 'native',
    parentSessionId: parent.id, parentMessageId: match.messageId,
    title: child?.subagentMeta?.assignmentTitle || agent.title || agent.role || agent.id, status: agent.status,
    sessionId: child?.id ?? parent.id, branch: child?.worktreeBranch ?? agent.worktreeBranch,
    ...childModel(agent, child), ...latestPlan([agent, ...turns]),
    ...turnDiffs(turns.length ? turns : [{ ...agent, blocks: trace }]),
    instruction: child?.messages.find(m => m.role === 'user')?.text ?? agent.description ?? undefined,
    report: child?.subagentReportDone?.summary ?? agent.message ?? undefined,
    error: child?.lastError ?? agent.error ?? undefined,
    ...(errorNotice && { errorNotice }),
    blocks: structuredClone(trace)
  }
}
