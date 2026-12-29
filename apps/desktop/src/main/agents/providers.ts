import { agentName, isCustomAgentKind } from '@iipark/protocol'
import { AGENT_BINARIES, agentEnabled, configuredAgents, hasLocalAccountStatus, isDedicatedProvider, type LocalStatusProvider } from '../../shared/agents.js'
import { resolveManagedCli, standaloneBinDirectories } from './cli-installer.js'
import { cliLoginCommand, EXTERNAL_PROVIDERS } from './external-agents.js'
import { execFile } from 'node:child_process'
import { accessSync, constants as fsConstants, statSync } from 'node:fs'
import { agentExecutable, childEnvironment, localCodexLogin, mergeSearchPaths } from './agent-environment.js'
export { mergeSearchPaths }
import { access, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify, stripVTControlCharacters } from 'node:util'
import type {
  AgentKind,
  AiProviderAuthStatus,
  AiProviderInstallOption,
  AiProviderStatus,
  AppSettings,
  ListProvidersOptions,
  ProviderRunActionInput,
  ProviderRunActionResult,
  IIParkInstalledAgentInfo
} from '../../shared/types.js'
import type { OptionalTerminalManager as LazyTerminalManager } from './types.js'
import { uiFailure } from '../ui-error.js'
import { getMainLocale, MAIN_MESSAGES, tMain, type Locale } from '../i18n.js'
import type { AgentRuntimeIsolation } from './types.js'

const execFileAsync = promisify(execFile)
const AGY_USAGE_CACHE_TTL_MS = 60_000
const AGY_USAGE_DEFAULT_TIMEOUT_MS = 15_000
const AGY_PRINT_USAGE_TIMEOUT_MS = 30_000


export interface ProviderStaticMeta {
  id: AgentKind
  name: string
  vendor: string
  description: string
  binaryName: string
  docsUrl: string
  loginHint: string
  installOptions: AiProviderInstallOption[]
}

function providerLocale({ language }: AppSettings): Locale {
  return language && language !== 'system' ? language : getMainLocale()
}

export function getProviderStaticMeta(
  kind: AgentKind,
  platform: NodeJS.Platform = process.platform,
  locale: Locale = getMainLocale(),
  settings?: AppSettings
): ProviderStaticMeta {
  if (isCustomAgentKind(kind)) {
    const binaryName = settings?.customAcpAgents?.[kind]?.command ?? ''
    return {
      id: kind, name: agentName(kind), vendor: 'ACP', binaryName, description: binaryName,
      docsUrl: 'https://agentclientprotocol.com/', installOptions: [],
      loginHint: locale.startsWith('zh') ? '该代理使用园区独立目录，授权状态由 ACP 或检测命令提供。' : 'This agent uses an isolated profile. ACP or a configured command reports its sign-in status.'
    }
  }
  if (kind === 'codex') {
    const installOptions: AiProviderInstallOption[] =
      platform === 'darwin'
        ? [
            {
              id: 'npm',
              label: tMain('provider.npmRecommended', undefined, locale),
              command: 'npm install -g @openai/codex'
            },
            {
              id: 'brew',
              label: 'Homebrew',
              command: 'brew install --cask codex'
            },
            {
              id: 'script',
              label: tMain('provider.officialScript', undefined, locale),
              command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
            }
          ]
        : platform === 'win32'
          ? [
              {
                id: 'npm',
                label: tMain('provider.npmRecommended', undefined, locale),
                command: 'npm install -g @openai/codex'
              }
            ]
          : [
              {
                id: 'npm',
                label: tMain('provider.npmRecommended', undefined, locale),
                command: 'npm install -g @openai/codex'
              },
              {
                id: 'script',
                label: tMain('provider.officialScript', undefined, locale),
                command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh'
              }
            ]

    return {
      id: 'codex',
      name: 'Codex',
      vendor: 'OpenAI',
      description: tMain('provider.codex.description', undefined, locale),
      binaryName: 'codex',
      docsUrl: 'https://developers.openai.com/codex/cli',
      loginHint: locale.startsWith('zh') ? '默认使用本机已登录的 Codex 账号。添加其他账号时，请打开授权链接并输入设备码。' : 'Use the local Codex sign-in by default. To add another account, open the sign-in link and enter the device code.',
      installOptions
    }
  }

  if (kind !== 'antigravity') {
    const provider = EXTERNAL_PROVIDERS[kind]
    const language = locale.startsWith('zh') ? 0 : 1
    const script = kind === 'hermes' || kind === 'cursor' || kind === 'kimi' || kind === 'kiro'
    return {
      id: kind,
      name: agentName(kind),
      vendor: provider.vendor,
      description: provider.description[language],
      binaryName: AGENT_BINARIES[kind],
      docsUrl: provider.docsUrl,
      loginHint: provider.hint[language],
      installOptions: (kind === 'cursor' || kind === 'kimi') && platform === 'win32' ? [{
        id: 'powershell',
        label: tMain('provider.powershellRecommended', undefined, locale),
        command: kind === 'kimi' ? 'irm https://code.kimi.com/kimi-code/install.ps1 | iex' : "irm 'https://cursor.com/install?win32=true' | iex"
      }] : [{
        id: script ? 'script' : 'npm',
        label: script ? (platform === 'win32' ? 'WSL' : tMain('provider.officialScript', undefined, locale)) : 'npm',
        command: provider.install
      }]
    }
  }

  const agyInstallOptions: AiProviderInstallOption[] =
    platform === 'win32'
      ? [
          {
            id: 'powershell',
            label: tMain('provider.powershellRecommended', undefined, locale),
            command: 'irm https://antigravity.google/cli/install.ps1 | iex'
          }
        ]
      : [
          {
            id: 'script',
            label: tMain('provider.officialScriptRecommended', undefined, locale),
            command: 'curl -fsSL https://antigravity.google/cli/install.sh | bash'
          }
        ]

  return {
    id: 'antigravity',
    name: 'Antigravity',
    vendor: 'Google',
    description: tMain('provider.agy.description', undefined, locale),
    binaryName: 'agy',
    docsUrl: 'https://antigravity.google/docs/getting-started',
    loginHint: locale.startsWith('zh') ? '默认使用本机 Antigravity 账号。添加其他账号时，请打开授权链接。' : 'Use the local Antigravity sign-in by default. To add another account, open the sign-in link.',
    installOptions: agyInstallOptions
  }
}

