import type { EmployeeWorkItem } from '../../shared/employees.js'
import type {
  LocalSession,
  LocalSessionSummary,
  PersistedParentQuestion,
  PersonalWorktree,
  ProjectMount,
  SubagentMeta
} from '../../shared/types.js'
import { normalizeSpaceKey } from '../spaces/manager.js'

export const DEFAULT_MAX_HYDRATED_SESSIONS = 48

export interface SessionIndexEntry {
  id: string
  spaceKey: string
  summary: LocalSessionSummary
  parentSessionId: string | null
  employeeChatBotId?: string
  employeeHomeChat?: boolean
  employeeChatLastFocusedAt?: number
  employeeRequestKey?: string
  closedAt?: string
  bossChat?: true
  sessionRole?: LocalSession['sessionRole']
  subagentMeta?: SubagentMeta | null
  workspacePath: string | null
  worktreePath?: string | null
  personalWorktree?: PersonalWorktree
  additionalProjects?: ProjectMount[]
  additionalDirectories?: string[]
  workItems?: EmployeeWorkItem[]
  pendingParentQuestion?: PersistedParentQuestion | null
  replyReceiptMessageId?: string
  employeeChatIdleSince?: number
  isHiddenBackground: boolean
  isSidebarHidden: boolean
  revision: number
}

/**
 * Bounded concurrency async mapper preserving input order.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return []
  const limit = Math.max(1, Math.min(concurrency, items.length))
  const results = new Array<R>(items.length)
  let nextIndex = 0

  const runWorker = async (): Promise<void> => {
    while (true) {
      const idx = nextIndex++
      if (idx >= items.length) return
      results[idx] = await worker(items[idx]!, idx)
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()))
  return results
}

interface IndexTrackState {
  spaceKey: string
  parentSessionId: string | null
  isBotTracked: boolean
}

/**
 * Map-compatible bounded LRU hydrated session store with lightweight summary index
 * and O(1) secondary indexes by `spaceKey`, `parentSessionId`, and bot space membership.
 *
 * Implements `Map<string, LocalSession>` over hydrated sessions so existing internal
 * callers and tests remain compatible while enabling summary-only startup, lazy disk
 * re-hydration, and O(space)/O(children) lookups without full-map scans.
 */
export interface SessionStoreView {
  peekHydrated(id: string): LocalSession | undefined
  getIndex(id: string): SessionIndexEntry | undefined
  hasKnown(id: string): boolean
  idsInSpace(spaceKey: string): ReadonlySet<string>
  childIds(parentSessionId: string): ReadonlySet<string>
  botIdsInSpace(spaceKey: string): ReadonlySet<string>
  allKnownIds(): IterableIterator<string>
  allIndexEntries(): IterableIterator<SessionIndexEntry>
  reindex(session: LocalSession): void
  evictOverflow(
    maxEvictable: number,
    isPinned: (session: LocalSession) => boolean
  ): string[]
}

export class SessionStoreMap implements Map<string, LocalSession>, SessionStoreView {
  private readonly hydrated = new Map<string, LocalSession>()
  private readonly lastAccessById = new Map<string, number>()
  private accessSeq = 0
  private readonly index = new Map<string, SessionIndexEntry>()
  private readonly tracked = new Map<string, IndexTrackState>()
  private readonly bySpace = new Map<string, Set<string>>()
  private readonly byParent = new Map<string, Set<string>>()
  private readonly byBotSpace = new Map<string, Set<string>>()
  private readonly buildIndexEntry: (session: LocalSession) => SessionIndexEntry

  constructor(buildIndexEntry: (session: LocalSession) => SessionIndexEntry) {
    this.buildIndexEntry = buildIndexEntry
  }

  public get [Symbol.toStringTag](): string {
    return 'SessionStoreMap'
  }

  public get size(): number {
    return this.hydrated.size
  }

  public get knownSize(): number {
    return this.index.size
  }

  public has(id: string): boolean {
    return this.hydrated.has(id)
  }

  public hasKnown(id: string): boolean {
    return this.hydrated.has(id) || this.index.has(id)
  }

  public get(id: string): LocalSession | undefined {
    const existing = this.hydrated.get(id)
    if (!existing) return undefined
    // Record LRU access without mutating `hydrated` structure (safe during active iteration).
    this.lastAccessById.set(id, ++this.accessSeq)
    return existing
  }

  public peekHydrated(id: string): LocalSession | undefined {
    return this.hydrated.get(id)
  }

  public getIndex(id: string): SessionIndexEntry | undefined {
    return this.index.get(id)
  }

