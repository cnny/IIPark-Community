import { uiError } from '../ui-error.js'
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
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

export type JsonFileReadResult<T = unknown> =
  | { exists: false }
  | { exists: true; value: T }

/**
 * Explicitly distinguishes file absence (`ENOENT` -> `{ exists: false }`) from
 * an existing file containing any parsed JSON value (including literal `null`).
 */
export async function readJsonFileWithPresence<T = unknown>(filePath: string): Promise<JsonFileReadResult<T>> {
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false }
    throw err
  }
  return { exists: true, value: JSON.parse(raw) as T }
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  const res = await readJsonFileWithPresence<T>(filePath)
  if (!res.exists) return null
  if (res.value === null) {
    throw uiError('fileData', new Error(`Corrupted JSON file ${path.basename(filePath)}: expected non-null JSON value.`), path.basename(filePath))
  }
  return res.value
}

export async function writeAtomicFile(filePath: string, content: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
  await writeFile(tmp, content, { encoding: 'utf8', mode: 0o600 })
  await rename(tmp, filePath)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await stat(filePath)
    return true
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
    if (!relPath || !relPath.trim() || relPath.includes('\0') || path.isAbsolute(relPath)) {
      throw uiError('companyPath', new Error(`Invalid company relative path: ${relPath}`), relPath)
    }
    const resolved = path.resolve(this.companyDir, relPath)
    const rel = path.relative(this.companyDir, resolved)
    if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw uiError('companyPath', new Error(`Company path escapes companyDir: ${relPath}`), relPath)
    }
    return readJsonFileWithPresence<T>(resolved)
  }

  public async readConfig(): Promise<CompanyConfig | null> {
    return readJsonFile<CompanyConfig>(this.configPath())
  }

  public async writeConfig(config: CompanyConfig): Promise<void> {
    await writeAtomicFile(this.configPath(), `${JSON.stringify(config, null, 2)}\n`)
  }

  public async readPeople(): Promise<PeopleStoreData | null> {
    return readJsonFile<PeopleStoreData>(this.peoplePath())
  }

  public async readPeopleWithPresence(): Promise<JsonFileReadResult<unknown>> {
    return this.readJsonWithPresence<unknown>('people.json')
  }

  public async writePeople(data: PeopleStoreData): Promise<void> {
    await writeAtomicFile(this.peoplePath(), `${JSON.stringify(data, null, 2)}\n`)
  }

  public async readSecretaryThread(threadId: string): Promise<SecretaryThread | null> {
    return readJsonFile<SecretaryThread>(this.threadPath(threadId))
  }

  public async writeSecretaryThread(thread: SecretaryThread): Promise<void> {
    await writeAtomicFile(this.threadPath(thread.id), `${JSON.stringify(thread, null, 2)}\n`)
  }

  public async deleteSecretaryThread(threadId: string): Promise<void> {
    await rm(this.threadPath(threadId), { force: true })
  }

  public async listSecretaryThreads(): Promise<SecretaryThread[]> {
    const dir = this.threadsDir()
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw err
    }
    const threads: SecretaryThread[] = []
    for (const file of entries) {
      if (!file.endsWith('.json')) continue
      const thread = await readJsonFile<SecretaryThread>(path.join(dir, file)).catch(() => null)
      if (thread && typeof thread.id === 'string') threads.push(thread)
    }
    return threads.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  public async readMeeting(meetingId: string): Promise<Meeting | null> {
    return readJsonFile<Meeting>(this.meetingPath(meetingId))
  }

  public async writeMeeting(meeting: Meeting): Promise<void> {
    await writeAtomicFile(this.meetingPath(meeting.id), `${JSON.stringify(meeting, null, 2)}\n`)
  }

  public async listMeetingsWithStatus(): Promise<ListMeetingsResult> {
    const dir = this.meetingsDir()
    let entries: string[]
    try {
      entries = await readdir(dir)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return { meetings: [], incomplete: false }
      }
      return { meetings: [], incomplete: true }
    }
    const meetings: Meeting[] = []
    let incomplete = false
    for (const file of entries) {
      if (!file.endsWith('.json')) continue
      try {
        const parsed = await readJsonFile<unknown>(path.join(dir, file))
        if (isValidPersistedMeetingShape(parsed) && file === `${parsed.id}.json`) {
          meetings.push(parsed)
        } else {
          incomplete = true
        }
      } catch {
        incomplete = true
      }
    }
    meetings.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    return { meetings, incomplete }
  }

  public async listMeetings(): Promise<Meeting[]> {
    return (await this.listMeetingsWithStatus()).meetings
  }
}
