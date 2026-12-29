import type { ScheduleEvent, ScheduleQuery, ScheduleSnapshot } from './local-schedules.js'
import type { Shortcuts } from './shortcuts.js'
import type { CompanyDesktopApi } from './company.js'
import type { ExtensionList, ExtensionRequest } from './native-extensions.js'
import type { ReviewAction, ReviewDiff, ReviewFile, ReviewFileInput, ReviewRemoteInput, ReviewRemoteResult, ReviewRepository } from './git-review.js'
import type { KnowledgeCatalog, MemoryClassification } from '@iipark/protocol'
import type { WorkflowSuggestion } from './workflow-suggestions.js'
import type {
  IIParkCloudHostingConfig,
  IIParkDeepLinkConnectPayload
} from './cloud-host.js'
export type { IIParkCloudHostingConfig, IIParkDeepLinkConnectPayload }
import type {
  DispatchStageTasksRequestInput,
  DispatchStageTasksResponse,
  EnterpriseConnectionState,
  FeatureAccessResult,
  GroupReplyReference,
  MarkAllNotificationsReadResponse,
  MarkNotificationReadResponse,
  NotificationListResponse,
  PostAgentReplyRequest,
  PostAgentReplyResponse,
  PostMessageRequest,
  PostMessageResponse,
  PromoteSessionToRequirementRequestInput,
  PromoteSessionToRequirementResponse,
  Requirement,
  RequirementGroupContextResponse,
  RequirementNotification,
  RequirementStageStatus,
  RequirementSyncResponse,
  ResolveGroupCardActionRequestInput,
  ResolveGroupCardActionResponse,
  ServerInfoResponse,
  Session,
  SessionMember,
  SkillBundleDiffResponse,
  SkillBundleFile,
  SkillDependencySpec,
  SkillSigningPublicKey,
  SkillSubSkillInfo,
  StageHandoffKind,
  StartRequirementStageResponse,
  IIParkFeatureId,
  WsNotificationEvent
} from '@iipark/protocol'

export type RequirementStageTransitionCommand =
  | 'start'
  | 'reopen'
  | 'skip'
  | 'restore'
  | 'block'
  | 'unblock'

export type AgentKind = import('@iipark/protocol').AgentKind

export type AgentProvider = import('@iipark/protocol').BuiltinAgentKind
export type DedicatedProvider = 'codex' | 'antigravity'
export type EnabledAgents = Record<DedicatedProvider, boolean> & Partial<Record<AgentKind, boolean>>
export interface CustomAcpAgent {
  command: string
  args: string[]
  /** For CLIs without ACP auth/status, a non-interactive signed-in check on the same executable. */
  authCheckArgs?: string[]
}
export type CustomAcpAgents = Record<import('@iipark/protocol').CustomAgentKind, CustomAcpAgent>

export type InspectorTab = 'files' | 'preview' | 'changes' | 'terminal' | 'browser' | 'subagents'

export type ApprovalMode = 'ask' | 'auto'

export const PERMISSION_MODES = ['ask', 'accept_edits', 'full_auto'] as const
export type PermissionMode = typeof PERMISSION_MODES[number]

/** Read-only mounts and internal reviews can restrict a single agent turn. */
export type AgentPermissionMode = PermissionMode | 'plan'

export function resolvePermissionMode(value: unknown): PermissionMode | undefined {
  // Older sessions and employee settings can still contain the retired read-only level.
  return value === 'plan' ? 'ask' : PERMISSION_MODES.find(mode => mode === value)
}

export type ReasoningEffort = import('@iipark/protocol').ReasoningEffort

export type ServiceTier = 'default' | 'priority'

export type SessionStatus = 'idle' | 'running' | 'waiting_approval' | 'error'

export type LocalSessionRole = 'standard' | 'requirement_bot' | 'subagent'

export type IIParkRole = 'owner' | 'admin' | 'member' | 'viewer'

export interface LocalAttachment {
  id: string
  path: string
  name: string
  kind: 'image' | 'file'
  mimeType?: string
  size?: number
  previewDataUrl?: string
}

export interface PromptNativeCommandRef {
  name: string
  path?: string
  agentType: AgentKind
  kind: 'workflow' | 'rpc' | 'skill'
  description?: string
  inputHint?: string
}

export interface PromptSkillRef {
  slug: string
  name: string
  path: string
  source?: 'team_mandatory' | 'team_optional' | 'local'
}

export interface PromptMentionRef {
  kind: 'file' | 'folder' | 'skill' | 'plugin' | 'app' | 'mcp' | 'thread' | 'memory'
  id: string
  label: string
  path?: string
  uri?: string
  content?: string
}

export interface ApprovalOption {
  optionId: string
  label: string
  labelNotice?: string
  kind: 'allow_once' | 'allow_always' | 'reject_once' | 'reject_always'
}

export type ApprovalDecision = 'allow_once' | 'allow_always' | 'deny' | string

export interface ApprovalFormField {
  name: string
  label: string
  description?: string
  type: 'string' | 'number' | 'integer' | 'boolean' | 'array'
  required: boolean
  options?: { value: string; label: string; preview?: string }[]
  min?: number
  max?: number
  minLength?: number
  maxLength?: number
  format?: string
}

/** Sent only with the user's approval, never stored on a message. */
export type ApprovalFormValues = Record<string, string | number | boolean | string[]>

export interface AskQuestionOption {
  optionId: string
  recommended?: boolean
  label: string
  labelNotice?: string
  description?: string
  /** Only for an application-provided wrapper around a work item's recommendation. */
  descriptionNotice?: string
}

export interface PlanStep {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  priority?: 'high' | 'medium' | 'low'
}

export interface SessionUsage {
  /** Native reports such as Kiro context_usage may omit both token counts. */
  percentageOnly?: true
  requestCredits?: number
  usedTokens: number
  contextWindow: number
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  cacheWriteTokens?: number
  /** True when `inputTokens` already includes `cachedTokens` (OpenAI/Codex); false when uncached-only (Anthropic/AGY). */
  inputIncludesCached?: boolean
  cumulativeInputTokens?: number
  cumulativeCachedTokens?: number
  cumulativeCacheWriteTokens?: number
  cumulativeOutputTokens?: number
  /** Prompt cache hit rate percentage in `[0, 100]` (integer or 1-decimal). */
  cacheHitRate?: number
  percent: number
}

export interface SessionSearchHit {
  sessionId: string
  messageId: string
  title: string
  excerpt: string
  createdAt: string
}

/** The exact delivery the owner was looking at when sending this message. */
export interface DeliveryReply {
  itemId: string
  version: number
  revise?: boolean
  fromSecretary?: boolean
}

export interface QueuedMessage {
  id: string
  text: string
  deliveryReply?: DeliveryReply
  automated?: boolean
  fromSecretary?: boolean
  knowledgeDomain?: string | null
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  nativeCommand?: PromptNativeCommandRef
  createdAt: string
}

export interface ModelOption {
  id: string
  displayName: string
  description?: string
  isDefault?: boolean
  efforts: ReasoningEffort[]
  supportsDefaultEffort?: boolean
  defaultEffort?: ReasoningEffort | null
  supportsFastTier?: boolean
  fastTier?: string
  contextWindow?: number
  variantMap?: Record<string, string>
}

export interface AgentModelCatalog {
  /** Reported by the ACP handshake. A model list alone cannot establish login. */
  authStatus?: 'authenticated' | 'unauthenticated'
  agentVersion?: string
  /** A forced refresh failed. The models may be the previous successful result. */
  refreshError?: string
  agentType: AgentKind
  models: ModelOption[]
  defaultModelId: string | null
  fetchedAt: string
}

export interface AvailableSkillItem {
  sourceLabel?: string
  managedSkillId?: string
  managedVersion?: number
  slug: string
  name: string
  description: string
  path: string
  source: 'team_mandatory' | 'team_optional' | 'local'
  enforcementMode?: 'mandatory' | 'recommended' | 'optional'
  scope?: string
  pluginId?: string
  agentType?: AgentKind
  bundleDir?: string
  bundleHash?: string | null
  fileCount?: number
  totalSize?: number
  containsScripts?: boolean
  scriptCount?: number
  subSkills?: SkillSubSkillInfo[]
  requires?: SkillDependencySpec[]
  effectiveDocsOnly?: boolean
  parentSkillId?: string
  parentSkillSlug?: string
  parentSkillName?: string
  subSkillPath?: string
}

export interface AgentNativeCommand {
  name: string
  description: string
  kind: 'workflow' | 'skill' | 'rpc'
  inputHint?: string
  agentType: AgentKind
  path?: string
  pluginId?: string
  scope?: string
}

export interface AgentNativePlugin {
  id: string
  name: string
  displayName: string
  description: string
  installed: boolean
  enabled: boolean
  category?: string
  path?: string
  uri: string
}

export interface AgentNativeApp {
  id: string
  name: string
  description?: string
  enabled: boolean
  callable: boolean
  uri: string
}

export interface AgentMcpServer {
  name: string
  authStatus?: string
  toolsCount: number
  resourcesCount: number
  resources?: Array<{ uri: string; name: string; description?: string }>
}

export interface AgentCapabilitiesSnapshot {
  /** Native opt-outs also apply when the same file is discovered by the library. */
  disabledSkillPaths?: string[]
  agentType: AgentKind
  commands: AgentNativeCommand[]
  skills: AvailableSkillItem[]
  plugins: AgentNativePlugin[]
  apps: AgentNativeApp[]
  mcpServers: AgentMcpServer[]
  fetchedAt: string
}

export interface GeneratedImageBlock {
  type: 'generated_image'
  id: string
  fromTool?: true
  purpose?: 'view' | 'generated'
  error?: string
  errorNotice?: string
  description?: string
  status: 'running' | 'completed' | 'failed'
  /** Native artifact or space-local attachment. Image bytes stay out of the conversation. */
  path?: string
}

export interface ResponseResource {
  title: string
  /** Only for a title generated by the app, never a provider's resource name. */
  titleNotice?: string
  /** Only the native call ID crosses IPC. Resource routing stays with the live Codex client. */
  app?: { callId: string }
  uri?: string
  description?: string
  mimeType?: string
  text?: string
  kind?: 'source' | 'memory' | 'app' | 'resource'
}

export interface MediaBlock {
  type: 'media'
  id: string
  fromTool?: true
  path: string
  mimeType: string
}

export type LocalMessageBlock =
  | GeneratedImageBlock
  | MediaBlock
  | {
      type: 'thinking'
      id: string
      text: string
      done: boolean
      /** Only provider-published summaries are suitable for display. */
      summary?: boolean
    }
  | {
      type: 'text'
      id: string
      text: string
      /** A media preview fallback generated while assembling an office reply. */
      errorNotice?: string
      /** Progress explicitly marked by the provider, including after the last tool. */
      commentary?: boolean
      /** A provider-authored plan document, separate from the live step checklist. */
      plan?: true
      review?: true
      resources?: ResponseResource[]
    }
  | {
      type: 'tool_call'
      id: string
      name: string
      title: string
      titleNotice?: import('./main-display.js').ToolTitleNotice
      kind?: string
      mcpServer?: string
      toolName?: string
      input?: string
      output?: string
      resources?: ResponseResource[]
      structuredOutput?: string
      status: 'running' | 'completed' | 'failed' | 'cancelled'
      exitCode?: number | null
      durationMs?: number | null
    }
  | {
      type: 'file_change'
      id: string
      path: string
      checkpoint?: FileCheckpoint
      kind: 'added' | 'modified' | 'deleted'
      diff?: string
      additions?: number
      deletions?: number
    }
  | {
      type: 'approval'
      id: string
      approvalId: string
      subagentId?: string
      subagentTitle?: string
      title: string
      titleNotice?: string
      summary: string
      summaryNotice?: string
      command?: string
      filePath?: string
      options: ApprovalOption[]
      form?: { fields: ApprovalFormField[] }
      status: 'pending' | 'approved' | 'denied'
      chosenOption?: string
    }
  | {
      type: 'ask_question'
      id: string
      questionId: string
      subagentId?: string
      subagentTitle?: string
      /** Questions from one non-blocking prompt message/tool share this item ID. */
      asyncItemId?: string
      title: string
      titleNotice?: string
      question: string
      /** Like approval.summaryNotice, this applies to the body (question). */
      summaryNotice?: string
      options: AskQuestionOption[]
      allowFreeText: boolean
      allowMultiple?: boolean
      status: 'pending' | 'answered' | 'cancelled'
      answerText?: string
      chosenOptionId?: string
    }

export type GoalStatus = 'active' | 'paused' | 'blocked' | 'usageLimited' | 'budgetLimited' | 'complete'
export interface ThreadGoal {
  objective: string
  status: GoalStatus
  tokensUsed?: number
  tokenBudget?: number | null
  timeUsedSeconds?: number
}

export type GoalAction = 'pause' | 'resume' | 'clear' | 'refresh'

export type SubagentResourceState = 'active' | 'reclaimable' | 'retained' | 'released'

export interface PersistedParentQuestion {
  questionId: string
  subagentId: string
  parentSessionId: string
  question: string
  options: string[]
  createdAt: string
  answeredAt?: string
  answer?: string
}

/** Metadata linking a IIPark-managed child subagent session to its parent session. */
export interface SubagentMeta {
  /** Original brief label used for work allocation, independent of the chat title. */
  assignmentTitle?: string
  parentSessionId: string
  parentMessageId?: string | null
  subagentId: string
  depth: number
  role?: string | null
  isolation: 'shared' | 'worktree'
  createdByToolCallId?: string | null
  resourceState?: SubagentResourceState
  autoReleaseAt?: string
  keepOpen?: boolean
  pendingParentQuestion?: PersistedParentQuestion | null
}

export type SubagentMetadata = SubagentMeta

/** Persisted structured completion/failure report from `subagent_report_done`. */
export interface SubagentReportDone {
  outcome: 'succeeded' | 'failed'
  summary: string
  filesModified?: string[]
  reportedAt: string
  deliveredAt?: string
}

/** Pending blocking question raised by a child subagent via `subagent_ask_parent`. */
export interface SubagentPendingParentQuestion {
  questionId: string
  question: string
  options?: string[]
  createdAt: string
}

/** Unified subagent descriptor for both native adapter subagents and IIPark-managed child sessions. */
export interface NativeSubagent {
  sessionTitle?: string
  id: string
  source?: 'native' | 'iipark'
  parentSubagentId?: string | null
  childSessionId?: string | null
  agentType?: AgentKind
  role?: string | null
  title?: string | null
  description?: string | null
  model?: string
  reasoningEffort?: ReasoningEffort | null
  cwd?: string | null
  workspacePath?: string | null
  worktreeBranch?: string | null
  status?: string
  error?: string | null
  message?: string | null
  pendingParentQuestion?: SubagentPendingParentQuestion | null
  blocks?: LocalMessageBlock[]
  turnDiff?: string
  planSteps?: PlanStep[]
  planExplanation?: string
  pendingApprovalCount?: number
  pendingQuestionCount?: number
  startedAt?: string
  updatedAt?: string
}

export type CompactionPhase = 'extracting' | 'compacting'

export interface ExtractedKnowledgeItem {
  kind: 'memory' | 'skill'
  id: string
  slug?: string
  title: string
  action: string
  version?: number
  previousVersion?: number
  scope?: string
  projectId?: string
  projectName?: string
  status?: string
  undoable?: boolean
  undone?: boolean
}

export interface PersonalMemoryItem {
  id: string
  title: string
  summary?: string
  content: string
  tags: string[]
  version?: number
  createdAt: string
  updatedAt: string
}

export interface PersonalSkillItem {
  slug: string
  name: string
  description: string
  content: string
  version?: number
  createdAt: string
  updatedAt: string
}

export interface LocalMessage {
  deliveryReply?: DeliveryReply
  /** Workflow and scheduler prompts also use the model's user role. */
  automated?: boolean
  /** True when the message was sent by a secretary on behalf of the owner. */
  fromSecretary?: boolean
  queuedAt?: string
  /** Group message that invoked this local requirement bot reply. */
  botReplyToMessageId?: string
  /** Completed operations survive a stopped turn even when no final answer was produced. */
  botActions?: RequirementBotActionResult[]
  botTimedOut?: boolean
  resumingGoal?: boolean
  subagents?: NativeSubagent[]
  nativeThreadId?: string
  planSteps?: PlanStep[]
  planExplanation?: string
  planning?: boolean
  nativeTurnId?: string
  nativeMessageId?: string
  turnDiff?: string
  /** Input delivered while this assistant reply was in progress. */
  corrections?: LocalMessage[]
  /** Position of a correction in its parent reply. A null block ID means before the first block. */
  correctionPosition?: { blockId: string | null; textOffset?: number }
  /** Structured knowledge items saved during pre-compact extraction (for compact system notices). */
  extractedItems?: ExtractedKnowledgeItem[]
  id: string
  role: 'user' | 'assistant' | 'system'
  createdAt: string
  text?: string
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  nativeCommand?: PromptNativeCommandRef
  durationMs?: number | null
  blocks: LocalMessageBlock[]
}

export interface FileChangeRecord {
  path: string
  kind: 'added' | 'modified' | 'deleted'
  diff?: string
  additions?: number
  deletions?: number
  source: 'agent' | 'git'
  updatedAt: string
}

export type SessionTitleSource = 'default' | 'prompt_fallback' | 'ai' | 'user'

export interface KnowledgeContext {
  domain: string | null
  departmentId?: string | null
  departmentName?: string | null
  departments?: Array<{ id: string; name: string }>
  projectId?: string | null
  projectName?: string | null
  actions?: string[]
  tags?: string[]
  memories: { id: string; title: string }[]
  skills: {
    id: string
    name: string
    usageId?: string
    state?: 'read' | 'applied'
    outcome?: string
  }[]
}

export interface ProjectMount {
  projectId: string
  workspacePath: string | null
  worktreePath: string | null
  worktreeBranch: string | null
  sourcePath?: string | null
  access?: 'read' | 'write'
}

export interface SetRequirementProjectsInput {
  requirementId: string
  requirementCode: string
  stageId: string | null
  sessionId?: string
  projectIds: string[]
}

export const SESSION_TOOL_OUTPUT_MAX_CHARS = 40_000