  public set(id: string, session: LocalSession): this {
    this.hydrated.set(id, session)
    this.lastAccessById.set(id, ++this.accessSeq)
    const entry = this.buildIndexEntry(session)
    this.upsertIndexEntry(entry)
    return this
  }

  /**
   * Registers an already-parsed lightweight index entry without retaining its full
   * transcript in `hydrated` (used when evicting idle historical sessions).
   */
  public setIndexOnly(entry: SessionIndexEntry): void {
    this.hydrated.delete(entry.id)
    this.lastAccessById.delete(entry.id)
    this.upsertIndexEntry(entry)
  }

  /**
   * Refreshes summary + secondary indexes for a hydrated session after in-place mutations
   * (e.g., space transfer, subagent promotion, close/reopen, title/work-item updates).
   */
  public reindex(session: LocalSession): SessionIndexEntry {
    const entry = this.buildIndexEntry(session)
    this.upsertIndexEntry(entry)
    return entry
  }

  public delete(id: string): boolean {
    const hadHydrated = this.hydrated.delete(id)
    this.lastAccessById.delete(id)
    const hadIndex = this.index.delete(id)
    this.removeFromSecondaryIndexes(id)
    return hadHydrated || hadIndex
  }

  public clear(): void {
    this.hydrated.clear()
    this.lastAccessById.clear()
    this.index.clear()
    this.tracked.clear()
    this.bySpace.clear()
    this.byParent.clear()
    this.byBotSpace.clear()
  }

  public clearSpace(spaceKey: string): string[] {
    const normalized = normalizeSpaceKey(spaceKey)
    const ids = Array.from(this.bySpace.get(normalized) ?? [])
    for (const id of ids) {
      this.delete(id)
    }
    return ids
  }

  /**
   * Evicts least-recently-used non-pinned hydrated sessions beyond `maxEvictable`,
   * preserving their refreshed lightweight `SessionIndexEntry` and secondary indexes.
   */
  public evictOverflow(
    maxEvictable: number,
    isPinned: (session: LocalSession) => boolean
  ): string[] {
    const cap = Math.max(0, maxEvictable)
    const snapshot = Array.from(this.hydrated.values())
    const evictableCandidates: LocalSession[] = []
    for (const session of snapshot) {
      if (!isPinned(session)) {
        evictableCandidates.push(session)
      }
    }
    const excess = evictableCandidates.length - cap
    if (excess <= 0) return []

    evictableCandidates.sort(
      (a, b) => (this.lastAccessById.get(a.id) ?? 0) - (this.lastAccessById.get(b.id) ?? 0)
    )

    const evictedIds: string[] = []
    for (let i = 0; i < excess; i++) {
      const target = evictableCandidates[i]!
      const entry = this.buildIndexEntry(target)
      this.upsertIndexEntry(entry)
      this.hydrated.delete(target.id)
      this.lastAccessById.delete(target.id)
      evictedIds.push(target.id)
    }
    return evictedIds
  }

  public idsInSpace(spaceKey: string): ReadonlySet<string> {
    return this.bySpace.get(normalizeSpaceKey(spaceKey)) ?? EMPTY_SET
  }

  public childIds(parentSessionId: string): ReadonlySet<string> {
    return this.byParent.get(parentSessionId) ?? EMPTY_SET
  }

  public botIdsInSpace(spaceKey: string): ReadonlySet<string> {
    return this.byBotSpace.get(normalizeSpaceKey(spaceKey)) ?? EMPTY_SET
  }

  public allKnownIds(): IterableIterator<string> {
    return this.index.keys()
  }

  public allIndexEntries(): IterableIterator<SessionIndexEntry> {
    return this.index.values()
  }

  public keys(): MapIterator<string> {
    return this.hydrated.keys()
  }

  public values(): MapIterator<LocalSession> {
    return this.hydrated.values()
  }

  public entries(): MapIterator<[string, LocalSession]> {
    return this.hydrated.entries()
  }

  public [Symbol.iterator](): MapIterator<[string, LocalSession]> {
    return this.hydrated[Symbol.iterator]()
  }

  public forEach(
    callbackfn: (value: LocalSession, key: string, map: Map<string, LocalSession>) => void,
    thisArg?: unknown
  ): void {
    this.hydrated.forEach((value, key) => {
      callbackfn.call(thisArg, value, key, this)
    })
  }

