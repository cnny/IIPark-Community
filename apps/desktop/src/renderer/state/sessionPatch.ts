import {
  SESSION_TOOL_OUTPUT_MAX_CHARS,
  type AgentStreamEvent,
  type LocalMessage,
  type LocalMessageBlock,
  type LocalSession,
  type NativeSubagent
} from '../../shared/types.js'

export type SessionPatchResult =
  | { status: 'ignored' }
  | { status: 'patched'; session: LocalSession }
  | { status: 'resync' }

function findMessageIndex(messages: readonly LocalMessage[], messageId?: string): number {
  if (messageId) {
    const lastIdx = messages.length - 1
    if (lastIdx >= 0 && messages[lastIdx]!.id === messageId) return lastIdx
    for (let i = lastIdx - 1; i >= 0; i--) {
      if (messages[i]!.id === messageId) return i
    }
    return -1
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'assistant') return i
  }
  return -1
}

function findBlockIndex<T extends LocalMessageBlock['type']>(
  blocks: readonly LocalMessageBlock[],
  type: T,
  blockId: string
): number {
  const len = blocks.length
  if (len === 0) return -1
  const tail = blocks[len - 1]!
  if (tail.type === type && tail.id === blockId) return len - 1
  if (len >= 2) {
    const prev = blocks[len - 2]!
    if (prev.type === type && prev.id === blockId) return len - 2
  }
  for (let i = len - 3; i >= 0; i--) {
    const b = blocks[i]!
    if (b.type === type && b.id === blockId) return i
  }
  return -1
}

function replaceAt<T>(items: readonly T[], index: number, value: T): T[] {
  const next = items.slice()
  next[index] = value
  return next
}

function capToolOutput(output: string): string {
  return output.length > SESSION_TOOL_OUTPUT_MAX_CHARS
    ? output.slice(-SESSION_TOOL_OUTPUT_MAX_CHARS)
    : output
}

function updateMessageAt(
  session: LocalSession,
  messageIndex: number,
  nextMessage: LocalMessage,
  revision: number,
  updatedAt: string
): LocalSession {
  return {
    ...session,
    revision,
    updatedAt,
    messages: replaceAt(session.messages, messageIndex, nextMessage)
  }
}

function updateSubagent(
  message: LocalMessage,
  subagentId: string,
  updatedAt: string,
  updater: (agent: NativeSubagent) => NativeSubagent | null
): LocalMessage | null {
  const agents = message.subagents ?? []
  const idx = agents.findIndex(a => a.id === subagentId)
  const existing: NativeSubagent = idx >= 0
    ? agents[idx]!
    : { id: subagentId, source: 'native', blocks: [], startedAt: updatedAt, updatedAt }
  const updated = updater(existing)
  if (!updated) return null
  const nextAgent = updated === existing && idx >= 0 ? existing : { ...updated, updatedAt }
  const nextAgents = idx >= 0 ? replaceAt(agents, idx, nextAgent) : [...agents, nextAgent]
  return { ...message, subagents: nextAgents }
}

function updateTargetBlocks(
  message: LocalMessage,
  subagentId: string | undefined,
  updatedAt: string,
  updater: (blocks: readonly LocalMessageBlock[]) => LocalMessageBlock[] | null
): LocalMessage | null {
  if (!subagentId) {
    const nextBlocks = updater(message.blocks)
    if (!nextBlocks) return null
    return nextBlocks === message.blocks ? message : { ...message, blocks: nextBlocks }
  }
  return updateSubagent(message, subagentId, updatedAt, agent => {
    const currentBlocks = agent.blocks ?? []
    const nextBlocks = updater(currentBlocks)
    if (!nextBlocks) return null
    return nextBlocks === currentBlocks && agent.blocks ? agent : { ...agent, blocks: nextBlocks }
  })
}

/**
 * Pure structural-sharing reducer applying a stamped incremental `AgentStreamEvent`
 * onto a `LocalSession` snapshot. Untouched messages, subagents, and blocks retain
 * exact referential equality (`===`) so `React.memo` subtrees skip reconciliation.
 */
