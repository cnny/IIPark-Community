import { uiError, uiException, uiText, uiFailure, cliFailure, installFailure, manualReason, type FailureNotice } from './ui-error.js'
import {
  createTrustedIpc,
  detectSensitiveAgentConfigChanges,
  resolveMainFrameGuard,
  type MainFrameGuard
} from './ipc-guard.js'
import { errorFromMainResult } from '../shared/main-display.js'
import { employeeContext } from './agents/edition-dialogue.js'
import { prepareDataRoot } from './data-root.js'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { BrowserWindow, IpcMain } from 'electron'
import { agentName, computeCacheHitRate, isAgentKind, type TokenUsage } from '@iipark/protocol'
import { agentEnabled, hasManagedAccounts, isDedicatedProvider } from '../shared/agents.js'
import type { AgentModelSelection } from '../shared/company.js'
import { sameModelSelection } from '../shared/company-logic.js'
import type { SkillInstallAction, SkillLibraryAction } from '../shared/skill-library.js'
import { employeeModelSelection, employeeSessionConfig, OFFICE_TOOLS, officePromptSelection, type ProjectMountAccess } from '../shared/employees.js'
import {
  ACCOUNTS_UPDATED, IIPARK_IPC, PROVIDERS_UPDATED, QUOTA_UPDATED,
  type EmployeeChatChange,
  type ProviderUpdate,
  type IIParkAppInfo,
  type IIParkRespondApprovalInput,
  type IIParkRespondQuestionInput,
  type IIParkSessionSendInput
} from '../shared/iipark-api.js'
import type {
  AddAgentAccountInput,
  ReauthenticateAgentAccountInput,
  FinishAgentAccountLoginInput,
  CancelAgentAccountLoginInput,
  RenameAgentAccountInput,
  RemoveAgentAccountInput,
  AgentKind,
  AgentStreamEvent,
  CreateProjectInput,
  GetCapabilitiesOptions,
  GetModelCatalogOptions,
  ListAgentAccountsOptions,
  ListProvidersOptions,
  LocalSession,
  PickFolderResult,
  ProjectMount,
  ProviderRunActionInput,
  RefreshQuotaOptions,
  SaveClipboardImageInput,
  SelectAgentAccountInput,
  SessionUsage,
  SetProviderEnabledResult,
  SwitchSessionConfigPatch,
  UpdateAppSettingsPatch,
  UpdateProjectPatch
} from '../shared/types.js'
import { AgentAccountManager } from './agents/accounts.js'
import type { SecretSealer } from './agents/agy-credentials.js'
import { LocalAgentEngine } from './agents/engine.js'
import {
  LookAroundRunner,
  LOOK_AROUND_STALE_ITEM_DAYS,
  suggestCommandSchema,
  suggestTool
} from './agents/look-around.js'
import { officeTool } from './agents/office-turn-tools.js'
import { PrWatcher } from './agents/pr-watcher.js'
import { openItem } from './agents/work-items.js'
import { parseExternalQuota, readExternalQuota } from './agents/external-quota.js'
import { projectMounts } from '../shared/requirement-projects.js'
import { messageHasPendingPrompt } from '../shared/turn-blocks.js'
import { stableDirectory, verifyMountOrigin } from './agents/project-mount-guard.js'
import { getCliInstallPlan, installManagedCli, type CliDependency } from './agents/cli-installer.js'
import { ProviderManager } from './agents/providers.js'
import { QuotaManager } from './agents/quota.js'
import { SubagentMcpServer } from './agents/subagent-mcp-server.js'
import { registerCompanyIpc } from './company/ipc.js'
import {
  createCompanyCore,
  createCompanyService,
  type CompanyCore,
  type CompanyService
} from './company/service.js'
import { briefingText, installDialog, installPrompt, sensitiveAgentConfigDialog, worktreeSetupApprovalDialog } from './native-ui.js'
import { createMainLanguage } from './language.js'
import { getMainLocale, tMain } from './i18n.js'
import { ProjectListReadError, ProjectStore } from './projects/store.js'
import { SkillLibrary } from './skill-library.js'
import { rememberImport, forgetInstall, manageSkillInstalls } from './skill-installs.js'
import { SettingsStore } from './settings/store.js'
import { ConversationReadStore } from './spaces/conversation-reads.js'
import { normalizeSpaceKey, PERSONAL_SPACE_KEY, SpaceManager } from './spaces/manager.js'
import { registerWorkspacePanel } from './workspace/panel.js'
import { WorktreeManager } from './worktrees/manager.js'
import { PersonalWorktrees } from './worktrees/personal.js'

