import { uiError } from '../ui-error.js'
import { randomUUID } from 'node:crypto'
import { constants as fsConstants, lstatSync, realpathSync } from 'node:fs'
import { lstat, open, readdir, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { directoryExists, privateFile, unsafeAccount } from '../agents/orca-accounts/private-path.js'
import type {
  CompanyConfig,
  EmployeeProfile,
  Meeting,
  RoomSlot,
  SecretaryProfile,
  SecretaryThread
} from '../../shared/company.js'

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/

export function assertSafeCompanyId(id: string, label: string): string {
  if (!SAFE_ID_RE.test(id)) throw new Error(`Invalid ${label}: ${id}`)
  return id
}

export interface SafeReadOptions {
  rootDir?: string
  maxBytes?: number
  allowHardlinks?: boolean
}

export interface SafeWriteOptions {
  rootDir?: string
  beforeRename?: () => Promise<void>
  /**
   * Whether to invoke `fh.sync()` (`fsync`) before atomic `rename`.
   * Defaults to `true` for durable writes; set `false` only for high-frequency
   * non-critical cursor/telemetry files.
   */
  fsync?: boolean
}

export type JsonFileReadResult<T = unknown> =
  | { exists: false }
  | { exists: true; value: T }

const DIRECTORY_READ_CONCURRENCY = 16
const MAX_VERIFIED_DIR_CACHE = 256
const VERIFIED_DIR_TTL_MS = 2_000

interface VerifiedDirEntry {
  dev: number
  ino: number
  realPath: string
  checkedAt: number
}

const verifiedDirectories = new Map<string, VerifiedDirEntry>()

function rememberVerifiedDir(dir: string, entry: VerifiedDirEntry): void {
  if (verifiedDirectories.has(dir)) {
    verifiedDirectories.delete(dir)
  } else if (verifiedDirectories.size >= MAX_VERIFIED_DIR_CACHE) {
    const oldest = verifiedDirectories.keys().next().value
    if (oldest !== undefined) verifiedDirectories.delete(oldest)
  }
  verifiedDirectories.set(dir, entry)
}

/**
 * Verifies that `dir` exists as a real non-symlink directory with safe ancestors
 * and returns its physical `realpath`. Uses a short-lived `(dev, ino)`-checked
 * cache so repeated reads/writes within a space avoid full-ancestor `lstatSync`
 * walks and redundant `realpathSync` calls while still rejecting any symlink or
 * directory replacement immediately.
 */
function verifyExistingDirectoryRealpath(dir: string): string | null {
  const info = lstatSync(dir, { throwIfNoEntry: false })
  if (!info) {
    verifiedDirectories.delete(dir)
    return null
  }
  if (!info.isDirectory()) {
    verifiedDirectories.delete(dir)
    // Delegate to directoryExists to throw the canonical accountOwnership error.
    directoryExists(dir, false)
    return null
  }
  const now = Date.now()
  const cached = verifiedDirectories.get(dir)
  if (cached && cached.dev === info.dev && cached.ino === info.ino && now - cached.checkedAt < VERIFIED_DIR_TTL_MS) {
    return cached.realPath
  }
  if (!directoryExists(dir, false)) {
    verifiedDirectories.delete(dir)
    return null
  }
  const realPath = realpathSync(dir)
  rememberVerifiedDir(dir, { dev: info.dev, ino: info.ino, realPath, checkedAt: now })
  return realPath
}

function ensureDirectoryRealpath(dir: string): string {
  const existing = verifyExistingDirectoryRealpath(dir)
  if (existing !== null) return existing
  directoryExists(dir, true)
  const info = lstatSync(dir)
  const realPath = realpathSync(dir)
  rememberVerifiedDir(dir, { dev: info.dev, ino: info.ino, realPath, checkedAt: Date.now() })
  return realPath
}

function isLexicallyContained(rootDir: string, targetPath: string, allowEqual = false): boolean {
  const rel = path.relative(rootDir, targetPath)
  if (rel === '') return allowEqual
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel)
}

function assertPhysicalContainmentReal(realRoot: string, realDir: string): void {
  if (!isLexicallyContained(realRoot, realDir, true)) {
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }
}

/**
 * Resolves `relPath` inside `rootDir`, enforcing strict lexical and physical
 * containment (no traversal, no NUL bytes, no symlinks along existing ancestors).
 */