export interface LocalSession {
  /** Monotonic in-process state revision incremented on every session mutation for incremental renderer patching. */
  revision?: number
  /** The private provider profile that owns the native thread, never a credential. */
  threadAccountId?: string | null
  additionalProjects?: ProjectMount[]
  /** Access mode of the primary project mount when explicitly restricted (e.g. read-only primary + writable additional). */
  primaryAccess?: 'read' | 'write'
  /** Original repository folder path for a primary worktree mount (for fail-closed drift verification). */
  worktreeSourcePath?: string | null
  /** Project access on a bot conversation or its worker. */
  employeeMounts?: boolean
  peerTask?: { sourceId: string; kind: PeerTaskInput['kind'] }
  /** Direct agent conversation started at the boss's office computer. */
  bossChat?: true
  /** A bot owns its chats and dispatches workers directly from them. */
  employeeChatBotId?: string
  employeeHomeChat?: boolean
  /** Opening an independent chat resets its archive clock without changing message order. */
  employeeChatLastFocusedAt?: number
  closedAt?: string
  employeeRequestKey?: string
  /** Digest of the employee conversation guide already delivered on this thread; cleared on compaction. */
  deliveredEmployeeGuideDigest?: string
  workItems?: import('./employees.js').EmployeeWorkItem[]
  unreadReplyCount?: number
  /** History brought from another space is excluded from automated extraction. */
  nativeSharingBlocked?: boolean
  additionalDirectories?: string[]
  goal?: ThreadGoal | null
  interrupted?: boolean
  /** Only an active turn lost on exit can be resumed automatically. */
  resumeOnRestart?: true
  id: string
  /** Workspace space key: 'personal' or 'enterprise/<hash>_<teamId>' */
  spaceKey?: string
  title: string
  /** Request ID for the first unfinished exchange, retained across automatic restarts. */
  awaitingFirstReply?: string
  /** Tracks whether the current title is default/auto-generated or explicitly named by the user */
  titleSource?: SessionTitleSource
  agentType: AgentKind
  projectId: string | null
  pinned: boolean
  workspacePath: string | null
  externalThreadId: string | null
  taskId?: string | null
  /** Linked enterprise requirement ID */
  requirementId?: string | null
  /** Linked enterprise requirement human code (e.g. REQ-1) for static Turn-1 pointer without HTTP */
  requirementCode?: string | null
  /** Linked enterprise requirement title for static Turn-1 pointer without HTTP */
  requirementTitle?: string | null
  /** Linked enterprise requirement stage ID */
  requirementStageId?: string | null
  /** Order of tab inside a requirement stage */
  tabOrder?: number | null
  personalWorktree?: PersonalWorktree
  /** Active git worktree root */
  worktreePath?: string | null
  /** Active git worktree branch (e.g. iipark/req-42) */
  worktreeBranch?: string | null
  /** Linked enterprise group chat session ID for distributed local execution (hidden from dev tab list) */
  groupSessionId?: string | null
  /** Persisted monotonic cursor of the last synced enterprise group message seq */
  lastSyncedGroupSeq?: number
  /** Last group chat message seq posted by this local requirement_bot thread (prevents self-echo delta) */
  lastPostedBotSeq?: number
  /** Protocol version of persisted requirement_bot session (v2 = interactive MCP workbench, non-plan) */
  botProtocolVersion?: number
  /** Role distinguishing standard dev sessions vs hidden local group/bot/subagent threads */
  sessionRole?: LocalSessionRole
  /** Explicit hint that this session/worker requires browser tooling at thread start. */
  needsBrowser?: boolean
  /** Linkage metadata when this session is a IIPark-managed subagent child session */
  subagentMeta?: SubagentMeta | null
  /** Read-only provenance preserved after a subagent child is promoted to a standalone session */
  promotedFromSubagentMeta?: SubagentMeta | null
  /** Persisted structured completion/failure report from `subagent_report_done` */
  subagentReportDone?: SubagentReportDone | null
  /** Persisted flag indicating this subagent child was explicitly stopped */
  subagentStopped?: boolean
  /** Requirement's mandatory group chat session ID mounted as auxiliary dev reference */
  requirementGroupSessionId?: string | null
  /** Monotonic cursor of requirement group chat seq already synced into this dev session */
  lastSyncedRequirementGroupSeq?: number
  /** Whether incremental requirement group chat reference injection is enabled (default true) */
  requirementContextEnabled?: boolean
  /** Count of compact requirement group chat messages synced into this dev session */
  syncedGroupMessageCount?: number
  /** Resolved enterprise project ID (git-remote mapped) */
  enterpriseProjectId?: string | null
  /** Optional enterprise department ID */
  enterpriseDepartmentId?: string | null
  /** Explicit choice. Null lets the engine determine the business domain per turn. */
  knowledgeDomain?: string | null
  /** Retrieved candidates for the latest turn, independent of the next selection. */
  knowledgeContext?: KnowledgeContext | null
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
  permissionMode: PermissionMode
  /** @deprecated Kept synced with permissionMode for backwards compatibility */
  approvalMode: ApprovalMode
  status: SessionStatus
  /** Live interruptible waits. The native turn remains open for steering and cancellation. */
  backgroundTaskCount?: number
  compactionStartedAt?: number
  compactionPhase?: CompactionPhase
  compactionAuto?: boolean
  lastError?: string | null
  lastErrorNotice?: string
  planSteps: PlanStep[]
  usage: SessionUsage | null
  draftText: string
  queuedMessages: QueuedMessage[]
  lastTurnDurationMs: number | null
  messages: LocalMessage[]
  changedFiles: FileChangeRecord[]
  createdAt: string
  updatedAt: string
}

export interface LocalSessionSummary {
  additionalProjects?: ProjectMount[]
  worktreeSourcePath?: string
  peerTask?: LocalSession['peerTask']
  employeeHomeChat?: boolean
  /** Milliseconds since epoch. Absent while this chat or one of its workers needs attention. */
  employeeChatIdleSince?: number
  closedAt?: string
  unreadReplyCount?: number
  bossChat?: LocalSession['bossChat']
  bossUnread?: boolean
  employeeChatBotId?: LocalSession['employeeChatBotId']
  nativeSharingBlocked?: boolean
  goal?: ThreadGoal | null
  interrupted?: boolean
  id: string
  /** Workspace space key: 'personal' or 'enterprise/<hash>_<teamId>' */
  spaceKey?: string
  title: string
  titleSource?: SessionTitleSource
  agentType: AgentKind
  projectId: string | null
  pinned: boolean
  workspacePath: string | null
  externalThreadId: string | null
  taskId?: string | null
  requirementId?: string | null
  requirementStageId?: string | null
  tabOrder?: number | null
  worktreePath?: string | null
  worktreeBranch?: string | null
  groupSessionId?: string | null
  lastSyncedGroupSeq?: number
  botProtocolVersion?: number
  sessionRole?: LocalSessionRole
  needsBrowser?: boolean
  subagentMeta?: SubagentMeta | null
  promotedFromSubagentMeta?: SubagentMeta | null
  requirementGroupSessionId?: string | null
  lastSyncedRequirementGroupSeq?: number
  requirementContextEnabled?: boolean
  syncedGroupMessageCount?: number
  enterpriseProjectId?: string | null
  enterpriseDepartmentId?: string | null
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
  permissionMode: PermissionMode
  /** @deprecated Kept synced with permissionMode */
  approvalMode: ApprovalMode
  status: SessionStatus
  backgroundTaskCount?: number
  lastError?: string | null
  lastErrorNotice?: string
  messageCount: number
  changedFileCount: number
  queuedCount: number
  lastTurnDurationMs: number | null
  lastMessagePreview: string
  lastMessageAt: string | null
  lastUserMessageAt: string | null
  hasPendingPrompt: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateLocalSessionInput {
  /** Only the interactive New Session dialog may reopen an unused chat. */
  reuseEmpty?: boolean
  isolate?: PersonalWorktreeOptions
  spaceKey?: string
  agentType?: AgentKind
  projectId?: string | null
  pinned?: boolean
  workspacePath?: string | null
  title?: string
  titleSource?: SessionTitleSource
  taskId?: string | null
  requirementId?: string | null
  requirementCode?: string | null
  requirementTitle?: string | null
  requirementStageId?: string | null
  tabOrder?: number | null
  worktreePath?: string | null
  worktreeBranch?: string | null
  initialSystemContext?: string | null
  groupSessionId?: string | null
  lastSyncedGroupSeq?: number
  botProtocolVersion?: number
  sessionRole?: LocalSessionRole
  needsBrowser?: boolean
  subagentMeta?: SubagentMeta | null
  requirementGroupSessionId?: string | null
  lastSyncedRequirementGroupSeq?: number
  requirementContextEnabled?: boolean
  enterpriseProjectId?: string | null
  enterpriseDepartmentId?: string | null
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
  approvalMode?: ApprovalMode
}

export interface UpdateLocalSessionPatch {
  additionalDirectories?: string[]
  title?: string
  titleSource?: SessionTitleSource
  projectId?: string | null
  pinned?: boolean
  agentType?: AgentKind
  workspacePath?: string | null
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
  approvalMode?: ApprovalMode
  draftText?: string
  taskId?: string | null
  requirementId?: string | null
  requirementStageId?: string | null
  tabOrder?: number | null
  worktreePath?: string | null
  worktreeBranch?: string | null
  groupSessionId?: string | null
  lastSyncedGroupSeq?: number
  botProtocolVersion?: number
  sessionRole?: LocalSessionRole
  needsBrowser?: boolean
  subagentMeta?: SubagentMeta | null
  promotedFromSubagentMeta?: SubagentMeta | null
  subagentReportDone?: SubagentReportDone | null
  subagentStopped?: boolean
  requirementGroupSessionId?: string | null
  lastSyncedRequirementGroupSeq?: number
  requirementContextEnabled?: boolean
  syncedGroupMessageCount?: number
  enterpriseProjectId?: string | null
  enterpriseDepartmentId?: string | null
}

export interface SwitchSessionConfigPatch {
  agentType?: AgentKind
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
}

export interface SendMessageInput {
  deliveryReply?: DeliveryReply
  automated?: boolean
  fromSecretary?: boolean
  steer?: boolean
  queuedId?: string
  goalAction?: GoalAction
  text: string
  knowledgeDomain?: string | null
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  nativeCommand?: PromptNativeCommandRef
}

export interface SendMessageResult {
  mainNotice?: string
  ok: boolean
  userMessage?: LocalMessage
  assistantMessageId?: string
  error?: string
}

export interface RespondAskQuestionInput {
  optionId?: string
  optionIds?: string[]
  freeText?: string
  cancelled?: boolean
}

export interface SaveClipboardImageInput {
  dataBase64: string
  mimeType: string
}

export interface ExportMarkdownResult {
  ok: boolean
  savedPath?: string
  markdown?: string
  canceled?: boolean
  error?: string
}

/** A pre-edit fingerprint. No file contents or Git objects are copied to a checkpoint. */
export interface FileCheckpoint {
  sessionId: string
  workspace: string
  head: string
  index: string | null
  blob: string | null
  mode: number
  restored?: boolean
}

export interface RewindPreview {
  revision: string
  files: {
    path: string
    action?: 'create' | 'delete' | 'modify'
    reason?: 'unverified' | 'changed'
    diff?: string
  }[]
}

export type RewindOptions =
  | { mode: 'chat' }
  | { mode: 'code' | 'both'; revision: string; paths: string[] }

export interface RewindSessionResult {
  mainNotice?: string
  ok: boolean
  session?: LocalSession
  restoredText?: string
  restoredAttachments?: LocalAttachment[]
  error?: string
}

export interface CompactSessionResult {
  mainNotice?: string
  ok: boolean
  stopped?: boolean
  session?: LocalSession
  summary?: string
  extractedItems?: ExtractedKnowledgeItem[]
  error?: string
}

export type GetModelCatalogOptions =
  | AgentKind
  | {
      agentType?: AgentKind
      refresh?: boolean
    }

export type GetCapabilitiesOptions =
  | AgentKind
  | {
      agentType?: AgentKind
      refresh?: boolean
      cwd?: string | null
      sessionId?: string
    }

export type AgentStreamEventBase = {
  bossChat?: true
  employeeChatBotId?: string
  /** Set when this event originates from a IIPark-managed child subagent session. */
  parentSessionId?: string
  /** Root top-level ancestor session ID so depth>=2 grandchildren bubble sidebar prompts directly to root. */
  rootSessionId?: string
  /** Monotonic session state revision AFTER applying this event (or coalesced delta batch). */
  revision?: number
  /** Monotonic session state revision immediately BEFORE applying this event (or coalesced delta batch). */
  prevRevision?: number
  /** Session `updatedAt` ISO timestamp after applying this event. */
  sessionUpdatedAt?: string
}

export type AgentStreamEvent = AgentStreamEventBase & (
  | { type: 'employee_reply_read'; sessionId: string; employeeChatBotId: string; spaceKey: string }
  | {
      type: 'work_items_updated'
      sessionId: string
    }
  | {
      type: 'session_updated'
      sessionId: string
      closedAt?: string | null
    }
  | {
      type: 'compaction_updated'
      mainNotice?: string
      sessionId: string
      status: SessionStatus
      startedAt?: number
      phase?: CompactionPhase
      auto?: boolean
      message?: LocalMessage
      resetThread?: boolean
      error?: string
    }
  | { type: 'goal_updated'; sessionId: string; goal: ThreadGoal | null }
  | { type: 'background_tasks_updated'; sessionId: string; count: number }
  | { type: 'steered'; sessionId: string; messageId: string; correction: LocalMessage }
  | { type: 'subagent_updated'; sessionId: string; messageId: string; agent: NativeSubagent }
  | { type: 'turn_diff'; sessionId: string; messageId: string; subagentId?: string; diff: string }
  | { type: 'fork_point'; sessionId: string; messageId: string; nativeMessageId: string }
  | {
      type: 'knowledge_updated'
      sessionId: string
      knowledgeDomain: string | null
      knowledgeContext: KnowledgeContext | null
    }
  | {
      type: 'turn_preparing'
      sessionId: string
      sentMessage: LocalMessage
      assistantMessage: LocalMessage
    }
  | {
      type: 'turn_started'
      messageCreatedAt?: string
      sessionId: string
      turnId: string
      messageId: string
      sentMessage?: LocalMessage
    }
  | {
      type: 'thinking_delta'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      delta: string
      summary?: boolean
    }
  | {
      type: 'thinking_completed'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
    }
  | {
      type: 'text_delta'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      delta: string
      commentary?: boolean
      plan?: true
      review?: true
      resources?: ResponseResource[]
    }
  | { type: 'media_received'; sessionId: string; messageId: string; subagentId?: string; block: MediaBlock }
  | {
      type: 'image_generation'
      sessionId: string
      messageId: string
      subagentId?: string
      block: GeneratedImageBlock
    }
  | {
      type: 'tool_call_started'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      name: string
      title: string
      titleNotice?: import('./main-display.js').ToolTitleNotice
      kind?: string
      mcpServer?: string
      toolName?: string
      input?: string
    }
  | {
      type: 'tool_call_delta'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      delta: string
    }
  | {
      type: 'tool_call_completed'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      kind?: string
      mcpServer?: string
      toolName?: string
      resources?: ResponseResource[]
      structuredOutput?: string
      status: 'completed' | 'failed'
      output?: string
      exitCode?: number | null
      durationMs?: number | null
    }
  | {
      type: 'file_changed'
      sessionId: string
      messageId: string
      subagentId?: string
      blockId: string
      checkpoint?: FileCheckpoint
      change: FileChangeRecord
    }
  | {
      type: 'approval_requested'
      sessionId: string
      messageId: string
      subagentId?: string
      subagentTitle?: string
      approval: Extract<LocalMessageBlock, { type: 'approval' }>
    }
  | {
      type: 'approval_resolved'
      sessionId: string
      subagentId?: string
      approvalId: string
      status: 'approved' | 'denied'
      chosenOption?: string
      sessionStatus?: LocalSession['status']
    }
  | {
      type: 'ask_question_requested'
      sessionId: string
      messageId: string
      subagentId?: string
      subagentTitle?: string
      question: Extract<LocalMessageBlock, { type: 'ask_question' }>
    }
  | {
      type: 'ask_question_resolved'
      sessionId: string
      /** An async Codex answer can start a new turn after the original one ended. */
      continuationMessageId?: string
      subagentId?: string
      questionId: string
      status: 'answered' | 'cancelled'
      answerText?: string
      chosenOptionId?: string
      sessionStatus?: LocalSession['status']
    }
  | {
      type: 'plan_updated'
      sessionId: string
      messageId?: string
      subagentId?: string
      planSteps: PlanStep[]
      planExplanation?: string
    }
  | {
      type: 'usage_updated'
      sessionId: string
      usage: SessionUsage
    }
  | {
      type: 'session_config_updated'
      sessionId: string
      agentType: AgentKind
      modelId: string | null
      reasoningEffort: ReasoningEffort | null
      serviceTier: ServiceTier
      permissionMode: PermissionMode
    }
  | {
      type: 'queue_updated'
      mainNotice?: string
      sessionId: string
      lastUserMessageAt?: string | null
      queuedMessages: QueuedMessage[]
      error?: string
      sentMessage?: LocalMessage
    }
  | {
      type: 'session_title_updated'
      sessionId: string
      title: string
      titleSource?: SessionTitleSource
    }
  | {
      type: 'available_commands_updated'
      sessionId: string
      agentType: AgentKind
      commands: AgentNativeCommand[]
    }
  | {
      type: 'turn_completed'
      /** Codex confirms the parent message or plan separately from its stream. */
      completedTextId?: string
      /** Only an explicit final_answer can be identified behind trailing tool events. */
      finalAnswerId?: string
      /** ACP ended at a token or request limit, without confirming the trailing text. */
      acpLimitReached?: boolean
      /** A checklist or focus tool followed the last parent text without adding a visible block. */
      acpQuietToolAfterText?: boolean
      /** True when the provider performed context compaction during this turn. */
      compacted?: boolean
      silent?: boolean
      scheduled?: boolean
      stopped?: boolean
      sessionId: string
      turnId?: string
      messageId?: string
      durationMs?: number | null
      sessionStatus?: LocalSession['status']
    }
  | {
      type: 'turn_failed'
      mainNotice?: string
      /** True when the provider performed context compaction before the turn failed. */
      compacted?: boolean
      scheduled?: boolean
      sessionId: string
      turnId?: string
      messageId?: string
      error: string
    }
)

// ─── Projects (All-Role Friendly, Optional Git) ────────────────────────────

export interface ProjectWorktreeSetup {
  copyFiles: string[]
  setupCommand?: string | null
}

export interface Project {
  id: string
  disabledSkills?: Record<string, boolean>
  /** Workspace space key: 'personal' or 'enterprise/<hash>_<teamId>' */
  spaceKey?: string
  name: string
  description?: string
  folderPath: string | null
  icon: string
  color: string
  instructions: string
  worktreeSetup?: ProjectWorktreeSetup
  defaultAgentType?: AgentKind
  defaultModelId?: string | null
  defaultReasoningEffort?: ReasoningEffort | null
  defaultPermissionMode?: PermissionMode
  pinned: boolean
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateProjectInput {
  spaceKey?: string
  name: string
  description?: string
  folderPath?: string | null
  icon?: string
  color?: string
  instructions?: string
  worktreeSetup?: ProjectWorktreeSetup
  defaultAgentType?: AgentKind
  defaultModelId?: string | null
  defaultReasoningEffort?: ReasoningEffort | null
  defaultPermissionMode?: PermissionMode
  pinned?: boolean
}

export interface UpdateProjectPatch {
  name?: string
  description?: string
  folderPath?: string | null
  icon?: string
  color?: string
  instructions?: string
  worktreeSetup?: ProjectWorktreeSetup | null
  defaultAgentType?: AgentKind
  defaultModelId?: string | null
  defaultReasoningEffort?: ReasoningEffort | null
  defaultPermissionMode?: PermissionMode
  pinned?: boolean
  archived?: boolean
}

// ─── Worktree Manager & Requirement Stage Local Bindings ───────────────────

export type PeerTaskInput = { target: AgentKind; task: string } & (
  | { kind: 'review'; files: { area: 'working' | 'staged'; path: string; version: string }[] }
  | { kind: 'parallel'; isolate: PersonalWorktreeOptions }
)

export interface PersonalWorktreeOptions {
  baseBranch?: string
  copyChanges?: boolean
}

export interface PersonalWorktree {
  startingPoint?: PersonalWorktreeOptions
  /** Restore the requirement worktree when this variant is discarded. */
  sourceWorktreeBranch?: string
  /** Verified Git repository top-level root recorded when this worktree was created. */
  repoRoot?: string
  /** Canonical Git common directory recorded when this worktree was created. */
  gitCommonDir?: string
  root: string
  branch: string
  workspacePath: string
  sourcePath: string
  base: string
  skipped: string[]
}

export interface PersonalWorktreePreview {
  revision: string
  paths: string[]
  diff: string
  excluded: string[]
  dirty: string[]
  removalBlocked: boolean
  applied: boolean
}

export interface WorktreeEnsureInput {
  requirementId: string
  requirementCode: string
  projectId: string
  projectName?: string
  projectFolderPath: string
  baseBranch?: string | null
  worktreeSetup?: ProjectWorktreeSetup | null
}

export interface WorktreeInfo {
  requirementId: string
  requirementCode: string
  projectId: string
  projectFolderPath: string
  worktreePath: string
  branch: string
  baseBranch: string | null
  isGitWorktree: boolean
  created: boolean
  copiedFiles: string[]
  setupRan: boolean
  setupError?: string | null
}

export interface WorktreeDiffOptions {
  statsOnly?: boolean
  maxDiffChars?: number
  excludeNoise?: boolean
}

export interface WorktreeDiffResult {
  ok: boolean
  worktreePath: string
  branch: string | null
  baseBranch: string | null
  commitSha: string | null
  changedFiles: string[]
  diffText: string
  statsSummary: string
  truncated: boolean
  recentCommits?: string[]
  filteredNoiseCount?: number
  error?: string
}

export interface WorktreeStatusInfo {
  exists: boolean
  isGitWorktree: boolean
  worktreePath: string
  branch: string | null
  dirtyCount: number
  stagedCount: number
  untrackedCount: number
}

export interface WorktreeCleanupResult {
  ok: boolean
  removed: boolean
  blockedDirty?: boolean
  dirtyCount?: number
  dirtyFiles?: string[]
  error?: string
}

export interface StageProjectBinding {
  additionalProjectIds?: string[]
  requirementStageId: string
  requirementId: string
  localProjectId: string | null
  spaceKey?: string | null
  source?: 'manual' | 'auto' | 'agent'
  matchConfidence?: 'high' | 'medium' | 'low'
  matchReason?: string | null
  updatedAt: string
}

export interface StageProjectSuggestion {
  stageId: string
  requirementId: string
  spaceKey?: string | null
  recommendedProjectId: string | null
  recommendedProjectName?: string | null
  candidateProjectIds: string[]
  confidence: 'medium' | 'low'
  reason: string
  noLocalRepoReason?: string | null
  fallbackReason?: string | null
  source: 'heuristic' | 'fast_model'
  updatedAt: string
}

export interface MatchHandoffGitRef {
  branch?: string | null
  commitSha?: string | null
  gitRemote?: string | null
  changedFiles?: string[]
  fromStageName?: string | null
}

export interface MatchSiblingStageBinding {
  stageId: string
  stageName?: string | null
  localProjectId: string | null
  source?: 'manual' | 'auto' | 'agent'
}

export interface ProjectMatchCandidate {
  projectId: string
  projectName: string
  folderPath: string
  isGitRepo: boolean
  score: number
  stacks: string[]
  reasons: string[]
}

export interface ProjectMatchResult {
  sameRepositoryInTitleAndPrd: boolean
  matchedProjectId: string | null
  matchedProjectName: string | null
  confidence: 'high' | 'medium' | 'low'
  reason: string
  noLocalRepoReason?: string | null
  candidates: ProjectMatchCandidate[]
}

export interface AutoMatchAndEnsureInput {
  requirementId: string
  requirementCode: string
  requirementTitle: string
  prdContent?: string
  stageId: string
  stageName: string
  upstreamHandoffMarkdown?: string
  forceRematch?: boolean
  spaceKey?: string | null
  deferWorktree?: boolean
  requirementUpdatedAt?: string | null
  groupSessionId?: string | null
  handoffGitRefs?: MatchHandoffGitRef[]
  siblingStageBindings?: MatchSiblingStageBinding[]
}

export interface AutoMatchAndEnsureResult {
  matched: boolean
  source: 'manual' | 'auto' | 'agent' | 'none'
  projectId: string | null
  projectName: string | null
  confidence: 'high' | 'medium' | 'low'
  reason: string
  candidates: ProjectMatchCandidate[]
  worktree: WorktreeInfo | null
  bindings: Record<string, StageProjectBinding>
  binding: StageProjectBinding | null
  suggestion?: StageProjectSuggestion | null
  noLocalRepoReason?: string | null
  fallbackReason?: string | null
}

export type StageWorkRole = 'code' | 'qa' | 'design' | 'general'

export type StageNoteStandardSectionKey =
  | 'summary'
  | 'changes'
  | 'contracts'
  | 'verification'
  | 'risks'
  | 'decisions'
  | 'notes'

export interface StageNoteSection {
  key: string
  title: string
  content: string
  updatedAt: string
}

export interface StageNoteSnapshot {
  requirementId: string
  stageId: string
  requirementCode?: string | null
  stageName?: string | null
  filePath: string
  markdown: string
  sections: StageNoteSection[]
  revision: number
  updatedAt: string
  updatedBy: 'agent' | 'user'
  sectionOwners?: Record<string, 'agent' | 'user'>
  aiAutoUpdateLocked?: boolean
  historyCount?: number
}

export interface CompactStageNoteInput {
  requirementId: string
  stageId: string
  requirementCode?: string | null
  stageName?: string | null
  requirementTitle?: string | null
  prdContent?: string | null
}

export interface CompactStageNoteResult {
  ok: boolean
  note: StageNoteSnapshot | null
  blocked?: 'locked' | 'revision_conflict' | 'user_edited' | null
  preservedUserSections?: string[]
  truncated?: boolean
  maxChars?: number
  usedAgentType?: AgentKind | null
  modelId?: string | null
  error?: string | null
}

export interface UpsertStageNoteInput {
  requirementId: string
  stageId: string
  section: string
  sectionTitle?: string | null
  mode?: 'replace' | 'append'
  content: string
  requirementCode?: string | null
  stageName?: string | null
}

export interface SaveStageNoteInput {
  requirementId: string
  stageId: string
  markdown: string
  requirementCode?: string | null
  stageName?: string | null
}

export interface StageNoteUpdatedEvent {
  requirementId: string
  stageId: string
  note: StageNoteSnapshot | null
}

export type HandoffSummaryProgress = 'reconnecting' | 'retrying' | 'writing'

export interface GenerateHandoffSummaryInput {
  requestId?: string
  requirementId: string
  requirementCode: string
  requirementTitle: string
  prdContent?: string
  fromStageId?: string | null
  fromStageName: string
  toStageName: string
  toAssigneeName?: string | null
  handoffKind?: StageHandoffKind
  handoffPromptHint?: string | null
  includeWorktreeDiff?: boolean
  stageDispatchesSummary?: string | null
  useStageNote?: boolean
  sessionIds: string[]
  activeSessionId?: string | null
  worktreePath?: string | null
  baseBranch?: string | null
  preferredAgentType?: AgentKind
}

export interface GenerateHandoffSummaryResult {
  ok: boolean
  markdown: string
  usedWarmSession: boolean
  generatedByAgentKind: AgentKind | null
  sessionCount: number
  changedFiles: string[]
  branch: string | null
  commitSha: string | null
  fallbackUsed?: boolean
  usedStageNote?: boolean
  stageNoteUpdatedAt?: string | null
  stageNoteStale?: boolean
  diffIncluded?: boolean
  stageRole?: StageWorkRole
  error?: string
}

export interface EnterpriseNotificationStatus {
  activeBotReplyIds?: string[]
  connected: boolean
  connecting: boolean
  teamId: string | null
  lastSyncAt: string | null
  lastConnectedAt: string | null
  lastError: string | null
}

export type EnterpriseNotificationEvent =
  | { kind: 'knowledge_changed'; teamId: string; resource: 'memory' | 'skill' | 'both' }
  | {
      kind: 'ws_event'
      event: WsNotificationEvent
    }
  | {
      kind: 'sync_completed'
      sync: RequirementSyncResponse
      reason: 'startup' | 'login' | 'switch_team' | 'ws_reconnect' | 'window_focus' | 'manual'
    }
  | {
      kind: 'status_changed'
      status: EnterpriseNotificationStatus
    }
  | {
      kind: 'notifications_updated'
      notifications: RequirementNotification[]
      unreadCount: number
    }

export interface EnterpriseNotificationClickedPayload {
  notificationId: string
  requirementId?: string | null
  groupSessionId?: string | null
  groupMessageId?: string | null
  kind: string
}

export interface ProjectGitInfo {
  isGitRepo: boolean
  branch: string | null
  ahead?: number
  behind?: number
  dirtyCount: number
  stagedCount: number
}

export interface GitCommitInput {
  projectId?: string
  sessionId: string
  message: string
  head: string | null
  branch: string | null
  selected: { path: string; indexEntry: string }[]
}

/** An empty selection requests working changes only when nothing is staged. */
export type GitCommitMessageInput = Omit<GitCommitInput, 'message'>

export interface GitCommitResult {
  mainNotice?: string
  ok: boolean
  commitHash?: string
  error?: string
}

// ─── Settings ──────────────────────────────────────────────────────────────

export type LanguagePreference = 'system' | import('@iipark/protocol').Locale

export type ThemePreference = 'light' | 'dark' | 'system'

export const SKIN_OPTIONS = [
  'shuimo', 'harbor', 'iris', 'coral', 'rose',
  'terracotta', 'pine', 'ink', 'amber', 'graphite'
] as const
export type SkinPreference = typeof SKIN_OPTIONS[number]
export const DEFAULT_SKIN: SkinPreference = 'shuimo'

export function resolveSkin(value: unknown): SkinPreference {
  return SKIN_OPTIONS.find(skin => skin === value) ?? DEFAULT_SKIN
}

export type FontSizePreference = 'sm' | 'md' | 'lg'

export type UiDensityPreference = 'compact' | 'comfortable' | 'spacious'

export type CodeFontPreference = 'system' | 'sf-mono' | 'jetbrains' | 'menlo' | 'fira'

export type ChatWidthPreference = 'standard' | 'wide' | 'full'

export type SendKeyPreference = 'enter' | 'cmd_enter'

export type NotificationSoundPreference = 'none' | 'subtle' | 'glass'

export type TerminalCursorStyle = 'block' | 'bar' | 'underline'

export type TerminalThemePreference = 'obsidian' | 'midnight' | 'solarized-dark'

export type QuotaDisplayMode = 'used' | 'remaining'

export type SubagentWorkspaceMode = 'shared' | 'worktree'

export interface AppSettings {
  // General
  language: LanguagePreference
  defaultOpenInAppId: string
  closeToTray: boolean
  showTrayIcon: boolean
  uiZoomPercent: number
  restoreLastSession: boolean
  shortcuts: Shortcuts

