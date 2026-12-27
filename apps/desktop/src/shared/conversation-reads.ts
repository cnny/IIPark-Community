export interface ConversationReadsSnapshot {
  initialized: boolean
  groupReadSeq: Record<string, number>
  unreadReplies: Record<string, number>
}

export interface ConversationReadsLoadResult extends ConversationReadsSnapshot {
  existsOnDisk: boolean
}

export interface ConversationReadsPatch {
  initialized?: boolean
  /** Monotonic advances: stored value becomes Math.max(prev, next). */
  advanceGroupReadSeq?: Record<string, number>
  /** Seed group read seqs only for requirement IDs not yet present in groupReadSeq. */
  seedGroupReadSeq?: Record<string, number>
  /** Remove deleted requirements from groupReadSeq. */
  deleteGroupReadReqIds?: string[]
  /** Increment unread reply counts by positive deltas. */
  incrementUnreadReplies?: Record<string, number>
  /** Clear unread reply counts for read or deleted sessions. */
  clearUnreadReplySessionIds?: string[]
  /** One-time migration from legacy renderer localStorage. */
  mergeLegacy?: Partial<ConversationReadsSnapshot>
}

export const EMPTY_CONVERSATION_READS: ConversationReadsSnapshot = {
  initialized: false,
  groupReadSeq: {},
  unreadReplies: {}
}

export function isEnterpriseSpaceKeyMemberScoped(spaceKey: string | null | undefined): boolean {
  return typeof spaceKey === 'string' && /^enterprise\/[^/]+\/members\/[a-f0-9]{24}$/.test(spaceKey)
}

export function sanitizeGroupReadSeq(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== 'number' || !Number.isFinite(value)) continue
    const n = Math.floor(value)
    if (n >= 0) out[key] = n
  }
  return out
}

export function sanitizeUnreadReplies(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!raw || typeof raw !== 'object') return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || typeof value !== 'number' || !Number.isFinite(value)) continue
    const n = Math.floor(value)
    if (n > 0) out[key] = n
  }
  return out
}

export function sanitizeConversationReads(raw: unknown): ConversationReadsSnapshot {
  if (!raw || typeof raw !== 'object') {
    return { initialized: false, groupReadSeq: {}, unreadReplies: {} }
  }
  const parsed = raw as Partial<ConversationReadsSnapshot>
  const groupReadSeq = sanitizeGroupReadSeq(parsed.groupReadSeq)
  const unreadReplies = sanitizeUnreadReplies(parsed.unreadReplies)
  const initialized =
    typeof parsed.initialized === 'boolean'
      ? parsed.initialized
      : Object.keys(groupReadSeq).length > 0
  return { initialized, groupReadSeq, unreadReplies }
}