export function shellQuoteArg(value: string, platform: NodeJS.Platform = process.platform): string {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) {
    return value
  }
  if (platform === 'win32') {
    return `& '${value.replace(/'/g, "''")}'`
  }
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export function parseVersionString(rawOutput: string): string | null {
  const output = rawOutput.replace(/\x1b\[[0-9;]*m/g, '').trim()
  // Do not display arbitrary diagnostics (which can include local paths or
  // credentials) as a version, even when the launcher exits successfully.
  if (/\b(?:error|failed|fatal|exception|not found|unsupported|unknown option)\b/i.test(output)) return null
  return /(?:^|[\s:(])v?(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)(?=$|[\s,)])/i.exec(output)?.[1] ?? null
}

export function parseCodexAuthOutput(
  rawOutput: string,
  exitCode: number,
  locale: Locale = getMainLocale()
): { authStatus: AiProviderAuthStatus; authDetail: string | null } {
  const cleaned = rawOutput.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim()
  const lower = cleaned.toLowerCase()

  if (
    lower.includes('not logged in') ||
    lower.includes('unauthenticated') ||
    lower.includes('logged out') ||
    lower.includes('no credentials')
  ) {
    return { authStatus: 'unauthenticated', authDetail: null }
  }

  if (exitCode === 0 && lower.includes('logged in')) {
    if (lower.includes('chatgpt')) {
      return {
        authStatus: 'authenticated',
        authDetail: tMain('provider.auth.chatgpt', undefined, locale)
      }
    }
    if (lower.includes('api key')) {
      return { authStatus: 'authenticated', authDetail: 'API Key' }
    }
    if (lower.includes('access token')) {
      return { authStatus: 'authenticated', authDetail: 'Access Token' }
    }
    const firstLine = cleaned.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? null
    const fallbackAuth = tMain('provider.auth.authorized', undefined, locale)
    return {
      authStatus: 'authenticated',
      authDetail: firstLine
        ? firstLine.replace(/^logged in(?:\s+using)?\s*/i, '').trim() || fallbackAuth
        : fallbackAuth
    }
  }

  if (exitCode !== 0) {
    return { authStatus: 'unauthenticated', authDetail: null }
  }

  return { authStatus: 'unknown', authDetail: null }
}

export function parseAgyAuthOutput(
  stdout: string,
  stderr: string,
  exitCode: number,
  locale: Locale = getMainLocale()
): { authStatus: AiProviderAuthStatus; authDetail: string | null } {
  const combined = `${stdout}\n${stderr}`.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '').trim()
  const lower = combined.toLowerCase()

  if (exitCode === 0) {
    try {
      const parsed = JSON.parse(stdout.trim()) as { status?: string; response?: string } | null
      if (parsed && parsed.status === 'SUCCESS') {
        return {
          authStatus: 'authenticated',
          authDetail: tMain('provider.auth.google', undefined, locale)
        }
      }
    } catch {
      // Fallback to plain text check
    }
    if (
      lower.includes('limit remaining') ||
      lower.includes('gemini models') ||
      lower.includes('quota')
    ) {
      return {
        authStatus: 'authenticated',
        authDetail: tMain('provider.auth.google', undefined, locale)
      }
    }
  }

  if (
    lower.includes('sign in') ||
    lower.includes('not logged in') ||
    lower.includes('login required') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized') ||
    lower.includes('no credentials') ||
    lower.includes('authenticate') ||
    lower.includes('oauth')
  ) {
    return { authStatus: 'unauthenticated', authDetail: null }
  }

  return { authStatus: 'unknown', authDetail: null }
}

// Use the owning app's CLI in place, without adding its folder to the agent's PATH.
export function codexBundleDirectories(homeDir: string) {
  return ['/Applications', path.join(homeDir, 'Applications')].flatMap(dir => [
    path.join(dir, 'ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS'),
    path.join(dir, 'Codex.app/Contents/Resources')
  ])
}

export function expandHomePath(rawPath: string, homeDir: string = os.homedir()): string {
  const trimmed = rawPath.trim()
  if (trimmed === '~') return homeDir
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(homeDir, trimmed.slice(2))
  }
  return trimmed
}

async function isExecutableFile(candidate: string): Promise<boolean> {
  if (!candidate) return false
  try {
    await access(candidate, fsConstants.X_OK)
    return (await stat(candidate)).isFile()
  } catch {
    return false
  }
}

interface CachedAuthState {
  home?: string
  binaryPath: string
  authStatus: AiProviderAuthStatus
  authDetail: string | null
  checkedAt: number
}

export interface AgyUsageProbeOptions {
  force?: boolean
  isolation?: Pick<AgentRuntimeIsolation, 'agyGeminiDir' | 'agyAppDataDirName'> | null
  signal?: AbortSignal
  allowPrintFallback?: boolean
  timeoutMs?: number
  /** Internal reuse when called from probeAuthStatus with an already-resolved binary/env */
  binaryPath?: string
  env?: NodeJS.ProcessEnv
}

export interface AgyUsageProbeResult {
  ok: boolean
  binaryPath: string | null
  stdout: string
  stderr: string
  exitCode: number | null
  command: 'usage' | 'print-usage'
  parsedJson: unknown | null
  checkedAt: number
  error?: string | null
  failureKind?: 'cli-unavailable' | 'missing-credentials' | 'network' | 'unknown' | null
}

interface InFlightAgyUsageProbe {
  promise: Promise<AgyUsageProbeResult>
  controller: AbortController
  waiters: number
}

function tryParseJsonFromStdout(stdout: string): unknown | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed)
  } catch {
    // Try extracting outermost JSON object in case CLI emitted leading log lines
    const first = trimmed.indexOf('{')
    const last = trimmed.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1))
      } catch {
        return null
      }
    }
    return null
  }
}