export function isSafeExternalUrl(rawUrl: string): string | null {
  if (typeof rawUrl !== 'string') return null
  try {
    const parsed = new URL(rawUrl.trim())
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

type InstallPlan = NonNullable<SetProviderEnabledResult['installPlan']>

export interface IIParkRuntimeOptions {
  systemLanguages?: () => readonly string[]
  employeeBrowser?: import('./browser/commands.js').BrowserAccess
  dataDir: string
  /** True when the boot entrypoint already validated `dataDir` via `prepareDataRoot`. */
  dataRootPrepared?: boolean
  /** Pre-read settings snapshot from boot (used once when `hasPreloadedSettings` is true). */
  preloadedSettings?: import('./settings/store.js').PreloadedAppSettings
  hasPreloadedSettings?: boolean
  /** Defer slow CLI probes, engine init, and bot restoration until `startBackgroundStartup()`. */
  deferBackgroundStartup?: boolean
  /** Follow initial local CLI probe with full auth probe and `PROVIDERS_UPDATED` broadcast. */
  probeAuthOnStartup?: boolean
  appVersion: string
  broadcast: (channel: string, payload: unknown) => void
  isWindowActive: () => boolean
  getMainWindow: () => BrowserWindow | null
  notify?: (title: string, body: string) => void
  sealer?: SecretSealer
  startSubagentServer?: boolean
  startQuotaPolling?: boolean
  confirmCliInstall?: (kind: AgentKind, plan: InstallPlan, dependency?: CliDependency) => Promise<boolean>
  confirmSensitiveSettings?: (changes: readonly string[]) => Promise<boolean>
  confirmWorktreeSetup?: (input: { projectName: string; setupCommand: string }) => Promise<boolean>
  installCli?: typeof installManagedCli
}

export interface RuntimeUsageBucket {
  turns: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
  cacheHitRate: number | null
}

export interface RuntimeUsageSummary {
  total: RuntimeUsageBucket
  bySpace: Record<string, RuntimeUsageBucket>
  bySession: Record<string, SessionUsage>
}

function nonNegativeFinite(value: number | undefined | null): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

/**
 * Preserves cumulative token counters across occupancy-only `usage_updated` frames
 * and fills `cacheHitRate` when omitted by a provider.
 */
export function normalizeSessionUsage(
  next: SessionUsage,
  previous?: SessionUsage | null
): SessionUsage {
  const carryCumulative = next.cumulativeInputTokens === undefined && previous != null && (
    previous.cumulativeInputTokens !== undefined ||
    previous.cumulativeCachedTokens !== undefined ||
    previous.cumulativeCacheWriteTokens !== undefined ||
    previous.cumulativeOutputTokens !== undefined
  )
  const cumulativeInputTokens = nonNegativeFinite(
    next.cumulativeInputTokens ?? (carryCumulative ? previous?.cumulativeInputTokens : undefined)
  )
  const cumulativeCachedTokens = nonNegativeFinite(
    next.cumulativeCachedTokens ?? (carryCumulative ? previous?.cumulativeCachedTokens : undefined)
  )
  const cumulativeCacheWriteTokens = nonNegativeFinite(
    next.cumulativeCacheWriteTokens ?? (carryCumulative ? previous?.cumulativeCacheWriteTokens : undefined)
  )
  const cumulativeOutputTokens = nonNegativeFinite(
    next.cumulativeOutputTokens ?? (carryCumulative ? previous?.cumulativeOutputTokens : undefined)
  )
  const inputIncludesCached =
    next.inputIncludesCached !== undefined
      ? next.inputIncludesCached
      : carryCumulative
        ? previous?.inputIncludesCached
        : undefined

  let cacheHitRate = nonNegativeFinite(next.cacheHitRate)
  if (cacheHitRate !== undefined) {
    cacheHitRate = Math.min(100, cacheHitRate)
  } else if (
    cumulativeInputTokens !== undefined ||
    cumulativeCachedTokens !== undefined ||
    cumulativeCacheWriteTokens !== undefined
  ) {
    cacheHitRate =
      computeCacheHitRate({
        inputTokens: cumulativeInputTokens,
        cachedTokens: cumulativeCachedTokens,
        cacheWriteTokens: cumulativeCacheWriteTokens,
        inputIncludesCached
      }) ?? undefined
  } else if (next.cachedTokens !== undefined || next.cacheWriteTokens !== undefined) {
    cacheHitRate =
      computeCacheHitRate({
        inputTokens: next.inputTokens,
        cachedTokens: next.cachedTokens,
        cacheWriteTokens: next.cacheWriteTokens,
        inputIncludesCached
      }) ?? undefined
  }

  const changed =
    cumulativeInputTokens !== next.cumulativeInputTokens ||
    cumulativeCachedTokens !== next.cumulativeCachedTokens ||
    cumulativeCacheWriteTokens !== next.cumulativeCacheWriteTokens ||
    cumulativeOutputTokens !== next.cumulativeOutputTokens ||
    inputIncludesCached !== next.inputIncludesCached ||
    cacheHitRate !== next.cacheHitRate
  if (!changed) return next

  return {
    ...next,
    ...(inputIncludesCached !== undefined ? { inputIncludesCached } : {}),
    ...(cumulativeInputTokens !== undefined ? { cumulativeInputTokens } : {}),
    ...(cumulativeCachedTokens !== undefined ? { cumulativeCachedTokens } : {}),
    ...(cumulativeCacheWriteTokens !== undefined ? { cumulativeCacheWriteTokens } : {}),
    ...(cumulativeOutputTokens !== undefined ? { cumulativeOutputTokens } : {}),
    ...(cacheHitRate !== undefined ? { cacheHitRate } : {})
  }
}

interface InternalUsageBucket {
  turns: number
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  cacheWriteTokens: number
  reasoningTokens: number
  totalTokens: number
  promptInputWithCache: number
  observedCacheTelemetry: boolean
}

function emptyUsageBucket(): InternalUsageBucket {
  return {
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    promptInputWithCache: 0,
    observedCacheTelemetry: false
  }
}

function applyTurnUsage(bucket: InternalUsageBucket, agentKind: AgentKind, usage: TokenUsage): void {
  const input = nonNegativeFinite(usage.inputTokens) ?? 0
  const output = nonNegativeFinite(usage.outputTokens) ?? 0
  const cached = nonNegativeFinite(usage.cachedTokens)
  const cacheWrite = nonNegativeFinite(usage.cacheWriteTokens)
  const reasoning = nonNegativeFinite(usage.reasoningTokens) ?? 0
  const total = nonNegativeFinite(usage.totalTokens) ?? 0
  const cachedNum = cached ?? 0
  const cacheWriteNum = cacheWrite ?? 0

  bucket.turns += 1
  bucket.inputTokens += input
  bucket.outputTokens += output
  bucket.cachedTokens += cachedNum
  bucket.cacheWriteTokens += cacheWriteNum
  bucket.reasoningTokens += reasoning
  bucket.totalTokens += total

  const uncachedOnly =
    agentKind === 'antigravity' ||
    agentKind === 'claude' ||
    cacheWriteNum > 0 ||
    cachedNum > input
  const turnPromptInput = uncachedOnly
    ? input + cachedNum + cacheWriteNum
    : Math.max(input, cachedNum) + cacheWriteNum
  if (cached !== undefined || cacheWriteNum > 0) {
    bucket.observedCacheTelemetry = true
    bucket.promptInputWithCache += turnPromptInput
  }
}

function snapshotUsageBucket(bucket: InternalUsageBucket): RuntimeUsageBucket {
  const cacheHitRate =
    bucket.observedCacheTelemetry && bucket.promptInputWithCache > 0
      ? Math.round((Math.min(bucket.cachedTokens, bucket.promptInputWithCache) / bucket.promptInputWithCache) * 1000) / 10
      : null
  return {
    turns: bucket.turns,
    inputTokens: bucket.inputTokens,
    outputTokens: bucket.outputTokens,
    cachedTokens: bucket.cachedTokens,
    cacheWriteTokens: bucket.cacheWriteTokens,
    reasoningTokens: bucket.reasoningTokens,
    totalTokens: bucket.totalTokens,
    cacheHitRate
  }
}

export function createRuntimeUsageTracker() {
  const total = emptyUsageBucket()
  const bySpace = new Map<string, InternalUsageBucket>()
  const bySession = new Map<string, SessionUsage>()

  return {
    recordTurn(spaceKey: string, agentKind: AgentKind, usage: TokenUsage | null): void {
      if (!usage) return
      applyTurnUsage(total, agentKind, usage)
      const space = normalizeSpaceKey(spaceKey)
      let bucket = bySpace.get(space)
      if (!bucket) {
        bucket = emptyUsageBucket()
        bySpace.set(space, bucket)
      }
      applyTurnUsage(bucket, agentKind, usage)
    },
    observeSessionUsage(sessionId: string, usage: SessionUsage): SessionUsage {
      const normalized = normalizeSessionUsage(usage, bySession.get(sessionId))
      bySession.set(sessionId, normalized)
      return normalized
    },
    enrichSessionUsage(sessionId: string, usage: SessionUsage): SessionUsage {
      return normalizeSessionUsage(usage, bySession.get(sessionId))
    },
    forgetSession(sessionId: string): void {
      bySession.delete(sessionId)
    },
    getSummary(): RuntimeUsageSummary {
      const spaces: Record<string, RuntimeUsageBucket> = {}
      for (const [key, bucket] of bySpace.entries()) {
        spaces[key] = snapshotUsageBucket(bucket)
      }
      const sessions: Record<string, SessionUsage> = {}
      for (const [id, usage] of bySession.entries()) {
        sessions[id] = { ...usage }
      }
      return {
        total: snapshotUsageBucket(total),
        bySpace: spaces,
        bySession: sessions
      }
    },
    clear(): void {
      Object.assign(total, emptyUsageBucket())
      bySpace.clear()
      bySession.clear()
    }
  }
}

export interface IIParkRuntime {
  readonly getMainWindow: IIParkRuntimeOptions['getMainWindow']
  readonly dataDir: string
  readonly appVersion: string
  readonly settingsStore: SettingsStore
  readonly language: ReturnType<typeof createMainLanguage>
  readonly spaceManager: SpaceManager
  readonly conversationReads: ConversationReadStore
  readonly projectStore: ProjectStore
  readonly skillLibrary: SkillLibrary
  readonly worktreeManager: WorktreeManager
  readonly personalWorktrees: PersonalWorktrees
  readonly agentEngine: LocalAgentEngine
  readonly subagentMcpServer: SubagentMcpServer
  readonly prWatcher: PrWatcher
  readonly lookAroundRunner: LookAroundRunner
  readonly admittingChats?: Set<string>
  readonly providerManager: ProviderManager
  readonly isDisposing?: () => boolean
  readonly confirmCliInstall?: IIParkRuntimeOptions['confirmCliInstall']
  readonly confirmSensitiveSettings?: IIParkRuntimeOptions['confirmSensitiveSettings']
  readonly confirmWorktreeSetup?: IIParkRuntimeOptions['confirmWorktreeSetup']
  readonly installCli: NonNullable<IIParkRuntimeOptions['installCli']>
  readonly accountManager: AgentAccountManager
  readonly quotaManager: QuotaManager
  readonly canUseActiveAgentSpace: (spaceKey: string | undefined) => boolean
  readonly companyFor: (spaceKey: string) => CompanyService
  readonly getLoadedCompany: (spaceKey: string) => CompanyService | undefined
  readonly notifyCompanyAgentAvailability?: () => void
  readonly resolveLocalProjects: (
    items: readonly { projectId: string; access?: ProjectMountAccess }[],
    spaceKey: string,
    existing?: ProjectMount[]
  ) => Promise<ProjectMount[]>
  readonly broadcast: (channel: string, payload: unknown) => void
  readonly getUsageSummary?: () => RuntimeUsageSummary
  readonly enrichSessionUsage?: (sessionId: string, usage: SessionUsage) => SessionUsage
  readonly forgetSessionUsage?: (sessionId: string) => void
  readonly ensureEngineReady?: () => Promise<void>
  readonly startBackgroundStartup?: () => Promise<void>
  dispose(): Promise<void>
}

export interface RegisterIIParkIpcDeps {
  isMainFrame?: MainFrameGuard
  pickFolder: () => Promise<PickFolderResult>
  openExternalUrl: (safeUrl: string) => Promise<void>
  revealInFinder: (targetPath: string) => Promise<{ ok: boolean }>
}

export function agentSetupCheck(accounts: Pick<AgentAccountManager, 'getLoadError'>,
  engine: Pick<LocalAgentEngine, 'employeeAgentError'>) {
  return (agent: AgentKind, report?: (notice: FailureNotice) => void) => {
    if (!accounts.getLoadError(agent)) return engine.employeeAgentError(agent, report)
    const value = agentName(agent)
    report?.({ key: 'accountRead', value })
    return uiText('accountRead', value)
  }
}

export async function createIIParkRuntime(options: IIParkRuntimeOptions): Promise<IIParkRuntime> {
  const { dataDir, appVersion, broadcast, isWindowActive, getMainWindow, notify } = options
  let isDisposing = false

  if (!options.dataRootPrepared) {
    prepareDataRoot(dataDir)
  }
  const settingsStore = new SettingsStore(dataDir, {
    rootPrepared: true,
    preloaded: options.preloadedSettings,
    hasPreloaded: options.hasPreloadedSettings === true
  })

  let accountManagerRef: AgentAccountManager | null = null
  const spaceManager = new SpaceManager(dataDir, () => ({
    employeeId: null,
    codex: accountManagerRef?.getActiveAccountIdSync('codex') ?? null,
    antigravity: accountManagerRef?.getActiveAccountIdSync('antigravity') ?? null,
    localHomes: accountManagerRef ? {
      codexHomeDir: accountManagerRef.getActiveCodexCliHomeDirSync(),
      ...accountManagerRef.getActiveAgyIsolationSync()
    } : undefined
  }))
  await Promise.all([settingsStore.init(), spaceManager.init()])
  const language = createMainLanguage(
    settingsStore,
    options.systemLanguages ?? (() => [Intl.DateTimeFormat().resolvedOptions().locale]),
    state => broadcast(IIPARK_IPC.LANGUAGE_CHANGED, state)
  )

  const conversationReads = new ConversationReadStore(spaceManager)
  const projectStore = new ProjectStore(spaceManager)

  const worktreeManager = new WorktreeManager(dataDir)
  const personalWorktrees = new PersonalWorktrees(worktreeManager.getWorktreesRoot())

  const companyCores = new Map<string, CompanyCore>()
  const companies = new Map<string, CompanyService>()
  const admittingChats = new Set<string>()
  const usageTracker = createRuntimeUsageTracker()

  // Provider probes and turns use the same account even in enterprise workspaces.
  const resolveManagedHomes = () => ({
    codexHomeDir: accountManager.getActiveCodexCliHomeDirSync(),
    ...accountManager.getActiveAgyIsolationSync()
  })
  let providerManagerRef: ProviderManager | null = null
  const effectiveSettings = () => providerManagerRef?.effectiveSettings() ?? settingsStore.getSync()
  let subagentMcpServerRef: SubagentMcpServer | null = null
  let quotaManagerRef: QuotaManager | null = null

  const canUseActiveAgentSpace = (key: string | undefined): boolean => {
    if (!key) return false
    const normalized = normalizeSpaceKey(key)
    return (
      normalized === spaceManager.getActiveSpaceKey() &&
      (spaceManager.getActiveKind() !== 'enterprise' || spaceManager.isCurrentEnterpriseSpace(normalized))
    )
  }

  const notifyCompanyAgentAvailability = () => {
    if (isDisposing) return
    for (const [spaceKey, svc] of companies.entries()) {
      if (canUseActiveAgentSpace(spaceKey)) svc.onAgentAvailabilityChanged?.()
    }
  }

  const skillLibrary = new SkillLibrary({
    onInstalled: rememberImport, onRemoved: forgetInstall,
    spaceManager, projectStore, peopleFor: key => companyCore(key).people,
    providerHome: kind => agentEnabled(effectiveSettings().enabledAgents, kind) && accountManagerRef?.getActiveAccountIdSync(kind)
      ? accountManagerRef.getAgentHomeDirSync(kind) : undefined,
    canUse: key => !isDisposing && canUseActiveAgentSpace(key)
  })
  const agentEngine = new LocalAgentEngine({
    createUsageReporter: (spaceKey) => (agentKind, _modelId, usage) => {
      usageTracker.recordTurn(spaceKey, agentKind, usage)
    },
    resolveLibrarySkills: (space, botId, projects) => skillLibrary.resolve(space, botId, projects),
    employeeBrowser: options.employeeBrowser,
    unreadReplies: (space, id) => conversationReads.unreadReplies(space, id),
    userDataPath: dataDir,
    spaceManager,
    getMcpEnv: () => null,
    getSyncedSkillsSummary: async () => ({
      primarySkillsDir: path.join(dataDir, 'skills'),
      totalCount: 0,
      activeCount: 0,
      mandatoryCount: 0,
      disabledCount: 0,
      lastSyncAt: null,
      skills: []
    }),
    getProject: (id, spaceKey) => projectStore.getSync(id, spaceKey),
    listWorkspaceProjects: spaceKey => projectStore.listSync(spaceKey),
    worktreesRoot: worktreeManager.getWorktreesRoot(),
    resolveManagedHomes,
    onEmployeeActivity: (spaceKey, botId, sessionId, event) => {
      companies.get(spaceKey)?.projection.onEmployeeActivity(botId, sessionId, event)
    },
    onWorkItem: (session, item, previous) =>
      companies.get(normalizeSpaceKey(session.spaceKey))?.onWorkItem(session, item, previous),
    getEmployeeChatContext: async (spaceKey, botId, _sessionId, query, projectIds) => {
      if (isDisposing || !canUseActiveAgentSpace(spaceKey)) return null
      const company = companyFor(spaceKey)
      await company.ensureLoaded()
      const profile = company.people.getEmployee(botId)
      if (!profile || profile.retired) return null
      const dialogue = await employeeContext(company, botId, query, projectIds)
      if (isDisposing || !canUseActiveAgentSpace(spaceKey) || company.people.getEmployee(botId)?.retired) return null
      return {
        profile: JSON.stringify({ name: profile.name, title: profile.title, purpose: profile.purpose, notes: dialogue.notes }),
        ...dialogue
      }
    },
    getSettings: effectiveSettings,
    resolveDetectedBinary: (kind) => providerManagerRef?.resolveDetectedBinarySync(kind) ?? null,
    getCachedProviders: () => providerManagerRef?.getCachedProvidersSync() ?? [],
    onAcpQuota: (kind, payload) => {
      if (!isDedicatedProvider(kind)) {
        quotaManagerRef?.ingestExternalQuota(parseExternalQuota(kind, payload, 'live-session'))
      }
    },
    withSubagentReadOnlyFreeze: (sessionId, fn) =>
      subagentMcpServerRef ? subagentMcpServerRef.withReadOnlyFreeze(sessionId, fn) : fn(),
    personalWorktrees,
    resolveCodexAccountKey: () => accountManagerRef?.getActiveCodexAccountKeySync() ?? 'signed-out',
    resolveAccountId: kind => hasManagedAccounts(kind) ? accountManager.getActiveAccountIdSync(kind) : null,
    resolveAccountEnv: (kind) => {
      if (!providerManagerRef?.canLaunch(kind)) {
        throw uiException('providerDisabled', agentName(kind))
      }
      return accountManager.getLaunchEnv(kind)
    },
    resolveAcpAccountKey: kind => hasManagedAccounts(kind) ? accountManager.accountKey(kind) : 'custom',
    resolveAgyAccountKey: () => accountManagerRef?.getActiveAgyAccountKeySync() ?? 'signed-out',
    getMainWindow,
    emitEvent: (event, eventSpaceKey?: string) => {
      let outgoingEvent: AgentStreamEvent = event
      if (event.type === 'usage_updated') {
        const normalizedUsage = usageTracker.observeSessionUsage(event.sessionId, event.usage)
        if (normalizedUsage !== event.usage) {
          outgoingEvent = { ...event, usage: normalizedUsage }
        }
      }
      const normalizedSpace = eventSpaceKey ? normalizeSpaceKey(eventSpaceKey) : undefined
      const company = normalizedSpace ? companies.get(normalizedSpace) : undefined
      company?.onAgentEvent(outgoingEvent)
      if ((outgoingEvent.employeeChatBotId || outgoingEvent.rootSessionId) && (
        outgoingEvent.type === 'turn_preparing' || outgoingEvent.type === 'turn_started' || outgoingEvent.type === 'turn_completed' ||
        outgoingEvent.type === 'turn_failed' || outgoingEvent.type === 'queue_updated' || outgoingEvent.type === 'subagent_updated' ||
        outgoingEvent.type === 'approval_requested' || outgoingEvent.type === 'approval_resolved' ||
        outgoingEvent.type === 'ask_question_requested' || outgoingEvent.type === 'ask_question_resolved' ||
        outgoingEvent.type === 'session_title_updated' || outgoingEvent.type === 'session_updated' ||
        outgoingEvent.type === 'work_items_updated'
      )) company?.onBotSessionsChanged()
      if ((outgoingEvent.bossChat || outgoingEvent.employeeChatBotId) && normalizedSpace &&
          ((outgoingEvent.type === 'turn_completed' && !outgoingEvent.silent) || outgoingEvent.type === 'turn_failed') &&
          agentEngine.shouldUpdateReplyStatus(outgoingEvent)) {
        const needsReview = outgoingEvent.type === 'turn_failed' || (!outgoingEvent.stopped && outgoingEvent.sessionStatus === 'idle')
        void conversationReads.update(normalizedSpace, needsReview
          ? { incrementUnreadReplies: { [outgoingEvent.sessionId]: 1 } }
          : { clearUnreadReplySessionIds: [outgoingEvent.sessionId] }
        ).then(() => {
          if (outgoingEvent.employeeChatBotId) company?.onBotSessionsChanged()
        }).catch(err => console.warn('[chat] Failed to save reply status', err))
      }
      if (normalizedSpace && !canUseActiveAgentSpace(normalizedSpace)) return
      broadcast(IIPARK_IPC.SESSIONS_EVENT, outgoingEvent)
    }
  })

  agentEngine.setProjectSpaceLookup((projectId, expectedSpaceKey) => {
    if (expectedSpaceKey) {
      const found = projectStore.getSync(projectId, expectedSpaceKey)
      return found && !found.archived ? normalizeSpaceKey(found.spaceKey) : null
    }
    const active = spaceManager.getActiveSpaceKey()
    const inActive = projectStore.getSync(projectId, active)
    if (inActive && !inActive.archived) return normalizeSpaceKey(inActive.spaceKey)
    const inPersonal = projectStore.getSync(projectId, PERSONAL_SPACE_KEY)
    if (inPersonal && !inPersonal.archived) return normalizeSpaceKey(inPersonal.spaceKey)
    return null
  })

  const subagentMcpServer = new SubagentMcpServer({
    engine: agentEngine,
    getEmployeeWorkerConfig: (spaceKey, botId) => companyCore(spaceKey).people.getEmployee(botId)?.workerConfig,
    onOwnerFeedback: async (spaceKey, botId, input) => {
      if ('lesson' in input) return companyFor(spaceKey).learnFromOwner(botId, input)
      if (input.type === 'accept') {
        await agentEngine.updateDelivery(input.sessionId, input.targetId, input.version, 'accept', input.sourceId)
        return { ok: true, status: 'accepted', item_id: input.targetId }
      }
      if (input.type === 'return') {
        return { ok: true, status: 'returned', reopened: await agentEngine.returnOwnerDelivery(input) }
      }
      return companyFor(spaceKey).recordOwnerFeedback(botId, input)
    },
    onReadTopicMemory: (spaceKey, botId, topic, allowedProjectIds) =>
      companyFor(spaceKey).readTopicMemory(botId, topic, allowedProjectIds),
    personalWorktrees,
    getSettings: effectiveSettings,
    listProjects: (spaceKey) => projectStore.listSync(spaceKey),
    listProviders: () => (providerManagerRef ? providerManagerRef.getProviders() : Promise.resolve([])),
    getCachedProviders: () => providerManagerRef?.getCachedProvidersSync() ?? [],
    serverVersion: appVersion || '0.1.0'
  })
  subagentMcpServerRef = subagentMcpServer
  agentEngine.setSubagentMcpServer(subagentMcpServer)
  const subagentReady = options.startSubagentServer === false ? false :
    subagentMcpServer.start().then(() => true, err => {
      console.warn('[iipark-main] Subagent MCP server failed to start:', err)
      return false
    })

  const providerManager = new ProviderManager({
    dataDir,
    getSettings: () => settingsStore.getSync(),
    hasLiveModels: (kind) => agentEngine.hasCachedModels(kind),
    resolveActiveRuntimeIsolation: resolveManagedHomes,
    canRun: kind => accountManager.canRun(kind),
    onLocalStatus: (kind, binaryPath) => accountManager.probeLocalStatus(kind, binaryPath),
    resolveAgentEnv: (kind, versionOnly) => versionOnly ? accountManager.getVersionProbeEnv(kind) : accountManager.getAgentEnv(kind),
    resolveCodexCliHomeDir: () => accountManagerRef?.getActiveCodexCliHomeDirSync() ?? null
  })
  providerManagerRef = providerManager

  const accountManager: AgentAccountManager = new AgentAccountManager({
    userDataPath: dataDir,
    getSettings: () => settingsStore.getSync(),
    resolveDetectedBinary: kind => providerManager.canLaunch(kind) ? providerManager.resolveDetectedBinarySync(kind) : null,
    refreshForLogin: async kind => {
      await providerManager.refresh({ agentType: kind, refresh: true, probeAuth: false })
      if (!providerManager.canLaunch(kind)) throw new Error(tMain('engine.providerDisabled', { label: agentName(kind) }))
    },
    onAccountSwitched: async (provider, probingLocal) => {
      providerManager.clearAuthCache(provider)
      await agentEngine.onAgentAccountChanged(provider)
      agentEngine?.rescheduleAllWorkWakes?.(provider)
      quotaManagerRef?.onAccountChanged(provider)
      const key = accountManager.accountKey(provider)
      const publish = (update: ProviderUpdate) => {
        if (!isDisposing && key === accountManager.accountKey(provider)) broadcast(PROVIDERS_UPDATED, update)
      }
      // Publish the login check immediately, even if loading the model list takes longer.
      if (!probingLocal) {
        void providerManager.refresh({ refresh: true, probeAuth: true, agentType: provider })
          .then(providers => {
            publish({ providers })
            notifyCompanyAgentAvailability()
          }).catch(() => undefined)
      }
      notifyCompanyAgentAvailability()
      void agentEngine.getModelCatalog({ refresh: true, agentType: provider })
        .then(catalog => publish({ catalog }), () => publish({ catalog: agentEngine.getCachedCatalogsSync() }))
    }
  })
  // Parallelize independent store loads before exposing account homes to SpaceManager.
  // A failed project list read remains uncached so the retry screen can display it.
  await Promise.all([
    projectStore.init().catch(error => {
      if (!(error instanceof ProjectListReadError)) throw error
    }),
    accountManager.init(),
    conversationReads.get(spaceManager.getActiveSpaceKey())
  ])
  accountManagerRef = accountManager
  accountManager.subscribe(state => {
    broadcast(ACCOUNTS_UPDATED, state)
    notifyCompanyAgentAvailability()
  })

  let engineReady = false
  let engineReadyPromise: Promise<void> | null = null
  const ensureEngineReady = (): Promise<void> => {
    if (engineReady) return Promise.resolve()
    return (engineReadyPromise ??= agentEngine.init()
      .then(() => {
        engineReady = true
      })
      .catch(error => {
        engineReadyPromise = null
        throw error
      }))
  }

  const quotaManager = new QuotaManager({
    getSettings: effectiveSettings,
    isWindowActive,
    canRun: kind => accountManager.canRun(kind),
    getActiveCodexHomeDir: () => accountManager.getActiveCodexCliHomeDirSync(),
    getLocalCodexCredentials: () => accountManager.getLocalCodexCredentials(),
    getActiveAgyIsolation: () => accountManager.getActiveAgyIsolationSync(),
    readCodexRateLimits: () => agentEngine.readCodexRateLimits(),
    readExternalQuota: async (kind) => {
      const installed = (await providerManager.getProviders()).find((p) => p.id === kind && p.installed)
      return readExternalQuota(
        kind,
        providerManager.canLaunch(kind) ? installed?.binaryPath ?? null : null,
        accountManager.getLaunchEnv(kind),
        () => agentEngine.readAcpQuota(kind)
      )
    },
    probeAgyUsage: (opts) => providerManager.probeAgyUsage(opts),
    clearAgyUsageCache: () => providerManager.clearAgyUsageCache()
  })
  quotaManagerRef = quotaManager
  quotaManager.subscribe(state => broadcast(QUOTA_UPDATED, state))
  agentEngine.setCodexRateLimitsListener((payload) => {
    quotaManager.ingestCodexRateLimitNotification(payload)
  })
  if (options.startQuotaPolling !== false) {
    quotaManager.start()
  }

  const resolveLocalProjects = async (
    items: readonly { projectId: string; access?: ProjectMountAccess }[],
    spaceKey: string,
    existing: ProjectMount[] = []
  ): Promise<ProjectMount[]> => {
    const registered = await projectStore.list(spaceKey)
    const seenIds = new Set<string>()
    const mounts: ProjectMount[] = []
    for (const raw of items) {
      const id = raw.projectId
      if (!id || seenIds.has(id)) continue
      seenIds.add(id)
      const project = registered.find((p) => p.id === id && !p.archived)
      if (!project) {
        throw uiError('project', new Error(getMainLocale().startsWith('zh') ? '当前空间中找不到该项目。' : 'Project unavailable in this space.'))
      }
      const access: ProjectMountAccess = raw.access === 'read' ? 'read' : 'write'
      const current = existing.find((m) => m.projectId === project.id)
      const folder = project.folderPath
      if (current) {
        if (!folder) {
          mounts.push({ projectId: project.id, workspacePath: null, worktreePath: null, worktreeBranch: null, access })
          continue
        }
        if (current.worktreePath || current.worktreeBranch || current.workspacePath) {
          const check = verifyMountOrigin(current, folder)
          if (!check.ok) {
            throw uiError('projectOrigin', new Error(
              getMainLocale().startsWith('zh')
                ? '项目本地目录或工作树来源已变更且无法验证，请重新核对后再挂载。'
                : 'Project directory or worktree origin changed or cannot be verified.'
            ))
          }
          mounts.push({
            ...current,
            ...(check.kind === 'worktree' ? { sourcePath: check.origin } : {}),
            access
          })
          continue
        }
      }
      if (folder) {
        const st = await stat(folder).catch(() => null)
        if (!st?.isDirectory()) {
          throw uiError('folder', new Error(
            getMainLocale().startsWith('zh')
              ? '项目本地目录不存在或不是文件夹，请核对后重试。'
              : 'Project folder does not exist or is not a directory.'
          ))
        }
      }
      mounts.push({
        projectId: project.id,
        workspacePath: folder,
        worktreePath: null,
        worktreeBranch: null,
        access
      })
    }
    return mounts
  }

  function companyCore(spaceKey: string): CompanyCore {
    const normalized = normalizeSpaceKey(spaceKey)
    const existing = companyCores.get(normalized)
    if (existing) return existing
    const core = createCompanyCore({
      root: spaceManager.getPaths(normalized).rootDir,
      zh: () => getMainLocale().startsWith('zh'),
      isAgentEnabled: (agent) => isAgentKind(agent) && agentEnabled(effectiveSettings().enabledAgents, agent)
    })
    companyCores.set(normalized, core)
    return core
  }

  function agentSelection(agentType: AgentKind, requestedModel?: string): AgentModelSelection {
    const s = settingsStore.getSync()
    const configured = s.defaultModelByAgent[agentType]
    const modelId = requestedModel ?? configured ?? null
    const reasoningEffort = requestedModel && configured && configured !== requestedModel
      ? null : s.defaultEffortByAgent[agentType] ?? null
    const catalogModels = agentEngine.getCachedModelCatalogSync(agentType)?.models ?? []
    const selectedModel = modelId
      ? catalogModels.find(m => m.id === modelId)
      : catalogModels.find(m => m.isDefault) ?? catalogModels[0]
    const serviceTier = s.defaultServiceTier === 'priority' && selectedModel?.supportsFastTier === true
      ? 'priority' : 'default'
    return { agentType, modelId, reasoningEffort, serviceTier }
  }

  function defaultCompanySelection() {
    const settings = effectiveSettings()
    const candidates: AgentKind[] = [
      settings.defaultAgentType, 'codex', 'claude', 'antigravity',
      ...Object.keys(settings.enabledAgents).filter(isAgentKind)
    ]
    const agent = candidates.find(a => isAgentKind(a) && agentEnabled(settings.enabledAgents, a))
    return agent && agentSelection(agent)
  }

  const prWatcher = new PrWatcher({
    storagePath: (spaceKey) =>
      path.join(spaceManager.getPaths(normalizeSpaceKey(spaceKey)).rootDir, 'company', 'pr-watches.json'),
    getAccountEnv: (spaceKey, _botId, chatId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const chat = agentEngine.listBotSessionsSync(normalized).find(s => s.id === chatId)
      const kind = chat?.agentType ?? effectiveSettings().defaultAgentType
      const extraEnv = effectiveSettings().agentExtraEnv ?? {}
      // Fail closed: never fall back to host OS credentials if account isolation/auth fails.
      const launchEnv = accountManager.getLaunchEnv(kind)
      return { ...process.env, ...extraEnv, ...launchEnv }
    },
    validateOwnership: (spaceKey, { botId, chatId, itemId, workerId }) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const sessions = agentEngine.listBotSessionsSync(normalized)
      const chat = sessions.find(s => s.id === chatId && s.employeeChatBotId === botId && !s.subagentMeta && !s.closedAt)
      if (!chat) return 'Conversation does not belong to this employee.'
      const item = chat.workItems?.find(i => i.id === itemId && openItem(i))
      if (!item) return 'Work item does not belong to this conversation or is not open.'
      if (item.assignedTo === 'owner') {
        return 'Work item is currently assigned to the owner.'
      }
      if (workerId) {
        const byId = new Map(sessions.map(s => [s.id, s]))
        const worker = byId.get(workerId)
        if (!worker || !worker.subagentMeta) return 'Worker not found in this space.'
        let rootChatId: string | undefined = worker.subagentMeta.parentSessionId
        const visited = new Set<string>([worker.id])
        while (rootChatId && !visited.has(rootChatId)) {
          visited.add(rootChatId)
          const parent = byId.get(rootChatId)
          if (!parent) {
            rootChatId = undefined
            break
          }
          if (!parent.subagentMeta) break
          rootChatId = parent.subagentMeta.parentSessionId
        }
        const belongsToChat = rootChatId === chatId
        const belongsToItem = item.workerIds.includes(workerId)
        if (!belongsToChat && !belongsToItem) {
          return 'Worker does not belong to this conversation or work item.'
        }
      }
      return true
    },
    wakeChat: async (spaceKey, chatId, message) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (isDisposing || !canUseActiveAgentSpace(normalized)) return
      const sent = await agentEngine.sendMessage(chatId, { text: message, automated: true })
      if (!sent.ok && sent.error !== 'chat_closed') {
        await agentEngine.enqueueMessage(chatId, { text: message, automated: true }).catch(() => undefined)
      }
    },
    hasLiveWorker: (spaceKey, workerId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const worker = agentEngine.listBotSessionsSync(normalized).find(s => s.id === workerId)
      if (!worker) return false
      return (
        worker.status === 'running' ||
        worker.status === 'waiting_approval' ||
        Boolean(worker.resumeOnRestart) ||
        Boolean(worker.backgroundTaskCount) ||
        worker.queuedMessages.length > 0 ||
        Boolean(subagentMcpServerRef?.hasOpenWorker(worker))
      )
    },
    isBotActive: (spaceKey, botId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (!canUseActiveAgentSpace(normalized)) return false
      const bot = companyCores.get(normalized)?.people.getEmployee(botId)
      return Boolean(bot && !bot.retired)
    },
    listSpaceKeys: () => [spaceManager.getActiveSpaceKey()],
    onChanged: (spaceKey) => {
      companies.get(normalizeSpaceKey(spaceKey))?.onPrWatchesChanged()
    }
  })

  const ISOLATED_LOOK_AROUND_AGENTS = new Set<AgentKind>(['codex', 'claude', 'antigravity'])
  const activeLookAroundControllers = new Map<string, Set<AbortController>>()
  const lookAroundRunner = new LookAroundRunner({
    storagePath: (spaceKey) =>
      path.join(spaceManager.getPaths(normalizeSpaceKey(spaceKey)).rootDir, 'company', 'suggestions.json'),
    listBots: (spaceKey) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (!canUseActiveAgentSpace(normalized)) return []
      const core = companyCores.get(normalized)
      if (!core) return []
      return core.people
        .listEmployees()
        .filter(emp => !emp.retired)
        .map(emp => ({
          botId: emp.botId,
          name: emp.name,
          title: emp.title,
          purpose: emp.purpose ?? '',
          lookAround: emp.lookAround
        }))
    },
    updateBotLookAround: async (spaceKey, botId, patch) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const company = companyFor(normalized)
      await company.ensureLoaded()
      const updated = await company.people.setLookAround(botId, patch)
      company.onRosterChanged()
      return updated
    },
    isBotBusy: (spaceKey, botId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      return agentEngine
        .listBotSessionsSync(normalized)
        .some(
          s =>
            s.employeeChatBotId === botId &&
            (s.status === 'running' || s.status === 'waiting_approval' || s.queuedMessages.length > 0)
        )
    },
    collectContext: async (spaceKey, botId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const nowMs = Date.now()
      const sessions = agentEngine.listBotSessionsSync(normalized)
      const botChats = sessions.filter(s => s.employeeChatBotId === botId && !s.subagentMeta)
      const staleItems = []
      for (const chat of botChats) {
        for (const item of chat.workItems ?? []) {
          if (!openItem(item)) continue
          const updatedMs = Date.parse(item.updatedAt)
          const staleDays = Number.isFinite(updatedMs)
            ? Math.max(0, Math.floor((nowMs - updatedMs) / 86_400_000))
            : 0
          if (staleDays >= LOOK_AROUND_STALE_ITEM_DAYS || item.status === 'needs_you' || item.status === 'waiting') {
            staleItems.push({
              itemId: item.id,
              chatId: chat.id,
              title: item.title,
              status: item.status,
              staleDays,
              updatedAt: item.updatedAt,
              ...(item.note ? { note: item.note } : {}),
              ...(item.links.length ? { links: item.links } : {})
            })
          }
        }
      }
      const openPrWatches = prWatcher.listWatches(normalized, { botId, state: ['active', 'paused'] })
      const botChatIds = new Set(botChats.map(c => c.id))
      const idleWorktrees = sessions
        .filter(
          s => s.subagentMeta && botChatIds.has(s.subagentMeta.parentSessionId) && s.worktreePath && s.status !== 'running'
        )
        .map(s => {
          const updatedMs = Date.parse(s.updatedAt)
          const idleDays = Number.isFinite(updatedMs)
            ? Math.max(0, Math.floor((nowMs - updatedMs) / 86_400_000))
            : undefined
          return {
            path: s.worktreePath!,
            ...(s.worktreeBranch ? { branch: s.worktreeBranch } : {}),
            ...(s.projectId ? { projectId: s.projectId } : {}),
            ...(idleDays !== undefined ? { idleDays } : {}),
            orphaned: s.subagentMeta?.resourceState === 'released',
            workerId: s.id
          }
        })
      const recentChats = botChats
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 12)
        .map(c => ({
          chatId: c.id,
          title: c.title,
          updatedAt: c.updatedAt,
          ...(c.closedAt ? { closedAt: c.closedAt } : {}),
          ...(c.unreadReplyCount ? { unreadCount: c.unreadReplyCount } : {})
        }))
      return { staleItems, openPrWatches, idleWorktrees, recentChats }
    },
    runInspectionTurn: async (spaceKey, botId, prompt, suggestHandler) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (isDisposing || !canUseActiveAgentSpace(normalized)) {
        return { ok: false, aborted: true, error: 'Space inactive' }
      }
      const company = companyFor(normalized)
      await company.ensureLoaded()
      const bot = company.people.getEmployee(botId)
      if (isDisposing || !canUseActiveAgentSpace(normalized)) {
        return { ok: false, aborted: true, error: 'Space inactive' }
      }
      if (!bot || bot.retired) {
        return { ok: false, error: 'Employee unavailable' }
      }
      const settings = effectiveSettings()
      const selection = bot.config
        ? bot.config
        : (() => {
            const candidates: AgentKind[] = [settings.defaultAgentType, 'codex', 'claude', 'antigravity']
            const isolatedAgent = candidates.find(
              a => ISOLATED_LOOK_AROUND_AGENTS.has(a) && agentEnabled(settings.enabledAgents, a)
            )
            return isolatedAgent ? agentSelection(isolatedAgent) : undefined
          })()
      if (!selection) {
        return {
          ok: false,
          error: 'Look Around requires an enabled isolated provider (codex, claude, or antigravity).'
        }
      }
      if (!ISOLATED_LOOK_AROUND_AGENTS.has(selection.agentType)) {
        return {
          ok: false,
          error: `Look Around requires an isolated provider (codex, claude, or antigravity); "${selection.agentType}" is not supported.`
        }
      }
      const controller = new AbortController()
      let controllers = activeLookAroundControllers.get(normalized)
      if (!controllers) {
        controllers = new Set()
        activeLookAroundControllers.set(normalized, controllers)
      }
      controllers.add(controller)
      try {
        const suggestOfficeTool = officeTool(
          OFFICE_TOOLS.suggest,
          suggestTool.description,
          suggestCommandSchema,
          async args => JSON.stringify(await suggestHandler(args as Record<string, unknown>))
        )
        const res = await agentEngine.runFastUtilityTurn({
          spaceKey: normalized,
          preferredAgentType: selection.agentType,
          serviceTier: 'default',
          prompt,
          systemContext:
            'You are running a strictly read-only Look Around check-in. ' +
            'You have ONLY the office_suggest tool. Never edit files, run commands, or modify MEMORY.md. ' +
            'Call office_suggest for up to 5 concrete high-value follow-ups, then finish with NO_REPLY.',
          timeoutMs: 90_000,
          review: {
            reasoningEffort: selection.reasoningEffort ?? null,
            signal: controller.signal,
            useFastModel: true,
            isolatedToolOnly: true,
            lane: `look-around:${botId}`,
            tools: [suggestOfficeTool]
          }
        })
        if (controller.signal.aborted || isDisposing || !canUseActiveAgentSpace(normalized)) {
          return { ok: false, aborted: true, error: res.error ?? 'Look-around aborted' }
        }
        return res.ok ? { ok: true } : { ok: false, error: res.error ?? 'Look-around turn failed' }
      } catch (err) {
        if (controller.signal.aborted || isDisposing || !canUseActiveAgentSpace(normalized)) {
          return { ok: false, aborted: true, error: err instanceof Error ? err.message : String(err) }
        }
        throw err
      } finally {
        controllers.delete(controller)
        if (controllers.size === 0) activeLookAroundControllers.delete(normalized)
      }
    },
    openChatWithAsk: async (spaceKey, botId, ask, suggestion) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const company = companyFor(normalized)
      await company.ensureLoaded()
      const sessionId = await company.people.withBotLifecycleLock(botId, async () => {
        const bot = company.people.getEmployee(botId)
        if (!bot || bot.retired || !canUseActiveAgentSpace(normalized)) {
          throw uiError('employeeSpace', new Error('员工或工作空间不可用。'))
        }
        const config = employeeSessionConfig(bot.config, bot.inheritedPermissionMode)
        const opened = await agentEngine.openSession(
          {
            ...(!bot.config && defaultCompanySelection()),
            ...config,
            spaceKey: normalized,
            title: suggestion.title,
            titleSource: 'user'
          },
          { employeeChatBotId: bot.botId, employeeRequestKey: `suggestion:${suggestion.id}`, employeeGoal: ask }
        )
        return opened.session.id
      })
      const sent = await agentEngine.sendMessage(sessionId, { text: ask })
      if (!sent.ok) {
        await agentEngine.deleteSession(sessionId).catch(() => undefined)
        throw sent.error
          ? errorFromMainResult(sent.error, sent.mainNotice)
          : uiError('failedSend', new Error('员工未收到建议任务。'))
      }
      company.onBotSessionsChanged()
      return { sessionId }
    },
    listSpaceKeys: () => [spaceManager.getActiveSpaceKey()],
    onChanged: (spaceKey) => {
      companies.get(normalizeSpaceKey(spaceKey))?.onSuggestionsChanged()
    }
  })

  agentEngine.setEmployeeOrgBridge({
    getEmployee: async (spaceKey, botId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (!canUseActiveAgentSpace(normalized)) return null
      const company = companyFor(normalized)
      await company.ensureLoaded()
      const emp = company.people.getEmployee(botId)
      return emp
        ? {
            botId: emp.botId,
            name: emp.name,
            title: emp.title,
            purpose: emp.purpose,
            retired: Boolean(emp.retired),
            config: emp.config,
            inheritedPermissionMode: emp.inheritedPermissionMode
          }
        : null
    },
    listActiveColleagues: async (spaceKey, excludeBotId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      if (!canUseActiveAgentSpace(normalized)) return []
      const company = companyFor(normalized)
      await company.ensureLoaded()
      return company.people.listActiveColleagues(excludeBotId)
    },
    withBotLifecycleLock: async (spaceKey, botId, fn) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const company = companyFor(normalized)
      await company.ensureLoaded()
      return company.people.withBotLifecycleLock(botId, fn)
    },
    ensureBotHomeChat: async (spaceKey, botId) => {
      const normalized = normalizeSpaceKey(spaceKey)
      const existing = agentEngine
        .listBotSessionsSync(normalized)
        .find(s => s.employeeChatBotId === botId && s.employeeHomeChat)
      if (existing) return existing
      const company = companyFor(normalized)
      await company.ensureLoaded()
      const person = company.people.getEmployee(botId)
      if (!person || person.retired) {
        throw uiError('employee', new Error(getMainLocale().startsWith('zh') ? '找不到在职员工。' : 'Active employee not found.'))
      }
      const { session } = await agentEngine.openSession(
        {
          ...(!person.config && defaultCompanySelection()),
          ...employeeSessionConfig(person.config, person.inheritedPermissionMode),
          spaceKey: normalized
        },
        { employeeChatBotId: person.botId, employeeHomeChat: true }
      )
      return session
    },
    hasActivePrWatchForItem: (spaceKey, itemId) => prWatcher.hasActiveWatchForItem(spaceKey, itemId),
    hasActivePrWatchForChat: (spaceKey, chatId) => prWatcher.hasActiveWatchForChat(spaceKey, chatId),
    cancelPrWatchesForItem: (spaceKey, itemId) => prWatcher.cancelWatchesForItem(spaceKey, itemId),
    reassignPrWatchesForItem: (spaceKey, input) => prWatcher.reassignWatchesForItem(spaceKey, input),
    handleWatchPr: (spaceKey, botId, chatId, args) => prWatcher.handleToolCall(spaceKey, { botId, chatId }, args),
    handleLookAround: (spaceKey, botId, _chatId, args) => lookAroundRunner.handleToolCall(spaceKey, { botId }, args)
  })

  function companyFor(spaceKey: string): CompanyService {
    const normalized = normalizeSpaceKey(spaceKey)
    const existing = companies.get(normalized)
    if (existing) return existing
    const core = companyCore(normalized)
    const service = createCompanyService({
      autoTitleEnabled: () => settingsStore.getSync().autoTitleSessions !== false,
      spaceKey: normalized,
      getMainWindow,
      root: spaceManager.getPaths(normalized).rootDir,
      zh: () => getMainLocale().startsWith('zh'),
      canUse: () => !isDisposing && canUseActiveAgentSpace(normalized),
      broadcast: (event) => broadcast(IIPARK_IPC.COMPANY_EVENT, event),
      onNewRequest: () => {
        if (!isDisposing && canUseActiveAgentSpace(normalized) && settingsStore.getSync().notificationsEnabled && !isWindowActive()) {
          notify?.('IIPark', briefingText())
        }
      },
      store: core.store,
      people: core.people,
      notebooks: core.notebooks,
      findTaskByIdempotencyKey: key => {
        const chat = agentEngine.listBotSessionsSync(normalized).find(s => s.employeeChatBotId && s.employeeRequestKey === key)
        if (!chat?.employeeChatBotId) return null
        const goal = chat.messages.find(m => m.role === 'user')?.text
        if (!goal) return null
        return {
          taskId: chat.id, botId: chat.employeeChatBotId, goal,
          mounts: projectMounts(chat).map(m => ({ projectId: m.projectId, access: m.access ?? 'write' }))
        }
      },
      sendToBot: async (item, onSent) => {
        const chat = await core.people.withBotLifecycleLock(item.botId, async () => {
          const bot = core.people.getEmployee(item.botId)
          if (!bot || bot.retired || !canUseActiveAgentSpace(normalized)) throw uiError('employeeSpace', new Error('员工或工作空间不可用。'))
          const existing = item.idempotencyKey && agentEngine.listBotSessionsSync(normalized).find(s =>
            s.employeeChatBotId === bot.botId && s.employeeRequestKey === item.idempotencyKey)
          if (existing) {
            // A failed sign-in can leave a session reserved before the first message was accepted.
            if (existing.messages.length) return existing
            if (existing.queuedMessages.length || existing.status === 'running' || existing.status === 'waiting_approval') {
              throw uiException('busySend')
            }
            const selection = bot.config ?? defaultCompanySelection()
            if (!selection) throw uiException('agentSettings')
            if (sameModelSelection(existing, selection)) return existing
            const updated = await agentEngine.switchConfig(existing.id, employeeModelSelection(selection))
            if (!updated) throw uiException('sessionNotFound')
            return updated
          }
          const config = employeeSessionConfig(bot.config, bot.inheritedPermissionMode)
          const [primary, ...additionalProjects] = await resolveLocalProjects(item.mounts, normalized)
          if (item.mounts.some(m => agentEngine.isProjectTransferringSync(m.projectId))) throw uiError('transfer', new Error('项目正在迁移。'))
          return (await agentEngine.openSession({
            ...(!bot.config && defaultCompanySelection()),
            ...config, spaceKey: normalized,
            projectId: primary?.projectId ?? null, workspacePath: primary?.workspacePath
          }, {
            employeeChatBotId: bot.botId, employeeRequestKey: item.idempotencyKey, employeeGoal: item.goal,
            primaryAccess: primary?.access, additionalProjects
          })).session
        })
        if (!chat.messages.length) {
          const sent = await agentEngine.sendMessage(chat.id, {
            text: item.goal, attachments: item.attachments, ...officePromptSelection(item)
          })
          if (!sent.ok) throw sent.error
            ? errorFromMainResult(sent.error, sent.mainNotice)
            : uiError('failedSend', new Error('员工未收到消息。'))
          onSent?.()
        }
        return chat.id
      },
      engine: agentEngine,
      listProjects: () => projectStore.list(normalized),
      isAgentEnabled: (agent) => isAgentKind(agent) && agentEnabled(effectiveSettings().enabledAgents, agent),
      getAgentSetupError: agentSetupCheck(accountManager, agentEngine),
      getDefaultSelection: defaultCompanySelection,
      reassignWorkItem: async (input) => {
        const res = await agentEngine.reassignWorkItem({ ...input, expectedSpaceKey: normalized })
        return { ...res, sessionId: res.toSessionId, itemId: res.item.item_id }
      },
      listSuggestions: () => lookAroundRunner.listSuggestions(normalized),
      startSuggestion: async (suggestionId) => {
        const res = await lookAroundRunner.startSuggestion(normalized, suggestionId)
        return { sessionId: res.sessionId }
      },
      dismissSuggestion: async (suggestionId) => {
        await lookAroundRunner.dismissSuggestion(normalized, suggestionId)
      },
      listPrWatches: () => prWatcher.listWatches(normalized),
      runLookAround: async (botId) => {
        await lookAroundRunner.runNow(normalized, botId)
      },
      onLookAroundChanged: () => {
        companies.get(normalized)?.onSuggestionsChanged()
      }
    })
    companies.set(normalized, service)
    return service
  }

  const stopSpaceCompanyObserver = spaceManager.onChange(() => {
    for (const [spaceKey, controllers] of activeLookAroundControllers.entries()) {
      if (!canUseActiveAgentSpace(spaceKey)) {
        for (const controller of controllers) controller.abort()
        activeLookAroundControllers.delete(spaceKey)
      }
    }
    for (const [spaceKey, svc] of companies.entries()) {
      if (!canUseActiveAgentSpace(spaceKey)) {
        svc.onSpaceInactive?.()
      } else {
        svc.onAgentAvailabilityChanged?.()
      }
    }
  })

  let bootChatSweepTimer: NodeJS.Timeout | undefined
  let periodicChatSweepTimer: NodeJS.Timeout | undefined
  const runIdleChatSweep = async (): Promise<void> => {
    if (isDisposing) return
    const activeSpace = spaceManager.getActiveSpaceKey()
    if (!canUseActiveAgentSpace(activeSpace)) return
    const company = companyFor(activeSpace)
    await company.ensureLoaded().catch(() => undefined)
    if (isDisposing || !canUseActiveAgentSpace(activeSpace)) return
    const closedIds = await agentEngine
      .sweepIdleEmployeeChats(
        activeSpace,
        botId => company.people.getEmployee(botId)?.chatAutoArchiveDays,
        Date.now(),
        {
          canClose: chat => !admittingChats.has(chat.id),
          closeChat: async chat => {
            if (admittingChats.has(chat.id) || isDisposing) return { ok: false, reason: 'busy' }
            admittingChats.add(chat.id)
            try {
              return await company.people.withBotLifecycleLock(chat.employeeChatBotId!, () =>
                agentEngine.closeEmployeeChat(chat.id)
              )
            } finally {
              admittingChats.delete(chat.id)
            }
          }
        }
      )
      .catch(() => [])
    if (closedIds.length > 0 && !isDisposing) {
      company.onBotSessionsChanged()
    }
  }

  let backgroundStartupPromise: Promise<void> | null = null
  const startBackgroundStartup = (): Promise<void> => {
    if (backgroundStartupPromise) return backgroundStartupPromise
    backgroundStartupPromise = (async () => {
      if (isDisposing) return
      const enginePromise = ensureEngineReady()
      // effectiveSettings only enables CLIs whose local probe has completed;
      // run local probes in parallel with engine/subagent startup, then kick off auth probes.
      const providersPromise = options.startSubagentServer === false
        ? Promise.resolve()
        : providerManager.getProviders({ probeAuth: false })
            .then(providers => {
              if (isDisposing) return
              broadcast(PROVIDERS_UPDATED, { providers })
              notifyCompanyAgentAvailability()
              if (options.probeAuthOnStartup) {
                void providerManager.refresh({ probeAuth: true })
                  .then(authed => {
                    if (isDisposing) return
                    broadcast(PROVIDERS_UPDATED, { providers: authed })
                    notifyCompanyAgentAvailability()
                  })
                  .catch(() => undefined)
              }
            })
            .catch(error => {
              console.warn('[iipark-main] Initial provider probe failed:', error)
            })
      const [subagentOk] = await Promise.all([
        subagentReady,
        enginePromise,
        providersPromise
      ])
      if (isDisposing) return
      if (subagentOk) {
        await agentEngine.restoreBotSessions(async (space, botId) => {
          const company = companyFor(space)
          await company.ensureLoaded()
          const bot = company.people.getEmployee(botId)
          return !!bot && !bot.retired && canUseActiveAgentSpace(space)
        }).catch(error => console.warn('[iipark-main] Could not resume Bot conversations:', error))
      }
      if (isDisposing) return
      if (options.startQuotaPolling !== false) {
        prWatcher.start()
        lookAroundRunner.start()
        bootChatSweepTimer = setTimeout(() => {
          bootChatSweepTimer = undefined
          void runIdleChatSweep()
        }, 30_000)
        bootChatSweepTimer.unref?.()
        periodicChatSweepTimer = setInterval(() => {
          void runIdleChatSweep()
        }, 10 * 60_000)
        periodicChatSweepTimer.unref?.()
      }
    })()
    return backgroundStartupPromise
  }

  if (!options.deferBackgroundStartup) {
    await startBackgroundStartup()
  }

  async function dispose(): Promise<void> {
    if (isDisposing) return
    isDisposing = true
    if (bootChatSweepTimer) {
      clearTimeout(bootChatSweepTimer)
      bootChatSweepTimer = undefined
    }
    if (periodicChatSweepTimer) {
      clearInterval(periodicChatSweepTimer)
      periodicChatSweepTimer = undefined
    }
    for (const controllers of activeLookAroundControllers.values()) {
      for (const controller of controllers) controller.abort()
    }
    activeLookAroundControllers.clear()
    await Promise.allSettled([
      prWatcher.stop(),
      lookAroundRunner.stop()
    ])
    stopSpaceCompanyObserver()
    language.dispose()
    for (const svc of companies.values()) {
      svc.dispose()
    }
    companies.clear()
    quotaManager.dispose()
    await accountManager.dispose().catch(() => undefined)
    // Clients close their MCP sessions while shutting down.
    await agentEngine.disposeAll().catch(() => undefined)
    await conversationReads.flushAll()
    await subagentMcpServer.stop().catch(() => undefined)
    usageTracker.clear()
  }

  return {
    getMainWindow,
    dataDir,
    appVersion,
    language,
    settingsStore,
    spaceManager,
    conversationReads,
    projectStore,
    skillLibrary,
    worktreeManager,
    personalWorktrees,
    agentEngine,
    subagentMcpServer,
    prWatcher,
    lookAroundRunner,
    admittingChats,
    providerManager,
    isDisposing: () => isDisposing,
    confirmCliInstall: options.confirmCliInstall,
    confirmSensitiveSettings: options.confirmSensitiveSettings,
    confirmWorktreeSetup: options.confirmWorktreeSetup,
    installCli: options.installCli ?? installManagedCli,
    accountManager,
    quotaManager,
    canUseActiveAgentSpace,
    companyFor,
    getLoadedCompany: (spaceKey) => companies.get(normalizeSpaceKey(spaceKey)),
    notifyCompanyAgentAvailability,
    resolveLocalProjects,
    broadcast,
    getUsageSummary: () => usageTracker.getSummary(),
    enrichSessionUsage: (sessionId, usage) => usageTracker.enrichSessionUsage(sessionId, usage),
    forgetSessionUsage: (sessionId) => usageTracker.forgetSession(sessionId),
    ensureEngineReady,
    startBackgroundStartup,
    dispose
  }
}

