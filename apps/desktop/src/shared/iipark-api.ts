import type { DeliveryAction, OfficeWorkItem } from './employees.js'
import type {
  CompanyCommandResult,
  CompanyQuery,
  CompanyRuntimeSnapshot,
  CompanyStreamEvent,
  RobotTraceResult,
  TaskDetail
} from './company.js'
import type {
  AddAgentAccountInput,
  ReauthenticateAgentAccountInput,
  FinishAgentAccountLoginInput,
  CancelAgentAccountLoginInput,
  RenameAgentAccountInput,
  RemoveAgentAccountInput,
  AgentAccountLoginStartResult,
  WorkspaceFileEntry,
  CompactSessionResult,
  AgentAccountMutationResult,
  AgentAccountsState,
  AgentCapabilitiesSnapshot,
  AgentKind,
  AgentModelCatalog,
  AgentStreamEvent,
  AiProviderStatus,
  ApprovalDecision,
  ApprovalFormValues,
  VisualizationPreview,
  AppSettings,
  LanguagePreference,
  CreateProjectInput,
  FilePreviewResult,
  GetCapabilitiesOptions,
  GetModelCatalogOptions,
  ListAgentAccountsOptions,
  ListProvidersOptions,
  LocalAttachment,
  LocalSession,
  LocalSessionSummary,
  PickFolderResult,
  Project,
  ProviderRunActionInput,
  ProviderRunActionResult,
  QuotaSummaryState,
  RefreshQuotaOptions,
  RespondAskQuestionInput,
  SaveClipboardImageInput,
  SelectAgentAccountInput,
  SendMessageInput,
  SendMessageResult,
  SetProviderEnabledResult,
  SwitchSessionConfigPatch,
  UpdateAppSettingsPatch,
  UpdateProjectPatch
} from './types.js'

/**
 * Shared IPC channel literals for IIPark main + preload.
 * Zero runtime imports so sandboxed preload bundles cleanly with only `electron`.
 */
export const ACCOUNTS_UPDATED = 'iipark:providers:accounts-updated'
export const PROVIDERS_UPDATED = 'iipark:providers:updated'
export type ProviderUpdate =
  | { providers: AiProviderStatus[] }
  | { catalog: Partial<Record<AgentKind, AgentModelCatalog>> }
export const QUOTA_UPDATED = 'iipark:providers:quota-updated'
export type EmployeeChatChange =
  | { action: 'focus' }
  | { action: 'rename'; title: string }
  | { action: 'pin'; pinned: boolean }
  | { action: 'delete' }