function isAgyAuthErrorOutput(combinedOutput: string): boolean {
  const lower = combinedOutput.toLowerCase()
  return (
    lower.includes('sign in') ||
    lower.includes('not logged in') ||
    lower.includes('login required') ||
    lower.includes('unauthenticated') ||
    lower.includes('unauthorized') ||
    lower.includes('no credentials') ||
    lower.includes('authenticate') ||
    lower.includes('oauth')
  )
}

export interface ProviderManagerOptions {
  dataDir?: string
  getSettings: () => AppSettings
  canRun?: (kind: AgentKind) => boolean
  onLocalStatus?: (provider: LocalStatusProvider, binaryPath: string) => Promise<'authenticated' | 'unauthenticated' | 'unknown' | undefined>
  hasLiveModels?: (kind: AgentKind) => boolean
  terminalManager?: LazyTerminalManager
  onDetectedAgentsUpdated?: (agents: IIParkInstalledAgentInfo[]) => void
  resolveActiveRuntimeIsolation?: () => AgentRuntimeIsolation | null
  resolveCodexCliHomeDir?: () => string | null
  resolveAgentEnv?: (kind: AgentKind, versionOnly?: boolean) => Record<string, string>
  platform?: NodeJS.Platform
  homeDir?: string
}

export class ProviderManager {
  private readonly getSettings: () => AppSettings
  private readonly canRun?: (kind: AgentKind) => boolean
  private readonly onLocalStatus?: ProviderManagerOptions['onLocalStatus']
  private readonly hasLiveModels?: (kind: AgentKind) => boolean
  private readonly terminalManager?: LazyTerminalManager
  private readonly onDetectedAgentsUpdated?: (agents: IIParkInstalledAgentInfo[]) => void
  private readonly resolveActiveRuntimeIsolation?: () => AgentRuntimeIsolation | null
  private readonly resolveCodexCliHomeDir?: () => string | null
  private readonly resolveAgentEnv?: (kind: AgentKind, versionOnly?: boolean) => Record<string, string>
  private readonly platform: NodeJS.Platform
  private readonly homeDir: string

  private readonly dataDir?: string
  private readonly managedPaths = new Map<AgentKind, string>()
  private readonly probes = new Map<AgentKind, Promise<void>>()
  private detectionGeneration = 0
  private readonly installing = new Set<AgentKind>()

  public setInstalling(kind: AgentKind, active: boolean): void {
    if (active) {
      this.installing.add(kind)
      // Keep the missing status and manual instructions available on failure.
      if (this.statusCache.get(kind)?.installed) this.statusCache.delete(kind)
      this.clearAuthCache(kind)
    } else {
      this.installing.delete(kind)
    }
  }
  private readonly statusCache = new Map<AgentKind, AiProviderStatus>()
  private readonly authCache = new Map<AgentKind, CachedAuthState>()
  private readonly agyUsageCache = new Map<string, AgyUsageProbeResult>()
  private readonly agyUsageInFlight = new Map<string, InFlightAgyUsageProbe>()
  private inFlightRefresh: { promise: Promise<AiProviderStatus[]>; probeAuth: boolean } | null = null

  constructor(options: ProviderManagerOptions) {
    this.dataDir = options.dataDir
    this.getSettings = options.getSettings
    this.canRun = options.canRun
    this.onLocalStatus = options.onLocalStatus
    this.hasLiveModels = options.hasLiveModels
    this.terminalManager = options.terminalManager
    this.onDetectedAgentsUpdated = options.onDetectedAgentsUpdated
    this.resolveActiveRuntimeIsolation = options.resolveActiveRuntimeIsolation
    this.resolveCodexCliHomeDir = options.resolveCodexCliHomeDir
    this.resolveAgentEnv = options.resolveAgentEnv
    this.platform = options.platform ?? process.platform
    this.homeDir = options.homeDir ?? os.homedir()
  }

  public clearAgyUsageCache(): void {
    this.agyUsageCache.clear()
  }

  public clearAuthCache(kind?: AgentKind): void {
    if (kind) {
      this.authCache.delete(kind)
      if (kind === 'antigravity') {
        this.agyUsageCache.clear()
      }
      return
    }
    this.authCache.clear()
    this.agyUsageCache.clear()
  }

  public resolveDetectedBinarySync(kind: AgentKind): string | null {
    const rawOverride = this.getSettings().agentBinaryOverrides?.[kind]?.trim()
    if (rawOverride) {
      const command = expandHomePath(rawOverride, this.homeDir)
      if (path.isAbsolute(command)) return command
      try { return agentExecutable(command, this.probeEnvironment(kind)) } catch { return null }
    }
    const managed = this.dataDir && resolveManagedCli(kind, this.dataDir)
    if (managed) return managed
    const cached = this.statusCache.get(kind)
    // Never reuse a managed path after the installer's validation stops
    // accepting it, even if the old file is still executable.
    if (!cached?.installed || this.managedPaths.get(kind) === cached.binaryPath) return null
    return cached.binaryPath
  }

  // Preserve saved choices across startup and transient probe failures. Only a
  // verified binary may make that preference effective for a running session.
  public effectiveSettings(): AppSettings {
    const settings = this.getSettings()
    const enabledAgents = { ...settings.enabledAgents }
    const kinds = configuredAgents(enabledAgents)
    for (const kind of kinds) {
      enabledAgents[kind] = Boolean(this.statusCache.get(kind)?.installed) && agentEnabled(settings.enabledAgents, kind)
    }
    const defaultAgentType = agentEnabled(enabledAgents, settings.defaultAgentType)
      ? settings.defaultAgentType
      : kinds.find(kind => agentEnabled(enabledAgents, kind)) ?? settings.defaultAgentType
    return { ...settings, enabledAgents, defaultAgentType }
  }

  public canLaunch(kind: AgentKind): boolean {
    return agentEnabled(this.getSettings().enabledAgents, kind) && this.hasCurrentBinary(kind)
  }