  private upsertIndexEntry(entry: SessionIndexEntry): void {
    const id = entry.id
    const spaceKey = normalizeSpaceKey(entry.spaceKey)
    const parentSessionId = entry.parentSessionId
    const isBotTracked = Boolean(entry.employeeChatBotId || entry.sessionRole === 'subagent')
    const prev = this.tracked.get(id)

    this.index.set(id, entry)

    if (
      prev &&
      prev.spaceKey === spaceKey &&
      prev.parentSessionId === parentSessionId &&
      prev.isBotTracked === isBotTracked
    ) {
      return
    }

    if (prev) {
      this.removeFromSecondaryIndexes(id)
    }

    let spaceSet = this.bySpace.get(spaceKey)
    if (!spaceSet) {
      spaceSet = new Set()
      this.bySpace.set(spaceKey, spaceSet)
    }
    spaceSet.add(id)

    if (parentSessionId) {
      let childSet = this.byParent.get(parentSessionId)
      if (!childSet) {
        childSet = new Set()
        this.byParent.set(parentSessionId, childSet)
      }
      childSet.add(id)
    }

    if (isBotTracked) {
      let botSet = this.byBotSpace.get(spaceKey)
      if (!botSet) {
        botSet = new Set()
        this.byBotSpace.set(spaceKey, botSet)
      }
      botSet.add(id)
    }

    this.tracked.set(id, { spaceKey, parentSessionId, isBotTracked })
  }

  private removeFromSecondaryIndexes(id: string): void {
    const prev = this.tracked.get(id)
    if (!prev) return
    this.tracked.delete(id)

    const spaceSet = this.bySpace.get(prev.spaceKey)
    if (spaceSet) {
      spaceSet.delete(id)
      if (spaceSet.size === 0) this.bySpace.delete(prev.spaceKey)
    }

    if (prev.parentSessionId) {
      const childSet = this.byParent.get(prev.parentSessionId)
      if (childSet) {
        childSet.delete(id)
        if (childSet.size === 0) this.byParent.delete(prev.parentSessionId)
      }
    }

    if (prev.isBotTracked) {
      const botSet = this.byBotSpace.get(prev.spaceKey)
      if (botSet) {
        botSet.delete(id)
        if (botSet.size === 0) this.byBotSpace.delete(prev.spaceKey)
      }
    }
  }
}

const EMPTY_SET: ReadonlySet<string> = new Set()
const EMPTY_MAP: ReadonlyMap<string, LocalSession> = new Map()

/**
 * Fallback `SessionStoreView` adapter for callers/tests that attach a plain
 * `Map<string, LocalSession>` onto a prototype-instantiated engine without
 * constructing a `SessionStoreMap`.
 */
export function wrapPlainSessionMap(
  map: ReadonlyMap<string, LocalSession> | undefined,
  buildIndexEntry: (session: LocalSession) => SessionIndexEntry
): SessionStoreView {
  const source = map ?? EMPTY_MAP
  return {
    peekHydrated(id: string): LocalSession | undefined {
      return source.get(id)
    },
    getIndex(id: string): SessionIndexEntry | undefined {
      const session = source.get(id)
      return session ? buildIndexEntry(session) : undefined
    },
    hasKnown(id: string): boolean {
      return source.has(id)
    },
    idsInSpace(spaceKey: string): ReadonlySet<string> {
      const target = normalizeSpaceKey(spaceKey)
      const ids = new Set<string>()
      for (const [id, session] of source.entries()) {
        if (normalizeSpaceKey(session.spaceKey) === target) ids.add(id)
      }
      return ids
    },
    childIds(parentSessionId: string): ReadonlySet<string> {
      const ids = new Set<string>()
      for (const [id, session] of source.entries()) {
        if (
          session.sessionRole === 'subagent' &&
          session.subagentMeta?.parentSessionId === parentSessionId
        ) {
          ids.add(id)
        }
      }
      return ids
    },
    botIdsInSpace(spaceKey: string): ReadonlySet<string> {
      const target = normalizeSpaceKey(spaceKey)
      const ids = new Set<string>()
      for (const [id, session] of source.entries()) {
        if (
          normalizeSpaceKey(session.spaceKey) === target &&
          (session.employeeChatBotId || session.sessionRole === 'subagent')
        ) {
          ids.add(id)
        }
      }
      return ids
    },
    allKnownIds(): IterableIterator<string> {
      return source.keys()
    },
    allIndexEntries(): IterableIterator<SessionIndexEntry> {
      const entries: SessionIndexEntry[] = []
      for (const session of source.values()) {
        entries.push(buildIndexEntry(session))
      }
      return entries.values()
    },
    reindex(): void {
      // Plain Map has no secondary index to refresh.
    },
    evictOverflow(): string[] {
      return []
    }
  }
}
