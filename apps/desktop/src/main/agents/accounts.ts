// Private host profiles adapted from Orca 1.4.321's account registration,
// reauthentication staging and selection. This application never owns a
// System default lane, shared history mirror or imported login.
import { randomUUID } from 'node:crypto'
import { access, mkdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { constants, lstatSync, readdirSync, readlinkSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { AGENT_KINDS, agentName, isCustomAgentKind } from '@iipark/protocol'
import { z } from 'zod'
import { AGENT_BINARIES, hasManagedAccounts, KEY_PROVIDERS, usesProviderKey } from '../../shared/agents.js'
import { agentExecutable, cliAccountEnv, CURSOR_AUTH_FILE } from './agent-environment.js'
import { assertProfile, checkDatabase, checkStagingTree, directoryExists, privateFile, readPrivate, unsafeAccount } from './orca-accounts/private-path.js'
import { probeCliAccount } from './cli-accounts.js'
import { AccountLogin, AGY_APP_DIR, checkIsolation, type LoginOptions } from './orca-accounts/login.js'
import { readScopedLogin, removeClaudeProfileLogin, reauthorizeClaude } from './orca-accounts/claude-profile.js'
import { verifyOpenCodeLogin, editOpenCodeLogin } from './orca-accounts/opencode.js'
import type {
  AgentKind,
  AddAgentAccountInput,
  AgentAccountAuthKind,
  AgentAccountItem,
  AgentAccountLoginStartResult,
  AgentAccountMutationResult,
  AgentAccountsState,
  AgentProvider,
  AppSettings,
  CancelAgentAccountLoginInput,
  LogoutAgentAccountInput,
  FinishAgentAccountLoginInput,
  ListAgentAccountsOptions,
  ReauthenticateAgentAccountInput,
  RemoveAgentAccountInput,
  RenameAgentAccountInput,
  SelectAgentAccountInput,
} from '../../shared/types.js'
import { tMain } from '../i18n.js'
import { getNotice, uiFailure } from '../ui-error.js'
import { fetchGoogleUserInfo, parseAgyCredential } from './agy-credentials.js'
import { decodeJwtPayload } from './quota.js'

const MAX_DISPLAY_NAME_LENGTH = 120

export interface ParsedCodexIdentity {
  hasAuth: boolean
  authKind: AgentAccountAuthKind
  email: string | null
  planType: string | null
  workspaceLabel: string | null
  providerAccountId: string | null
  providerUserId?: string | null
  needsSignIn: boolean
}

export interface AgentAccountManagerOptions {
  userDataPath: string
  getSettings: () => AppSettings
  resolveDetectedBinary?: (kind: AgentProvider) => string | null
  refreshForLogin?: (kind: AgentProvider) => Promise<void>
  fetchImpl?: typeof fetch
  now?: () => number
  onAccountSwitched?: (provider: AgentProvider) => void | Promise<void>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

export function normalizeDisplayName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`Account name can be at most ${MAX_DISPLAY_NAME_LENGTH} characters.`)
  }
  return trimmed
}

function formatPlanType(raw: string | null): string | null {
  if (!raw) return null
  const lower = raw.trim().toLowerCase()
  if (!lower) return null
  switch (lower) {
    case 'plus':
      return 'Plus'
    case 'pro':
      return 'Pro'
    case 'prolite':
    case 'pro_lite':
      return 'Pro Lite'
    case 'team':
      return 'Team'
    case 'enterprise':
      return 'Enterprise'
    case 'free':
      return 'Free'
    case 'edu':
      return 'Edu'
    default:
      return raw.trim()
  }
}

