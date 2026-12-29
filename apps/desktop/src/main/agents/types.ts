import type { SessionOptions } from './edition-session.js'
import type { SkillLibraryItem } from '../../shared/skill-library.js'
import type { TokenUsage } from '@iipark/protocol'
import type { ComputerMcpConfig } from '../../shared/computer-tools.js'
import type {
  AgentCapabilitiesSnapshot,
  AgentKind,
  AgentModelCatalog,
  AgentPermissionMode,
  AgentStreamEvent,
  GoalAction,
  ThreadGoal,
  SendMessageInput,
  ApprovalDecision,
  ApprovalFormValues,
  LocalAttachment,
  LocalMessage,
  LocalMessageBlock,
  PermissionMode,
  PromptMentionRef,
  PromptNativeCommandRef,
  PromptSkillRef,
  ReasoningEffort,
  RespondAskQuestionInput,
  ServiceTier,
  IIParkMcpEnv,
  WorkspaceFileEntry
} from '../../shared/types.js'

export interface AgentTurnCallbacks {
  onEvent: (event: AgentStreamEvent) => void
  /** ACP and MCP media content. Bytes stay in the main process. */
  onImage?: (blockId: string, content: unknown, subagentId?: string, origin?: 'message' | 'tool') => boolean
  onExternalThreadId: (externalThreadId: string) => void
  onRetry?: () => void
}

export interface AgentRuntimeIsolation {
  codexHomeDir: string
  sharedCodexHomeDir?: string
  agyGeminiDir: string
  sharedAgyGeminiDir?: string
  agyAppDataDirName: string
}

export interface BrowserMcpConfig {
  mcpUrl: string
  baseUrl: string
  token: string
  binDir?: string
}

export interface BrowserCliConfig {
  /** Only the boss's direct conversation can hold a grant at depth zero. */
  bossChat?: true
  binDir: string
  socketPath: string
  token: string
}

export type { ComputerMcpConfig }

export interface SubagentMcpConfig {
  officeChat?: boolean
  officeTurnTools?: string[]
  baseUrl: string
  mcpUrl: string
  token: string
  maxDepth: number
  currentDepth: number
}

export type LocalKnowledgeSessionMode =
  | 'personal_only'
  | 'enterprise_direct'
  | 'enterprise_shared_only'

export interface LocalKnowledgeMcpConfig {
  baseUrl: string
  memoryMcpUrl: string
  skillMcpUrl: string
  token: string
  allowPersonal: boolean
  mode: LocalKnowledgeSessionMode
}

export interface WorkbenchMcpConfig {
  baseUrl: string
  mcpUrl: string
  token: string
  devToken?: string
  sessionsToken?: string
  readOnlyToken?: string
}

export type WorkbenchMcpCallerScope = 'bot' | 'dev' | 'sessions' | 'read_only'

export interface OptionalTerminalManager {
  create(
    input: {
      cwd?: string
      cols?: number
      rows?: number
      command?: string
      extraEnv?: Record<string, string>
    },
    codexHome?: string,
    directExec?: { file: string; args: string[] }
  ): Promise<{ ok: boolean; ptyId?: string; error?: string }>
  kill(ptyId: string, force?: boolean): Promise<void>
}

export interface CodexRateLimitsRpcResult {
  account: Record<string, unknown> | null
  rateLimits: Record<string, unknown> | null
}

export class ThreadResumeMissError extends Error {
  public readonly code = 'THREAD_RESUME_MISS' as const
  public readonly externalThreadId: string

  // Adapters also use this error for failed resume RPCs where the thread may still exist.
  constructor(externalThreadId: string, message?: string, readonly confirmedMissing = false) {
    super(message || `Failed to resume thread ${externalThreadId}`)
    this.name = 'ThreadResumeMissError'
    this.externalThreadId = externalThreadId
  }
}

export function isThreadResumeMissError(err: unknown): err is ThreadResumeMissError {
  return (
    err instanceof ThreadResumeMissError ||
    (Boolean(err) &&
      typeof err === 'object' &&
      (err as { code?: unknown }).code === 'THREAD_RESUME_MISS')
  )
}

export type ReportTurnUsage = (agentKind: AgentKind, modelId: string | null, usage: TokenUsage | null) => void