export function registerIIParkIpc(
  ipc: Pick<IpcMain, 'handle'>,
  runtime: IIParkRuntime,
  deps: RegisterIIParkIpcDeps
): void {
  const {
    dataDir,
    appVersion,
    settingsStore,
    spaceManager,
    conversationReads,
    projectStore,
    agentEngine,
    providerManager,
    accountManager,
    quotaManager,
    canUseActiveAgentSpace,
    companyFor,
    getLoadedCompany,
    broadcast
  } = runtime

  const unavailableSpaceErr = () =>
    uiError('space', new Error(getMainLocale().startsWith('zh') ? '工作空间不可用。' : 'Workspace space is not active.'))
  const isMainFrame = resolveMainFrameGuard(deps?.isMainFrame, () => runtime.getMainWindow?.())
  const ipcMain = createTrustedIpc(ipc, isMainFrame, unavailableSpaceErr)

  // ─── App IPC ──────────────────────────────────────────────────────────
  ipcMain.handle(
    IIPARK_IPC.APP_INFO,
    async (): Promise<IIParkAppInfo> => ({
      version: appVersion || '0.1.0',
      platform: process.platform,
      isMac: process.platform === 'darwin',
      dataDir
    })
  )

  // ─── Company IPC (all 5 invoke channels via registerCompanyIpc) ───────
  registerCompanyIpc(ipcMain as IpcMain, {
    companyFor,
    canUseActiveAgentSpace,
    isMainFrame,
    unavailableMessage: () =>
      getMainLocale().startsWith('zh') ? '工作空间不可用。' : 'Workspace space is not active.',
    broadcast: (event) => broadcast(IIPARK_IPC.COMPANY_EVENT, event)
  })

  ipcMain.handle(IIPARK_IPC.SKILLS_LIST, (_e, space: string) => runtime.skillLibrary.list(space))
  let changes = Promise.resolve()
  ipcMain.handle(IIPARK_IPC.SKILLS_CHANGE, (_e, space: string, action: SkillLibraryAction) => {
    const next = changes.then(() => runtime.skillLibrary.change(space, action, deps))
    changes = next.then(() => undefined, () => undefined)
    return next
  })

  ipcMain.handle(IIPARK_IPC.SKILLS_INSTALLS, (_event, space: string, action: SkillInstallAction) => {
    const next = changes.then(() => manageSkillInstalls(runtime.skillLibrary, space, action))
    changes = next.then(() => undefined, () => undefined)
    return next
  })

  // ─── Projects IPC ─────────────────────────────────────────────────────
  ipcMain.handle(IIPARK_IPC.PROJECTS_LIST, (_e, spaceKey?: string) => {
    const target = spaceKey ? normalizeSpaceKey(spaceKey) : spaceManager.getActiveSpaceKey()
    return canUseActiveAgentSpace(target) ? projectStore.list(target) : []
  })
  // Only a native selection in this space may introduce a new project root.
  let picked: { space: string; folder: string } | undefined
  function validateFolder(space: string, folder?: string | null, current?: string | null): boolean {
    if (!canUseActiveAgentSpace(space)) throw unavailableSpaceErr()
    if (folder == null || folder === '' || folder === current) return false
    if (!picked || picked.space !== space || picked.folder !== folder || stableDirectory(folder) !== folder) {
      throw new Error(tMain('workspace.outsideRoot'))
    }
    return true
  }
  const confirmWorktreeSetup = async (
    event: Electron.IpcMainInvokeEvent,
    projectName: string,
    setupCommand: string
  ): Promise<boolean> => {
    try {
      if (runtime.isDisposing?.()) return false
      if (runtime.confirmWorktreeSetup) {
        return (await runtime.confirmWorktreeSetup({ projectName, setupCommand })) === true
      }
      const parent = runtime.getMainWindow?.()
      if (!parent || parent.isDestroyed() || !isMainFrame(event)) return false
      const { dialog } = await import('electron')
      const { response } = await dialog.showMessageBox(parent, worktreeSetupApprovalDialog(projectName, setupCommand))
      if (response !== 1) return false
      return !runtime.isDisposing?.() && !parent.isDestroyed() && parent === runtime.getMainWindow?.() && isMainFrame(event)
    } catch {
      return false
    }
  }
  ipcMain.handle(IIPARK_IPC.PROJECTS_CREATE, async (event, input: CreateProjectInput) => {
    const spaceKey = spaceManager.getActiveSpaceKey()
    let shouldConsume = validateFolder(spaceKey, input.folderPath)
    const requestedCmd = typeof input.worktreeSetup?.setupCommand === 'string'
      ? input.worktreeSetup.setupCommand.trim()
      : ''
    let confirmedSetupCmd: string | null = null
    if (requestedCmd) {
      if (requestedCmd.includes('\0') || requestedCmd.length > 4000) {
        throw new Error(getMainLocale().startsWith('zh') ? '工作树初始化命令无效。' : 'Invalid worktree setup command.')
      }
      const projectLabel = (typeof input.name === 'string' && input.name.trim()) ||
        (input.folderPath ? path.basename(input.folderPath) : '')
      const confirmed = await confirmWorktreeSetup(event, projectLabel, requestedCmd)
      if (!confirmed) {
        throw new Error(
          getMainLocale().startsWith('zh')
            ? '已取消批准工作树初始化命令。'
            : 'Canceled worktree setup command approval.'
        )
      }
      if (spaceManager.getActiveSpaceKey() !== spaceKey) throw unavailableSpaceErr()
      shouldConsume = validateFolder(spaceKey, input.folderPath)
      confirmedSetupCmd = requestedCmd
    }
    if (shouldConsume) picked = undefined
    const created = await projectStore.create({ ...input, spaceKey })
    const savedCmd = created.worktreeSetup?.setupCommand?.trim() || ''
    if (savedCmd && confirmedSetupCmd === savedCmd) {
      await runtime.worktreeManager.approveWorktreeSetup(created.id, savedCmd)
    }
    await getLoadedCompany(spaceKey)?.onProjectsChanged().catch(() => undefined)
    return created
  })
  ipcMain.handle(IIPARK_IPC.PROJECTS_UPDATE, async (event, id: string, patch: UpdateProjectPatch) => {
    const spaceKey = spaceManager.getActiveSpaceKey()
    const existing = projectStore.getSync(id, spaceKey)
    let shouldConsume = validateFolder(spaceKey, patch.folderPath, existing?.folderPath)
    let confirmedSetupCmd: string | null = null
    if (patch.worktreeSetup !== undefined) {
      const nextCmd = typeof patch.worktreeSetup?.setupCommand === 'string'
        ? patch.worktreeSetup.setupCommand.trim()
        : ''
      if (nextCmd) {
        if (nextCmd.includes('\0') || nextCmd.length > 4000) {
          throw new Error(getMainLocale().startsWith('zh') ? '工作树初始化命令无效。' : 'Invalid worktree setup command.')
        }
        const prevCmd = existing?.worktreeSetup?.setupCommand?.trim() || ''
        const alreadyTrusted = prevCmd === nextCmd && await runtime.worktreeManager.isWorktreeSetupTrusted(id, nextCmd)
        if (!alreadyTrusted && existing) {
          const projectLabel = (typeof patch.name === 'string' && patch.name.trim()) || existing.name
          const confirmed = await confirmWorktreeSetup(event, projectLabel, nextCmd)
          if (!confirmed) {
            throw new Error(
              getMainLocale().startsWith('zh')
                ? '已取消批准工作树初始化命令。'
                : 'Canceled worktree setup command approval.'
            )
          }
          if (spaceManager.getActiveSpaceKey() !== spaceKey) throw unavailableSpaceErr()
          shouldConsume = validateFolder(spaceKey, patch.folderPath, projectStore.getSync(id, spaceKey)?.folderPath)
          confirmedSetupCmd = nextCmd
        }
      }
    }
    if (shouldConsume) picked = undefined
    const updated = await projectStore.update(id, patch)
    if (updated) {
      if (patch.worktreeSetup !== undefined) {
        const savedCmd = updated.worktreeSetup?.setupCommand?.trim() || ''
        if (savedCmd) {
          if (confirmedSetupCmd === savedCmd) {
            await runtime.worktreeManager.approveWorktreeSetup(updated.id, savedCmd)
          }
        } else {
          await runtime.worktreeManager.revokeWorktreeSetup(updated.id)
        }
      }
      await getLoadedCompany(spaceKey)?.onProjectsChanged().catch(() => undefined)
    }
    return updated
  })
  ipcMain.handle(IIPARK_IPC.PROJECTS_DELETE, async (_e, id: string) => {
    const spaceKey = spaceManager.getActiveSpaceKey()
    if (agentEngine.listBotSessionsSync(spaceKey).some(s =>
      (s.status === 'running' || s.status === 'waiting_approval' || s.queuedMessages.length) &&
      projectMounts(s).some(m => m.projectId === id))) throw uiError('projectUsed', new Error('员工正在使用此项目。'))
    const res = await projectStore.delete(id)
    if (res.ok) {
      await runtime.worktreeManager.revokeWorktreeSetup(id).catch(() => undefined)
      await getLoadedCompany(spaceKey)?.onProjectsChanged().catch(() => undefined)
    }
    return res
  })
  ipcMain.handle(IIPARK_IPC.PROJECTS_PICK_FOLDER, async () => {
    const space = spaceManager.getActiveSpaceKey()
    picked = undefined
    const result = await deps.pickFolder()
    if (result.canceled || !result.path) return result
    const folder = await realpath(result.path)
    if (!canUseActiveAgentSpace(space) || folder !== folder.trim()) throw unavailableSpaceErr()
    picked = { space, folder }
    return { ...result, path: folder }
  })

  // ─── Providers, Accounts & Quota IPC ──────────────────────────────────
  ipcMain.handle(IIPARK_IPC.PROVIDERS_LIST, async (_e, opts?: ListProvidersOptions) => {
    const providers = await providerManager.getProviders(opts)
    if (opts?.refresh) runtime.notifyCompanyAgentAvailability?.()
    return providers
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_CATALOG, async (_e, opts?: GetModelCatalogOptions) => {
    await providerManager.getProviders({ agentType: typeof opts === 'string' ? opts : opts?.agentType,
      refresh: typeof opts === 'object' && opts?.refresh })
    return agentEngine.getModelCatalog(opts)
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_CAPABILITIES, async (_e, opts?: GetCapabilitiesOptions) => {
    await providerManager.getProviders({ agentType: typeof opts === 'string' ? opts : opts?.agentType,
      refresh: typeof opts === 'object' && opts?.refresh })
    return agentEngine.getCapabilities(opts)
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_ACCOUNTS, (_e, opts?: ListAgentAccountsOptions) =>
    accountManager.listAccounts(opts)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_SELECT_ACCOUNT, (_e, input: SelectAgentAccountInput) =>
    accountManager.selectAccount(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_ADD_ACCOUNT, (_e, input: AddAgentAccountInput) =>
    accountManager.addAccount(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_REAUTHENTICATE_ACCOUNT, (_e, input: ReauthenticateAgentAccountInput) =>
    accountManager.reauthenticateAccount(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_FINISH_LOGIN, async (_e, input: FinishAgentAccountLoginInput) => {
    const res = await accountManager.finishLogin(input)
    agentEngine?.rescheduleAllWorkWakes?.(input.provider)
    runtime.notifyCompanyAgentAvailability?.()
    return res
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_CANCEL_LOGIN, (_e, input: CancelAgentAccountLoginInput) =>
    accountManager.cancelLogin(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_RENAME_ACCOUNT, (_e, input: RenameAgentAccountInput) =>
    accountManager.renameAccount(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_REMOVE_ACCOUNT, (_e, input: RemoveAgentAccountInput) =>
    accountManager.removeAccount(input)
  )
  type Offer = { plan: InstallPlan; dependency?: CliDependency; valid: () => boolean; expires: number; retry: boolean }
  const offers = new Map<AgentKind, Offer>()
  const askInstall = async (kind: AgentKind, offer: Offer, current: () => boolean) => {
    try {
      if (!offer.valid()) return false
      const { plan, dependency } = offer
      if (runtime.confirmCliInstall) return await runtime.confirmCliInstall(kind, { ...plan }, dependency && { ...dependency }) === true
      const { dialog } = await import('electron')
      const parent = runtime.getMainWindow()
      if (!parent || !current()) return false
      const name = agentName(kind)
      const { response } = await dialog.showMessageBox(parent, installPrompt(name, dependency))
      if (response !== 2) return response === 1
      if (!current()) return false
      const details = await dialog.showMessageBox(parent, installDialog(name, plan.source, plan.target, dependency))
      return details.response === 1
    } catch {
      return false
    }
  }
  const toggles = new Map<AgentKind, { cancelled: boolean; result: Promise<SetProviderEnabledResult> }>()
  const toggleResult = (extra: Pick<SetProviderEnabledResult, 'error' | 'mainNotice' | 'installPlan' | 'cancelled'> = {}): SetProviderEnabledResult => ({
    settings: providerManager.effectiveSettings(),
    providers: providerManager.getCachedProvidersSync(),
    ...extra
  })
  const saveEnabled = async (kind: AgentKind, enabled: boolean) => {
    const current = settingsStore.getSync()
    // Even a matching value may have an opposite change queued ahead of it.
    await settingsStore.update({ enabledAgents: { [kind]: enabled } as typeof current.enabledAgents })
    agentEngine.invalidateProviderCache(kind)
    quotaManager.onAgentsChanged(current)
    runtime.notifyCompanyAgentAvailability?.()
  }
  const enable = async (kind: AgentKind, offer: Offer | undefined, valid: () => boolean, cancelled: () => boolean) => {
    const cancel = () => toggleResult({ cancelled: true })
    const current = () => {
      if (!offer || cancelled() || !valid() || !offer.valid() || Date.now() >= offer.expires) return false
      const plan = getCliInstallPlan(kind, dataDir)
      return !plan.manualReason && plan.source === offer.plan.source && plan.target === offer.plan.target &&
        plan.dependency?.source === offer.dependency?.source && plan.dependency?.missing === offer.dependency?.missing &&
        !settingsStore.getSync().agentBinaryOverrides?.[kind]?.trim()
    }
    const probe = async () => (await providerManager.refresh({
      refresh: true, probeAuth: false, agentType: kind
    })).find(provider => provider.id === kind)
    const progress = (phase: 'installing' | 'verifying') =>
      broadcast(IIPARK_IPC.PROVIDERS_INSTALL_PROGRESS, { agentType: kind, phase })
    let savedEnable = false
    try {
      let status = await probe()
      if (!status?.installed) {
        // A transient failure masks the existing preference until the next
        // check. Only a real install prompt needs a durable opt-out on cancel.
        if (status?.cliState !== 'missing') return toggleResult(cliFailure(status, 'probe'))
        await saveEnabled(kind, false)
        if (cancelled()) return cancel()
        // Dependency approval belongs to the native prompt, never the renderer.
        const { dependency, ...installPlan } = getCliInstallPlan(kind, dataDir)
        if (status.binaryOverride) Object.assign(installPlan, manualReason('fixPath'))
        if (!offer || installPlan.manualReason) {
          if (!installPlan.manualReason && valid()) offers.set(kind, {
            plan: { ...installPlan }, dependency, valid, expires: Date.now() + 120_000, retry: providerManager.canRetryManagedCli(kind)
          })
          return toggleResult({ installPlan })
        }
        if (!current() || !(await askInstall(kind, offer, current)) || !current()) return cancel()

        // The CLI may have been installed manually while the dialog was open.
        status = await probe()
        if (!current()) return cancel()
        if (status?.cliState === 'missing' && !status.binaryOverride) {
          const retryInvalid = providerManager.canRetryManagedCli(kind)
          if (status.cliError && !retryInvalid) return toggleResult(cliFailure(status, 'probe'))
          if (retryInvalid !== offer.retry) return cancel()
          providerManager.setInstalling(kind, true)
          try {
            progress('installing')
            if (!current()) return cancel()
            await runtime.installCli(kind, dataDir, { retryInvalid, approvedDependency: offer.dependency?.source })
          } catch (error) {
            // The installer returns sanitized diagnostics only. Never forward a
            // subprocess error, its command or its environment from a probe.
            return toggleResult(installFailure(error))
          } finally {
            providerManager.setInstalling(kind, false)
          }
          progress('verifying')
          status = await probe()
        }
        if (!status?.installed) return toggleResult(cliFailure(status, 'recheck'))
      }
      if (cancelled()) return cancel()
      await saveEnabled(kind, true)
      savedEnable = true
      if (cancelled() || !providerManager.canLaunch(kind)) {
        await saveEnabled(kind, false)
        return toggleResult(cancelled() ? { cancelled: true } : uiFailure('cliChanged'))
      }
      return toggleResult()
    } catch {
      if (savedEnable) await saveEnabled(kind, false).catch(() => undefined)
      return toggleResult(uiFailure('cliSave'))
    }
  }
  ipcMain.handle(IIPARK_IPC.PROVIDERS_TOGGLE, async (
    event, kind: AgentKind, enabled: boolean, options?: { requestInstall?: boolean }
  ) => {
    if (!isAgentKind(kind)) {
      throw uiError('engine', new Error(getMainLocale().startsWith('zh') ? '不支持的代理引擎类型。' : `Unsupported agent kind: ${String(kind)}`))
    }
    const parent = runtime.getMainWindow()
    const frame = event?.senderFrame
    const valid = () => {
      try {
        if (runtime.isDisposing?.()) return false
        if (!parent) return Boolean(runtime.confirmCliInstall && !runtime.getMainWindow())
        return parent === runtime.getMainWindow() && !parent.isDestroyed() && !parent.webContents.isDestroyed() &&
          event.sender === parent.webContents && !!frame && frame === parent.webContents.mainFrame && !frame.detached
      } catch { return false }
    }
    const pending = toggles.get(kind)
    if (enabled !== true) {
      offers.delete(kind)
      if (pending) pending.cancelled = true
      await saveEnabled(kind, false)
      return toggleResult()
    }
    const request = options?.requestInstall === true
    if (request && !valid()) return toggleResult({ cancelled: true })
    if (pending) return pending.result
    const offer = request ? offers.get(kind) : undefined
    offers.delete(kind)
    if (request && (!offer || !offer.valid() || Date.now() >= offer.expires)) return toggleResult({ cancelled: true })
    const operation = {
      cancelled: false,
      result: enable(kind, offer, valid, (): boolean => operation.cancelled || (request && !valid()))
    }
    toggles.set(kind, operation)
    try {
      return await operation.result
    } finally {
      toggles.delete(kind)
    }
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_RUN_ACTION, async (_e, input: ProviderRunActionInput) => {
    const res = await providerManager.runAction(input)
    agentEngine?.rescheduleAllWorkWakes?.(input.agentType)
    runtime.notifyCompanyAgentAvailability?.()
    return res
  })
  ipcMain.handle(IIPARK_IPC.PROVIDERS_QUOTA, (_e, opts?: RefreshQuotaOptions) =>
    opts?.force ? quotaManager.refresh(opts) : Promise.resolve(quotaManager.getState())
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_REFRESH_QUOTA, (_e, opts?: RefreshQuotaOptions) =>
    quotaManager.refresh({ ...opts, force: true })
  )

  // ─── Settings IPC ─────────────────────────────────────────────────────
  // `ipcMain` is already wrapped with `createTrustedIpc(ipc, isMainFrame, ...)`.
  runtime.language?.register(ipcMain)
  ipcMain.handle(IIPARK_IPC.SETTINGS_GET, async () => {
    await providerManager.getProviders()
    return providerManager.effectiveSettings()
  })
  const confirmSensitiveSettings = async (
    event: Electron.IpcMainInvokeEvent,
    sensitiveChanges: readonly string[]
  ): Promise<boolean> => {
    try {
      if (runtime.isDisposing?.()) return false
      if (runtime.confirmSensitiveSettings) {
        return (await runtime.confirmSensitiveSettings(sensitiveChanges)) === true
      }
      const parent = runtime.getMainWindow?.()
      if (!parent || parent.isDestroyed() || !isMainFrame(event)) return false
      const { dialog } = await import('electron')
      const { response } = await dialog.showMessageBox(parent, sensitiveAgentConfigDialog(sensitiveChanges))
      if (response !== 1) return false
      return !runtime.isDisposing?.() && !parent.isDestroyed() && parent === runtime.getMainWindow?.() && isMainFrame(event)
    } catch {
      return false
    }
  }
  ipcMain.handle(IIPARK_IPC.SETTINGS_UPDATE, async (event, patch: UpdateAppSettingsPatch) => {
    const previous = settingsStore.getSync()
    const sensitiveChanges = detectSensitiveAgentConfigChanges(previous, patch)
    if (sensitiveChanges.length > 0) {
      const confirmed = await confirmSensitiveSettings(event, sensitiveChanges)
      if (!confirmed) {
        throw uiError(
          'cliSave',
          new Error(
            getMainLocale().startsWith('zh')
              ? '已取消更改代理可执行配置。'
              : 'Canceled agent executable configuration change.'
          )
        )
      }
    }
    // A generic settings save must never activate an unverified provider or
    // persist the temporary disabled state returned during discovery.
    await settingsStore.update({ ...patch, enabledAgents: undefined })
    if (patch.customAcpAgents) agentEngine.syncCustomAgents()
    if (patch.agentBinaryOverrides || patch.agentExtraEnv || patch.customAcpAgents) {
      offers.clear()
      for (const op of toggles.values()) op.cancelled = true
      providerManager.invalidateDetection()
      agentEngine.invalidateProviderCache()
      await providerManager.refresh({ refresh: true, probeAuth: false })
      runtime.notifyCompanyAgentAvailability?.()
    }
    if (patch.customAcpAgents) {
      quotaManager.onAgentsChanged(previous)
    }
    return providerManager.effectiveSettings()
  })

  const waitEngine = () => (runtime.ensureEngineReady ? runtime.ensureEngineReady() : Promise.resolve())

  // ─── Sessions IPC ──────
  ipcMain.handle(IIPARK_IPC.SESSIONS_LIST, async (_e, spaceKey?: string) => {
    await waitEngine()
    const space = spaceKey ? normalizeSpaceKey(spaceKey) : spaceManager.getActiveSpaceKey()
    const sessions = await agentEngine.listSessions(space)
    if (sessions.some(s => s.bossChat || s.employeeChatBotId)) {
      const { unreadReplies } = await conversationReads.get(space)
      for (const s of sessions) {
        if (s.bossChat) s.bossUnread = !!unreadReplies[s.id]
        if (s.employeeChatBotId) s.unreadReplyCount = unreadReplies[s.id] ?? 0
      }
    }
    return sessions
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_LIST_WORK_ITEMS, async (_e, space: string) => {
    await waitEngine()
    if (typeof space !== 'string' || !canUseActiveAgentSpace(space)) throw unavailableSpaceErr()
    return agentEngine.listWorkItems(space)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_UPDATE_DELIVERY, async (_event, id: string, itemId: string, version: number, action: unknown) => {
    await waitEngine()
    if (typeof id !== 'string' || typeof itemId !== 'string' || !Number.isSafeInteger(version) ||
        (action !== 'accept' && action !== 'archive' && action !== 'restore') || !agentEngine.canControlChat(id)) throw unavailableSpaceErr()
    await agentEngine.updateDelivery(id, itemId, version, action)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_READ_WORK_ITEM, async (_e, id: string, entryId: string) => {
    await waitEngine()
    if (!agentEngine.canControlChat(id) || typeof entryId !== 'string' || !entryId) throw unavailableSpaceErr()
    await agentEngine.readWorkItem(id, entryId)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_READ_BOSS_REPLY, async (_e, id: string, messageId: string) => {
    await waitEngine()
    // Validate the live reply and enqueue the clear without yielding between
    // them. A new answer can arrive after an async snapshot has been cloned.
    const session = agentEngine.replyReceiptSync(id)
    if (!session || !canUseActiveAgentSpace(session.spaceKey)) throw unavailableSpaceErr()
    if (!messageId || session.messageId !== messageId) return
    await conversationReads.update(session.spaceKey, { clearUnreadReplySessionIds: [id] })
    if (session.employeeChatBotId && !session.employeeHomeChat && canUseActiveAgentSpace(session.spaceKey)) {
      broadcast(IIPARK_IPC.SESSIONS_EVENT, {
        type: 'employee_reply_read', sessionId: id, employeeChatBotId: session.employeeChatBotId,
        spaceKey: normalizeSpaceKey(session.spaceKey)
      } satisfies AgentStreamEvent)
    }
    if (session.employeeChatBotId) companyFor(session.spaceKey!).onBotSessionsChanged({ immediate: true })
  })
  // Only serialize admission. A worker running for a conversation never holds this lock.
  const admittingChats = runtime.admittingChats ?? new Set<string>()
  ipcMain.handle(IIPARK_IPC.SESSIONS_OPEN_BOSS_CHAT, async (_e, spaceKey: string, agentType: AgentKind) => {
    await waitEngine()
    if (typeof spaceKey !== 'string' || !canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    if (!providerManager.getCachedProvidersSync().length) {
      await providerManager.getProviders({ probeAuth: false })
    }
    if (!isAgentKind(agentType) || !agentEnabled(providerManager.effectiveSettings().enabledAgents, agentType)) {
      throw uiError('enableEngine', new Error('请先启用所选代理。'))
    }
    const { session } = await agentEngine.openSession({
      spaceKey, agentType, permissionMode: 'ask', reuseEmpty: true, titleSource: 'default'
    }, { bossChat: true })
    return session
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_SET_BOSS_PROJECT, async (_e, id: string, projectId: string | null) => {
    await waitEngine()
    if (typeof id !== 'string' || !id || admittingChats.has(id)) throw new Error(tMain('engine.busySend'))
    admittingChats.add(id)
    try {
      const session = await agentEngine.getSession(id)
      if (!session?.bossChat || !canUseActiveAgentSpace(session.spaceKey)) throw unavailableSpaceErr()
      if (session.status === 'running' || session.status === 'waiting_approval') throw new Error(tMain('engine.busySend'))
      const project = projectStore.getSync(projectId, session.spaceKey)
      if (projectId !== null && (!project || project.archived)) throw uiError('project', new Error('项目不可用。'))
      // Only a registered project can supply a working directory.
      await agentEngine.updateSession(id, { projectId, workspacePath: project?.folderPath ?? null })
    } finally {
      admittingChats.delete(id)
    }
  })
  // Both chat creation and deletion handover hold the employee lifecycle lock here.
  const createEmployeeChatLocked = async (spaceKey: string, botId: string, home = false, previous?: LocalSession) => {
    if (!canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    const person = companyFor(spaceKey).people.getEmployee(botId)
    if (!person || person.retired) throw uiError('employee', new Error(getMainLocale().startsWith('zh') ? '找不到在职员工。' : 'Active employee not found.'))
    const { session } = await agentEngine.openSession({
      ...employeeSessionConfig(previous ?? person.config, person.inheritedPermissionMode),
      spaceKey
    }, { employeeChatBotId: person.botId, employeeHomeChat: home || undefined })
    return session
  }
  const openEmployeeChat = async (spaceKey: string, botId: string, home: boolean, expectedId?: string) => {
    await waitEngine()
    if (!canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    const space = normalizeSpaceKey(spaceKey)
    const company = companyFor(space)
    await company.ensureLoaded()
    if (expectedId !== undefined && (typeof expectedId !== 'string' || !expectedId || admittingChats.has(expectedId))) {
      throw uiError('homeWait', new Error('主聊天正在处理消息，请稍后再切换。'))
    }
    if (expectedId) admittingChats.add(expectedId)
    try {
      return await company.people.withBotLifecycleLock(botId, async () => {
        const person = company.people.getEmployee(botId)
        if (!person || person.retired || !canUseActiveAgentSpace(space)) throw unavailableSpaceErr()
        if (!home) return createEmployeeChatLocked(space, botId)
        const current = agentEngine.listBotSessionsSync(space).find(s => s.employeeChatBotId === botId && s.employeeHomeChat)
        if (expectedId !== undefined && expectedId !== current?.id) throw uiError('homeChanged', new Error('主聊天已变化，请重新打开。'))
        if (current && !expectedId) return structuredClone(current)
        if (current && (current.status === 'running' || current.status === 'waiting_approval' ||
            current.messages.some(messageHasPendingPrompt))) throw uiError('busy', new Error('请先结束当前回复或处理待确认请求。'))
        const next = await createEmployeeChatLocked(space, botId, true, current)
        if (current) await agentEngine.replaceBotHome(current.id, next.id)
        company.onBotSessionsChanged({ immediate: true })
        return next
      })
    } finally {
      if (expectedId) admittingChats.delete(expectedId)
    }
  }
  ipcMain.handle(IIPARK_IPC.SESSIONS_MANAGE_EMPLOYEE_CHAT, async (
    _e, spaceKey: string, botId: string, sessionId: string, change: EmployeeChatChange
  ) => {
    await waitEngine()
    if (typeof spaceKey !== 'string' || spaceKey !== normalizeSpaceKey(spaceKey) ||
        !canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    const zh = getMainLocale().startsWith('zh')
    if (typeof botId !== 'string' || !botId.trim() || typeof sessionId !== 'string' ||
        !sessionId.trim() || /[\\/\0]/.test(sessionId)) throw new Error(tMain('engine.sessionNotFound'))
    if (change?.action === 'rename') {
      if (typeof change.title !== 'string' || !change.title.trim()) {
        throw uiError('chatName', new Error(zh ? '会话名称不能为空。' : 'Enter a conversation name.'))
      }
    } else if (
      change?.action !== 'delete' &&
      change?.action !== 'focus' &&
      change?.action !== 'close' &&
      change?.action !== 'reopen' &&
      !(change?.action === 'pin' && typeof change.pinned === 'boolean')
    ) {
      throw uiError('chatAction', new Error(zh ? '无效的会话操作。' : 'Invalid conversation action.'))
    }
    if (change.action !== 'focus') {
      if (admittingChats.has(sessionId)) throw uiError('chatWait', new Error(zh ? '正在发送消息或切换主聊天，请稍后再试。' : 'A send or home chat change is in progress.'))
      admittingChats.add(sessionId)
    }
    try {
      const company = companyFor(spaceKey)
      await company.ensureLoaded()
      await company.people.withBotLifecycleLock(botId, async () => {
        const bot = company.people.getEmployee(botId)
        if (!bot || bot.retired || !canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
        await agentEngine.manageEmployeeChat(spaceKey, botId, sessionId, change,
          () => createEmployeeChatLocked(spaceKey, botId, true))
      })
      if (change.action === 'delete') {
        runtime.forgetSessionUsage?.(sessionId)
        await conversationReads.update(spaceKey, { clearUnreadReplySessionIds: [sessionId] })
      }
      if (change.action !== 'focus') company.onBotSessionsChanged({ immediate: true })
    } finally {
      if (change.action !== 'focus') admittingChats.delete(sessionId)
    }
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_CREATE_EMPLOYEE_CHAT, (_e, spaceKey: string, botId: string) =>
    openEmployeeChat(spaceKey, botId, false))
  ipcMain.handle(IIPARK_IPC.SESSIONS_OPEN_HOME_CHAT, (_e, spaceKey: string, botId: string, expectedId?: string) =>
    openEmployeeChat(spaceKey, botId, true, expectedId))
  ipcMain.handle(IIPARK_IPC.SESSIONS_GET, async (_e, sessionId: string) => {
    await waitEngine()
    const session = await agentEngine.getSession(sessionId)
    if (session?.usage && runtime.enrichSessionUsage) {
      const normalized = runtime.enrichSessionUsage(sessionId, session.usage)
      if (normalized !== session.usage) return { ...session, usage: normalized }
    }
    return session
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_IMAGE, async (_e, sessionId: string, filePath: string) => {
    await waitEngine()
    return agentEngine.previewGeneratedImage(sessionId, filePath)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_VISUALIZATION, async (_e, sessionId: string, filePath: string) => {
    await waitEngine()
    return agentEngine.previewVisualization(sessionId, filePath)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_TOOL_APP, async (_event, sessionId: string, callId: string) => {
    await waitEngine()
    return agentEngine.previewToolApp(sessionId, callId)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_SEND, async (_event, input: IIParkSessionSendInput) => {
    await waitEngine()
    if (!input || typeof input.sessionId !== 'string' || !input.sessionId.trim()) {
      return { ok: false, ...uiFailure('sessionNotFound') }
    }
    const { sessionId, ...msgInput } = input
    if (!agentEngine.canControlChat(sessionId)) throw unavailableSpaceErr()
    if (admittingChats.has(sessionId)) return { ok: false, ...uiFailure('busySend') }
    admittingChats.add(sessionId)
    try {
      const reply = msgInput.deliveryReply
      if (reply) {
        if (typeof reply.itemId !== 'string' || !Number.isSafeInteger(reply.version) ||
            (reply.revise !== undefined && typeof reply.revise !== 'boolean') || typeof msgInput.text !== 'string' ||
            msgInput.automated || msgInput.queuedId) throw unavailableSpaceErr()
        return await agentEngine.replyToDelivery(sessionId, msgInput)
      }
      return await agentEngine.sendMessage(sessionId, msgInput)
    } finally {
      admittingChats.delete(sessionId)
    }
  })
  const checkChat = async (id: string) => {
    await waitEngine()
    const session = await agentEngine.getSession(id)
    if (!(session?.employeeChatBotId || session?.bossChat) || !canUseActiveAgentSpace(session.spaceKey) ||
        session.status === 'running' || session.status === 'waiting_approval') throw uiException('busySend')
  }
  ipcMain.handle(IIPARK_IPC.SESSIONS_COMPACT, async (_e, id: string) => {
    await checkChat(id)
    return agentEngine.compactSession(id)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_FORK, async (_e, id: string) => {
    await checkChat(id)
    return agentEngine.forkSession(id)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_ABORT, async (_e, sessionId: string) => {
    await waitEngine()
    if (typeof sessionId !== 'string' || !sessionId.trim()) return { ok: false }
    if (!agentEngine.canControlChat(sessionId)) throw unavailableSpaceErr()
    return agentEngine.abortTurn(sessionId)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_RESPOND_APPROVAL, async (_e, input: IIParkRespondApprovalInput) => {
    await waitEngine()
    if (!input || typeof input.sessionId !== 'string' || !input.sessionId.trim()) {
      return { ok: false, error: tMain('engine.sessionNotFound') }
    }
    if (!agentEngine.canControlChat(input.sessionId, true)) throw unavailableSpaceErr()
    return agentEngine.respondApproval(input.sessionId, input.approvalId, input.decision, input.formValues)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_RESPOND_QUESTION, async (_e, input: IIParkRespondQuestionInput) => {
    await waitEngine()
    if (!input || typeof input.sessionId !== 'string' || !input.sessionId.trim()) {
      return { ok: false, error: tMain('engine.sessionNotFound') }
    }
    const { sessionId, questionId, ...answer } = input
    if (!agentEngine.canControlChat(sessionId, true)) throw unavailableSpaceErr()
    return agentEngine.respondAskQuestion(sessionId, questionId, answer)
  })
  ipcMain.handle(
    IIPARK_IPC.SESSIONS_SWITCH_CONFIG,
    async (_e, sessionId: string, patch: SwitchSessionConfigPatch) => {
      await waitEngine()
      if (typeof sessionId !== 'string' || !sessionId.trim()) return null
      if (!agentEngine.canControlChat(sessionId)) throw unavailableSpaceErr()
      return agentEngine.switchConfig(sessionId, patch)
    }
  )

  // ─── Workspace IPC ────────────────────────────────────────────────────
  registerWorkspacePanel(ipcMain, runtime)
  ipcMain.handle(IIPARK_IPC.WORKSPACE_SAVE_CLIPBOARD_IMAGE, (_e, input: SaveClipboardImageInput) =>
    agentEngine.saveClipboardImage(input)
  )
  ipcMain.handle(IIPARK_IPC.WORKSPACE_SAVE_ATTACHMENT_FILE, (_event, source: string, mimeType: string) => {
    return agentEngine.saveAttachmentFile(source, mimeType)
  })
  ipcMain.handle(IIPARK_IPC.WORKSPACE_SEARCH_FILES, (_e, kind: AgentKind, cwd: string | undefined, query: string) => {
    if (!isAgentKind(kind) || typeof query !== 'string') throw uiError('fileQuery', new Error('无效的文件查询'))
    return agentEngine.searchFiles(kind, cwd ?? '', query)
  })
  ipcMain.handle(IIPARK_IPC.WORKSPACE_READ_FILE, (_e, workspacePath: string, filePath: string) =>
    agentEngine.previewWorkspaceFile(workspacePath, filePath)
  )
  ipcMain.handle(IIPARK_IPC.WORKSPACE_OPEN_EXTERNAL, async (_e, url: string) => {
    const safeUrl = isSafeExternalUrl(url)
    if (!safeUrl) return { ok: false }
    await deps.openExternalUrl(safeUrl)
    return { ok: true }
  })
  ipcMain.handle(IIPARK_IPC.WORKSPACE_REVEAL_IN_FINDER, (_e, targetPath: string) =>
    deps.revealInFinder(agentEngine.authorizeReveal(targetPath))
  )
}
