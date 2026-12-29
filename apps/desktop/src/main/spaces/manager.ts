import { uiError } from '../ui-error.js'
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { homedir } from 'node:os'
import { directoryExists, privateFile, readPrivate, assertProfile } from '../agents/orca-accounts/private-path.js'
import { writeAtomicFile } from '../company/store-base.js'
import { migrateLegacyFlatData } from './legacy-data.js'
import path from 'node:path'
import { DEFAULT_AGY_APP_DATA_DIR } from '@iipark/protocol'
import { getServerStorageKey } from '../../shared/enterprise-urls.js'
import type { SpaceKind, IIParkSpaceState } from '../../shared/types.js'

export const PERSONAL_SPACE_KEY = 'personal'
const SPACE_STATE_FILENAME = 'space-state.json'
const unsafeSpace = '无法确认空间目录归属，原数据已保留。请检查链接并使用独立的园区数据目录。'

type RuntimeAccounts = {
  employeeId: string | null
  codex: string | null
  antigravity: string | null
  localHomes?: Pick<SpacePaths, 'codexHomeDir' | 'agyGeminiDir' | 'agyAppDataDirName'>
}

function accountDirectory(id: string | null): string {
  return id ? createHash('sha256').update(id).digest('hex').slice(0, 24) : 'signed-out'
}

export interface SpacePaths {
  spaceKey: string
  kind: SpaceKind
  rootDir: string
  sharedRootDir: string
  projectsFile: string
  sessionsDir: string
  requirementNotesDir: string
  attachmentsDir: string
  scratchDir: string
  skillsDir: string
  agentRuntimeDir: string
  hasCodexIdentity: boolean
  codexHomeDir: string
  sharedCodexHomeDir: string
  agyGeminiDir: string
  sharedAgyGeminiDir: string
  agyAppDataDirName: string
}

interface PersistedSpaceState {
  preferredKind: SpaceKind
  dismissedMigrationSpaces: string[]
}

export interface EnterpriseSpaceContext {
  authenticated: boolean
  employeeId?: string | null
  serverUrl: string | null
  teamId: string | null
  teamName: string | null
  autoSwitchToEnterprise?: boolean
}

function sanitizeSegment(raw: string): string {
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '')
  return (cleaned || 'default').slice(0, 64)
}

export function buildEnterpriseSpaceKey(serverUrl: string, teamId: string, employeeId?: string | null): string {
  const normalizedServer = getServerStorageKey(serverUrl)
  const serverHash = createHash('sha256').update(normalizedServer).digest('hex').slice(0, 12)
  const team = sanitizeSegment(`${serverHash}_${sanitizeSegment(teamId)}`)
  return `enterprise/${team}${employeeId ? '/members/' + accountDirectory(employeeId) : ''}`
}

export function isEnterpriseSpaceKey(spaceKey: string | null | undefined): boolean {
  return typeof spaceKey === 'string' && spaceKey.startsWith('enterprise/') && spaceKey.length > 'enterprise/'.length
}

export function normalizeSpaceKey(spaceKey: string | null | undefined): string {
  if (!spaceKey || spaceKey === PERSONAL_SPACE_KEY) return PERSONAL_SPACE_KEY
  if (isEnterpriseSpaceKey(spaceKey)) {
    const [, team, group, member] = spaceKey.split('/')
    const suffix = group === 'members' && /^[a-f0-9]{24}$/.test(member ?? '') ? `/members/${member}` : ''
    return `enterprise/${sanitizeSegment(team ?? '')}${suffix}`
  }
  return PERSONAL_SPACE_KEY
}

interface VerifiedManagedHome {
  dev: number
  ino: number
}

function checkManagedHome(
  app: string,
  home: string,
  provider: 'codex' | 'antigravity',
  verifiedHomes: Map<string, VerifiedManagedHome>,
  verifiedProfiles: Set<string>
) {
  const profile = path.basename(path.dirname(home))
  if (profile !== 'signed-out' && !verifiedProfiles.has(profile)) {
    assertProfile(profile)
    verifiedProfiles.add(profile)
  }
  const leaf = provider === 'codex' ? '.codex' : '.gemini'
  if (home !== path.join(app, 'managed-accounts', provider, profile, leaf)) throw uiError('spaceUnsafe', new Error(unsafeSpace))
  const cached = verifiedHomes.get(home)
  if (cached) {
    const info = lstatSync(home, { throwIfNoEntry: false })
    if (info && info.isDirectory() && info.dev === cached.dev && info.ino === cached.ino) {
      return
    }
    verifiedHomes.delete(home)
  }
  if (directoryExists(home)) {
    const info = lstatSync(home, { throwIfNoEntry: false })
    if (info?.isDirectory()) {
      verifiedHomes.set(home, { dev: info.dev, ino: info.ino })
    }
  }
}