export function parseCodexAuthIdentityFromJson(raw: unknown): ParsedCodexIdentity {
  if (!isRecord(raw) || Object.keys(raw).length === 0) {
    return {
      hasAuth: false,
      authKind: 'unknown',
      email: null,
      planType: null,
      workspaceLabel: null,
      providerAccountId: null,
      needsSignIn: true
    }
  }

  const tokens = isRecord(raw.tokens) ? raw.tokens : null
  const accessToken =
    asNonEmptyString(tokens?.access_token) ??
    asNonEmptyString(tokens?.accessToken) ??
    asNonEmptyString(raw.access_token)
  const idToken =
    asNonEmptyString(tokens?.id_token) ??
    asNonEmptyString(tokens?.idToken) ??
    asNonEmptyString(raw.id_token)
  const refreshToken =
    asNonEmptyString(tokens?.refresh_token) ??
    asNonEmptyString(tokens?.refreshToken) ??
    asNonEmptyString(raw.refresh_token)
  const apiKey =
    asNonEmptyString(raw.OPENAI_API_KEY) ??
    asNonEmptyString(raw.openai_api_key) ??
    asNonEmptyString(raw.apiKey)
  const authMode = (asNonEmptyString(raw.auth_mode) ?? asNonEmptyString(raw.authMode) ?? '').toLowerCase()

  if (authMode === 'apikey' || authMode === 'api_key' || (!accessToken && apiKey)) {
    return {
      hasAuth: Boolean(apiKey),
      authKind: 'api-key',
      email: null,
      planType: 'API Key',
      workspaceLabel: null,
      providerAccountId: null,
      needsSignIn: !apiKey
    }
  }

  if (accessToken || idToken || refreshToken) {
    const idPayload = idToken ? decodeJwtPayload(idToken) : null
    const accessPayload = accessToken ? decodeJwtPayload(accessToken) : null

    const idProfile = isRecord(idPayload?.['https://api.openai.com/profile'])
      ? (idPayload['https://api.openai.com/profile'] as Record<string, unknown>)
      : null
    const accessProfile = isRecord(accessPayload?.['https://api.openai.com/profile'])
      ? (accessPayload['https://api.openai.com/profile'] as Record<string, unknown>)
      : null
    const idAuth = isRecord(idPayload?.['https://api.openai.com/auth'])
      ? (idPayload['https://api.openai.com/auth'] as Record<string, unknown>)
      : null
    const accessAuth = isRecord(accessPayload?.['https://api.openai.com/auth'])
      ? (accessPayload['https://api.openai.com/auth'] as Record<string, unknown>)
      : null

    const email =
      asNonEmptyString(raw.email) ??
      asNonEmptyString(idPayload?.email) ??
      asNonEmptyString(idProfile?.email) ??
      asNonEmptyString(accessPayload?.email) ??
      asNonEmptyString(accessProfile?.email)

    const providerAccountId =
      asNonEmptyString(tokens?.account_id) ??
      asNonEmptyString(tokens?.accountId) ??
      asNonEmptyString(raw.account_id) ??
      asNonEmptyString(idAuth?.chatgpt_account_id) ??
      asNonEmptyString(accessAuth?.chatgpt_account_id)
    const providerUserId =
      asNonEmptyString(idAuth?.chatgpt_user_id) ?? asNonEmptyString(idAuth?.user_id) ??
      asNonEmptyString(accessAuth?.chatgpt_user_id) ?? asNonEmptyString(accessAuth?.user_id)

    const rawPlan =
      asNonEmptyString(idAuth?.chatgpt_plan_type) ??
      asNonEmptyString(accessAuth?.chatgpt_plan_type)
    const planType = formatPlanType(rawPlan)

    let workspaceLabel: string | null =
      asNonEmptyString(idAuth?.organization_name) ??
      asNonEmptyString(accessAuth?.organization_name) ??
      asNonEmptyString(idAuth?.org_title) ??
      asNonEmptyString(accessAuth?.org_title)

    if (!workspaceLabel && Array.isArray(idAuth?.organizations) && idAuth.organizations.length > 0) {
      const orgs = idAuth.organizations.filter(isRecord)
      const matchedOrg =
        (providerAccountId
          ? orgs.find((o) => asNonEmptyString(o.id) === providerAccountId)
          : null) ?? orgs.find((o) => o.is_default === true)
      const title = matchedOrg ? asNonEmptyString(matchedOrg.title) : null
      if (title && title.toLowerCase() !== 'personal') {
        workspaceLabel = title
      }
    }

    const hasUsableTokens = Boolean(accessToken && (idToken || refreshToken || email))
    return {
      hasAuth: hasUsableTokens,
      authKind: 'oauth',
      email,
      planType,
      workspaceLabel,
      providerAccountId,
      providerUserId,
      needsSignIn: !hasUsableTokens
    }
  }

  return {
    hasAuth: false,
    authKind: 'unknown',
    email: null,
    planType: null,
    workspaceLabel: null,
    providerAccountId: null,
    needsSignIn: true
  }
}

async function readCodexIdentityFromAuthFile(authFilePath: string): Promise<ParsedCodexIdentity> {
  try {
    const raw = readPrivate(authFilePath) ?? ''
    const parsed = JSON.parse(raw) as unknown
    return parseCodexAuthIdentityFromJson(parsed)
  } catch {
    return {
      hasAuth: false,
      authKind: 'unknown',
      email: null,
      planType: null,
      workspaceLabel: null,
      providerAccountId: null,
      needsSignIn: true
    }
  }
}

function buildAccountLabels(params: {
  displayName: string | null
  email: string | null
  workspaceLabel?: string | null
  planType?: string | null
  fallback: string
}): { label: string; secondaryLabel: string | null } {
  const name = params.displayName?.trim() || null
  const email = params.email?.trim() || null
  const label = name || email || params.fallback
  const details: string[] = []
  if (name && email && name.toLowerCase() !== email.toLowerCase()) {
    details.push(email)
  }
  if (params.workspaceLabel?.trim()) {
    details.push(params.workspaceLabel.trim())
  }
  if (params.planType?.trim() && params.planType.trim() !== label) {
    details.push(params.planType.trim())
  }
  return {
    label,
    secondaryLabel: details.length > 0 ? details.join(' · ') : null
  }
}

// Browser credentials remain in the selected CLI profile. Tokens for CLIs that
// require an explicit key are sealed by the OS and never part of a snapshot.
const accountSchema = z.object({
  id: z.string().uuid(),
  profileId: z.string().uuid(),
  displayName: z.string().nullable(),
  email: z.string().nullable(),
  planType: z.string().nullable(),
  workspaceLabel: z.string().nullable(),
  providerAccountId: z.string().nullable(),
  providerUserId: z.string().nullable(),
  authKind: z.enum(['oauth', 'api-key', 'unknown']),
  sealedKey: z.string().optional(),
  createdAt: z.number(),
  updatedAt: z.number(),
  lastAuthenticatedAt: z.number().nullable(),
  loginProvider: z.string().optional(),
  loginMethod: z.string().optional()
})
const storeSchema = z.object({ activeAccountId: z.string().uuid().nullable(), accounts: z.array(accountSchema) }).refine(store =>
  new Set(store.accounts.map(a => a.id.toLowerCase())).size === store.accounts.length &&
  new Set(store.accounts.map(a => a.profileId.toLowerCase())).size === store.accounts.length &&
  (store.activeAccountId === null || store.accounts.some(a => a.id === store.activeAccountId)))
type Account = z.infer<typeof accountSchema>
type Store = z.infer<typeof storeSchema>
type Identity = Pick<Account, 'email' | 'planType' | 'workspaceLabel' | 'providerAccountId' | 'providerUserId' | 'authKind'>

async function keyStorage() {
  const { safeStorage } = await import('electron')
  if (!await safeStorage?.isAsyncEncryptionAvailable() ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('系统安全存储不可用，无法保存园区密钥。')
  }
  return safeStorage
}

function withProviderKey(provider: keyof typeof KEY_PROVIDERS, env: Record<string, string>, key: string, region?: string): Record<string, string> {
  return {
    ...env,
    [KEY_PROVIDERS[provider].variable]: key,
    ...(provider === 'workbuddy' && region === 'internal' ? { CODEBUDDY_INTERNET_ENVIRONMENT: 'internal' } : {})
  }
}