  private hasCurrentBinary(kind: AgentKind): boolean {
    const status = this.statusCache.get(kind)
    if (!status?.installed || !status.binaryPath) return false
    try {
      accessSync(status.binaryPath, fsConstants.X_OK)
      if (statSync(status.binaryPath).isFile() && this.resolveDetectedBinarySync(kind) === status.binaryPath) return true
    } catch {
      // A manual install may have disappeared since the last scan.
    }
    this.statusCache.delete(kind)
    this.clearAuthCache(kind)
    return false
  }

  public canRetryManagedCli(kind: AgentKind): boolean {
    const status = this.statusCache.get(kind)
    const managed = this.managedPaths.get(kind)
    return Boolean(managed && this.dataDir && status?.cliState === 'missing' && status.cliError &&
      !this.getSettings().agentBinaryOverrides?.[kind]?.trim() && resolveManagedCli(kind, this.dataDir) === managed)
  }

  public invalidateDetection(): void {
    this.detectionGeneration++
    this.inFlightRefresh = null
    this.statusCache.clear()
    this.clearAuthCache()
  }

  public toDetectedAgents(): IIParkInstalledAgentInfo[] {
    return configuredAgents(this.getSettings().enabledAgents).map((kind) => {
      const cached = this.statusCache.get(kind)
      return {
        kind,
        available: Boolean(cached?.installed),
        version: cached?.version ?? null,
        binaryPath: cached?.binaryPath ?? null,
        supportsChat: true
      }
    })
  }

  public getCachedProvidersSync(): AiProviderStatus[] {
    const settings = this.getSettings()
    const locale = providerLocale(settings)
    const localizeAuthDetail = (detail: string | null): string | null => {
      if (!detail) return null
      const dicts = Object.values(MAIN_MESSAGES).filter(Boolean)
      if (dicts.some((d) => d['provider.auth.chatgpt'] === detail)) {
        return tMain('provider.auth.chatgpt', undefined, locale)
      }
      if (dicts.some((d) => d['provider.auth.google'] === detail)) {
        return tMain('provider.auth.google', undefined, locale)
      }
      if (dicts.some((d) => d['provider.auth.authorized'] === detail)) {
        return tMain('provider.auth.authorized', undefined, locale)
      }
      return detail
    }
    return configuredAgents(settings.enabledAgents).map((kind) => {
      const meta = getProviderStaticMeta(kind, this.platform, locale, settings)
      const cached = this.statusCache.get(kind)
      if (cached) {
        return {
          ...cached,
          description: meta.description,
          installOptions: meta.installOptions,
          loginHint: meta.loginHint,
          authDetail: localizeAuthDetail(cached.authDetail),
          enabled: cached.installed && agentEnabled(settings.enabledAgents, kind),
          binaryOverride: settings.agentBinaryOverrides?.[kind]?.trim() || null
        }
      }
      return {
        id: kind,
        name: meta.name,
        vendor: meta.vendor,
        description: meta.description,
        binaryName: meta.binaryName,
        docsUrl: meta.docsUrl,
        enabled: false,
        cliState: 'checking',
        installed: false,
        version: null,
        binaryPath: null,
        binaryOverride: settings.agentBinaryOverrides?.[kind]?.trim() || null,
        authStatus: 'not_installed',
        authDetail: null,
        installCommand: meta.installOptions[0]?.command ?? '',
        installOptions: meta.installOptions,
        loginCommand: cliLoginCommand(kind, meta.binaryName),
        logoutCommand: kind === 'codex' ? 'codex logout' : null,
        loginHint: meta.loginHint,
        checkedAt: new Date().toISOString()
      }
    })
  }

  public async getProviders(options: ListProvidersOptions = {}): Promise<AiProviderStatus[]> {
    const { refresh = false, probeAuth = false, agentType } = options
    const kinds = agentType ? [agentType] : configuredAgents(this.getSettings().enabledAgents)
    if (!refresh && !probeAuth && kinds.every(kind => {
      const cached = this.statusCache.get(kind)
      return cached && Date.now() - Date.parse(cached.checkedAt) < 60_000 &&
        (!cached.installed || this.hasCurrentBinary(kind))
    })) {
      return this.getCachedProvidersSync()
    }
    return this.refresh({ refresh, probeAuth, agentType })
  }

  public async refresh(options: ListProvidersOptions = {}): Promise<AiProviderStatus[]> {
    const { refresh = true, probeAuth = true, agentType } = options

    const pending = !refresh ? this.inFlightRefresh : null
    if (pending && (!probeAuth || pending.probeAuth)) {
      return pending.promise
    }

    const work = (async (): Promise<AiProviderStatus[]> => {
      // An install-only startup scan must finish before the login check writes its result.
      if (pending) await pending.promise
      const settings = this.getSettings()
      const kinds = configuredAgents(settings.enabledAgents)
      for (const id of this.statusCache.keys()) {
        if (!kinds.includes(id)) this.statusCache.delete(id)
      }
      const targets = agentType ? kinds.filter(id => id === agentType) : kinds
      await Promise.all(targets.map(kind => this.detect(kind, refresh && probeAuth, probeAuth)))

      this.onDetectedAgentsUpdated?.(this.toDetectedAgents())
      return this.getCachedProvidersSync()
    })()

    if (agentType) return work
    this.inFlightRefresh = { promise: work, probeAuth }
    try {
      return await work
    } finally {
      if (this.inFlightRefresh?.promise === work) this.inFlightRefresh = null
    }
  }

  // Queue forced checks behind earlier scans so a slow startup result cannot
  // overwrite a post-install verification. Unrelated engines remain parallel.
  private async detect(kind: AgentKind, forceAuth: boolean, probeAuth: boolean): Promise<void> {
    const pending = this.probes.get(kind)
    const work = (async () => {
      if (pending) await pending.catch(() => undefined)
      if (this.installing.has(kind)) return
      const generation = this.detectionGeneration
      const settings = this.getSettings()
      if (!configuredAgents(settings.enabledAgents).includes(kind)) return
      const status = await this.probeSingleProvider(kind, settings, { forceAuth, probeAuth })
      const current = this.getSettings()
      if (this.installing.has(kind) || generation !== this.detectionGeneration ||
          settings.agentExtraEnv?.PATH !== current.agentExtraEnv?.PATH ||
          settings.agentBinaryOverrides?.[kind] !== current.agentBinaryOverrides?.[kind] ||
          (isCustomAgentKind(kind) && settings.customAcpAgents?.[kind]?.command !== current.customAcpAgents?.[kind]?.command)) return
      this.statusCache.set(kind, status)
    })()
    this.probes.set(kind, work)
    try {
      await work
    } catch (error) {
      this.statusCache.delete(kind)
      this.clearAuthCache(kind)
      throw error
    } finally {
      if (this.probes.get(kind) === work) this.probes.delete(kind)
    }
  }

