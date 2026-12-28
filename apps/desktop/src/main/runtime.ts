import { uiError, uiException, uiHandlers, uiText, uiFailure, cliFailure, installFailure, manualReason, type FailureNotice } from './ui-error.js'
import { errorFromMainResult } from '../shared/main-display.js'
import { employeeContext } from './agents/edition-dialogue.js'
import { prepareDataRoot } from './data-root.js'
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import type { BrowserWindow, IpcMain } from 'electron'
import { agentName, isAgentKind } from '@iipark/protocol'
import { agentEnabled, hasManagedAccounts, isDedicatedProvider } from '../shared/agents.js'
import type { AgentModelSelection } from '../shared/company.js'
import type { SkillInstallAction, SkillLibraryAction } from '../shared/skill-library.js'
import { employeeSessionConfig, officePromptSelection, type ProjectMountAccess } from '../shared/employees.js'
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
  SetProviderEnabledResult,
  SwitchSessionConfigPatch,
  UpdateAppSettingsPatch,
  UpdateProjectPatch
} from '../shared/types.js'
import { AgentAccountManager } from './agents/accounts.js'
import type { SecretSealer } from './agents/agy-credentials.js'
import { LocalAgentEngine } from './agents/engine.js'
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
import { briefingText, installDialog } from './native-ui.js'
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
  appVersion: string
  broadcast: (channel: string, payload: unknown) => void
  isWindowActive: () => boolean
  getMainWindow: () => BrowserWindow | null
  notify?: (title: string, body: string) => void
  sealer?: SecretSealer
  startSubagentServer?: boolean
  startQuotaPolling?: boolean
  confirmCliInstall?: (kind: AgentKind, plan: InstallPlan, dependency?: CliDependency) => Promise<boolean>
  installCli?: typeof installManagedCli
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
  readonly providerManager: ProviderManager
  readonly isDisposing?: () => boolean
  readonly confirmCliInstall?: IIParkRuntimeOptions['confirmCliInstall']
  readonly installCli: NonNullable<IIParkRuntimeOptions['installCli']>
  readonly accountManager: AgentAccountManager
  readonly quotaManager: QuotaManager
  readonly canUseActiveAgentSpace: (spaceKey: string | undefined) => boolean
  readonly companyFor: (spaceKey: string) => CompanyService
  readonly getLoadedCompany: (spaceKey: string) => CompanyService | undefined
  readonly resolveLocalProjects: (
    items: readonly { projectId: string; access?: ProjectMountAccess }[],
    spaceKey: string,
    existing?: ProjectMount[]
  ) => Promise<ProjectMount[]>
  readonly broadcast: (channel: string, payload: unknown) => void
  dispose(): Promise<void>
}

export interface RegisterIIParkIpcDeps {
  isMainFrame?: (event: Electron.IpcMainInvokeEvent) => boolean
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

  prepareDataRoot(dataDir)
  const settingsStore = new SettingsStore(dataDir)
  await settingsStore.init()
  const language = createMainLanguage(
    settingsStore,
    options.systemLanguages ?? (() => [Intl.DateTimeFormat().resolvedOptions().locale]),
    state => broadcast(IIPARK_IPC.LANGUAGE_CHANGED, state)
  )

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
  await spaceManager.init()

  const conversationReads = new ConversationReadStore(spaceManager)
  const projectStore = new ProjectStore(spaceManager)
  // A failed read remains uncached. The first snapshot can display the error
  // in the existing retry screen instead of leaving the process windowless.
  await projectStore.init().catch(error => {
    if (!(error instanceof ProjectListReadError)) throw error
  })

  const worktreeManager = new WorktreeManager(dataDir)
  const personalWorktrees = new PersonalWorktrees(worktreeManager.getWorktreesRoot())

  const companyCores = new Map<string, CompanyCore>()
  const companies = new Map<string, CompanyService>()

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