function sameIdentity(left: Identity, right: Identity) {
  // A workspace can be shared by multiple people, and a person can be
  // signed into several organizations. Require agreement on both axes.
  if (left.providerAccountId !== right.providerAccountId) return false
  if (left.providerUserId && right.providerUserId) return left.providerUserId === right.providerUserId
  if (left.email || right.email) return left.email?.toLowerCase() === right.email?.toLowerCase()
  return false
}

function privateDirectory(dir: string) {
  directoryExists(dir, true)
}

async function writePrivateFile(file: string, data: string) {
  privateFile(file)
  const tmp = file + '.' + randomUUID() + '.tmp'
  await writeFile(tmp, data, { flag: 'wx', mode: 0o600 })
  try {
    privateFile(file)
    if (!privateFile(tmp)) throw new Error(unsafeAccount)
    await rename(tmp, file)
  } finally {
    if (privateFile(tmp)) await rm(tmp)
  }
}

function loginFile(provider: AgentProvider, env: Record<string, string>) {
  if (provider === 'codex') return path.join(env.CODEX_HOME!, 'auth.json')
  if (provider === 'antigravity') return path.join(env.GEMINI_HOME!, AGY_APP_DIR, 'antigravity-oauth-token')
  if (provider === 'opencode') return path.join(env.XDG_DATA_HOME!, 'opencode', 'opencode.db')
  if (provider === 'cursor') return path.join(env.HOME!, CURSOR_AUTH_FILE)
  if (provider === 'hermes') return path.join(env.HERMES_HOME!, 'auth.json')
  if (provider === 'kimi') return path.join(env.KIMI_CODE_HOME!, 'credentials', 'kimi-code.json')
  return null
}

// Codex exits directly after device login, leaving temporary executable aliases.
// Only unlink those aliases inside the completed login's own scratch directory.
function removeCodexLoginAliases(home: string) {
  if (process.platform !== 'darwin' && process.platform !== 'linux') return
  const root = path.join(home, '.codex', 'tmp', process.platform === 'darwin' ? 'arg0-macos' : 'arg0-linux')
  if (!directoryExists(root)) return
  const aliases = ['apply_patch', 'applypatch']
  if (process.platform === 'linux') aliases.push('codex-linux-sandbox')
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith('codex-arg0')) continue
    const dir = path.join(root, entry.name)
    if (!privateFile(path.join(dir, '.lock'))) continue
    for (const name of aliases) {
      const file = path.join(dir, name)
      if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(file)
    }
  }
}

// Qoder status creates logs/latest -> runs/<run id>. Only remove a relative
// link to a real log directory inside this profile, without following the link.
function removeQoderLogLink(home: string) {
  const logs = path.join(home, '.qoder', 'logs')
  const runs = path.join(logs, 'runs')
  const latest = path.join(logs, 'latest')
  if (!directoryExists(runs) || !lstatSync(latest, { throwIfNoEntry: false })?.isSymbolicLink()) return
  const target = readlinkSync(latest)
  const local = readdirSync(runs, { withFileTypes: true }).some(entry =>
    entry.isDirectory() && target === path.join('runs', entry.name))
  if (local) unlinkSync(latest)
}

function message(error: unknown) {
  return error instanceof Error ? error.message : '账号操作失败。'
}

// Keep diagnostics and their optional display identity together. Refresh or
// replacement must never leave a previous notice attached to a new failure.
type AccountIssue = { message: string; notice?: ReturnType<typeof getNotice> }
const unsafeProfile: AccountIssue = { message: unsafeAccount, notice: { key: 'accountOwnership' } }

export class AgentAccountManager {
  private readonly root: string
  private readonly now: () => number
  private readonly stores = new Map<AgentProvider, Store>()
  private readonly pending = new Map<AgentProvider, AccountLogin>()
  private readonly listeners = new Set<(state: AgentAccountsState) => void>()
  private readonly tails = new Map<AgentProvider, Promise<void>>()
  private readonly accountSources = new Map<AgentProvider, string | null>()
  private readonly loadErrors = new Map<AgentKind, AccountIssue>()
  private readonly isolationErrors = new Map<AgentProvider, AccountIssue>()
  private readonly activeKeys = new Map<AgentProvider, string>()
  private readonly staging = new Map<string, { dev: number; ino: number }>()
  private loading?: Promise<void>
  private disposed = false

  constructor(private readonly options: AgentAccountManagerOptions) {
    if (!path.isAbsolute(options.userDataPath) || options.userDataPath.split(path.sep).includes('..')) throw new Error(unsafeAccount)
    this.root = path.resolve(options.userDataPath, 'managed-accounts')
    this.now = options.now ?? Date.now
  }

  init() {
    return this.loading ??= this.load()
  }

  private async load() {
    privateDirectory(this.root)
    const providers: AgentKind[] = [...AGENT_KINDS, ...Object.keys(this.options.getSettings().customAcpAgents ?? {}).filter(isCustomAgentKind)]
    await Promise.all(providers.map(async provider => {
      let store: Store = { activeAccountId: null, accounts: [] }
      try {
        privateDirectory(this.directory(provider))
        await this.prepareHome(provider, 'signed-out')
        if (!hasManagedAccounts(provider)) return
        const text = await this.accountSource(provider)
        if (text !== null) store = storeSchema.parse(JSON.parse(text))
        this.accountSources.set(provider, text)
      } catch {
        if (!hasManagedAccounts(provider)) {
          this.loadErrors.set(provider, unsafeProfile)
          return
        }
        this.recordFileError(provider)
      }
      if (!hasManagedAccounts(provider)) return
      for (const account of store.accounts) {
        try {
          if (directoryExists(this.directory(provider, account.profileId))) await this.prepareHome(provider, account.profileId)
        } catch {
          // Keep the original entry and files. Other profiles remain usable.
          this.isolationErrors.set(provider, unsafeProfile)
        }
      }
      if (!store.accounts.some(a => a.id === store.activeAccountId && this.available(provider, a))) {
        store.activeAccountId = null
      }
      if (usesProviderKey(provider) && store.activeAccountId) {
        try {
          const account = store.accounts.find(a => a.id === store.activeAccountId)!
          this.activeKeys.set(provider, await this.openKey(provider, account))
        } catch {
          // Keep the profile available for manual selection if the OS is locked.
          store.activeAccountId = null
        }
      }
      this.stores.set(provider, store)
    }))
  }