  private async resolveBinaryPath(
    kind: AgentKind,
    settings: AppSettings,
    searchPath: string
  ): Promise<string | null> {
    const meta = getProviderStaticMeta(kind, this.platform, providerLocale(settings), settings)
    const rawOverride = isCustomAgentKind(kind) ? meta.binaryName : settings.agentBinaryOverrides?.[kind]?.trim()

    if (rawOverride) {
      const override = expandHomePath(rawOverride, this.homeDir)
      if (override.includes('/') || override.includes('\\')) {
        return path.isAbsolute(override) && await isExecutableFile(override) ? override : null
      }
      // Command name override — look up in merged searchPath
      return this.findInPath(override, searchPath)
    }

    const managed = this.dataDir && resolveManagedCli(kind, this.dataDir)
    if (managed) {
      this.managedPaths.set(kind, managed)
      return managed
    }

    // Qoder ships both command names. Prefer the current CLI entry point.
    for (const binary of kind === 'qoder' ? [meta.binaryName, 'qodercli'] : [meta.binaryName]) {
      const directHit = await this.findInPath(binary, searchPath)
      if (directHit) return directHit
    }
    if (kind === 'codex' && this.platform === 'darwin') {
      return this.findInPath(meta.binaryName, codexBundleDirectories(this.homeDir).join(path.delimiter))
    }
    const dirs = standaloneBinDirectories(kind, this.homeDir)
    return dirs.length ? this.findInPath(meta.binaryName, dirs.join(path.delimiter)) : null
  }

  private async findInPath(binaryName: string, searchPath: string): Promise<string | null> {
    // All launches use shell:false. Batch files cannot be spawned directly.
    const exts = this.platform === 'win32' ? ['', '.exe'] : ['']
    for (const dir of searchPath.split(path.delimiter)) {
      if (!dir) continue
      for (const ext of exts) {
        const candidate = path.join(dir, `${binaryName}${ext}`)
        if (await isExecutableFile(candidate)) {
          return candidate
        }
      }
    }
    return null
  }

  public probeEnvironment(kind: AgentKind) {
    return childEnvironment(this.resolveAgentEnv?.(kind) ?? {}, kind)
  }

  private async probeSingleProvider(
    kind: AgentKind,
    settings: AppSettings,
    options: { forceAuth: boolean; probeAuth: boolean }
  ): Promise<AiProviderStatus> {
    const meta = getProviderStaticMeta(kind, this.platform, providerLocale(settings), settings)
    const enabled = agentEnabled(settings.enabledAgents, kind)
    const binaryOverride = settings.agentBinaryOverrides?.[kind]?.trim() || null
    const searchPath = mergeSearchPaths(null, settings.agentExtraEnv?.PATH, this.homeDir)
    const binaryPath = await this.resolveBinaryPath(kind, settings, searchPath)
    const checkedAt = new Date().toISOString()

    const loginBinaryToken = binaryPath ? shellQuoteArg(binaryPath, this.platform) : meta.binaryName
    const loginCommand = cliLoginCommand(kind, loginBinaryToken)
    const logoutCommand = kind === 'codex' ? `${loginBinaryToken} logout` : null

    const failed = (notice?: ReturnType<typeof uiFailure>, retryManaged = false): AiProviderStatus => {
      const cliError = notice?.error
      this.authCache.delete(kind)
      return {
        id: kind,
        name: meta.name,
        vendor: meta.vendor,
        description: meta.description,
        binaryName: meta.binaryName,
        docsUrl: meta.docsUrl,
        enabled: false,
        cliState: cliError && !retryManaged ? 'error' : 'missing',
        cliError,
        ...(notice && { cliNotice: notice.mainNotice }),
        installed: false,
        version: null,
        binaryPath: null,
        binaryOverride,
        authStatus: 'not_installed',
        authDetail: null,
        installCommand: meta.installOptions[0]?.command ?? '',
        installOptions: meta.installOptions,
        loginCommand,
        logoutCommand,
        loginHint: meta.loginHint,
        checkedAt
      }
    }

    if (!binaryPath) return failed()
    let env: NodeJS.ProcessEnv
    try {
      // A newly installed executable has not passed its first local startup
      // check yet. Never give that check the active account's profile.
      env = childEnvironment(this.resolveAgentEnv?.(kind, true) ?? {}, kind)
    } catch {
      return failed(uiFailure('probeEnvironment'))
    }

    let version: string | null = null
    // Custom ACP commands have no standard probe. Hermes checks for online
    // updates on --version, so verify local startup with help instead.
    if (!isCustomAgentKind(kind)) {
      // Offer a fresh installation only for an invalid campus-owned CLI.
      // Neither an override nor a local PATH entry may be replaced.
      const invalid = (message: ReturnType<typeof uiFailure>) => failed(message,
        !binaryOverride && this.managedPaths.get(kind) === binaryPath)
      try {
        const { stdout, stderr } = await execFileAsync(binaryPath, [kind === 'hermes' ? '--help' : '--version'], {
          timeout: 5000, cwd: env.TMPDIR, env
        })
        const output = `${stdout}\n${stderr}`
        if (kind === 'hermes') {
          if (!/\bhermes\b/i.test(output) || !/\b(?:usage|options|commands)\b/i.test(output) ||
              /^\s*(?:error|fatal|traceback)\b/im.test(output)) return invalid(uiFailure('invalidHelp'))
        } else {
          version = parseVersionString(stdout.trim() || stderr)
          if (!version) return invalid(uiFailure('invalidVersion'))
        }
      } catch (err) {
        const { killed, code } = err as { killed?: boolean; code?: string | number }
        return invalid(killed ? uiFailure('probeTimeout')
          : code === 'EACCES' ? uiFailure('probeDenied')
          : code === 'ENOENT' ? uiFailure('probeMissing')
          : typeof code === 'number' ? uiFailure('probeExit', code)
          : uiFailure('probeFailed'))
      }
    }

    let auth: Pick<AiProviderStatus, 'authStatus' | 'authDetail'>
    try {
      // The CLI may discover a local account before canRun has an active profile.
      const localStatus = options.probeAuth && enabled && hasLocalAccountStatus(kind)
        ? await this.onLocalStatus?.(kind, binaryPath) : undefined
      if (localStatus !== undefined) {
        auth = { authStatus: localStatus, authDetail: null }
        this.authCache.set(kind, { binaryPath, ...auth, checkedAt: Date.now() })
      } else if (this.canRun && !this.canRun(kind)) {
        auth = { authStatus: 'unauthenticated', authDetail: null }
      } else if (kind === 'codex' && localCodexLogin(this.resolveAgentEnv?.(kind) ?? {})) {
        // canRun already checked the host login. The isolated CLI home has no auth.json to probe.
        auth = { authStatus: 'authenticated', authDetail: tMain('provider.auth.chatgpt') }
      } else if (options.probeAuth) {
        auth = await this.probeAuthStatus(kind, binaryPath, this.probeEnvironment(kind), options)
      } else {
        // Account switches invalidate this cache. Version checks never run login commands.
        const cached = this.authCache.get(kind)
        auth = cached?.binaryPath === binaryPath && Date.now() - cached.checkedAt < 120_000
          ? { authStatus: cached.authStatus, authDetail: cached.authDetail }
          : { authStatus: 'unknown', authDetail: null }
      }
    } catch {
      auth = { authStatus: 'unknown', authDetail: null }
      this.clearAuthCache(kind)
    }

    return {
      id: kind,
      name: meta.name,
      vendor: meta.vendor,
      description: meta.description,
      binaryName: meta.binaryName,
      docsUrl: meta.docsUrl,
      enabled,
      cliState: 'installed',
      installed: true,
      version,
      binaryPath,
      binaryOverride,
      authStatus: auth.authStatus,
      authDetail: auth.authDetail,
      installCommand: meta.installOptions[0]?.command ?? '',
      installOptions: meta.installOptions,
      loginCommand,
      logoutCommand,
      loginHint: meta.loginHint,
      checkedAt
    }
  }

