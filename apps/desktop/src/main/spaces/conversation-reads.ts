import path from 'node:path'
import { readSafeJsonWithPresence, writeAtomicFile } from '../company/store-base.js'
import { getNotice } from '../ui-error.js'
import {
  applyConversationReadsPatch,
  sanitizeConversationReads,
  type ConversationReadsLoadResult,
  type ConversationReadsPatch,
  type ConversationReadsSnapshot
} from '../../shared/conversation-reads.js'
import { normalizeSpaceKey, type SpaceManager } from './manager.js'

const CONVERSATION_READS_FILENAME = 'conversation-reads.json'

interface CachedSpaceEntry {
  existsOnDisk: boolean
  state: ConversationReadsSnapshot
}

function cloneSnapshot(src: ConversationReadsSnapshot): ConversationReadsSnapshot {
  return {
    initialized: src.initialized,
    groupReadSeq: { ...src.groupReadSeq },
    unreadReplies: { ...src.unreadReplies }
  }
}

/**
 * Atomic, space-scoped main-process persistence for conversation read cursors
 * (`groupReadSeq`) and session unread-reply status markers (`unreadReplies`).
 * Stored at `<spaceRoot>/conversation-reads.json` alongside `projects.json` and
 * `sessions/*.json` so cleared badges and status markers survive app quits,
 * crashes, and dev/prod origin changes without relying on Chromium's delayed
 * LevelDB localStorage flush.
 */
export class ConversationReadStore {
  private readonly cache = new Map<string, CachedSpaceEntry>()
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(private readonly spaceManager: SpaceManager) {}

  private filePathFor(spaceKey: string): string {
    return path.join(this.spaceManager.getPaths(spaceKey).rootDir, CONVERSATION_READS_FILENAME)
  }

  private enqueue<T>(spaceKey: string, task: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(spaceKey) ?? Promise.resolve()
    const run = prev.catch(() => undefined).then(task)
    const settled = run.then(
      () => undefined,
      () => undefined
    )
    this.queues.set(spaceKey, settled)
    void settled.finally(() => {
      if (this.queues.get(spaceKey) === settled) {
        this.queues.delete(spaceKey)
      }
    })
    return run
  }

  private async loadUnlocked(spaceKey: string): Promise<CachedSpaceEntry> {
    const cached = this.cache.get(spaceKey)
    if (cached) return cached
    const rootDir = this.spaceManager.getPaths(spaceKey).rootDir
    const filePath = this.filePathFor(spaceKey)
    try {
      const res = await readSafeJsonWithPresence<unknown>(filePath, { rootDir })
      if (!res.exists) {
        const entry: CachedSpaceEntry = {
          existsOnDisk: false,
          state: { initialized: false, groupReadSeq: {}, unreadReplies: {} }
        }
        this.cache.set(spaceKey, entry)
        return entry
      }
      const entry: CachedSpaceEntry = {
        existsOnDisk: true,
        state: sanitizeConversationReads(res.value)
      }
      this.cache.set(spaceKey, entry)
      return entry
    } catch (err) {
      if (getNotice(err)?.key === 'accountOwnership') {
        throw err
      }
      const entry: CachedSpaceEntry = {
        existsOnDisk: false,
        state: { initialized: false, groupReadSeq: {}, unreadReplies: {} }
      }
      this.cache.set(spaceKey, entry)
      return entry
    }
  }

  private async writeUnlocked(spaceKey: string, state: ConversationReadsSnapshot): Promise<void> {
    const rootDir = this.spaceManager.getPaths(spaceKey).rootDir
    const filePath = this.filePathFor(spaceKey)
    const payload = `${JSON.stringify(
      {
        version: 1,
        initialized: state.initialized,
        groupReadSeq: state.groupReadSeq,
        unreadReplies: state.unreadReplies
      },
      null,
      2
    )}\n`
    await writeAtomicFile(filePath, payload, { rootDir, fsync: false })
  }

  public unreadReplies(spaceKey: string, sessionId: string): number {
    const normalized = normalizeSpaceKey(spaceKey)
    const map = this.cache.get(normalized)?.state.unreadReplies
    if (!map || !Object.hasOwn(map, sessionId)) return 0
    return map[sessionId] ?? 0
  }

  public async get(spaceKey?: string): Promise<ConversationReadsLoadResult> {
    const normalized = normalizeSpaceKey(spaceKey ?? this.spaceManager.getActiveSpaceKey())
    return this.enqueue(normalized, async () => {
      const entry = await this.loadUnlocked(normalized)
      return {
        ...cloneSnapshot(entry.state),
        existsOnDisk: entry.existsOnDisk
      }
    })
  }

  public async update(
    spaceKey: string | undefined,
    patch: ConversationReadsPatch
  ): Promise<ConversationReadsSnapshot> {
    const normalized = normalizeSpaceKey(spaceKey ?? this.spaceManager.getActiveSpaceKey())
    return this.enqueue(normalized, async () => {
      const entry = await this.loadUnlocked(normalized)
      const { next, changed } = applyConversationReadsPatch(entry.state, patch, {
        existsOnDisk: entry.existsOnDisk
      })
      const shouldPersist = changed || (!entry.existsOnDisk && Boolean(patch.mergeLegacy))
      if (shouldPersist) {
        await this.writeUnlocked(normalized, next)
        entry.state = next
        entry.existsOnDisk = true
      }
      return cloneSnapshot(entry.state)
    })
  }

  public async flushAll(): Promise<void> {
    const pending = Array.from(this.queues.values())
    if (pending.length === 0) return
    await Promise.allSettled(pending)
  }

  public clearCache(spaceKey?: string): void {
    if (spaceKey) {
      this.cache.delete(normalizeSpaceKey(spaceKey))
      return
    }
    this.cache.clear()
  }
}