export class SpaceManager {
  private readonly userDataPath: string
  private readonly workspacesRoot: string
  private readonly stateFilePath: string
  private readonly verifiedManagedHomes = new Map<string, VerifiedManagedHome>()
  private readonly verifiedProfiles = new Set<string>()
  private initialized = false
  private initPromise: Promise<void> | null = null
  private contextQueue: Promise<unknown> = Promise.resolve()

  private preferredKind: SpaceKind = 'personal'
  private activeKind: SpaceKind = 'personal'
  private dismissedMigrationSpaces = new Set<string>()

  private enterpriseAvailable = false
  private enterpriseSpaceKey: string | null = null
  private enterpriseLabel: string | null = null
  private enterpriseServerUrl: string | null = null
  private enterpriseTeamId: string | null = null

  private readonly listeners = new Set<() => void>()

  constructor(
    userDataPath: string,
    private readonly runtimeAccounts?: () => RuntimeAccounts
  ) {
    this.userDataPath = path.resolve(userDataPath)
    if (this.userDataPath === path.parse(this.userDataPath).root || this.userDataPath === path.resolve(homedir()) ||
        this.userDataPath.split(path.sep).some(part => /^\.(codex|gemini|antigravity|claude|cursor|hermes|kimi|kiro)$/i.test(part))) {
      throw uiError('spaceUnsafe', new Error(unsafeSpace))
    }
    this.workspacesRoot = path.join(this.userDataPath, 'workspaces')
    this.stateFilePath = path.join(this.workspacesRoot, SPACE_STATE_FILENAME)
  }

  public getUserDataPath(): string {
    return this.userDataPath
  }

  public getWorkspacesRoot(): string {
    return this.workspacesRoot
  }