export function applyConversationReadsPatch(
  current: ConversationReadsSnapshot,
  patch: ConversationReadsPatch,
  options?: { existsOnDisk?: boolean }
): { next: ConversationReadsSnapshot; changed: boolean } {
  let initialized = current.initialized
  const groupReadSeq = { ...current.groupReadSeq }
  const unreadReplies = { ...current.unreadReplies }
  let changed = false

  if (patch.mergeLegacy) {
    const legacy = sanitizeConversationReads(patch.mergeLegacy)
    if (legacy.initialized && !initialized) {
      initialized = true
      changed = true
    }
    for (const [reqId, seq] of Object.entries(legacy.groupReadSeq)) {
      if (!(reqId in groupReadSeq) || seq > groupReadSeq[reqId]!) {
        groupReadSeq[reqId] = seq
        changed = true
      }
    }
    // Only import legacy unread reply badges when migrating onto a fresh disk store;
    // never let stale localStorage resurrect badges already cleared on disk.
    if (!options?.existsOnDisk) {
      for (const [sessionId, count] of Object.entries(legacy.unreadReplies)) {
        const nextCount = Math.max(unreadReplies[sessionId] ?? 0, count)
        if (nextCount > (unreadReplies[sessionId] ?? 0)) {
          unreadReplies[sessionId] = nextCount
          changed = true
        }
      }
    }
  }

  if (patch.initialized === true && !initialized) {
    initialized = true
    changed = true
  }

  if (patch.seedGroupReadSeq) {
    for (const [reqId, rawSeq] of Object.entries(patch.seedGroupReadSeq)) {
      if (!reqId || typeof rawSeq !== 'number' || !Number.isFinite(rawSeq)) continue
      const seq = Math.max(0, Math.floor(rawSeq))
      if (!(reqId in groupReadSeq)) {
        groupReadSeq[reqId] = seq
        changed = true
      }
    }
  }

  if (patch.advanceGroupReadSeq) {
    for (const [reqId, rawSeq] of Object.entries(patch.advanceGroupReadSeq)) {
      if (!reqId || typeof rawSeq !== 'number' || !Number.isFinite(rawSeq)) continue
      const seq = Math.max(0, Math.floor(rawSeq))
      const prev = groupReadSeq[reqId]
      if (prev === undefined || seq > prev) {
        groupReadSeq[reqId] = seq
        changed = true
      }
    }
  }

  if (patch.deleteGroupReadReqIds) {
    for (const reqId of patch.deleteGroupReadReqIds) {
      if (reqId && reqId in groupReadSeq) {
        delete groupReadSeq[reqId]
        changed = true
      }
    }
  }

  if (patch.incrementUnreadReplies) {
    for (const [sessionId, rawDelta] of Object.entries(patch.incrementUnreadReplies)) {
      if (!sessionId || typeof rawDelta !== 'number' || !Number.isFinite(rawDelta)) continue
      const delta = Math.floor(rawDelta)
      if (delta <= 0) continue
      unreadReplies[sessionId] = (unreadReplies[sessionId] ?? 0) + delta
      changed = true
    }
  }

  if (patch.clearUnreadReplySessionIds) {
    for (const sessionId of patch.clearUnreadReplySessionIds) {
      if (sessionId && sessionId in unreadReplies) {
        delete unreadReplies[sessionId]
        changed = true
      }
    }
  }

  return {
    next: changed ? { initialized, groupReadSeq, unreadReplies } : current,
    changed
  }
}

export function isSelfTriggeredNotification(
  notification: {
    actorUserId?: string | null
    payload?: Record<string, unknown> | null
  },
  currentUserId: string | null | undefined
): boolean {
  const payload = notification.payload as Record<string, unknown> | null | undefined
  if (payload?.selfHandoff === true) return true
  if (currentUserId && notification.actorUserId && notification.actorUserId === currentUserId) {
    return true
  }
  return false
}

export function isSelfAuthoredGroupMessage(
  message: {
    authorType?: string | null
    messageKind?: string | null
    authorUserId?: string | null
    transitionPayload?: { actorUserId?: unknown } | Record<string, unknown> | null
  },
  currentUserId: string | null | undefined
): boolean {
  if (!currentUserId) return false
  // Server agent-replies persist authorUserId = invokerUserId, but AI/bot replies
  // are distinct from self-triggered workflow actions and must still count as unread.
  if (message.authorType === 'agent' || message.messageKind === 'bot_reply') return false
  if (message.authorUserId && message.authorUserId === currentUserId) return true
  const actorId = message.transitionPayload?.actorUserId
  if (typeof actorId === 'string' && actorId === currentUserId) {
    return true
  }
  return false
}

