import { uiError } from '../ui-error.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { constants as fsConstants } from 'node:fs'
import { link, lstat, open, readdir, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { directoryExists, unsafeAccount } from '../agents/orca-accounts/private-path.js'
import { readSafeBuffer } from './store-base.js'
import {
  SECRETARY_ID,
  type MemoryEntry,
  type NotebookDocument,
  type NotebookHistoryEntry,
  type NoteTarget,
  type SoulLine,
  type TopicMemoryDoc
} from '../../shared/company.js'
import {
  DEFAULT_SECRETARY_SOUL_MD,
  EMPTY_MEMORY_MD,
  EMPTY_SOUL_MD,
  TOPIC_MEMORY_SLUG_RE,
  applyMemoryPatch,
  buildPersonaContext as buildPersonaContextFromDocs,
  filterTopicMemoryContent,
  hasScopedContinuationLines,
  isSafeLearnedText,
  learnableMemoryLines,
  learnableSoulLines,
  normalizeLearnedLine,
  parseMemoryMarkdown,
  sha256Hex,
  utf8Bytes,
  type PatchApplyResult
} from './soul.js'

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/
const MAX_HISTORY_SNAPSHOTS = 10
const MAX_ARCHIVED_SNAPSHOTS = 100
const MAX_LEARNER_LINES = 1000
const MAX_TOPIC_PATCH_IDS = 200
const MAX_TOPIC_MEMORY_BYTES = 32_768
export const MAX_TOPIC_FILES = 64
const MAX_TOPIC_READ_BYTES = 131_072

interface CachedFile {
  markdown: string
  sha: string
  bytes: number
  mtimeMs: number
  size: number
  version: number
}

type InstallMode = 'pending' | 'link' | 'wx'

interface ArchivedSnapshotRef {
  file: string
  patchId: string
  beforeSha: string
}

interface LearnerLineDelta {
  added?: string[]
  removed?: string[]
}

interface NotebookMetaFile {
  version: 1
  entries: NotebookHistoryEntry[]
  archived: ArchivedSnapshotRef[]
  learnerLines?: string[]
  learnerLineDeltas?: Record<string, LearnerLineDelta>
}

interface TopicHistoryEntry {
  file: string
  at: string
  patchId: string
  source: 'manual' | 'learner'
  beforeSha: string
  afterSha: string
  hadOriginalFile: boolean
  undonePatchId?: string
  addedFp?: string
  removedFp?: string
}

interface CachedTopicFile {
  slug: string
  raw: string
  sha: string
  mtimeMs: number
  size: number
  ino: number
}

interface CachedTopicDir {
  dirMtimeMs: number
  dirIno: number
  slugs: string[]
  files: Map<string, CachedTopicFile>
}

interface TopicMetaFile {
  version: 1
  lastSha: string
  patchIds: string[]
  learnerLines: string[]
  entries?: TopicHistoryEntry[]
}

interface TopicCommitJournal {
  version: 1
  topic: string
  expectedAfterSha: string
  nextMeta: TopicMetaFile
  at: string
}

type LearnerMutation =
  | { kind: 'learner'; added?: string[]; removed?: string[] }
  | { kind: 'manual' }
  | { kind: 'undo'; undonePatchId: string }

interface PendingArchiveTask {
  /** Quarantine filename inside `<botDir>` (`<noteBase>.quarantine.*`), or `''` if the inode is already at `history/<archiveFile>`. */
  sourceFile: string
  /** Pre-determined safe snapshot filename inside `history/` (`<target>-*.md`). */
  archiveFile: string
  /** Optional secondary archive filename persisted BEFORE renaming `sourceFile` when both `sourceFile` and `archiveFile` already exist. */
  extraArchiveFile?: string
  /** Initial raw-byte SHA-256 captured for `extraArchiveFile` before moving. */
  extraBeforeSha?: string
  patchId: string
  /** Initial raw-byte SHA-256 captured before moving/archiving (used as `beforeSha` in `meta.archived`). */
  beforeSha?: string
  writeConflict: boolean
}

interface PendingCommitJournal {
  version: 1
  target: NoteTarget
  hadOriginalFile: boolean
  snapshotFile: string
  pendingArchives?: PendingArchiveTask[]
  expectedBeforeSha: string
  expectedAfterSha: string
  installMode: InstallMode
  bodyInstalled: boolean
  entry: NotebookHistoryEntry
  nextMeta: NotebookMetaFile
  at: string
}

interface JournalContext {
  journal: PendingCommitJournal
  jPath: string
}

export interface NotebookCommitInput<T extends SoulLine | MemoryEntry = SoulLine | MemoryEntry> {
  botId: string
  target: NoteTarget
  expectedSha: string
  patchId: string
  at: string
  source?: 'manual' | 'learner'
  apply: (freshMarkdown: string) => PatchApplyResult<T>
}

export type NotebookCommitResult<T extends SoulLine | MemoryEntry = SoulLine | MemoryEntry> =
  | {
      status: 'committed'
      applied: Extract<PatchApplyResult<T>, { status: 'applied' }>
      snapshotFile: string
      historyEntry: NotebookHistoryEntry
    }
  | {
      status: 'conflict'
      currentSha: string
    }
  | {
      status: 'skipped'
      reason: 'unsafe' | 'full' | 'unchanged' | 'duplicate' | 'manual'
      beforeSha: string
    }

export interface NotebookEditResult {
  patchId: string
  snapshotFile: string
  beforeSha: string
  afterSha: string
  doc: NotebookDocument
}

export interface NotebookUndoResult {
  target: NoteTarget
  beforeSha: string
  afterSha: string
  restoredSha: string
}

export interface TopicMemorySummary {
  topic: string
  updatedAt: string
  lineCount: number
  preview: string
}

export interface TopicPatchInput {
  op: 'upsert' | 'remove'
  text?: string
  replaces?: string
  projectId?: string
  allowedProjectIds?: readonly string[]
  expectedSha?: string
  patchId?: string
  at?: string
  source?: 'manual' | 'learner'
}

export type TopicCommitResult =
  | {
      status: 'committed'
      topic: string
      op: 'upsert' | 'remove'
      patchId: string
      snapshotFile: string
      entry?: MemoryEntry
      replaced?: MemoryEntry
      beforeSha: string
      afterSha: string
      bytes: number
    }
  | {
      status: 'skipped'
      topic: string
      reason: 'unsafe' | 'full' | 'unchanged' | 'duplicate' | 'manual' | 'conflict'
      beforeSha: string
    }

export interface NotebookFsStat {
  mtimeMs: number
  size: number
  ctimeMs?: number
  ino?: number
}

export interface NotebookFsOps {
  link(existingPath: string, newPath: string): Promise<void>
  mkdir(dirPath: string, options?: { recursive?: boolean; mode?: number }): Promise<string | undefined>
  readdir(dirPath: string): Promise<string[]>
  readFile(filePath: string, encoding: 'utf8'): Promise<string>
  readFile(filePath: string): Promise<Buffer>
  rename(oldPath: string, newPath: string): Promise<void>
  rm(filePath: string, options?: { force?: boolean; recursive?: boolean }): Promise<void>
  stat(filePath: string): Promise<NotebookFsStat>
  writeFile(
    filePath: string,
    data: string | Uint8Array,
    options?: { encoding?: BufferEncoding; mode?: number; flag?: string } | BufferEncoding
  ): Promise<void>
}

async function safeNotebookRead(filePath: string, encoding?: 'utf8'): Promise<string | Buffer> {
  const buf = await readSafeBuffer(filePath, { allowHardlinks: true })
  if (buf === null) {
    const err = Object.assign(new Error(`ENOENT: no such file or directory, open '${filePath}'`), {
      code: 'ENOENT'
    })
    throw err
  }
  return encoding ? buf.toString('utf8') : buf
}

async function safeNotebookStat(filePath: string): Promise<NotebookFsStat> {
  const abs = path.resolve(filePath)
  if (!directoryExists(path.dirname(abs), false)) {
    const err = Object.assign(new Error(`ENOENT: no such file or directory, stat '${filePath}'`), {
      code: 'ENOENT'
    })
    throw err
  }
  const info = await lstat(abs)
  if (info.isSymbolicLink()) {
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }
  return { mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, size: info.size, ino: info.ino }
}

async function safeNotebookWriteFile(
  filePath: string,
  data: string | Uint8Array,
  options?: { encoding?: BufferEncoding; mode?: number; flag?: string } | BufferEncoding
): Promise<void> {
  const abs = path.resolve(filePath)
  directoryExists(path.dirname(abs), true)
  const opts = typeof options === 'string' ? { encoding: options } : options
  const mode = opts?.mode ?? 0o600
  const flag = opts?.flag
  if (flag === 'wx') {
    const fh = await open(
      abs,
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW ?? 0),
      mode
    )
    try {
      if (typeof data === 'string') {
        await fh.writeFile(data, { encoding: opts?.encoding ?? 'utf8' })
      } else {
        await fh.writeFile(data)
      }
      await fh.sync()
    } finally {
      await fh.close()
    }
    return
  }
  await writeFile(abs, data, typeof options === 'string' ? { encoding: options, mode } : { ...opts, mode })
}

const DEFAULT_NOTEBOOK_FS: NotebookFsOps = {
  link: (existingPath, newPath) => link(existingPath, newPath),
  mkdir: async (dirPath) => {
    directoryExists(path.resolve(dirPath), true)
    return undefined
  },
  readdir: dirPath => readdir(dirPath),
  readFile: ((filePath: string, encoding?: 'utf8') =>
    safeNotebookRead(filePath, encoding)) as NotebookFsOps['readFile'],
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  rm: (filePath, options) => rm(filePath, options),
  stat: filePath => safeNotebookStat(filePath),
  writeFile: (filePath, data, options) => safeNotebookWriteFile(filePath, data, options)
}

export interface NotebookRepositoryDeps {
  root: string
  zh?: () => boolean
  now?: () => string
  fs?: Partial<NotebookFsOps>
}

function assertSafeId(id: string, label: string): string {
  if (!SAFE_ID_RE.test(id)) throw new Error(`Invalid ${label}: ${id}`)
  return id
}

function assertSafeTopicSlug(topic: string): string {
  if (typeof topic !== 'string' || !TOPIC_MEMORY_SLUG_RE.test(topic)) {
    throw new Error(`Invalid topic slug: ${String(topic)}`)
  }
  return topic
}

function learnerLineFingerprint(
  target: NoteTarget,
  line: { text: string; projectId?: string }
): string {
  const scope = target === 'memory' ? (line.projectId ?? '') : ''
  return sha256Hex(`${target}\0${scope}\0${line.text.trim()}`)
}

function documentLineFingerprints(target: NoteTarget, markdown: string): Set<string> {
  if (target === 'soul') {
    return new Set(learnableSoulLines(markdown).map(line => learnerLineFingerprint('soul', line)))
  }
  return new Set(parseMemoryMarkdown(markdown).entries.map(line => learnerLineFingerprint('memory', line)))
}

function dedupeBoundStrings(items: readonly string[], max: number): string[] {
  const seen = new Set<string>()
  const ordered: string[] = []
  for (let i = items.length - 1; i >= 0; i--) {
    const value = items[i]
    if (!value || seen.has(value)) continue
    seen.add(value)
    ordered.push(value)
    if (ordered.length >= max) break
  }
  ordered.reverse()
  return ordered
}

function fileTimestamp(iso: string): string {
  return iso.replace(/[:.]/g, '-')
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v))
}

function isHardLinkUnsupported(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException)?.code
  return code === 'EXDEV' || code === 'EPERM' || code === 'ENOSYS' || code === 'ENOTSUP' || code === 'EOPNOTSUPP'
}

function sha256Bytes(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function toBuffer(data: string | Uint8Array): Buffer {
  return typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data)
}

function resolveActiveLifoTip<T extends { patchId: string; undonePatchId?: string }>(
  entries: readonly T[]
): T | undefined {
  const stack: T[] = []
  for (const entry of entries) {
    if (entry.undonePatchId) {
      const top = stack.at(-1)
      if (top && top.patchId === entry.undonePatchId) {
        stack.pop()
        continue
      }
      stack.push(entry)
    } else {
      stack.push(entry)
    }
  }
  return stack.at(-1)
}

function extractTopicTitle(markdown: string, slug: string): string {
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const heading = /^#\s+(.+)$/.exec(trimmed)
    if (heading) return heading[1]!.trim() || slug
    break
  }
  return slug
}