export const IIPARK_IPC = {
  APP_INFO: 'iipark:app:info',
  APP_LOCATE: 'iipark:app:locate',
  UPDATE_STATUS: 'iipark:updates:status',
  UPDATE_CHECK: 'iipark:updates:check',
  UPDATE_RESTART: 'iipark:updates:restart',
  UPDATE_CHANGED: 'iipark:updates:changed',

  // Aligned 1:1 with registerCompanyIpc in main/company/ipc.ts
  COMPANY_SNAPSHOT: 'iipark:company:snapshot',
  COMPANY_COMMAND: 'iipark:company:command',
  COMPANY_TASK_DETAIL: 'iipark:company:task-detail',
  COMPANY_ROBOT_TRACE: 'iipark:company:robot-trace',
  COMPANY_EVENT: 'iipark:company:stream',


  SKILLS_LIST: 'iipark:skills:list',
  SKILLS_CHANGE: 'iipark:skills:change',
  SKILLS_INSTALLS: 'iipark:skills:installs',
  PROJECTS_LIST: 'iipark:projects:list',
  PROJECTS_CREATE: 'iipark:projects:create',
  PROJECTS_UPDATE: 'iipark:projects:update',
  PROJECTS_DELETE: 'iipark:projects:delete',
  PROJECTS_PICK_FOLDER: 'iipark:projects:pick-folder',

  PROVIDERS_LIST: 'iipark:providers:list',
  PROVIDERS_CATALOG: 'iipark:providers:catalog',
  PROVIDERS_CAPABILITIES: 'iipark:providers:capabilities',
  PROVIDERS_ACCOUNTS: 'iipark:providers:accounts',
  PROVIDERS_SELECT_ACCOUNT: 'iipark:providers:select-account',
  PROVIDERS_ADD_ACCOUNT: 'iipark:providers:add-account',
  PROVIDERS_REAUTHENTICATE_ACCOUNT: 'iipark:providers:reauthenticate-account',
  PROVIDERS_FINISH_LOGIN: 'iipark:providers:finish-login',
  PROVIDERS_CANCEL_LOGIN: 'iipark:providers:cancel-login',
  PROVIDERS_RENAME_ACCOUNT: 'iipark:providers:rename-account',
  PROVIDERS_REMOVE_ACCOUNT: 'iipark:providers:remove-account',
  SESSIONS_COMPACT: 'iipark:sessions:compact',
  SESSIONS_FORK: 'iipark:sessions:fork',
  WORKSPACE_SEARCH_FILES: 'iipark:workspace:search-files',
  PROVIDERS_INSTALL_PROGRESS: 'iipark:providers:install-progress',
  PROVIDERS_TOGGLE: 'iipark:providers:toggle',
  PROVIDERS_RUN_ACTION: 'iipark:providers:run-action',
  PROVIDERS_QUOTA: 'iipark:providers:quota',
  PROVIDERS_REFRESH_QUOTA: 'iipark:providers:refresh-quota',

  LANGUAGE_GET: 'iipark:language:get',
  LANGUAGE_SET: 'iipark:language:set',
  LANGUAGE_CHANGED: 'iipark:language:changed',
  SETTINGS_GET: 'iipark:settings:get',
  SETTINGS_UPDATE: 'iipark:settings:update',

  SESSIONS_LIST: 'iipark:sessions:list',
  SESSIONS_OPEN_BOSS_CHAT: 'iipark:sessions:open-boss-chat',
  SESSIONS_READ_BOSS_REPLY: 'iipark:sessions:read-boss-reply',
  SESSIONS_READ_WORK_ITEM: 'iipark:sessions:read-work-item',
  SESSIONS_LIST_WORK_ITEMS: 'iipark:sessions:list-work-items',
  SESSIONS_UPDATE_DELIVERY: 'iipark:sessions:update-delivery',
  SESSIONS_SET_BOSS_PROJECT: 'iipark:sessions:set-boss-project',
  SESSIONS_MANAGE_EMPLOYEE_CHAT: 'iipark:sessions:manage-employee-chat',
  SESSIONS_CREATE_EMPLOYEE_CHAT: 'iipark:sessions:create-employee-chat',
  SESSIONS_OPEN_HOME_CHAT: 'iipark:sessions:open-home-chat',
  SESSIONS_GET: 'iipark:sessions:get',
  SESSIONS_SEND: 'iipark:sessions:send',
  SESSIONS_ABORT: 'iipark:sessions:abort',
  SESSIONS_RESPOND_APPROVAL: 'iipark:sessions:respond-approval',
  SESSIONS_RESPOND_QUESTION: 'iipark:sessions:respond-question',
  SESSIONS_SWITCH_CONFIG: 'iipark:sessions:switch-config',
  SESSIONS_EVENT: 'iipark:sessions:event',
  SESSIONS_PREVIEW_IMAGE: 'iipark:sessions:preview-image',
  SESSIONS_PREVIEW_VISUALIZATION: 'iipark:sessions:preview-visualization',
  SESSIONS_PREVIEW_TOOL_APP: 'iipark:sessions:preview-tool-app',

  WORKSPACE_PANEL: 'iipark:workspace:panel',
  WORKSPACE_SAVE_CLIPBOARD_IMAGE: 'iipark:workspace:save-clipboard-image',
  WORKSPACE_SAVE_ATTACHMENT_FILE: 'iipark:workspace:save-attachment-file',
  WORKSPACE_READ_FILE: 'iipark:workspace:read-file',
  WORKSPACE_OPEN_EXTERNAL: 'iipark:workspace:open-external',
  BROWSER_PAGES: 'iipark:browser:pages',
  BROWSER_OPEN: 'iipark:browser:open',
  BROWSER_CHANGED: 'iipark:browser:changed',
  BROWSER_ACTION: 'iipark:browser:action',
  BROWSER_COMPOSING: 'iipark:browser:composing',
  WORKSPACE_REVEAL_IN_FINDER: 'iipark:workspace:reveal-in-finder'
} as const