  const skillLibrary = new SkillLibrary({
    onInstalled: rememberImport, onRemoved: forgetInstall,
    spaceManager, projectStore, peopleFor: key => companyCore(key).people,
    providerHome: kind => agentEnabled(effectiveSettings().enabledAgents, kind) && accountManagerRef?.getActiveAccountIdSync(kind)
      ? accountManagerRef.getAgentHomeDirSync(kind) : undefined,
    canUse: key => !isDisposing && canUseActiveAgentSpace(key)
  })
  const agentEngine = new LocalAgentEngine({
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
      const normalizedSpace = eventSpaceKey ? normalizeSpaceKey(eventSpaceKey) : undefined
      const company = normalizedSpace ? companies.get(normalizedSpace) : undefined
      company?.onAgentEvent(event)
      if ((event.employeeChatBotId || event.rootSessionId) && (
        event.type === 'turn_preparing' || event.type === 'turn_started' || event.type === 'turn_completed' ||
        event.type === 'turn_failed' || event.type === 'queue_updated' || event.type === 'subagent_updated' ||
        event.type === 'approval_requested' || event.type === 'approval_resolved' ||
        event.type === 'ask_question_requested' || event.type === 'ask_question_resolved' ||
        event.type === 'session_title_updated' || event.type === 'work_items_updated'
      )) company?.onBotSessionsChanged()
      if ((event.bossChat || event.employeeChatBotId) && normalizedSpace &&
          ((event.type === 'turn_completed' && !event.silent) || event.type === 'turn_failed') &&
          agentEngine.shouldUpdateReplyStatus(event)) {
        const needsReview = event.type === 'turn_failed' || (!event.stopped && event.sessionStatus === 'idle')
        void conversationReads.update(normalizedSpace, needsReview
          ? { incrementUnreadReplies: { [event.sessionId]: 1 } }
          : { clearUnreadReplySessionIds: [event.sessionId] }
        ).then(() => {
          if (event.employeeChatBotId) company?.onBotSessionsChanged()
        }).catch(err => console.warn('[chat] Failed to save reply status', err))
      }
      if (normalizedSpace && !canUseActiveAgentSpace(normalizedSpace)) return
      broadcast(IIPARK_IPC.SESSIONS_EVENT, event)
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
      quotaManagerRef?.onAccountChanged(provider)
      const key = accountManager.accountKey(provider)
      const publish = (update: ProviderUpdate) => {
        if (!isDisposing && key === accountManager.accountKey(provider)) broadcast(PROVIDERS_UPDATED, update)
      }
      // Publish the login check immediately, even if loading the model list takes longer.
      if (!probingLocal) {
        void providerManager.refresh({ refresh: true, probeAuth: true, agentType: provider })
          .then(providers => publish({ providers })).catch(() => undefined)
      }
      void agentEngine.getModelCatalog({ refresh: true, agentType: provider })
        .then(catalog => publish({ catalog }), () => publish({ catalog: agentEngine.getCachedCatalogsSync() }))
    }
  })
  accountManagerRef = accountManager
  await accountManager.init()
  // Bot turns resume inside this runtime, before the first window opens.
  // effectiveSettings only enables CLIs whose local probe has completed.
  if (options.startSubagentServer !== false) await providerManager.getProviders({ probeAuth: false })
  await agentEngine.init()
  await conversationReads.get(spaceManager.getActiveSpaceKey())
  accountManager.subscribe(state => broadcast(ACCOUNTS_UPDATED, state))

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
          if (existing) return existing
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
      getDefaultSelection: defaultCompanySelection
    })
    companies.set(normalized, service)
    return service
  }

  if (await subagentReady) {
    await agentEngine.restoreBotSessions(async (space, botId) => {
      const company = companyFor(space)
      await company.ensureLoaded()
      const bot = company.people.getEmployee(botId)
      return !!bot && !bot.retired && canUseActiveAgentSpace(space)
    }).catch(error => console.warn('[iipark-main] Could not resume Bot conversations:', error))
  }

  async function dispose(): Promise<void> {
    if (isDisposing) return
    isDisposing = true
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
    providerManager,
    isDisposing: () => isDisposing,
    confirmCliInstall: options.confirmCliInstall,
    installCli: options.installCli ?? installManagedCli,
    accountManager,
    quotaManager,
    canUseActiveAgentSpace,
    companyFor,
    getLoadedCompany: (spaceKey) => companies.get(normalizeSpaceKey(spaceKey)),
    resolveLocalProjects,
    broadcast,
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

  const ipcMain = uiHandlers(ipc)
  const unavailableSpaceErr = () =>
    uiError('space', new Error(getMainLocale().startsWith('zh') ? '工作空间不可用。' : 'Workspace space is not active.'))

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

  ipcMain.handle(IIPARK_IPC.SKILLS_INSTALLS, (event, space: string, action: SkillInstallAction) => {
    if (!deps.isMainFrame?.(event)) throw unavailableSpaceErr()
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
  function consumeFolder(space: string, folder?: string | null, current?: string | null) {
    if (!canUseActiveAgentSpace(space)) throw unavailableSpaceErr()
    if (folder == null || folder === '' || folder === current) return
    if (!picked || picked.space !== space || picked.folder !== folder || stableDirectory(folder) !== folder) {
      throw new Error(tMain('workspace.outsideRoot'))
    }
    picked = undefined
  }
  ipcMain.handle(IIPARK_IPC.PROJECTS_CREATE, async (_e, input: CreateProjectInput) => {
    const spaceKey = spaceManager.getActiveSpaceKey()
    consumeFolder(spaceKey, input.folderPath)
    const created = await projectStore.create({ ...input, spaceKey })
    await getLoadedCompany(spaceKey)?.onProjectsChanged().catch(() => undefined)
    return created
  })
  ipcMain.handle(IIPARK_IPC.PROJECTS_UPDATE, async (_e, id: string, patch: UpdateProjectPatch) => {
    const spaceKey = spaceManager.getActiveSpaceKey()
    consumeFolder(spaceKey, patch.folderPath, projectStore.getSync(id, spaceKey)?.folderPath)
    const updated = await projectStore.update(id, patch)
    if (updated) {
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
  ipcMain.handle(IIPARK_IPC.PROVIDERS_LIST, (_e, opts?: ListProvidersOptions) =>
    providerManager.getProviders(opts)
  )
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
  ipcMain.handle(IIPARK_IPC.PROVIDERS_FINISH_LOGIN, (_e, input: FinishAgentAccountLoginInput) =>
    accountManager.finishLogin(input)
  )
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
  const askInstall = async (kind: AgentKind, offer: Offer) => {
    try {
      if (!offer.valid()) return false
      const { plan, dependency } = offer
      if (runtime.confirmCliInstall) return await runtime.confirmCliInstall(kind, { ...plan }, dependency && { ...dependency }) === true
      const { dialog } = await import('electron')
      const parent = runtime.getMainWindow()
      if (!parent || !offer.valid()) return false
      const { response } = await dialog.showMessageBox(parent, installDialog(agentName(kind), plan.source, plan.target, dependency))
      return response === 1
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
        if (!current() || !(await askInstall(kind, offer)) || !current()) return cancel()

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
  ipcMain.handle(IIPARK_IPC.PROVIDERS_RUN_ACTION, (_e, input: ProviderRunActionInput) =>
    providerManager.runAction(input)
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_QUOTA, (_e, opts?: RefreshQuotaOptions) =>
    opts?.force ? quotaManager.refresh(opts) : Promise.resolve(quotaManager.getState())
  )
  ipcMain.handle(IIPARK_IPC.PROVIDERS_REFRESH_QUOTA, (_e, opts?: RefreshQuotaOptions) =>
    quotaManager.refresh({ ...opts, force: true })
  )

  // ─── Settings IPC ─────────────────────────────────────────────────────
  runtime.language?.register(ipcMain)
  ipcMain.handle(IIPARK_IPC.SETTINGS_GET, async () => {
    await providerManager.getProviders()
    return providerManager.effectiveSettings()
  })
  ipcMain.handle(IIPARK_IPC.SETTINGS_UPDATE, async (_e, patch: UpdateAppSettingsPatch) => {
    const previous = settingsStore.getSync()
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
    }
    if (patch.customAcpAgents) {
      quotaManager.onAgentsChanged(previous)
    }
    return providerManager.effectiveSettings()
  })

  // ─── Sessions IPC ──────
  ipcMain.handle(IIPARK_IPC.SESSIONS_LIST, async (_e, spaceKey?: string) => {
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
  ipcMain.handle(IIPARK_IPC.SESSIONS_LIST_WORK_ITEMS, (_e, space: string) => {
    if (typeof space !== 'string' || !canUseActiveAgentSpace(space)) throw unavailableSpaceErr()
    return agentEngine.listWorkItems(space)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_UPDATE_DELIVERY, async (event, id: string, itemId: string, version: number, action: unknown) => {
    if (event.sender !== runtime.getMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame ||
        typeof id !== 'string' || typeof itemId !== 'string' || !Number.isSafeInteger(version) ||
        (action !== 'accept' && action !== 'archive' && action !== 'restore') || !agentEngine.canControlChat(id)) throw unavailableSpaceErr()
    await agentEngine.updateDelivery(id, itemId, version, action)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_READ_WORK_ITEM, async (_e, id: string, entryId: string) => {
    if (!agentEngine.canControlChat(id) || typeof entryId !== 'string' || !entryId) throw unavailableSpaceErr()
    await agentEngine.readWorkItem(id, entryId)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_READ_BOSS_REPLY, async (_e, id: string, messageId: string) => {
    const session = await agentEngine.getSession(id)
    if (!(session?.bossChat || session?.employeeChatBotId) || !canUseActiveAgentSpace(session.spaceKey)) throw unavailableSpaceErr()
    // A delayed view of the previous answer must never clear the next answer.
    if (session.status === 'running' || session.status === 'waiting_approval' ||
        session.messages.at(-1)?.id !== messageId) return
    await conversationReads.update(session.spaceKey, { clearUnreadReplySessionIds: [id] })
    if (session.employeeChatBotId && !session.employeeHomeChat && canUseActiveAgentSpace(session.spaceKey)) {
      broadcast(IIPARK_IPC.SESSIONS_EVENT, {
        type: 'employee_reply_read', sessionId: id, employeeChatBotId: session.employeeChatBotId,
        spaceKey: normalizeSpaceKey(session.spaceKey)
      } satisfies AgentStreamEvent)
    }
    if (session.employeeChatBotId) companyFor(session.spaceKey!).onBotSessionsChanged()
  })
  // Only serialize admission. A worker running for a conversation never holds this lock.
  const admittingChats = new Set<string>()
  ipcMain.handle(IIPARK_IPC.SESSIONS_OPEN_BOSS_CHAT, async (_e, spaceKey: string, agentType: AgentKind) => {
    if (typeof spaceKey !== 'string' || !canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    if (!isAgentKind(agentType) || !agentEnabled(providerManager.effectiveSettings().enabledAgents, agentType)) {
      throw uiError('enableEngine', new Error('请先启用所选代理。'))
    }
    const { session } = await agentEngine.openSession({
      spaceKey, agentType, permissionMode: 'ask', reuseEmpty: true, titleSource: 'default'
    }, { bossChat: true })
    return session
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_SET_BOSS_PROJECT, async (_e, id: string, projectId: string | null) => {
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
        company.onBotSessionsChanged()
        return next
      })
    } finally {
      if (expectedId) admittingChats.delete(expectedId)
    }
  }
  ipcMain.handle(IIPARK_IPC.SESSIONS_MANAGE_EMPLOYEE_CHAT, async (
    _e, spaceKey: string, botId: string, sessionId: string, change: EmployeeChatChange
  ) => {
    if (typeof spaceKey !== 'string' || spaceKey !== normalizeSpaceKey(spaceKey) ||
        !canUseActiveAgentSpace(spaceKey)) throw unavailableSpaceErr()
    const zh = getMainLocale().startsWith('zh')
    if (typeof botId !== 'string' || !botId.trim() || typeof sessionId !== 'string' ||
        !sessionId.trim() || /[\\/\0]/.test(sessionId)) throw new Error(tMain('engine.sessionNotFound'))
    if (change?.action === 'rename') {
      if (typeof change.title !== 'string' || !change.title.trim()) {
        throw uiError('chatName', new Error(zh ? '会话名称不能为空。' : 'Enter a conversation name.'))
      }
    } else if (change?.action !== 'delete' && change?.action !== 'focus' && !(change?.action === 'pin' && typeof change.pinned === 'boolean')) {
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
        await conversationReads.update(spaceKey, { clearUnreadReplySessionIds: [sessionId] })
      }
      if (change.action !== 'focus') company.onBotSessionsChanged()
    } finally {
      if (change.action !== 'focus') admittingChats.delete(sessionId)
    }
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_CREATE_EMPLOYEE_CHAT, (_e, spaceKey: string, botId: string) =>
    openEmployeeChat(spaceKey, botId, false))
  ipcMain.handle(IIPARK_IPC.SESSIONS_OPEN_HOME_CHAT, (_e, spaceKey: string, botId: string, expectedId?: string) =>
    openEmployeeChat(spaceKey, botId, true, expectedId))
  ipcMain.handle(IIPARK_IPC.SESSIONS_GET, (_e, sessionId: string) => agentEngine.getSession(sessionId))
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_IMAGE, (_e, sessionId: string, filePath: string) =>
    agentEngine.previewGeneratedImage(sessionId, filePath)
  )
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_VISUALIZATION, (_e, sessionId: string, filePath: string) =>
    agentEngine.previewVisualization(sessionId, filePath)
  )
  ipcMain.handle(IIPARK_IPC.SESSIONS_PREVIEW_TOOL_APP, (event, sessionId: string, callId: string) =>
    event.sender === runtime.getMainWindow()?.webContents && event.senderFrame === event.sender.mainFrame
      ? agentEngine.previewToolApp(sessionId, callId) : null
  )
  ipcMain.handle(IIPARK_IPC.SESSIONS_SEND, async (event, input: IIParkSessionSendInput) => {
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
        if (event.sender !== runtime.getMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame ||
            typeof reply.itemId !== 'string' || !Number.isSafeInteger(reply.version) ||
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
    if (typeof sessionId !== 'string' || !sessionId.trim()) return { ok: false }
    if (!agentEngine.canControlChat(sessionId)) throw unavailableSpaceErr()
    return agentEngine.abortTurn(sessionId)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_RESPOND_APPROVAL, async (_e, input: IIParkRespondApprovalInput) => {
    if (!input || typeof input.sessionId !== 'string' || !input.sessionId.trim()) {
      return { ok: false, error: tMain('engine.sessionNotFound') }
    }
    if (!agentEngine.canControlChat(input.sessionId, true)) throw unavailableSpaceErr()
    return agentEngine.respondApproval(input.sessionId, input.approvalId, input.decision, input.formValues)
  })
  ipcMain.handle(IIPARK_IPC.SESSIONS_RESPOND_QUESTION, async (_e, input: IIParkRespondQuestionInput) => {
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
  ipcMain.handle(IIPARK_IPC.WORKSPACE_SAVE_ATTACHMENT_FILE, (event, source: string, mimeType: string) => {
    if (event.sender !== runtime.getMainWindow()?.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw unavailableSpaceErr()
    }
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