  private async probeAuthStatus(
    kind: AgentKind,
    binaryPath: string,
    env: NodeJS.ProcessEnv,
    options: { forceAuth: boolean; probeAuth: boolean }
  ): Promise<{ authStatus: AiProviderAuthStatus; authDetail: string | null }> {
    // The external CLIs own authentication. A successful version probe is not proof of login.
    if (!isDedicatedProvider(kind)) return { authStatus: 'unknown', authDetail: null }

    const entry = this.authCache.get(kind)
    const cached = entry?.home === env.HOME ? entry : undefined
    const cacheValid =
      cached && cached.binaryPath === binaryPath && Date.now() - cached.checkedAt < 120_000

    if (!options.forceAuth && cacheValid) {
      return { authStatus: cached.authStatus, authDetail: cached.authDetail }
    }

    if (kind === 'codex') {
      // `codex login status` is very fast (~200ms) and local; safe to run whenever installed
      if (!options.probeAuth && !options.forceAuth && cached?.binaryPath === binaryPath) {
        return { authStatus: cached.authStatus, authDetail: cached.authDetail }
      }
      const activeCodexHome = this.resolveCodexCliHomeDir?.()
      if (!activeCodexHome || activeCodexHome !== env.CODEX_HOME) return { authStatus: 'unauthenticated', authDetail: null }
      try {
        const args = ['-c', 'cli_auth_credentials_store="file"', 'login', 'status']
        const { stdout, stderr } = await execFileAsync(binaryPath, args, {
          timeout: 5000,
          cwd: env.TMPDIR, env
        })
        const parsed = parseCodexAuthOutput(`${stdout}\n${stderr}`, 0)
        this.authCache.set(kind, {
          home: env.HOME, binaryPath,
          authStatus: parsed.authStatus,
          authDetail: parsed.authDetail,
          checkedAt: Date.now()
        })
        return parsed
      } catch (err) {
        const execErr = err as { stdout?: string; stderr?: string; code?: number }
        const parsed = parseCodexAuthOutput(
          `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}`,
          typeof execErr.code === 'number' ? execErr.code : 1
        )
        this.authCache.set(kind, {
          home: env.HOME, binaryPath,
          authStatus: parsed.authStatus,
          authDetail: parsed.authDetail,
          checkedAt: Date.now()
        })
        return parsed
      }
    }

    // Antigravity (`agy`)
    if (!options.forceAuth && this.hasLiveModels?.('antigravity')) {
      const result = {
        authStatus: 'authenticated' as const,
        authDetail: tMain('provider.auth.google')
      }
      this.authCache.set(kind, { home: env.HOME, binaryPath, ...result, checkedAt: Date.now() })
      return result
    }

    if (!options.probeAuth) {
      if (cached && cached.binaryPath === binaryPath) {
        return { authStatus: cached.authStatus, authDetail: cached.authDetail }
      }
      return { authStatus: 'unknown', authDetail: null }
    }

    // A signed-in account can still be ineligible for the service. Ask the
    // selected CLI about authentication separately when it supports --status.
    const iso = this.resolveAgyIsolation()
    if (!iso || iso.agyGeminiDir !== env.GEMINI_HOME || iso.agyAppDataDirName !== 'antigravity-cli') {
      return { authStatus: 'unknown', authDetail: null }
    }
    const loginArgs = ['--gemini_dir', iso.agyGeminiDir, '--app_data_dir', iso.agyAppDataDirName, 'login']
    const signal = AbortSignal.timeout(9000)
    const help = await this.execAgyCommand(binaryPath, [...loginArgs, '--help'], env, 9000, signal)
    if (help.exitCode === 0 && /(?:^|\s)--status(?:\s|$)/.test(help.stdout + '\n' + help.stderr)) {
      const result = await this.execAgyCommand(binaryPath, [...loginArgs, '--status'], env, 9000, signal)
      const authStatus = result.exitCode === 0 ? 'authenticated' : result.exitCode === 1 ? 'unauthenticated' : 'unknown'
      const authDetail = authStatus === 'authenticated' ? tMain('provider.auth.google') : null
      this.authCache.set(kind, { home: env.HOME, binaryPath, authStatus, authDetail, checkedAt: Date.now() })
      return { authStatus, authDetail }
    }
    if (help.aborted || help.exitCode === null) return { authStatus: 'unknown', authDetail: null }

    const usageProbe = await this.probeAgyUsage({
      force: options.forceAuth,
      binaryPath,
      env,
      allowPrintFallback: false,
      timeoutMs: 9000
    })
    const parsed = parseAgyAuthOutput(
      usageProbe.stdout,
      usageProbe.stderr,
      usageProbe.exitCode ?? (usageProbe.ok ? 0 : 1)
    )
    this.authCache.set(kind, {
      home: env.HOME, binaryPath,
      authStatus: parsed.authStatus,
      authDetail: parsed.authDetail,
      checkedAt: Date.now()
    })
    return parsed
  }