export interface AgentForkedTurnParams {
  signal?: AbortSignal
  onRetry?: () => void
  onText?: () => void
  onUsage?: ReportTurnUsage
  /** Parent sessionId owning the already-warm runtime process */
  parentSessionId: string
  cwd: string
  prompt: string
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  mcpEnv: IIParkMcpEnv | null
  knowledgeMcp?: LocalKnowledgeMcpConfig | null
  browserMcp?: BrowserMcpConfig | null
  computerMcp?: ComputerMcpConfig | null
  workbenchMcp?: WorkbenchMcpConfig | null
  subagentMcp?: SubagentMcpConfig | null
  timeoutMs?: number
}

export interface AgentTurnResult {
  /** True when the provider performed context compaction during this turn. */
  compacted?: boolean
}

export interface AgentForkedTurnResult {
  ok: boolean
  text: string
  forkedThreadId?: string | null
  compacted?: boolean
  error?: string
}

export interface AgentSendTurnParams extends SessionOptions {
  /** A one-shot title needs only the supplied exchange and naming instructions. */
  namingOnly?: boolean
  /** Native Codex functions scoped to the current office turn. */
  officeTurnTools?: import('./office-turn-tools.js').OfficeTurnTool[]
  /** Attach this turn's tools to the bearer already installed in a matching live ACP session. */
  reuseOfficeTurnToken?: (token: string) => void
  /** Complete tool schema bound to a persistent office ACP process. */
  officeToolSignature?: string
  /** Local only. Stops dispatch if cancellation precedes native turn creation. */
  signal?: AbortSignal
  /** Use a separate restricted runtime for read-only office turns. */
  employeeLocalOnly?: boolean
  /** Public meeting employee only. Never grants an approval or enables external tools. */
  meetingImages?: boolean
  /** Ask for provider-supported public summaries for the employee's room. */
  requestReasoningSummary?: boolean
  /**
   * Pre-compact warm knowledge extraction turn guard:
   * auto-approves ONLY safe non-destructive `iipark-memory` / `iipark-skill` calls
   * (`search_memory`, `save_memory`, `update_memory`, `search_skill`, `read_skill`, `save_skill`, `update_skill`),
   * and silently declines/cancels destructive actions (`remove`/`delete`), `mark_stale`/`mark_deprecated`,
   * `iipark-board`/`iipark-workbench`/`iipark-browser`, all other tools, and interactive questions.
   */
  knowledgeExtractionOnly?: boolean
  /**
   * Skip `session/set_mode` / model switches and warm runtime respawns when the session already
   * has a live matching thread/ACP session (preserves 90%-99% KV cache).
   */
  preserveWarmSessionMode?: boolean
  additionalDirectories?: string[]
  /** Readable skills for this turn only. Never add these folders to writable mounts. */
  librarySkills?: SkillLibraryItem[]
  libraryDisabledNames?: string[]
  libraryDisabledPaths?: string[]
  /** Subset of additionalDirectories permitted for OS-level workspace writes (defaults to additionalDirectories). */
  writableAdditionalDirectories?: string[]
  goalAction?: GoalAction
  goalObjective?: string
  allowNativeMemories?: boolean | 'read_only'
  onUsage?: ReportTurnUsage
  sessionId: string
  messageId: string
  cwd: string
  externalThreadId: string | null
  permissionMode: AgentPermissionMode
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
  text: string
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  nativeCommand?: PromptNativeCommandRef
  mcpEnv: IIParkMcpEnv | null
  /** Desktop localhost MCP router config (`iipark-memory` + `iipark-skill`) */
  knowledgeMcp?: LocalKnowledgeMcpConfig | null
  browserMcp?: BrowserMcpConfig | null
  /** Scoped local browser commands for a boss chat or a worker. */
  browserCli?: BrowserCliConfig
  computerMcp?: ComputerMcpConfig | null
  workbenchMcp?: WorkbenchMcpConfig | null
  subagentMcp?: SubagentMcpConfig | null
  runtimeIsolation?: AgentRuntimeIsolation | null
  systemContext?: string
  /** Per-turn knowledge metadata, including turns on an existing native thread. */
  knowledgeContext?: string
  /**
   * Static SessionStart fallback context used ONLY if resuming `externalThreadId` fails
   * and the adapter transparently falls back to creating a fresh thread/session.
   * Never sent on warm/resumed turns (0 extra tokens).
   */
  fallbackSystemContext?: string
  /** Re-inject systemContext/fallbackSystemContext on an existing ACP thread (e.g. right after AGY native /compact) */
  reinjectSystemContext?: boolean
  /** When true, start a fresh isolated thread on an existing warm runtime (used for fast utility turns) */
  resetThread?: boolean
  /** Override Codex sandbox without entering Plan collaborationMode (used for read-only utility turns) */
  sandboxOverride?: 'read-only' | 'workspace-write' | 'danger-full-access'
  /** Prevent entering Codex Plan collaborationMode even when permissionMode === 'plan' */
  disablePlanCollaborationMode?: boolean
  /** Auto-decline/cancel any interactive approvals or questions on this turn (used for non-interactive utility turns) */
  declineAllApprovals?: boolean
  /** For independent reviews, require ACP to acknowledge its plan mode before prompting. */
  requirePlanMode?: boolean
  /** Suppress intermediate assistant commentary items (e.g. Codex `phase: "commentary"`) on utility summary turns */
  suppressCommentaryText?: boolean
  /** When true, throw instead of silently falling back to a blank new thread if externalThreadId cannot be resumed */
  failOnResumeMiss?: boolean
  callbacks: AgentTurnCallbacks
}