export function computeEffectiveGroupLatestOtherSeq(params: {
  requirementLatestSeq?: number | null
  requirementLatestOtherSeq?: number | null
  contextLatestSeq?: number | null
  contextMessages?: ReadonlyArray<{
    seq?: number | null
    authorType?: string | null
    messageKind?: string | null
    authorUserId?: string | null
    transitionPayload?: { actorUserId?: unknown } | Record<string, unknown> | null
  }>
  currentUserId?: string | null
}): { latestMessageSeq: number; latestOtherMessageSeq: number } {
  const reqLatest = Math.max(0, params.requirementLatestSeq ?? 0)
  const ctxLatest = Math.max(0, params.contextLatestSeq ?? 0)
  const latestMessageSeq = Math.max(reqLatest, ctxLatest)

  let ctxOtherMax = 0
  if (params.contextMessages) {
    for (const msg of params.contextMessages) {
      const seq = typeof msg.seq === 'number' && Number.isFinite(msg.seq) ? Math.floor(msg.seq) : 0
      if (seq <= ctxOtherMax) continue
      if (!isSelfAuthoredGroupMessage(msg, params.currentUserId)) {
        ctxOtherMax = seq
      }
    }
  }

  if (typeof params.requirementLatestOtherSeq === 'number' && Number.isFinite(params.requirementLatestOtherSeq)) {
    const reqOther = Math.max(0, Math.floor(params.requirementLatestOtherSeq))
    return {
      latestMessageSeq,
      latestOtherMessageSeq: Math.max(reqOther, ctxOtherMax)
    }
  }

  // Older server fallback when groupLatestOtherMessageSeq is absent:
  // if context covers the latest seq, use ctxOtherMax (falling back to reqLatest if context is a partial tail).
  if (params.contextMessages && params.contextMessages.length > 0 && ctxLatest >= reqLatest) {
    return {
      latestMessageSeq,
      latestOtherMessageSeq: Math.max(
        ctxOtherMax,
        // If all messages in the tail are from self, keep reqLatest only when reqLatest was not itself a self message in context.
        params.contextMessages.some(
          (m) => m.seq === reqLatest && isSelfAuthoredGroupMessage(m, params.currentUserId)
        )
          ? ctxOtherMax
          : Math.min(reqLatest, ctxOtherMax || reqLatest)
      )
    }
  }

  return {
    latestMessageSeq,
    latestOtherMessageSeq: latestMessageSeq
  }
}

export function computeRequirementGroupUnread(params: {
  latestMessageSeq?: number | null
  latestOtherMessageSeq?: number | null
  localReadSeq?: number | null
  serverReadSeq?: number | null
}): number {
  const effectiveReadSeq = Math.max(0, params.localReadSeq ?? 0, params.serverReadSeq ?? 0)
  const effectiveOtherLatest =
    typeof params.latestOtherMessageSeq === 'number' && Number.isFinite(params.latestOtherMessageSeq)
      ? Math.max(0, Math.floor(params.latestOtherMessageSeq))
      : Math.max(0, params.latestMessageSeq ?? 0)
  return Math.max(0, effectiveOtherLatest - effectiveReadSeq)
}

/**
 * When an actor triggers a workflow/system message in a group chat, advance their read cursor
 * across self-authored tail messages ONLY if they have zero unread messages from others.
 * This guarantees interleaved teammate unread messages are never swallowed while keeping
 * self-triggered actions from inflating future unread counts.
 */
export function computeSelfSafeGroupReadAdvance(params: {
  latestMessageSeq?: number | null
  latestOtherMessageSeq?: number | null
  currentReadSeq?: number | null
}): number | null {
  const latest = Math.max(0, params.latestMessageSeq ?? 0)
  const readSeq = Math.max(0, params.currentReadSeq ?? 0)
  if (latest <= readSeq) return null
  if (typeof params.latestOtherMessageSeq !== 'number' || !Number.isFinite(params.latestOtherMessageSeq)) {
    return null
  }
  const otherLatest = Math.max(0, Math.floor(params.latestOtherMessageSeq))
  return otherLatest <= readSeq ? latest : null
}

/**
 * Computes the next `groupLatestOtherMessageSeq` on a requirement when a live WS
 * `requirement_group_message` arrives. Self-authored messages never bump `otherSeq`;
 * teammate and bot/agent messages do.
 */
export function nextRequirementOtherLatestSeqOnMessage(params: {
  prevLatestSeq?: number | null
  prevOtherLatestSeq?: number | null
  incomingSeq: number
  isSelfMessage: boolean
}): number {
  const prevLatest = Math.max(0, params.prevLatestSeq ?? 0)
  const baseOther =
    typeof params.prevOtherLatestSeq === 'number' && Number.isFinite(params.prevOtherLatestSeq)
      ? Math.max(0, Math.floor(params.prevOtherLatestSeq))
      : prevLatest
  if (params.isSelfMessage) {
    return baseOther
  }
  return Math.max(baseOther, Math.max(0, Math.floor(params.incomingSeq)))
}