  private resolveAgyIsolation(
    explicit?: Pick<AgentRuntimeIsolation, 'agyGeminiDir' | 'agyAppDataDirName'> | null
  ): { agyGeminiDir: string; agyAppDataDirName: string } | null {
    const raw = explicit ?? this.resolveActiveRuntimeIsolation?.() ?? null
    const geminiDir = raw?.agyGeminiDir?.trim()
    const appDataDirName = raw?.agyAppDataDirName?.trim()
    if (!geminiDir || !appDataDirName) return null
    return {
      agyGeminiDir: path.resolve(geminiDir),
      agyAppDataDirName: appDataDirName
    }
  }

  private async execAgyCommand(
    binaryPath: string,
    args: string[],
    env: NodeJS.ProcessEnv,
    timeoutMs: number,
    signal: AbortSignal
  ): Promise<{ stdout: string; stderr: string; exitCode: number | null; aborted: boolean }> {
    try {
      const { stdout, stderr } = await execFileAsync(binaryPath, args, {
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        signal, cwd: env.TMPDIR,
        env
      })
      return {
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        exitCode: 0,
        aborted: false
      }
    } catch (err) {
      const execErr = err as {
        stdout?: string
        stderr?: string
        code?: number | string
        name?: string
        killed?: boolean
      }
      const aborted =
        signal.aborted || execErr.name === 'AbortError' || execErr.code === 'ABORT_ERR'
      return {
        stdout: String(execErr.stdout ?? ''),
        // execFile's message includes the command and the user's profile path.
        stderr: stripVTControlCharacters(String(execErr.stderr ?? '')),
        exitCode: !aborted && !execErr.killed && typeof execErr.code === 'number' ? execErr.code : null,
        aborted
      }
    }
  }