export interface AgentLiveConfigPatch {
  modelId?: string | null
  reasoningEffort?: ReasoningEffort | null
  serviceTier?: ServiceTier
  permissionMode?: PermissionMode
}

export interface AgentAdapter {
  readonly kind: AgentKind
  restoreGeneratedImages?(messages: LocalMessage[], isolation: AgentRuntimeIsolation): Promise<boolean>
  onSkillsChanged?(isolation: AgentRuntimeIsolation): void
  getModelCatalog(cwd: string, refresh?: boolean): Promise<AgentModelCatalog>
  getCapabilities(cwd: string): Promise<AgentCapabilitiesSnapshot>
  searchFiles?(cwd: string, query: string, limit?: number): Promise<WorkspaceFileEntry[] | null>
  sendTurn(params: AgentSendTurnParams): Promise<void>
  canSteer?(sessionId: string): boolean
  steer?(sessionId: string, input: SendMessageInput): Promise<string>
  controlGoal?(sessionId: string, threadId: string, action: Exclude<GoalAction, 'resume'>,
    cwd: string, isolation: AgentRuntimeIsolation | null): Promise<ThreadGoal | null>
  abortTurn(sessionId: string): Promise<void>
  canMountAdditionalDirectories?(sessionId?: string): boolean
  /** True when the adapter enforces OS/sandbox per-directory read-only isolation on additionalDirectories. */
  supportsReadOnlyAdditionalDirectories?(sessionId?: string): boolean
  respondApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision,
    formValues?: ApprovalFormValues
  ): Promise<{ ok: boolean; error?: string }>
  respondAskQuestion(
    sessionId: string,
    questionId: string,
    input: RespondAskQuestionInput
  ): Promise<{ ok: boolean; error?: string }>
  applyLiveConfig?(sessionId: string, patch: AgentLiveConfigPatch): Promise<void>
  forkThread?(
    sessionId: string,
    cwd: string,
    mcpEnv: IIParkMcpEnv | null,
    browserMcp?: BrowserMcpConfig | null,
    workbenchMcp?: WorkbenchMcpConfig | null,
    point?: { threadId: string; lastTurnId?: string; messageId?: string; isolation?: AgentRuntimeIsolation },
    knowledgeMcp?: LocalKnowledgeMcpConfig | null,
    subagentMcp?: SubagentMcpConfig | null,
    computerMcp?: ComputerMcpConfig | null
  ): Promise<string | null>
  cancelSubagent?(sessionId: string, subagentId: string): Promise<void>
  readSubagentTrace?(
    sessionId: string,
    subagentId: string,
    options?: { cwd?: string; isolation?: AgentRuntimeIsolation | null }
  ): Promise<LocalMessageBlock[] | null>
  /**
   * Zero-spawn warm-process forked turn: forks directly on the parent session's already-warm
   * runtime client and executes a single read-only turn with auto-declined approvals/questions.
   */
  runForkedTurn?(params: AgentForkedTurnParams): Promise<AgentForkedTurnResult>
  /** false means native compaction is unavailable. Execution errors reject. */
  compactThread?(sessionId: string): Promise<boolean | 'interrupted'>
  closeSession(sessionId: string): Promise<void>
  disposeAll(): Promise<void>
}