  // Appearance
  theme: ThemePreference
  skin: SkinPreference
  fontSize: FontSizePreference
  density: UiDensityPreference
  codeFontFamily: CodeFontPreference
  chatWidth: ChatWidthPreference

  // Notifications
  notificationsEnabled: boolean
  notifyOnComplete: boolean
  notifyOnApproval: boolean
  notifyOnError: boolean
  notifyOnlyWhenUnfocused: boolean
  notifyOnGroupMention: boolean
  strongMentionAlertWhenFocused: boolean
  notificationSound: NotificationSoundPreference
  showDockBadge: boolean

  // Chat
  sendKey: SendKeyPreference
  autoTitleSessions: boolean
  autoTriageRequirementMentions?: boolean
  aiWorkflowBroadcastPolicy?: 'confirm' | 'auto'
  expandThinkingByDefault: boolean
  expandToolsByDefault: boolean
  showUsageMetrics: boolean
  autoScrollToBottom: boolean
  autoCompactEnabled: boolean
  autoCompactThresholdPercent: number
  globalInstructions: string

  // Agents
  autoUpdateCodex: boolean
  enabledAgents: EnabledAgents
  defaultAgentType: AgentKind
  defaultModelByAgent: Partial<Record<AgentKind, string>>
  defaultEffortByAgent: Partial<Record<AgentKind, ReasoningEffort>>
  defaultPermissionMode: PermissionMode
  defaultServiceTier: ServiceTier
  agentBinaryOverrides: Partial<Record<AgentKind, string>>
  customAcpAgents?: CustomAcpAgents
  agentExtraEnv: Record<string, string>

  // Computer Use
  computerUseEnabled: boolean
  computerUseOverlayEnabled: boolean

  // Subagents
  subagentMaxDepth: number
  subagentMaxConcurrent: number
  subagentMaxTotalSpawns: number
  subagentDefaultWorkspace: SubagentWorkspaceMode
  subagentAllowCoordinatorApproveOnce: boolean

  // Quota
  quotaDisplayMode: QuotaDisplayMode
  showQuotaInStatusBar: boolean

  // Terminal
  terminalShell: string
  terminalFontSize: number
  terminalFontFamily: CodeFontPreference
  terminalCursorStyle: TerminalCursorStyle
  terminalCursorBlink: boolean
  terminalScrollback: number
  terminalCopyOnSelect: boolean
  terminalTheme: TerminalThemePreference