function countTopicSubstantiveLines(markdown: string): number {
  let count = 0
  let fence: string | undefined
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim()
    const marker = /^(`{3,}|~{3,})/.exec(trimmed)?.[1]
    if (fence) {
      if (marker?.startsWith(fence) && trimmed === marker) fence = undefined
      continue
    }
    if (marker) {
      fence = marker
      continue
    }
    if (!trimmed || /^(?:#{1,6}(?:\s|$)|<!--|[\s*_=:-]+$)/.test(trimmed)) continue
    count += 1
  }
  return count
}

/**
 * Single authoritative manager for employee & secretary ORCA-style notebooks:
 * `<spaceRoot>/company/notes/<botId>/{soul.md, memory.md, history/}`
 *
 * Guarantees:
 * - per-`(botId, target)` serial write locks + monotonic cache versions (zero lock re-entry);
 * - hot-read on external editor changes via live byte verification;
 * - original live inode moved directly into permanent `history/<target>-<ts>__<patchId>.md` and
 *   NEVER physically unlinked (retired snapshots & rollback/quarantined non-empty inodes are tracked
 *   in `meta.archived` and audited indefinitely), eliminating open-`r+` file descriptor data loss;
 * - unified journal-first `pendingArchives` protocol across ALL quarantine & recovery paths (including
 *   nested copy-restore failures): persists `(sourceFile, archiveFile, patchId, beforeSha)` BEFORE any
 *   rename, never swallows journal or `meta.archived` write errors, and idempotently reconciles both
 *   source and destination paths on restart;
 * - raw-Buffer byte-for-byte conflict preservation & deduplication even after manual conflict edits.
 */
export class NotebookRepository {
  public readonly notesDir: string
  private readonly fs: NotebookFsOps
  private readonly locks = new Map<string, Promise<unknown>>()
  private readonly versions = new Map<string, number>()
  private readonly cache = new Map<string, CachedFile>()
  private readonly topicDirCache = new Map<string, CachedTopicDir>()
  private readonly verifiedArchiveStats = new Map<
    string,
    { mtimeMs: number; ctimeMs?: number; size: number; ino?: number; beforeSha: string }
  >()

  constructor(private readonly deps: NotebookRepositoryDeps) {
    this.notesDir = path.join(deps.root, 'company', 'notes')
    this.fs = { ...DEFAULT_NOTEBOOK_FS, ...(deps.fs ?? {}) }
  }

  private zh(): boolean {
    return this.deps.zh?.() ?? true
  }

  private msg(zh: string, en: string): string {
    return this.zh() ? zh : en
  }

  private now(): string {
    return this.deps.now ? this.deps.now() : new Date().toISOString()
  }

  private cacheKey(botId: string, target: NoteTarget): string {
    return `${botId}:${target}`
  }

  private botDir(botId: string): string {
    const id = botId === SECRETARY_ID ? SECRETARY_ID : assertSafeId(botId, 'botId')
    return path.join(this.notesDir, id)
  }

  public notePath(botId: string, target: NoteTarget): string {
    return path.join(this.botDir(botId), target === 'soul' ? 'soul.md' : 'memory.md')
  }

  public topicMemoryDir(botId: string): string {
    return path.join(this.botDir(botId), 'memory')
  }

  public topicMemoryPath(botId: string, topic: string): string {
    const slug = assertSafeTopicSlug(topic)
    const dir = this.topicMemoryDir(botId)
    const resolved = path.resolve(dir, `${slug}.md`)
    const rel = path.relative(path.resolve(dir), resolved)
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      throw new Error(`Invalid topic path: ${topic}`)
    }
    return resolved
  }

  private topicMetaPath(botId: string, topic: string): string {
    return path.join(this.historyDir(botId), `topic-${assertSafeTopicSlug(topic)}-meta.json`)
  }

  private topicJournalPath(botId: string, topic: string): string {
    return path.join(this.historyDir(botId), `.topic-${assertSafeTopicSlug(topic)}.journal.json`)
  }

  private historyDir(botId: string): string {
    return path.join(this.botDir(botId), 'history')
  }

  private historyMetaPath(botId: string, target: NoteTarget): string {
    return path.join(this.historyDir(botId), `${target}-meta.json`)
  }

  private journalPath(botId: string, target: NoteTarget): string {
    return path.join(this.historyDir(botId), `.${target}-commit.journal.json`)
  }

  private emptyTemplate(botId: string, target: NoteTarget): string {
    if (target === 'memory') return EMPTY_MEMORY_MD
    return botId === SECRETARY_ID ? DEFAULT_SECRETARY_SOUL_MD : EMPTY_SOUL_MD
  }

  private withLockKey<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve()
    const next = prev.catch(() => undefined).then(fn)
    const tail = next.catch(() => undefined)
    this.locks.set(key, tail)
    void tail.finally(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key)
    })
    return next
  }

  private withLock<T>(botId: string, target: NoteTarget, fn: () => Promise<T>): Promise<T> {
    return this.withLockKey(this.cacheKey(botId, target), fn)
  }

  private getVersion(key: string): number {
    return this.versions.get(key) ?? 0
  }

  private bumpVersion(key: string): number {
    const next = this.getVersion(key) + 1
    this.versions.set(key, next)
    return next
  }

  private isSafeSnapshotFilename(file: unknown, target: NoteTarget): file is string {
    if (typeof file !== 'string' || !file) return false
    if (file.includes('/') || file.includes('\\') || file.includes('..') || file.includes('\0')) return false
    return path.basename(file) === file && file.startsWith(`${target}-`) && file.endsWith('.md')
  }

  private isSafeQuarantineFilename(file: unknown, target: NoteTarget): file is string {
    if (typeof file !== 'string' || !file) return false
    if (file.includes('/') || file.includes('\\') || file.includes('..') || file.includes('\0')) return false
    const expectedPrefix = `${target === 'soul' ? 'soul.md' : 'memory.md'}.quarantine.`
    return path.basename(file) === file && file.startsWith(expectedPrefix)
  }

  private makeQuarantineFilename(noteFilePath: string): string {
    return `${path.basename(noteFilePath)}.quarantine.${process.pid}.${randomBytes(4).toString('hex')}`
  }

  private makeRecoveredArchiveFilename(target: NoteTarget, commitId: string): string {
    const safeCommit = commitId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 32) || 'recovered'
    return `${target}-recovered-${fileTimestamp(this.now())}__${safeCommit}-${randomBytes(3).toString('hex')}.md`
  }

  private async readRawFile(filePath: string): Promise<Buffer> {
    const raw = await this.fs.readFile(filePath)
    return Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8')
  }

  private async readRawFileOrNull(filePath: string): Promise<Buffer | null> {
    try {
      return await this.readRawFile(filePath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  private async writeAtomicFile(filePath: string, content: string | Uint8Array): Promise<void> {
    await this.fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 })
    const tmp = `${filePath}.tmp.${process.pid}.${randomUUID()}`
    let renamed = false
    try {
      const opts =
        typeof content === 'string'
          ? { encoding: 'utf8' as const, mode: 0o600, flag: 'wx' as const }
          : { mode: 0o600, flag: 'wx' as const }
      await this.fs.writeFile(tmp, content, opts)
      await this.fs.rename(tmp, filePath)
      renamed = true
    } finally {
      if (!renamed) {
        await this.fs.rm(tmp, { force: true }).catch(() => undefined)
      }
    }
  }

  private async persistJournal(journalCtx: JournalContext): Promise<void> {
    await this.writeAtomicFile(journalCtx.jPath, `${JSON.stringify(journalCtx.journal, null, 2)}\n`)
  }

  /**
   * Copy-on-write append of a `PendingArchiveTask` into `journal.pendingArchives` BEFORE any rename!
   * NEVER swallows persistence failures: if writing the journal throws (e.g. `ENOSPC`), in-memory
   * `pendingArchives` stays unchanged and the error propagates so the caller aborts BEFORE renaming!
   */
  private async addPendingArchiveToJournal(
    journalCtx: JournalContext,
    task: PendingArchiveTask
  ): Promise<void> {
    const prev = journalCtx.journal.pendingArchives ? [...journalCtx.journal.pendingArchives] : undefined
    const next = prev ? [...prev, task] : [task]
    journalCtx.journal.pendingArchives = next
    try {
      await this.persistJournal(journalCtx)
    } catch (err) {
      if (prev) journalCtx.journal.pendingArchives = prev
      else delete journalCtx.journal.pendingArchives
      throw err
    }
  }

  private async removePendingArchiveFromJournal(
    journalCtx: JournalContext,
    archiveFile: string
  ): Promise<void> {
    const prev = journalCtx.journal.pendingArchives
    if (!prev?.length) return
    const next = prev.filter(t => t.archiveFile !== archiveFile)
    if (next.length > 0) journalCtx.journal.pendingArchives = next
    else delete journalCtx.journal.pendingArchives
    try {
      await this.persistJournal(journalCtx)
    } catch (err) {
      journalCtx.journal.pendingArchives = prev
      throw err
    }
  }

  private conflictFilePath(noteFilePath: string, content: string | Uint8Array, commitId: string): string {
    const safeCommit = commitId.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 48) || 'conflict'
    const sha12 = sha256Bytes(content).slice(0, 12)
    return `${noteFilePath}.conflict.${safeCommit}.${sha12}.md`
  }

  /**
   * Persists a deterministic deduplicated conflict copy (`<note>.conflict.<commitId>.<rawSha12>.md`)
   * using raw `Buffer` bytes.
   * If the user manually edited the default conflict path, preserves the user's edit untouched and
   * reuses any existing same-prefix copy with identical raw bytes so repeated startups never
   * proliferate duplicate copies (1 -> 2 -> 3).
   */
  private async writeConflictCopy(
    noteFilePath: string,
    content: string | Uint8Array,
    commitId: string
  ): Promise<string> {
    const contentBuf = toBuffer(content)
    const conflictPath = this.conflictFilePath(noteFilePath, contentBuf, commitId)
    try {
      await this.installBodyExclusive(conflictPath, contentBuf, { isConflictCopy: true })
      return conflictPath
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
        const existingBuf = await this.readRawFileOrNull(conflictPath).catch(() => null)
        if (existingBuf !== null && existingBuf.equals(contentBuf)) {
          return conflictPath
        }
        const dir = path.dirname(conflictPath)
        const basePrefix = path.basename(conflictPath).slice(0, -3)
        const siblings = await this.fs.readdir(dir).catch(() => [] as string[])
        for (const name of siblings) {
          if (!name.startsWith(basePrefix) || !name.endsWith('.md')) continue
          const candidatePath = path.join(dir, name)
          if (candidatePath === conflictPath) continue
          const candidateBuf = await this.readRawFileOrNull(candidatePath).catch(() => null)
          if (candidateBuf !== null && candidateBuf.equals(contentBuf)) {
            return candidatePath
          }
        }
        const deterministicCopy = path.join(dir, `${basePrefix}.copy.md`)
        try {
          await this.installBodyExclusive(deterministicCopy, contentBuf, { isConflictCopy: true })
          return deterministicCopy
        } catch (copyErr) {
          if ((copyErr as NodeJS.ErrnoException).code === 'EEXIST') {
            const copyBuf = await this.readRawFileOrNull(deterministicCopy).catch(() => null)
            if (copyBuf !== null && copyBuf.equals(contentBuf)) return deterministicCopy
          } else {
            throw copyErr
          }
        }
        const disambiguated = path.join(dir, `${basePrefix}-${randomBytes(3).toString('hex')}.md`)
        await this.installBodyExclusive(disambiguated, contentBuf, { isConflictCopy: true })
        return disambiguated
      }
      throw err
    }
  }

  /**
   * Idempotently registers an archived inode in `history/<target>-meta.json` (`meta.archived`)
   * without altering the 10-entry undoable `entries` array. NEVER swallows write failures!
   */
  private async appendArchivedSnapshotRef(
    botId: string,
    target: NoteTarget,
    ref: ArchivedSnapshotRef
  ): Promise<void> {
    const metaFilePath = this.historyMetaPath(botId, target)
    const metaExists = await this.fs.stat(metaFilePath).then(() => true, err => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    })
    const meta: NotebookMetaFile = metaExists
      ? await this.readMetaState(botId, target)
      : { version: 1, entries: [], archived: [] }

    if (!meta.archived.some(a => a.file === ref.file)) {
      meta.archived.push(ref)
      if (meta.archived.length > MAX_ARCHIVED_SNAPSHOTS) {
        meta.archived.splice(0, meta.archived.length - MAX_ARCHIVED_SNAPSHOTS)
      }
      await this.writeAtomicFile(metaFilePath, `${JSON.stringify(meta, null, 2)}\n`)
    }
  }

  /**
   * Idempotently finishes a journaled `PendingArchiveTask`, checking BOTH `sourceFile` and `archiveFile`:
   * - NEVER unlinks a quarantined inode merely because a single read returned 0 bytes (an external editor
   *   holding an open `r+` handle briefly exposes 0 bytes between `truncate(0)` and writing v2!).
   * - Moves `sourceFile` -> `history/<archiveFile>` preserving the exact inode, registers `meta.archived`
   *   with `beforeSha` (preserving any earlier non-empty `beforeSha` recorded in the journal), writes
   *   non-empty conflict copies from `initialConflictBuf` / `initialBuf` / post-archive `latestBuf`,
   *   and ONLY clears `task` from `journal.pendingArchives` after `meta.archived` and conflict copies succeed.
   */
  private async completePendingArchive(
    botId: string,
    target: NoteTarget,
    journalCtx: JournalContext,
    task: PendingArchiveTask,
    initialConflictBuf?: Buffer
  ): Promise<string | undefined> {
    const noteFilePath = this.notePath(botId, target)
    const histDir = this.historyDir(botId)
    const sourcePath = task.sourceFile ? path.join(path.dirname(noteFilePath), task.sourceFile) : null
    const archivePath = path.join(histDir, task.archiveFile)
    const existingExtraPath = task.extraArchiveFile ? path.join(histDir, task.extraArchiveFile) : null

    // Persist non-empty first-read draft conflict copy FIRST — BEFORE re-reading ANY path,
    // BEFORE archive rename, and BEFORE `meta.archived` write — so a transient read `EIO` after
    // `truncate(0)` NEVER loses the in-memory v1 bytes!
    let conflictPath: string | undefined
    if (task.writeConflict && initialConflictBuf && initialConflictBuf.length > 0) {
      conflictPath = await this.writeConflictCopy(noteFilePath, initialConflictBuf, task.patchId)
    }

    const sourceBuf = sourcePath ? await this.readRawFileOrNull(sourcePath) : null
    let archiveBuf = await this.readRawFileOrNull(archivePath)
    let extraArchiveBuf = existingExtraPath ? await this.readRawFileOrNull(existingExtraPath) : null

    // None of source, primary archive, or extra archive exist on disk -> drop no-op task cleanly.
    if (sourceBuf === null && archiveBuf === null && extraArchiveBuf === null) {
      await this.removePendingArchiveFromJournal(journalCtx, task.archiveFile)
      return conflictPath
    }

    if (archiveBuf === null && sourceBuf !== null) {
      if (task.writeConflict && sourceBuf.length > 0 && (!initialConflictBuf || !sourceBuf.equals(initialConflictBuf))) {
        const srcConflict = await this.writeConflictCopy(noteFilePath, sourceBuf, task.patchId)
        conflictPath = conflictPath ?? srcConflict
      }
      if (!task.beforeSha) {
        task.beforeSha = sha256Bytes(sourceBuf)
        await this.persistJournal(journalCtx)
      }
      await this.fs.mkdir(histDir, { recursive: true })
      await this.fs.rename(sourcePath!, archivePath)
      archiveBuf = await this.readRawFile(archivePath)
    } else if (archiveBuf !== null && sourceBuf !== null && sourcePath) {
      // Defensive dual-path coexistence: BOTH `sourceFile` and `archiveFile` exist!
      // Persist `extraArchiveFile` + `extraBeforeSha` into journal FIRST before renaming `sourcePath`!
      if (task.writeConflict && sourceBuf.length > 0 && !sourceBuf.equals(archiveBuf)) {
        const srcConflict = await this.writeConflictCopy(noteFilePath, sourceBuf, task.patchId)
        conflictPath = conflictPath ?? srcConflict
      }
      if (!task.extraArchiveFile) {
        task.extraArchiveFile = this.makeRecoveredArchiveFilename(target, task.patchId)
        task.extraBeforeSha = sha256Bytes(sourceBuf)
        await this.persistJournal(journalCtx)
      } else if (!task.extraBeforeSha) {
        task.extraBeforeSha = sha256Bytes(sourceBuf)
        await this.persistJournal(journalCtx)
      }
      const extraArchivePath = path.join(histDir, task.extraArchiveFile)
      await this.fs.mkdir(histDir, { recursive: true })
      await this.fs.rename(sourcePath, extraArchivePath)
      extraArchiveBuf = await this.readRawFile(extraArchivePath)
    }

    // Idempotently register primary `archiveFile` in `meta.archived` & audit live bytes!
    if (archiveBuf !== null) {
      const recordBeforeSha = task.beforeSha ?? sha256Bytes(archiveBuf)
      if (task.writeConflict && archiveBuf.length > 0 && (!initialConflictBuf || !archiveBuf.equals(initialConflictBuf))) {
        const archConflict = await this.writeConflictCopy(noteFilePath, archiveBuf, task.patchId)
        conflictPath = conflictPath ?? archConflict
      }
      await this.appendArchivedSnapshotRef(botId, target, {
        file: task.archiveFile,
        patchId: task.patchId,
        beforeSha: recordBeforeSha
      })
      const latestBuf = await this.readRawFileOrNull(archivePath)
      if (latestBuf !== null && latestBuf.length > 0 && sha256Bytes(latestBuf) !== recordBeforeSha) {
        const drifted = await this.writeConflictCopy(noteFilePath, latestBuf, task.patchId)
        conflictPath = conflictPath ?? drifted
      }
    }

    // Idempotently register `extraArchiveFile` (if any) in `meta.archived` & audit live bytes!
    if (task.extraArchiveFile && extraArchiveBuf !== null) {
      const extraArchivePath = path.join(histDir, task.extraArchiveFile)
      const extraBeforeSha = task.extraBeforeSha ?? sha256Bytes(extraArchiveBuf)
      if (task.writeConflict && extraArchiveBuf.length > 0 && (!archiveBuf || !extraArchiveBuf.equals(archiveBuf))) {
        const extraConflict = await this.writeConflictCopy(noteFilePath, extraArchiveBuf, task.patchId)
        conflictPath = conflictPath ?? extraConflict
      }
      await this.appendArchivedSnapshotRef(botId, target, {
        file: task.extraArchiveFile,
        patchId: task.patchId,
        beforeSha: extraBeforeSha
      })
      const extraLatest = await this.readRawFileOrNull(extraArchivePath)
      if (extraLatest !== null && extraLatest.length > 0 && sha256Bytes(extraLatest) !== extraBeforeSha) {
        const drifted = await this.writeConflictCopy(noteFilePath, extraLatest, task.patchId)
        conflictPath = conflictPath ?? drifted
      }
    }

    // ONLY AFTER all inodes are registered in `meta.archived` AND required conflict copies are on disk,
    // remove `task` from `journal.pendingArchives`!
    await this.removePendingArchiveFromJournal(journalCtx, task.archiveFile)
    return conflictPath
  }

  /**
   * Journal-first TOCTOU-free quarantine of `targetPath`:
   * 1. Persists `{ sourceFile, archiveFile, patchId, writeConflict }` into `journal.pendingArchives`
   *    BEFORE calling `rename(targetPath, quarantinePath)` (aborts before rename if journal write fails!).
   * 2. Atomically renames `targetPath` -> `quarantinePath`.
   * 3. Reads raw bytes & records `beforeSha` in journal — NEVER unlinking even a 0-byte inode
   *    (an external `r+` editor may be between `truncate(0)` and writing v2!).
   */
  private async quarantineTargetWithJournal(params: {
    targetPath: string
    target: NoteTarget
    commitId: string
    journalCtx: JournalContext
    writeConflict: boolean
  }): Promise<{ task: PendingArchiveTask; qBuf: Buffer; quarantinePath: string } | null> {
    const { targetPath, target, commitId, journalCtx, writeConflict } = params
    const sourceFile = this.makeQuarantineFilename(targetPath)
    const archiveFile = this.makeRecoveredArchiveFilename(target, commitId)
    const quarantinePath = path.join(path.dirname(targetPath), sourceFile)
    const task: PendingArchiveTask = {
      sourceFile,
      archiveFile,
      patchId: commitId,
      writeConflict
    }

    // MUST persist to journal BEFORE `rename`! If journal write fails (e.g. ENOSPC), throws immediately
    // WITHOUT calling `rename` -> zero untracked stray quarantine files!
    await this.addPendingArchiveToJournal(journalCtx, task)

    try {
      await this.fs.rename(targetPath, quarantinePath)
    } catch (qErr) {
      if ((qErr as NodeJS.ErrnoException).code === 'ENOENT') {
        await this.removePendingArchiveFromJournal(journalCtx, archiveFile)
        return null
      }
      throw qErr
    }

    const qBuf = await this.readRawFile(quarantinePath)
    // Persist non-empty first-read draft conflict copy IMMEDIATELY BEFORE committing `beforeSha`
    // to journal or re-reading any path, so even a crash right after `beforeSha` persists or an `EIO`
    // on the second read after `truncate(0)` can NEVER lose the first-read draft bytes!
    if (writeConflict && qBuf.length > 0) {
      await this.writeConflictCopy(targetPath, qBuf, commitId)
    }
    task.beforeSha = sha256Bytes(qBuf)
    await this.persistJournal(journalCtx)
    return { task, qBuf, quarantinePath }
  }

  /**
   * Atomically installs `content` at `targetPath` strictly WITHOUT clobbering any existing file:
   * 1. Stages 100% of bytes into a sibling temp file first (`bodyTmp`).
   * 2. Installs complete file atomically via `link(bodyTmp, targetPath)` (`EEXIST` if target exists).
   * 3. Only if the filesystem genuinely lacks hard-link support (`EXDEV`/`EPERM`/`ENOSYS`/`ENOTSUP`/`EOPNOTSUPP`),
   *    records `installMode = 'wx'` via `onInstallMode` and falls back to `writeFile(..., { flag: 'wx' })`.
   *    On mid-write failure (e.g. `ENOSPC`), runs the journal-first `quarantineTargetWithJournal` +
   *    `completePendingArchive` pipeline (NEVER renaming without journal, NEVER swallowing journal or
   *    `meta.archived` errors, NEVER unlinking non-empty inodes!).
   */
  private async installBodyExclusive(
    targetPath: string,
    content: string | Uint8Array,
    options?: {
      botId?: string
      target?: NoteTarget
      commitId?: string
      isConflictCopy?: boolean
      journalCtx?: JournalContext
      onInstallMode?: (mode: 'wx') => Promise<void>
      onQuarantineIncomplete?: () => void
    }
  ): Promise<'link' | 'wx'> {
    await this.fs.mkdir(path.dirname(targetPath), { recursive: true })
    const wxOpts = typeof content === 'string'
      ? { encoding: 'utf8' as const, mode: 0o600, flag: 'wx' }
      : { mode: 0o600, flag: 'wx' }

    const tmpPath = `${targetPath}.stage.${process.pid}.${randomUUID()}`
    try {
      await this.fs.writeFile(tmpPath, content, wxOpts)
    } catch (stageErr) {
      await this.fs.rm(tmpPath, { force: true }).catch(() => undefined)
      throw stageErr
    }

    let needWxFallback = false
    try {
      await this.fs.link(tmpPath, targetPath)
      await this.fs.rm(tmpPath, { force: true }).catch(() => undefined)
      return 'link'
    } catch (linkErr) {
      await this.fs.rm(tmpPath, { force: true }).catch(() => undefined)
      if (isHardLinkUnsupported(linkErr)) {
        needWxFallback = true
      } else {
        throw linkErr
      }
    }

    if (!needWxFallback) return 'link'

    await options?.onInstallMode?.('wx')

    try {
      await this.fs.writeFile(targetPath, content, wxOpts)
      return 'wx'
    } catch (wxErr) {
      const code = (wxErr as NodeJS.ErrnoException).code
      if (code !== 'EEXIST') {
        if (!options?.journalCtx || !options.botId || !options.target || options.isConflictCopy) {
          // Only remove an empty 0-byte shell for our own freshly-created conflict-copy target;
          // NEVER unlink a notebook path without a commit journal!
          if (options?.isConflictCopy) {
            const liveBuf = await this.readRawFileOrNull(targetPath).catch(() => null)
            if (liveBuf !== null && liveBuf.length === 0) {
              await this.fs.rm(targetPath, { force: true }).catch(() => undefined)
            }
          }
          throw wxErr
        }

        const { botId, target, journalCtx } = options
        const commitId = options.commitId ?? journalCtx.journal.entry.patchId

        // 1. Journal-first quarantine! If writing `journal.pendingArchives` fails (e.g. ENOSPC),
        //    abort immediately BEFORE any `rename`, flag quarantineIncomplete, and propagate!
        let quarantined: { task: PendingArchiveTask; qBuf: Buffer; quarantinePath: string } | null
        try {
          quarantined = await this.quarantineTargetWithJournal({
            targetPath,
            target,
            commitId,
            journalCtx,
            writeConflict: true
          })
        } catch (qErr) {
          options.onQuarantineIncomplete?.()
          throw qErr
        }

        if (quarantined) {
          const { task, qBuf, quarantinePath } = quarantined
          const expectedBuf = toBuffer(content)
          const isStrictPrefix =
            qBuf.length < expectedBuf.length && expectedBuf.subarray(0, qBuf.length).equals(qBuf)

          try {
            if (isStrictPrefix) {
              // Prefix or momentarily 0-byte file: archive inode permanently in `meta.archived`
              // AND preserve initial non-empty bytes in a dedup conflict copy!
              await this.completePendingArchive(botId, target, journalCtx, task, qBuf)
            } else {
              // Guaranteed non-prefix external replacement arrived before quarantine rename!
              // Try zero-block hard link back onto `targetPath` first (keeps live inode at `targetPath`).
              let linkedBack = false
              try {
                await this.fs.link(quarantinePath, targetPath)
                linkedBack = true
                await this.fs.rm(quarantinePath, { force: true })
                await this.removePendingArchiveFromJournal(journalCtx, task.archiveFile)
              } catch (linkBackErr) {
                if (isHardLinkUnsupported(linkBackErr)) {
                  // No hard links: copy external bytes back onto `targetPath`, AND archive `quarantinePath`
                  // inode in `meta.archived` (NEVER unlink!). Any nested `wx` failure uses the same journaled pipeline.
                  let copiedBack = false
                  try {
                    await this.fs.writeFile(targetPath, qBuf, { mode: 0o600, flag: 'wx' })
                    copiedBack = true
                  } catch (wxBackErr) {
                    if ((wxBackErr as NodeJS.ErrnoException).code !== 'EEXIST') {
                      const nested = await this.quarantineTargetWithJournal({
                        targetPath,
                        target,
                        commitId,
                        journalCtx,
                        writeConflict: true
                      })
                      if (nested) {
                        await this.completePendingArchive(botId, target, journalCtx, nested.task, nested.qBuf)
                      }
                    }
                    copiedBack = false
                  }
                  if (copiedBack) {
                    task.writeConflict = false
                    await this.persistJournal(journalCtx)
                  }
                  await this.completePendingArchive(botId, target, journalCtx, task, qBuf)
                } else {
                  await this.completePendingArchive(botId, target, journalCtx, task, qBuf)
                }
              }
              if (linkedBack) {
                // Restored exact external inode to `targetPath` and removed task from journal.
              }
            }
          } catch (archiveErr) {
            // `meta.archived` or conflict-copy write failed (e.g. EIO/ENOSPC):
            // task remains durably recorded in `journal.pendingArchives` for restart retry!
            options.onQuarantineIncomplete?.()
            throw archiveErr
          }
        }
      }
      throw wxErr
    }
  }

  /**
   * Restores an uncommitted moved-aside `snapshotPath` back onto `noteFilePath` strictly without
   * clobbering any newer external file AND without ever unlinking a live inode:
   * - Prefers `link(snapshotPath, noteFilePath)` so the EXACT original inode returns to `noteFilePath`
   *   atomically (removing ONLY the history alias while link count stays 1 at `noteFilePath`).
   * - When hard links are unsupported, copies `snapBuf` to `noteFilePath` via `installBodyExclusive`
   *   (passing the SAME `journalCtx` so any nested partial copy-restore failure is journaled in
   *   `pendingArchives`!), AND archives `snapshotPath` via `pendingArchives` -> `meta.archived`!
   * - On `EEXIST`, preserves `noteFilePath` untouched AND archives `snapshotPath` via `pendingArchives`
   *   -> `meta.archived` + dedup conflict copy!
   */
  private async restoreUncommittedSnapshotStrict(params: {
    botId: string
    target: NoteTarget
    noteFilePath: string
    snapshotPath: string
    commitId: string
    journalCtx: JournalContext
  }): Promise<'restored' | 'preserved_conflict'> {
    const { botId, target, noteFilePath, snapshotPath, commitId, journalCtx } = params
    const snapBuf = await this.readRawFile(snapshotPath)
    const snapSha = sha256Bytes(snapBuf)
    const snapshotFile = path.basename(snapshotPath)

    const archiveSnapshotViaJournal = async (writeConflict: boolean): Promise<void> => {
      const task: PendingArchiveTask = {
        sourceFile: '',
        archiveFile: snapshotFile,
        patchId: commitId,
        beforeSha: snapSha,
        writeConflict
      }
      await this.addPendingArchiveToJournal(journalCtx, task)
      await this.completePendingArchive(botId, target, journalCtx, task)
    }

    let needCopyFallback = false
    try {
      await this.fs.link(snapshotPath, noteFilePath)
      await this.fs.rm(snapshotPath, { force: true })
      return 'restored'
    } catch (linkErr) {
      const code = (linkErr as NodeJS.ErrnoException).code
      if (code === 'EEXIST') {
        await archiveSnapshotViaJournal(true)
        this.bumpVersion(this.cacheKey(botId, target))
        return 'preserved_conflict'
      }
      if (isHardLinkUnsupported(linkErr)) {
        needCopyFallback = true
      } else {
        throw linkErr
      }
    }

    if (!needCopyFallback) return 'restored'

    try {
      await this.installBodyExclusive(noteFilePath, snapBuf, {
        botId,
        target,
        commitId,
        journalCtx
      })
    } catch (restoreErr) {
      if ((restoreErr as NodeJS.ErrnoException).code === 'EEXIST') {
        await archiveSnapshotViaJournal(true)
        this.bumpVersion(this.cacheKey(botId, target))
        return 'preserved_conflict'
      }
      throw restoreErr
    }

    // Copy succeeded onto a new inode at `noteFilePath`; NEVER unlink original `snapshotPath` inode!
    // Archive it via `pendingArchives` -> `meta.archived` so any `r+` handle stays tracked forever!
    await archiveSnapshotViaJournal(false)
    return 'restored'
  }

  /**
   * Audits tracked snapshots:
   * - Active undoable `entries` (<= 10) are always byte-hashed directly.
   * - Retired/recovered `archived` refs (capped at `MAX_ARCHIVED_SNAPSHOTS`) use
   *   O(1) stat metadata caching (`mtimeMs`, `ctimeMs`, `size`, `ino`) so unchanged
   *   archives avoid O(N) disk re-hashing on every read/write/undo while immediately
   *   detecting any live open-`r+` write or external modification.
   */
  private async auditTrackedSnapshots(
    botId: string,
    target: NoteTarget,
    meta: NotebookMetaFile
  ): Promise<void> {
    if (!meta.entries.length && !meta.archived.length) return
    const histDir = this.historyDir(botId)
    const noteFilePath = this.notePath(botId, target)

    for (const item of meta.entries) {
      if (!this.isSafeSnapshotFilename(item.file, target)) continue
      const snapPath = path.join(histDir, item.file)
      const liveBuf = await this.readRawFileOrNull(snapPath)
      if (liveBuf === null || liveBuf.length === 0) continue
      if (sha256Bytes(liveBuf) !== item.beforeSha) {
        await this.writeConflictCopy(noteFilePath, liveBuf, item.patchId)
      }
    }

    for (const item of meta.archived) {
      if (!this.isSafeSnapshotFilename(item.file, target)) continue
      const snapPath = path.join(histDir, item.file)
      let st: NotebookFsStat
      try {
        st = await this.fs.stat(snapPath)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          this.verifiedArchiveStats.delete(snapPath)
          continue
        }
        throw err
      }
      if (st.size === 0) continue
      const cached = this.verifiedArchiveStats.get(snapPath)
      if (
        cached &&
        cached.beforeSha === item.beforeSha &&
        cached.mtimeMs === st.mtimeMs &&
        cached.size === st.size &&
        cached.ctimeMs === st.ctimeMs &&
        cached.ino === st.ino
      ) {
        continue
      }
      const liveBuf = await this.readRawFileOrNull(snapPath)
      if (liveBuf === null || liveBuf.length === 0) continue
      if (sha256Bytes(liveBuf) !== item.beforeSha) {
        this.verifiedArchiveStats.delete(snapPath)
        await this.writeConflictCopy(noteFilePath, liveBuf, item.patchId)
      } else {
        this.verifiedArchiveStats.set(snapPath, {
          mtimeMs: st.mtimeMs,
          ctimeMs: st.ctimeMs,
          size: st.size,
          ino: st.ino,
          beforeSha: item.beforeSha
        })
      }
    }
  }

  private async reconcilePendingCommitIfPresent(botId: string, target: NoteTarget): Promise<void> {
    const jPath = this.journalPath(botId, target)
    const exists = await this.fs.stat(jPath).then(() => true, err => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    })
    if (!exists) return
    await this.withLock(botId, target, () => this.reconcilePendingCommitLocked(botId, target))
  }

  /**
   * Completes or safely rolls back an interrupted commit journal:
   * - Step 0 drains all `journal.pendingArchives` (checking BOTH `sourceFile` and `archiveFile`,
   *   idempotently registering `meta.archived` + writing dedup conflict copies, propagating I/O errors).
   * - Then reconciles the main commit (`metaHasEntry` / Case 1 / Case 2 / Case 3) using the exact same
   *   journal-first `pendingArchives` pipeline so even nested recovery crashes recover 100% cleanly!
   */
  private async reconcilePendingCommitLocked(botId: string, target: NoteTarget): Promise<void> {
    const jPath = this.journalPath(botId, target)
    let rawText: string
    try {
      rawText = await this.fs.readFile(jPath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
      throw err
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      throw uiError('noteJournal', new Error(
        this.msg(
          `笔记提交日志损坏（.${target}-commit.journal.json），已中止操作以保护数据。`,
          `Corrupted ${target} commit journal; refusing to modify notebook or history.`
        )
      ), `.${target}-commit.journal.json`)
    }

    if (
      !isPlainObject(parsed) ||
      parsed.version !== 1 ||
      parsed.target !== target ||
      typeof parsed.hadOriginalFile !== 'boolean' ||
      !this.isSafeSnapshotFilename(parsed.snapshotFile, target) ||
      typeof parsed.expectedBeforeSha !== 'string' ||
      typeof parsed.expectedAfterSha !== 'string' ||
      (parsed.installMode !== 'pending' && parsed.installMode !== 'link' && parsed.installMode !== 'wx') ||
      typeof parsed.bodyInstalled !== 'boolean' ||
      !isPlainObject(parsed.entry) ||
      typeof parsed.entry.patchId !== 'string' ||
      !parsed.entry.patchId.trim() ||
      typeof parsed.at !== 'string'
    ) {
      throw uiError('noteJournal', new Error(
        this.msg(
          `笔记提交日志格式无效（.${target}-commit.journal.json），已中止操作以保护数据。`,
          `Invalid ${target} commit journal schema; refusing to modify notebook or history.`
        )
      ), `.${target}-commit.journal.json`)
    }

    let validatedPendingArchives: PendingArchiveTask[] | undefined
    if (parsed.pendingArchives !== undefined) {
      if (!Array.isArray(parsed.pendingArchives)) {
        throw uiError('noteJournal', new Error(
          this.msg(
            `笔记提交日志格式无效（.${target}-commit.journal.json），已中止操作以保护数据。`,
            `Invalid ${target} commit journal pendingArchives schema; refusing to modify notebook or history.`
          )
        ), `.${target}-commit.journal.json`)
      }
      validatedPendingArchives = []
      for (const item of parsed.pendingArchives) {
        if (
          !isPlainObject(item) ||
          (item.sourceFile !== '' && !this.isSafeQuarantineFilename(item.sourceFile, target)) ||
          !this.isSafeSnapshotFilename(item.archiveFile, target) ||
          (item.extraArchiveFile !== undefined && !this.isSafeSnapshotFilename(item.extraArchiveFile, target)) ||
          (item.extraBeforeSha !== undefined && (typeof item.extraBeforeSha !== 'string' || !item.extraBeforeSha.trim())) ||
          typeof item.patchId !== 'string' ||
          !item.patchId.trim() ||
          (item.beforeSha !== undefined && (typeof item.beforeSha !== 'string' || !item.beforeSha.trim())) ||
          typeof item.writeConflict !== 'boolean'
        ) {
          throw uiError('noteJournal', new Error(
            this.msg(
              `笔记提交日志归档待办格式无效（.${target}-commit.journal.json），已中止操作以保护数据。`,
              `Invalid ${target} commit journal pendingArchive entry; refusing to modify notebook or history.`
            )
          ), `.${target}-commit.journal.json`)
        }
        validatedPendingArchives.push({
          sourceFile: item.sourceFile,
          archiveFile: item.archiveFile,
          ...(item.extraArchiveFile !== undefined ? { extraArchiveFile: item.extraArchiveFile } : {}),
          ...(item.extraBeforeSha !== undefined ? { extraBeforeSha: item.extraBeforeSha } : {}),
          patchId: item.patchId,
          ...(item.beforeSha !== undefined ? { beforeSha: item.beforeSha } : {}),
          writeConflict: item.writeConflict
        })
      }
    }

    const validatedNextMeta = this.parseMetaPayload(parsed.nextMeta, target, `.${target}-commit.journal.json`)
    const journal: PendingCommitJournal = {
      ...(parsed as unknown as PendingCommitJournal),
      ...(validatedPendingArchives?.length ? { pendingArchives: validatedPendingArchives } : {}),
      nextMeta: validatedNextMeta
    }
    if (!validatedPendingArchives?.length) {
      delete journal.pendingArchives
    }
    const journalCtx: JournalContext = { journal, jPath }

    const histDir = this.historyDir(botId)
    const noteFilePath = this.notePath(botId, target)
    const metaFilePath = this.historyMetaPath(botId, target)
    const snapshotPath = path.join(histDir, journal.snapshotFile)
    const commitId = journal.entry.patchId

    // Step 0: Drain ALL pending archive tasks FIRST (checks BOTH `sourceFile` & `archiveFile`!).
    // If `meta.archived` or conflict copy throws EIO, propagates immediately with task still in journal!
    if (journal.pendingArchives?.length) {
      for (const task of [...journal.pendingArchives]) {
        await this.completePendingArchive(botId, target, journalCtx, task)
      }
    }

    // Check whether meta already recorded this commit's patchId (or already archived its rollback snapshot).
    const metaExists = await this.fs.stat(metaFilePath).then(() => true, err => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    })
    const existingMeta: NotebookMetaFile =
      !metaExists && journal.nextMeta.entries.length === 1 && journal.nextMeta.archived.length === 0
        ? { version: 1, entries: [], archived: [] }
        : await this.readMetaState(botId, target)

    // A committed journal entry is always recorded in `existingMeta.entries` (NEVER match recovered fragments
    // in `archived` as committed!).
    const metaHasEntry = existingMeta.entries.some(r => r.patchId === commitId)
    if (metaHasEntry) {
      if (journal.hadOriginalFile) {
        const snapBuf = await this.readRawFileOrNull(snapshotPath)
        if (snapBuf !== null && sha256Bytes(snapBuf) !== journal.expectedBeforeSha) {
          await this.writeConflictCopy(noteFilePath, snapBuf, commitId)
        }
      }
      await this.fs.rm(jPath, { force: true })
      return
    }

    const liveBuf = await this.readRawFileOrNull(noteFilePath)
    const liveSha = liveBuf !== null ? sha256Bytes(liveBuf) : null

    // If rollback ALREADY archived `journal.snapshotFile` into `meta.archived` (e.g. copy-restore succeeded
    // and crashed right after archiving `snapshotPath` before removing `jPath`) AND `noteFilePath` exists:
    // rollback is already 100% settled — simply clean up `jPath`!
    const snapshotAlreadyArchived = existingMeta.archived.some(
      a => a.file === journal.snapshotFile && a.patchId === commitId
    )
    if (!journal.bodyInstalled && snapshotAlreadyArchived && liveBuf !== null) {
      await this.fs.rm(jPath, { force: true })
      this.bumpVersion(this.cacheKey(botId, target))
      return
    }

    // Case 1: Body WAS installed (confirmed via `bodyInstalled` or live bytes match `expectedAfterSha`):
    // complete pending metadata index commit WITHOUT touching `noteFilePath`!
    if (journal.bodyInstalled || (liveSha !== null && liveSha === journal.expectedAfterSha)) {
      const mergedArchived = [...journal.nextMeta.archived]
      for (const existingArch of existingMeta.archived) {
        if (!mergedArchived.some(a => a.file === existingArch.file)) {
          mergedArchived.push(existingArch)
        }
      }
      const mergedMeta: NotebookMetaFile = {
        version: 1,
        entries: journal.nextMeta.entries,
        archived: mergedArchived,
        ...(journal.nextMeta.learnerLines !== undefined ? { learnerLines: journal.nextMeta.learnerLines } : {}),
        ...(journal.nextMeta.learnerLineDeltas !== undefined
          ? { learnerLineDeltas: journal.nextMeta.learnerLineDeltas }
          : {})
      }
      await this.writeAtomicFile(metaFilePath, `${JSON.stringify(mergedMeta, null, 2)}\n`)
      if (journal.hadOriginalFile) {
        const snapBuf = await this.readRawFileOrNull(snapshotPath)
        if (snapBuf !== null && sha256Bytes(snapBuf) !== journal.expectedBeforeSha) {
          await this.writeConflictCopy(noteFilePath, snapBuf, commitId)
        }
      }
      await this.fs.rm(jPath, { force: true })
      this.bumpVersion(this.cacheKey(botId, target))
      return
    }

    // Case 2: Body was NOT installed (`bodyInstalled === false`) and `noteFilePath` is missing:
    // distinguish missing snapshot vs unreadable snapshot (NEVER turn I/O error into null!).
    if (liveBuf === null) {
      let snapExists: boolean
      try {
        await this.fs.stat(snapshotPath)
        snapExists = true
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          snapExists = false
        } else {
          throw err
        }
      }

      if (snapExists) {
        await this.restoreUncommittedSnapshotStrict({
          botId,
          target,
          noteFilePath,
          snapshotPath,
          commitId,
          journalCtx
        })
        await this.fs.rm(jPath, { force: true })
        this.bumpVersion(this.cacheKey(botId, target))
        return
      }

      if (journal.hadOriginalFile) {
        throw uiError('noteRecovery', new Error(
          this.msg(
            `恢复 ${target} 笔记失败：原文件与快照备份均缺失，已保留提交日志等待核查。`,
            `Cannot reconcile ${target} notebook: both live file and moved-aside snapshot are missing; kept commit journal.`
          )
        ), target)
      }

      await this.fs.rm(jPath, { force: true })
      this.bumpVersion(this.cacheKey(botId, target))
      return
    }

    // Case 3: `!bodyInstalled`, `noteFilePath` exists with raw bytes !== `expectedAfterSha`.
    const snapBuf = await this.readRawFileOrNull(snapshotPath)
    if (snapBuf === null) {
      await this.fs.rm(jPath, { force: true })
      this.bumpVersion(this.cacheKey(botId, target))
      return
    }

    const suspiciousPartial =
      journal.installMode === 'wx' || (liveBuf.length === 0 && journal.expectedAfterSha !== sha256Bytes(''))

    if (suspiciousPartial) {
      // Non-atomic `wx` write was interrupted: quarantine via unified journal-first `pendingArchives`!
      const quarantined = await this.quarantineTargetWithJournal({
        targetPath: noteFilePath,
        target,
        commitId,
        journalCtx,
        writeConflict: true
      })
      if (quarantined) {
        await this.completePendingArchive(botId, target, journalCtx, quarantined.task, quarantined.qBuf)
      }
      // Restore complete original from `snapshotPath` back onto `noteFilePath` (NO-CLOBBER, journaled!).
      await this.restoreUncommittedSnapshotStrict({
        botId,
        target,
        noteFilePath,
        snapshotPath,
        commitId,
        journalCtx
      })
      await this.fs.rm(jPath, { force: true })
      this.bumpVersion(this.cacheKey(botId, target))
      return
    }

    // `installMode` was `'pending'` or `'link'` (atomic install) and `liveBuf` is a non-empty external Edit #2:
    // keep external Edit #2 untouched on `noteFilePath`, AND archive `snapshotPath` via `pendingArchives`!
    const snapTask: PendingArchiveTask = {
      sourceFile: '',
      archiveFile: journal.snapshotFile,
      patchId: commitId,
      beforeSha: sha256Bytes(snapBuf),
      writeConflict: true
    }
    await this.addPendingArchiveToJournal(journalCtx, snapTask)
    await this.completePendingArchive(botId, target, journalCtx, snapTask)
    await this.fs.rm(jPath, { force: true })
    this.bumpVersion(this.cacheKey(botId, target))
  }

  private async readLiveUnreconciled(botId: string, target: NoteTarget): Promise<CachedFile> {
    const key = this.cacheKey(botId, target)
    const filePath = this.notePath(botId, target)
    const verBefore = this.getVersion(key)

    let markdown: string
    let info: { mtimeMs: number; size: number } | null = null
    try {
      const [raw, s] = await Promise.all([this.fs.readFile(filePath, 'utf8'), this.fs.stat(filePath)])
      markdown = raw
      info = { mtimeMs: s.mtimeMs, size: s.size }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      markdown = this.emptyTemplate(botId, target)
    }

    const entry: CachedFile = {
      markdown,
      sha: sha256Hex(markdown),
      bytes: utf8Bytes(markdown),
      mtimeMs: info?.mtimeMs ?? 0,
      size: info?.size ?? 0,
      version: verBefore
    }
    if (this.getVersion(key) === verBefore) {
      this.cache.set(key, entry)
      return entry
    }
    return this.cache.get(key) ?? entry
  }

  private async hotRead(botId: string, target: NoteTarget): Promise<CachedFile> {
    await this.reconcilePendingCommitIfPresent(botId, target)
    return this.readLiveUnreconciled(botId, target)
  }

  private async storeWrittenCache(
    botId: string,
    target: NoteTarget,
    markdown: string
  ): Promise<CachedFile> {
    const key = this.cacheKey(botId, target)
    const version = this.bumpVersion(key)
    const s = await this.fs.stat(this.notePath(botId, target)).catch(() => null)
    const entry: CachedFile = {
      markdown,
      sha: sha256Hex(markdown),
      bytes: utf8Bytes(markdown),
      mtimeMs: s?.mtimeMs ?? Date.now(),
      size: s?.size ?? Buffer.byteLength(markdown, 'utf8'),
      version
    }
    this.cache.set(key, entry)
    return entry
  }

  public async ensureBotNotes(
    botId: string,
    initialSoul?: string
  ): Promise<void> {
    await Promise.all([
      this.withLock(botId, 'soul', async () => {
        await this.reconcilePendingCommitLocked(botId, 'soul')
        const filePath = this.notePath(botId, 'soul')
        let exists: boolean
        try {
          await this.fs.stat(filePath)
          exists = true
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            exists = false
          } else {
            throw err
          }
        }
        if (!exists) {
          const md = initialSoul ?? this.emptyTemplate(botId, 'soul')
          try {
            await this.installBodyExclusive(filePath, md)
            await this.storeWrittenCache(botId, 'soul', md)
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
            await this.readLiveUnreconciled(botId, 'soul')
          }
        } else {
          await this.readLiveUnreconciled(botId, 'soul')
        }
        const metaExists = await this.fs.stat(this.historyMetaPath(botId, 'soul')).then(() => true, err => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
          throw err
        })
        if (metaExists) {
          const meta = await this.readMetaState(botId, 'soul')
          await this.auditTrackedSnapshots(botId, 'soul', meta)
        }
      }),
      this.withLock(botId, 'memory', async () => {
        await this.reconcilePendingCommitLocked(botId, 'memory')
        const filePath = this.notePath(botId, 'memory')
        await this.fs.mkdir(path.join(this.botDir(botId), 'memory'), { recursive: true })
        let exists: boolean
        try {
          await this.fs.stat(filePath)
          exists = true
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            exists = false
          } else {
            throw err
          }
        }
        if (!exists) {
          try {
            await this.installBodyExclusive(filePath, EMPTY_MEMORY_MD)
            await this.storeWrittenCache(botId, 'memory', EMPTY_MEMORY_MD)
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
            await this.readLiveUnreconciled(botId, 'memory')
          }
        } else {
          await this.readLiveUnreconciled(botId, 'memory')
        }
        const metaExists = await this.fs.stat(this.historyMetaPath(botId, 'memory')).then(() => true, err => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
          throw err
        })
        if (metaExists) {
          const meta = await this.readMetaState(botId, 'memory')
          await this.auditTrackedSnapshots(botId, 'memory', meta)
        }
      })
    ])
  }

  public getBytes(botId: string): {
    soulBytes: number
    memoryBytes: number
    soulSha?: string
    memorySha?: string
  } {
    const soul = this.cache.get(this.cacheKey(botId, 'soul'))
    const memory = this.cache.get(this.cacheKey(botId, 'memory'))
    return {
      soulBytes: soul?.bytes ?? 0,
      memoryBytes: memory?.bytes ?? 0,
      ...(soul?.sha ? { soulSha: soul.sha } : {}),
      ...(memory?.sha ? { memorySha: memory.sha } : {})
    }
  }

  public getCachedSoulTexts(botId: string): string[] {
    const soul = this.cache.get(this.cacheKey(botId, 'soul'))
    if (!soul) return []
    return learnableSoulLines(soul.markdown).map(line => line.text)
  }

  public async readMarkdown(botId: string, target: NoteTarget): Promise<{ markdown: string; sha: string }> {
    const fresh = await this.hotRead(botId, target)
    return { markdown: fresh.markdown, sha: fresh.sha }
  }

  private async readDocumentLocked(botId: string, target: NoteTarget): Promise<NotebookDocument> {
    const [fresh, meta] = await Promise.all([
      this.readLiveUnreconciled(botId, target),
      this.readMetaState(botId, target)
    ])
    await this.auditTrackedSnapshots(botId, target, meta)
    return { markdown: fresh.markdown, sha: fresh.sha, bytes: fresh.bytes, history: [...meta.entries].reverse() }
  }

  public async readDocument(botId: string, target: NoteTarget): Promise<NotebookDocument> {
    await this.reconcilePendingCommitIfPresent(botId, target)
    return this.readDocumentLocked(botId, target)
  }

  public async readPair(botId: string): Promise<Record<NoteTarget, NotebookDocument>> {
    const [soul, memory] = await Promise.all([
      this.readDocument(botId, 'soul'),
      this.readDocument(botId, 'memory')
    ])
    return { soul, memory }
  }

  private emptyTopicTemplate(topic: string): string {
    return `# ${topic}\n\n`
  }

  private isSafeTopicSnapshotFilename(file: unknown, topic: string): file is string {
    if (typeof file !== 'string' || !file) return false
    if (file.includes('/') || file.includes('\\') || file.includes('..') || file.includes('\0')) return false
    return path.basename(file) === file && file.startsWith(`topic-${topic}-`) && file.endsWith('.md')
  }

  private async readTopicFileUtf8(filePath: string): Promise<string | null> {
    if (!this.deps.fs?.readFile) {
      const buf = await readSafeBuffer(filePath, {
        allowHardlinks: false,
        rootDir: this.notesDir,
        maxBytes: MAX_TOPIC_READ_BYTES
      })
      return buf === null ? null : buf.toString('utf8')
    }
    try {
      await this.fs.stat(filePath)
      const raw = await this.fs.readFile(filePath, 'utf8')
      if (utf8Bytes(raw) > MAX_TOPIC_READ_BYTES) {
        throw uiError(
          'fileData',
          new Error(`File ${path.basename(filePath)} exceeds maximum allowed size (${MAX_TOPIC_READ_BYTES} bytes).`),
          path.basename(filePath)
        )
      }
      return raw
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  private parseTopicMeta(raw: unknown, topic: string, label: string): TopicMetaFile {
    if (
      !isPlainObject(raw) ||
      raw.version !== 1 ||
      typeof raw.lastSha !== 'string' ||
      !Array.isArray(raw.patchIds) ||
      !raw.patchIds.every(item => typeof item === 'string' && item.trim().length > 0) ||
      !Array.isArray(raw.learnerLines) ||
      !raw.learnerLines.every(item => typeof item === 'string' && item.trim().length > 0)
    ) {
      console.warn('[notebook-repo] Invalid topic metadata schema; refusing to proceed:', {
        topic,
        label
      })
      throw uiError(
        'noteHistory',
        new Error(
          this.msg(
            `主题记忆元数据格式无效（${label}），已中止操作以保护数据。`,
            `Invalid topic memory metadata schema (${label}); refusing to proceed.`
          )
        ),
        label
      )
    }

    let entries: TopicHistoryEntry[] | undefined
    if (raw.entries !== undefined) {
      if (!Array.isArray(raw.entries)) {
        throw uiError(
          'noteHistory',
          new Error(
            this.msg(
              `主题记忆历史元数据格式无效（${label}），已中止操作以保护数据。`,
              `Invalid topic memory history entries (${label}); refusing to proceed.`
            )
          ),
          label
        )
      }
      entries = []
      for (const item of raw.entries) {
        if (
          !isPlainObject(item) ||
          !this.isSafeTopicSnapshotFilename(item.file, topic) ||
          typeof item.at !== 'string' ||
          !item.at.trim() ||
          typeof item.patchId !== 'string' ||
          !item.patchId.trim() ||
          (item.source !== 'manual' && item.source !== 'learner') ||
          typeof item.beforeSha !== 'string' ||
          !item.beforeSha.trim() ||
          typeof item.afterSha !== 'string' ||
          !item.afterSha.trim() ||
          typeof item.hadOriginalFile !== 'boolean' ||
          (item.undonePatchId !== undefined && (typeof item.undonePatchId !== 'string' || !item.undonePatchId.trim())) ||
          (item.addedFp !== undefined && (typeof item.addedFp !== 'string' || !item.addedFp.trim())) ||
          (item.removedFp !== undefined && (typeof item.removedFp !== 'string' || !item.removedFp.trim()))
        ) {
          throw uiError(
            'noteHistory',
            new Error(
              this.msg(
                `主题记忆历史元数据包含损坏条目（${label}），已中止操作以保护数据。`,
                `Corrupted entry in topic memory history metadata (${label}); refusing to proceed.`
              )
            ),
            label
          )
        }
        entries.push({
          file: item.file,
          at: item.at,
          patchId: item.patchId,
          source: item.source,
          beforeSha: item.beforeSha,
          afterSha: item.afterSha,
          hadOriginalFile: item.hadOriginalFile,
          ...(item.undonePatchId !== undefined ? { undonePatchId: item.undonePatchId } : {}),
          ...(item.addedFp !== undefined ? { addedFp: item.addedFp } : {}),
          ...(item.removedFp !== undefined ? { removedFp: item.removedFp } : {})
        })
      }
    }

    return {
      version: 1,
      lastSha: raw.lastSha,
      patchIds: dedupeBoundStrings(raw.patchIds, MAX_TOPIC_PATCH_IDS),
      learnerLines: dedupeBoundStrings(raw.learnerLines, MAX_LEARNER_LINES),
      ...(entries !== undefined ? { entries: entries.slice(-MAX_HISTORY_SNAPSHOTS) } : {})
    }
  }

  private async readTopicMeta(botId: string, topic: string): Promise<TopicMetaFile> {
    const label = `topic-${topic}-meta.json`
    let rawText: string
    try {
      rawText = await this.fs.readFile(this.topicMetaPath(botId, topic), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { version: 1, lastSha: '', patchIds: [], learnerLines: [], entries: [] }
      }
      throw err
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      throw uiError(
        'noteHistory',
        new Error(
          this.msg(
            `主题记忆元数据损坏（${label}），已中止操作以保护数据。`,
            `Corrupted topic memory metadata (${label}); refusing to proceed.`
          )
        ),
        label
      )
    }
    return this.parseTopicMeta(parsed, topic, label)
  }

  private async reconcileTopicJournalLocked(botId: string, topic: string): Promise<void> {
    const jPath = this.topicJournalPath(botId, topic)
    const label = `.topic-${topic}.journal.json`
    let rawText: string
    try {
      rawText = await this.fs.readFile(jPath, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
      throw err
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(rawText)
    } catch {
      throw uiError(
        'noteJournal',
        new Error(
          this.msg(
            `主题记忆提交日志损坏（${label}），已中止操作以保护数据。`,
            `Corrupted topic commit journal (${label}); refusing to modify topic memory.`
          )
        ),
        label
      )
    }
    if (
      isPlainObject(parsed) &&
      parsed.version === 1 &&
      parsed.topic === topic &&
      typeof parsed.expectedAfterSha === 'string' &&
      isPlainObject(parsed.nextMeta)
    ) {
      const nextMeta = this.parseTopicMeta(parsed.nextMeta, topic, label)
      const liveText = await this.readTopicFileUtf8(this.topicMemoryPath(botId, topic))
      const liveSha = liveText !== null ? sha256Hex(liveText) : sha256Hex(this.emptyTopicTemplate(topic))
      if (
        (liveText !== null && liveSha === parsed.expectedAfterSha) ||
        (liveText === null && nextMeta.lastSha === '')
      ) {
        await this.writeAtomicFile(this.topicMetaPath(botId, topic), `${JSON.stringify(nextMeta, null, 2)}\n`)
      }
    }
    this.invalidateTopicCache(botId)
    await this.fs.rm(jPath, { force: true }).catch(() => undefined)
  }

  private invalidateTopicCache(botId: string): void {
    this.topicDirCache.delete(botId)
  }

  private async loadCachedTopicFiles(botId: string): Promise<CachedTopicFile[]> {
    const dir = this.topicMemoryDir(botId)
    let dirStat: { mtimeMs: number; size: number; ino?: number }
    try {
      dirStat = await this.fs.stat(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        this.topicDirCache.delete(botId)
        return []
      }
      throw err
    }
    const dirIno = typeof dirStat.ino === 'number' ? dirStat.ino : -1
    const cached = this.topicDirCache.get(botId)
    let validTopics: string[]
    if (cached && dirIno >= 0 && cached.dirIno === dirIno && cached.dirMtimeMs === dirStat.mtimeMs) {
      validTopics = cached.slugs
    } else {
      let entries: string[]
      try {
        entries = await this.fs.readdir(dir)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          this.topicDirCache.delete(botId)
          return []
        }
        throw err
      }
      validTopics = entries
        .filter(file => file.endsWith('.md'))
        .map(file => file.slice(0, -3))
        .filter(topic => TOPIC_MEMORY_SLUG_RE.test(topic))
        .sort()
        .slice(0, MAX_TOPIC_FILES)
    }

    const nextFiles = new Map<string, CachedTopicFile>()
    const loaded: CachedTopicFile[] = []
    for (const topic of validTopics) {
      const filePath = this.topicMemoryPath(botId, topic)
      try {
        await this.reconcileTopicJournalIfPresent(botId, topic)
        const st = await this.fs.stat(filePath)
        const ino = typeof st.ino === 'number' ? st.ino : -1
        const prev = this.topicDirCache.get(botId)?.files.get(topic)
        if (prev && ino >= 0 && prev.ino === ino && prev.mtimeMs === st.mtimeMs && prev.size === st.size) {
          nextFiles.set(topic, prev)
          loaded.push(prev)
          continue
        }
        const raw = await this.readTopicFileUtf8(filePath)
        if (raw === null) continue
        const entry: CachedTopicFile = {
          slug: topic,
          raw,
          sha: sha256Hex(raw),
          mtimeMs: st.mtimeMs,
          size: st.size,
          ino
        }
        nextFiles.set(topic, entry)
        loaded.push(entry)
      } catch {
        // Never follow symlinks, hardlinks, or break listing on an unreadable entry.
        continue
      }
    }

    this.topicDirCache.set(botId, {
      dirMtimeMs: dirStat.mtimeMs,
      dirIno,
      slugs: validTopics,
      files: nextFiles
    })
    return loaded
  }

  private async pruneEvictedTopicSnapshots(
    botId: string,
    slug: string,
    evicted: readonly TopicHistoryEntry[],
    retained: readonly TopicHistoryEntry[]
  ): Promise<void> {
    if (!evicted.length) return
    const retainedFiles = new Set(retained.map(e => e.file))
    const histDir = this.historyDir(botId)
    for (const entry of evicted) {
      if (!retainedFiles.has(entry.file) && this.isSafeTopicSnapshotFilename(entry.file, slug)) {
        await this.fs.rm(path.join(histDir, entry.file), { force: true }).catch(() => undefined)
      }
    }
  }

  private async reconcileTopicJournalIfPresent(botId: string, topic: string): Promise<void> {
    const jPath = this.topicJournalPath(botId, topic)
    const exists = await this.fs.stat(jPath).then(() => true, err => {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false
      throw err
    })
    if (!exists) return
    await this.withLockKey(`${botId}:topic:${topic}`, () => this.reconcileTopicJournalLocked(botId, topic))
  }

  public async listTopicMemories(
    botId: string,
    projectIds: readonly string[] = []
  ): Promise<TopicMemorySummary[]> {
    const files = await this.loadCachedTopicFiles(botId)
    const results: TopicMemorySummary[] = []
    for (const file of files) {
      const filtered = filterTopicMemoryContent(file.raw, projectIds)
      if (filtered.lineCount <= 0) continue
      results.push({
        topic: file.slug,
        updatedAt: new Date(file.mtimeMs).toISOString(),
        lineCount: filtered.lineCount,
        preview: filtered.preview
      })
    }
    results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.topic.localeCompare(b.topic))
    return results
  }

  public async readTopicDocs(botId: string): Promise<TopicMemoryDoc[]> {
    const files = await this.loadCachedTopicFiles(botId)
    const docs: TopicMemoryDoc[] = files.map(file => ({
      slug: file.slug,
      title: extractTopicTitle(file.raw, file.slug),
      content: file.raw,
      sha: file.sha,
      lineCount: countTopicSubstantiveLines(file.raw),
      updatedAt: new Date(file.mtimeMs).toISOString()
    }))
    docs.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.slug.localeCompare(b.slug))
    return docs
  }

  public async readTopicMemory(
    botId: string,
    topic: string,
    projectIds: readonly string[] = []
  ): Promise<string> {
    const slug = assertSafeTopicSlug(topic)
    await this.reconcileTopicJournalIfPresent(botId, slug)
    const filePath = this.topicMemoryPath(botId, slug)
    const raw = await this.readTopicFileUtf8(filePath)
    if (raw === null) return ''
    return filterTopicMemoryContent(raw, projectIds).text
  }

  public async commitTopicPatch(
    botId: string,
    topic: string,
    op: TopicPatchInput
  ): Promise<TopicCommitResult> {
    const slug = assertSafeTopicSlug(topic)
    return this.withLockKey(`${botId}:topic:${slug}`, async () => {
      await this.reconcileTopicJournalLocked(botId, slug)
      const filePath = this.topicMemoryPath(botId, slug)
      const existingRaw = await this.readTopicFileUtf8(filePath)
      const fileExists = existingRaw !== null
      const freshMarkdown = existingRaw ?? this.emptyTopicTemplate(slug)

      const beforeSha = sha256Hex(freshMarkdown)
      if (op.expectedSha !== undefined && op.expectedSha !== beforeSha) {
        return { status: 'skipped', topic: slug, reason: 'conflict', beforeSha }
      }
      const source = op.source ?? 'learner'
      const allowedProjectIds = op.allowedProjectIds ?? []
      const projectId = op.projectId?.trim() || undefined
      const at = op.at ?? this.now()

      if (projectId && !allowedProjectIds.includes(projectId)) {
        return { status: 'skipped', topic: slug, reason: 'unsafe', beforeSha }
      }

      if (!fileExists && op.op === 'upsert') {
        const existingFiles = await this.fs.readdir(this.topicMemoryDir(botId)).catch(err => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
          throw err
        })
        const topicCount = existingFiles.filter(
          file => file.endsWith('.md') && TOPIC_MEMORY_SLUG_RE.test(file.slice(0, -3))
        ).length
        if (topicCount >= MAX_TOPIC_FILES) {
          return { status: 'skipped', topic: slug, reason: 'full', beforeSha }
        }
      }

      const meta = await this.readTopicMeta(botId, slug)
      const patchId = op.patchId
        ? assertSafeId(op.patchId, 'patchId')
        : `topic-${randomUUID()}`

      if (source === 'learner' && op.patchId && meta.patchIds.includes(patchId)) {
        return { status: 'skipped', topic: slug, reason: 'duplicate', beforeSha }
      }

      const externalEdited = fileExists && Boolean(meta.lastSha) && meta.lastSha !== beforeSha
      const lines = learnableMemoryLines(freshMarkdown, allowedProjectIds)
      const scoped = lines.filter(line => line.projectId === projectId)

      let patchKey = patchId
      let normalizedText: string | undefined

      if (op.op === 'upsert') {
        const rawText = op.text?.trim() ?? ''
        normalizedText = normalizeLearnedLine(rawText, 'memory', projectId)
        const parsed = normalizedText ? learnableMemoryLines(normalizedText, allowedProjectIds) : []
        if (
          !normalizedText ||
          !isSafeLearnedText(normalizedText) ||
          parsed.length !== 1 ||
          normalizeLearnedLine(parsed[0]!.text, 'memory', projectId) !== normalizedText
        ) {
          return { status: 'skipped', topic: slug, reason: 'unsafe', beforeSha }
        }
        if (scoped.some(line => normalizeLearnedLine(line.text, 'memory', projectId) === normalizedText)) {
          return { status: 'skipped', topic: slug, reason: 'unchanged', beforeSha }
        }
        const rawReplaces = op.replaces?.trim()
        if (rawReplaces !== undefined && rawReplaces.length > 0) {
          const normalizedReplaces = normalizeLearnedLine(rawReplaces, 'memory', projectId)
          const matches = scoped.filter(
            line =>
              line.text === rawReplaces ||
              line.text === normalizedReplaces ||
              normalizeLearnedLine(line.text, 'memory', projectId) === normalizedReplaces
          )
          if (matches.length === 0) {
            return { status: 'skipped', topic: slug, reason: 'conflict', beforeSha }
          }
          if (matches.length > 1) {
            return { status: 'skipped', topic: slug, reason: 'conflict', beforeSha }
          }
          const match = matches[0]!
          if (source === 'learner') {
            const fp = learnerLineFingerprint('memory', match)
            if (externalEdited || !meta.learnerLines.includes(fp)) {
              return { status: 'skipped', topic: slug, reason: 'manual', beforeSha }
            }
          }
          patchKey = match.key
        }
      } else {
        const rawTarget = (op.replaces ?? op.text)?.trim() ?? ''
        const normalizedTarget = normalizeLearnedLine(rawTarget, 'memory', projectId)
        if (!normalizedTarget) {
          return { status: 'skipped', topic: slug, reason: 'unchanged', beforeSha }
        }
        const matches = scoped.filter(
          line =>
            line.text === rawTarget ||
            line.text === normalizedTarget ||
            normalizeLearnedLine(line.text, 'memory', projectId) === normalizedTarget
        )
        if (matches.length === 0) {
          return { status: 'skipped', topic: slug, reason: 'unchanged', beforeSha }
        }
        if (matches.length > 1) {
          return { status: 'skipped', topic: slug, reason: 'conflict', beforeSha }
        }
        const match = matches[0]!
        if (source === 'learner') {
          const fp = learnerLineFingerprint('memory', match)
          if (externalEdited || !meta.learnerLines.includes(fp)) {
            return { status: 'skipped', topic: slug, reason: 'manual', beforeSha }
          }
        }
        patchKey = match.key
      }

      const applied =
        op.op === 'remove'
          ? applyMemoryPatch(freshMarkdown, { op: 'remove', key: patchKey }, { allowedProjectIds, at })
          : applyMemoryPatch(
              freshMarkdown,
              { op: 'upsert', entry: { key: patchKey, text: normalizedText!, projectId } },
              { allowedProjectIds, at }
            )

      if (applied.status === 'skipped') {
        return { status: 'skipped', topic: slug, reason: applied.reason, beforeSha }
      }
      if (op.op === 'upsert' && applied.bytes > MAX_TOPIC_MEMORY_BYTES) {
        return { status: 'skipped', topic: slug, reason: 'full', beforeSha }
      }

      const nextDocFps = documentLineFingerprints('memory', applied.markdown)
      const baseLearnerLines = externalEdited ? [] : meta.learnerLines.filter(fp => nextDocFps.has(fp))
      let removedFp: string | undefined
      let addedFp: string | undefined
      if (applied.replaced) {
        removedFp = learnerLineFingerprint('memory', applied.replaced)
        const idx = baseLearnerLines.indexOf(removedFp)
        if (idx >= 0) baseLearnerLines.splice(idx, 1)
      }
      if (source === 'learner' && applied.entry) {
        addedFp = learnerLineFingerprint('memory', applied.entry)
        baseLearnerLines.push(addedFp)
      }

      const snapshotFile = `topic-${slug}-${fileTimestamp(at)}__${patchId}.md`
      const snapshotPath = path.join(this.historyDir(botId), snapshotFile)
      const historyEntry: TopicHistoryEntry = {
        file: snapshotFile,
        at,
        patchId,
        source,
        beforeSha: applied.beforeSha,
        afterSha: applied.afterSha,
        hadOriginalFile: fileExists,
        ...(addedFp ? { addedFp } : {}),
        ...(removedFp ? { removedFp } : {})
      }
      const allEntries = [...(meta.entries ?? []), historyEntry]
      const evictedEntries = allEntries.length > MAX_HISTORY_SNAPSHOTS
        ? allEntries.slice(0, allEntries.length - MAX_HISTORY_SNAPSHOTS)
        : []
      const nextEntries = allEntries.slice(-MAX_HISTORY_SNAPSHOTS)

      const nextMeta: TopicMetaFile = {
        version: 1,
        lastSha: applied.afterSha,
        patchIds: dedupeBoundStrings([...meta.patchIds, patchId], MAX_TOPIC_PATCH_IDS),
        learnerLines: dedupeBoundStrings(baseLearnerLines, MAX_LEARNER_LINES),
        entries: nextEntries
      }

      const jPath = this.topicJournalPath(botId, slug)
      const journal: TopicCommitJournal = {
        version: 1,
        topic: slug,
        expectedAfterSha: applied.afterSha,
        nextMeta,
        at
      }

      await this.writeAtomicFile(snapshotPath, freshMarkdown)
      await this.writeAtomicFile(jPath, `${JSON.stringify(journal, null, 2)}\n`)
      if (fileExists) {
        // Re-verify live content right before overwriting so concurrent external edits are never clobbered.
        const liveBeforeWrite = await this.readTopicFileUtf8(filePath)
        const liveSha = liveBeforeWrite !== null ? sha256Hex(liveBeforeWrite) : beforeSha
        if (liveBeforeWrite === null || liveSha !== beforeSha) {
          await this.fs.rm(jPath, { force: true }).catch(() => undefined)
          await this.fs.rm(snapshotPath, { force: true }).catch(() => undefined)
          return { status: 'skipped', topic: slug, reason: 'conflict', beforeSha: liveSha }
        }
        await this.writeAtomicFile(filePath, applied.markdown)
      } else {
        await this.fs.mkdir(path.dirname(filePath), { recursive: true })
        try {
          await this.fs.writeFile(filePath, applied.markdown, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
            await this.fs.rm(jPath, { force: true }).catch(() => undefined)
            await this.fs.rm(snapshotPath, { force: true }).catch(() => undefined)
            const liveRaw = await this.readTopicFileUtf8(filePath).catch(() => null)
            return {
              status: 'skipped',
              topic: slug,
              reason: 'conflict',
              beforeSha: liveRaw !== null ? sha256Hex(liveRaw) : beforeSha
            }
          }
          throw err
        }
      }
      await this.writeAtomicFile(this.topicMetaPath(botId, slug), `${JSON.stringify(nextMeta, null, 2)}\n`)
      await this.fs.rm(jPath, { force: true }).catch(() => undefined)
      await this.pruneEvictedTopicSnapshots(botId, slug, evictedEntries, nextEntries)
      this.invalidateTopicCache(botId)

      return {
        status: 'committed',
        topic: slug,
        op: applied.op,
        patchId,
        snapshotFile,
        entry: applied.entry,
        replaced: applied.replaced,
        beforeSha: applied.beforeSha,
        afterSha: applied.afterSha,
        bytes: applied.bytes
      }
    })
  }

  public async undoTopicPatch(
    botId: string,
    patchId: string,
    topic: string
  ): Promise<NotebookUndoResult> {
    const slug = assertSafeTopicSlug(topic)
    return this.withLockKey(`${botId}:topic:${slug}`, async () => {
      await this.reconcileTopicJournalLocked(botId, slug)
      const meta = await this.readTopicMeta(botId, slug)
      const entries = meta.entries ?? []
      const latestEntry = entries.at(-1)
      const record = resolveActiveLifoTip(entries)
      if (!latestEntry || !record || record.patchId !== patchId) {
        const existsEarlier = entries.some(e => e.patchId === patchId)
        throw uiError(
          existsEarlier ? 'noteChanged' : 'noteMetadata',
          new Error(
            existsEarlier
              ? this.msg(
                  '当前主题记忆已发生后续变更，请手动核对后再修改。',
                  'Topic memory changed after this patch; review it manually.'
                )
              : this.msg(
                  '缺少可校验的主题记忆补丁版本记录，禁止覆盖当前笔记。',
                  'Missing verified topic patch metadata; refusing to overwrite topic memory.'
                )
          )
        )
      }

      const filePath = this.topicMemoryPath(botId, slug)
      const liveText = await this.readTopicFileUtf8(filePath)
      const freshMarkdown = liveText ?? this.emptyTopicTemplate(slug)
      const freshSha = sha256Hex(freshMarkdown)
      if (latestEntry.afterSha !== freshSha || record.afterSha !== freshSha) {
        throw uiError(
          'noteChanged',
          new Error(
            this.msg(
              '当前主题记忆已发生后续变更，请手动核对后再修改。',
              'Topic memory changed after this patch; review it manually.'
            )
          )
        )
      }

      if (!this.isSafeTopicSnapshotFilename(record.file, slug)) {
        throw uiError('snapshotPath', new Error(this.msg('快照文件路径无效。', 'Invalid snapshot file path.')))
      }
      const restoredBuf = await this.readRawFileOrNull(path.join(this.historyDir(botId), record.file)).catch(() => null)
      if (restoredBuf === null) {
        throw uiError('snapshotRead', new Error(this.msg('快照文件不可读取。', 'Undo snapshot file is unreadable.')))
      }
      const restoredSha = sha256Bytes(restoredBuf)
      if (restoredSha !== record.beforeSha) {
        throw uiError(
          'snapshotIntegrity',
          new Error(
            this.msg(
              '快照内容校验失败，已拒绝恢复损坏的历史快照。',
              'Undo snapshot integrity check failed; refusing to restore corrupted snapshot.'
            )
          )
        )
      }

      const restoredMarkdown = restoredBuf.toString('utf8')
      const restoredFps = documentLineFingerprints('memory', restoredMarkdown)
      const nextLearnerSet = new Set(meta.learnerLines)
      if (record.addedFp) nextLearnerSet.delete(record.addedFp)
      if (record.removedFp && restoredFps.has(record.removedFp)) nextLearnerSet.add(record.removedFp)
      for (const fp of [...nextLearnerSet]) {
        if (!restoredFps.has(fp)) nextLearnerSet.delete(fp)
      }

      const at = this.now()
      const undoPatchId = randomUUID()
      const undoSnapshotFile = `topic-${slug}-${fileTimestamp(at)}__${undoPatchId}.md`
      const undoSnapshotPath = path.join(this.historyDir(botId), undoSnapshotFile)
      const undoEntry: TopicHistoryEntry = {
        file: undoSnapshotFile,
        at,
        patchId: undoPatchId,
        source: 'manual',
        beforeSha: freshSha,
        afterSha: restoredSha,
        hadOriginalFile: liveText !== null,
        undonePatchId: record.patchId,
        ...(record.removedFp && restoredFps.has(record.removedFp) ? { addedFp: record.removedFp } : {}),
        ...(record.addedFp ? { removedFp: record.addedFp } : {})
      }

      const allEntries = [...entries, undoEntry]
      const evictedEntries = allEntries.length > MAX_HISTORY_SNAPSHOTS
        ? allEntries.slice(0, allEntries.length - MAX_HISTORY_SNAPSHOTS)
        : []
      const nextEntries = allEntries.slice(-MAX_HISTORY_SNAPSHOTS)

      const nextMeta: TopicMetaFile = {
        version: 1,
        lastSha: record.hadOriginalFile ? restoredSha : '',
        patchIds: meta.patchIds,
        learnerLines: dedupeBoundStrings([...nextLearnerSet], MAX_LEARNER_LINES),
        entries: nextEntries
      }

      const jPath = this.topicJournalPath(botId, slug)
      const journal: TopicCommitJournal = {
        version: 1,
        topic: slug,
        expectedAfterSha: restoredSha,
        nextMeta,
        at
      }

      await this.writeAtomicFile(undoSnapshotPath, freshMarkdown)
      await this.writeAtomicFile(jPath, `${JSON.stringify(journal, null, 2)}\n`)
      // Re-verify live content right before overwriting/deleting so concurrent external edits are never clobbered.
      const liveBeforeWrite = await this.readTopicFileUtf8(filePath)
      const liveBeforeSha = liveBeforeWrite !== null
        ? sha256Hex(liveBeforeWrite)
        : sha256Hex(this.emptyTopicTemplate(slug))
      if ((liveText === null) !== (liveBeforeWrite === null) || liveBeforeSha !== freshSha) {
        await this.fs.rm(jPath, { force: true }).catch(() => undefined)
        await this.fs.rm(undoSnapshotPath, { force: true }).catch(() => undefined)
        throw uiError(
          'noteChanged',
          new Error(
            this.msg(
              '当前主题记忆已发生后续变更，请手动核对后再修改。',
              'Topic memory changed after this patch; review it manually.'
            )
          )
        )
      }
      if (record.hadOriginalFile) {
        await this.writeAtomicFile(filePath, restoredMarkdown)
      } else {
        await this.fs.rm(filePath, { force: true })
      }
      await this.writeAtomicFile(this.topicMetaPath(botId, slug), `${JSON.stringify(nextMeta, null, 2)}\n`)
      await this.fs.rm(jPath, { force: true }).catch(() => undefined)
      await this.pruneEvictedTopicSnapshots(botId, slug, evictedEntries, nextEntries)
      this.invalidateTopicCache(botId)

      return {
        target: 'memory',
        beforeSha: freshSha,
        afterSha: restoredSha,
        restoredSha
      }
    })
  }

  public async buildPersonaContext(botId: string, projectIds?: readonly string[]): Promise<string | undefined> {
    const [soul, memory, topics] = await Promise.all([
      this.hotRead(botId, 'soul'),
      this.hotRead(botId, 'memory'),
      this.listTopicMemories(botId, projectIds ?? [])
    ])
    return buildPersonaContextFromDocs(soul.markdown, memory.markdown, projectIds, topics)
  }

  public async listHistory(botId: string, target: NoteTarget): Promise<NotebookHistoryEntry[]> {
    await this.reconcilePendingCommitIfPresent(botId, target)
    const meta = await this.readMetaState(botId, target)
    await this.auditTrackedSnapshots(botId, target, meta)
    return [...meta.entries].reverse()
  }

  private parseMetaPayload(raw: unknown, target: NoteTarget, label: string): NotebookMetaFile {
    let rawEntries: unknown
    let rawArchived: unknown = []
    let rawLearnerLines: unknown = undefined
    let rawLearnerLineDeltas: unknown = undefined

    if (Array.isArray(raw)) {
      rawEntries = raw
    } else if (isPlainObject(raw) && raw.version === 1 && Array.isArray(raw.entries) && Array.isArray(raw.archived)) {
      rawEntries = raw.entries
      rawArchived = raw.archived
      rawLearnerLines = raw.learnerLines
      rawLearnerLineDeltas = raw.learnerLineDeltas
    } else {
      throw uiError('noteHistory', new Error(
        this.msg(
          `历史元数据格式无效（${label}），已中止操作以保护历史快照。`,
          `Invalid ${target} history metadata schema (${label}); refusing to write or prune snapshots.`
        )
      ), label)
    }

    const entries: NotebookHistoryEntry[] = []
    for (const item of rawEntries as unknown[]) {
      if (
        !isPlainObject(item) ||
        !this.isSafeSnapshotFilename(item.file, target) ||
        typeof item.at !== 'string' ||
        !item.at.trim() ||
        typeof item.patchId !== 'string' ||
        !item.patchId.trim() ||
        (item.source !== 'manual' && item.source !== 'learner') ||
        typeof item.beforeSha !== 'string' ||
        !item.beforeSha.trim() ||
        typeof item.afterSha !== 'string' ||
        !item.afterSha.trim() ||
        (item.undonePatchId !== undefined && (typeof item.undonePatchId !== 'string' || !item.undonePatchId.trim()))
      ) {
        throw uiError('noteHistory', new Error(
          this.msg(
            `历史元数据包含损坏条目（${label}），已中止操作以保护历史快照。`,
            `Corrupted entry in ${target} history metadata (${label}); refusing to write or prune snapshots.`
          )
        ), label)
      }
      entries.push({
        file: item.file,
        at: item.at,
        patchId: item.patchId,
        source: item.source,
        beforeSha: item.beforeSha,
        afterSha: item.afterSha,
        ...(item.undonePatchId !== undefined ? { undonePatchId: item.undonePatchId } : {})
      })
    }

    const archived: ArchivedSnapshotRef[] = []
    for (const item of rawArchived as unknown[]) {
      if (
        !isPlainObject(item) ||
        !this.isSafeSnapshotFilename(item.file, target) ||
        typeof item.patchId !== 'string' ||
        !item.patchId.trim() ||
        typeof item.beforeSha !== 'string' ||
        !item.beforeSha.trim()
      ) {
        throw uiError('noteHistory', new Error(
          this.msg(
            `历史归档元数据包含损坏条目（${label}），已中止操作以保护历史快照。`,
            `Corrupted archived snapshot entry in ${target} history metadata (${label}); refusing to proceed.`
          )
        ), label)
      }
      archived.push({
        file: item.file,
        patchId: item.patchId,
        beforeSha: item.beforeSha
      })
    }

    let learnerLines: string[] | undefined
    if (rawLearnerLines !== undefined) {
      if (
        !Array.isArray(rawLearnerLines) ||
        !rawLearnerLines.every(item => typeof item === 'string' && item.trim().length > 0)
      ) {
        throw uiError('noteHistory', new Error(
          this.msg(
            `历史学习指纹元数据损坏（${label}），已中止操作以保护历史快照。`,
            `Corrupted learnerLines in ${target} history metadata (${label}); refusing to proceed.`
          )
        ), label)
      }
      learnerLines = dedupeBoundStrings(rawLearnerLines, MAX_LEARNER_LINES)
    }

    let learnerLineDeltas: Record<string, LearnerLineDelta> | undefined
    if (rawLearnerLineDeltas !== undefined) {
      if (!isPlainObject(rawLearnerLineDeltas)) {
        throw uiError('noteHistory', new Error(
          this.msg(
            `历史学习变更元数据损坏（${label}），已中止操作以保护历史快照。`,
            `Corrupted learnerLineDeltas in ${target} history metadata (${label}); refusing to proceed.`
          )
        ), label)
      }
      learnerLineDeltas = {}
      for (const [patchKey, val] of Object.entries(rawLearnerLineDeltas)) {
        if (!patchKey.trim() || !isPlainObject(val)) {
          throw uiError('noteHistory', new Error(
            this.msg(
              `历史学习变更条目损坏（${label}），已中止操作以保护历史快照。`,
              `Corrupted learnerLineDeltas entry in ${target} history metadata (${label}); refusing to proceed.`
            )
          ), label)
        }
        const added =
          val.added === undefined
            ? undefined
            : Array.isArray(val.added) && val.added.every(s => typeof s === 'string' && s.trim().length > 0)
              ? [...val.added]
              : null
        const removed =
          val.removed === undefined
            ? undefined
            : Array.isArray(val.removed) && val.removed.every(s => typeof s === 'string' && s.trim().length > 0)
              ? [...val.removed]
              : null
        if (added === null || removed === null) {
          throw uiError('noteHistory', new Error(
            this.msg(
              `历史学习变更条目损坏（${label}），已中止操作以保护历史快照。`,
              `Corrupted learnerLineDeltas entry in ${target} history metadata (${label}); refusing to proceed.`
            )
          ), label)
        }
        learnerLineDeltas[patchKey] = {
          ...(added?.length ? { added } : {}),
          ...(removed?.length ? { removed } : {})
        }
      }
    }

    return {
      version: 1,
      entries,
      archived,
      ...(learnerLines !== undefined ? { learnerLines } : {}),
      ...(learnerLineDeltas !== undefined ? { learnerLineDeltas } : {})
    }
  }

  private async readMetaState(botId: string, target: NoteTarget): Promise<NotebookMetaFile> {
    const label = `${target}-meta.json`
    let rawText: string
    try {
      rawText = await this.fs.readFile(this.historyMetaPath(botId, target), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        const existingFiles = await this.fs.readdir(this.historyDir(botId)).catch(readErr => {
          if ((readErr as NodeJS.ErrnoException).code === 'ENOENT') return []
          throw readErr
        })
        const orphanSnapshots = existingFiles.filter(f => this.isSafeSnapshotFilename(f, target))
        if (orphanSnapshots.length > 0) {
          throw uiError('noteIndex', new Error(
            this.msg(
              `历史索引文件缺失（${label}），但目录中仍有 ${orphanSnapshots.length} 份历史快照；已中止写入与清理，请先恢复索引。`,
              `Missing ${target} history index (${label}) while ${orphanSnapshots.length} snapshot file(s) exist; refusing to write or prune history.`
            )
          ), `${label} (${orphanSnapshots.length})`)
        }
        return { version: 1, entries: [], archived: [] }
      }
      throw err
    }

    let raw: unknown
    try {
      raw = JSON.parse(rawText)
    } catch {
      throw uiError('noteHistory', new Error(
        this.msg(
          `历史元数据损坏（${label}），已中止写入与清理以保护历史快照。`,
          `Corrupted ${target} history metadata (${label}); refusing to write or prune snapshots.`
        )
      ), label)
    }

    return this.parseMetaPayload(raw, target, label)
  }

  private async seedLearnerLinesFromSnapshots(
    botId: string,
    target: NoteTarget,
    meta: NotebookMetaFile,
    previousMarkdown: string
  ): Promise<string[]> {
    const remaining = documentLineFingerprints(target, previousMarkdown)
    if (!remaining.size || !meta.entries.length) return []
    const histDir = this.historyDir(botId)
    const seeded: string[] = []
    for (let i = meta.entries.length - 1; i >= 0 && remaining.size > 0; i--) {
      const entry = meta.entries[i]!
      if (!this.isSafeSnapshotFilename(entry.file, target)) break
      const prevBuf = await this.readRawFileOrNull(path.join(histDir, entry.file))
      if (!prevBuf || sha256Bytes(prevBuf) !== entry.beforeSha) break
      const prevFps = documentLineFingerprints(target, prevBuf.toString('utf8'))
      for (const fp of [...remaining]) {
        if (!prevFps.has(fp)) {
          if (entry.source === 'learner' || meta.learnerLineDeltas?.[entry.patchId]?.added?.includes(fp)) {
            seeded.push(fp)
          }
          remaining.delete(fp)
        }
      }
      if (i > 0 && meta.entries[i - 1]!.afterSha !== entry.beforeSha) break
    }
    return dedupeBoundStrings(seeded.reverse(), MAX_LEARNER_LINES)
  }

  private async persistWithSnapshot(params: {
    botId: string
    target: NoteTarget
    previousMarkdown: string
    nextMarkdown: string
    beforeSha: string
    afterSha: string
    patchId: string
    source: 'manual' | 'learner'
    at: string
    learnerMutation?: LearnerMutation
  }): Promise<NotebookHistoryEntry> {
    const { botId, target, previousMarkdown, nextMarkdown, beforeSha, afterSha, patchId, source, at, learnerMutation } =
      params
    const safePatchId = assertSafeId(patchId, 'patchId')
    const snapshotFile = `${target}-${fileTimestamp(at)}__${safePatchId}.md`
    const histDir = this.historyDir(botId)
    const noteFilePath = this.notePath(botId, target)
    const metaFilePath = this.historyMetaPath(botId, target)
    const jPath = this.journalPath(botId, target)
    const snapshotPath = path.join(histDir, snapshotFile)

    // 1. Validate history metadata FIRST & audit existing snapshots (active + archived)!
    const currentMeta = await this.readMetaState(botId, target)
    await this.auditTrackedSnapshots(botId, target, currentMeta)

    const entry: NotebookHistoryEntry = {
      file: snapshotFile,
      at,
      patchId: safePatchId,
      source,
      beforeSha,
      afterSha,
      ...(learnerMutation?.kind === 'undo' ? { undonePatchId: learnerMutation.undonePatchId } : {})
    }

    const nextEntries = [...currentMeta.entries, entry]
    const nextArchived = [...currentMeta.archived]
    while (nextEntries.length > MAX_HISTORY_SNAPSHOTS) {
      const oldest = nextEntries.shift()
      if (oldest) {
        nextArchived.push({
          file: oldest.file,
          patchId: oldest.patchId,
          beforeSha: oldest.beforeSha
        })
      }
    }
    if (nextArchived.length > MAX_ARCHIVED_SNAPSHOTS) {
      const evicted = nextArchived.splice(0, nextArchived.length - MAX_ARCHIVED_SNAPSHOTS)
      for (const old of evicted) {
        this.verifiedArchiveStats.delete(path.join(histDir, old.file))
      }
    }

    const lastEntry = currentMeta.entries.at(-1)
    const externalEditSinceLastCommit = Boolean(lastEntry && lastEntry.afterSha !== beforeSha)
    const baseLearnerLines = externalEditSinceLastCommit
      ? []
      : currentMeta.learnerLines !== undefined
        ? [...currentMeta.learnerLines]
        : currentMeta.entries.length > 0
          ? await this.seedLearnerLinesFromSnapshots(botId, target, currentMeta, previousMarkdown)
          : []

    const learnerSet = new Set(baseLearnerLines)
    const nextDocFps = documentLineFingerprints(target, nextMarkdown)
    const deltaAdded: string[] = []
    const deltaRemoved: string[] = []
    const mutation: LearnerMutation =
      learnerMutation ?? (source === 'learner' ? { kind: 'learner' } : { kind: 'manual' })

    if (mutation.kind === 'learner') {
      for (const fp of mutation.removed ?? []) {
        if (learnerSet.delete(fp)) {
          deltaRemoved.push(fp)
        }
      }
      for (const fp of mutation.added ?? []) {
        if (!learnerSet.has(fp)) {
          deltaAdded.push(fp)
        }
        learnerSet.delete(fp)
        learnerSet.add(fp)
      }
    } else if (mutation.kind === 'undo') {
      const origDelta = currentMeta.learnerLineDeltas?.[mutation.undonePatchId]
      if (origDelta) {
        for (const fp of origDelta.added ?? []) {
          if (learnerSet.delete(fp)) {
            deltaRemoved.push(fp)
          }
        }
        for (const fp of origDelta.removed ?? []) {
          if (nextDocFps.has(fp) && !learnerSet.has(fp)) {
            learnerSet.add(fp)
            deltaAdded.push(fp)
          }
        }
      } else {
        // Legacy meta.json upgrade path: when the undone commit predates `learnerLineDeltas`,
        // walk the SHA-verified snapshot chain prior to `undonePatchId` to re-seed restored
        // learner-authored lines so they remain updatable after undo.
        let undoneIdx = -1
        for (let i = currentMeta.entries.length - 1; i >= 0; i--) {
          if (currentMeta.entries[i]!.patchId === mutation.undonePatchId) {
            undoneIdx = i
            break
          }
        }
        if (
          undoneIdx > 0 &&
          currentMeta.entries[undoneIdx - 1]!.afterSha === currentMeta.entries[undoneIdx]!.beforeSha
        ) {
          const priorMeta: NotebookMetaFile = {
            ...currentMeta,
            entries: currentMeta.entries.slice(0, undoneIdx)
          }
          const restoredLearnerLines = await this.seedLearnerLinesFromSnapshots(
            botId,
            target,
            priorMeta,
            nextMarkdown
          )
          for (const fp of restoredLearnerLines) {
            if (nextDocFps.has(fp) && !learnerSet.has(fp)) {
              learnerSet.add(fp)
              deltaAdded.push(fp)
            }
          }
        }
      }
      for (const fp of [...learnerSet]) {
        if (!nextDocFps.has(fp)) {
          learnerSet.delete(fp)
          if (!deltaRemoved.includes(fp)) deltaRemoved.push(fp)
        }
      }
    } else {
      // Manual edit via UI: preserve untouched learner lines, drop any deleted or edited lines.
      for (const fp of [...learnerSet]) {
        if (!nextDocFps.has(fp)) {
          learnerSet.delete(fp)
          deltaRemoved.push(fp)
        }
      }
    }

    const nextLearnerLines = dedupeBoundStrings([...learnerSet], MAX_LEARNER_LINES)
    const activePatchIds = new Set(nextEntries.map(e => e.patchId))
    const nextLearnerLineDeltas: Record<string, LearnerLineDelta> = {}
    if (currentMeta.learnerLineDeltas) {
      for (const [key, val] of Object.entries(currentMeta.learnerLineDeltas)) {
        if (activePatchIds.has(key)) {
          nextLearnerLineDeltas[key] = val
        }
      }
    }
    if (deltaAdded.length > 0 || deltaRemoved.length > 0) {
      nextLearnerLineDeltas[safePatchId] = {
        ...(deltaAdded.length > 0 ? { added: deltaAdded } : {}),
        ...(deltaRemoved.length > 0 ? { removed: deltaRemoved } : {})
      }
    }

    const nextMeta: NotebookMetaFile = {
      version: 1,
      entries: nextEntries,
      archived: nextArchived,
      learnerLines: nextLearnerLines,
      ...(Object.keys(nextLearnerLineDeltas).length > 0 ? { learnerLineDeltas: nextLearnerLineDeltas } : {})
    }

    await this.fs.mkdir(histDir, { recursive: true })
    await this.fs.mkdir(path.dirname(noteFilePath), { recursive: true })

    let initialHadOriginal: boolean
    try {
      await this.fs.stat(noteFilePath)
      initialHadOriginal = true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        initialHadOriginal = false
      } else {
        throw err
      }
    }

    // 2. Persist pending commit journal BEFORE moving `noteFilePath` directly into `snapshotPath`.
    const journal: PendingCommitJournal = {
      version: 1,
      target,
      hadOriginalFile: initialHadOriginal,
      snapshotFile,
      expectedBeforeSha: beforeSha,
      expectedAfterSha: afterSha,
      installMode: 'pending',
      bodyInstalled: false,
      entry,
      nextMeta,
      at
    }
    const journalCtx: JournalContext = { journal, jPath }
    await this.persistJournal(journalCtx)

    // 3. Move the EXACT live inode directly into permanent `snapshotPath`!
    let hadOriginalFile = false
    try {
      await this.fs.rename(noteFilePath, snapshotPath)
      hadOriginalFile = true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        await this.fs.rm(jPath, { force: true }).catch(() => undefined)
        throw err
      }
      hadOriginalFile = false
    }
    if (journal.hadOriginalFile !== hadOriginalFile) {
      journal.hadOriginalFile = hadOriginalFile
      await this.persistJournal(journalCtx)
    }

    // 4. Verify the real moved-aside raw bytes against `beforeSha`.
    const actualBeforeBuf = hadOriginalFile
      ? await this.readRawFile(snapshotPath)
      : Buffer.from(this.emptyTemplate(botId, target), 'utf8')
    const actualBeforeSha = sha256Bytes(actualBeforeBuf)

    if (actualBeforeSha !== beforeSha) {
      const conflictPath = await this.writeConflictCopy(noteFilePath, actualBeforeBuf, safePatchId)
      if (hadOriginalFile) {
        await this.restoreUncommittedSnapshotStrict({
          botId,
          target,
          noteFilePath,
          snapshotPath,
          commitId: safePatchId,
          journalCtx
        })
      }
      if (!journal.pendingArchives?.length) {
        await this.fs.rm(jPath, { force: true })
      }
      this.bumpVersion(this.cacheKey(botId, target))
      throw uiError('noteConflict', new Error(
        this.msg(
          `检测到外部并发保存，已保留外部内容并写入冲突副本（${path.basename(conflictPath)}）。`,
          `Conflict: external edit detected; preserved external content and wrote conflict copy (${path.basename(conflictPath)}).`
        )
      ), path.basename(conflictPath))
    }

    // 5. If the notebook did not exist on disk yet, materialize the empty-template snapshot file.
    if (!hadOriginalFile) {
      try {
        await this.writeAtomicFile(snapshotPath, actualBeforeBuf)
      } catch (stageErr) {
        await this.fs.rm(snapshotPath, { force: true }).catch(() => undefined)
        await this.fs.rm(jPath, { force: true })
        throw stageErr
      }
    }

    // 6. Stage full body into temp file & install strictly WITHOUT clobbering.
    let usedInstallMode: 'link' | 'wx'
    let quarantineIncomplete = false
    try {
      usedInstallMode = await this.installBodyExclusive(noteFilePath, nextMarkdown, {
        botId,
        target,
        commitId: safePatchId,
        journalCtx,
        onInstallMode: async mode => {
          journal.installMode = mode
          await this.persistJournal(journalCtx)
        },
        onQuarantineIncomplete: () => {
          quarantineIncomplete = true
        }
      })
    } catch (installErr) {
      if ((installErr as NodeJS.ErrnoException).code === 'EEXIST') {
        if (hadOriginalFile) {
          const latestSnapBuf = await this.readRawFile(snapshotPath)
          const snapTask: PendingArchiveTask = {
            sourceFile: '',
            archiveFile: snapshotFile,
            patchId: safePatchId,
            beforeSha: sha256Bytes(latestSnapBuf),
            writeConflict: true
          }
          await this.addPendingArchiveToJournal(journalCtx, snapTask)
          await this.completePendingArchive(botId, target, journalCtx, snapTask)
        } else {
          await this.fs.rm(snapshotPath, { force: true }).catch(() => undefined)
        }
        if (!journal.pendingArchives?.length) {
          await this.fs.rm(jPath, { force: true })
        }
        this.bumpVersion(this.cacheKey(botId, target))
        throw uiError('noteWrite', new Error(
          this.msg(
            '检测到外部并发创建了新笔记文件，已保留外部内容并中止提交。',
            'Conflict: external editor created a new file during commit; preserved external content.'
          )
        ))
      }

      // If quarantine journaling or archiving itself failed (e.g. ENOSPC writing journal, or EIO writing
      // `meta.archived`), leave `jPath` + `pendingArchives` + `snapshotPath` intact and propagate so the
      // next restart reconciles cleanly without misclassifying an unquarantined partial file via EEXIST!
      if (quarantineIncomplete || (journal.pendingArchives?.length ?? 0) > 0) {
        throw installErr
      }

      if (hadOriginalFile) {
        const outcome = await this.restoreUncommittedSnapshotStrict({
          botId,
          target,
          noteFilePath,
          snapshotPath,
          commitId: safePatchId,
          journalCtx
        })
        if (!journal.pendingArchives?.length) {
          await this.fs.rm(jPath, { force: true })
        }
        if (outcome === 'preserved_conflict') {
          throw uiError('noteCopy', new Error(
            this.msg(
              '写入失败且恢复时检测到外部并发文件，已保留外部文件并将原文写入冲突副本。',
              'Write failed and external file appeared before restore; kept external file and saved original to conflict copy.'
            )
          ))
        }
      } else {
        const liveStillMissing = await this.fs.stat(noteFilePath).then(() => false, err => {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') return true
          throw err
        })
        if (!liveStillMissing) {
          throw installErr
        }
        await this.fs.rm(snapshotPath, { force: true }).catch(() => undefined)
        if (!journal.pendingArchives?.length) {
          await this.fs.rm(jPath, { force: true })
        }
      }
      throw installErr
    }

    // 7. Mark journal `bodyInstalled = true` before committing `meta.json`.
    journal.installMode = usedInstallMode
    journal.bodyInstalled = true
    await this.persistJournal(journalCtx).catch(() => undefined)

    // 8. Atomically commit `meta.json` (both 10-entry undoable index AND retired archived refs — zero unlink!).
    await this.writeAtomicFile(metaFilePath, `${JSON.stringify(nextMeta, null, 2)}\n`)

    // 9. Post-commit snapshot SHA check (NEVER unlink `snapshotPath` or any archived snapshot!).
    let openFdConflictPath: string | null = null
    if (hadOriginalFile) {
      const latestSnapBuf = await this.readRawFile(snapshotPath)
      if (sha256Bytes(latestSnapBuf) !== beforeSha) {
        openFdConflictPath = await this.writeConflictCopy(noteFilePath, latestSnapBuf, safePatchId)
      }
    }

    await this.fs.rm(jPath, { force: true })
    this.bumpVersion(this.cacheKey(botId, target))
    await this.readLiveUnreconciled(botId, target)

    if (openFdConflictPath) {
      throw uiError('noteConflict', new Error(
        this.msg(
          `检测到外部编辑器通过已打开句柄修改了原笔记文件，已保存冲突副本（${path.basename(openFdConflictPath)}）并永久保留快照。`,
          `Conflict: external editor modified moved-aside snapshot via open file handle; preserved conflict copy (${path.basename(openFdConflictPath)}) and kept snapshot.`
        )
      ), path.basename(openFdConflictPath))
    }

    return entry
  }

  public async edit(
    botId: string,
    target: NoteTarget,
    markdown: string,
    baseSha: string
  ): Promise<NotebookEditResult> {
    if (typeof markdown !== 'string') throw uiError('markdown', new Error('Expected Markdown text'))
    return this.withLock(botId, target, async () => {
      await this.reconcilePendingCommitLocked(botId, target)
      const fresh = await this.readLiveUnreconciled(botId, target)
      if (fresh.sha !== baseSha) {
        throw uiError('noteChanged', new Error(this.msg('笔记已被更新，请刷新后再保存。', 'Conflict: notebook has changed since last load.')))
      }
      const afterSha = sha256Hex(markdown)

      const patchId = randomUUID()
      const at = this.now()
      const historyEntry = await this.persistWithSnapshot({
        botId,
        target,
        previousMarkdown: fresh.markdown,
        nextMarkdown: markdown,
        beforeSha: fresh.sha,
        afterSha,
        patchId,
        source: 'manual',
        at,
        learnerMutation: { kind: 'manual' }
      })
      const doc = await this.readDocumentLocked(botId, target)
      return {
        patchId,
        snapshotFile: historyEntry.file,
        beforeSha: fresh.sha,
        afterSha,
        doc
      }
    })
  }

  public async commitPatch<T extends SoulLine | MemoryEntry>(
    input: NotebookCommitInput<T>
  ): Promise<NotebookCommitResult<T>> {
    return this.withLock(input.botId, input.target, async () => {
      await this.reconcilePendingCommitLocked(input.botId, input.target)
      const fresh = await this.readLiveUnreconciled(input.botId, input.target)
      if (fresh.sha !== input.expectedSha) {
        return { status: 'conflict', currentSha: fresh.sha }
      }
      const applied = input.apply(fresh.markdown)
      if (applied.status === 'skipped') {
        return { status: 'skipped', reason: applied.reason, beforeSha: applied.beforeSha }
      }
      const commitSource = input.source ?? 'learner'
      if (commitSource === 'learner') {
        const meta = await this.readMetaState(input.botId, input.target)
        // The same owner message keeps its patch id across retries, restarts and undo.
        if (meta.entries.some(e => e.patchId === input.patchId) || meta.archived.some(e => e.patchId === input.patchId)) {
          return { status: 'skipped', reason: 'duplicate', beforeSha: fresh.sha }
        }
        if (applied.replaced) {
          // Allow replacing any historically verified learner-authored line that has not
          // been created or modified by a manual/external edit, walking the SHA-verified
          // snapshot chain backwards so earlier learned lines remain correctable while
          // hand-edited content stays strictly protected.
          const learnerOwned = await this.isVerifiedLearnerAuthoredLine(
            input.botId,
            input.target,
            meta,
            fresh.sha,
            applied.replaced as MemoryEntry,
            fresh.markdown,
            applied.op
          )
          if (!learnerOwned) {
            return { status: 'skipped', reason: 'manual', beforeSha: fresh.sha }
          }
        }
      }
      const learnerMutation: LearnerMutation =
        commitSource === 'learner'
          ? {
              kind: 'learner',
              ...(applied.entry
                ? { added: [learnerLineFingerprint(input.target, applied.entry as MemoryEntry)] }
                : {}),
              ...(applied.replaced
                ? { removed: [learnerLineFingerprint(input.target, applied.replaced as MemoryEntry)] }
                : {})
            }
          : { kind: 'manual' }
      const historyEntry = await this.persistWithSnapshot({
        botId: input.botId,
        target: input.target,
        previousMarkdown: fresh.markdown,
        nextMarkdown: applied.markdown,
        beforeSha: applied.beforeSha,
        afterSha: applied.afterSha,
        patchId: input.patchId,
        source: commitSource,
        at: input.at,
        learnerMutation
      })
      return {
        status: 'committed',
        applied,
        snapshotFile: historyEntry.file,
        historyEntry
      }
    })
  }

  private async isVerifiedLearnerAuthoredLine(
    botId: string,
    target: NoteTarget,
    meta: NotebookMetaFile,
    freshSha: string,
    replaced: MemoryEntry,
    freshMarkdown?: string,
    op?: 'upsert' | 'remove'
  ): Promise<boolean> {
    if (!meta.entries.length) return false
    const latest = meta.entries.at(-1)!
    // Refuse to guess authorship when an untracked external editor modified the live file.
    if (latest.afterSha !== freshSha) return false

    // Refuse automated removal of a project-scoped memory line that owns dependent
    // indented/lazy continuations or nested code blocks so continuations can never
    // become orphaned and leak into universal memory or other projects.
    if (target === 'memory' && op === 'remove' && freshMarkdown !== undefined) {
      const replacedWithIndex = replaced as MemoryEntry & { index?: number }
      if (
        typeof replacedWithIndex.index === 'number' &&
        hasScopedContinuationLines(freshMarkdown, replacedWithIndex.index)
      ) {
        return false
      }
      const matchingEntries = parseMemoryMarkdown(freshMarkdown).entries.filter(
        line => line.text === replaced.text && line.projectId === replaced.projectId
      )
      if (matchingEntries.some(line => hasScopedContinuationLines(freshMarkdown, line.index))) {
        return false
      }
    }

    const histDir = this.historyDir(botId)
    const { text, projectId } = replaced
    const fp = learnerLineFingerprint(target, replaced)
    const hasLine = (markdown: string): boolean =>
      target === 'soul'
        ? learnableSoulLines(markdown).some(line => line.text === text)
        : parseMemoryMarkdown(markdown).entries.some(
            line => line.text === text && line.projectId === projectId
          )

    for (let i = meta.entries.length - 1; i >= 0; i--) {
      const entry = meta.entries[i]!
      if (!this.isSafeSnapshotFilename(entry.file, target)) return false
      const previous = await this.readRawFileOrNull(path.join(histDir, entry.file))
      if (!previous || sha256Bytes(previous) !== entry.beforeSha) return false
      const existedBefore = hasLine(previous.toString('utf8'))
      if (!existedBefore) {
        // `entry` introduced this exact line and no later commit altered it.
        if (entry.source === 'learner') return true
        // Allow undo commits that restored a previously verified learner-authored line.
        return Boolean(meta.learnerLineDeltas?.[entry.patchId]?.added?.includes(fp))
      }
      // Line already existed before `entry`; continue backwards if SHA chain is unbroken.
      if (i === 0) {
        // Line predates the 10-entry snapshot window on an unbroken chain: verify via durable learnerLines.
        return Boolean(meta.learnerLines?.includes(fp))
      }
      if (meta.entries[i - 1]!.afterSha !== entry.beforeSha) {
        return false
      }
    }
    return false
  }

  public async undo(
    botId: string,
    patchId: string,
    targetHint?: NoteTarget,
    topic?: string
  ): Promise<NotebookUndoResult> {
    if (topic) {
      return this.undoTopicPatch(botId, patchId, topic)
    }
    let target: NoteTarget | undefined = targetHint
    if (!target) {
      const [soulMeta, memMeta] = await Promise.all([
        this.listHistory(botId, 'soul'),
        this.listHistory(botId, 'memory')
      ])
      const inSoul = soulMeta.some(r => r.patchId === patchId)
      const inMem = memMeta.some(r => r.patchId === patchId)
      if (inSoul && !inMem) target = 'soul'
      else if (inMem && !inSoul) target = 'memory'
    }
    if (!target) {
      throw uiError('noteTarget', new Error(this.msg('找不到可验证的补丁目标记录。', 'Cannot verify target notebook for this undo patch.')))
    }

    return this.withLock(botId, target, async () => {
      await this.reconcilePendingCommitLocked(botId, target!)
      const meta = await this.readMetaState(botId, target!)
      await this.auditTrackedSnapshots(botId, target!, meta)
      const latestEntry = meta.entries.at(-1)
      const record = resolveActiveLifoTip(meta.entries)
      if (!latestEntry || !record || record.patchId !== patchId) {
        const existsEarlier = meta.entries.some(e => e.patchId === patchId)
        throw uiError(
          existsEarlier ? 'noteChanged' : 'noteMetadata',
          new Error(
            existsEarlier
              ? this.msg('当前笔记已发生后续变更，请到工作笔记中手动核对。', 'Notebook changed after this patch; review it in the notebook.')
              : this.msg('缺少可校验的补丁版本记录，禁止覆盖当前笔记。', 'Missing verified patch metadata; refusing to overwrite notebook.')
          )
        )
      }

      const fresh = await this.readLiveUnreconciled(botId, target!)
      if (latestEntry.afterSha !== fresh.sha || record.afterSha !== fresh.sha) {
        throw uiError('noteChanged', new Error(this.msg('当前笔记已发生后续变更，请到工作笔记中手动核对。', 'Notebook changed after this patch; review it in the notebook.')))
      }

      if (!this.isSafeSnapshotFilename(record.file, target!)) {
        throw uiError('snapshotPath', new Error(this.msg('快照文件路径无效。', 'Invalid snapshot file path.')))
      }
      const restoredBuf = await this.readRawFileOrNull(path.join(this.historyDir(botId), record.file)).catch(() => null)
      if (restoredBuf === null) {
        throw uiError('snapshotRead', new Error(this.msg('快照文件不可读取。', 'Undo snapshot file is unreadable.')))
      }

      const restoredSha = sha256Bytes(restoredBuf)
      if (restoredSha !== record.beforeSha) {
        throw uiError('snapshotIntegrity', new Error(this.msg('快照内容校验失败，已拒绝恢复损坏的历史快照。', 'Undo snapshot integrity check failed; refusing to restore corrupted snapshot.')))
      }

      await this.persistWithSnapshot({
        botId,
        target: target!,
        previousMarkdown: fresh.markdown,
        nextMarkdown: restoredBuf.toString('utf8'),
        beforeSha: fresh.sha,
        afterSha: restoredSha,
        patchId: randomUUID(),
        source: 'manual',
        at: this.now(),
        learnerMutation: { kind: 'undo', undonePatchId: record.patchId }
      })

      return {
        target: target!,
        beforeSha: fresh.sha,
        afterSha: restoredSha,
        restoredSha
      }
    })
  }
}
