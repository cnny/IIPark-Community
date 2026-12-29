import { SESSION_TOOL_OUTPUT_MAX_CHARS, type AgentStreamEvent } from '../../shared/types.js'

export type CoalesceableDeltaEvent = Extract<
  AgentStreamEvent,
  { type: 'text_delta' | 'thinking_delta' | 'tool_call_delta' }
>

export function isCoalesceableDeltaEvent(event: AgentStreamEvent): event is CoalesceableDeltaEvent {
  return (
    event.type === 'text_delta' ||
    event.type === 'thinking_delta' ||
    event.type === 'tool_call_delta'
  )
}

export const DEFAULT_DELTA_COALESCE_MS = 25
const MAX_COALESCED_DELTA_CHARS = 256 * 1024

interface PendingSessionBatch {
  timer: NodeJS.Timeout | null
  batchStartRevision?: number
  batchEndRevision?: number
  entries: Map<string, CoalesceableDeltaEvent>
  totalDeltaChars: number
}

function deltaKeyOf(event: CoalesceableDeltaEvent): string {
  return `${event.type}\0${event.messageId}\0${event.subagentId ?? ''}\0${event.blockId}`
}

function mergeDeltaEvents(
  existing: CoalesceableDeltaEvent,
  incoming: CoalesceableDeltaEvent
): CoalesceableDeltaEvent {
  if (existing.type === 'tool_call_delta' && incoming.type === 'tool_call_delta') {
    const combined = existing.delta + incoming.delta
    return {
      ...existing,
      ...incoming,
      delta:
        combined.length > SESSION_TOOL_OUTPUT_MAX_CHARS
          ? combined.slice(-SESSION_TOOL_OUTPUT_MAX_CHARS)
          : combined
    }
  }
  if (existing.type === 'text_delta' && incoming.type === 'text_delta') {
    return {
      ...existing,
      ...incoming,
      delta: existing.delta + incoming.delta,
      ...(incoming.commentary !== undefined
        ? { commentary: incoming.commentary }
        : existing.commentary !== undefined
          ? { commentary: existing.commentary }
          : {}),
      ...(existing.plan || incoming.plan ? { plan: true as const } : {}),
      ...(existing.review || incoming.review ? { review: true as const } : {}),
      ...(incoming.resources?.length
        ? { resources: incoming.resources }
        : existing.resources?.length
          ? { resources: existing.resources }
          : {})
    }
  }
  if (existing.type === 'thinking_delta' && incoming.type === 'thinking_delta') {
    return {
      ...existing,
      ...incoming,
      delta: existing.delta + incoming.delta,
      ...(existing.summary || incoming.summary ? { summary: true } : {})
    }
  }
  return incoming
}

/**
 * Per-(sessionId, type, messageId, subagentId, blockId) streaming delta coalescer.
 *
 * Merges high-frequency token chunks over a short frame-aligned interval (default 25ms)
 * while maintaining strict causal ordering and contiguous `(prevRevision, revision)` ranges:
 * - Any non-coalesceable event or full-snapshot read flushes the session synchronously first.
 * - Multi-block bursts within a single flush window are assigned strictly contiguous
 *   `(prevRevision -> revision)` transitions ending at the session's live revision.
 */
export class SessionDeltaCoalescer {
  private readonly batches = new Map<string, PendingSessionBatch>()
  private readonly coalesceMs: number
  private readonly onFlush: (event: CoalesceableDeltaEvent) => void

  constructor(onFlush: (event: CoalesceableDeltaEvent) => void, coalesceMs = DEFAULT_DELTA_COALESCE_MS) {
    this.onFlush = onFlush
    this.coalesceMs = Math.max(0, coalesceMs)
  }

  public enqueue(event: CoalesceableDeltaEvent): void {
    if (this.coalesceMs === 0) {
      this.onFlush(event)
      return
    }
    const sessionId = event.sessionId
    let batch = this.batches.get(sessionId)
    if (!batch) {
      batch = {
        timer: null,
        batchStartRevision: event.prevRevision,
        batchEndRevision: event.revision,
        entries: new Map(),
        totalDeltaChars: 0
      }
      this.batches.set(sessionId, batch)
    } else {
      if (batch.batchStartRevision === undefined && event.prevRevision !== undefined) {
        batch.batchStartRevision = event.prevRevision
      }
      if (event.revision !== undefined) {
        batch.batchEndRevision = event.revision
      }
    }

    const key = deltaKeyOf(event)
    const prev = batch.entries.get(key)
    if (prev) {
      const merged = mergeDeltaEvents(prev, event)
      batch.totalDeltaChars += merged.delta.length - prev.delta.length
      batch.entries.set(key, merged)
    } else {
      batch.totalDeltaChars += event.delta.length
      batch.entries.set(key, { ...event })
    }

    if (batch.totalDeltaChars >= MAX_COALESCED_DELTA_CHARS) {
      this.flushSession(sessionId)
      return
    }

    if (!batch.timer) {
      batch.timer = setTimeout(() => {
        this.flushSession(sessionId)
      }, this.coalesceMs)
      batch.timer.unref?.()
    }
  }

  public hasPending(sessionId: string): boolean {
    const batch = this.batches.get(sessionId)
    return Boolean(batch && batch.entries.size > 0)
  }

  public flushSession(sessionId: string): void {
    const batch = this.batches.get(sessionId)
    if (!batch) return
    if (batch.timer) {
      clearTimeout(batch.timer)
      batch.timer = null
    }
    this.batches.delete(sessionId)

    const items = Array.from(batch.entries.values())
    if (items.length === 0) return

    const startRev = batch.batchStartRevision
    const endRev = batch.batchEndRevision
    const hasRevisionSpan =
      typeof startRev === 'number' &&
      typeof endRev === 'number' &&
      endRev >= startRev + items.length

    let cursorRev = startRev
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!
      if (hasRevisionSpan && typeof cursorRev === 'number' && typeof endRev === 'number') {
        const nextRev = i === items.length - 1 ? endRev : cursorRev + 1
        item.prevRevision = cursorRev
        item.revision = nextRev
        cursorRev = nextRev
      }
      this.onFlush(item)
    }
  }

  public flushAll(): void {
    for (const sessionId of Array.from(this.batches.keys())) {
      this.flushSession(sessionId)
    }
  }

  public discardSession(sessionId: string): void {
    const batch = this.batches.get(sessionId)
    if (!batch) return
    if (batch.timer) {
      clearTimeout(batch.timer)
      batch.timer = null
    }
    this.batches.delete(sessionId)
  }

  public dispose(): void {
    for (const batch of this.batches.values()) {
      if (batch.timer) {
        clearTimeout(batch.timer)
        batch.timer = null
      }
    }
    this.batches.clear()
  }
}