  // Static Update Checker (opt-out, zero PII/telemetry)
  updateCheckEnabled: boolean
  updateManifestUrl: string
}

export type UpdateAppSettingsPatch = Omit<
  Partial<AppSettings>,
  'defaultModelByAgent' | 'defaultEffortByAgent' | 'agentBinaryOverrides'
> & {
  defaultModelByAgent?: Partial<Record<AgentKind, string | null>>
  defaultEffortByAgent?: Partial<Record<AgentKind, ReasoningEffort | null>>
  agentBinaryOverrides?: Partial<Record<AgentKind, string | null>>
}

export type DesktopSettings = AppSettings
export type DesktopSettingsPatch = UpdateAppSettingsPatch

// ─── Workspace Inspector ───────────────────────────────────────────────────

export interface PickFolderResult {
  canceled: boolean
  path: string | null
  name: string | null
}

export interface PickFilesResult {
  canceled: boolean
  files: LocalAttachment[]
}

export interface WorkspaceFileEntry {
  name: string
  path: string
  relPath: string
  isDirectory: boolean
  size: number
  modifiedAt: string
  extension?: string
}

export interface VisualizationPreview {
  html: string
  css: string
}

export interface FilePreviewResult {
  ok: boolean
  mainNotice?: string
  path: string
  name: string
  kind: 'markdown' | 'html' | 'code' | 'text' | 'image' | 'binary'
  content?: string
  dataUrl?: string
  language?: string
  size: number
  truncated?: boolean
  error?: string
}

export interface WorkspaceChangesResult {
  isGitRepo: boolean
  branch: string | null
  changes: ReviewFile[]
  repository?: ReviewRepository
}

export interface OpenInAppInfo {
  id: string
  name: string
  available: boolean
}

// ─── Optional Lazy Developer Terminal ──────────────────────────────────────

export interface TerminalCreateInput {
  cwd?: string | null
  cols?: number
  rows?: number
  command?: string
  extraEnv?: Record<string, string>
}

export interface TerminalCreateResult {
  ok: boolean
  ptyId?: string
  cwd?: string
  backend?: 'node-pty' | 'script' | 'pipe'
  error?: string
}

export interface TerminalDataEvent {
  ptyId: string
  data: string
}

export interface TerminalExitEvent {
  ptyId: string
  exitCode: number | null
  signal?: string | null
}

// ─── Embedded Browser & AI Browser Control ─────────────────────────────────

export type BrowserViewportPreset = 'responsive' | 'desktop' | 'tablet' | 'mobile'

export interface BrowserConsoleEntry {
  id: string
  tabId: string
  level: 'log' | 'info' | 'warn' | 'error' | 'debug'
  message: string
  source?: string
  line?: number
  timestamp: number
}

export interface BrowserNetworkEntry {
  id: string
  tabId: string
  method: string
  url: string
  resourceType?: string
  status?: number
  statusText?: string
  ok?: boolean
  durationMs?: number
  error?: string
  startedAt: number
}

export interface BrowserCertificateErrorInfo {
  url: string
  origin: string
  host: string
  error: string
  fingerprint: string
  subjectName: string
  issuerName: string
  validExpiry: number
}

export interface BrowserTrustCertificateInput {
  tabId?: string
  origin?: string
  fingerprint?: string
}

export interface BrowserTabInfo {
  id: string
  url: string
  title: string
  favicon?: string | null
  isLoading: boolean
  canGoBack: boolean
  canGoForward: boolean
  zoomFactor: number
  viewportPreset: BrowserViewportPreset
  devToolsOpen: boolean
  lastError?: string | null
  certificateError?: BrowserCertificateErrorInfo | null
  certificateExceptionActive?: boolean
  aiControlledAt?: number | null
  consoleErrorCount: number
  createdAt: number
  updatedAt: number
}

export interface BrowserAiActivity {
  active: boolean
  action: string
  detail?: string | null
  tabId?: string | null
  startedAt: number
  updatedAt: number
}

export interface BrowserFindState {
  tabId: string
  activeMatchOrdinal: number
  matches: number
  query: string
  finalUpdate: boolean
}

export interface BrowserGrabbedElement {
  tabId: string
  url: string
  title: string
  selector: string
  tagName: string
  role?: string | null
  text?: string | null
  htmlSnippet?: string | null
  rect?: { x: number; y: number; width: number; height: number } | null
}

export type BrowserBounds = { x: number; y: number; width: number; height: number } | null

export type BrowserShortcutAction =
  | 'focus-address-bar'
  | 'find'
  | 'reload'
  | 'hard-reload'
  | 'back'
  | 'forward'
  | 'new-tab'
  | 'close-tab'
  | 'toggle-browser'

export interface BrowserHistorySuggestion {
  url: string
  title: string
  lastVisitedAt: number
  visitCount: number
}

export interface BrowserStateSnapshot {
  tabs: BrowserTabInfo[]
  activeTabId: string | null
  visible: boolean
  grabModeActive: boolean
  aiActivity: BrowserAiActivity | null
  controlServerUrl: string | null
}

export interface BrowserCreateTabInput {
  url?: string
  activate?: boolean
}

export interface BrowserReloadOptions {
  tabId?: string
  ignoreCache?: boolean
}

export interface BrowserFindInPageOptions {
  tabId?: string
  forward?: boolean
  findNext?: boolean
  matchCase?: boolean
}

export interface BrowserStopFindInPageOptions {
  tabId?: string
  action?: 'clearSelection' | 'keepSelection' | 'activateSelection'
}

export interface BrowserConsoleLogsOptions {
  tabId?: string
  limit?: number
  level?: BrowserConsoleEntry['level']
}

export interface BrowserNetworkLogsOptions {
  tabId?: string
  limit?: number
}

// ─── Computer Use (macOS Desktop Automation) ───────────────────────────────

export type ComputerPermissionPane = 'accessibility' | 'screen_recording'

export interface ComputerPermissionsStatus {
  accessibility: boolean
  screenRecording: boolean
  screenLocked?: boolean
  helperBundleId?: string
  error?: string | null
}

export type { ComputerMcpConfig } from './computer-tools.js'

export type ComputerHelperState =
  | 'unsupported'
  | 'disabled'
  | 'idle'
  | 'starting'
  | 'running'
  | 'unavailable'
  | 'error'

export interface ComputerCapabilitiesSummary {
  backgroundInput: boolean
  screenCaptureKit: boolean
  remoteAccessibility: boolean
}

export interface ComputerGetStatusOptions {
  refresh?: boolean
  prompt?: ComputerPermissionPane
  skipGranted?: boolean
  timeoutMs?: number
}

export interface ComputerActiveControl {
  active: boolean
  appName: string
  bundleId: string | null
  windowId: number | null
  windowTitle: string | null
  action: string
  delivery?: 'background' | 'foreground' | null
  updatedAt: number
}

export interface ComputerStatusSnapshot {
  supported: boolean
  enabled: boolean
  helperAvailable: boolean
  helperPath: string | null
  helperState: ComputerHelperState
  helperPid: number | null
  capabilities: ComputerCapabilitiesSummary | null
  permissions: ComputerPermissionsStatus | null
  activeControl: ComputerActiveControl | null
  lastError: string | null
  checkedAt: string | null
}

export interface ComputerTestConnectionResult {
  ok: boolean
  latencyMs: number
  appCount: number
  permissions: ComputerPermissionsStatus | null
  capabilities: ComputerStatusSnapshot['capabilities']
  error?: string
}

// ─── AI Provider Quota & Usage Querying ────────────────────────────────────

export interface QuotaWindow {
  usedPercent: number
  windowMinutes: number
  resetsAt: number | null
  resetDescription?: string | null
  label?: string | null
}

export interface QuotaBucket {
  id: string
  name: string
  group?: string | null
  windowName?: string | null
  usedPercent: number
  windowMinutes?: number | null
  resetsAt: number | null
  disabled?: boolean
}

export interface QuotaExtraUsage {
  enabled: boolean
  balance?: number | null
  spent?: number | null
  spendLimit?: number | null
  spentPercent?: number | null
  unit?: 'currency' | 'credits' | null
  currencyCode?: string | null
  resetsAt?: number | null
  disabledReason?: string | null
}

export type QuotaFailureKind =
  | 'missing-credentials'
  | 'stale-token'
  | 'rate-limited'
  | 'usage-unavailable'
  | 'cli-unavailable'
  | 'network'
  | 'server'
  | 'parse'
  | 'unknown'

export interface ProviderQuotaSnapshot {
  provider: AgentKind
  status: 'idle' | 'fetching' | 'ok' | 'error' | 'unavailable'
  planType?: string | null
  accountLabel?: string | null
  session: QuotaWindow | null
  weekly: QuotaWindow | null
  buckets?: QuotaBucket[]
  extraUsage?: QuotaExtraUsage | null
  updatedAt: number | null
  lastCheckedAt: number | null
  error: string | null
  stale?: boolean
  source?: 'rpc' | 'oauth' | 'cli' | 'live-session' | null
  failureKind?: QuotaFailureKind | null
  retryAtMs?: number | null
}

export interface QuotaSummaryState {
  providers: Record<DedicatedProvider, ProviderQuotaSnapshot> & Partial<Record<AgentKind, ProviderQuotaSnapshot>>
  updatedAt: number | null
}

export interface RefreshQuotaOptions {
  provider?: AgentKind
  force?: boolean
}

// ─── AI Providers (Orca-style CLI Provider Management) ─────────────────────

export type AiProviderAuthStatus = 'authenticated' | 'unauthenticated' | 'unknown' | 'not_installed'

export interface AiProviderInstallOption {
  id: string
  label: string
  command: string
}

export interface AiProviderStatus {
  cliState?: 'checking' | 'missing' | 'installed' | 'error'
  cliError?: string
  cliNotice?: string
  id: AgentKind
  name: string
  vendor: string
  description: string
  binaryName: string
  docsUrl: string
  enabled: boolean
  installed: boolean
  version: string | null
  binaryPath: string | null
  binaryOverride: string | null
  authStatus: AiProviderAuthStatus
  authDetail: string | null
  installCommand: string
  installOptions: AiProviderInstallOption[]
  loginCommand: string
  logoutCommand: string | null
  loginHint: string
  checkedAt: string
}

export interface CodexUpdateInfo {
  binaryPath: string | null
  currentVersion: string | null
  latestVersion: string | null
  source: 'npm' | 'bundled' | 'custom' | 'external' | 'missing'
  canUpdate: boolean
  updateAvailable: boolean
  bundled: { binaryPath: string; version: string } | null
  checkedAt: string
  error?: string
}

export interface CodexUpdateState {
  phase: 'idle' | 'checking' | 'updating' | 'updated' | 'error' | 'deferred'
  info: CodexUpdateInfo | null
  error?: string
}

export interface ListProvidersOptions {
  refresh?: boolean
  probeAuth?: boolean
  agentType?: AgentKind
}

export interface SetProviderEnabledResult {
  cancelled?: boolean
  mainNotice?: string
  installPlan?: { source: string; target: string; manualReason?: string; mainNotice?: string }
  error?: string
  settings: AppSettings
  providers: AiProviderStatus[]
}

export type ProviderActionKind = 'install' | 'login' | 'logout'

export interface ProviderRunActionInput {
  agentType: AgentKind
  action: ProviderActionKind
  installOptionId?: string
  cols?: number
  rows?: number
}

export interface ProviderRunActionResult {
  ok: boolean
  ptyId?: string
  command: string
  title: string
  error?: string
}

// ─── AI Provider Account Switching (Orca-inspired Multi-Account Vault) ─────

export type AgentAccountAuthKind = 'oauth' | 'api-key' | 'unknown'

export interface AgentAccountQuotaPreview {
  status: ProviderQuotaSnapshot['status']
  sessionUsedPercent?: number | null
  sessionWindowMinutes?: number | null
  sessionResetsAt?: number | null
  weeklyUsedPercent?: number | null
  weeklyWindowMinutes?: number | null
  weeklyResetsAt?: number | null
  planType?: string | null
  updatedAt?: number | null
  error?: string | null
}

export interface AgentAccountItem {
  id: string
  provider: AgentProvider
  /** Host CLI sign-in. Managed outside IIPark. */
  local?: boolean
  email: string | null
  displayName: string | null
  label: string
  labelNotice?: string
  secondaryLabel: string | null
  planType: string | null
  workspaceLabel: string | null
  providerAccountId: string | null
  authKind: AgentAccountAuthKind
  active: boolean
  needsSignIn: boolean
  canReauthenticate?: boolean
  createdAt: number
  updatedAt: number
  lastAuthenticatedAt: number | null
  quota?: AgentAccountQuotaPreview | null
}

export interface UnsavedNativeAgyAccount {
  email: string | null
  subject: string | null
  authMethod: string
  label: string
}

export interface ProviderAccountsSnapshot {
  provider: AgentProvider
  loadError?: string
  loadErrorNotice?: string
  supported: boolean
  unsupportedReason: string | null
  unsupportedReasonNotice?: string
  accounts: AgentAccountItem[]
  /** Legacy system default metadata. Active accounts are identified by activeAccountId. */
  systemDefault?: { active: boolean; hasAuth: boolean; email: string | null; quota?: AgentAccountQuotaPreview | null }
  activeAccountId: string | null
  /** Present for Antigravity when native `agy` login is signed in to an account not yet saved in vault. */
  unsavedNativeAccount: UnsavedNativeAgyAccount | null
  /** Active interactive login / reauthentication session, if any. */
  pendingLogin: {
    loginSessionId: string
    kind: 'add' | 'reauthenticate'
    authUrl?: string
    userCode?: string
    error?: string
    mainNotice?: string
    ready?: boolean
    acceptsInput?: boolean
    accountId: string | null
    startedAt: number
  } | null
  updatedAt: number
}

export interface AgentAccountsState {
  providers: Record<AgentProvider, ProviderAccountsSnapshot>
  updatedAt: number
}

export interface ListAgentAccountsOptions {
  provider?: AgentProvider
  refresh?: boolean
  /** When true, reads native OS credential store (e.g. macOS Keychain for Antigravity) to reconcile current login. */
  probeNative?: boolean
}

export interface SelectAgentAccountInput {
  provider: AgentProvider
  accountId: string | null
}

export interface LogoutAgentAccountInput {
  provider: 'codex'
  accountId: string
}

export interface AddAgentAccountInput {
  loginProvider?: string
  loginMethod?: string
  provider: AgentProvider
  /** 'login' starts interactive CLI sign-in in an isolated staging home. */
  mode?: 'login' | 'save-current'
  displayName?: string | null
  cols?: number
  rows?: number
}

export interface ReauthenticateAgentAccountInput {
  provider: AgentProvider
  accountId: string
  cols?: number
  rows?: number
}

export interface FinishAgentAccountLoginInput {
  code?: string
  provider: AgentProvider
  loginSessionId: string
}

export interface CancelAgentAccountLoginInput {
  provider: AgentProvider
  loginSessionId?: string
}

export interface RenameAgentAccountInput {
  provider: AgentProvider
  accountId: string
  displayName: string | null
}

export interface RemoveAgentAccountInput {
  provider: AgentProvider
  accountId: string
}

export interface RefreshInactiveAccountQuotasInput {
  provider?: AgentProvider
  force?: boolean
}

export interface AgentAccountMutationResult {
  mainNotice?: string
  ok: boolean
  state: AgentAccountsState
  accountId?: string | null
  accountLabel?: string | null
  /** True when the active account changed and active turns will pick it up on next message */
  switched?: boolean
  error?: string
}

export interface AgentAccountLoginStartResult {
  mainNotice?: string
  ok: boolean
  mode: 'login' | 'save-current'
  state: AgentAccountsState
  loginSessionId?: string
  ptyId?: string
  command?: string
  title?: string
  accountId?: string | null
  accountLabel?: string | null
  /** True if an existing unsaved native Antigravity login was auto-saved before launching new sign-in */
  autoSavedPreviousLabel?: string | null
  error?: string
}

// ─── Enterprise Bridge (Zero-LLM Control Plane + Embedded Connector) ───────

export interface IIParkUser {
  id: string
  email: string
  displayName: string
  avatarUrl?: string | null
}

export interface IIParkTeamSummary {
  id: string
  name: string
  slug: string
  role: IIParkRole
}

export interface IIParkWorkspaceEntry {
  path: string
  name?: string
  gitBranch?: string | null
  gitRemote?: string | null
  projectId?: string | null
  hasAgentsMd?: boolean
}

export interface IIParkInstalledAgentInfo {
  kind: AgentKind
  available: boolean
  version?: string | null
  binaryPath?: string | null
  supportsChat?: boolean
}

export interface IIParkDraftNotice {
  skillId: string
  slug: string
  name: string
  decision: 'create' | 'update' | 'merge'
  version: number
  workspacePath?: string
  createdAt: string
}

export interface IIParkServerCompatibility {
  status: 'compatible' | 'client_too_old' | 'server_older' | 'legacy_server'
  clientVersion: string
  serverVersion: string | null
  serverProtocolVersion: number
  minClientVersion: string | null
  missingCapabilities: string[]
}

export interface IIParkServerInfoResult {
  ok: boolean
  canonicalUrl?: string
  legacy?: boolean
  serverInfo?: ServerInfoResponse | null
  compatibility?: IIParkServerCompatibility
  error?: string
  errorCode?: string
}

export interface IIParkMembershipNotice {
  status: 'pending' | 'rejected' | 'disabled'
  serverUrl: string
  companyName: string | null
  email: string
  displayName?: string | null
  message?: string | null
}

export interface IIParkAuthState {
  authenticated: boolean
  connectionState: EnterpriseConnectionState
  serverUrl: string
  serverInfo?: ServerInfoResponse | null
  features?: Record<IIParkFeatureId, FeatureAccessResult>
  lastOnlineAt?: string | null
  offlineReason?: string | null
  pendingMembership?: IIParkMembershipNotice | null
  user: IIParkUser | null
  teams: IIParkTeamSummary[]
  activeTeamId: string | null
  activeRole: IIParkRole | null
  machineId: string
  workspaces: IIParkWorkspaceEntry[]
  error?: string | null
}

export interface IIParkUpdateSettings {
  updateCheckEnabled: boolean
  updateManifestUrl: string
}

export interface IIParkDesktopUpdateStatus {
  status: 'ok' | 'offline' | 'disabled'
  enabled: boolean
  checkedAt: string | null
  manifestUrl: string
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  securityAdvisory: boolean
  releaseNotesUrl: string | null
  downloadUrl: string | null
  minSupportedVersion?: string | null
}

export interface IIParkConnectorStatus {
  running: boolean
  connected: boolean
  connecting?: boolean
  nodeId: string
  nodeName: string
  serverUrl: string
  mcpGatewayUrl: string | null
  detectedAgents: IIParkInstalledAgentInfo[]
  workspaces: IIParkWorkspaceEntry[]
  syncedSkillCount: number
  lastHeartbeatAt: string | null
  lastSyncAt: string | null
  lastError: string | null
  activeJobCount: number
  lastExtractedDraft?: IIParkDraftNotice | null
  memoryIndexCount?: number
  lastMemorySyncAt?: string | null
}

export interface IIParkSyncedSkillItem {
  scope?: 'private' | 'team'
  departmentId?: string | null
  skillId: string
  slug: string
  name: string
  description: string
  version: number
  contentHash: string
  bundleHash?: string | null
  fileCount?: number
  totalSize?: number
  containsScripts?: boolean
  scriptCount?: number
  subSkills?: SkillSubSkillInfo[]
  requires?: SkillDependencySpec[]
  effectiveDocsOnly?: boolean
  dependencyTargetAgents?: AgentKind[]
  enforcementMode: 'optional' | 'recommended' | 'mandatory'
  targetAgents: AgentKind[]
  status: 'active' | 'disabled'
  skillPath: string
  skillDir?: string
  syncedAt: string
}

export interface IIParkSyncedSkillsSummary {
  primarySkillsDir: string
  totalCount: number
  activeCount: number
  mandatoryCount: number
  disabledCount: number
  docsOnly?: boolean
  bundleCount?: number
  scriptSkillCount?: number
  docsOnlyCount?: number
  lastSyncAt: string | null
  skills: IIParkSyncedSkillItem[]
}

export interface IIParkSkillVersionFilesResponse {
  skillId: string
  version: number
  bundleHash: string | null
  fileCount: number
  totalSize: number
  containsScripts: boolean
  scriptCount: number
  subSkills: SkillSubSkillInfo[]
  requires: SkillDependencySpec[]
  files: SkillBundleFile[]
}

export interface IIParkSkillVersionFileContentResponse {
  path: string
  sha256: string
  size: number
  mode: 420 | 493
  isExecutable: boolean
  isScript?: boolean
  mimeType?: string | null
  isBinary: boolean
  contentText?: string
  contentBase64?: string
}

export type IIParkSkillBundleDiffResponse = SkillBundleDiffResponse
export type IIParkSkillSigningKey = SkillSigningPublicKey

export interface IIParkMcpEnv {
  IIPARK_MCP_URL: string
  IIPARK_MCP_TOKEN: string
}

export interface IIParkRequestInput {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
}

export interface IIParkRequestResult<T = unknown> {
  ok: boolean
  status: number
  data: T | null
  error?: string
}

export interface IIParkSessionEventPayload {
  sessionId: string
  event: unknown
}

export interface IIParkLoginInput {
  email: string
  password: string
  serverUrl?: string
}

export interface IIParkRegisterInput {
  email: string
  password: string
  displayName: string
  joinNote?: string
  inviteCode?: string
  serverUrl?: string
}

export interface IIParkSetupFirstAdminInput {
  serverUrl?: string
  setupToken: string
  companyName: string
  companyCode?: string
  displayName: string
  email: string
  password: string
}

export interface IIParkAuthActionResult {
  ok: boolean
  status?: 'active' | 'pending_approval' | 'membership_pending' | 'membership_rejected' | 'account_disabled'
  state: IIParkAuthState
  pendingMembership?: IIParkMembershipNotice | null
  error?: string
  errorCode?: string
}

export interface IIParkSyncSkillsResult {
  ok: boolean
  status: IIParkConnectorStatus
  summary?: IIParkSyncedSkillsSummary | null
  error?: string
}

export interface IIParkExtractLocalSessionResult {
  ok: boolean
  decision?: string
  draft?: IIParkDraftNotice | null
  usedWarmSession?: boolean
  error?: string
}

// ─── 4-Layer Orthogonal Memory, Departments, Projects & Distributed Group Chat ───

export type IIParkMemoryScope = 'private' | 'project' | 'department' | 'company'

export type IIParkMemoryCategory =
  | 'architecture'
  | 'pitfall'
  | 'domain_rule'
  | 'convention'
  | 'environment'
  | 'decision'
  | 'general'

export type IIParkMemoryStatus = 'conflicted' | 'active' | 'stale' | 'superseded' | 'archived'

export type IIParkMemorySourceType =
  | 'mcp_hot'
  | 'native_watcher'
  | 'compact_hook'
  | 'task_done'
  | 'manual'
  | 'auto_promoted'
  | 'requirement_handoff'

export type IIParkMemoryUpsertAction =
  | 'unchanged'
  | 'conflicted'
  | 'created'
  | 'updated'
  | 'merged'
  | 'corroborated'
  | 'blocked_secret'
  | 'kept_private'

export interface IIParkDepartment {
  id: string
  teamId: string
  name: string
  slug: string
  description?: string | null
  memberCount?: number
  createdByUserId?: string | null
  createdAt: string
  updatedAt: string
}

export interface IIParkEnterpriseProject {
  id: string
  teamId: string
  name: string
  slug: string
  description?: string | null
  gitRemote?: string | null
  gitRemoteAliases?: string[]
  defaultBranch?: string | null
  primaryDepartmentId?: string | null
  status: 'active' | 'archived'
  createdByUserId?: string | null
  createdAt: string
  updatedAt: string
}

export interface IIParkResolveProjectResult {
  ok: boolean
  project: IIParkEnterpriseProject | null
  normalizedGitRemote: string
  created: boolean
  error?: string
}

export interface IIParkKnowledgeFields extends MemoryClassification {
  parentMemoryId?: string | null
  audienceSessionId?: string | null
}

export interface IIParkMemoryItem extends IIParkKnowledgeFields {
  usage?: import('@iipark/protocol').Memory['usage']
  locked?: boolean
  conflictNote?: import('@iipark/protocol').MemoryConflictNote | null
  nativeSource?: 'codex_memories' | 'antigravity_knowledge' | null
  referenceOnly?: boolean
  evidence?: import('@iipark/protocol').MemoryEvidence[]
  id: string
  teamId: string
  ownerUserId?: string | null
  scope: IIParkMemoryScope
  projectId?: string | null
  departmentId?: string | null
  category: IIParkMemoryCategory
  status: IIParkMemoryStatus
  title: string
  summary?: string | null
  content: string
  tags: string[]
  confidence: number
  corroborationCount: number
  relatedPaths: string[]
  supersededById?: string | null
  version: number
  autoExtracted: boolean
  sourceType: IIParkMemorySourceType
  promotedFromIds: string[]
  sourceSessionId?: string | null
  sourceTaskId?: string | null
  sourceNodeId?: string | null
  lastVerifiedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface IIParkMemoryRevision extends IIParkKnowledgeFields {
  id: string
  memoryId: string
  teamId: string
  version: number
  title: string
  summary?: string | null
  content: string
  tags: string[]
  relatedPaths: string[]
  status: IIParkMemoryStatus
  confidence: number
  corroborationCount: number
  changeAction: string
  changeReason?: string | null
  actorUserId?: string | null
  actorDisplayName?: string | null
  sourceSessionId?: string | null
  createdAt: string
}

export interface IIParkMemorySearchHit {
  memory: IIParkMemoryItem
  score: number
  vectorScore?: number
  lexicalScore?: number
  scopeWeight?: number
  snippet: string
  matchedTerms: string[]
}

export interface IIParkMemorySearchResult {
  query: string
  hits: IIParkMemorySearchHit[]
  total: number
  searchMode?: 'hybrid' | 'vector' | 'lexical'
}

export interface IIParkMemoryIndexEntry extends IIParkKnowledgeFields {
  id: string
  scope: IIParkMemoryScope
  projectId?: string | null
  departmentId?: string | null
  category: IIParkMemoryCategory
  status: IIParkMemoryStatus
  sourceType?: IIParkMemorySourceType
  title: string
  summary: string
  shortSummary?: string
  tags: string[]
  relatedPaths: string[]
  confidence: number
  corroborationCount: number
  locked?: boolean
  conflictNote?: import('@iipark/protocol').MemoryConflictNote | null
  version: number
  updatedAt: string
}

export interface IIParkMemoryListFilter {
  sharedOnly?: boolean
  domain?: string
  scope?: IIParkMemoryScope | 'all'
  projectId?: string | null
  departmentId?: string | null
  category?: IIParkMemoryCategory
  status?: IIParkMemoryStatus
  sourceType?: IIParkMemorySourceType
  includeStale?: boolean
  limit?: number
  offset?: number
}

export interface IIParkMemorySearchInput {
  sharedOnly?: boolean
  domain?: string
  asOf?: string
  q: string
  scope?: IIParkMemoryScope | 'all'
  projectId?: string | null
  gitRemote?: string | null
  departmentId?: string | null
  category?: IIParkMemoryCategory
  sourceType?: IIParkMemorySourceType
  includeStale?: boolean
  limit?: number
}

export interface IIParkUpsertMemoryInput extends MemoryClassification {
  scope?: IIParkMemoryScope
  projectId?: string | null
  gitRemote?: string | null
  departmentId?: string | null
  workspaceBound?: boolean
  category?: IIParkMemoryCategory
  title: string
  summary?: string
  content: string
  tags?: string[]
  relatedPaths?: string[]
  confidence?: number
  autoExtracted?: boolean
  sourceType?: Exclude<IIParkMemorySourceType, 'native_watcher'>
  sourceSessionId?: string | null
  sourceTaskId?: string | null
  targetMemoryId?: string | null
}

export interface IIParkUpsertMemoryResult {
  evidenceId?: string | null
  ok: boolean
  action?: IIParkMemoryUpsertAction
  memory?: IIParkMemoryItem | null
  matchedMemoryId?: string | null
  similarity?: number | null
  promotedMemoryIds?: string[]
  reason?: string | null
  error?: string
}

export interface IIParkAutoMemoryAuditEntry {
  evidenceId?: string | null
  id: string
  memoryId: string | null
  title: string
  scope: IIParkMemoryScope
  action: IIParkMemoryUpsertAction
  sourceType: IIParkMemorySourceType
  projectId: string | null
  filePath: string | null
  blocked: boolean
  reason: string | null
  withdrawn?: boolean
  privatized?: boolean
  capturedAt: string
}

// ─── Requirement Workflow Refactor (Fast Recommender, Bot, Private Triage, Group Context) ──

export interface RecommendSessionProjectInput {
  requestId?: string
  requirementId?: string | null
  requirementCode?: string | null
  requirementTitle?: string | null
  prdContent?: string | null
  stageId?: string | null
  stageName?: string | null
  upstreamHandoffMarkdown?: string | null
  groupSessionId?: string | null
  recentMessages?: Array<{
    id?: string
    seq?: number
    authorType?: 'human' | 'agent' | 'system'
    authorDisplayName?: string | null
    messageKind?: string | null
    content: string
  }>
  hintText?: string | null
  preferredAgentType?: AgentKind | null
  modelId?: string | null
  forceRefresh?: boolean
  spaceKey?: string | null
  requirementUpdatedAt?: string | null
  handoffGitRefs?: MatchHandoffGitRef[]
  siblingStageBindings?: MatchSiblingStageBinding[]
  background?: boolean
}

export interface RecommendSessionProjectAlternative {
  projectId: string
  projectName: string
  reason: string
}

export interface RecommendSessionProjectResult {
  ok: boolean
  requestId: string
  source: 'fast_model' | 'manual_binding' | 'heuristic_fallback' | 'empty'
  recommendedProjectId: string | null
  recommendedProjectName: string | null
  confidence: 'high' | 'medium' | 'low'
  reason: string
  noLocalRepoReason?: string | null
  suggestedSessionTitle: string
  alternatives: RecommendSessionProjectAlternative[]
  candidates: ProjectMatchCandidate[]
  agentUsed: AgentKind | null
  modelUsed: string | null
  latencyMs: number
  suggestedDefaults: {
    agentType: AgentKind
    modelId: string | null
    reasoningEffort: ReasoningEffort | null
    serviceTier: ServiceTier
    permissionMode: PermissionMode
    existingWorktreePath: string | null
    worktreeBranch: string | null
  }
  fallbackReason?: string | null
}

export interface CreateRequirementSessionInput {
  additionalProjectIds?: string[]
  reuseEmpty?: boolean
  isolate?: PersonalWorktreeOptions
  requirementId?: string | null
  requirementCode?: string | null
  requirementTitle?: string | null
  requirementStageId?: string | null
  requirementStageName?: string | null
  requirementGroupSessionId?: string | null
  projectId?: string | null
  workspacePath?: string | null
  useWorktree?: boolean
  saveStageBinding?: boolean
  agentType: AgentKind
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
  title?: string | null
  titleSource?: SessionTitleSource
  requirementContextEnabled?: boolean
  initialSystemContext?: string | null
  initialPrompt?: string | null
  tabOrder?: number | null
}

export interface CreateRequirementSessionResult {
  ok: boolean
  session?: LocalSession
  worktree?: WorktreeInfo | null
  serverSessionId?: string | null
  initialSendResult?: SendMessageResult | null
  error?: string
}

export interface MigrateSessionToRequirementInput {
  sessionId: string
  requirementId: string
  requirementCode?: string | null
  requirementTitle?: string | null
  requirementStageId?: string | null
  requirementStageName?: string | null
  requirementGroupSessionId?: string | null
  projectId?: string | null
  additionalProjectIds?: string[]
  useWorktree?: boolean
  saveStageBinding?: boolean
  title?: string | null
  focus?: boolean
  /** Internal: skip creating a new mirrored server session when caller already promoted one. */
  skipServerMirror?: boolean
}

export interface MigrateSessionToRequirementResult {
  ok: boolean
  alreadyAttached?: boolean
  session?: LocalSession
  worktree?: WorktreeInfo | null
  workspaceChanged?: boolean
  serverSessionId?: string | null
  error?: string
}

export type RequirementBotActionType =
  | 'create_session'
  | 'send_to_session'
  | 'focus_session'
  | 'workflow_stage_action'

export type RequirementBotActionStatus =
  | 'executed'
  | 'queued'
  | 'needs_confirmation'
  | 'failed'
  | 'cancelled'

export interface RequirementBotActionResult {
  id: string
  type: RequirementBotActionType
  status: RequirementBotActionStatus
  /** Only set when session creation included an initial task. */
  initialPromptSent?: boolean
  summary: string
  sessionId?: string | null
  sessionTitle?: string | null
  stageId?: string | null
  stageName?: string | null
  error?: string | null
  confirmationPayload?: Record<string, unknown> | null
}

export interface RunRequirementBotTurnInput {
  requirementId: string
  groupSessionId: string
  prompt: string
  /** The message the user quoted. The bot still replies to the new human message below. */
  quotedMessage?: GroupReplyReference
  replyToMessageId?: string | null
  replyToSeq?: number | null
  agentType?: AgentKind | null
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
  workspacePath?: string | null
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  activeStageId?: string | null
}

export const REQUIREMENT_GROUP_MESSAGE_LIMIT = 150

export interface RequirementBotSessionSnapshot {
  sessionId: string
  requirementId: string
  groupSessionId: string
  agentType: AgentKind
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
  permissionMode: PermissionMode
  workspacePath: string | null
  status: SessionStatus
  compactionStartedAt?: number
  externalThreadId: string | null
  lastSyncedGroupSeq: number
  lastPostedBotSeq: number
  usage: SessionUsage | null
  lastTurnDurationMs: number | null
  activeMessage: LocalMessage | null
  /** Local-only process details keyed by the triggering group message. */
  processByReplyToMessageId: Record<string, Pick<LocalMessage, 'blocks' | 'durationMs'> & {
    localReceipts?: { action: RequirementBotActionResult; content: string }[]
    timeoutNotice?: string
  }>
  pendingApproval: Extract<LocalMessageBlock, { type: 'approval' }> | null
  pendingAskUserQuestion: Extract<LocalMessageBlock, { type: 'ask_question' }> | null
  updatedAt: string
}

export interface GetRequirementBotSessionInput {
  requirementId: string
  groupSessionId: string
  requirementCode?: string | null
  requirementTitle?: string | null
}

export interface UpdateRequirementBotConfigInput {
  requirementId: string
  groupSessionId: string
  patch: {
    agentType?: AgentKind
    modelId?: string | null
    reasoningEffort?: ReasoningEffort | null
    serviceTier?: ServiceTier
    permissionMode?: PermissionMode
    workspacePath?: string | null
  }
}

export interface AbortRequirementBotTurnInput {
  requirementId: string
  groupSessionId: string
}

export interface RespondRequirementBotApprovalInput {
  requirementId: string
  groupSessionId: string
  approvalId: string
  decision: ApprovalDecision
}

export interface RespondRequirementBotQuestionInput {
  requirementId: string
  groupSessionId: string
  questionId: string
  answers: RespondAskQuestionInput
}

export interface CompactRequirementBotSessionInput {
  requirementId: string
  groupSessionId: string
}

export interface RunRequirementBotTurnResult {
  ok: boolean
  stopped?: boolean
  localSessionId?: string
  agentKind?: AgentKind
  modelId?: string | null
  replyText?: string
  compactSummary?: string
  executedActions: RequirementBotActionResult[]
  createdSessions?: LocalSessionSummary[]
  latestMessageSeq?: number
  postedMessage?: unknown
  error?: string
}

export interface ExecuteRequirementBotActionInput {
  requirementId: string
  groupSessionId: string
  messageId?: string | null
  actionId: string
  actionType: RequirementBotActionType
  payload: Record<string, unknown>
  cancel?: boolean
}

export interface ExecuteRequirementBotActionResult {
  ok: boolean
  action: RequirementBotActionResult
  createdSession?: LocalSession | null
  error?: string
}

export type RequirementBotEffectEvent =
  | {
      type: 'projects_changed'
      requirementId: string
      binding?: StageProjectBinding
      sessionId?: string
      mounts: ProjectMount[]
    }
  | {
      type: 'session_created'
      requirementId: string
      session: LocalSessionSummary
      focus: boolean
    }
  | {
      type: 'session_migrated'
      requirementId: string
      requirement?: Requirement
      session: LocalSessionSummary
      binding?: StageProjectBinding
      focus: boolean
    }
  | {
      type: 'session_focused'
      requirementId: string
      sessionId: string
    }
  | {
      type: 'session_messaged'
      requirementId: string
      sessionId: string
      queued: boolean
      focus: boolean
    }
  | {
      type: 'open_new_session_modal'
      requirementId: string
      stageId?: string | null
      recommendedProjectId?: string | null
      suggestedTitle?: string | null
      initialPrompt?: string | null
      sourceMessageId?: string | null
    }
  | {
      type: 'requirement_refresh_needed'
      requirementId: string
      reason: string
    }

export type RequirementWorkflowConfirmDecision = 'allow_once' | 'allow_always' | 'deny'

/** Approval of only the displayed revision and recipients, never an AI-tool argument. */
export type WorkflowSuggestionDecision = {
  id: string
  revision: number
} & ({
  action: 'dismiss'
} | {
  action: 'send' | 'prepare'
  expectedRequirementUpdatedAt: string
  items: Array<{
    id: string
    targetStageId: string | null
    assigneeUserIds: string[]
    markdownContent: string
    verified: boolean
  }>
})

export interface WorkflowSuggestionResult {
  ok: boolean
  error?: string
  requirement?: Requirement
  continuedToStageId?: string
  localTask?: { stageId: string; text: string }
}

export interface RequirementWorkflowConfirmRequest {
  requestId: string
  requirementId: string
  requirementCode?: string | null
  requirementTitle?: string | null
  stageId: string
  stageName?: string | null
  tool:
    | 'workbench_dispatch_stage_tasks'
    | 'workbench_push_contract_change'
    | 'workbench_submit_stage_handoff'
  actionKind: 'handoff' | 'contract_change' | 'task_dispatch' | 'rework'
  summary: string
  targetStageNames: string[]
  markdownPreview: string
  gitRefsCount: number
  createdAt: string
}

export interface CollectRequirementGitRefsInput {
  requirementId: string
  stageId?: string | null
  projectId?: string | null
}

export interface CollectRequirementGitRefsResult {
  ok: boolean
  gitRefs: Array<{ branch: string; commitSha?: string | null; gitRemote?: string | null; changedFiles: string[] }>
  source?: string | null
}

export type MentionTriageActionKind =
  | 'dispatch_to_session'
  | 'open_new_session_modal'
  | 'start_stage_and_run'
  | 'post_group_reply'
  | 'acknowledge_or_ignore'

export interface MentionTriageSuggestedAction {
  id: string
  kind: MentionTriageActionKind
  label: string
  description: string
  primary?: boolean
  payload: {
    sessionId?: string | null
    sessionTitle?: string | null
    stageId?: string | null
    stageName?: string | null
    recommendedProjectId?: string | null
    suggestedTitle?: string | null
    prompt?: string | null
    replyText?: string | null
    cardAction?: 'apply' | 'ignore' | 'resolve' | null
  }
}

export interface MentionTriageRecord {
  key: string
  requirementId: string
  requirementCode?: string | null
  requirementTitle?: string | null
  groupSessionId: string
  messageId: string
  messageSeq: number | null
  userId: string
  notificationId?: string | null
  handoffId?: string | null
  cardKind: 'handoff' | 'task_dispatch' | 'rework' | 'contract_change' | 'mention'
  status: 'pending' | 'running' | 'ready' | 'failed' | 'dismissed'
  summary: string
  impactAssessment: string
  keyPoints: string[]
  urgency: 'high' | 'medium' | 'low'
  suggestedActions: MentionTriageSuggestedAction[]
  executedActionIds: string[]
  generatedByAgentKind: AgentKind | null
  generatedByModelId: string | null
  fallbackUsed?: boolean
  error?: string | null
  createdAt: string
  updatedAt: string
}

export interface TriggerMentionTriageInput {
  requirementId: string
  requirementCode?: string | null
  requirementTitle?: string | null
  groupSessionId: string
  messageId: string
  messageSeq?: number | null
  notificationId?: string | null
  handoffId?: string | null
  cardKind?: MentionTriageRecord['cardKind']
  messageContent?: string | null
  stageId?: string | null
  stageName?: string | null
  gitRefs?: Array<{ branch?: string | null; commitSha?: string | null; changedFiles?: string[] }>
  force?: boolean
  /** Must be true when explicitly triggered from foreground UI (prevents unattended background CLI runs) */
  interactive?: boolean
}

export interface ExecuteMentionTriageActionInput {
  triageKey: string
  actionId: string
  overridePrompt?: string | null
  overrideSessionId?: string | null
}

export interface ExecuteMentionTriageActionResult {
  ok: boolean
  record?: MentionTriageRecord | null
  effect?: RequirementBotEffectEvent | null
  sessionId?: string | null
  queued?: boolean
  error?: string
}

export interface MentionTriageEvent {
  kind: 'updated' | 'dismissed' | 'action_executed'
  record: MentionTriageRecord
}

export interface RequirementSessionGroupContextStatus {
  sessionId: string
  requirementId: string | null
  groupSessionId: string | null
  enabled: boolean
  lastSyncedSeq: number
  latestServerSeq: number
  unreadCount: number
  syncedMessageCount: number
  previewMarkdown: string
  mountedRequirementMarkdown: string
}

export interface RefreshRequirementSessionContextInput {
  mode: 'delta' | 'full'
}

// ─── Unified IIPark Workspaces & Personal / Enterprise Space Isolation ──────

export type SpaceKind = 'personal' | 'enterprise'

export type SpaceTransferMode = 'move' | 'copy'

export interface IIParkSpaceState {
  activeKind: SpaceKind
  activeSpaceKey: string
  workspaceRoot: string
  codexHomeDir: string
  agyGeminiDir: string
  skillsDir: string
  enterpriseAvailable: boolean
  enterpriseSpaceKey: string | null
  enterpriseLabel: string | null
  enterpriseServerUrl: string | null
  enterpriseTeamId: string | null
  needsMigrationPrompt: boolean
  personalProjectCount: number
  personalSessionCount: number
}

export interface PersonalMigrationInventory {
  projects: Project[]
  standaloneSessions: LocalSessionSummary[]
  totalSessionCount: number
}

export interface MigratePersonalDataInput {
  projectIds: string[]
  sessionIds: string[]
  mode: SpaceTransferMode
  bindWorkspacesToConnector?: boolean
}

export interface MigratePersonalDataResult {
  ok: boolean
  migratedProjectCount: number
  migratedSessionCount: number
  boundWorkspacePaths: string[]
  error?: string
}

export interface TransferItemSpaceInput {
  itemType: 'project' | 'session'
  itemId: string
  targetKind: 'enterprise'
  mode?: SpaceTransferMode
  bindWorkspaceToConnector?: boolean
}

export interface TransferItemSpaceResult {
  ok: boolean
  newItemId?: string
  targetSpaceKey?: string
  error?: string
}

export interface WorkspaceAppInfo {
  version: string
  electronVersion: string
  nodeVersion: string
  platform: string
  hostname: string
  userDataPath: string
  workspacesRoot?: string
  activeSpaceKey?: string
  codexHomeDir?: string
  agyGeminiDir?: string
  detectedAgents: IIParkInstalledAgentInfo[]
}

export interface IIParkNotifyInput {
  title: string
  body: string
  force?: boolean
  silent?: boolean
}

export interface IIParkStorageStats {
  userDataPath: string
  workspacesRoot?: string
  activeSpaceKey?: string
  activeWorkspaceRoot?: string
  codexHomeDir?: string
  agyGeminiDir?: string
  sessionCount: number
  messageCount: number
  projectCount: number
  attachmentCount: number
  attachmentBytes: number
  totalBytes: number
}

export interface IIParkClearCacheResult {
  ok: boolean
  removedCount: number
  freedBytes: number
}

// ─── IPC Channel Constants ─────────────────────────────────────────────────

export const IPC_CHANNELS = {
  // Agent
  AGENT_SEARCH_HISTORY: 'iipark:agent:search-history',
  AGENT_EDIT_QUEUE: 'iipark:agent:edit-queue',
  AGENT_LIST_SESSIONS: 'iipark:agent:list-sessions',
  AGENT_LIST_SUBAGENT_SESSIONS: 'iipark:agent:list-subagent-sessions',
  AGENT_CANCEL_SUBAGENT: 'iipark:agent:cancel-subagent',
  AGENT_PROMOTE_SUBAGENT: 'iipark:agent:promote-subagent',
  AGENT_READ_SUBAGENT_TRACE: 'iipark:agent:read-subagent-trace',
  AGENT_REPLY_SUBAGENT_QUESTION: 'iipark:agent:reply-subagent-question',
  AGENT_GET_SESSION: 'iipark:agent:get-session',
  COMPANY_SNAPSHOT: 'iipark:company:snapshot',
  COMPANY_COMMAND: 'iipark:company:command',
  COMPANY_BRIEFING: 'iipark:company:briefing',
  COMPANY_TASK_DETAIL: 'iipark:company:task-detail',
  COMPANY_ROBOT_TRACE: 'iipark:company:robot-trace',
  COMPANY_STREAM: 'iipark:company:stream',
  AGENT_SCHEDULES: 'iipark:agent:schedules',
  AGENT_SCHEDULES_CHANGED: 'iipark:agent:schedules-changed',
  AGENT_CREATE_SESSION: 'iipark:agent:create-session',
  AGENT_DELETE_SESSION: 'iipark:agent:delete-session',
  AGENT_UPDATE_SESSION: 'iipark:agent:update-session',
  AGENT_SEND_MESSAGE: 'iipark:agent:send-message',
  AGENT_ABORT_TURN: 'iipark:agent:abort-turn',
  AGENT_RESPOND_APPROVAL: 'iipark:agent:respond-approval',
  AGENT_RESPOND_ASK_QUESTION: 'iipark:agent:respond-ask-question',
  AGENT_GET_MODEL_CATALOG: 'iipark:agent:get-model-catalog',
  AGENT_GET_CAPABILITIES: 'iipark:agent:get-capabilities',
  AGENT_EXTENSIONS: 'iipark:agent:extensions',
  AGENT_SEARCH_FILES: 'iipark:agent:search-files',
  AGENT_LIST_SKILLS: 'iipark:agent:list-available-skills',
  AGENT_SWITCH_CONFIG: 'iipark:agent:switch-config',
  AGENT_FORK_SESSION: 'iipark:agent:fork-session',
  AGENT_START_PEER_TASK: 'iipark:agent:start-peer-task',
  AGENT_REWIND_SESSION: 'iipark:agent:rewind-session',
  AGENT_PREVIEW_REWIND: 'iipark:agent:preview-rewind',
  AGENT_COMPACT_SESSION: 'iipark:agent:compact-session',
  AGENT_SKIP_AUTO_COMPACT: 'iipark:agent:skip-auto-compact',
  AGENT_EXPORT_MARKDOWN: 'iipark:agent:export-markdown',
  AGENT_SAVE_CLIPBOARD_IMAGE: 'iipark:agent:save-clipboard-image',
  AGENT_PREVIEW_GENERATED_IMAGE: 'iipark:agent:preview-generated-image',
  AGENT_PREVIEW_VISUALIZATION: 'iipark:agent:preview-visualization',
  AGENT_SAVE_GENERATED_IMAGE: 'iipark:agent:save-generated-image',
  AGENT_ENQUEUE_MESSAGE: 'iipark:agent:enqueue-message',
  AGENT_REMOVE_QUEUED_MESSAGE: 'iipark:agent:remove-queued-message',
  AGENT_SET_SESSION_CONTEXT: 'iipark:agent:set-session-context',
  AGENT_GENERATE_HANDOFF_SUMMARY: 'iipark:agent:generate-handoff-summary',
  AGENT_HANDOFF_PROGRESS: 'iipark:agent:handoff-progress',
  AGENT_STOP_HANDOFF_SUMMARY: 'iipark:agent:stop-handoff-summary',
  AGENT_EVENT: 'iipark:agent-event',

  // Projects
  PROJECTS_LIST: 'iipark:projects:list',
  PROJECTS_CREATE: 'iipark:projects:create',
  PROJECTS_UPDATE: 'iipark:projects:update',
  PROJECTS_DELETE: 'iipark:projects:delete',
  PROJECTS_GET_GIT_INFO: 'iipark:projects:get-git-info',
  PROJECTS_GENERATE_COMMIT_MESSAGE: 'iipark:projects:generate-commit-message',
  PROJECTS_GIT_COMMIT: 'iipark:projects:git-commit',

  // Worktrees & Local Requirement Stage -> Project Bindings
  WORKTREES_ENSURE: 'iipark:worktrees:ensure',
  WORKTREES_BRANCHES: 'iipark:worktrees:branches',
  WORKTREES_COMPARE: 'iipark:worktrees:compare',
  WORKTREES_FINISH: 'iipark:worktrees:finish',
  WORKTREES_GET_DIFF: 'iipark:worktrees:get-diff',
  WORKTREES_GET_STATUS: 'iipark:worktrees:get-status',
  WORKTREES_CLEANUP: 'iipark:worktrees:cleanup',
  WORKTREES_LIST: 'iipark:worktrees:list',
  WORKTREES_GET_STAGE_BINDINGS: 'iipark:worktrees:get-stage-bindings',
  WORKTREES_LIST_STAGE_SUGGESTIONS: 'iipark:worktrees:list-stage-suggestions',
  WORKTREES_SET_REQUIREMENT_PROJECTS: 'iipark:worktrees:set-requirement-projects',
  WORKTREES_SET_STAGE_BINDING: 'iipark:worktrees:set-stage-binding',
  WORKTREES_AUTO_MATCH_AND_ENSURE: 'iipark:worktrees:auto-match-and-ensure',

  // Settings
  SETTINGS_GET: 'iipark:settings:get',
  SETTINGS_UPDATE: 'iipark:settings:update',
  SETTINGS_RESET: 'iipark:settings:reset',

  // AI Providers
  PROVIDERS_LIST: 'iipark:providers:list',
  PROVIDERS_REFRESH: 'iipark:providers:refresh',
  CODEX_UPDATE_GET: 'iipark:codex-update:get',
  CODEX_UPDATE_CHECK: 'iipark:codex-update:check',
  CODEX_UPDATE_INSTALL: 'iipark:codex-update:install',
  CODEX_UPDATE_EVENT: 'iipark:codex-update:event',
  PROVIDERS_SET_ENABLED: 'iipark:providers:set-enabled',
  PROVIDERS_RUN_ACTION: 'iipark:providers:run-action',

  // Workspace
  WORKSPACE_PICK_FOLDER: 'iipark:workspace:pick-folder',
  WORKSPACE_PICK_FILES: 'iipark:workspace:pick-files',
  WORKSPACE_LIST_FILES: 'iipark:workspace:list-files',
  WORKSPACE_SEARCH_FILES: 'iipark:workspace:search-files',
  WORKSPACE_READ_FILE_PREVIEW: 'iipark:workspace:read-file-preview',
  WORKSPACE_FILE_LINK_ACTION: 'iipark:workspace:file-link-action',
  WORKSPACE_GET_CHANGES: 'iipark:workspace:get-changes',
  WORKSPACE_REVIEW_DIFF: 'iipark:workspace:review-diff',
  WORKSPACE_REVIEW_ACTION: 'iipark:workspace:review-action',
  WORKSPACE_GIT_REMOTE: 'iipark:workspace:git-remote',
  WORKSPACE_OPEN_IN_FINDER: 'iipark:workspace:open-in-finder',
  WORKSPACE_LIST_OPEN_IN_APPS: 'iipark:workspace:list-open-in-apps',
  WORKSPACE_OPEN_IN_APP: 'iipark:workspace:open-in-app',

  // Terminal
  TERMINAL_CREATE: 'iipark:terminal:create',
  TERMINAL_WRITE: 'iipark:terminal:write',
  TERMINAL_RESIZE: 'iipark:terminal:resize',
  TERMINAL_KILL: 'iipark:terminal:kill',
  TERMINAL_DATA: 'iipark:terminal:data',
  TERMINAL_EXIT: 'iipark:terminal:exit',

  // Embedded Browser
  BROWSER_GET_STATE: 'iipark:browser:get-state',
  BROWSER_SET_BOUNDS: 'iipark:browser:set-bounds',
  BROWSER_CREATE_TAB: 'iipark:browser:create-tab',
  BROWSER_CLOSE_TAB: 'iipark:browser:close-tab',
  BROWSER_ACTIVATE_TAB: 'iipark:browser:activate-tab',
  BROWSER_NAVIGATE: 'iipark:browser:navigate',
  BROWSER_GO_BACK: 'iipark:browser:go-back',
  BROWSER_GO_FORWARD: 'iipark:browser:go-forward',
  BROWSER_RELOAD: 'iipark:browser:reload',
  BROWSER_STOP: 'iipark:browser:stop',
  BROWSER_SET_ZOOM: 'iipark:browser:set-zoom',
  BROWSER_SET_VIEWPORT: 'iipark:browser:set-viewport',
  BROWSER_TOGGLE_DEVTOOLS: 'iipark:browser:toggle-devtools',
  BROWSER_OPEN_EXTERNAL: 'iipark:browser:open-external',
  BROWSER_FIND_IN_PAGE: 'iipark:browser:find-in-page',
  BROWSER_STOP_FIND_IN_PAGE: 'iipark:browser:stop-find-in-page',
  BROWSER_SET_GRAB_MODE: 'iipark:browser:set-grab-mode',
  BROWSER_GET_CONSOLE_LOGS: 'iipark:browser:get-console-logs',
  BROWSER_CLEAR_CONSOLE_LOGS: 'iipark:browser:clear-console-logs',
  BROWSER_GET_NETWORK_LOGS: 'iipark:browser:get-network-logs',
  BROWSER_CLEAR_NETWORK_LOGS: 'iipark:browser:clear-network-logs',
  BROWSER_GET_HISTORY_SUGGESTIONS: 'iipark:browser:get-history-suggestions',
  BROWSER_TRUST_CERTIFICATE: 'iipark:browser:trust-certificate',
  BROWSER_EVENT_STATE_CHANGED: 'iipark:browser:state-changed',
  BROWSER_EVENT_FIND_RESULT: 'iipark:browser:find-result',
  BROWSER_EVENT_ELEMENT_GRABBED: 'iipark:browser:element-grabbed',
  BROWSER_EVENT_SHORTCUT: 'iipark:browser:shortcut',

  // Computer Use
  COMPUTER_GET_STATUS: 'iipark:computer:get-status',
  COMPUTER_TEST_CONNECTION: 'iipark:computer:test-connection',
  COMPUTER_OPEN_PERMISSION_SETTINGS: 'iipark:computer:open-permission-settings',
  COMPUTER_EVENT_STATE_CHANGED: 'iipark:computer:state-changed',

  // AI Provider Quota
  QUOTA_GET: 'iipark:quota:get',
  QUOTA_REFRESH: 'iipark:quota:refresh',
  QUOTA_EVENT_UPDATE: 'iipark:quota:update',

  // AI Provider Account Switching
  ACCOUNTS_LIST: 'iipark:accounts:list',
  ACCOUNTS_SELECT: 'iipark:accounts:select',
  ACCOUNTS_ADD: 'iipark:accounts:add',
  ACCOUNTS_REAUTHENTICATE: 'iipark:accounts:reauthenticate',
  ACCOUNTS_FINISH_LOGIN: 'iipark:accounts:finish-login',
  ACCOUNTS_CANCEL_LOGIN: 'iipark:accounts:cancel-login',
  ACCOUNTS_RENAME: 'iipark:accounts:rename',
  ACCOUNTS_LOGOUT: 'iipark:accounts:logout',
  ACCOUNTS_REMOVE: 'iipark:accounts:remove',
  ACCOUNTS_REFRESH_QUOTAS: 'iipark:accounts:refresh-quotas',
  ACCOUNTS_EVENT_UPDATE: 'iipark:accounts:update',

  // Enterprise
  ENTERPRISE_GET_STATE: 'iipark:enterprise:get-state',
  ENTERPRISE_GET_CLOUD_CONFIG: 'iipark:enterprise:get-cloud-config',
  ENTERPRISE_CONSUME_PENDING_DEEP_LINK: 'iipark:enterprise:consume-pending-deep-link',
  ENTERPRISE_DEEP_LINK_CONNECT: 'iipark:enterprise:deep-link-connect',
  ENTERPRISE_SET_SERVER_URL: 'iipark:enterprise:set-server-url',
  ENTERPRISE_FETCH_SERVER_INFO: 'iipark:enterprise:fetch-server-info',
  ENTERPRISE_SETUP_FIRST_ADMIN: 'iipark:enterprise:setup-first-admin',
  ENTERPRISE_CLEAR_PENDING_MEMBERSHIP: 'iipark:enterprise:clear-pending-membership',
  ENTERPRISE_LOGIN: 'iipark:enterprise:login',
  ENTERPRISE_REGISTER: 'iipark:enterprise:register',
  ENTERPRISE_LOGOUT: 'iipark:enterprise:logout',
  ENTERPRISE_SWITCH_TEAM: 'iipark:enterprise:switch-team',
  ENTERPRISE_REQUEST: 'iipark:enterprise:request',
  ENTERPRISE_GET_CONNECTOR_STATUS: 'iipark:enterprise:get-connector-status',
  ENTERPRISE_RECONNECT_CONNECTOR: 'iipark:enterprise:reconnect-connector',
  ENTERPRISE_RETRY_CONNECTION: 'iipark:enterprise:retry-connection',
  ENTERPRISE_SYNC_SKILLS_NOW: 'iipark:enterprise:sync-skills-now',
  ENTERPRISE_GET_SYNCED_SKILLS_SUMMARY: 'iipark:enterprise:get-synced-skills-summary',
  ENTERPRISE_GET_SKILL_VERSION_FILES: 'iipark:enterprise:get-skill-version-files',
  ENTERPRISE_GET_SKILL_VERSION_FILE_CONTENT: 'iipark:enterprise:get-skill-version-file-content',
  ENTERPRISE_GET_SKILL_DIFF: 'iipark:enterprise:get-skill-diff',
  ENTERPRISE_UPDATE_WORKSPACES: 'iipark:enterprise:update-workspaces',
  ENTERPRISE_GET_MCP_ENV: 'iipark:enterprise:get-mcp-env',
  ENTERPRISE_SUBSCRIBE_SESSION: 'iipark:enterprise:subscribe-session',
  ENTERPRISE_UNSUBSCRIBE_SESSION: 'iipark:enterprise:unsubscribe-session',
  ENTERPRISE_EVENT_SESSION: 'iipark:enterprise:session-event',
  ENTERPRISE_EVENT_AUTH_STATE: 'iipark:enterprise:auth-state-changed',
  ENTERPRISE_EVENT_CONNECTOR_STATUS: 'iipark:enterprise:connector-status-changed',
  ENTERPRISE_EVENT_SKILL_DRAFT: 'iipark:enterprise:skill-draft-created',

  // Enterprise Organization, 4-Layer Memories & Distributed Group Chat
  ENTERPRISE_GET_KNOWLEDGE_CATALOG: 'iipark:enterprise:get-knowledge-catalog',
  ENTERPRISE_LIST_DEPARTMENTS: 'iipark:enterprise:list-departments',
  ENTERPRISE_LIST_PROJECTS: 'iipark:enterprise:list-projects',
  ENTERPRISE_RESOLVE_WORKSPACE_PROJECT: 'iipark:enterprise:resolve-workspace-project',
  ENTERPRISE_LIST_MEMORIES: 'iipark:enterprise:list-memories',
  ENTERPRISE_SEARCH_MEMORIES: 'iipark:enterprise:search-memories',
  ENTERPRISE_UPSERT_MEMORY: 'iipark:enterprise:upsert-memory',
  ENTERPRISE_UPDATE_MEMORY: 'iipark:enterprise:update-memory',
  ENTERPRISE_VERIFY_MEMORY: 'iipark:enterprise:verify-memory',
  ENTERPRISE_DELETE_MEMORY: 'iipark:enterprise:delete-memory',
  ENTERPRISE_ROLLBACK_MEMORY: 'iipark:enterprise:rollback-memory',
  TEAM_SKILL_WITHDRAW_DRAFT: 'iipark:enterprise:withdraw-skill-draft',
  ENTERPRISE_GET_MEMORY: 'iipark:enterprise:get-memory',
  ENTERPRISE_GET_MEMORY_REVISIONS: 'iipark:enterprise:get-memory-revisions',
  ENTERPRISE_WITHDRAW_AUTO_MEMORY: 'iipark:enterprise:withdraw-auto-memory',
  ENTERPRISE_GET_RECENT_AUTO_MEMORIES: 'iipark:enterprise:get-recent-auto-memories',
  ENTERPRISE_SYNC_MEMORIES_NOW: 'iipark:enterprise:sync-memories-now',

  // Enterprise Requirements Sync & Real-Time Notifications
  ENTERPRISE_SYNC_REQUIREMENTS: 'iipark:enterprise:sync-requirements',
  ENTERPRISE_GET_NOTIFICATIONS: 'iipark:enterprise:get-notifications',
  ENTERPRISE_MARK_NOTIFICATION_READ: 'iipark:enterprise:mark-notification-read',
  ENTERPRISE_MARK_ALL_NOTIFICATIONS_READ: 'iipark:enterprise:mark-all-notifications-read',
  ENTERPRISE_GET_NOTIFICATION_STATUS: 'iipark:enterprise:get-notification-status',
  ENTERPRISE_RECONNECT_NOTIFICATIONS: 'iipark:enterprise:reconnect-notifications',
  ENTERPRISE_EVENT_NOTIFICATION: 'iipark:enterprise:notification-event',
  ENTERPRISE_NOTIFICATION_CLICKED: 'iipark:enterprise:notification-clicked',
  ENTERPRISE_ADD_SESSION_MEMBERS: 'iipark:enterprise:add-session-members',
  ENTERPRISE_REMOVE_SESSION_MEMBER: 'iipark:enterprise:remove-session-member',
  ENTERPRISE_TRANSITION_REQUIREMENT_STAGE: 'iipark:enterprise:transition-requirement-stage',
  ENTERPRISE_BLOCK_REQUIREMENT_STAGE: 'iipark:enterprise:block-requirement-stage',
  ENTERPRISE_UNBLOCK_REQUIREMENT_STAGE: 'iipark:enterprise:unblock-requirement-stage',
  ENTERPRISE_CANCEL_REQUIREMENT: 'iipark:enterprise:cancel-requirement',
  ENTERPRISE_REOPEN_REQUIREMENT: 'iipark:enterprise:reopen-requirement',
  ENTERPRISE_LIST_REQUIREMENTS: 'iipark:enterprise:list-requirements',
  ENTERPRISE_UPDATE_REQUIREMENT: 'iipark:enterprise:update-requirement',
  ENTERPRISE_SET_REQUIREMENT_STAGE_STATUS: 'iipark:enterprise:set-requirement-stage-status',
  ENTERPRISE_DISPATCH_STAGE_TASKS: 'iipark:enterprise:dispatch-stage-tasks',
  ENTERPRISE_PROMOTE_SESSION_TO_REQUIREMENT: 'iipark:enterprise:promote-session-to-requirement',
  ENTERPRISE_GET_REQUIREMENT_GROUP_CONTEXT: 'iipark:enterprise:get-requirement-group-context',
  ENTERPRISE_RESOLVE_GROUP_CARD_ACTION: 'iipark:enterprise:resolve-group-card-action',
  ENTERPRISE_POST_SESSION_MESSAGE: 'iipark:enterprise:post-session-message',
  ENTERPRISE_POST_AGENT_REPLY: 'iipark:enterprise:post-agent-reply',
  ENTERPRISE_MARK_SESSION_READ: 'iipark:enterprise:mark-session-read',

  // Local-only Personal Knowledge (0 bytes uploaded to enterprise servers)
  PERSONAL_LIST_MEMORIES: 'iipark:personal:list-memories',
  PERSONAL_ADD_MEMORY: 'iipark:personal:add-memory',
  PERSONAL_UPDATE_MEMORY: 'iipark:personal:update-memory',
  PERSONAL_DELETE_MEMORY: 'iipark:personal:delete-memory',
  PERSONAL_ROLLBACK_MEMORY: 'iipark:personal:rollback-memory',
  PERSONAL_LIST_SKILLS: 'iipark:personal:list-skills',
  PERSONAL_UPSERT_SKILL: 'iipark:personal:upsert-skill',
  PERSONAL_DELETE_SKILL: 'iipark:personal:delete-skill',
  PERSONAL_ROLLBACK_SKILL: 'iipark:personal:rollback-skill',
  PERSONAL_SYNC_SKILL_MIRRORS: 'iipark:personal:sync-skill-mirrors',

  // Requirement Workflow Refactor (Fast Recommender, Bot, Private Mention Triage, Group Context)
  REQUIREMENT_RECOMMEND_PROJECT: 'iipark:requirements:recommend-project',
  REQUIREMENT_CREATE_SESSION: 'iipark:requirements:create-session',
  REQUIREMENT_MIGRATE_SESSION: 'iipark:requirements:migrate-session',
  REQUIREMENT_RUN_BOT_TURN: 'iipark:requirements:run-bot-turn',
  REQUIREMENT_EXECUTE_BOT_ACTION: 'iipark:requirements:execute-bot-action',
  REQUIREMENT_GET_BOT_SESSION: 'iipark:requirements:get-bot-session',
  REQUIREMENT_UPDATE_BOT_CONFIG: 'iipark:requirements:update-bot-config',
  REQUIREMENT_ABORT_BOT_TURN: 'iipark:requirements:abort-bot-turn',
  REQUIREMENT_RESPOND_BOT_APPROVAL: 'iipark:requirements:respond-bot-approval',
  REQUIREMENT_RESPOND_BOT_QUESTION: 'iipark:requirements:respond-bot-question',
  REQUIREMENT_COMPACT_BOT_SESSION: 'iipark:requirements:compact-bot-session',
  REQUIREMENT_LIST_MENTION_TRIAGE: 'iipark:requirements:list-mention-triage',
  REQUIREMENT_TRIGGER_MENTION_TRIAGE: 'iipark:requirements:trigger-mention-triage',
  REQUIREMENT_EXECUTE_TRIAGE_ACTION: 'iipark:requirements:execute-triage-action',
  REQUIREMENT_DISMISS_MENTION_TRIAGE: 'iipark:requirements:dismiss-mention-triage',
  REQUIREMENT_GET_SESSION_GROUP_CONTEXT: 'iipark:requirements:get-session-group-context',
  REQUIREMENT_SET_SESSION_GROUP_CONTEXT_ENABLED: 'iipark:requirements:set-session-group-context-enabled',
  REQUIREMENT_REFRESH_SESSION_CONTEXT: 'iipark:requirements:refresh-session-context',
  REQUIREMENT_COLLECT_GIT_REFS: 'iipark:requirements:collect-git-refs',
  REQUIREMENT_RESPOND_WORKFLOW_CONFIRM: 'iipark:requirements:respond-workflow-confirm',
  REQUIREMENT_LIST_SUGGESTIONS: 'iipark:requirements:list-suggestions',
  REQUIREMENT_DECIDE_SUGGESTION: 'iipark:requirements:decide-suggestion',
  REQUIREMENT_SUGGESTIONS_UPDATED: 'iipark:requirements:suggestions-updated',
  REQUIREMENT_GET_STAGE_NOTE: 'iipark:requirements:get-stage-note',
  REQUIREMENT_SAVE_STAGE_NOTE: 'iipark:requirements:save-stage-note',
  REQUIREMENT_CLEAR_STAGE_NOTE: 'iipark:requirements:clear-stage-note',
  STAGE_NOTES_COMPACT: 'iipark:requirements:compact-stage-note',
  STAGE_NOTES_SET_LOCKED: 'iipark:requirements:set-stage-note-locked',
  STAGE_NOTES_REVERT: 'iipark:requirements:revert-stage-note',
  REQUIREMENT_EVENT_STAGE_NOTE_UPDATED: 'iipark:requirements:stage-note-updated',
  REQUIREMENT_EVENT_MENTION_TRIAGE: 'iipark:requirements:mention-triage-event',
  REQUIREMENT_EVENT_BOT_EFFECT: 'iipark:requirements:bot-effect',
  REQUIREMENT_EVENT_WORKFLOW_CONFIRM: 'iipark:requirements:workflow-confirm-request',

  // Space Isolation & Migration
  SPACE_GET_STATE: 'iipark:space:get-state',
  SPACE_SWITCH: 'iipark:space:switch',
  SPACE_GET_MIGRATION_INVENTORY: 'iipark:space:get-migration-inventory',
  SPACE_MIGRATE_PERSONAL: 'iipark:space:migrate-personal',
  SPACE_DISMISS_MIGRATION_PROMPT: 'iipark:space:dismiss-migration-prompt',
  SPACE_TRANSFER_ITEM: 'iipark:space:transfer-item',
  SPACE_GET_CONVERSATION_READS: 'iipark:space:get-conversation-reads',
  SPACE_UPDATE_CONVERSATION_READS: 'iipark:space:update-conversation-reads',
  SPACE_EVENT_CHANGED: 'iipark:space:changed',

  // App
  APP_GET_INFO: 'iipark:app:get-info',
  APP_NOTIFY: 'iipark:app:notify',
  APP_OPEN_EXTERNAL: 'iipark:app:open-external',
  APP_SET_BADGE_COUNT: 'iipark:app:set-badge-count',
  APP_GET_STORAGE_STATS: 'iipark:app:get-storage-stats',
  APP_CLEAR_ATTACHMENT_CACHE: 'iipark:app:clear-attachment-cache',

  // Static Update Checker
  UPDATES_CHECK: 'iipark:updates:check',
  UPDATES_GET_STATUS: 'iipark:updates:get-status',
  UPDATES_GET_SETTINGS: 'iipark:updates:get-settings',
  UPDATES_SET_SETTINGS: 'iipark:updates:set-settings',
  UPDATES_EVENT_STATUS: 'iipark:updates:status-changed'
} as const

// ─── Preload API exposed at window.iipark ───────────────────────────────────

export interface DesktopWorkspaceApi {
  company: CompanyDesktopApi
  agent: {
    schedules: (input: ScheduleQuery) => Promise<ScheduleSnapshot>
    onSchedulesChanged: (cb: (change: ScheduleEvent) => void) => () => void
    searchHistory: (query: string, sessionId?: string) => Promise<SessionSearchHit[]>
    editQueue: (sessionId: string, itemId: string, change: string | number) => Promise<boolean>
    listSessions: () => Promise<LocalSessionSummary[]>
    listSubagentSessions: (parentSessionId: string) => Promise<LocalSession[]>
    cancelSubagent: (parentSessionId: string, subagentId: string) => Promise<{ ok: boolean }>
    promoteSubagent: (childSessionId: string) => Promise<LocalSession | null>
    readSubagentTrace: (parentSessionId: string, subagentId: string) => Promise<LocalMessageBlock[] | null>
    replySubagentQuestion: (
      parentSessionId: string,
      questionId: string,
      answer: string
    ) => Promise<{ ok: boolean; error?: string }>
    getSession: (id: string) => Promise<LocalSession | null>
    createSession: (input: CreateLocalSessionInput) => Promise<LocalSession>
    deleteSession: (id: string) => Promise<{ ok: boolean }>
    updateSession: (id: string, patch: UpdateLocalSessionPatch) => Promise<LocalSession | null>
    sendMessage: (sessionId: string, input: SendMessageInput) => Promise<SendMessageResult>
    abortTurn: (sessionId: string) => Promise<{ ok: boolean }>
    respondApproval: (
      sessionId: string,
      approvalId: string,
      decision: ApprovalDecision
    ) => Promise<{ ok: boolean; error?: string }>
    respondAskQuestion: (
      sessionId: string,
      questionId: string,
      input: RespondAskQuestionInput
    ) => Promise<{ ok: boolean; error?: string }>
    getModelCatalog: (
      options?: GetModelCatalogOptions
    ) => Promise<Record<AgentKind, AgentModelCatalog>>
    extensions: (input: ExtensionRequest) => Promise<ExtensionList>
    getCapabilities: (
      options?: GetCapabilitiesOptions
    ) => Promise<Record<AgentKind, AgentCapabilitiesSnapshot>>
    searchFiles: (
      agentType: AgentKind,
      cwd: string,
      query: string,
      limit?: number
    ) => Promise<WorkspaceFileEntry[]>
    listAvailableSkills: (workspacePath?: string | null) => Promise<AvailableSkillItem[]>
    switchConfig: (
      sessionId: string,
      patch: SwitchSessionConfigPatch
    ) => Promise<LocalSession | null>
    forkSession: (sessionId: string, upToMessageId?: string, isolate?: PersonalWorktreeOptions) => Promise<LocalSession | null>
    startPeerTask: (sessionId: string, input: PeerTaskInput) => Promise<string>
    previewRewind: (sessionId: string, messageId: string) => Promise<RewindPreview>
    rewindSession: (sessionId: string, messageId: string, options?: RewindOptions) => Promise<RewindSessionResult>
    compactSession: (sessionId: string) => Promise<CompactSessionResult>
    skipAutoCompact: (sessionId: string) => Promise<{ ok: boolean }>
    exportMarkdown: (sessionId: string) => Promise<ExportMarkdownResult>
    saveClipboardImage: (input: SaveClipboardImageInput) => Promise<LocalAttachment>
    previewGeneratedImage: (sessionId: string, filePath: string) => Promise<LocalAttachment>
    previewVisualization: (sessionId: string, filePath: string) => Promise<VisualizationPreview | null>
    saveGeneratedImage: (sessionId: string, filePath: string) => Promise<void>
    enqueueMessage: (
      sessionId: string,
      input: SendMessageInput
    ) => Promise<{ ok: boolean; queuedMessages: QueuedMessage[]; error?: string; mainNotice?: string }>
    removeQueuedMessage: (
      sessionId: string,
      queueId: string
    ) => Promise<{ ok: boolean; queuedMessages: QueuedMessage[] }>
    setSessionContext: (sessionId: string, contextMarkdown: string) => Promise<{ ok: boolean }>
    generateHandoffSummary: (
      input: GenerateHandoffSummaryInput,
      onProgress?: (progress: HandoffSummaryProgress) => void
    ) => Promise<GenerateHandoffSummaryResult>
    stopHandoffSummary: (requestId: string) => void
    onEvent: (cb: (event: AgentStreamEvent) => void) => () => void
  }
  projects: {
    list: (spaceKey?: string) => Promise<Project[]>
    create: (input: CreateProjectInput) => Promise<Project>
    update: (id: string, patch: UpdateProjectPatch) => Promise<Project | null>
    delete: (id: string) => Promise<{ ok: boolean }>
    getGitInfo: (folderPath: string | null) => Promise<ProjectGitInfo>
    generateCommitMessage: (input: GitCommitMessageInput) => Promise<string>
    gitCommit: (input: GitCommitInput) => Promise<GitCommitResult>
  }
  worktrees: {
    branches: (cwd: string) => Promise<string[]>
    compare: (sessionId: string, peerId?: string) => Promise<PersonalWorktreePreview>
    finish: (sessionId: string, action: 'apply' | 'remove', revision: string) => Promise<void>
    ensure: (input: WorktreeEnsureInput) => Promise<WorktreeInfo>
    getDiff: (
      worktreePath: string,
      baseBranch?: string | null,
      options?: WorktreeDiffOptions
    ) => Promise<WorktreeDiffResult>
    getStatus: (worktreePath: string) => Promise<WorktreeStatusInfo>
    cleanup: (
      worktreePath: string,
      options?: { force?: boolean }
    ) => Promise<WorktreeCleanupResult>
    list: () => Promise<WorktreeInfo[]>
    getStageBindings: () => Promise<Record<string, StageProjectBinding>>
    listStageSuggestions: () => Promise<Record<string, StageProjectSuggestion>>
    setRequirementProjects: (input: SetRequirementProjectsInput) => Promise<void>
    setStageBinding: (
      requirementStageId: string,
      requirementId: string,
      localProjectId: string | null
    ) => Promise<Record<string, StageProjectBinding>>
    autoMatchAndEnsure: (input: AutoMatchAndEnsureInput) => Promise<AutoMatchAndEnsureResult>
  }
  settings: {
    get: () => Promise<AppSettings>
    update: (patch: UpdateAppSettingsPatch) => Promise<AppSettings>
    reset: () => Promise<AppSettings>
  }
  providers: {
    getCodexUpdate: () => Promise<CodexUpdateState>
    checkCodexUpdate: () => Promise<CodexUpdateState>
    updateCodex: (expectedVersion: string) => Promise<CodexUpdateState>
    onCodexUpdate: (cb: (state: CodexUpdateState) => void) => () => void
    list: (options?: ListProvidersOptions) => Promise<AiProviderStatus[]>
    refresh: (options?: ListProvidersOptions) => Promise<AiProviderStatus[]>
    setEnabled: (agentType: AgentKind, enabled: boolean) => Promise<SetProviderEnabledResult>
    runAction: (input: ProviderRunActionInput) => Promise<ProviderRunActionResult>
  }
  workspace: {
    getPathForFile: (file: File) => string
    pickFolder: () => Promise<PickFolderResult>
    pickFiles: () => Promise<PickFilesResult>
    listFiles: (rootPath: string, relDir?: string) => Promise<WorkspaceFileEntry[]>
    searchFiles: (
      rootPath: string,
      query: string,
      limit?: number
    ) => Promise<WorkspaceFileEntry[]>
    readFilePreview: (rootPath: string, relPath: string) => Promise<FilePreviewResult>
    fileLinkAction: {
      (rootPath: string | null, filePath: string, action: 'preview'): Promise<FilePreviewResult>
      (rootPath: string | null, filePath: string, action: 'external' | 'copy'): Promise<void>
    }
    getWorkspaceChanges: (sessionId: string, base?: string, projectId?: string) => Promise<WorkspaceChangesResult>
    getReviewDiff: (sessionId: string, input: ReviewFileInput) => Promise<ReviewDiff>
    applyReviewAction: (sessionId: string, input: ReviewAction) => Promise<void>
    gitRemote: (sessionId: string, input: ReviewRemoteInput) => Promise<ReviewRemoteResult>
    openInFinder: (targetPath: string) => Promise<{ ok: boolean }>
    listOpenInApps: () => Promise<OpenInAppInfo[]>
    openInApp: (targetPath: string, appId: string) => Promise<{ ok: boolean; error?: string }>
  }
  terminal: {
    create: (input: TerminalCreateInput) => Promise<TerminalCreateResult>
    write: (ptyId: string, data: string) => Promise<{ ok: boolean }>
    resize: (ptyId: string, cols: number, rows: number) => Promise<{ ok: boolean }>
    kill: (ptyId: string) => Promise<{ ok: boolean }>
    onData: (cb: (event: TerminalDataEvent) => void) => () => void
    onExit: (cb: (event: TerminalExitEvent) => void) => () => void
  }
  browser: {
    getState: () => Promise<BrowserStateSnapshot>
    setBounds: (bounds: BrowserBounds) => Promise<{ ok: boolean }>
    createTab: (input?: BrowserCreateTabInput) => Promise<BrowserStateSnapshot>
    closeTab: (tabId: string) => Promise<BrowserStateSnapshot>
    activateTab: (tabId: string) => Promise<BrowserStateSnapshot>
    navigate: (url: string, tabId?: string) => Promise<BrowserStateSnapshot>
    goBack: (tabId?: string) => Promise<BrowserStateSnapshot>
    goForward: (tabId?: string) => Promise<BrowserStateSnapshot>
    reload: (options?: BrowserReloadOptions) => Promise<BrowserStateSnapshot>
    stop: (tabId?: string) => Promise<BrowserStateSnapshot>
    setZoom: (zoomFactor: number, tabId?: string) => Promise<BrowserStateSnapshot>
    setViewport: (preset: BrowserViewportPreset, tabId?: string) => Promise<BrowserStateSnapshot>
    toggleDevTools: (tabId?: string) => Promise<BrowserStateSnapshot>
    openExternal: (tabId?: string) => Promise<{ ok: boolean; error?: string }>
    findInPage: (
      query: string,
      options?: BrowserFindInPageOptions
    ) => Promise<{ ok: boolean; requestId?: number }>
    stopFindInPage: (options?: BrowserStopFindInPageOptions) => Promise<{ ok: boolean }>
    setGrabMode: (enabled: boolean, tabId?: string) => Promise<BrowserStateSnapshot>
    getConsoleLogs: (options?: BrowserConsoleLogsOptions) => Promise<BrowserConsoleEntry[]>
    clearConsoleLogs: (tabId?: string) => Promise<{ ok: boolean }>
    getNetworkLogs: (options?: BrowserNetworkLogsOptions) => Promise<BrowserNetworkEntry[]>
    clearNetworkLogs: (tabId?: string) => Promise<{ ok: boolean }>
    getHistorySuggestions: (query?: string, limit?: number) => Promise<BrowserHistorySuggestion[]>
    trustCertificate: (input?: BrowserTrustCertificateInput) => Promise<BrowserStateSnapshot>
    onStateChanged: (cb: (snapshot: BrowserStateSnapshot) => void) => () => void
    onFindResult: (cb: (result: BrowserFindState) => void) => () => void
    onElementGrabbed: (cb: (element: BrowserGrabbedElement) => void) => () => void
    onShortcut: (cb: (action: BrowserShortcutAction) => void) => () => void
  }
  computer: {
    getStatus: (options?: ComputerGetStatusOptions) => Promise<ComputerStatusSnapshot>
    testConnection: () => Promise<ComputerTestConnectionResult>
    openPermissionSettings: (pane: ComputerPermissionPane) => Promise<{ ok: boolean; error?: string }>
    onStateChanged: (cb: (snapshot: ComputerStatusSnapshot) => void) => () => void
  }
  quota: {
    get: () => Promise<QuotaSummaryState>
    refresh: (options?: RefreshQuotaOptions) => Promise<QuotaSummaryState>
    onUpdate: (cb: (state: QuotaSummaryState) => void) => () => void
  }
  accounts: {
    list: (options?: ListAgentAccountsOptions) => Promise<AgentAccountsState>
    select: (input: SelectAgentAccountInput) => Promise<AgentAccountMutationResult>
    add: (input: AddAgentAccountInput) => Promise<AgentAccountLoginStartResult>
    reauthenticate: (input: ReauthenticateAgentAccountInput) => Promise<AgentAccountLoginStartResult>
    finishLogin: (input: FinishAgentAccountLoginInput) => Promise<AgentAccountMutationResult>
    cancelLogin: (input: CancelAgentAccountLoginInput) => Promise<AgentAccountMutationResult>
    rename: (input: RenameAgentAccountInput) => Promise<AgentAccountMutationResult>
    logout: (input: LogoutAgentAccountInput) => Promise<AgentAccountMutationResult>
    remove: (input: RemoveAgentAccountInput) => Promise<AgentAccountMutationResult>
    refreshQuotas: (input?: RefreshInactiveAccountQuotasInput) => Promise<AgentAccountsState>
    onUpdate: (cb: (state: AgentAccountsState) => void) => () => void
  }
  enterprise: {
    getKnowledgeCatalog: () => Promise<KnowledgeCatalog>
    getState: () => Promise<IIParkAuthState>
    getCloudConfig: () => Promise<IIParkCloudHostingConfig>
    consumePendingDeepLink: () => Promise<IIParkDeepLinkConnectPayload | null>
    onDeepLinkConnect: (cb: (payload: IIParkDeepLinkConnectPayload) => void) => () => void
    setServerUrl: (serverUrl: string) => Promise<IIParkAuthState>
    fetchServerInfo: (serverUrl: string) => Promise<IIParkServerInfoResult>
    setupFirstAdmin: (input: IIParkSetupFirstAdminInput) => Promise<IIParkAuthActionResult>
    clearPendingMembership: () => Promise<IIParkAuthState>
    login: (input: IIParkLoginInput) => Promise<IIParkAuthActionResult>
    register: (input: IIParkRegisterInput) => Promise<IIParkAuthActionResult>
    logout: () => Promise<IIParkAuthState>
    switchTeam: (teamId: string) => Promise<IIParkAuthState>
    request: <T = unknown>(input: IIParkRequestInput) => Promise<IIParkRequestResult<T>>
    getConnectorStatus: () => Promise<IIParkConnectorStatus>
    reconnectConnector: () => Promise<IIParkConnectorStatus>
    retryConnection: () => Promise<IIParkAuthState>
    syncSkillsNow: (options?: { forceFlushAgy?: boolean }) => Promise<IIParkSyncSkillsResult>
    getSyncedSkillsSummary: () => Promise<IIParkSyncedSkillsSummary>
    getSkillVersionFiles: (
      skillId: string,
      version: number,
      options?: { teamId?: string; manage?: boolean }
    ) => Promise<IIParkRequestResult<IIParkSkillVersionFilesResponse>>
    getSkillVersionFileContent: (
      skillId: string,
      version: number,
      filePath: string,
      options?: { teamId?: string; manage?: boolean }
    ) => Promise<IIParkRequestResult<IIParkSkillVersionFileContentResponse>>
    getSkillDiff: (
      skillId: string,
      options?: { from?: number; to?: number; teamId?: string; manage?: boolean }
    ) => Promise<IIParkRequestResult<IIParkSkillBundleDiffResponse>>
    updateConnectorWorkspaces: (
      workspaces: Array<string | IIParkWorkspaceEntry>
    ) => Promise<IIParkConnectorStatus>
    getMcpEnv: () => Promise<IIParkMcpEnv | null>
    subscribeSession: (sessionId: string) => Promise<{ ok: boolean; error?: string }>
    unsubscribeSession: (sessionId: string) => Promise<{ ok: boolean }>
    onSessionEvent: (cb: (payload: IIParkSessionEventPayload) => void) => () => void
    onAuthStateChange: (cb: (state: IIParkAuthState) => void) => () => void
    onConnectorStatusChange: (cb: (status: IIParkConnectorStatus) => void) => () => void
    onSkillDraftCreated: (cb: (notice: IIParkDraftNotice) => void) => () => void

    // Departments
    listDepartments: () => Promise<{ ok: boolean; departments: IIParkDepartment[]; error?: string }>
    listProjects: () => Promise<{
      ok: boolean
      projects: IIParkEnterpriseProject[]
      error?: string
    }>
    resolveWorkspaceProject: (
      workspacePath: string,
      options?: { forceRefresh?: boolean }
    ) => Promise<IIParkResolveProjectResult>

    // 4-Layer Memories
    listMemories: (
      filter?: IIParkMemoryListFilter
    ) => Promise<{ ok: boolean; memories: IIParkMemoryItem[]; error?: string }>
    searchMemories: (
      input: IIParkMemorySearchInput
    ) => Promise<{ ok: boolean; result?: IIParkMemorySearchResult; error?: string }>
    upsertMemory: (input: IIParkUpsertMemoryInput) => Promise<IIParkUpsertMemoryResult>
    getMemory: (id: string) => Promise<{ ok: boolean; memory?: IIParkMemoryItem; error?: string }>
    updateMemory: (
      id: string,
      patch: MemoryClassification & {
        expectedVersion?: number
        title?: string
        summary?: string
        content?: string
        tags?: string[]
        relatedPaths?: string[]
        scope?: IIParkMemoryScope
        projectId?: string | null
        departmentId?: string | null
        category?: IIParkMemoryCategory
        status?: IIParkMemoryStatus
        locked?: boolean
        clearConflict?: boolean
        changeReason?: string
      }
    ) => Promise<{ ok: boolean; memory?: IIParkMemoryItem; error?: string }>
    verifyMemory: (
      id: string,
      input?: { status?: 'active' | 'stale' | 'archived'; confidenceDelta?: number; reason?: string }
    ) => Promise<{ ok: boolean; memory?: IIParkMemoryItem; error?: string }>
    rollbackMemory: (
      id: string,
      input?: { targetVersion?: number; reason?: string }
    ) => Promise<{ ok: boolean; memory?: IIParkMemoryItem; error?: string }>
    withdrawTeamSkillDraft: (
      skillId: string,
      version: number
    ) => Promise<{ ok: boolean; withdrawn?: boolean; error?: string }>
    deleteMemory: (id: string) => Promise<{ ok: boolean; error?: string }>
    getMemoryRevisions: (
      id: string
    ) => Promise<{ ok: boolean; revisions: IIParkMemoryRevision[]; error?: string }>
    withdrawAutoMemory: (
      auditId: string,
      action: 'delete' | 'make_private'
    ) => Promise<{ ok: boolean; error?: string }>
    getRecentAutoMemories: () => Promise<IIParkAutoMemoryAuditEntry[]>
    syncMemoriesNow: (projectId?: string | null) => Promise<{
      ok: boolean
      count: number
      lastSyncAt: string | null
      error?: string
    }>

    // Requirements Sync & Real-Time Notifications
    syncRequirements: (options?: {
      sprintId?: string
      since?: string
      includeArchived?: boolean
      reason?: 'startup' | 'login' | 'switch_team' | 'ws_reconnect' | 'window_focus' | 'manual'
    }) => Promise<{ ok: boolean; data?: RequirementSyncResponse; error?: string }>
    listRequirements: (options?: {
      teamId?: string
      sprintId?: string
      boardStatus?: string
      assigneeUserId?: string
      mine?: boolean
      search?: string
      includeArchived?: boolean
    }) => Promise<{
      ok: boolean
      status?: number
      data?: { requirements: Requirement[] }
      error?: string
    }>
    updateRequirement: (
      requirementId: string,
      patch: Record<string, unknown> & { archived?: boolean }
    ) => Promise<{
      ok: boolean
      status?: number
      data?: { requirement: Requirement }
      error?: string
      errorCode?: string
    }>
    getNotifications: (options?: {
      unreadOnly?: boolean
      since?: string
      limit?: number
    }) => Promise<{ ok: boolean; data?: NotificationListResponse; error?: string }>
    markNotificationRead: (
      id: string
    ) => Promise<{ ok: boolean; data?: MarkNotificationReadResponse; error?: string }>
    markAllNotificationsRead: () => Promise<{
      ok: boolean
      data?: MarkAllNotificationsReadResponse
      error?: string
    }>
    markSessionRead: (
      sessionId: string,
      lastReadSeq: number
    ) => Promise<{
      ok: boolean
      status?: number
      data?: { sessionId: string; lastReadSeq: number }
      error?: string
    }>
    getNotificationStatus: () => Promise<EnterpriseNotificationStatus>
    reconnectNotifications: () => Promise<EnterpriseNotificationStatus>
    onNotificationEvent: (cb: (event: EnterpriseNotificationEvent) => void) => () => void
    onNotificationClicked: (
      cb: (payload: EnterpriseNotificationClickedPayload) => void
    ) => () => void
    addSessionMembers: (
      sessionId: string,
      userIds: string[]
    ) => Promise<{ session: Session; members: SessionMember[] }>
    removeSessionMember: (
      sessionId: string,
      userId: string
    ) => Promise<{ session: Session; members: SessionMember[] }>
    transitionRequirementStage: (
      requirementId: string,
      stageId: string,
      command: RequirementStageTransitionCommand,
      reason?: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    blockRequirementStage: (
      requirementId: string,
      stageId: string,
      reason?: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    unblockRequirementStage: (
      requirementId: string,
      stageId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    cancelRequirement: (
      requirementId: string,
      reason?: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: { requirement: Requirement }
      error?: string
      errorCode?: string
    }>
    reopenRequirement: (
      requirementId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: { requirement: Requirement }
      error?: string
      errorCode?: string
    }>
    startRequirementStage: (
      requirementId: string,
      stageId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    reopenRequirementStage: (
      requirementId: string,
      stageId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    skipRequirementStage: (
      requirementId: string,
      stageId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    restoreRequirementStage: (
      requirementId: string,
      stageId: string
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    setRequirementStageStatus: (
      requirementId: string,
      stageId: string,
      status: RequirementStageStatus
    ) => Promise<{
      ok: boolean
      status?: number
      data?: StartRequirementStageResponse
      error?: string
      errorCode?: string
    }>
    dispatchStageTasks: (
      requirementId: string,
      stageId: string,
      payload: DispatchStageTasksRequestInput
    ) => Promise<{
      ok: boolean
      status?: number
      data?: DispatchStageTasksResponse
      error?: string
      errorCode?: string
    }>
    promoteSessionToRequirement: (
      serverSessionId: string,
      payload: PromoteSessionToRequirementRequestInput
    ) => Promise<{
      ok: boolean
      status?: number
      data?: PromoteSessionToRequirementResponse
      error?: string
    }>
    getRequirementGroupContext: (
      requirementId: string,
      options?: {
        afterSeq?: number
        limit?: number
        compact?: boolean
        includeContextMarkdown?: boolean
      }
    ) => Promise<{
      ok: boolean
      status?: number
      data?: RequirementGroupContextResponse
      error?: string
    }>
    resolveGroupCardAction: (
      requirementId: string,
      messageId: string,
      payload: ResolveGroupCardActionRequestInput
    ) => Promise<{
      ok: boolean
      status?: number
      data?: ResolveGroupCardActionResponse
      error?: string
    }>
    postSessionMessage: (
      sessionId: string,
      payload: PostMessageRequest
    ) => Promise<{
      ok: boolean
      status?: number
      data?: PostMessageResponse
      error?: string
    }>
    postAgentReply: (
      sessionId: string,
      payload: PostAgentReplyRequest
    ) => Promise<{
      ok: boolean
      status?: number
      data?: PostAgentReplyResponse
      error?: string
    }>
  }
  requirements: {
    recommendProject: (input: RecommendSessionProjectInput) => Promise<RecommendSessionProjectResult>
    createSession: (input: CreateRequirementSessionInput) => Promise<CreateRequirementSessionResult>
    migrateSession: (input: MigrateSessionToRequirementInput) => Promise<MigrateSessionToRequirementResult>
    runBotTurn: (input: RunRequirementBotTurnInput) => Promise<RunRequirementBotTurnResult>
    executeBotAction: (
      input: ExecuteRequirementBotActionInput
    ) => Promise<ExecuteRequirementBotActionResult>
    getBotSession: (
      input: GetRequirementBotSessionInput
    ) => Promise<RequirementBotSessionSnapshot>
    updateBotConfig: (
      input: UpdateRequirementBotConfigInput
    ) => Promise<RequirementBotSessionSnapshot>
    abortBotTurn: (input: AbortRequirementBotTurnInput) => Promise<{ ok: boolean }>
    respondBotApproval: (
      input: RespondRequirementBotApprovalInput
    ) => Promise<{ ok: boolean; error?: string }>
    respondBotQuestion: (
      input: RespondRequirementBotQuestionInput
    ) => Promise<{ ok: boolean; error?: string }>
    compactBotSession: (input: CompactRequirementBotSessionInput) => Promise<CompactSessionResult>
    listMentionTriage: (options?: {
      requirementId?: string | null
      groupSessionId?: string | null
    }) => Promise<MentionTriageRecord[]>
    triggerMentionTriage: (
      input: TriggerMentionTriageInput
    ) => Promise<{ ok: boolean; record?: MentionTriageRecord | null; error?: string }>
    executeTriageAction: (
      input: ExecuteMentionTriageActionInput
    ) => Promise<ExecuteMentionTriageActionResult>
    dismissMentionTriage: (key: string) => Promise<{ ok: boolean }>
    getSessionGroupContext: (
      sessionId: string
    ) => Promise<RequirementSessionGroupContextStatus | null>
    setSessionGroupContextEnabled: (
      sessionId: string,
      enabled: boolean
    ) => Promise<RequirementSessionGroupContextStatus | null>
    refreshSessionContext: (
      sessionId: string,
      options?: RefreshRequirementSessionContextInput
    ) => Promise<RequirementSessionGroupContextStatus | null>
    collectGitRefs: (input: CollectRequirementGitRefsInput) => Promise<CollectRequirementGitRefsResult>
    onWorkflowConfirmRequest: (cb: (req: RequirementWorkflowConfirmRequest) => void) => () => void
    listSuggestions: (requirementId: string) => Promise<WorkflowSuggestion[]>
    decideSuggestion: (decision: WorkflowSuggestionDecision) => Promise<WorkflowSuggestionResult>
    onSuggestionsUpdated: (cb: () => void) => () => void
    respondWorkflowConfirm: (
      requestId: string,
      decision: RequirementWorkflowConfirmDecision
    ) => Promise<{ ok: boolean }>
    onMentionTriageEvent: (cb: (event: MentionTriageEvent) => void) => () => void
    onBotEffect: (cb: (event: RequirementBotEffectEvent) => void) => () => void
    getStageNote: (input: {
      requirementId: string
      stageId: string
    }) => Promise<{ ok: boolean; note: StageNoteSnapshot | null; error?: string }>
    saveStageNote: (
      input: SaveStageNoteInput
    ) => Promise<{ ok: boolean; note: StageNoteSnapshot | null; error?: string }>
    clearStageNote: (input: {
      requirementId: string
      stageId: string
    }) => Promise<{ ok: boolean; error?: string }>
    compactStageNote: (input: CompactStageNoteInput) => Promise<CompactStageNoteResult>
    setStageNoteLocked: (input: {
      requirementId: string
      stageId: string
      locked: boolean
    }) => Promise<{ ok: boolean; note: StageNoteSnapshot | null; error?: string }>
    revertStageNote: (input: {
      requirementId: string
      stageId: string
    }) => Promise<{ ok: boolean; note: StageNoteSnapshot | null; error?: string }>
    onStageNoteUpdated: (cb: (event: StageNoteUpdatedEvent) => void) => () => void
  }
  personal: {
    listMemories: (query?: string) => Promise<{ ok: boolean; memories: PersonalMemoryItem[]; error?: string }>
    addMemory: (input: {
      title: string
      summary?: string
      content: string
      tags?: string[]
    }) => Promise<{ ok: boolean; memory?: PersonalMemoryItem; error?: string }>
    updateMemory: (
      id: string,
      patch: { title?: string; summary?: string; content?: string; tags?: string[] }
    ) => Promise<{ ok: boolean; memory?: PersonalMemoryItem; error?: string }>
    deleteMemory: (id: string) => Promise<{ ok: boolean; error?: string }>
    rollbackMemory: (
      id: string,
      targetVersion?: number
    ) => Promise<{ ok: boolean; memory?: PersonalMemoryItem; error?: string }>
    listSkills: () => Promise<{ ok: boolean; skills: PersonalSkillItem[]; error?: string }>
    upsertSkill: (
      input: { slug?: string; name: string; description?: string; content: string },
      options?: { forceFlushAgy?: boolean }
    ) => Promise<{ ok: boolean; skill?: PersonalSkillItem; error?: string }>
    deleteSkill: (slug: string) => Promise<{ ok: boolean; error?: string }>
    rollbackSkill: (
      slug: string,
      targetVersion?: number
    ) => Promise<{ ok: boolean; skill?: PersonalSkillItem; error?: string }>
    syncSkillMirrors: (options?: { forceFlushAgy?: boolean }) => Promise<{ ok: boolean; error?: string }>
  }
  space: {
    getState: () => Promise<IIParkSpaceState>
    switchSpace: (kind: SpaceKind) => Promise<IIParkSpaceState>
    getMigrationInventory: () => Promise<PersonalMigrationInventory>
    migratePersonalData: (input: MigratePersonalDataInput) => Promise<MigratePersonalDataResult>
    dismissMigrationPrompt: () => Promise<IIParkSpaceState>
    transferItem: (input: TransferItemSpaceInput) => Promise<TransferItemSpaceResult>
    getConversationReads: (
      spaceKey?: string
    ) => Promise<import('./conversation-reads.js').ConversationReadsLoadResult>
    updateConversationReads: (
      patch: import('./conversation-reads.js').ConversationReadsPatch,
      spaceKey?: string
    ) => Promise<import('./conversation-reads.js').ConversationReadsSnapshot>
    onSpaceChange: (cb: (state: IIParkSpaceState) => void) => () => void
  }
  app: {
    getInfo: () => Promise<WorkspaceAppInfo>
    notify: (input: IIParkNotifyInput) => Promise<{ ok: boolean }>
    openExternal: (url: string) => Promise<{ ok: boolean }>
    setBadgeCount: (count: number) => Promise<{ ok: boolean }>
    getStorageStats: () => Promise<IIParkStorageStats>
    clearAttachmentCache: () => Promise<IIParkClearCacheResult>
  }
  updates: {
    checkForUpdates: (options?: { force?: boolean }) => Promise<IIParkDesktopUpdateStatus>
    getStatus: () => Promise<IIParkDesktopUpdateStatus>
    getUpdateSettings: () => Promise<IIParkUpdateSettings>
    setUpdateSettings: (patch: Partial<IIParkUpdateSettings>) => Promise<IIParkUpdateSettings>
    onStatusChange: (cb: (status: IIParkDesktopUpdateStatus) => void) => () => void
  }
}