export interface IIParkAppInfo {
  version: string
  platform: string
  isMac: boolean
  dataDir: string
}

export type DesktopUpdateState =
  | { phase: 'unavailable' | 'idle' | 'checking' | 'current' | 'downloading' | 'failed' }
  | { phase: 'ready'; version: string }

export interface IIParkSessionSendInput extends SendMessageInput {
  sessionId: string
}

export interface IIParkRespondApprovalInput {
  sessionId: string
  approvalId: string
  decision: ApprovalDecision
  formValues?: ApprovalFormValues
}

export interface IIParkRespondQuestionInput extends RespondAskQuestionInput {
  sessionId: string
  questionId: string
}

export type DeviceLocation = { latitude: number; longitude: number } | 'denied' | 'unavailable'

export interface BossAccountStatus {
  user: { id: string; email: string } | null
  persistent: boolean
}

export interface BossAccountApi {
  status(): Promise<BossAccountStatus>
  sendCode(email: string): Promise<{ retryAfter: number; expiresIn: number }>
  verify(email: string, code: string): Promise<BossAccountStatus>
  logout(): Promise<{ revoked: boolean }>
}

export interface LanguageSnapshot {
  readonly preference: LanguagePreference
  readonly locale: import('@iipark/protocol').Locale
  readonly revision: number
}