export function applySessionEventDelta(
  session: LocalSession,
  event: AgentStreamEvent
): SessionPatchResult {
  if (event.sessionId !== session.id) return { status: 'ignored' }
  if (event.revision === undefined || session.revision === undefined) {
    return { status: 'resync' }
  }
  if (event.revision <= session.revision) {
    return { status: 'ignored' }
  }
  if (event.prevRevision !== session.revision) {
    return { status: 'resync' }
  }

  const revision = event.revision
  const updatedAt = event.sessionUpdatedAt ?? session.updatedAt

  switch (event.type) {
    case 'text_delta': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const nextMsg = updateTargetBlocks(session.messages[msgIdx]!, event.subagentId, updatedAt, blocks => {
        const blockIdx = findBlockIndex(blocks, 'text', event.blockId)
        if (blockIdx >= 0) {
          const existing = blocks[blockIdx] as Extract<LocalMessageBlock, { type: 'text' }>
          const patched: Extract<LocalMessageBlock, { type: 'text' }> = {
            ...existing,
            text: existing.text + event.delta,
            ...(event.commentary !== undefined ? { commentary: event.commentary } : {}),
            ...(event.plan ? { plan: true as const } : {}),
            ...(event.review ? { review: true as const } : {}),
            ...(event.resources?.length ? { resources: event.resources } : {})
          }
          return replaceAt(blocks, blockIdx, patched)
        }
        const created: Extract<LocalMessageBlock, { type: 'text' }> = {
          type: 'text',
          id: event.blockId,
          text: event.delta,
          ...(event.commentary !== undefined ? { commentary: event.commentary } : {}),
          ...(event.plan ? { plan: true as const } : {}),
          ...(event.review ? { review: true as const } : {}),
          ...(event.resources?.length ? { resources: event.resources } : {})
        }
        return [...blocks, created]
      })
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'thinking_delta': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const nextMsg = updateTargetBlocks(session.messages[msgIdx]!, event.subagentId, updatedAt, blocks => {
        const blockIdx = findBlockIndex(blocks, 'thinking', event.blockId)
        if (blockIdx >= 0) {
          const existing = blocks[blockIdx] as Extract<LocalMessageBlock, { type: 'thinking' }>
          return replaceAt(blocks, blockIdx, { ...existing, text: existing.text + event.delta })
        }
        return [...blocks, {
          type: 'thinking' as const,
          id: event.blockId,
          text: event.delta,
          done: false,
          ...(event.summary ? { summary: true } : {})
        }]
      })
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'thinking_completed': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const msg = session.messages[msgIdx]!
      const nextMsg = updateTargetBlocks(msg, event.subagentId, updatedAt, blocks => {
        const blockIdx = findBlockIndex(blocks, 'thinking', event.blockId)
        if (blockIdx < 0) return blocks as LocalMessageBlock[]
        const existing = blocks[blockIdx] as Extract<LocalMessageBlock, { type: 'thinking' }>
        if (existing.done) return blocks as LocalMessageBlock[]
        return replaceAt(blocks, blockIdx, { ...existing, done: true })
      })
      if (!nextMsg) return { status: 'resync' }
      if (nextMsg === msg) return { status: 'patched', session: { ...session, revision, updatedAt } }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'tool_call_started': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const msg = session.messages[msgIdx]!
      const nextMsg = updateTargetBlocks(msg, event.subagentId, updatedAt, blocks => {
        if (findBlockIndex(blocks, 'tool_call', event.blockId) >= 0) return blocks as LocalMessageBlock[]
        return [...blocks, {
          type: 'tool_call' as const,
          id: event.blockId,
          name: event.name,
          title: event.title,
          ...(event.titleNotice ? { titleNotice: event.titleNotice } : {}),
          kind: event.kind,
          ...(event.mcpServer ? { mcpServer: event.mcpServer } : {}),
          ...(event.toolName ? { toolName: event.toolName } : {}),
          input: event.input,
          output: '',
          status: 'running' as const
        }]
      })
      if (!nextMsg) return { status: 'resync' }
      if (nextMsg === msg) return { status: 'patched', session: { ...session, revision, updatedAt } }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'tool_call_delta': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const nextMsg = updateTargetBlocks(session.messages[msgIdx]!, event.subagentId, updatedAt, blocks => {
        const blockIdx = findBlockIndex(blocks, 'tool_call', event.blockId)
        if (blockIdx < 0) return null
        const existing = blocks[blockIdx] as Extract<LocalMessageBlock, { type: 'tool_call' }>
        const output = capToolOutput((existing.output ?? '') + event.delta)
        return replaceAt(blocks, blockIdx, { ...existing, output })
      })
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'tool_call_completed': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const nextMsg = updateTargetBlocks(session.messages[msgIdx]!, event.subagentId, updatedAt, blocks => {
        const blockIdx = findBlockIndex(blocks, 'tool_call', event.blockId)
        if (blockIdx < 0) return null
        const existing = blocks[blockIdx] as Extract<LocalMessageBlock, { type: 'tool_call' }>
        const patched: Extract<LocalMessageBlock, { type: 'tool_call' }> = {
          ...existing,
          status: event.status,
          ...(event.output !== undefined ? { output: capToolOutput(event.output) } : {}),
          ...(event.kind ? { kind: event.kind } : {}),
          ...(event.mcpServer && !existing.mcpServer ? { mcpServer: event.mcpServer } : {}),
          ...(event.toolName && !existing.toolName ? { toolName: event.toolName } : {}),
          ...(event.resources?.length ? { resources: event.resources } : {}),
          ...(event.structuredOutput ? { structuredOutput: event.structuredOutput } : {}),
          ...(event.exitCode !== undefined ? { exitCode: event.exitCode } : {}),
          ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {})
        }
        return replaceAt(blocks, blockIdx, patched)
      })
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'media_received':
    case 'image_generation': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const nextMsg = updateTargetBlocks(session.messages[msgIdx]!, event.subagentId, updatedAt, blocks => {
        const blockIdx = blocks.findIndex(b => b.type === event.block.type && b.id === event.block.id)
        if (blockIdx < 0) return [...blocks, event.block]
        return replaceAt(blocks, blockIdx, event.block)
      })
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'file_changed': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const msg = session.messages[msgIdx]!
      const nextMsg = updateTargetBlocks(msg, event.subagentId, updatedAt, blocks => {
        if (blocks.some(b => b.type === 'file_change' && b.id === event.blockId && b.diff === event.change.diff)) {
          return blocks as LocalMessageBlock[]
        }
        return [...blocks, {
          type: 'file_change' as const,
          id: event.blockId,
          checkpoint: event.checkpoint,
          path: event.change.path,
          kind: event.change.kind,
          diff: event.change.diff,
          additions: event.change.additions,
          deletions: event.change.deletions
        }]
      })
      if (!nextMsg) return { status: 'resync' }
      const changeIdx = session.changedFiles.findIndex(c => c.path === event.change.path)
      const changedFiles = changeIdx >= 0
        ? replaceAt(session.changedFiles, changeIdx, event.change)
        : [...session.changedFiles, event.change]
      return {
        status: 'patched',
        session: {
          ...session,
          revision,
          updatedAt,
          changedFiles,
          messages: nextMsg === msg ? session.messages : replaceAt(session.messages, msgIdx, nextMsg)
        }
      }
    }

    case 'turn_diff': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const msg = session.messages[msgIdx]!
      const nextMsg = event.subagentId
        ? updateSubagent(msg, event.subagentId, updatedAt, agent => ({ ...agent, turnDiff: event.diff }))
        : { ...msg, turnDiff: event.diff }
      if (!nextMsg) return { status: 'resync' }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'plan_updated': {
      if (event.subagentId) {
        const msgIdx = findMessageIndex(session.messages, event.messageId)
        if (msgIdx < 0) return { status: 'resync' }
        const nextMsg = updateSubagent(session.messages[msgIdx]!, event.subagentId, updatedAt, agent => ({
          ...agent,
          planSteps: event.planSteps,
          ...(event.planExplanation ? { planExplanation: event.planExplanation } : {})
        }))
        if (!nextMsg) return { status: 'resync' }
        return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
      }
      const msgIdx = event.messageId
        ? findMessageIndex(session.messages, event.messageId)
        : (session.messages.length > 0 && session.messages[session.messages.length - 1]!.role === 'assistant'
            ? session.messages.length - 1
            : -1)
      let messages = session.messages
      if (msgIdx >= 0 && session.messages[msgIdx]!.role === 'assistant') {
        const msg = session.messages[msgIdx]!
        messages = replaceAt(session.messages, msgIdx, {
          ...msg,
          planSteps: event.planSteps,
          ...(event.planExplanation ? { planExplanation: event.planExplanation } : {})
        })
      }
      return {
        status: 'patched',
        session: { ...session, planSteps: event.planSteps, messages, revision, updatedAt }
      }
    }

    case 'usage_updated':
      return { status: 'patched', session: { ...session, usage: event.usage, revision, updatedAt } }

    case 'background_tasks_updated':
      return { status: 'patched', session: { ...session, backgroundTaskCount: event.count, revision, updatedAt } }

    case 'goal_updated':
      return { status: 'patched', session: { ...session, goal: event.goal, revision, updatedAt } }

    case 'subagent_updated': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const msg = session.messages[msgIdx]!
      const agents = msg.subagents ?? []
      const idx = agents.findIndex(a => a.id === event.agent.id)
      const incoming = event.agent
      let nextAgent: NativeSubagent
      if (idx >= 0) {
        const existing = agents[idx]!
        nextAgent = {
          ...existing,
          ...incoming,
          blocks: incoming.blocks === undefined ? existing.blocks : incoming.blocks,
          planSteps: incoming.planSteps === undefined ? existing.planSteps : incoming.planSteps,
          startedAt: incoming.startedAt || existing.startedAt || updatedAt,
          updatedAt
        }
      } else {
        nextAgent = {
          source: 'native',
          startedAt: updatedAt,
          updatedAt,
          ...incoming
        }
      }
      const nextAgents = idx >= 0 ? replaceAt(agents, idx, nextAgent) : [...agents, nextAgent]
      const nextMsg: LocalMessage = { ...msg, subagents: nextAgents }
      return { status: 'patched', session: updateMessageAt(session, msgIdx, nextMsg, revision, updatedAt) }
    }

    case 'queue_updated': {
      // Draining a queued turn emits `sentMessage` without a preceding `turn_preparing`
      // for the paired assistant placeholder; resync once if that message is absent.
      if (event.sentMessage && !session.messages.some(m => m.id === event.sentMessage!.id)) {
        return { status: 'resync' }
      }
      return {
        status: 'patched',
        session: { ...session, queuedMessages: event.queuedMessages, revision, updatedAt }
      }
    }

    case 'session_title_updated':
      return {
        status: 'patched',
        session: {
          ...session,
          title: event.title,
          ...(event.titleSource !== undefined ? { titleSource: event.titleSource } : {}),
          revision,
          updatedAt
        }
      }

    case 'turn_preparing': {
      const messages = session.messages.slice()
      if (!messages.some(m => m.id === event.sentMessage.id)) messages.push(event.sentMessage)
      if (!messages.some(m => m.id === event.assistantMessage.id)) messages.push(event.assistantMessage)
      return {
        status: 'patched',
        session: {
          ...session,
          status: 'running',
          interrupted: false,
          subagentStopped: false,
          subagentReportDone: null,
          lastError: null,
          lastErrorNotice: undefined,
          draftText: '',
          messages,
          revision,
          updatedAt
        }
      }
    }

    case 'turn_started': {
      const msgIdx = findMessageIndex(session.messages, event.messageId)
      if (msgIdx < 0) return { status: 'resync' }
      const existing = session.messages[msgIdx]!
      const nextMsg: LocalMessage = {
        ...existing,
        nativeTurnId: event.turnId,
        nativeThreadId: session.externalThreadId ?? undefined,
        ...(event.messageCreatedAt ? { createdAt: event.messageCreatedAt } : {})
      }
      const nextSession: LocalSession = {
        ...session,
        status: 'running',
        lastError: null,
        lastErrorNotice: undefined,
        messages: replaceAt(session.messages, msgIdx, nextMsg),
        revision,
        updatedAt
      }
      delete nextSession.resumeOnRestart
      return { status: 'patched', session: nextSession }
    }

    default:
      return { status: 'resync' }
  }
}