export function resolveContainedPath(rootDir: string, relPath: string): string {
  if (!relPath || !relPath.trim() || relPath.includes('\0') || path.isAbsolute(relPath)) {
    throw uiError('companyPath', new Error(`Invalid relative path: ${relPath}`), relPath)
  }
  const absRoot = path.resolve(rootDir)
  const resolved = path.resolve(absRoot, relPath)
  if (!isLexicallyContained(absRoot, resolved, false)) {
    throw uiError('companyPath', new Error(`Path escapes root directory: ${relPath}`), relPath)
  }
  const realRoot = verifyExistingDirectoryRealpath(absRoot)
  if (realRoot !== null) {
    const parent = path.dirname(resolved)
    const realParent = parent === absRoot ? realRoot : verifyExistingDirectoryRealpath(parent)
    if (realParent !== null) {
      assertPhysicalContainmentReal(realRoot, realParent)
    }
  }
  return resolved
}

/**
 * Safely reads a regular file as raw bytes using `lstat`, ancestor symlink
 * validation (`directoryExists`), `O_NOFOLLOW`, `fstat` dev/ino verification,
 * `nlink === 1` (unless `allowHardlinks`), and optional physical `rootDir`
 * containment. Returns `null` ONLY on `ENOENT`.
 */
export async function readSafeBuffer(
  filePath: string,
  options: SafeReadOptions = {}
): Promise<Buffer | null> {
  const abs = path.resolve(filePath)
  let absRoot: string | undefined
  let realRoot: string | null = null
  if (options.rootDir !== undefined) {
    absRoot = path.resolve(options.rootDir)
    if (!isLexicallyContained(absRoot, abs, false)) {
      throw uiError('companyPath', new Error(`Path escapes root directory: ${path.basename(abs)}`), path.basename(abs))
    }
    realRoot = verifyExistingDirectoryRealpath(absRoot)
    if (realRoot === null) {
      return null
    }
  }

  const parentDir = path.dirname(abs)
  const realParent = absRoot !== undefined && parentDir === absRoot
    ? realRoot
    : verifyExistingDirectoryRealpath(parentDir)
  if (realParent === null) {
    return null
  }
  if (realRoot !== null) {
    assertPhysicalContainmentReal(realRoot, realParent)
  }

  let info
  try {
    info = await lstat(abs)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  if (info.isSymbolicLink() || !info.isFile() || (!options.allowHardlinks && info.nlink !== 1)) {
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }
  if (options.maxBytes !== undefined && info.size > options.maxBytes) {
    throw uiError('fileData', new Error(`File ${path.basename(abs)} exceeds maximum allowed size (${options.maxBytes} bytes).`), path.basename(abs))
  }

  const flags =
    fsConstants.O_RDONLY |
    (fsConstants.O_NOFOLLOW ?? 0) |
    (fsConstants.O_NONBLOCK ?? 0)
  let fh
  try {
    fh = await open(abs, flags)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return null
    if (code === 'ELOOP' || code === 'EMLINK') {
      throw uiError('accountOwnership', new Error(unsafeAccount))
    }
    throw err
  }
  try {
    const opened = await fh.stat()
    if (
      !opened.isFile() ||
      (!options.allowHardlinks && opened.nlink !== 1) ||
      opened.dev !== info.dev ||
      opened.ino !== info.ino
    ) {
      throw uiError('accountOwnership', new Error(unsafeAccount))
    }
    if (options.maxBytes !== undefined && opened.size > options.maxBytes) {
      throw uiError('fileData', new Error(`File ${path.basename(abs)} exceeds maximum allowed size (${options.maxBytes} bytes).`), path.basename(abs))
    }
    return await fh.readFile()
  } finally {
    await fh.close()
  }
}

export async function readSafeText(
  filePath: string,
  options: SafeReadOptions = {}
): Promise<string | null> {
  const buf = await readSafeBuffer(filePath, options)
  return buf === null ? null : buf.toString('utf8')
}

export async function readSafeJsonWithPresence<T = unknown>(
  filePath: string,
  options: SafeReadOptions = {}
): Promise<JsonFileReadResult<T>> {
  const raw = await readSafeText(filePath, options)
  if (raw === null) return { exists: false }
  return { exists: true, value: JSON.parse(raw) as T }
}

export async function readSafeJson<T>(
  filePath: string,
  options: SafeReadOptions = {}
): Promise<T | null> {
  const res = await readSafeJsonWithPresence<T>(filePath, options)
  if (!res.exists) return null
  if (res.value === null) {
    throw uiError('fileData', new Error(`Corrupted JSON file ${path.basename(filePath)}: expected non-null JSON value.`), path.basename(filePath))
  }
  return res.value
}

/**
 * Explicitly distinguishes file absence (`ENOENT` -> `{ exists: false }`) from
 * an existing file containing any parsed JSON value (including literal `null`).
 */
export async function readJsonFileWithPresence<T = unknown>(
  filePath: string,
  options?: SafeReadOptions
): Promise<JsonFileReadResult<T>> {
  return readSafeJsonWithPresence<T>(filePath, options)
}

export async function readJsonFile<T>(
  filePath: string,
  options?: SafeReadOptions
): Promise<T | null> {
  return readSafeJson<T>(filePath, options)
}

/**
 * Atomically writes a private file with:
 * - symlink-safe `0o700` parent directory creation (`directoryExists`),
 * - optional physical `rootDir` containment verification,
 * - target symlink/hardlink rejection (`privateFile`),
 * - `randomUUID()` temp name with `O_CREAT | O_EXCL | O_NOFOLLOW` and `mode: 0o600`,
 * - `fh.sync()` (`fsync`) prior to atomic `rename`,
 * - guaranteed temp-file cleanup in `finally` on any failure.
 */
export async function writeAtomicFile(
  filePath: string,
  content: string | Uint8Array,
  options: SafeWriteOptions = {}
): Promise<void> {
  const abs = path.resolve(filePath)
  let absRoot: string | undefined
  let realRoot: string | undefined
  if (options.rootDir !== undefined) {
    absRoot = path.resolve(options.rootDir)
    if (!isLexicallyContained(absRoot, abs, false)) {
      throw uiError('companyPath', new Error(`Path escapes root directory: ${path.basename(abs)}`), path.basename(abs))
    }
    realRoot = ensureDirectoryRealpath(absRoot)
  }

  const parentDir = path.dirname(abs)
  const realParent = absRoot !== undefined && parentDir === absRoot
    ? realRoot!
    : ensureDirectoryRealpath(parentDir)
  if (realRoot !== undefined) {
    assertPhysicalContainmentReal(realRoot, realParent)
  }
  const existingTarget = lstatSync(abs, { throwIfNoEntry: false })
  if (existingTarget && (!existingTarget.isFile() || existingTarget.nlink !== 1)) {
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }

  const tmp = path.join(parentDir, `.${path.basename(abs)}.tmp.${process.pid}.${randomUUID()}`)
  let renamed = false
  try {
    const flags =
      fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      fsConstants.O_EXCL |
      (fsConstants.O_NOFOLLOW ?? 0)
    const fh = await open(tmp, flags, 0o600)
    try {
      if (typeof content === 'string') {
        await fh.writeFile(content, { encoding: 'utf8' })
      } else {
        await fh.writeFile(content)
      }
      if (options.fsync !== false) {
        await fh.sync()
      }
    } finally {
      await fh.close()
    }
    if (options.beforeRename) {
      await options.beforeRename()
    }
    await rename(tmp, abs)
    renamed = true
  } finally {
    if (!renamed) {
      await rm(tmp, { force: true }).catch(() => undefined)
    }
  }
}

async function exists(filePath: string): Promise<boolean> {
  try {
    return Boolean(privateFile(path.resolve(filePath)))
  } catch {
    return false
  }
}

export interface PeopleStoreData {
  schemaVersion: 1
  rooms: RoomSlot[]
  employees: EmployeeProfile[]
  secretary: SecretaryProfile
}

export interface ListMeetingsResult {
  meetings: Meeting[]
  incomplete: boolean
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function isValidPersistedMount(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false
  return (
    typeof raw.projectId === 'string' &&
    raw.projectId.trim().length > 0 &&
    (raw.access === 'read' || raw.access === 'write')
  )
}

function isValidPersistedActionItem(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false
  return (
    typeof raw.id === 'string' &&
    raw.id.trim().length > 0 &&
    typeof raw.botId === 'string' &&
    raw.botId.trim().length > 0 &&
    typeof raw.goal === 'string' &&
    Array.isArray(raw.mounts) &&
    raw.mounts.every(isValidPersistedMount) &&
    typeof raw.reason === 'string' &&
    (raw.dispatchedTaskId === undefined || typeof raw.dispatchedTaskId === 'string') &&
    (raw.dispatchError === undefined || typeof raw.dispatchError === 'string') &&
    (raw.dispatchErrorNotice === undefined || typeof raw.dispatchErrorNotice === 'string')
  )
}

function isValidPersistedMessage(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false
  return (
    typeof raw.id === 'string' &&
    raw.id.trim().length > 0 &&
    typeof raw.senderId === 'string' &&
    (raw.senderRole === 'boss' ||
      raw.senderRole === 'secretary' ||
      raw.senderRole === 'employee' ||
      raw.senderRole === 'system') &&
    typeof raw.senderName === 'string' &&
    typeof raw.text === 'string' &&
    isStringArray(raw.mentions) &&
    typeof raw.at === 'string'
  )
}

function isValidPersistedConclusion(raw: unknown): boolean {
  if (!isPlainRecord(raw)) return false
  return (
    typeof raw.summary === 'string' &&
    isStringArray(raw.decisions) &&
    Array.isArray(raw.actionItems) &&
    raw.actionItems.every(isValidPersistedActionItem) &&
    typeof raw.generatedAt === 'string' &&
    typeof raw.generatedBy === 'string'
  )
}

export function isValidPersistedMeetingShape(raw: unknown): raw is Meeting {
  if (!isPlainRecord(raw)) return false
  if (
    typeof raw.id !== 'string' ||
    !raw.id.trim() ||
    typeof raw.topic !== 'string' ||
    typeof raw.updatedAt !== 'string' ||
    (raw.status !== 'active' && raw.status !== 'paused' && raw.status !== 'concluded') ||
    (raw.roomId !== null && (typeof raw.roomId !== 'string' || !raw.roomId.trim())) ||
    !isStringArray(raw.participantIds) ||
    !isStringArray(raw.projectIds) ||
    !isStringArray(raw.activeSpeakerIds) ||
    !isStringArray(raw.queuedSpeakerIds) ||
    !isStringArray(raw.linkedTaskIds) ||
    !Array.isArray(raw.messages) ||
    !raw.messages.every(isValidPersistedMessage)
  ) {
    return false
  }
  if (raw.archived !== undefined && typeof raw.archived !== 'boolean') return false
  if (raw.createdByCardId !== undefined && typeof raw.createdByCardId !== 'string') return false
  if (raw.conclusion !== undefined && !isValidPersistedConclusion(raw.conclusion)) return false
  return true
}

export class CompanyStoreBase {
  public readonly companyDir: string

  constructor(public readonly root: string) {
    this.companyDir = path.join(root, 'company')
  }

  public configPath(): string {
    return path.join(this.companyDir, 'company.json')
  }

  public peoplePath(): string {
    return path.join(this.companyDir, 'people.json')
  }

  public notesDir(botId: string): string {
    return path.join(this.companyDir, 'notes', assertSafeCompanyId(botId, 'botId'))
  }

  public threadsDir(): string {
    return path.join(this.companyDir, 'secretary', 'threads')
  }

  private threadPath(threadId: string): string {
    return path.join(this.threadsDir(), `${assertSafeCompanyId(threadId, 'threadId')}.json`)
  }

  public meetingsDir(): string {
    return path.join(this.companyDir, 'meetings')
  }

  private meetingPath(meetingId: string): string {
    return path.join(this.meetingsDir(), `${assertSafeCompanyId(meetingId, 'meetingId')}.json`)
  }

  public async hasConfig(): Promise<boolean> {
    return exists(this.configPath())
  }

  /**
   * Safely reads a JSON file relative to `companyDir` while explicitly
   * distinguishing `ENOENT` (`{ exists: false }`) from an existing file whose
   * content is JSON `null` (`{ exists: true, value: null }`).
   */
  public async readJsonWithPresence<T = unknown>(relPath: string): Promise<JsonFileReadResult<T>> {
    const resolved = resolveContainedPath(this.companyDir, relPath)
    return readSafeJsonWithPresence<T>(resolved, { rootDir: this.companyDir })
  }

  public async readConfig(): Promise<CompanyConfig | null> {
    return readSafeJson<CompanyConfig>(this.configPath(), { rootDir: this.companyDir })
  }

  public async writeConfig(config: CompanyConfig): Promise<void> {
    await writeAtomicFile(this.configPath(), `${JSON.stringify(config, null, 2)}\n`, { rootDir: this.companyDir })
  }

  public async readPeople(): Promise<PeopleStoreData | null> {
    return readSafeJson<PeopleStoreData>(this.peoplePath(), { rootDir: this.companyDir })
  }

  public async readPeopleWithPresence(): Promise<JsonFileReadResult<unknown>> {
    return this.readJsonWithPresence<unknown>('people.json')
  }

  public async writePeople(data: PeopleStoreData): Promise<void> {
    await writeAtomicFile(this.peoplePath(), `${JSON.stringify(data, null, 2)}\n`, { rootDir: this.companyDir })
  }

  public async readSecretaryThread(threadId: string): Promise<SecretaryThread | null> {
    return readSafeJson<SecretaryThread>(this.threadPath(threadId), { rootDir: this.companyDir })
  }

  public async writeSecretaryThread(thread: SecretaryThread): Promise<void> {
    await writeAtomicFile(this.threadPath(thread.id), `${JSON.stringify(thread, null, 2)}\n`, { rootDir: this.companyDir })
  }

  public async deleteSecretaryThread(threadId: string): Promise<void> {
    const target = this.threadPath(threadId)
    privateFile(target)
    await rm(target, { force: true })
  }

  public async listSecretaryThreads(): Promise<SecretaryThread[]> {
    const dir = this.threadsDir()
    if (!directoryExists(dir, false)) return []
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
    const jsonFiles = entries.filter(file => file.endsWith('.json'))
    const threads: SecretaryThread[] = []
    if (jsonFiles.length === 0) return threads
    let nextIndex = 0
    const workerCount = Math.min(DIRECTORY_READ_CONCURRENCY, jsonFiles.length)
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          const i = nextIndex++
          if (i >= jsonFiles.length) return
          const file = jsonFiles[i]!
          try {
            const thread = await readSafeJson<SecretaryThread>(path.join(dir, file), { rootDir: this.companyDir })
            if (thread && typeof thread.id === 'string' && SAFE_ID_RE.test(thread.id) && file === `${thread.id}.json`) {
              threads.push(thread)
            } else if (thread) {
              console.warn(`Skipping secretary thread with mismatched filename/ID: ${file}`)
            }
          } catch {
            console.warn(`Skipping unreadable or corrupt secretary thread file: ${file}`)
          }
        }
      })
    )
    return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  public async readMeeting(meetingId: string): Promise<Meeting | null> {
    return readSafeJson<Meeting>(this.meetingPath(meetingId), { rootDir: this.companyDir })
  }

  public async writeMeeting(meeting: Meeting): Promise<void> {
    await writeAtomicFile(this.meetingPath(meeting.id), `${JSON.stringify(meeting, null, 2)}\n`, { rootDir: this.companyDir })
  }

  public async listMeetingsWithStatus(): Promise<ListMeetingsResult> {
    const dir = this.meetingsDir()
    let entries: string[]
    try {
      if (!directoryExists(dir, false)) {
        return { meetings: [], incomplete: false }
      }
      entries = await readdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { meetings: [], incomplete: false }
      }
      return { meetings: [], incomplete: true }
    }
    const jsonFiles = entries.filter(file => file.endsWith('.json'))
    const meetings: Meeting[] = []
    let incomplete = false
    if (jsonFiles.length > 0) {
      let nextIndex = 0
      const workerCount = Math.min(DIRECTORY_READ_CONCURRENCY, jsonFiles.length)
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (true) {
            const i = nextIndex++
            if (i >= jsonFiles.length) return
            const file = jsonFiles[i]!
            try {
              const parsed = await readSafeJson<unknown>(path.join(dir, file), { rootDir: this.companyDir })
              if (isValidPersistedMeetingShape(parsed) && file === `${parsed.id}.json`) {
                meetings.push(parsed)
              } else {
                incomplete = true
              }
            } catch {
              incomplete = true
            }
          }
        })
      )
    }
    meetings.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    return { meetings, incomplete }
  }

  public async listMeetings(): Promise<Meeting[]> {
    return (await this.listMeetingsWithStatus()).meetings
  }
}