export interface IIParkDesktopApi {
  language: {
    get(): Promise<LanguageSnapshot>
    set(preference: LanguagePreference): Promise<LanguageSnapshot>
    onChange(cb: (state: LanguageSnapshot) => void): () => void
  }
  bossAccount?: BossAccountApi
  browser: import('./browser.js').EmployeeBrowserApi
  updates: {
    status(): Promise<DesktopUpdateState>
    check(): Promise<void>
    restart(): Promise<void>
    onChange(cb: (state: DesktopUpdateState) => void): () => void
  }
  app: {
    info(): Promise<IIParkAppInfo>
    /** Estimated fraction of physical memory still available, including reclaimable pages. */
    memoryHeadroom(): number
    locate?(): Promise<DeviceLocation>
  }
  company: {
    snapshot(spaceKey: string): Promise<CompanyRuntimeSnapshot>
    command(query: CompanyQuery): Promise<CompanyCommandResult>
    taskDetail(spaceKey: string, taskId: string): Promise<TaskDetail>
    robotTrace(spaceKey: string, taskId: string, robotId: string): Promise<RobotTraceResult>
    onEvent(cb: (event: CompanyStreamEvent) => void): () => void
  }
  skills: import('./skill-library.js').SkillLibraryApi
  projects: {
    list(spaceKey?: string): Promise<Project[]>
    create(input: CreateProjectInput): Promise<Project>
    update(id: string, patch: UpdateProjectPatch): Promise<Project | null>
    delete(id: string): Promise<{ ok: boolean }>
    pickFolder(): Promise<PickFolderResult>
  }
  providers: {
    list(opts?: ListProvidersOptions): Promise<AiProviderStatus[]>
    catalog(opts?: GetModelCatalogOptions): Promise<Record<AgentKind, AgentModelCatalog>>
    capabilities(opts?: GetCapabilitiesOptions): Promise<Record<AgentKind, AgentCapabilitiesSnapshot>>
    accounts(opts?: ListAgentAccountsOptions): Promise<AgentAccountsState>
    selectAccount(input: SelectAgentAccountInput): Promise<AgentAccountMutationResult>
    addAccount(input: AddAgentAccountInput): Promise<AgentAccountLoginStartResult>
    reauthenticateAccount(input: ReauthenticateAgentAccountInput): Promise<AgentAccountLoginStartResult>
    finishLogin(input: FinishAgentAccountLoginInput): Promise<AgentAccountMutationResult>
    cancelLogin(input: CancelAgentAccountLoginInput): Promise<AgentAccountMutationResult>
    renameAccount(input: RenameAgentAccountInput): Promise<AgentAccountMutationResult>
    removeAccount(input: RemoveAgentAccountInput): Promise<AgentAccountMutationResult>
    onAccounts(cb: (state: AgentAccountsState) => void): () => void
    onProviderUpdate(cb: (update: ProviderUpdate) => void): () => void
    onQuota(cb: (state: QuotaSummaryState) => void): () => void
    onInstallProgress(listener: (event: { agentType: AgentKind; phase: 'installing' | 'verifying' }) => void): () => void
    toggle(kind: AgentKind, enabled: boolean, options?: { requestInstall?: boolean }): Promise<SetProviderEnabledResult>
    runAction(input: ProviderRunActionInput): Promise<ProviderRunActionResult>
    quota(opts?: RefreshQuotaOptions): Promise<QuotaSummaryState>
    refreshQuota(opts?: RefreshQuotaOptions): Promise<QuotaSummaryState>
  }
  settings: {
    get(): Promise<AppSettings>
    update(patch: UpdateAppSettingsPatch): Promise<AppSettings>
  }
  sessions: {
    list(spaceKey?: string): Promise<LocalSessionSummary[]>
    openBossChat(spaceKey: string, agentType: AgentKind): Promise<LocalSession>
    readBossReply(sessionId: string, messageId: string): Promise<void>
    readWorkItem(sessionId: string, entryId: string): Promise<void>
    listWorkItems(spaceKey: string): Promise<OfficeWorkItem[]>
    updateDelivery(sessionId: string, itemId: string, version: number, action: DeliveryAction): Promise<void>
    setBossProject(sessionId: string, projectId: string | null): Promise<void>
    manageEmployeeChat(spaceKey: string, botId: string, sessionId: string, change: EmployeeChatChange): Promise<void>
    createEmployeeChat(spaceKey: string, botId: string): Promise<LocalSession>
    openHomeChat(spaceKey: string, botId: string, expectedId?: string): Promise<LocalSession>
    get(sessionId: string): Promise<LocalSession | null>
    previewImage(sessionId: string, path: string): Promise<LocalAttachment>
    previewVisualization(sessionId: string, path: string): Promise<VisualizationPreview | null>
    previewToolApp(sessionId: string, callId: string): Promise<string | null>
    send(input: IIParkSessionSendInput): Promise<SendMessageResult>
    compact(sessionId: string): Promise<CompactSessionResult>
    fork(sessionId: string): Promise<LocalSession | null>
    abort(sessionId: string): Promise<{ ok: boolean }>
    respondApproval(input: IIParkRespondApprovalInput): Promise<{ ok: boolean; error?: string }>
    respondQuestion(input: IIParkRespondQuestionInput): Promise<{ ok: boolean; error?: string }>
    switchConfig(sessionId: string, patch: SwitchSessionConfigPatch): Promise<LocalSession | null>
    onEvent(cb: (event: AgentStreamEvent) => void): () => void
  }
  panel: import('./workspace-panel.js').WorkspacePanelAPI
  workspace: {
    pathForFile(file: File): string
    saveClipboardImage(input: SaveClipboardImageInput): Promise<LocalAttachment>
    saveAttachmentFile(file: File): Promise<LocalAttachment>
    searchFiles(kind: AgentKind, cwd: string | undefined, query: string): Promise<WorkspaceFileEntry[]>
    readFile(workspacePath: string, filePath: string): Promise<FilePreviewResult>
    openExternal(url: string): Promise<{ ok: boolean }>
    revealInFinder(targetPath: string): Promise<{ ok: boolean }>
  }
}

declare global {
  interface Window {
    iipark: IIParkDesktopApi
  }
}