  private directory(provider: AgentKind, profileId?: string) {
    if (!hasManagedAccounts(provider) && !isCustomAgentKind(provider)) throw new Error('未知代理。')
    if (profileId !== undefined && profileId !== 'signed-out') assertProfile(profileId)
    return path.join(this.root, provider, profileId ?? '')
  }

  private storePath(provider: AgentProvider) {
    return path.join(this.directory(provider), 'accounts.json')
  }

  private async accountSource(provider: AgentProvider): Promise<string | null> {
    return readPrivate(this.storePath(provider))
  }

  private recordFileError(provider: AgentProvider) {
    const message = `${agentName(provider)} 的账号记录无法读取或已在外部更改。原文件已保留，请检查后重启园区或在独立目录重新授权。`
    this.loadErrors.set(provider, { message, notice: { key: 'accountRecords', value: agentName(provider) } })
    return message
  }

  private profileEnv(provider: AgentKind, profileId: string) {
    const home = this.directory(provider, profileId)
    const env = cliAccountEnv(provider, home, this.options.getSettings().agentExtraEnv)
    if (!directoryExists(home)) return env
    for (const [key, dir] of Object.entries(env)) {
      if (/(_HOME|_DIR|^APPDATA|^LOCALAPPDATA|^TMPDIR)$/.test(key) && dir.startsWith(home + path.sep)) directoryExists(dir)
    }
    if (hasManagedAccounts(provider)) {
      const file = loginFile(provider, env)
      if (file && provider === 'opencode') checkDatabase(file)
      else if (file) privateFile(file)
    }
    const files: Partial<Record<AgentKind, string[]>> = {
      claude: ['.claude/.credentials.json', '.claude/.claude.json', '.claude.json', '.claude/settings.json'],
      antigravity: ['.gemini/antigravity-cli/settings.json', '.gemini/config/mcp_config.json'],
      codex: ['.codex/history.jsonl', '.codex/session_index.jsonl'],
      opencode: ['.config/opencode/opencode.json', '.config/opencode/opencode.jsonc', '.local/share/opencode/auth.json'],
      hermes: ['.hermes/config.yaml'], cursor: ['.cursor/cli-config.json'], kimi: ['.kimi-code/config.toml']
    }
    for (const name of files[provider] ?? []) privateFile(path.join(home, name))
    if (provider === 'codex') {
      const config = readPrivate(path.join(env.CODEX_HOME!, 'config.toml'))
      // CLI launches also pin file storage with -c. Never rewrite an existing config.
      if (config?.split(/\r?\n/).some(line => /^\s*["']?cli_auth_credentials_store["']?\s*=/.test(line) &&
          !/^\s*["']?cli_auth_credentials_store["']?\s*=\s*(?:"file"|'file')\s*(?:#.*)?$/.test(line))) {
        throw new Error(unsafeAccount)
      }
    }
    return env
  }

  private async prepareHome(provider: AgentKind, profileId: string) {
    const env = this.profileEnv(provider, profileId)
    privateDirectory(env.HOME!)
    if (provider === 'codex') {
      privateDirectory(env.CODEX_HOME!)
      const config = path.join(env.CODEX_HOME!, 'config.toml')
      if (!privateFile(config)) await writeFile(config, 'cli_auth_credentials_store = "file"\n', { mode: 0o600, flag: 'wx' })
    } else if (provider === 'antigravity') {
      privateDirectory(path.join(env.GEMINI_HOME!, AGY_APP_DIR))
    } else if (provider === 'claude') {
      privateDirectory(env.CLAUDE_CONFIG_DIR!)
    }
    return env
  }

  private store(provider: AgentProvider): Store {
    const store = this.stores.get(provider)
    if (!store) throw new Error('代理账号尚未就绪。')
    return store
  }

  private find(provider: AgentProvider, id: string) {
    const account = this.store(provider).accounts.find(a => a.id === id)
    if (!account) throw new Error(tMain('accounts.error.notFound'))
    return account
  }

  private active(provider: AgentKind) {
    if (!hasManagedAccounts(provider) || this.loadErrors.has(provider)) return
    const store = this.stores.get(provider)
    return store?.accounts.find(a => a.id === store.activeAccountId)
  }

  getAgentHomeDirSync(provider: AgentKind) {
    return this.getAgentEnv(provider).HOME!
  }

  getVersionProbeEnv(provider: AgentKind) {
    return this.profileEnv(provider, 'signed-out')
  }

  getAgentEnv(provider: AgentKind) {
    const account = this.active(provider)
    if (hasManagedAccounts(provider) && this.accountSources.has(provider) &&
        readPrivate(this.storePath(provider)) !== this.accountSources.get(provider)) {
      throw new Error(this.recordFileError(provider))
    }
    const env = this.profileEnv(provider, account?.profileId ?? 'signed-out')
    if (account && hasManagedAccounts(provider)) {
      const file = loginFile(provider, env)
      if (!directoryExists(env.HOME) || (file && !privateFile(file))) throw new Error(unsafeAccount)
    }
    return env
  }

  getLoadError(provider: AgentKind): string | undefined {
    return this.loadErrors.get(provider)?.message
  }

  canRun(provider: AgentKind) {
    if (this.disposed || this.loadErrors.has(provider)) return false
    if (!hasManagedAccounts(provider)) return isCustomAgentKind(provider) && !!this.options.getSettings().customAcpAgents?.[provider]
    const account = this.active(provider)
    return !!account && this.available(provider, account) && (!usesProviderKey(provider) || this.activeKeys.has(provider))
  }

  getLaunchEnv(provider: AgentKind) {
    if (!this.canRun(provider)) {
      if (hasManagedAccounts(provider) && (this.active(provider) || this.isolationErrors.get(provider)?.message === unsafeAccount)) {
        throw new Error(unsafeAccount)
      }
      throw new Error(this.getLoadError(provider) ?? `请先在园区设置中登录 ${agentName(provider)} 账号。`)
    }
    const env = this.getAgentEnv(provider)
    return usesProviderKey(provider)
      ? withProviderKey(provider, env, this.activeKeys.get(provider)!, this.active(provider)?.loginProvider)
      : env
  }

  private async openKey(provider: AgentProvider, account: Account): Promise<string> {
    try {
      const storage = await keyStorage()
      const { result } = await storage.decryptStringAsync(Buffer.from(account.sealedKey!, 'base64'))
      const secret = JSON.parse(result)
      if (secret.provider === provider && secret.profile === account.profileId && secret.region === account.loginProvider &&
          typeof secret.key === 'string' && secret.key.length) return secret.key
    } catch {
      // Never include platform diagnostics or private material in IPC errors.
    }
    throw new Error('无法解锁该账号的园区密钥，请检查系统安全存储或重新授权。')
  }

  getActiveCodexCliHomeDirSync() { return this.getAgentEnv('codex').CODEX_HOME! }
  getActiveCodexAuthSourcePathSync() {
    return this.active('codex') ? path.join(this.getActiveCodexCliHomeDirSync(), 'auth.json') : null
  }
  getActiveAgyIsolationSync() {
    return { agyGeminiDir: this.getAgentEnv('antigravity').GEMINI_HOME!, agyAppDataDirName: AGY_APP_DIR }
  }
  getActiveAccountIdSync(provider: AgentProvider) { return this.active(provider)?.id ?? null }
  getActiveCodexAccountIdSync() { return this.getActiveAccountIdSync('codex') }
  getActiveAgyAccountIdSync() { return this.getActiveAccountIdSync('antigravity') }
  accountKey(provider: AgentProvider) {
    const selected = this.active(provider)
    return selected ? `managed:${selected.id}#${selected.lastAuthenticatedAt}` : 'signed-out'
  }
  getActiveCodexAccountKeySync() { return this.accountKey('codex') }
  getActiveAgyAccountKeySync() { return this.accountKey('antigravity') }
  getActiveAccountLabelSync(provider: AgentProvider) {
    const account = this.active(provider)
    return account ? this.item(provider, account).label : null
  }
  hasPendingLogin(provider: AgentProvider) { return this.pending.has(provider) }
  useAgyFileStorage() { return true }

  private available(provider: AgentProvider, account: Account) {
    try {
      const env = this.profileEnv(provider, account.profileId)
      if (account.lastAuthenticatedAt === null || !directoryExists(env.HOME)) return false
      if (usesProviderKey(provider)) return !!account.sealedKey
      const file = loginFile(provider, env)
      return file ? !!privateFile(file) : directoryExists(env.CLAUDE_CONFIG_DIR!)
    } catch { return false }
  }

  private item(provider: AgentProvider, account: Account): AgentAccountItem {
    const { profileId, providerUserId, loginMethod, loginProvider, sealedKey, ...row } = account
    const fallback = provider === 'workbuddy' ? `WorkBuddy · ${loginProvider === 'internal' ? '中国版' : '国际版'}` : loginProvider || agentName(provider)
    const labels = buildAccountLabels({ ...row, fallback })
    return { ...row, ...labels, provider, active: account.id === this.getActiveAccountIdSync(provider),
      needsSignIn: !this.available(provider, account), canReauthenticate: !!(providerUserId || account.email) }
  }

  private snapshot(): AgentAccountsState {
    const providers = {} as AgentAccountsState['providers']
    const updatedAt = this.now()
    for (const provider of AGENT_KINDS) {
      const store = this.store(provider)
      const load = this.loadErrors.get(provider)
      const loadError = load?.message
      const issue = load ?? this.isolationErrors.get(provider)
      const unsupported = issue?.message ?? null
      const notice = issue?.notice && uiFailure(issue.notice.key, issue.notice.value).mainNotice
      const login = this.pending.get(provider)
      providers[provider] = {
        provider, supported: !unsupported, unsupportedReason: unsupported, loadError, activeAccountId: loadError ? null : store.activeAccountId,
        ...(notice && { unsupportedReasonNotice: notice }),
        ...(load && notice && { loadErrorNotice: notice }),
        accounts: store.accounts.map(a => this.item(provider, a)), unsavedNativeAccount: null,
        pendingLogin: login ? { ...login.status } : null, updatedAt
      }
    }
    return { providers, updatedAt }
  }

  async listAccounts(options: ListAgentAccountsOptions = {}) {
    await this.init()
    if (options.refresh) {
      const providers = options.provider ? [options.provider] : [...this.stores.keys()]
      await Promise.all(providers.map(async provider => {
        try {
          await this.serialize(provider, async () => { this.isolationErrors.delete(provider) })
        } catch (error) {
          // Report file errors per provider so the other accounts remain usable.
          if (!this.getLoadError(provider)) throw error
        }
      }))
    }
    return this.snapshot()
  }

  subscribe(listener: (state: AgentAccountsState) => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() {
    if (this.disposed) return
    const state = this.snapshot()
    for (const listener of this.listeners) {
      try { listener(state) } catch { /* A closed renderer does not roll back a committed selection. */ }
    }
  }

  private async serialize<T>(provider: AgentProvider, work: () => Promise<T>): Promise<T> {
    await this.init()
    const start = this.tails.get(provider) ?? Promise.resolve()
    const result = start.then(async () => {
      if (this.disposed || !hasManagedAccounts(provider)) throw new Error('代理不可用。')
      const error = this.getLoadError(provider)
      if (error) throw new Error(error)
      // Check before touching a profile, including reauthorization and removal.
      const source = await this.accountSource(provider).catch(() => undefined)
      if (source !== this.accountSources.get(provider)) {
        const message = this.recordFileError(provider)
        this.emit()
        throw new Error(message)
      }
      return work()
    })
    this.tails.set(provider, result.then(() => {}, () => {}))
    return result
  }

  private async save(provider: AgentProvider, next: Store, reauthorizedId?: string) {
    const switched = this.store(provider).activeAccountId !== next.activeAccountId ||
      (reauthorizedId !== undefined && reauthorizedId === next.activeAccountId)
    const selected = switched && usesProviderKey(provider) && next.accounts.find(a => a.id === next.activeAccountId)
    const key = selected ? await this.openKey(provider, selected) : null
    const data = JSON.stringify(next, null, 2)
    if (await this.accountSource(provider) !== this.accountSources.get(provider)) throw new Error(this.recordFileError(provider))
    await writePrivateFile(this.storePath(provider), data)
    this.accountSources.set(provider, data)
    this.stores.set(provider, next)
    if (switched) {
      if (key) this.activeKeys.set(provider, key)
      else this.activeKeys.delete(provider)
      try { await this.options.onAccountSwitched?.(provider) } catch { /* Account state was already committed. */ }
    }
    return switched
  }

  private async mutate(provider: AgentProvider,
    work: () => Promise<Partial<AgentAccountMutationResult>>,
    onFailure?: (error: unknown) => void): Promise<AgentAccountMutationResult> {
    try {
      return await this.serialize(provider, async () => {
        const result = await work()
        this.emit()
        return { ok: true, state: this.snapshot(), ...result }
      })
    } catch (err) {
      onFailure?.(err)
      return { ok: false, error: message(err), state: this.snapshot() }
    }
  }

  selectAccount({ provider, accountId }: SelectAgentAccountInput) {
    return this.mutate(provider, async () => {
      const account = accountId === null ? null : this.find(provider, accountId)
      if (account) this.profileEnv(provider, account.profileId)
      if (account && !this.available(provider, account)) throw new Error('请先重新授权该账号。')
      const switched = await this.save(provider, { ...this.store(provider), activeAccountId: accountId })
      return { accountId, switched, accountLabel: this.getActiveAccountLabelSync(provider) }
    })
  }

  renameAccount({ provider, accountId, displayName }: RenameAgentAccountInput) {
    return this.mutate(provider, async () => {
      const target = this.find(provider, accountId)
      this.profileEnv(provider, target.profileId)
      const store = this.store(provider)
      const next = { ...target, displayName: normalizeDisplayName(displayName), updatedAt: this.now() }
      await this.save(provider, { ...store, accounts: store.accounts.map(a => a === target ? next : a) })
      return { accountId, accountLabel: this.item(provider, next).label }
    })
  }

  logoutAccount({ provider, accountId }: LogoutAgentAccountInput) {
    return this.mutate(provider, async () => {
      if (provider !== 'codex') throw new Error('该代理不支持单独退出。')
      const target = this.find(provider, accountId)
      this.profileEnv(provider, target.profileId)
      const store = this.store(provider)
      const switched = await this.save(provider, {
        activeAccountId: store.activeAccountId === accountId ? null : store.activeAccountId,
        accounts: store.accounts.map(a => a === target ? { ...a, lastAuthenticatedAt: null, updatedAt: this.now() } : a)
      })
      await this.editLogin(provider, target)
      return { switched, accountId }
    })
  }

  removeAccount({ provider, accountId }: RemoveAgentAccountInput) {
    return this.mutate(provider, async () => {
      const target = this.find(provider, accountId)
      this.profileEnv(provider, target.profileId)
      if (this.pending.get(provider)?.status.accountId === accountId) throw new Error('请先取消重新授权。')
      const store = this.store(provider)
      // Detach the active runtime first. Keep the account reachable if the CLI
      // cannot clear its login (for instance, a locked OpenCode database).
      const switched = accountId === store.activeAccountId
      if (switched) await this.save(provider, { ...store, activeAccountId: null })
      await this.editLogin(provider, target)
      await this.save(provider, { ...this.store(provider), accounts: store.accounts.filter(a => a !== target) })
      return { accountId, switched }
    })
  }

  private async resolveProgram(provider: AgentProvider, env: Record<string, string>) {
    const override = this.options.getSettings().agentBinaryOverrides?.[provider]?.trim()
    const configured = this.options.resolveDetectedBinary
      ? this.options.resolveDetectedBinary(provider)
      : override || AGENT_BINARIES[provider]
    if (!configured) throw new Error('请先检测并启用该 CLI。')
    const command = configured.startsWith('~/') ? path.join(homedir(), configured.slice(2)) : configured
    const candidate = agentExecutable(command, env)
    await access(candidate, constants.X_OK)
    if (!statSync(candidate).isFile()) throw new Error('代理可执行文件无效。')
    return provider === 'antigravity' ? realpath(candidate) : candidate
  }

  // Committed profiles own native sessions. Removal or reauthorization may
  // touch only this account's credentials, never its history or settings.
  private async editLogin(provider: AgentProvider, account: Account, staged?: AccountLogin) {
    // Explicit keys are removed or replaced with the encrypted account entry.
    if (usesProviderKey(provider)) return
    const home = this.directory(provider, account.profileId)
    if (!directoryExists(home) && !staged) return
    const env = await this.prepareHome(provider, account.profileId)
    const file = loginFile(provider, env)
    if (provider === 'claude') {
      if (staged) await reauthorizeClaude(staged.env, env, writePrivateFile)
      else await removeClaudeProfileLogin(env)
      return
    }
    if (!file) throw new Error('该代理不提供单独管理登录凭据的能力。')
    const incoming = staged && loginFile(provider, staged.env)
    if (!privateFile(file) && !incoming) return
    if (incoming) privateDirectory(path.dirname(file))
    if (provider === 'opencode') {
      if (!account.providerAccountId) throw new Error('未找到原 OpenCode 服务。')
      await editOpenCodeLogin(file, account.providerAccountId, incoming ?? undefined)
    } else if (incoming) {
      const data = readPrivate(incoming)
      if (!data) throw new Error(unsafeAccount)
      await writePrivateFile(file, data)
    } else {
      await rm(file, { force: true })
    }
  }

  private checkStaging(home: string, finishedProvider?: AgentProvider) {
    const original = this.staging.get(home)
    if (!original || !directoryExists(home)) throw new Error(unsafeAccount)
    const current = lstatSync(home)
    if (current.dev !== original.dev || current.ino !== original.ino) throw new Error(unsafeAccount)
    if (finishedProvider === 'codex') removeCodexLoginAliases(home)
    if (finishedProvider === 'qoder') removeQoderLogLink(home)
    checkStagingTree(home)
  }

  private async discardStaging(provider: AgentProvider, home: string) {
    // Never follow a persisted path. Only account UUID directories under this
    // application's private root are eligible for removal.
    assertProfile(path.basename(home))
    if (path.dirname(home) !== this.directory(provider) ||
      readPrivate(this.storePath(provider)) !== this.accountSources.get(provider) ||
      this.store(provider).accounts.some(a => a.profileId === path.basename(home))) {
      throw new Error(unsafeAccount)
    }
    this.checkStaging(home, provider)
    if (provider === 'claude' && process.platform === 'darwin') {
      await removeClaudeProfileLogin(this.profileEnv(provider, path.basename(home)))
      this.checkStaging(home)
    }
    this.staging.delete(home)
    await rm(home, { force: true, recursive: true })
  }

  private async cancelPending(provider: AgentProvider, loginSessionId?: string) {
    const session = this.pending.get(provider)
    if (!session || (loginSessionId && session.status.loginSessionId !== loginSessionId)) return
    this.pending.delete(provider)
    await session.cancel()
    await this.discardStaging(provider, session.env.HOME!)
  }

  cancelLogin({ provider, loginSessionId }: CancelAgentAccountLoginInput) {
    // A pending pasted-code exchange must itself be cancellable.
    const login = this.pending.get(provider)
    if (login && (!loginSessionId || login.status.loginSessionId === loginSessionId)) void login.cancel()
    return this.mutate(provider, async () => {
      await this.cancelPending(provider, loginSessionId)
      return {}
    })
  }

  addAccount(input: AddAgentAccountInput) {
    return this.begin(input)
  }

  reauthenticateAccount(input: ReauthenticateAgentAccountInput) {
    return this.begin({ provider: input.provider }, input.accountId)
  }

  private async begin(input: AddAgentAccountInput, accountId?: string): Promise<AgentAccountLoginStartResult> {
    const { provider } = input
    try {
      return await this.serialize(provider, async () => {
        if (input.mode === 'save-current') throw new Error('请在园区独立授权，无法导入系统账号。')
        const target = accountId ? this.find(provider, accountId) : null
        if (target) this.profileEnv(provider, target.profileId)
        if (target && !target.providerUserId && !target.email) {
          throw new Error('该引擎没有提供可核对的用户身份。请用“添加账号”单独登录，原账号的会话会保留。')
        }
        const displayName = normalizeDisplayName(target?.displayName ?? input.displayName)
        const region = target?.loginProvider ?? input.loginProvider
        if (provider === 'workbuddy' && region !== 'internal' && region !== 'international') {
          throw new Error('请先选择与密钥匹配的 CodeBuddy 服务区域。')
        }
        const options: LoginOptions = provider === 'opencode' ? {
          loginProvider: target?.loginProvider ?? input.loginProvider?.trim(),
          loginMethod: target?.loginMethod ?? input.loginMethod?.trim()
        } : provider === 'workbuddy' ? {
          loginProvider: region
        } : {}
        await this.options.refreshForLogin?.(provider)
        await this.cancelPending(provider)
        const loginSessionId = randomUUID()
        const home = this.directory(provider, loginSessionId)
        if (!directoryExists(path.dirname(home))) throw new Error(unsafeAccount)
        await mkdir(home, { mode: 0o700 })
        this.staging.set(home, lstatSync(home))
        try {
          const env = await this.prepareHome(provider, loginSessionId)
          const program = await this.resolveProgram(provider, env)
          try {
            await checkIsolation(provider, program, env)
            this.isolationErrors.delete(provider)
          } catch (error) {
            this.isolationErrors.set(provider, { message: message(error), notice: getNotice(error) })
            throw error
          }
          if (this.disposed) throw new Error('登录已取消。')
          const login = new AccountLogin(provider, program, env, {
            loginSessionId, accountId: accountId ?? null, kind: target ? 'reauthenticate' : 'add', startedAt: this.now()
          }, options, displayName, autoFinish => {
            this.emit()
            if (autoFinish) void this.finishLogin({ provider, loginSessionId })
          })
          this.pending.set(provider, login)
          login.start()
          this.emit()
          return { ok: true, mode: 'login' as const, state: this.snapshot(), loginSessionId }
        } catch (error) {
          const login = this.pending.get(provider)
          this.pending.delete(provider)
          if (login) await login.cancel()
          await this.discardStaging(provider, home)
          throw error
        }
      })
    } catch (error) {
      return { ok: false, mode: 'login', state: this.snapshot(), error: message(error) }
    }
  }

  private async verify(login: AccountLogin, key?: string): Promise<Identity> {
    const { env, provider } = login
    const file = loginFile(provider, env)
    const incomplete = new Error(tMain('accounts.error.incomplete', { name: agentName(provider) }))
    this.checkStaging(env.HOME!, provider)
    this.profileEnv(provider, login.status.loginSessionId)
    if (file && !privateFile(file)) throw incomplete
    const identity: Identity = {
      email: null, providerAccountId: null, providerUserId: null,
      planType: null, workspaceLabel: null, authKind: 'oauth'
    }
    if (provider === 'codex') {
      const account = await readCodexIdentityFromAuthFile(file!)
      if (!account.hasAuth || account.authKind !== 'oauth' || !(account.email || account.providerUserId)) throw incomplete
      return { email: account.email, planType: account.planType, workspaceLabel: account.workspaceLabel,
        authKind: account.authKind, providerAccountId: account.providerAccountId, providerUserId: account.providerUserId ?? null }
    }
    if (provider === 'hermes') {
      const contents = readPrivate(file!) ?? ''
      let entries: unknown
      try { entries = JSON.parse(contents)?.credential_pool?.['openai-codex'] } catch { throw incomplete }
      const entry = Array.isArray(entries) && entries.find(item => item?.auth_type === 'oauth' &&
        item.source === 'manual:device_code' && typeof item.access_token === 'string' && item.access_token)
      if (!entry) throw incomplete
      const account = parseCodexAuthIdentityFromJson({ tokens: entry })
      return { ...identity, email: account.email, planType: account.planType, workspaceLabel: account.workspaceLabel,
        providerAccountId: account.providerAccountId, providerUserId: account.providerUserId ?? null }
    }
    if (provider === 'antigravity') {
      const grant = parseAgyCredential(readPrivate(file!) ?? '')
      const verified = await fetchGoogleUserInfo(grant.accessToken, this.options.fetchImpl)
      if ((grant.identity && verified.subject !== grant.identity.subject) ||
          (grant.hintEmail && verified.email?.toLowerCase() !== grant.hintEmail.toLowerCase())) throw incomplete
      return { ...identity, email: verified.email, providerUserId: verified.subject, providerAccountId: verified.subject }
    }
    if (provider === 'opencode') {
      const integration = await verifyOpenCodeLogin(env.XDG_DATA_HOME!)
      return { ...identity, authKind: 'unknown', providerAccountId: integration }
    }
    if (provider === 'claude' && !privateFile(path.join(env.CLAUDE_CONFIG_DIR!, '.credentials.json')) &&
        !await readScopedLogin(env)) throw new Error(unsafeAccount)
    const keyLogin = usesProviderKey(provider)
    if (keyLogin && !key) throw incomplete
    const account = await probeCliAccount(provider, login.program, keyLogin
      ? withProviderKey(provider, env, key!, login.options.loginProvider) : env)
    if (!account) throw keyLogin ? new Error(`${agentName(provider)} 未确认授权，请检查密钥、服务区域和 CLI 版本。`) : incomplete
    return {
      ...identity, authKind: keyLogin ? 'api-key' : 'oauth',
      email: account.email ?? null, providerAccountId: account.organizationId ?? null,
      providerUserId: account.id ?? account.email?.toLowerCase() ?? null, workspaceLabel: account.name ?? null
    }
  }

  finishLogin({ provider, loginSessionId, code }: FinishAgentAccountLoginInput) {
    return this.mutate(provider, async () => {
      const login = this.pending.get(provider)
      if (!login || login.status.loginSessionId !== loginSessionId) throw new Error(tMain('accounts.error.noPendingLogin'))
      if (this.options.resolveDetectedBinary && await this.resolveProgram(provider, login.env) !== login.program) {
        throw new Error('CLI 路径已变化，请重新登录。')
      }
      if (usesProviderKey(provider) && !code?.trim()) throw new Error('请输入密钥或令牌。')
      if (code) {
        this.checkStaging(login.env.HOME!)
        await login.answer(code)
      }
      if (login.status.error) throw new Error(login.status.error)
      if (!login.status.ready) throw new Error('请先完成浏览器授权。')
      const store = this.store(provider)
      const { accountId } = login.status
      const target = accountId ? this.find(provider, accountId) : undefined
      const identity = await this.verify(login, code?.trim())
      if (target && !sameIdentity(target, identity)) throw new Error(tMain('accounts.error.different'))
      if (!target && (identity.email || identity.providerUserId) && store.accounts.some(a => sameIdentity(a, identity))) {
        throw new Error('该账号已添加，请选择已有账号重新授权。')
      }
      const now = this.now()
      const next: Account = {
        ...identity, ...login.options, id: target?.id ?? randomUUID(), profileId: target?.profileId ?? loginSessionId,
        displayName: target?.displayName ?? login.displayName, createdAt: target?.createdAt ?? now,
        updatedAt: now, lastAuthenticatedAt: now
      }
      this.checkStaging(login.env.HOME!, provider)
      if (await this.accountSource(provider) !== this.accountSources.get(provider)) throw new Error(this.recordFileError(provider))
      if (target) await this.editLogin(provider, target, login)
      if (usesProviderKey(provider)) {
        const storage = await keyStorage()
        const encrypted = await storage.encryptStringAsync(JSON.stringify({
          provider, profile: next.profileId, region: next.loginProvider, key: code!.trim()
        })).catch(() => { throw new Error('系统安全存储无法加密该账号的密钥，请重新授权。') })
        next.sealedKey = encrypted.toString('base64')
      }
      const switched = await this.save(provider, {
        activeAccountId: target ? store.activeAccountId : next.id,
        accounts: target ? store.accounts.map(a => a === target ? next : a) : [...store.accounts, next]
      }, target?.id)

      // listAccounts can read the snapshot while cleanup is running. Keep the
      // login pending until cleanup settles, but never replay a committed login.
      try {
        if (target) await this.discardStaging(provider, login.env.HOME!)
        else this.staging.delete(login.env.HOME!)
      } finally {
        this.pending.delete(provider)
      }
      return { accountId: next.id, accountLabel: this.item(provider, next).label, switched }
    }, error => {
      // Automatic completion has no caller in the renderer. Publish failures
      // even when preflight checks fail before credential verification.
      const login = this.pending.get(provider)
      if (login) {
        if (login.status.loginSessionId !== loginSessionId || !login.status.ready) return
        login.status.error = message(error)
        login.status.ready = false
        login.status.authUrl = login.status.userCode = undefined
      }
      this.emit()
    })
  }

  async dispose() {
    this.disposed = true
    this.activeKeys.clear()
    this.listeners.clear()
    await Promise.allSettled([...this.pending.values()].map(login => login.cancel()))
    await Promise.allSettled(this.tails.values())
    await Promise.allSettled([...this.pending.keys()].map(provider => this.cancelPending(provider)))
  }
}