  private enqueueContext<T>(work: () => Promise<T>): Promise<T> {
    const next = this.contextQueue.then(work, work)
    this.contextQueue = next.then(() => undefined, () => undefined)
    return next
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch(err => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  private async doInit(): Promise<void> {
    const personal = await this.ensureSpaceDirs(PERSONAL_SPACE_KEY)
    await migrateLegacyFlatData(this.userDataPath, personal.rootDir)
    await this.loadState()
    this.initialized = true
  }

  private async loadState(): Promise<void> {
    try {
      const raw = readPrivate(this.stateFilePath) ?? 'null'
      const parsed = JSON.parse(raw) as Partial<PersistedSpaceState> | null
      if (parsed && typeof parsed === 'object') {
        if (parsed.preferredKind === 'personal' || parsed.preferredKind === 'enterprise') {
          this.preferredKind = parsed.preferredKind
        }
        if (Array.isArray(parsed.dismissedMigrationSpaces)) {
          this.dismissedMigrationSpaces = new Set(
            parsed.dismissedMigrationSpaces.filter((s): s is string => typeof s === 'string' && s.length > 0)
          )
        }
      }
    } catch {
      this.preferredKind = 'personal'
      this.dismissedMigrationSpaces = new Set()
    }
    this.activeKind =
      this.preferredKind === 'enterprise' && this.enterpriseAvailable ? 'enterprise' : 'personal'
  }

  private async saveState(): Promise<void> {
    const payload: PersistedSpaceState = {
      preferredKind: this.preferredKind,
      dismissedMigrationSpaces: Array.from(this.dismissedMigrationSpaces)
    }
    await writeAtomicFile(this.stateFilePath, `${JSON.stringify(payload, null, 2)}\n`, {
      rootDir: this.workspacesRoot
    })
  }

  public getPaths(
    spaceKey: string = this.getActiveSpaceKey(), codexAccountId?: string | null, agyAccountId?: string
  ): SpacePaths {
    const normalized = normalizeSpaceKey(spaceKey)
    const isEnterprise = isEnterpriseSpaceKey(normalized)
    const [, team, , employee] = normalized.split('/')
    const sharedRootDir = isEnterprise
      ? path.join(this.workspacesRoot, 'enterprise', team!)
      : path.join(this.workspacesRoot, 'personal')
    const accounts = this.runtimeAccounts?.()
    if (!isEnterprise && accounts?.localHomes) {
      checkManagedHome(this.userDataPath, accounts.localHomes.codexHomeDir, 'codex', this.verifiedManagedHomes, this.verifiedProfiles)
      checkManagedHome(this.userDataPath, accounts.localHomes.agyGeminiDir, 'antigravity', this.verifiedManagedHomes, this.verifiedProfiles)
    }
    const codexId = codexAccountId === undefined ? accounts?.codex ?? null : codexAccountId
    // The team owns the project list. Each employee's provider accounts own
    // their own native state. Never derive directory names from display names.
    // Capture ownership in the key. A delayed save must still go to its original
    // employee after another login. Old team-only sessions have no known owner.
    const member = isEnterprise ? employee ?? 'signed-out' : ''
    const rootDir = isEnterprise ? path.join(sharedRootDir, 'members', member) : sharedRootDir
    const agentRuntimeDir = path.join(sharedRootDir, 'agent-runtime', member)
    const codexRoot = path.join(agentRuntimeDir, 'codex-accounts', accountDirectory(codexId))
    const agyRoot = path.join(agentRuntimeDir, 'antigravity-accounts', accountDirectory(agyAccountId ?? accounts?.antigravity ?? null))
    return {
      spaceKey: normalized,
      kind: isEnterprise ? 'enterprise' : 'personal',
      rootDir,
      sharedRootDir,
      get projectsFile() {
        const file = path.join(sharedRootDir, 'projects.json')
        privateFile(file)
        return file
      },
      sessionsDir: path.join(rootDir, 'sessions'),
      requirementNotesDir: path.join(rootDir, 'requirement-notes'),
      attachmentsDir: path.join(rootDir, 'attachments'),
      scratchDir: path.join(rootDir, 'scratch'),
      skillsDir: path.join(sharedRootDir, 'skills', member),
      agentRuntimeDir,
      hasCodexIdentity: Boolean(codexId && (!isEnterprise || (employee && employee === accountDirectory(accounts?.employeeId ?? null)))),
      codexHomeDir: path.join(codexRoot, 'home'),
      sharedCodexHomeDir: path.join(codexRoot, 'shared-home'),
      agyGeminiDir: path.join(agyRoot, 'gemini'),
      sharedAgyGeminiDir: path.join(agyRoot, 'shared-gemini'),
      agyAppDataDirName: DEFAULT_AGY_APP_DATA_DIR,
      ...(!isEnterprise && accounts?.localHomes ? {
        ...accounts.localHomes,
        sharedCodexHomeDir: accounts.localHomes.codexHomeDir,
        sharedAgyGeminiDir: accounts.localHomes.agyGeminiDir
      } : {})
    }
  }

  public async ensureSpaceDirs(spaceKey: string): Promise<SpacePaths> {
    const paths = this.getPaths(spaceKey)
    for (const dir of [
      paths.rootDir, paths.sessionsDir, paths.requirementNotesDir, paths.attachmentsDir,
      paths.scratchDir, paths.skillsDir, path.join(paths.codexHomeDir, 'skills'),
      path.join(paths.agyGeminiDir, 'config', 'skills')
    ]) {
      directoryExists(dir, true)
    }
    return paths
  }

  public getActiveKind(): SpaceKind {
    if (this.activeKind === 'enterprise' && this.enterpriseAvailable && this.enterpriseSpaceKey) {
      return 'enterprise'
    }
    return 'personal'
  }

  public getActiveSpaceKey(): string {
    if (this.getActiveKind() === 'enterprise' && this.enterpriseSpaceKey) {
      return this.enterpriseSpaceKey
    }
    return PERSONAL_SPACE_KEY
  }

  public getEnterpriseSpaceKey(): string | null {
    return this.enterpriseAvailable ? this.enterpriseSpaceKey : null
  }

  public isEnterpriseAvailable(): boolean {
    return Boolean(this.enterpriseAvailable && this.enterpriseSpaceKey)
  }

  public isCurrentEnterpriseSpace(spaceKey: string | null | undefined): boolean {
    if (!this.enterpriseAvailable || !this.enterpriseSpaceKey || !spaceKey ||
        normalizeSpaceKey(spaceKey) !== this.enterpriseSpaceKey) return false
    // Restoring a saved team lets the project list load before /auth/me. User
    // data stays unavailable until we know which employee owns this login.
    if (!this.runtimeAccounts) return true
    const employeeId = this.runtimeAccounts().employeeId
    return Boolean(employeeId && this.enterpriseSpaceKey.endsWith('/members/' + accountDirectory(employeeId)))
  }

  public syncEnterpriseContext(ctx: EnterpriseSpaceContext): Promise<{
    changed: boolean
    previousEnterpriseSpaceKey: string | null
  }> {
    return this.enqueueContext(async () => {
      await this.init()
      const prevActiveKey = this.getActiveSpaceKey()
      const prevEnterpriseKey = this.enterpriseSpaceKey

      if (ctx.authenticated && ctx.serverUrl && ctx.teamId) {
        const employeeId = ctx.employeeId === undefined ? this.runtimeAccounts?.().employeeId : ctx.employeeId
        const nextEnterpriseKey = buildEnterpriseSpaceKey(ctx.serverUrl, ctx.teamId, employeeId)
        await this.ensureSpaceDirs(nextEnterpriseKey)
        this.enterpriseAvailable = true
        this.enterpriseSpaceKey = nextEnterpriseKey
        this.enterpriseLabel = ctx.teamName?.trim() || null
        this.enterpriseServerUrl = ctx.serverUrl
        this.enterpriseTeamId = ctx.teamId

        if (ctx.autoSwitchToEnterprise || this.preferredKind === 'enterprise') {
          this.activeKind = 'enterprise'
          if (ctx.autoSwitchToEnterprise) {
            this.preferredKind = 'enterprise'
            await this.saveState().catch(() => undefined)
          }
        }
      } else {
        this.enterpriseAvailable = false
        this.enterpriseSpaceKey = null
        this.enterpriseLabel = null
        this.enterpriseServerUrl = null
        this.enterpriseTeamId = null
        this.activeKind = 'personal'
      }

      const changed =
        prevActiveKey !== this.getActiveSpaceKey() || prevEnterpriseKey !== this.enterpriseSpaceKey
      if (changed) {
        this.emitChange()
      }
      return { changed, previousEnterpriseSpaceKey: prevEnterpriseKey }
    })
  }

  public switchSpace(kind: SpaceKind): Promise<boolean> {
    return this.enqueueContext(async () => {
      await this.init()
      if (kind === 'enterprise' && (!this.enterpriseAvailable || !this.enterpriseSpaceKey)) {
        return false
      }
      const prev = this.getActiveKind()
      this.activeKind = kind
      this.preferredKind = kind
      await this.saveState().catch(() => undefined)
      if (prev !== kind) {
        this.emitChange()
        return true
      }
      return false
    })
  }

  public markMigrationPromptHandled(enterpriseSpaceKey?: string | null): Promise<void> {
    return this.enqueueContext(async () => {
      await this.init()
      const targetKey = enterpriseSpaceKey || this.enterpriseSpaceKey
      if (!targetKey) return
      if (!this.dismissedMigrationSpaces.has(targetKey)) {
        this.dismissedMigrationSpaces.add(targetKey)
        await this.saveState().catch(() => undefined)
        this.emitChange()
      }
    })
  }

  public getStateSnapshot(counts: {
    personalProjectCount: number
    personalSessionCount: number
  }): IIParkSpaceState {
    const activeKey = this.getActiveSpaceKey()
    const paths = this.getPaths(activeKey)
    const hasPersonalData = counts.personalProjectCount > 0 || counts.personalSessionCount > 0
    const needsMigrationPrompt = Boolean(
      this.enterpriseAvailable &&
        this.enterpriseSpaceKey &&
        this.isCurrentEnterpriseSpace(this.enterpriseSpaceKey) &&
        hasPersonalData &&
        !this.dismissedMigrationSpaces.has(this.enterpriseSpaceKey)
    )
    return {
      activeKind: this.getActiveKind(),
      activeSpaceKey: activeKey,
      workspaceRoot: paths.sharedRootDir,
      codexHomeDir: paths.codexHomeDir,
      agyGeminiDir: paths.agyGeminiDir,
      skillsDir: paths.skillsDir,
      enterpriseAvailable: this.enterpriseAvailable,
      enterpriseSpaceKey: this.enterpriseSpaceKey,
      enterpriseLabel: this.enterpriseLabel,
      enterpriseServerUrl: this.enterpriseServerUrl,
      enterpriseTeamId: this.enterpriseTeamId,
      needsMigrationPrompt,
      personalProjectCount: counts.personalProjectCount,
      personalSessionCount: counts.personalSessionCount
    }
  }

  public onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // ignore listener errors
      }
    }
  }
}