  public async probeAgyUsage(options: AgyUsageProbeOptions = {}): Promise<AgyUsageProbeResult> {
    const settings = this.getSettings()
    const env = this.probeEnvironment('antigravity')
    const binaryPath = options.binaryPath
      ? agentExecutable(options.binaryPath, env)
      : await this.resolveBinaryPath('antigravity', settings,
          mergeSearchPaths(null, settings.agentExtraEnv?.PATH, this.homeDir))

    if (!binaryPath) {
      return {
        ok: false,
        binaryPath: null,
        stdout: '',
        stderr: '',
        exitCode: null,
        command: 'usage',
        parsedJson: null,
        checkedAt: Date.now(),
        error: 'Antigravity CLI (agy) is not installed',
        failureKind: 'cli-unavailable'
      }
    }

    const iso = this.resolveAgyIsolation(options.isolation)
    if (!iso || iso.agyGeminiDir !== env.GEMINI_HOME || iso.agyAppDataDirName !== 'antigravity-cli' ||
        (options.env && options.env.HOME !== env.HOME) || this.canRun?.('antigravity') === false) {
      return { ok: false, binaryPath, stdout: '', stderr: '', exitCode: null, command: 'usage', parsedJson: null,
        checkedAt: Date.now(), failureKind: 'missing-credentials' }
    }
    const cacheKey = `${binaryPath}\0${iso?.agyGeminiDir ?? ''}\0${iso?.agyAppDataDirName ?? ''}`
    const now = Date.now()

    if (!options.force) {
      const cached = this.agyUsageCache.get(cacheKey)
      if (cached && now - cached.checkedAt < AGY_USAGE_CACHE_TTL_MS) {
        return cached
      }
    }

    let inFlight = this.agyUsageInFlight.get(cacheKey)
    if (!inFlight) {
      const controller = new AbortController()
      const resolvedBin = binaryPath
      const resolvedEnv = env
      const allowPrintFallback = options.allowPrintFallback !== false
      const usageTimeoutMs = options.timeoutMs ?? AGY_USAGE_DEFAULT_TIMEOUT_MS

      const promise = (async (): Promise<AgyUsageProbeResult> => {
        // The agy root command accepts underscore flags before both usage and -p.
        const isoArgs = ['--gemini_dir', iso.agyGeminiDir, '--app_data_dir', iso.agyAppDataDirName]

        let run = await this.execAgyCommand(
          resolvedBin,
          [...isoArgs, 'usage', '--json'],
          resolvedEnv,
          usageTimeoutMs,
          controller.signal
        )

        let command: 'usage' | 'print-usage' = 'usage'
        let parsedJson = tryParseJsonFromStdout(run.stdout)
        const combined = `${run.stdout}\n${run.stderr}`

        // Only older CLIs without native JSON usage need the print command.
        if (
          allowPrintFallback &&
          !run.aborted &&
          run.exitCode !== null &&
          !isAgyAuthErrorOutput(combined) &&
          parsedJson === null
        ) {
          const help = await this.execAgyCommand(
            resolvedBin, [...isoArgs, 'usage', '--help'], resolvedEnv, usageTimeoutMs, controller.signal
          )
          if (!help.aborted && help.exitCode !== null && !/(?:^|\s)--json(?:\s|$)/.test(help.stdout + '\n' + help.stderr)) {
            const fallbackRun = await this.execAgyCommand(
              resolvedBin,
              [...isoArgs, '-p', '/usage', '--output-format', 'json', '--print-timeout', '20s'],
              resolvedEnv,
              Math.max(usageTimeoutMs, AGY_PRINT_USAGE_TIMEOUT_MS),
              controller.signal
            )
            const fallbackJson = tryParseJsonFromStdout(fallbackRun.stdout)
            if (fallbackRun.exitCode === 0 || fallbackJson !== null) {
              run = fallbackRun
              parsedJson = fallbackJson
              command = 'print-usage'
            }
          }
        }

        const checkedAt = Date.now()
        const finalCombined = `${run.stdout}\n${run.stderr}`
        const authErr = run.exitCode !== 0 && isAgyAuthErrorOutput(finalCombined)
        const ok = run.exitCode === 0 && parsedJson !== null
        const result: AgyUsageProbeResult = {
          ok,
          binaryPath: resolvedBin,
          stdout: run.stdout,
          stderr: run.stderr,
          exitCode: run.exitCode,
          command,
          parsedJson,
          checkedAt,
          error: ok
            ? null
            : run.stderr.trim() || null,
          failureKind: ok
            ? null
            : authErr
              ? 'missing-credentials'
              : /econn|enotfound|etimedout|timeout|network/i.test(finalCombined)
                ? 'network'
                : 'unknown'
        }

        if (!run.aborted && (ok || authErr || allowPrintFallback)) {
          this.agyUsageCache.set(cacheKey, result)
        }
        return result
      })()

      const entry: InFlightAgyUsageProbe = {
        promise,
        controller,
        waiters: 0
      }
      this.agyUsageInFlight.set(cacheKey, entry)
      promise.finally(() => {
        if (this.agyUsageInFlight.get(cacheKey) === entry) {
          this.agyUsageInFlight.delete(cacheKey)
        }
      })
      inFlight = entry
    }

    inFlight.waiters += 1
    const signal = options.signal
    if (!signal) {
      try {
        return await inFlight.promise
      } finally {
        inFlight.waiters = Math.max(0, inFlight.waiters - 1)
      }
    }

    if (signal.aborted) {
      inFlight.waiters = Math.max(0, inFlight.waiters - 1)
      if (inFlight.waiters === 0) inFlight.controller.abort()
      return {
        ok: false,
        binaryPath,
        stdout: '',
        stderr: '',
        exitCode: null,
        command: 'usage',
        parsedJson: null,
        checkedAt: Date.now(),
        error: 'Aborted',
        failureKind: 'unknown'
      }
    }

    return new Promise<AgyUsageProbeResult>((resolve) => {
      let settled = false
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort)
        inFlight.waiters = Math.max(0, inFlight.waiters - 1)
      }
      const onAbort = () => {
        if (settled) return
        settled = true
        cleanup()
        if (inFlight.waiters === 0) {
          inFlight.controller.abort()
        }
        resolve({
          ok: false,
          binaryPath,
          stdout: '',
          stderr: '',
          exitCode: null,
          command: 'usage',
          parsedJson: null,
          checkedAt: Date.now(),
          error: 'Aborted',
          failureKind: 'unknown'
        })
      }
      signal.addEventListener('abort', onAbort, { once: true })
      inFlight.promise.then(
        (res) => {
          if (settled) return
          settled = true
          cleanup()
          resolve(res)
        },
        (err) => {
          if (settled) return
          settled = true
          cleanup()
          resolve({
            ok: false,
            binaryPath,
            stdout: '',
            stderr: '',
            exitCode: null,
            command: 'usage',
            parsedJson: null,
            checkedAt: Date.now(),
            error: err instanceof Error ? err.message : String(err),
            failureKind: 'unknown'
          })
        }
      )
    })
  }

  public buildActionSpec(input: ProviderRunActionInput): {
    ok: boolean
    command: string
    title: string
    error?: string
  } {
    const meta = getProviderStaticMeta(input.agentType, this.platform)
    if (input.action === 'install') {
      return {
        ok: false,
        command: '',
        title: tMain('provider.action.installTitle', { name: meta.name }),
        ...uiFailure('confirmInstall')
      }
    }

    // All account actions go through AgentAccountManager, including first sign-in.
    if (input.agentType === 'antigravity' && input.action === 'logout') {
      return {
        ok: false,
        command: '',
        title: tMain('provider.action.logoutTitle', { name: meta.name }),
        error: tMain('provider.action.agyLogoutHint')
      }
    }

    return {
      ok: false,
      command: '',
      title: meta.name,
      error: tMain('provider.action.unsupported', { action: String(input.action) })
    }
  }

  public async runAction(input: ProviderRunActionInput): Promise<ProviderRunActionResult> {
    const spec = this.buildActionSpec(input)
    if (!spec.ok) {
      return {
        ok: false,
        command: spec.command,
        title: spec.title,
        error: spec.error
      }
    }
    if (!this.terminalManager) {
      return {
        ok: false,
        command: spec.command,
        title: spec.title,
        error: tMain('provider.action.terminalNotReady')
      }
    }

    const extraEnv = this.probeEnvironment(input.agentType)
    const terminalInput = {
      cwd: extraEnv.HOME, cols: input.cols ?? 92, rows: input.rows ?? 18, command: spec.command, extraEnv
    }
    const created = await this.terminalManager.create(terminalInput)

    if (!created.ok || !created.ptyId) {
      return {
        ok: false,
        command: spec.command,
        title: spec.title,
        error: created.error || tMain('provider.action.terminalLaunchFailed')
      }
    }

    return {
      ok: true,
      ptyId: created.ptyId,
      command: spec.command,
      title: spec.title
    }
  }
}
