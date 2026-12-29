import { promptLabel, promptHeading, uiText, subagentTitleParts, officeToolTitleParts, toolHeading, type ToolHeading, uiFailure, uiException, turnFailure, withNativeErrorNotice } from '../ui-error.js'
import { type ToolTitlePart, errorFromMainResult } from '../../shared/main-display.js'
import { isolatedSession, threadContinuation } from './edition-session.js'
import { callOfficeTool, type OfficeTurnTool } from './office-turn-tools.js'
import { browserToolName } from '../browser/commands.js'
import { agentExecutable, childEnvironment } from './agent-environment.js'
import { createHash, randomUUID } from 'node:crypto'
import { lstatSync, realpathSync } from 'node:fs'
import { lstat, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  CodexThreadUsage, codexUsageDelta as usageDelta, combineCodexUsage,
  computeCacheHitRate, readTokenUsage, type TokenUsage
} from '@iipark/protocol'
import { clearHumanOnlyApproval, markHumanOnlyApproval } from './approval-policy.js'
import { normalizePhysicalPath, pathContains } from './project-mount-guard.js'
import type {
  AgentCapabilitiesSnapshot,
  AgentMcpServer,
  AgentModelCatalog,
  AgentNativeApp,
  AgentNativeCommand,
  AgentStreamEvent,
  ThreadGoal,
  GoalAction,
  SendMessageInput,
  AgentNativePlugin,
  AppSettings,
  ApprovalDecision,
  ApprovalFormField,
  ApprovalFormValues,
  ApprovalOption,
  AskQuestionOption,
  AvailableSkillItem,
  FileChangeRecord,
  GeneratedImageBlock,
  LocalAttachment,
  LocalMessage,
  LocalMessageBlock,
  ModelOption,
  NativeSubagent,
  AgentPermissionMode,
  PlanStep,
  PromptMentionRef,
  PromptNativeCommandRef,
  PromptSkillRef,
  ReasoningEffort,
  RespondAskQuestionInput,
  ServiceTier,
  SessionUsage,
  IIParkMcpEnv,
  WorkspaceFileEntry
} from '../../shared/types.js'
import { defaultModelEffort, EFFORT_ORDER } from '../../shared/agents.js'
import { isVisionImageAttachment } from '../../shared/attachments.js'
import {
  isComputerServerName,
  parsePrefixedComputerMcpTool,
  resolveCanonicalComputerToolName
} from '../../shared/computer-tools.js'
import {
  classifyCodexIIParkElicitation,
  isComputerMcpToolCall,
  isDestructiveIIParkKnowledgeToolCall,
  isMutatingComputerMcpToolCall,
  isSafeAutoApproveIIParkKnowledgeToolCall,
  isSafeNormalTurnCodexMcpToolCall
} from '../../shared/knowledge-extraction.js'
import { promptText, tMain } from '../i18n.js'
import { codexFormContent, codexFormFields } from './codex-elicitation.js'
import {
  codexAppHtml, codexFunctionResult, codexMcpResult, codexMemoryResources, codexSearchInput, codexSearchResult,
  type CodexAppRoute
} from './codex-response.js'
import { resolveContextWindow3Tier } from './context-window.js'
import {
  OrcaCodexConnection,
  type JsonRpcId,
  type JsonRpcNotification,
  type JsonRpcServerRequest
} from './orca-transport/codex-app-server-connection.js'
import { listCodexModelPages, codexFastServiceTier } from './orca-transport/codex-structured-model-catalog.js'
import { codexSkillRows } from './orca-transport/codex-skill-list.js'
import { isCodexMethodRefusal } from './orca-transport/codex-app-server-request-error.js'
import { automaticSkills, libraryGuide, selectedSkillGuide } from './library-skills.js'
import { isOrchestrationSkill, ORCHESTRATION_REQUEST } from './orchestration.js'
import { initializeCodexAppServerConnection } from './orca-transport/codex-app-server-handshake.js'
import {
  ThreadResumeMissError,
  type AgentAdapter,
  type AgentForkedTurnParams,
  type AgentForkedTurnResult,
  type AgentLiveConfigPatch,
  type AgentRuntimeIsolation,
  type AgentSendTurnParams,
  type AgentTurnCallbacks,
  type BrowserMcpConfig,
  type CodexRateLimitsRpcResult,
  type ComputerMcpConfig,
  type LocalKnowledgeMcpConfig,
  type SubagentMcpConfig,
  type WorkbenchMcpConfig
} from './types.js'

const VALID_EFFORTS = new Set<ReasoningEffort>(EFFORT_ORDER)
const DEFAULT_IDLE_TTL_MS = 30 * 60 * 1000
const DEFAULT_IDLE_SWEEP_INTERVAL_MS = 5 * 60 * 1000
const DEFAULT_MAX_RUNTIMES = 16
const DEFAULT_MAX_IN_MEMORY_RUNTIMES = 24
const DEFAULT_SUBAGENT_RECONCILE_RPC_TIMEOUT_MS = 5_000
const MIN_SUBAGENT_RECONCILE_RPC_TIMEOUT_MS = 250
const DEFAULT_STALE_SUBAGENT_TIMEOUT_MS = 5 * 60 * 1000
const MIN_STALE_SUBAGENT_TIMEOUT_MS = 50
const MAX_COLLAB_TITLE_TARGETS = 3
const MAX_COLLAB_INPUT_CHARS = 1_000
const MAX_COLLAB_OUTPUT_LINE_CHARS = 280
const CODEX_SHORT_ID_MAX_CHARS = 24
const CODEX_SHORT_ID_PREFIX_CHARS = 12

export const FERNET_CIPHERTEXT_MIN_BODY_LENGTH = 20
export const FERNET_CIPHERTEXT_RE = new RegExp(
  `^gAAAAAB[A-Za-z0-9_-]{${FERNET_CIPHERTEXT_MIN_BODY_LENGTH},}(?:={0,2}|…|\\.\\.\\.)?$`
)
const CODEX_AGENT_PATH_RE = /^\/?[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+\/?$/
const CODEX_THREAD_NOT_FOUND_RE = /(?:not\s+found|no\s+such\s+thread|does\s+not\s+exist|unknown\s+thread)/i

export const CODEX_COLLAB_TOOL_NAME = 'collabAgentToolCall' as const
export const CODEX_SUBAGENT_COLLAB_BLOCK_KIND = 'subagent_collab' as const

const CODEX_COLLAB_SPAWN_TOOLS = new Set(['spawnAgent', 'spawn_agent'])
const CODEX_COLLAB_CLOSE_TOOLS = new Set(['closeAgent', 'close_agent'])
const CODEX_COLLAB_SUBSCRIBABLE_TOOLS = new Set([
  'spawnAgent',
  'spawn_agent',
  'resumeAgent',
  'resume_agent',
  'sendInput',
  'send_input',
  'followupTask',
  'followup_task'
])
const CODEX_COLLAB_NON_SPAWN_LIFECYCLE_TOOLS = new Set([
  'sendInput',
  'send_input',
  'followupTask',
  'followup_task',
  'wait',
  'closeAgent',
  'close_agent'
])
const CODEX_SUBAGENT_ACTIVITY_STATUS_MAP: Readonly<Record<string, string>> = {
  started: 'running',
  interrupted: 'interrupted',
  completed: 'completed',
  failed: 'errored',
  errored: 'errored',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  shutdown: 'shutdown'
}
const CODEX_COLLAB_TOOL_ACTIVITY_CATEGORY: Readonly<Record<string, string>> = {
  spawnAgent: 'started',
  spawn_agent: 'started',
  resumeAgent: 'started',
  resume_agent: 'started',
  sendInput: 'interacted',
  send_input: 'interacted',
  followupTask: 'interacted',
  followup_task: 'interacted',
  wait: 'completed',
  closeAgent: 'completed',
  close_agent: 'completed'
}
const CODEX_SUBAGENT_ACTIVITY_CATEGORY: Readonly<Record<string, string>> = {
  started: 'started',
  interacted: 'interacted',
  completed: 'completed',
  interrupted: 'interrupted'
}
type ToolTemplate = Extract<ToolTitlePart, { template: string }>['template']
const CODEX_COLLAB_TITLE_KEYS: Readonly<
  Record<string, { withDetail: ToolTemplate; plain: ToolTemplate }>
> = {
  spawnAgent: {
    withDetail: 'adapter.tool.subagentCollab.spawn',
    plain: 'adapter.tool.subagentCollab.spawnPlain'
  },
  spawn_agent: {
    withDetail: 'adapter.tool.subagentCollab.spawn',
    plain: 'adapter.tool.subagentCollab.spawnPlain'
  },
  sendInput: {
    withDetail: 'adapter.tool.subagentCollab.sendInput',
    plain: 'adapter.tool.subagentCollab.sendInputPlain'
  },
  send_input: {
    withDetail: 'adapter.tool.subagentCollab.sendInput',
    plain: 'adapter.tool.subagentCollab.sendInputPlain'
  },
  followupTask: {
    withDetail: 'adapter.tool.subagentCollab.followupTask',
    plain: 'adapter.tool.subagentCollab.followupTaskPlain'
  },
  followup_task: {
    withDetail: 'adapter.tool.subagentCollab.followupTask',
    plain: 'adapter.tool.subagentCollab.followupTaskPlain'
  },
  wait: {
    withDetail: 'adapter.tool.subagentCollab.wait',
    plain: 'adapter.tool.subagentCollab.waitPlain'
  },
  closeAgent: {
    withDetail: 'adapter.tool.subagentCollab.closeAgent',
    plain: 'adapter.tool.subagentCollab.closeAgentPlain'
  },
  close_agent: {
    withDetail: 'adapter.tool.subagentCollab.closeAgent',
    plain: 'adapter.tool.subagentCollab.closeAgentPlain'
  },
  resumeAgent: {
    withDetail: 'adapter.tool.subagentCollab.resumeAgent',
    plain: 'adapter.tool.subagentCollab.resumeAgentPlain'
  },
  resume_agent: {
    withDetail: 'adapter.tool.subagentCollab.resumeAgent',
    plain: 'adapter.tool.subagentCollab.resumeAgentPlain'
  },
  started: {
    withDetail: 'adapter.tool.subagentCollab.spawn',
    plain: 'adapter.tool.subagentCollab.spawnPlain'
  },
  interacted: {
    withDetail: 'adapter.tool.subagentCollab.sendInput',
    plain: 'adapter.tool.subagentCollab.sendInputPlain'
  },
  completed: {
    withDetail: 'adapter.tool.subagentCollab.completed',
    plain: 'adapter.tool.subagentCollab.completedPlain'
  },
  interrupted: {
    withDetail: 'adapter.tool.subagentCollab.interrupted',
    plain: 'adapter.tool.subagentCollab.interruptedPlain'
  }
}

export type CodexSandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access'

export type CodexSandboxPolicy =
  | { type: 'readOnly' }
  | { type: 'workspaceWrite'; writableRoots?: string[] }
  | { type: 'dangerFullAccess' }

export function resolveCodexSandboxMode(
  permissionMode: AgentPermissionMode,
  sandboxOverride?: CodexSandboxMode
): CodexSandboxMode {
  if (sandboxOverride) return sandboxOverride
  if (permissionMode === 'plan') return 'read-only'
  if (permissionMode === 'full_auto') return 'danger-full-access'
  return 'workspace-write'
}

export function toCodexSandboxPolicy(mode: CodexSandboxMode, additionalDirectories?: string[]): CodexSandboxPolicy {
  switch (mode) {
    case 'read-only':
      return { type: 'readOnly' }
    case 'danger-full-access':
      return { type: 'dangerFullAccess' }
    case 'workspace-write':
    default:
      return additionalDirectories?.length
        ? { type: 'workspaceWrite', writableRoots: additionalDirectories }
        : { type: 'workspaceWrite' }
  }
}

const SANDBOX_POLICY_SUBPROP_RE = /\bsandbox[_-]?policy\s*[.[]/i
const UNSUPPORTED_SANDBOX_POLICY_PATTERNS: readonly RegExp[] = [
  /(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|invalid)[\s_-]+(?:field|property|parameter|key|argument|attribute)s?[:\s]+[`'"]?sandbox[_-]?policy[`'"]?(?![.\[\w-])/i,
  /(?<![.\w-])[`'"]?sandbox[_-]?policy[`'"]?(?![.\[\w-])\s+(?:is\s+not|not)\s+(?:(?:a|an)\s+)?(?:supported|recognized)(?:\s+(?:field|property|parameter|key|argument|attribute))?\b/i,
  /(?<![.\w-])[`'"]?sandbox[_-]?policy[`'"]?(?![.\[\w-])\s+(?:is\s+not|not)\s+(?:(?:a|an)\s+)?(?:allowed|valid)\s+(?:field|property|parameter|key|argument|attribute)\b/i,
  /does\s+not\s+support\s+(?:the\s+)?[`'"]?sandbox[_-]?policy[`'"]?(?![.\[\w-])(?:\s+(?:field|property|parameter|key|argument|attribute))?(?=$|[.,;:)!?]|\s+(?:in|on|for|at|with)\b)/i,
  /additional[\s_-]+properties[\s_-]+(?:are\s+)?not\s+allowed\b[^.\n]*[`'"]?sandbox[_-]?policy[`'"]?(?![.\[\w-])/i
]

/**
 * Returns true ONLY when a `turn/start` RPC error explicitly indicates that the
 * server schema does not recognize/support the top-level `sandboxPolicy` /
 * `sandbox_policy` field (older Codex CLI compatibility). Never triggers on
 * generic `invalid`, unrelated `unknown field`, sub-property (`sandboxPolicy.*`),
 * or policy/value validation errors so sandbox protections cannot be stripped.
 */
export function isUnsupportedSandboxPolicyFieldError(message: string): boolean {
  const text = String(message ?? '').trim()
  if (!text) return false
  if (SANDBOX_POLICY_SUBPROP_RE.test(text)) return false
  return UNSUPPORTED_SANDBOX_POLICY_PATTERNS.some((re) => re.test(text))
}

export interface CodexAdapterOptions {
  idleTtlMs?: number
  idleSweepIntervalMs?: number
  maxRuntimes?: number
  maxInMemoryRuntimes?: number
  subagentReconcileRpcTimeoutMs?: number
  staleSubagentTimeoutMs?: number
  resolveCodexAccountKey?: () => string
  waitForCodexInstall?: (signal?: AbortSignal) => Promise<void>
}

interface InFlightCodexProbe {
  envFingerprint: string
  clientPromise: Promise<OrcaCodexConnection>
  client: OrcaCodexConnection | null
  refCount: number
}

export function getCodexNativeCommands(): AgentNativeCommand[] {
  return [
    {
      name: 'goal',
      description: uiText('goalDescription'),
      kind: 'rpc',
      agentType: 'codex'
    },
    {
      name: 'review',
      description: tMain('codex.cmd.review.desc'),
      kind: 'rpc',
      inputHint: tMain('codex.cmd.review.hint'),
      agentType: 'codex'
    },
    {
      name: 'plan',
      description: tMain('codex.cmd.plan.desc'),
      kind: 'workflow',
      inputHint: tMain('codex.cmd.plan.hint'),
      agentType: 'codex'
    },
    {
      name: 'compact',
      description: tMain('codex.cmd.compact.desc'),
      kind: 'rpc',
      inputHint: tMain('codex.cmd.compact.hint'),
      agentType: 'codex'
    },
    {
      name: 'fork',
      description: tMain('codex.cmd.fork.desc'),
      kind: 'rpc',
      inputHint: tMain('codex.cmd.fork.hint'),
      agentType: 'codex'
    },
    {
      name: 'mcp',
      description: tMain('codex.cmd.mcp.desc'),
      kind: 'rpc',
      inputHint: tMain('codex.cmd.mcp.hint'),
      agentType: 'codex'
    }
  ]
}

const SILENT_SERVER_REQUEST_DISMISS = Symbol('codex.silentServerRequestDismiss')
type ApprovalPromptDecision = 'accept' | 'acceptForSession' | 'decline' | 'cancel'

interface PendingApproval {
  approvalId: string
  subagentId?: string
  threadId?: string | null
  rpcRequestId?: JsonRpcId
  formFields?: ApprovalFormField[]
  resolve: (decision: ApprovalPromptDecision, values?: ApprovalFormValues) => void
  dismissSilently: () => void
}

interface PendingAskQuestion {
  questionId: string
  rawQuestionId: string
  subagentId?: string
  threadId?: string | null
  rpcRequestId?: JsonRpcId
  options: AskQuestionOption[]
  resolve: (result: unknown) => void
  dismissSilently: () => void
}

// The enterprise report is one event per execution. A native child can still
// be running when its parent returns, even while the next user turn starts.
interface NativeUsageGroup {
  total: TokenUsage | null
  report?: (children: TokenUsage | null) => void
}

interface CodexSubagentState {
  onImage?: AgentTurnCallbacks['onImage']
  counter: CodexThreadUsage
  usageOwner?: NativeUsageGroup
  id: string
  parentSubagentId: string | null
  messageId: string
  activeTurnId: string | null
  title: string | null
  description: string | null
  role: string | null
  model: string | null
  cwd: string | null
  status: string
  stopOnStart?: boolean
  closed?: boolean
  unsubscribed?: boolean
  subscribedViaResume: boolean
  sawLiveLifecycle: boolean
  lastActivityAt: number
  reconciling?: boolean
  activeThinkingId: string | null
  activeTextId: string | null
  emittedThinkingItems: Set<string>
  emittedTextItems: Set<string>
  lastAnswer?: { id: string; text: string }
  startedToolItems: Set<string>
  commentaryTextItems: Set<string>
}

export function encodeCodexQuestionReply(
  replies: { questionItemId: string; question: string; answer: string }[]
): string {
  return `<send_user_message_question_reply>\n${JSON.stringify(replies)}\n</send_user_message_question_reply>`
}

interface ActiveTurnState {
  officeTurnTools?: OfficeTurnTool[]
  compaction?: { completed: boolean }
  compacted?: boolean
  sleepItemIds?: Set<string>
  goalActive?: boolean
  goalNotified?: boolean
  stopOnStart?: boolean
  waitingForGoalTurn?: boolean
  previousDiff?: string
  currentDiff?: string
  usageBaseline?: TokenUsage | null
  usageEnd?: TokenUsage | null
  nativeUsage: NativeUsageGroup
  knowledgeExtractionOnly?: boolean
  messageId: string
  /** Codex threadId owning this turn (prevents late notifications from timed-out forks bleeding in) */
  threadId?: string
  turnId: string | null
  startedAtMs: number
  callbacks: AgentTurnCallbacks
  /** When true (zero-spawn forked triage turn), immediately decline all approvals/questions without emitting UI events */
  declineAllApprovals?: boolean
  /** When true, skip emitting `text_delta` for Codex items tagged `phase: "commentary"` */
  suppressCommentaryText?: boolean
  commentaryTextItems?: Set<string>
  activeThinkingId: string | null
  activeTextId: string | null
  emittedThinkingItems: Set<string>
  emittedTextItems: Set<string>
  completedTextId?: string
  finalAnswerId?: string
  lastAnswer?: { id: string; text: string }
  startedToolItems: Set<string>
  coveredSubagentCollabActions?: Set<string>
  completedCollabItems?: Set<string>
  resolveTurn: () => void
  rejectTurn: (err: Error) => void
}

function extractCodexPayloadThreadId(p: Record<string, unknown>): string | null {
  const direct =
    (typeof p.threadId === 'string' && p.threadId.trim()) ||
    (typeof p.thread_id === 'string' && p.thread_id.trim()) ||
    ''
  if (direct) return direct
  const turnObj = p.turn && typeof p.turn === 'object' ? (p.turn as Record<string, unknown>) : null
  if (turnObj) {
    const fromTurn =
      (typeof turnObj.threadId === 'string' && turnObj.threadId.trim()) ||
      (typeof turnObj.thread_id === 'string' && turnObj.thread_id.trim()) ||
      ''
    if (fromTurn) return fromTurn
  }
  const itemObj = p.item && typeof p.item === 'object' ? (p.item as Record<string, unknown>) : null
  if (itemObj) {
    const fromItem =
      (typeof itemObj.threadId === 'string' && itemObj.threadId.trim()) ||
      (typeof itemObj.thread_id === 'string' && itemObj.thread_id.trim()) ||
      ''
    if (fromItem) return fromItem
  }
  const threadObj = p.thread && typeof p.thread === 'object' ? (p.thread as Record<string, unknown>) : null
  if (threadObj) {
    const fromThread =
      (typeof threadObj.id === 'string' && threadObj.id.trim()) ||
      (typeof threadObj.threadId === 'string' && threadObj.threadId.trim()) ||
      (typeof threadObj.thread_id === 'string' && threadObj.thread_id.trim()) ||
      ''
    if (fromThread) return fromThread
  }
  return null
}

interface ParsedCodexThreadSpawn {
  parentThreadId: string | null
  agentNickname: string | null
  agentRole: string | null
  agentPath: string | null
}

function parseCodexThreadSpawnSource(thread: Record<string, unknown>): ParsedCodexThreadSpawn | null {
  // Explicitly reject forked threads (triage/prediction forks set forkedFromId)
  if (typeof thread.forkedFromId === 'string' && thread.forkedFromId.trim()) return null
  const source = thread.source
  if (!source || typeof source !== 'object') return null
  const subAgent = (source as Record<string, unknown>).subAgent
  // Reject non-spawn internal subagent sources ("compact", "memory_consolidation", "review", { other })
  if (!subAgent || typeof subAgent !== 'object') return null
  const spawn = (subAgent as Record<string, unknown>).thread_spawn
  if (!spawn || typeof spawn !== 'object') return null
  const s = spawn as Record<string, unknown>
  const parentFromThread =
    typeof thread.parentThreadId === 'string' && thread.parentThreadId.trim()
      ? thread.parentThreadId.trim()
      : null
  const parentFromSpawn =
    typeof s.parent_thread_id === 'string' && s.parent_thread_id.trim()
      ? s.parent_thread_id.trim()
      : null
  return {
    parentThreadId: parentFromThread ?? parentFromSpawn,
    agentNickname:
      (typeof thread.agentNickname === 'string' && thread.agentNickname.trim()) ||
      (typeof s.agent_nickname === 'string' && s.agent_nickname.trim()) ||
      null,
    agentRole:
      (typeof thread.agentRole === 'string' && thread.agentRole.trim()) ||
      (typeof s.agent_role === 'string' && s.agent_role.trim()) ||
      null,
    agentPath: typeof s.agent_path === 'string' && s.agent_path.trim() ? s.agent_path.trim() : null
  }
}

const TERMINAL_SUBAGENT_STATUSES = new Set([
  'completed',
  'errored',
  'interrupted',
  'cancelled',
  'shutdown',
  'notFound'
])

const NON_TERMINAL_SUBAGENT_STATUSES = new Set([
  'pendingInit',
  'running',
  'requires_action',
  'waiting_parent'
])

function isSubagentActive(child: CodexSubagentState): boolean {
  return (
    Boolean(child.activeTurnId) ||
    NON_TERMINAL_SUBAGENT_STATUSES.has(child.status) ||
    (!TERMINAL_SUBAGENT_STATUSES.has(child.status) && child.status !== 'idle')
  )
}

function mapCodexThreadStatus(rawStatus: unknown, currentStatus?: string): string | null {
  if (!rawStatus || typeof rawStatus !== 'object') return null
  const statusObj = rawStatus as { type?: string; activeFlags?: unknown }
  switch (statusObj.type) {
    case 'active': {
      const flags = Array.isArray(statusObj.activeFlags) ? statusObj.activeFlags.map(String) : []
      if (flags.includes('waitingOnApproval') || flags.includes('waitingOnUserInput')) {
        return 'requires_action'
      }
      return 'running'
    }
    case 'systemError':
      return 'errored'
    case 'idle':
      if (currentStatus && TERMINAL_SUBAGENT_STATUSES.has(currentStatus)) return null
      return currentStatus === 'running' || currentStatus === 'requires_action' || currentStatus === 'pendingInit'
        ? 'completed'
        : 'idle'
    case 'notLoaded':
      return null
    default:
      return null
  }
}

export function isOpaqueFernetCiphertext(raw: string): boolean {
  return FERNET_CIPHERTEXT_RE.test(raw.trim())
}

export function sanitizeCodexSubagentText(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed || isOpaqueFernetCiphertext(trimmed)) return undefined
  if (!trimmed.includes('\n')) return trimmed
  const lines = trimmed.split(/\r?\n/)
  let removedCiphertext = false
  const kept: string[] = []
  for (const line of lines) {
    if (isOpaqueFernetCiphertext(line)) {
      removedCiphertext = true
      continue
    }
    kept.push(line)
  }
  if (!removedCiphertext) return trimmed
  const cleaned = kept.join('\n').trim()
  return cleaned || undefined
}

export function extractCodexSubagentTargetLabel(raw?: string | null): string | null {
  const clean = sanitizeCodexSubagentText(raw)
  if (!clean) return null
  if (CODEX_AGENT_PATH_RE.test(clean)) {
    const segments = clean
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
    const leaf = segments[segments.length - 1]
    if (leaf) return leaf
  }
  return clean
}

function formatShortSubagentId(id: string): string {
  const trimmed = id.trim()
  if (trimmed.length <= CODEX_SHORT_ID_MAX_CHARS) return trimmed
  return `${trimmed.slice(0, CODEX_SHORT_ID_PREFIX_CHARS)}…`
}

export function formatCodexCollabToolTitle(action?: string, targets?: readonly string[]): string {
  return collabHeading(action, targets).title
}

function collabHeading(action?: string, targets?: readonly string[]): ToolHeading {
  const uniqueTargets: string[] = []
  const seen = new Set<string>()
  for (const raw of targets ?? []) {
    const label = extractCodexSubagentTargetLabel(raw)
    if (!label || seen.has(label)) continue
    seen.add(label)
    uniqueTargets.push(label)
  }
  const detail = uniqueTargets.slice(0, MAX_COLLAB_TITLE_TARGETS).join(', ')
  const more = uniqueTargets.length - MAX_COLLAB_TITLE_TARGETS
  const keys = (action && Object.hasOwn(CODEX_COLLAB_TITLE_KEYS, action) && CODEX_COLLAB_TITLE_KEYS[action]) || {
    withDetail: 'adapter.tool.subagentCollab.generic' as ToolTemplate,
    plain: 'adapter.tool.subagentCollab.genericPlain' as ToolTemplate
  }
  return detail
    ? toolHeading({ template: keys.withDetail, detail, ...(more > 0 && { more }) })
    : toolHeading({ template: keys.plain })
}

function truncateCollabText(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`
}

function mapCodexSubAgentActivityStatus(kind: string): string | undefined {
  return CODEX_SUBAGENT_ACTIVITY_STATUS_MAP[kind]
}

// Codex sends public summaries separately from raw reasoning. Keep the latter
// out of both the live event stream and the reconstructed thread.
function codexReasoningSummary(item: Record<string, unknown>): string {
  const parts = Array.isArray(item.summary) ? item.summary : [item.summary]
  return parts.filter(part => typeof part === 'string' && part.trim()).join('\n\n').trim()
}

type CodexTool = Extract<LocalMessageBlock, { type: 'tool_call' }>

// Live parent turns, native children and thread/items/list share the same
// ThreadItem wire format. Keep their presentation and status mapping together.
function codexTool(item: Record<string, unknown>, id: string): CodexTool | null {
  const kind = String(item.type ?? '')
  let name = kind
  let detail: string | undefined
  let input: string | undefined
  let heading: ToolHeading | undefined
  switch (kind) {
    case 'commandExecution':
      input = detail = String(item.command ?? '')
      break
    case 'fileChange':
      break
    case 'webSearch':
      input = detail = codexSearchInput(item)
      break
    case 'mcpToolCall':
      name = resolveCodexMcpBlockName(item)
      detail = [item.server, item.tool].filter(Boolean).join('.')
      if (item.arguments !== undefined) input = JSON.stringify(item.arguments, null, 2)
      break
    case 'dynamicToolCall':
    case 'functionCallOutput':
      heading = { title: [item.namespace, item.tool ?? item.name].filter(Boolean).join('.') }
      if (item.arguments !== undefined) input = JSON.stringify(item.arguments, null, 2)
      break
    case 'enteredReviewMode':
      heading = toolHeading({ template: 'codex.cmd.review.desc' })
      input = typeof item.review === 'string' ? item.review : undefined
      break
    case 'hookPrompt':
      // The hook's prompt is context for the model, not an answer to the user.
      heading = toolHeading({ label: 'hook' })
      break
    default:
      return null
  }
  const mcpServer =
    kind === 'mcpToolCall' && typeof item.server === 'string' && item.server.trim()
      ? item.server.trim().toLowerCase()
      : undefined
  const toolName =
    kind === 'mcpToolCall' && typeof item.tool === 'string' && item.tool.trim()
      ? item.tool.trim().toLowerCase()
      : undefined
  const state = String(item.status ?? 'completed').toLowerCase()
  const running = state === 'inprogress' || state === 'running' || state === 'pending'
  const failed = state === 'failed' || state === 'declined' || state === 'error' || Boolean(item.error) || item.success === false
  return {
    type: 'tool_call', id, name, ...(heading?.title ? heading : codexToolHeading(kind, detail)),
    kind: kind === 'mcpToolCall' && item.tool === 'generate_image' ? 'image_generation'
      : kind === 'enteredReviewMode' ? 'review' : kind,
    ...(mcpServer ? { mcpServer } : {}),
    ...(toolName ? { toolName } : {}),
    input, status: running ? 'running' : failed ? 'failed' : 'completed',
    exitCode: typeof item.exitCode === 'number' ? item.exitCode : null,
    durationMs: typeof item.durationMs === 'number' ? item.durationMs : null
  }
}

function codexToolResult(item: Record<string, unknown>, receive?: (index: number, content: unknown) => boolean,
  registerApp?: (route: CodexAppRoute) => void) {
  switch (item.type) {
    case 'mcpToolCall':
      return codexMcpResult(item, receive, registerApp)
    case 'webSearch':
      return codexSearchResult(item)
    case 'dynamicToolCall':
    case 'functionCallOutput':
      return codexFunctionResult(item, receive)
    case 'commandExecution':
      return { output: typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : undefined }
    default:
      return {}
  }
}

function codexFileBlocks(item: Record<string, unknown>, tool: CodexTool) {
  const blocks: Extract<LocalMessageBlock, { type: 'file_change' }>[] = []
  if (item.type !== 'fileChange' || tool.status !== 'completed' || !Array.isArray(item.changes)) return blocks
  for (const change of item.changes) {
    if (typeof change?.path !== 'string' || !change.path) continue
    const diff = typeof change.diff === 'string' ? change.diff : undefined
    blocks.push({
      type: 'file_change', id: tool.id + ':' + change.path, path: change.path,
      kind: normalizeChangeKind(change.kind), diff, ...countDiffLines(diff)
    })
  }
  return blocks
}

function codexReviewText(item: Record<string, unknown>): string {
  return typeof item.review === 'string' ? item.review.trim() : typeof item.text === 'string' ? item.text.trim() : ''
}

function mapCodexThreadItemsToBlocks(items: Array<Record<string, unknown>>): LocalMessageBlock[] {
  const blocks: LocalMessageBlock[] = []
  for (const item of items) {
    const itemType = String(item.type ?? '')
    const itemId = String(item.id ?? randomUUID())
    if (itemType === 'reasoning') {
      const text = codexReasoningSummary(item)
      if (text) blocks.push({ type: 'thinking', id: itemId, text, done: true, summary: true })
      continue
    }
    if (itemType === 'agentMessage' || itemType === 'plan') {
      const text = typeof item.text === 'string' ? item.text : ''
      const resources = codexMemoryResources(item)
      if (!text && !resources?.length) continue
      const phase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : ''
      blocks.push({
        type: 'text',
        id: itemId,
        text,
        ...(itemType === 'plan' ? { plan: true } : {}),
        resources,
        commentary: itemType === 'agentMessage' && phase === 'commentary' ? true : undefined
      })
      continue
    }
    if (itemType === 'exitedReviewMode') {
      const text = codexReviewText(item)
      const previous = blocks.at(-1)
      if (text && previous?.type === 'text' && !previous.commentary && previous.text.trim() === text) {
        previous.review = true
      } else if (text) blocks.push({ type: 'text', id: itemId, text, review: true })
      continue
    }
    if (itemType === 'imageGeneration' || itemType === 'imageView') {
      const running = ['inprogress', 'running', 'pending'].includes(String(item.status).toLowerCase())
      blocks.push(generatedImageBlock(item as unknown as CodexImageItem, running))
      continue
    }
    const tool = codexTool(item, itemId)
    if (tool) {
      Object.assign(tool, codexToolResult(item))
      if (tool.output) tool.output = tool.output.slice(-40_000)
      blocks.push(tool, ...codexFileBlocks(item, tool))
    }
  }
  return blocks
}

// Codex stores a thread's eligibility for future extraction separately from
// whether this invocation starts the memory pipeline or reads its summaries.
const DISABLED_NATIVE_MEMORIES = {
  'features.memories': false,
  'memories.use_memories': false,
  'memories.generate_memories': false
}

function nativeMemoryConfig(mode: AgentSendTurnParams['allowNativeMemories']): Record<string, boolean> {
  // An account's bot may read its existing memories, never add a group exchange.
  if (mode === 'read_only') return { 'memories.generate_memories': false }
  if (mode !== true) return DISABLED_NATIVE_MEMORIES
  return {
    'features.memories': true,
    'memories.use_memories': true,
    'memories.generate_memories': true,
    // IIPark work sessions use MCP. The default external-context filter excludes them.
    'memories.disable_on_external_context': false
  }
}

function appServerArgs(home: string, mode?: AgentSendTurnParams['allowNativeMemories']): string[] {
  // The extraction worker starts with the server, before thread/start or thread/resume.
  return [
    'app-server', '-c', 'cli_auth_credentials_store="file"', '-c', `sqlite_home=${JSON.stringify(home)}`,
    ...Object.entries(nativeMemoryConfig(mode)).flatMap(([key, value]) => ['-c', `${key}=${value}`])
  ]
}

function employeeMcpError(): Error {
  return uiException('mcpStopped')
}

interface CodexImageItem {
  id: string
  type: string
  status?: string
  savedPath?: string
  path?: string
  result?: string
  revisedPrompt?: string | null
  failure?: { type: string } | null
}

function generatedImageBlock(item: CodexImageItem, started: boolean): GeneratedImageBlock {
  const viewing = item.type === 'imageView'
  const limit = item.failure?.type === 'usageLimitExceeded' ? uiFailure('imageLimit') : undefined
  const status = started ? 'running' : (viewing ? item.path : item.status === 'completed') ? 'completed' : 'failed'
  return {
    type: 'generated_image', id: item.id, status, purpose: viewing ? 'view' : 'generated',
    path: status === 'completed' ? (viewing ? item.path : item.savedPath) : undefined,
    description: typeof item.revisedPrompt === 'string' ? item.revisedPrompt : undefined,
    error: limit?.error,
    ...(limit && { errorNotice: limit.mainNotice })
  }
}

interface CodexProcessLease {
  key: string
  client: OrcaCodexConnection
  initPromise: Promise<unknown>
  rootsKey: string | undefined
  accountKey: string
  sessions: Set<CodexSessionRuntime>
  everMultiplexed: boolean
}

interface CodexSessionRuntime {
  closing?: boolean
  processLease?: CodexProcessLease
  modelUnpinnedPending?: boolean
  libraryRoots?: string | null
  libraryRootsUnsupported?: boolean
  libraryCatalog?: string
  inMemoryThread: boolean
  toolApps?: Map<string, { owner: string; threadId: string; route: CodexAppRoute }>
  lastCompletedTurnId?: string
  /** Includes interrupted, failed and intermediate goal turns, independently of warm continuation. */
  settledTurns?: { threadId: string; ids: Set<string> }
  usageTotal?: TokenUsage | null
  sessionId: string
  client: OrcaCodexConnection
  accountKey: string
  codexHomeDir: string
  threadId: string | null
  threadModel: string | null
  appliedEffort?: ReasoningEffort | null
  appliedEffortModel?: string | null
  cwd: string
  permissionMode: AgentPermissionMode
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
  runtimeFingerprint: string
  grantFingerprint: string
  employeeLocalOnly: boolean
  allowNativeMemories: boolean | 'read_only'
  hasKnowledgeMcp: boolean
  hasIIParkMcp: boolean
  hasBrowserMcp: boolean
  hasComputerMcp: boolean
  hasWorkbenchMcp: boolean
  hasSubagentMcp: boolean
  officeChat: boolean
  envFingerprint: string
  lastUsedAt: number
  initializing: boolean
  onEvent?: (event: AgentStreamEvent) => void
  activeTurn: ActiveTurnState | null
  pendingApprovals: Map<string, PendingApproval>
  pendingQuestions: Map<string, PendingAskQuestion>
  deniedForkThreadIds: Set<string>
  subagentThreads: Map<string, CodexSubagentState>
}

async function envFingerprintOf(
  bin: string,
  extraEnv: Record<string, string>,
  codexHomeDir?: string | null,
  accountKey?: string | null
): Promise<string> {
  // npm and package managers can replace the file behind an unchanged CLI path.
  // stat follows symlinks. Reuse an existing process only for the same installation.
  const file = path.isAbsolute(bin) ? await stat(bin).catch(() => null) : null
  const installation = file ? `${file.dev}:${file.ino}:${file.mtimeMs}:${file.size}` : ''
  const sorted = Object.entries(extraEnv)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\0')
  return `${bin}\0${installation}\0${codexHomeDir ?? ''}\0${accountKey ?? ''}\0${sorted}`
}

function deriveBoardMcpUrl(mcpUrl: string): string {
  const trimmed = mcpUrl.trim().replace(/\/+$/, '')
  if (/\/mcp\/board$/i.test(trimmed)) return trimmed
  if (/\/mcp(?:\/[a-z0-9_-]+)?$/i.test(trimmed)) {
    return trimmed.replace(/\/mcp(?:\/[a-z0-9_-]+)?$/i, '/mcp/board')
  }
  return `${trimmed}/mcp/board`
}

function deriveServerKnowledgeMcpUrl(mcpUrl: string, kind: 'memory' | 'skill'): string {
  const trimmed = mcpUrl.trim().replace(/\/+$/, '')
  if (/\/mcp(?:\/[a-z0-9_-]+)?$/i.test(trimmed)) {
    return trimmed.replace(/\/mcp(?:\/[a-z0-9_-]+)?$/i, `/mcp/${kind}`)
  }
  return `${trimmed}/mcp/${kind}`
}

function runtimeFingerprintOf(
  mcpEnv: IIParkMcpEnv | null,
  envFingerprint: string,
  browserMcp?: BrowserMcpConfig | null,
  workbenchMcp?: WorkbenchMcpConfig | null,
  knowledgeMcp?: LocalKnowledgeMcpConfig | null,
  subagentMcp?: SubagentMcpConfig | null,
  computerMcp?: ComputerMcpConfig | null
): string {
  // Include helper paths and permission modes, not just endpoint tokens.
  return createHash('sha256').update(JSON.stringify([
    envFingerprint, mcpEnv, browserMcp, workbenchMcp, knowledgeMcp, subagentMcp, computerMcp
  ])).digest('hex')
}

function formatBrowserMcpTitle(rawDetail?: string): ToolHeading | null {
  if (!rawDetail) return null
  const trimmed = rawDetail.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  const isBrowserServer =
    /(?:^|[:./_\s-])iipark[-_]browser(?:$|[:./_\s-])/.test(lower) ||
    lower === 'iipark_browser' ||
    lower === 'iipark-browser'
  const toolMatch = /(?:^|[:./\s]|__)browser_([a-z0-9_]+)/i.exec(trimmed)
  if (!isBrowserServer && !toolMatch) return null

  const prefix = { label: 'browser' } as const
  let actionKey = toolMatch?.[1]?.toLowerCase() ?? ''
  if (!actionKey) {
    const afterServer = trimmed.replace(/^.*iipark[-_]browser(?:__|[.:/\s-]+)?/i, '').trim()
    actionKey = afterServer.replace(/^browser_/i, '').toLowerCase()
  }
  return actionKey ? toolHeading(prefix, ' · ', { browser: actionKey }) : toolHeading(prefix)
}

function resolveCodexMcpBlockName(item: Record<string, unknown>): string {
  const server = typeof item.server === 'string' ? item.server.trim() : ''
  const tool = typeof item.tool === 'string' ? item.tool.trim() : ''
  if (server && isComputerServerName(server)) {
    const canonical = resolveCanonicalComputerToolName(tool)
    if (canonical) return `mcp_iipark-computer_${canonical}`
  } else if (!server && tool) {
    const canonical = resolveCanonicalComputerToolName(tool)
    if (canonical) return `mcp_iipark-computer_${canonical}`
  }
  return 'mcpToolCall'
}

function formatComputerMcpTitle(rawDetail?: string): ToolHeading | null {
  if (!rawDetail) return null
  const trimmed = rawDetail.trim()
  if (!trimmed) return null
  if (isComputerServerName(trimmed)) {
    return toolHeading({ computer: null })
  }
  const canonical = resolveCanonicalComputerToolName(trimmed)
  if (canonical) {
    return toolHeading({ computer: canonical })
  }
  const prefixed = parsePrefixedComputerMcpTool(trimmed)
  if (prefixed) {
    return toolHeading({ computer: prefixed.canonicalName })
  }
  return null
}

export function formatSubagentMcpTitle(rawDetail?: string): ToolHeading | null {
  if (!rawDetail) return null
  const trimmed = rawDetail.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  const isSubagentServer =
    /(?:^|[:./_\s-])iipark[-_]subagent(?:$|[:./_\s-])/.test(lower) ||
    lower === 'iipark_subagent' ||
    lower === 'iipark-subagent'
  const isOfficeServer =
    /(?:^|[:./_\s-])iipark[-_]office(?:$|[:./_\s-])/.test(lower) ||
    lower === 'iipark_office' ||
    lower === 'iipark-office'
  const subagentToolMatch = /(?:^|[:./\s]|__)(subagent_[a-z0-9_]+)/i.exec(trimmed)
  const officeToolMatch = /(?:^|[:./\s]|__)(office_[a-z0-9_]+)/i.exec(trimmed)
  if (!isSubagentServer && !isOfficeServer && !subagentToolMatch && !officeToolMatch) return null

  if (subagentToolMatch?.[1]) {
    const toolKey = subagentToolMatch[1].toLowerCase()
    const parts = subagentTitleParts(toolKey)
    return parts ? toolHeading(...parts) : toolHeading({ label: 'subagent' }, ' · ', toolKey)
  }
  if (officeToolMatch?.[1]) {
    const toolKey = officeToolMatch[1].toLowerCase()
    const parts = officeToolTitleParts(toolKey)
    return parts ? toolHeading(...parts) : toolHeading({ template: 'adapter.tool.teamSkillMcp', detail: toolKey })
  }
  if (isOfficeServer) {
    const afterServer = trimmed.replace(/^.*iipark[-_]office(?:__|[.:/\s-]+)?/i, '').trim()
    if (!afterServer) return toolHeading({ template: 'adapter.tool.teamSkillMcpPlain' })
    const lowerAfter = afterServer.toLowerCase()
    const officeKey = lowerAfter.startsWith('office_') ? lowerAfter : `office_${lowerAfter}`
    const officeParts = officeToolTitleParts(officeKey)
    if (officeParts) return toolHeading(...officeParts)
    const subKey = lowerAfter.startsWith('subagent_') ? lowerAfter : `subagent_${lowerAfter}`
    const subParts = subagentTitleParts(subKey)
    if (subParts) return toolHeading(...subParts)
    return toolHeading({ template: 'adapter.tool.teamSkillMcp', detail: afterServer })
  }

  const prefix = { label: 'subagent' } as const
  const afterServer = trimmed.replace(/^.*iipark[-_]subagent(?:__|[.:/\s-]+)?/i, '').trim()
  if (!afterServer) return toolHeading(prefix)
  const toolKey = afterServer.toLowerCase().startsWith('subagent_')
    ? afterServer.toLowerCase()
    : `subagent_${afterServer.toLowerCase()}`
  const parts = subagentTitleParts(toolKey)
  return parts ? toolHeading(...parts) : toolHeading(prefix, ' · ', toolKey)
}

export function isPathWithinDir(targetPath: string | undefined, cwd: string): boolean {
  if (
    typeof targetPath !== 'string' ||
    !targetPath.trim() ||
    targetPath.includes('\0') ||
    typeof cwd !== 'string' ||
    !cwd.trim() ||
    cwd.includes('\0')
  ) {
    return false
  }
  const resolvedRoot = path.resolve(cwd)
  let baseDir: string
  try {
    baseDir = realpathSync.native(resolvedRoot)
    const rootInfo = lstatSync(baseDir)
    if (!rootInfo.isDirectory()) return false
  } catch {
    return false
  }

  const physicalRoot = normalizePhysicalPath(baseDir)
  const resolvedTarget = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(resolvedRoot, targetPath)

  // Verify physical containment (resolves symlinks up to the nearest existing ancestor).
  if (!pathContains(physicalRoot, resolvedTarget)) return false

  // Derive relative segments from the workspace root (handling OS aliases like /tmp -> /private/tmp)
  // and reject any symlink, hardlink (nlink > 1), or special file along the path inside the workspace.
  const relFromBase = path.relative(baseDir, resolvedTarget)
  const relFromResolved = path.relative(resolvedRoot, resolvedTarget)
  const rel =
    !path.isAbsolute(relFromBase) && relFromBase !== '..' && !relFromBase.startsWith(`..${path.sep}`)
      ? relFromBase
      : !path.isAbsolute(relFromResolved) &&
          relFromResolved !== '..' &&
          !relFromResolved.startsWith(`..${path.sep}`)
        ? relFromResolved
        : null
  if (rel === null) return false

  let current = baseDir
  const segments = rel ? rel.split(path.sep).filter(Boolean) : []
  for (let i = 0; i < segments.length; i++) {
    current = path.join(current, segments[i]!)
    const entry = lstatSync(current, { throwIfNoEntry: false })
    if (!entry) break
    if (entry.isSymbolicLink()) return false
    const isLeaf = i === segments.length - 1
    if (isLeaf) {
      if (entry.isFile()) {
        if (entry.nlink > 1) return false
      } else if (!entry.isDirectory()) {
        return false
      }
    } else if (!entry.isDirectory()) {
      return false
    }
  }

  return pathContains(physicalRoot, current)
}

export function extractFileChangeApprovalPaths(
  params: Record<string, unknown>
): { paths: string[]; malformed: boolean } {
  const paths: string[] = []
  let malformed = false
  const rawChanges = params.changes
  if (rawChanges === undefined || rawChanges === null) {
    return { paths, malformed }
  }
  const collectObjectPaths = (entry: Record<string, unknown>): number => {
    let added = 0
    for (const key of ['path', 'filePath', 'newPath', 'oldPath']) {
      const value = entry[key]
      if (typeof value === 'string' && value.trim()) {
        paths.push(value.trim())
        added++
      }
    }
    return added
  }
  if (Array.isArray(rawChanges)) {
    for (const item of rawChanges) {
      if (typeof item === 'string' && item.trim()) {
        paths.push(item.trim())
      } else if (item && typeof item === 'object' && !Array.isArray(item)) {
        if (collectObjectPaths(item as Record<string, unknown>) === 0) {
          malformed = true
        }
      } else {
        malformed = true
      }
    }
  } else if (typeof rawChanges === 'object') {
    for (const [key, val] of Object.entries(rawChanges as Record<string, unknown>)) {
      if (key.trim()) {
        paths.push(key.trim())
      } else {
        malformed = true
      }
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        collectObjectPaths(val as Record<string, unknown>)
      }
    }
  } else {
    malformed = true
  }
  return { paths, malformed }
}

function requestsWriteOrNetworkPermissions(rawPermissions: unknown): boolean {
  if (!rawPermissions || typeof rawPermissions !== 'object') return false
  const perms = rawPermissions as Record<string, unknown>

  const net = perms.network
  if (net === true) return true
  if (net && typeof net === 'object') {
    const netObj = net as Record<string, unknown>
    if (netObj.enabled === true) return true
    if (netObj.enabled !== false && Object.keys(netObj).length > 0) return true
  }

  const fsPerm = perms.fileSystem ?? perms.filesystem
  if (fsPerm === true) return true
  if (fsPerm && typeof fsPerm === 'object') {
    const fsObj = fsPerm as Record<string, unknown>
    if (fsObj.write === true) return true
    if (typeof fsObj.write === 'string' && fsObj.write.trim().length > 0) return true
    if (Array.isArray(fsObj.write) && fsObj.write.length > 0) return true
    if (Array.isArray(fsObj.entries)) {
      for (const entry of fsObj.entries) {
        if (!entry || typeof entry !== 'object') continue
        const rec = entry as Record<string, unknown>
        if (rec.write === true) return true
        const mode = String(rec.access ?? rec.mode ?? rec.permission ?? '').toLowerCase()
        if (/(?:write|rw|modify|create|delete)/.test(mode)) return true
      }
    }
    const mode = String(fsObj.access ?? fsObj.mode ?? '').toLowerCase()
    if (/(?:write|rw|modify|create|delete)/.test(mode)) return true
  }

  return false
}

function formatCodexPermissionsSummary(rawPermissions: unknown): ToolHeading | undefined {
  if (!rawPermissions || typeof rawPermissions !== 'object') return undefined
  const perms = rawPermissions as Record<string, unknown>
  const parts: NonNullable<ToolHeading['titleNotice']>['parts'] = []
  const add = (...entry: typeof parts) => {
    if (parts.length) parts.push(' · ')
    parts.push(...entry)
  }

  const net = perms.network
  if (net === true || (net && typeof net === 'object' && (net as Record<string, unknown>).enabled !== false)) {
    const domains =
      net && typeof net === 'object' && Array.isArray((net as Record<string, unknown>).allowedDomains)
        ? ((net as Record<string, unknown>).allowedDomains as unknown[])
            .filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
        : []
    add({ label: 'network' }, ...(domains.length ? [': ' + domains.slice(0, 4).join(', ')] : []))
  }

  const fsPerm = perms.fileSystem ?? perms.filesystem
  if (fsPerm && typeof fsPerm === 'object') {
    const fsObj = fsPerm as Record<string, unknown>
    const fmtPaths = (val: unknown): string | null => {
      if (val === true) return '*'
      if (typeof val === 'string' && val.trim()) return val.trim()
      if (Array.isArray(val)) {
        const items = val
          .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
          .map((v) => v.trim())
        if (items.length === 0) return null
        return items.length > 3 ? `${items.slice(0, 3).join(', ')} (+${items.length - 3})` : items.join(', ')
      }
      return null
    }
    const writePaths = fmtPaths(fsObj.write)
    if (writePaths) {
      add({ label: 'write' }, ': ' + writePaths)
    }
    const readPaths = fmtPaths(fsObj.read)
    if (readPaths) {
      add({ template: 'adapter.tool.readFilePlain' }, ': ' + readPaths)
    }
    if (Array.isArray(fsObj.entries) && fsObj.entries.length > 0) {
      const entryLabels = fsObj.entries.slice(0, 3)
        .map((e) => {
          if (typeof e === 'string') return e
          if (!e || typeof e !== 'object') return ''
          const rec = e as Record<string, unknown>
          const target = typeof rec.path === 'string' ? rec.path : typeof rec.root === 'string' ? rec.root : ''
          const access = typeof rec.access === 'string' ? rec.access : typeof rec.mode === 'string' ? rec.mode : ''
          return [access, target].filter(Boolean).join(' ')
        })
        .filter(Boolean)
      if (entryLabels.length > 0) {
        add({ label: 'filePermissions' }, ': ' + entryLabels.join(', '))
      }
    }
  }

  for (const [key, value] of Object.entries(perms)) {
    if (key === 'network' || key === 'fileSystem' || key === 'filesystem') continue
    if (!value) continue
    try {
      const serialized = typeof value === 'string' ? value : JSON.stringify(value)
      if (serialized && serialized !== '{}' && serialized !== 'false') {
        const snippet = serialized.length > 80 ? `${serialized.slice(0, 80)}…` : serialized
        add(`${key}: ${snippet}`)
      }
    } catch {
      add(key)
    }
  }

  if (parts.length > 0) return toolHeading(...parts)
  try {
    const raw = JSON.stringify(perms)
    if (raw && raw !== '{}') return toolHeading(raw.length > 180 ? `${raw.slice(0, 180)}…` : raw)
  } catch {
    // ignore
  }
  return undefined
}

function countDiffLines(diff?: string): { additions: number; deletions: number } {
  if (!diff) return { additions: 0, deletions: 0 }
  let additions = 0
  let deletions = 0
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++') || line.startsWith('---')) continue
    if (line.startsWith('+')) additions++
    else if (line.startsWith('-')) deletions++
  }
  return { additions, deletions }
}

function normalizeChangeKind(raw: unknown): 'added' | 'modified' | 'deleted' {
  const value = typeof raw === 'object' && raw ? (raw as { type?: string }).type : raw
  const s = String(value ?? '').toLowerCase()
  if (s.includes('add') || s.includes('create') || s === 'new') return 'added'
  if (s.includes('del') || s.includes('remove')) return 'deleted'
  return 'modified'
}

export function formatMcpToolOutput(raw: unknown, isError: boolean): string | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    return trimmed ? raw : undefined
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>
    if (isError && typeof obj.message === 'string' && obj.message.trim()) {
      const code =
        typeof obj.code === 'string' || typeof obj.code === 'number'
          ? `[${String(obj.code)}] `
          : ''
      return `${code}${obj.message.trim()}`
    }
    if (!isError && Array.isArray(obj.content)) {
      const parts: string[] = []
      for (const entry of obj.content) {
        if (!entry || typeof entry !== 'object') continue
        const rec = entry as Record<string, unknown>
        if (rec.type === 'text' && typeof rec.text === 'string' && rec.text.trim()) {
          parts.push(rec.text.trim())
        } else if (rec.type === 'image') {
          const mime = typeof rec.mimeType === 'string' ? rec.mimeType : 'image'
          parts.push(`[image: ${mime}]`)
        } else if (rec.type === 'resource' && rec.resource && typeof rec.resource === 'object') {
          const res = rec.resource as Record<string, unknown>
          if (typeof res.text === 'string' && res.text.trim()) parts.push(res.text.trim())
          else if (typeof res.uri === 'string') parts.push(`[resource: ${res.uri}]`)
        }
      }
      if (parts.length > 0) return parts.join('\n\n')
    }
  }
  try {
    return JSON.stringify(raw, null, 2)
  } catch {
    return String(raw)
  }
}

export function formatToolTitle(kind: string, detail?: string): string {
  return codexToolHeading(kind, detail).title
}

function codexToolHeading(kind: string, detail?: string): ToolHeading {
  const short = detail ? (detail.length > 72 ? `${detail.slice(0, 72)}…` : detail) : ''
  switch (kind) {
    case 'commandExecution':
      return short
        ? toolHeading({ template: 'adapter.tool.runCommand', detail: short })
        : toolHeading({ template: 'adapter.tool.runCommandPlain' })
    case 'fileChange':
      return short
        ? toolHeading({ template: 'adapter.tool.editFile', detail: short })
        : toolHeading({ template: 'adapter.tool.editFilePlain' })
    case 'mcpToolCall': {
      const browserTitle = formatBrowserMcpTitle(detail)
      if (browserTitle) return browserTitle
      const computerTitle = formatComputerMcpTitle(detail)
      if (computerTitle) return computerTitle
      const subagentTitle = formatSubagentMcpTitle(detail)
      if (subagentTitle) return subagentTitle
      return short
        ? toolHeading({ template: 'adapter.tool.teamSkillMcp', detail: short })
        : toolHeading({ template: 'adapter.tool.teamSkillMcpPlain' })
    }
    case 'webSearch':
      return short
        ? toolHeading({ template: 'adapter.tool.webSearch', detail: short })
        : toolHeading({ template: 'adapter.tool.webSearchPlain' })
    default:
      return short
        ? toolHeading({ template: 'adapter.tool.generic', detail: short })
        : toolHeading({ template: 'adapter.tool.genericPlain' })
  }
}

function resolveAbsPath(targetPath: string, cwd: string): string {
  return path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.resolve(cwd, targetPath)
}

function stripLeadingCommandPrefix(text: string, commandName: string): string {
  const trimmed = text.trim()
  const escaped = commandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = trimmed.match(new RegExp(`^/${escaped}(?:\\s+([\\s\\S]*))?$`))
  return match ? (match[1] ?? '').trim() : trimmed
}

function isCodexNativeMentionUri(targetPath: string): boolean {
  return /^(?:plugin|app|mcp):\/\//i.test(targetPath)
}

export function buildCodexInput(
  cwd: string,
  text: string,
  attachments?: LocalAttachment[],
  skills?: PromptSkillRef[],
  mentions?: PromptMentionRef[],
  nativeCommand?: PromptNativeCommandRef
): Array<Record<string, unknown>> {
  const input: Array<Record<string, unknown>> = []
  const textContextLines: string[] = []
  const attachedFileLines: string[] = []
  const seenSkills = new Set<string>()
  const seenMentions = new Set<string>()
  const seenImages = new Set<string>()
  const seenAttachedFiles = new Set<string>()

  const pushSkill = (rawSlug: string, rawPath?: string, fallbackLabel?: string): void => {
    const exactName = rawSlug.replace(/^\/+/, '').trim()
    const trimmedPath = rawPath?.trim()
    if (exactName && trimmedPath) {
      const absPath = resolveAbsPath(trimmedPath, cwd)
      const key = `${exactName}|${absPath}`
      if (seenSkills.has(key)) return
      seenSkills.add(key)
      input.push({ type: 'skill', name: exactName, path: absPath })
      return
    }
    if (exactName || fallbackLabel) {
      textContextLines.push(`- [Skill] ${fallbackLabel || exactName}`)
    }
  }

  const pushMention = (name: string, targetPath: string): void => {
    const key = `${name}|${targetPath}`
    if (seenMentions.has(key)) return
    seenMentions.add(key)
    input.push({ type: 'mention', name, path: targetPath })
  }

  // 1. Skills (exact Codex skill slug/name + absolute path!)
  let orchestration = false
  for (const skill of skills ?? []) {
    if (isOrchestrationSkill(skill)) orchestration = true
    else pushSkill(skill.slug || skill.name, skill.path, skill.name)
  }

  // 2. Mentions -> native Codex skill/mention inputs for plugin/app/mcp; local files/folders & thread/memory in text context
  //    (Codex app-server `mention` only resolves connector/plugin URIs and drops local filesystem paths from the model prompt.)
  for (const m of mentions ?? []) {
    if (m.kind === 'skill') {
      if (isOrchestrationSkill(m)) {
        orchestration = true
        continue
      }
      const exactSlug = (m.id || m.label).replace(/^\/+/, '').trim()
      pushSkill(exactSlug, m.path, m.label)
    } else if ((m.kind === 'file' || m.kind === 'folder') && m.path?.trim()) {
      const absPath = resolveAbsPath(m.path.trim(), cwd)
      const tag = m.kind === 'folder' ? promptText('adapter.prompt.folderTag') : promptText('adapter.prompt.fileTag')
      textContextLines.push(`- [${tag}] ${m.label || path.basename(absPath)}: ${absPath}`)
    } else if (m.kind === 'plugin') {
      const uri = m.uri?.trim() || (m.id ? `plugin://${m.id}` : m.path?.trim())
      if (uri) pushMention(m.label || m.id, uri)
    } else if (m.kind === 'app') {
      const uri = m.uri?.trim() || (m.id ? `app://${m.id}` : m.path?.trim())
      if (uri) pushMention(m.label || m.id, uri)
    } else if (m.kind === 'mcp') {
      const uri = m.uri?.trim() || m.path?.trim() || m.id
      if (uri) pushMention(m.label || m.id, uri)
    } else if (m.kind === 'thread') {
      textContextLines.push(
        `- [${promptText('adapter.prompt.threadTag')}] ${m.label}${m.content ? `\n${m.content}` : ''}`
      )
    } else if (m.kind === 'memory') {
      textContextLines.push(
        `- [${promptText('adapter.prompt.memoryTag')}] ${m.label}${m.content ? `\n${m.content}` : ''}`
      )
    } else if (m.path?.trim()) {
      const rawPath = m.path.trim()
      if (isCodexNativeMentionUri(rawPath)) {
        pushMention(m.label || m.id, rawPath)
      } else {
        const absPath = resolveAbsPath(rawPath, cwd)
        textContextLines.push(`- [${m.kind}] ${m.label || m.id || path.basename(absPath)}: ${absPath}`)
      }
    }
  }

  // 3. Attachments -> localImage for vision-supported raster images, explicit text file notes for other local files
  for (const att of attachments ?? []) {
    const rawPath = att.path?.trim()
    if (!rawPath) continue
    const absPath = resolveAbsPath(rawPath, cwd)
    if (isVisionImageAttachment(att)) {
      if (!seenImages.has(absPath)) {
        seenImages.add(absPath)
        input.push({ type: 'localImage', path: absPath })
      }
    } else if (!seenAttachedFiles.has(absPath)) {
      seenAttachedFiles.add(absPath)
      const label = att.name?.trim() || path.basename(absPath)
      attachedFileLines.push(`- ${label}: ${absPath}`)
    }
  }

  const baseText =
    nativeCommand?.name === 'plan' ? stripLeadingCommandPrefix(text, 'plan') : text
  const sections: string[] = []
  if (baseText) sections.push(baseText)
  if (orchestration) sections.push(ORCHESTRATION_REQUEST)
  if (textContextLines.length > 0) {
    sections.push(`${promptText('adapter.prompt.referencedContext')}\n${textContextLines.join('\n')}`)
  }
  if (attachedFileLines.length > 0) {
    sections.push(`${promptText('adapter.prompt.attachedFiles')}\n${attachedFileLines.join('\n')}`)
  }
  const fullText = sections.join('\n\n')

  input.push({ type: 'text', text: fullText, text_elements: [] })
  return input
}

function parseCodexPluginsPayload(raw: unknown): AgentNativePlugin[] {
  const obj = (raw ?? {}) as {
    marketplaces?: Array<{ plugins?: Array<Record<string, unknown>> }>
  }
  const marketplaces = Array.isArray(obj.marketplaces) ? obj.marketplaces : []
  const byId = new Map<string, AgentNativePlugin>()

  for (const mp of marketplaces) {
    const list = Array.isArray(mp?.plugins) ? mp.plugins : []
    for (const p of list) {
      const id = typeof p.id === 'string' ? p.id.trim() : ''
      if (!id || byId.has(id)) continue
      const installed = p.installed !== false
      const enabled = p.enabled !== false
      if (!installed) continue

      const iface =
        p.interface && typeof p.interface === 'object'
          ? (p.interface as Record<string, unknown>)
          : undefined
      const source =
        p.source && typeof p.source === 'object'
          ? (p.source as Record<string, unknown>)
          : undefined
      const name = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : id
      const displayName =
        typeof iface?.displayName === 'string' && iface.displayName.trim()
          ? iface.displayName.trim()
          : name
      const description =
        (typeof iface?.shortDescription === 'string' && iface.shortDescription.trim()) ||
        (typeof iface?.longDescription === 'string' && iface.longDescription.trim()) ||
        ''
      const category =
        typeof iface?.category === 'string' && iface.category.trim()
          ? iface.category.trim()
          : undefined
      const sourcePath =
        typeof source?.path === 'string' && source.path.trim() ? source.path.trim() : undefined

      byId.set(id, {
        id,
        name,
        displayName,
        description,
        installed,
        enabled,
        category,
        path: sourcePath,
        uri: `plugin://${id}`
      })
    }
  }

  return Array.from(byId.values())
}

function parseCodexAppsPayload(raw: unknown): AgentNativeApp[] {
  const obj = (raw ?? {}) as { apps?: Array<Record<string, unknown>> }
  const list = Array.isArray(obj.apps) ? obj.apps : []
  const byId = new Map<string, AgentNativeApp>()

  for (const a of list) {
    const id = typeof a.id === 'string' ? a.id.trim() : ''
    if (!id || byId.has(id)) continue
    const enabled = a.enabled !== false
    const callable = a.callable !== false
    if (!enabled || !callable) continue
    const name =
      (typeof a.runtimeName === 'string' && a.runtimeName.trim()) ||
      (typeof a.name === 'string' && a.name.trim()) ||
      id
    const description =
      typeof a.description === 'string' && a.description.trim() ? a.description.trim() : undefined

    byId.set(id, {
      id,
      name,
      description,
      enabled,
      callable,
      uri: `app://${id}`
    })
  }

  return Array.from(byId.values())
}

function parseCodexMcpPayload(raw: unknown): AgentMcpServer[] {
  const obj = (raw ?? {}) as { data?: Array<Record<string, unknown>> }
  const list = Array.isArray(obj.data) ? obj.data : []
  const servers: AgentMcpServer[] = []

  for (const s of list) {
    const name = typeof s.name === 'string' ? s.name.trim() : ''
    if (!name) continue
    const authStatus =
      typeof s.authStatus === 'string' && s.authStatus.trim() ? s.authStatus.trim() : undefined
    const toolsCount = Array.isArray(s.tools)
      ? s.tools.length
      : s.tools && typeof s.tools === 'object'
        ? Object.keys(s.tools as Record<string, unknown>).length
        : 0
    const rawResources = Array.isArray(s.resources)
      ? (s.resources as Array<Record<string, unknown>>)
      : []
    const resources = rawResources
      .filter((r) => typeof r.uri === 'string' && r.uri.trim())
      .map((r) => ({
        uri: String(r.uri).trim(),
        name:
          (typeof r.name === 'string' && r.name.trim()) ||
          String(r.uri).trim(),
        description:
          typeof r.description === 'string' && r.description.trim()
            ? r.description.trim()
            : undefined
      }))

    servers.push({
      name,
      authStatus,
      toolsCount,
      resourcesCount: resources.length,
      ...(resources.length > 0 ? { resources } : {})
    })
  }

  return servers
}

async function readCodexModelCatalog(client: OrcaCodexConnection): Promise<AgentModelCatalog> {
  const pages = await listCodexModelPages(params => client.request('model/list', params, 15_000))
  const models: ModelOption[] = pages.models.map(item => {
    const efforts = item.efforts.map(e => e.value).filter((e): e is ReasoningEffort => VALID_EFFORTS.has(e as ReasoningEffort))
    const fastTier = codexFastServiceTier(item)
    return {
      id: item.id, displayName: item.label, description: item.description, isDefault: item.isDefault,
      efforts, defaultEffort: item.defaultEffort && VALID_EFFORTS.has(item.defaultEffort as ReasoningEffort)
        ? item.defaultEffort as ReasoningEffort : efforts[0] ?? null,
      supportsFastTier: !!fastTier, fastTier, contextWindow: item.contextWindow
    }
  })
  let defaultModelId = models.find(m => m.isDefault)?.id
  if (!models.length) throw new Error(tMain('adapter.error.codexModelCatalog'))
  if (!defaultModelId) defaultModelId = models[0]!.id

  return {
    agentType: 'codex',
    models,
    defaultModelId,
    fetchedAt: new Date().toISOString()
  }
}

// A provider may send the same wording as our fallback. Only an absent diagnostic is ours.
function codexTurnFailure(error: unknown): { error: string; mainNotice?: string } {
  if (typeof error === 'string') return { error }
  if (error && typeof error === 'object' && 'message' in error) return { error: String(error.message) }
  return uiFailure('codexFailed')
}

export class CodexAppServerAdapter implements AgentAdapter {
  public readonly kind = 'codex' as const
  private readonly runtimes = new Map<string, CodexSessionRuntime>()
  private readonly processLeases = new Map<string, CodexProcessLease>()
  private readonly pendingSkillReloads = new WeakMap<OrcaCodexConnection, { cwd: string }>()
  private readonly inFlightProbes = new Map<string, InFlightCodexProbe>()
  private readonly idleTtlMs: number
  private readonly idleSweepIntervalMs: number
  private readonly maxRuntimes: number
  private readonly maxInMemoryRuntimes: number
  private readonly subagentReconcileRpcTimeoutMs: number
  private readonly staleSubagentTimeoutMs: number
  private idleSweepTimer: NodeJS.Timeout | null = null
  private cachedCatalog: AgentModelCatalog | null = null
  private catalogAccountKey?: string
  private pendingTurnCatalog?: { key: string; promise: Promise<AgentModelCatalog | null> }
  private rateLimitsListener: ((payload: Record<string, unknown>) => void) | null = null

  public setRateLimitsListener(
    listener: ((payload: Record<string, unknown>) => void) | null
  ): void {
    this.rateLimitsListener = listener
  }

  private readonly resolveCodexAccountKey?: () => string
  private readonly waitForCodexInstall?: CodexAdapterOptions['waitForCodexInstall']

  constructor(
    private readonly getSettings?: () => AppSettings,
    private readonly resolveDetectedBinary?: () => string | null,
    private readonly resolveActiveRuntimeIsolation?: () => AgentRuntimeIsolation | null,
    options?: CodexAdapterOptions
  ) {
    this.idleTtlMs = Math.max(1_000, options?.idleTtlMs ?? DEFAULT_IDLE_TTL_MS)
    this.idleSweepIntervalMs = Math.max(
      250,
      options?.idleSweepIntervalMs ?? Math.min(this.idleTtlMs, DEFAULT_IDLE_SWEEP_INTERVAL_MS)
    )
    this.maxRuntimes = Math.max(1, options?.maxRuntimes ?? DEFAULT_MAX_RUNTIMES)
    this.maxInMemoryRuntimes = Math.max(1, options?.maxInMemoryRuntimes ?? DEFAULT_MAX_IN_MEMORY_RUNTIMES)
    this.subagentReconcileRpcTimeoutMs = Math.max(
      MIN_SUBAGENT_RECONCILE_RPC_TIMEOUT_MS,
      options?.subagentReconcileRpcTimeoutMs ?? DEFAULT_SUBAGENT_RECONCILE_RPC_TIMEOUT_MS
    )
    this.staleSubagentTimeoutMs = Math.max(
      MIN_STALE_SUBAGENT_TIMEOUT_MS,
      options?.staleSubagentTimeoutMs ?? Math.min(this.idleTtlMs, DEFAULT_STALE_SUBAGENT_TIMEOUT_MS)
    )
    this.resolveCodexAccountKey = options?.resolveCodexAccountKey
    this.waitForCodexInstall = options?.waitForCodexInstall
  }

  private hasActiveSubagents(rt: CodexSessionRuntime): boolean {
    if (!rt.subagentThreads || rt.subagentThreads.size === 0) return false
    for (const child of rt.subagentThreads.values()) {
      if (isSubagentActive(child)) return true
    }
    return false
  }

  private isRuntimeIdle(rt: CodexSessionRuntime): boolean {
    return (
      !rt.initializing &&
      rt.activeTurn === null &&
      rt.pendingApprovals.size === 0 &&
      rt.pendingQuestions.size === 0 &&
      !this.hasActiveSubagents(rt)
    )
  }

  public isBusy(): boolean {
    if (this.inFlightProbes.size > 0) return true
    for (const runtime of this.runtimes.values()) {
      if (!this.isRuntimeIdle(runtime)) return true
    }
    return false
  }

  private ensureIdleSweepTimer(): void {
    if (this.idleSweepTimer || this.runtimes.size === 0) return
    this.idleSweepTimer = setInterval(() => {
      void this.sweepIdleRuntimes().catch(() => undefined)
    }, this.idleSweepIntervalMs)
    this.idleSweepTimer.unref?.()
  }

  private stopIdleSweepTimer(): void {
    if (!this.idleSweepTimer) return
    clearInterval(this.idleSweepTimer)
    this.idleSweepTimer = null
  }

  public async sweepIdleRuntimes(nowMs = Date.now()): Promise<string[]> {
    const evicted: string[] = []
    for (const [sessionId, rt] of Array.from(this.runtimes.entries())) {
      if (
        !rt.initializing &&
        rt.activeTurn === null &&
        rt.pendingApprovals.size === 0 &&
        rt.pendingQuestions.size === 0 &&
        this.hasActiveSubagents(rt)
      ) {
        await this.reconcileSubagentsAfterParentTurn(rt, {
          nowMs,
          allowStaleTimeoutFallback: true
        })
      }
      if (!this.isRuntimeIdle(rt)) continue
      if (!rt.client.isAlive || nowMs - rt.lastUsedAt >= this.idleTtlMs) {
        evicted.push(sessionId)
      }
    }
    if (evicted.length > 0) {
      await Promise.allSettled(evicted.map((id) => this.closeSession(id)))
    }
    if (this.runtimes.size === 0) {
      this.stopIdleSweepTimer()
    }
    return evicted
  }

  private async evictOverflowIdleRuntimes(excludeSessionId: string, incomingInMemory = false): Promise<void> {
    const toClose: CodexSessionRuntime[] = []
    if (!incomingInMemory) {
      // In-memory threads are exempt from ordinary runtime pressure.
      const ordinary = Array.from(this.runtimes.values()).filter(rt => !rt.inMemoryThread)
      const excess = ordinary.length - (this.maxRuntimes - 1)
      if (excess > 0) {
        toClose.push(
          ...ordinary
            .filter((rt) => rt.sessionId !== excludeSessionId && this.isRuntimeIdle(rt))
            .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
            .slice(0, excess)
        )
      }
    }
    // Separate hard cap on inMemoryThread runtimes so orphaned threads cannot leak unboundedly.
    const inMemory = Array.from(this.runtimes.values()).filter(rt => rt.inMemoryThread)
    const inMemoryLimit = incomingInMemory ? this.maxInMemoryRuntimes - 1 : this.maxInMemoryRuntimes
    const inMemoryExcess = inMemory.length - inMemoryLimit
    if (inMemoryExcess > 0) {
      toClose.push(
        ...inMemory
          .filter((rt) => rt.sessionId !== excludeSessionId && this.isRuntimeIdle(rt))
          .sort((a, b) => a.lastUsedAt - b.lastUsedAt)
          .slice(0, inMemoryExcess)
      )
    }
    if (toClose.length > 0) {
      await Promise.allSettled(toClose.map((rt) => this.closeSession(rt.sessionId)))
    }
  }

  private resolveFastTier(model: string | null): string {
    const catalog = this.cachedCatalog
    return catalog?.models.find(m => m.id === (model ?? catalog.defaultModelId))?.fastTier ?? 'priority'
  }

  // A cold utility or fork can run before the picker has loaded. Use its existing
  // account connection and share one model/list across concurrent turns.
  private async turnCatalog(rt: CodexSessionRuntime): Promise<AgentModelCatalog | null> {
    const key = rt.accountKey
    if (this.cachedCatalog && this.catalogAccountKey === key) return this.cachedCatalog
    if (this.pendingTurnCatalog?.key === key) return this.pendingTurnCatalog.promise
    const promise = readCodexModelCatalog(rt.client).catch(() => null)
    this.pendingTurnCatalog = { key, promise }
    const catalog = await promise
    if (this.pendingTurnCatalog?.promise === promise) {
      this.pendingTurnCatalog = undefined
      if (catalog && this.ownsRuntime(rt)) {
        this.catalogAccountKey = key
        this.cachedCatalog = catalog
      }
    }
    return catalog
  }

  private cachedUnpinnedEffort(rt: CodexSessionRuntime, model?: string | null): ReasoningEffort | null {
    if (!this.cachedCatalog || this.catalogAccountKey !== rt.accountKey) return null
    const id = model ?? rt.threadModel ?? this.cachedCatalog.defaultModelId
    return defaultModelEffort(this.cachedCatalog.models.find(option => option.id === id))
  }

  private async unpinnedEffort(rt: CodexSessionRuntime, model?: string | null): Promise<ReasoningEffort | null> {
    const catalog = await this.turnCatalog(rt)
    const id = model ?? rt.threadModel ?? catalog?.defaultModelId
    return defaultModelEffort(catalog?.models.find(option => option.id === id))
  }

  private async resolveTurnEffort(
    rt: CodexSessionRuntime,
    model: string | null | undefined,
    requested: ReasoningEffort | null | undefined
  ): Promise<ReasoningEffort | null> {
    if (requested) return requested
    const effectiveModel = model ?? rt.threadModel ?? null
    // Once a thread has established an effective effort (including omitted/null when catalog
    // was unavailable on Turn 1), keep it stable for that model to avoid mid-session KV busts.
    if (rt.appliedEffort !== undefined && rt.appliedEffortModel === effectiveModel) {
      return rt.appliedEffort
    }
    return this.unpinnedEffort(rt, model)
  }

  private resolveBinary(): string {
    const rawOverride = this.getSettings?.().agentBinaryOverrides?.codex?.trim()
    if (rawOverride) {
      return rawOverride.startsWith('~/') ? path.join(os.homedir(), rawOverride.slice(2))
        : agentExecutable(rawOverride, this.resolveExtraEnv())
    }
    return agentExecutable(this.resolveDetectedBinary?.() || 'codex', this.resolveExtraEnv())
  }

  private resolveExtraEnv(): Record<string, string> {
    return childEnvironment(this.getSettings?.().agentExtraEnv ?? {}, 'codex')
  }

  private resolveCodexHomeDir(
    isolation?: AgentRuntimeIsolation | null,
    options?: { allowPersonal?: boolean }
  ): string {
    const chosen = isolation ?? this.resolveActiveRuntimeIsolation?.() ?? null
    if (options?.allowPersonal === false) {
      const shared = chosen?.sharedCodexHomeDir?.trim()
      if (shared) return path.resolve(shared)
      const base = chosen?.codexHomeDir?.trim()
      if (base) return path.resolve(path.dirname(path.resolve(base)), 'shared-home')
    }
    const home = chosen?.codexHomeDir?.trim()
    if (!home) throw uiException('codexHome')
    return path.resolve(home)
  }

  private resolveAccountKey(): string {
    return this.resolveCodexAccountKey?.() ?? 'signed-out'
  }

  private ownsRuntime(rt: CodexSessionRuntime, cwd?: string, isolation?: AgentRuntimeIsolation | null): boolean {
    return rt.accountKey === this.resolveAccountKey() && (!cwd || rt.cwd === cwd) &&
      rt.codexHomeDir === this.resolveExtraEnv().CODEX_HOME &&
      (!isolation || rt.codexHomeDir === this.resolveCodexHomeDir(isolation))
  }

  private async getAnyAliveClient(
    isolation?: AgentRuntimeIsolation | null, cwd?: string, forCatalog = false
  ): Promise<OrcaCodexConnection | null> {
    if (!this.runtimes.size) return null
    const codexHomeDir = this.resolveCodexHomeDir(isolation)
    const desiredEnvFp = await envFingerprintOf(
      this.resolveBinary(),
      this.resolveExtraEnv(),
      codexHomeDir,
      this.resolveAccountKey()
    )
    for (const rt of this.runtimes.values()) {
      // skills/extraRoots/set is process-wide. Never populate a shared cwd catalog from a Bot's private roots.
      if (forCatalog && rt.libraryRoots !== undefined) continue
      if (!rt.employeeLocalOnly && rt.client.isAlive && rt.envFingerprint === desiredEnvFp && this.ownsRuntime(rt, cwd, isolation)) {
        rt.lastUsedAt = Date.now()
        return rt.client
      }
    }
    return null
  }

  private async spawnProbeClient(
    cwd: string,
    bin: string,
    extraEnv: Record<string, string>,
    codexHomeDir: string
  ): Promise<OrcaCodexConnection> {
    await this.waitForCodexInstall?.()
    if (extraEnv.CODEX_HOME !== codexHomeDir || this.resolveExtraEnv().CODEX_HOME !== codexHomeDir) {
      throw uiException('accountSelect')
    }
    const probe = new OrcaCodexConnection({
      command: bin,
      args: appServerArgs(codexHomeDir),
      cwd,
      env: { ...extraEnv, CODEX_HOME: codexHomeDir },
      onNotification: () => undefined
    })
    try {
      await initializeCodexAppServerConnection(probe, 15_000)
      return probe
    } catch (err) {
      await probe.dispose().catch(() => undefined)
      throw err
    }
  }

  private async withSharedProbeClient<T>(
    cwd: string,
    fn: (client: OrcaCodexConnection) => Promise<T>,
    isolation?: AgentRuntimeIsolation | null,
    fresh = false
  ): Promise<T> {
    const bin = this.resolveBinary()
    const extraEnv = this.resolveExtraEnv()
    const codexHomeDir = this.resolveCodexHomeDir(isolation)
    const envFp = JSON.stringify([cwd, await envFingerprintOf(bin, extraEnv, codexHomeDir, this.resolveAccountKey())])

    let entry = fresh ? undefined : this.inFlightProbes.get(envFp)
    if (!entry || entry.refCount <= 0 || (entry.client && !entry.client.isAlive)) {
      const nextEntry: InFlightCodexProbe = {
        envFingerprint: envFp,
        client: null,
        refCount: 0,
        clientPromise: Promise.resolve(null as unknown as OrcaCodexConnection)
      }
      nextEntry.clientPromise = this.spawnProbeClient(cwd, bin, extraEnv, codexHomeDir)
        .then((client) => {
          nextEntry.client = client
          return client
        })
        .catch((err) => {
          if (this.inFlightProbes.get(envFp) === nextEntry) {
            this.inFlightProbes.delete(envFp)
          }
          throw err
        })
      this.inFlightProbes.set(envFp, nextEntry)
      entry = nextEntry
    }

    entry.refCount += 1
    let client: OrcaCodexConnection | null = null
    try {
      client = await entry.clientPromise
      return await fn(client)
    } finally {
      entry.refCount -= 1
      if (entry.refCount <= 0) {
        if (this.inFlightProbes.get(envFp) === entry) {
          this.inFlightProbes.delete(envFp)
        }
        const toDispose = client ?? entry.client
        entry.client = null
        if (toDispose) {
          await toDispose.dispose().catch(() => undefined)
        }
      }
    }
  }

  /** Older IIPark sessions kept the native turn IDs but omitted image items. */
  public async restoreGeneratedImages(messages: LocalMessage[], isolation: AgentRuntimeIsolation): Promise<boolean> {
    if (this.resolveExtraEnv().CODEX_HOME !== isolation.codexHomeDir) return false
    const threads = new Map<string, Map<string, LocalMessage>>()
    for (const msg of messages) {
      if (msg.role !== 'assistant' || !msg.nativeThreadId || !msg.nativeTurnId) continue
      const turns = threads.get(msg.nativeThreadId) ?? new Map<string, LocalMessage>()
      turns.set(msg.nativeTurnId, msg)
      threads.set(msg.nativeThreadId, turns)
    }
    let changed = false
    for (const [threadId, turns] of threads) {
      if (!/^[A-Za-z0-9_-]+$/.test(threadId)) continue
      const dir = path.join(isolation.codexHomeDir, 'generated_images', threadId)
      if (!(await lstat(dir).catch(() => null))?.isDirectory()) continue
      const files = await readdir(dir).catch(() => [])
      const missing = new Set(files.filter(f => f.endsWith('.png')).map(f => path.join(dir, f)))
      for (const msg of turns.values()) {
        for (const b of msg.blocks) if (b.type === 'generated_image' && b.path) missing.delete(b.path)
      }
      if (!missing.size) continue

      // The directory tells us whether to read history. Only Codex knows which reply owns each image.
      const restore = async (client: OrcaCodexConnection) => {
        let cursor: string | null = null
        let previousId: string | undefined
        do {
          const page: { data: { turnId: string; item: CodexImageItem }[]; nextCursor: string | null } =
            await client.request('thread/items/list', { threadId, cursor, sortDirection: 'asc' })
          for (const { turnId, item } of page.data) {
            const msg = turns.get(turnId)
            if (msg && item.type === 'imageGeneration' &&
                item.status === 'completed' && item.savedPath && missing.delete(item.savedPath)) {
              const block = generatedImageBlock(item, false)
              const existing = msg.blocks.findIndex(b => b.id === item.id)
              if (existing >= 0) msg.blocks[existing] = block
              else {
                const after = msg.blocks.findIndex(b => b.id === previousId)
                msg.blocks.splice(after + 1, 0, block)
              }
              changed = true
            }
            if (msg?.blocks.some(b => b.id === item.id)) previousId = item.id
          }
          cursor = page.nextCursor
        } while (cursor && missing.size)
      }
      const live = await this.getAnyAliveClient(isolation)
      if (live) await restore(live)
      else await this.withSharedProbeClient(isolation.codexHomeDir, restore, isolation)
    }
    return changed
  }

  public async readRateLimits(
    cwd?: string,
    isolation?: AgentRuntimeIsolation | null
  ): Promise<CodexRateLimitsRpcResult> {
    const fetchFromClient = async (
      client: OrcaCodexConnection
    ): Promise<CodexRateLimitsRpcResult> => {
      const [accountRes, rateLimitsRes] = await Promise.allSettled([
        client.request('account/read', {}, 10_000),
        client.request('account/rateLimits/read', {}, 10_000)
      ])
      const account =
        accountRes.status === 'fulfilled' &&
        accountRes.value &&
        typeof accountRes.value === 'object'
          ? (accountRes.value as Record<string, unknown>)
          : null
      const rateLimits =
        rateLimitsRes.status === 'fulfilled' &&
        rateLimitsRes.value &&
        typeof rateLimitsRes.value === 'object'
          ? (rateLimitsRes.value as Record<string, unknown>)
          : null

      if (!account && !rateLimits) {
        const err =
          rateLimitsRes.status === 'rejected'
            ? rateLimitsRes.reason
            : accountRes.status === 'rejected'
              ? accountRes.reason
              : new Error('Failed to read Codex account rate limits')
        throw err instanceof Error ? err : new Error(String(err))
      }

      const accountObj =
        account?.account && typeof account.account === 'object'
          ? (account.account as Record<string, unknown>)
          : account
      const accountType = typeof accountObj?.type === 'string' ? accountObj.type : ''
      if (!rateLimits && accountType.toLowerCase() !== 'apikey' && rateLimitsRes.status === 'rejected') {
        throw rateLimitsRes.reason instanceof Error
          ? rateLimitsRes.reason
          : new Error(String(rateLimitsRes.reason))
      }

      return { account, rateLimits }
    }

    const alive = await this.getAnyAliveClient(isolation, cwd)
    if (alive) {
      try {
        return await fetchFromClient(alive)
      } catch {
        // Fall through to temporary probe client
      }
    }

    const resolvedCwd = cwd?.trim() ? path.resolve(cwd.trim()) : this.resolveExtraEnv().TMPDIR
    return this.withSharedProbeClient(resolvedCwd, fetchFromClient, isolation)
  }

  public async getModelCatalog(cwd: string, refresh = false): Promise<AgentModelCatalog> {
    const key = this.resolveAccountKey()
    const receive = (catalog: AgentModelCatalog) => {
      if (key === this.resolveAccountKey()) {
        this.pendingTurnCatalog = undefined
        this.catalogAccountKey = key
        this.cachedCatalog = catalog
      }
      return catalog
    }
    const alive = refresh ? null : await this.getAnyAliveClient(undefined, cwd)
    if (alive) {
      try {
        return receive(await readCodexModelCatalog(alive))
      } catch {
        // Fall through to temporary probe
      }
    }

    // Ask a newly started CLI on explicit refresh. The engine owns stale results and errors.
    return receive(await this.withSharedProbeClient(cwd, readCodexModelCatalog, undefined, refresh))
  }

  public onSkillsChanged(isolation?: AgentRuntimeIsolation): void {
    const homes = new Set<string>([this.resolveCodexHomeDir(isolation)])
    if (isolation?.sharedCodexHomeDir?.trim()) {
      homes.add(path.resolve(isolation.sharedCodexHomeDir.trim()))
    }
    for (const rt of this.runtimes.values()) {
      if (homes.has(rt.codexHomeDir)) this.pendingSkillReloads.set(rt.client, { cwd: rt.cwd })
    }
  }

  private async listSkills(client: OrcaCodexConnection, cwd: string): Promise<unknown> {
    const pending = this.pendingSkillReloads.get(client)
    // Cache-safe: strictly gate `forceReload: true` to runtimes WITHOUT an active threadId!
    const hasWarmThread = Array.from(this.runtimes.values()).some(
      (r) => r.client === client && Boolean(r.threadId)
    )
    const shouldForceReload = Boolean(pending && !hasWarmThread)
    const result = await client.request('skills/list', {
      cwds: [cwd],
      ...(shouldForceReload ? { forceReload: true } : {})
    }, 10_000)
    // A probe can run for another workspace, or a later sync can arrive mid-request.
    if (shouldForceReload && pending?.cwd === cwd && this.pendingSkillReloads.get(client) === pending) {
      this.pendingSkillReloads.delete(client)
    }
    return result
  }

  public async getCapabilities(cwd: string): Promise<AgentCapabilitiesSnapshot> {
    const fetchFromClient = async (
      client: OrcaCodexConnection
    ): Promise<AgentCapabilitiesSnapshot> => {
      const [skillsRes, pluginsRes, appsRes, mcpRes] = await Promise.allSettled([
        this.listSkills(client, cwd),
        client.request('plugin/installed', { cwds: [cwd] }, 10_000),
        client.request('app/installed', {}, 10_000),
        client.request('mcpServerStatus/list', {}, 4_000)
      ])

      const disabledSkillPaths: string[] = []
      const skills =
        skillsRes.status === 'fulfilled'
          ? codexSkillRows(skillsRes.value, cwd, disabledSkillPaths)
          : []
      const plugins =
        pluginsRes.status === 'fulfilled'
          ? parseCodexPluginsPayload(pluginsRes.value)
          : []
      const apps =
        appsRes.status === 'fulfilled'
          ? parseCodexAppsPayload(appsRes.value)
          : []
      const mcpServers =
        mcpRes.status === 'fulfilled'
          ? parseCodexMcpPayload(mcpRes.value)
          : []

      const snapshot: AgentCapabilitiesSnapshot = {
        agentType: 'codex',
        commands: getCodexNativeCommands(),
        disabledSkillPaths,
        skills,
        plugins,
        apps,
        mcpServers,
        fetchedAt: new Date().toISOString()
      }
      return snapshot
    }

    const alive = await this.getAnyAliveClient(undefined, cwd, true)
    if (alive) {
      try {
        return await fetchFromClient(alive)
      } catch {
        // Fall through to temporary probe
      }
    }

    try {
      return await this.withSharedProbeClient(cwd, fetchFromClient)
    } catch {
      return {
        agentType: 'codex',
        commands: getCodexNativeCommands(),
        skills: [], plugins: [], apps: [], mcpServers: [],
        fetchedAt: new Date().toISOString()
      }
    }
  }

  public async searchFiles(
    cwd: string,
    query: string,
    limit = 30
  ): Promise<WorkspaceFileEntry[] | null> {
    const trimmed = query.trim()
    if (!trimmed) return null
    const alive = await this.getAnyAliveClient(undefined, cwd)
    if (!alive) return null

    try {
      const res = (await alive.request(
        'fuzzyFileSearch',
        { query: trimmed, roots: [cwd] },
        4_000
      )) as {
        files?: Array<{
          root?: string
          path?: string
          match_type?: string
          file_name?: string
        }>
      } | null

      const files = Array.isArray(res?.files) ? res.files : []
      if (files.length === 0) return []

      const nowIso = new Date().toISOString()
      return files.slice(0, limit).map((f) => {
        const relPath = String(f.path ?? '')
        const root = f.root || cwd
        const absPath = path.isAbsolute(relPath) ? relPath : path.join(root, relPath)
        const isDirectory = f.match_type === 'directory' || f.match_type === 'dir'
        const name = f.file_name || path.basename(absPath)
        const extension = isDirectory
          ? undefined
          : path.extname(name).slice(1).toLowerCase() || undefined
        return {
          name,
          path: absPath,
          relPath: relPath || name,
          isDirectory,
          size: 0,
          modifiedAt: nowIso,
          extension
        }
      })
    } catch {
      return null
    }
  }

  public async applyLiveConfig(sessionId: string, patch: AgentLiveConfigPatch): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    rt.lastUsedAt = Date.now()
    // Session settings can change while an employee is waiting for a native approval.
    if (patch.permissionMode && !rt.employeeLocalOnly) rt.permissionMode = patch.permissionMode
    if (patch.modelId !== undefined) {
      if (patch.modelId === null && rt.modelId !== null) rt.modelUnpinnedPending = true
      else if (patch.modelId !== null) rt.modelUnpinnedPending = false
      rt.modelId = patch.modelId
    }
    if (patch.reasoningEffort !== undefined) {
      if (patch.reasoningEffort !== rt.reasoningEffort && patch.reasoningEffort === null) {
        rt.appliedEffort = undefined
        rt.appliedEffortModel = undefined
      }
      rt.reasoningEffort = patch.reasoningEffort
    }
    if (patch.serviceTier) rt.serviceTier = patch.serviceTier
  }

  public async forkThread(sessionId: string, cwd: string, _mcp?: unknown, _browser?: unknown, _workbench?: unknown,
    point?: { threadId: string; lastTurnId?: string; isolation?: AgentRuntimeIsolation },
    knowledgeMcp?: LocalKnowledgeMcpConfig | null,
    _subagentMcp?: SubagentMcpConfig | null,
    _computerMcp?: ComputerMcpConfig | null): Promise<string | null> {
    const rt = this.runtimes.get(sessionId)
    const live = rt?.client.isAlive && this.ownsRuntime(rt, cwd, point?.isolation) && rt.threadId && (!point || rt.threadId === point.threadId) ? rt : null
    const threadId = point?.threadId ?? live?.threadId
    if (!threadId || (!live && !point?.isolation)) return null

    // The caller resumes this fork in a different app-server. Only releasing the
    // creating process guarantees that the fork's writer is gone before resume.
    const client = await this.spawnProbeClient(cwd, this.resolveBinary(), this.resolveExtraEnv(),
      live?.codexHomeDir ?? this.resolveCodexHomeDir(point?.isolation, { allowPersonal: knowledgeMcp?.allowPersonal }))
    try {
      const deniedForkThreadIds = rt ? (rt.deniedForkThreadIds ??= new Set()) : undefined
      const forkedId = await this.forkWithoutGoal(
        { client, threadId, deniedForkThreadIds },
        { cwd, lastTurnId: point?.lastTurnId }
      )
      deniedForkThreadIds?.add(forkedId)
      return forkedId
    } finally {
      await client.dispose()
    }
  }

  private async forkWithoutGoal(
    rt: Pick<CodexSessionRuntime, 'client' | 'threadId'> & { deniedForkThreadIds?: Set<string> },
    options: { cwd?: string; lastTurnId?: string }
  ): Promise<string> {
    // A fork must never continue the parent's goal, even if its first prompt is a utility turn.
    const { thread } = await rt.client.request<{ thread: { id: string } }>('thread/fork', {
      threadId: rt.threadId, ...options, deferGoalContinuation: true, config: DISABLED_NATIVE_MEMORIES
    }, 15_000)
    if (!thread?.id || thread.id === rt.threadId) throw uiException('codexNoThreadId')
    rt.deniedForkThreadIds?.add(thread.id)
    await rt.client.request('thread/goal/clear', { threadId: thread.id, origin: 'automatic' })
    return thread.id
  }

  /**
   * Zero-spawn warm-process forked turn: executes directly on the parent session's already-warm
   * `rt.client` via `thread/fork` + `turn/start` with `declineAllApprovals: true`, `approvalPolicy: 'on-request'`,
   * read-only sandboxPolicy, never enters Plan collaborationMode, and never mutates `rt.threadId`.
   */
  public async runForkedTurn(params: AgentForkedTurnParams): Promise<AgentForkedTurnResult> {
    params.signal?.throwIfAborted()
    const rt = this.runtimes.get(params.parentSessionId)
    const authorized = (parent: CodexSessionRuntime) => this.ownsRuntime(parent, params.cwd) &&
      !parent.employeeLocalOnly && parent.grantFingerprint === runtimeFingerprintOf(
        params.mcpEnv, parent.envFingerprint, params.browserMcp, params.workbenchMcp,
        params.knowledgeMcp, params.subagentMcp, params.computerMcp)
    if (
      !rt ||
      !rt.client.isAlive || !authorized(rt) ||
      !rt.threadId ||
      rt.activeTurn !== null ||
      rt.pendingApprovals.size > 0 ||
      rt.pendingQuestions.size > 0 ||
      this.hasActiveSubagents(rt)
    ) {
      return {
        ok: false,
        text: '',
        error: 'Parent Codex runtime is not warm or is busy'
      }
    }

    rt.lastUsedAt = Date.now()
    let forkedThreadId: string | null = null
    try {
      forkedThreadId = await this.forkWithoutGoal(rt, {})
      if (forkedThreadId) (rt.deniedForkThreadIds ??= new Set()).add(forkedThreadId)
    } catch (err) {
      return {
        ok: false,
        text: '',
        error: `thread/fork failed: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    if (!forkedThreadId) {
      return { ok: false, text: '', error: 'thread/fork returned empty threadId' }
    }

    params.signal?.throwIfAborted()
    // Re-check idle state after async thread/fork before installing ephemeral activeTurn
    if (
      !rt.client.isAlive || !authorized(rt) ||
      rt.activeTurn !== null ||
      rt.pendingApprovals.size > 0 ||
      rt.pendingQuestions.size > 0 ||
      this.hasActiveSubagents(rt)
    ) {
      return {
        ok: false,
        text: '',
        forkedThreadId,
        error: 'Parent Codex runtime became busy during fork'
      }
    }

    const timeoutMs = Math.max(50, Math.min(30_000, params.timeoutMs ?? 15_000))
    const deadline = Date.now() + timeoutMs
    let buf = ''
    let lastNonEmptyBuf = ''
    let sawToolSinceLastText = false
    let lastTextBlockId: string | null = null
    let turnFailedError: string | null = null
    let resolveTurn!: () => void
    let rejectTurn!: (err: Error) => void
    const turnDone = new Promise<void>((resolve, reject) => {
      resolveTurn = resolve
      rejectTurn = reject
    })
    // Prevent UnhandledPromiseRejection if timeout or process exit rejects turnDone before `await turnDone`
    turnDone.catch(() => undefined)

    const ephemeralTurn: ActiveTurnState = {
      nativeUsage: { total: null },
      messageId: `fork-${randomUUID()}`,
      threadId: forkedThreadId,
      turnId: null,
      startedAtMs: Date.now(),
      declineAllApprovals: true,
      suppressCommentaryText: true,
      commentaryTextItems: new Set(),
      callbacks: {
        onExternalThreadId: () => undefined,
        onRetry: params.onRetry,
        onEvent: (event) => {
          if (event.type === 'tool_call_started' || event.type === 'tool_call_completed') {
            if (buf.trim()) lastNonEmptyBuf = buf
            sawToolSinceLastText = true
          } else if (event.type === 'text_delta') {
            params.onText?.()
            if (
              sawToolSinceLastText ||
              (event.blockId && lastTextBlockId && event.blockId !== lastTextBlockId)
            ) {
              if (buf.trim()) lastNonEmptyBuf = buf
              buf = ''
              sawToolSinceLastText = false
            }
            if (event.blockId) lastTextBlockId = event.blockId
            buf += event.delta
          } else if (event.type === 'turn_failed') {
            turnFailedError = event.error || 'Forked Codex turn failed'
          }
        }
      },
      activeThinkingId: null,
      activeTextId: null,
      emittedThinkingItems: new Set(),
      emittedTextItems: new Set(),
      startedToolItems: new Set(),
      resolveTurn,
      rejectTurn
    }

    rt.activeTurn = ephemeralTurn
    let timer: NodeJS.Timeout | null = null
    let interrupted = false
    const interrupt = (error: Error) => {
      if (rt.activeTurn !== ephemeralTurn || interrupted) return
      interrupted = true
      if (ephemeralTurn.turnId) {
        void rt.client.request('turn/interrupt', { threadId: forkedThreadId, turnId: ephemeralTurn.turnId }, 5_000)
          .catch(() => undefined)
      } else {
        ephemeralTurn.stopOnStart = true
      }
      rejectTurn(error)
    }
    const onAbort = () => interrupt(params.signal!.reason)
    params.signal?.addEventListener('abort', onAbort, { once: true })

    try {
      timer = setTimeout(() => interrupt(new Error(`Forked Codex turn timed out after ${timeoutMs}ms`)), timeoutMs)
      timer.unref?.()

      const effectiveModel = params.modelId ?? rt.modelId ?? undefined
      const effort = await this.resolveTurnEffort(rt, effectiveModel, params.reasoningEffort)
      if (interrupted) await turnDone
      if (!authorized(rt)) throw uiException('resend')
      const effectiveTier = params.serviceTier ?? rt.serviceTier
      const baseTurnReq: Record<string, unknown> = {
        threadId: forkedThreadId,
        input: buildCodexInput(params.cwd, params.prompt),
        approvalPolicy: 'on-request',
        ...(effort ? { effort } : {}),
        serviceTier: effectiveTier === 'priority' ? 'priority' : null
      }
      if (effectiveModel) baseTurnReq.model = effectiveModel

      const remainingMs = (): number => Math.max(50, deadline - Date.now())
      let startRes: { turn?: { id?: string } } | null
      try {
        startRes = (await rt.client.request(
          'turn/start',
          { ...baseTurnReq, sandboxPolicy: { type: 'readOnly' } },
          remainingMs()
        )) as { turn?: { id?: string } } | null
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr)
        if (process.platform !== 'darwin' && !interrupted && isUnsupportedSandboxPolicyFieldError(msg) && Date.now() < deadline) {
          startRes = (await rt.client.request('turn/start', baseTurnReq, remainingMs())) as {
            turn?: { id?: string }
          } | null
        } else {
          throw firstErr
        }
      }

      if (rt.activeTurn === ephemeralTurn && !ephemeralTurn.turnId && startRes?.turn?.id) {
        ephemeralTurn.turnId = startRes.turn.id
        if (ephemeralTurn.stopOnStart) void this.abortTurn(rt.sessionId).catch(() => undefined)
      }

      await turnDone
      if (turnFailedError) {
        return { ok: false, text: '', forkedThreadId, error: turnFailedError }
      }
      return {
        ok: true,
        text: (buf.trim() || lastNonEmptyBuf.trim()),
        forkedThreadId
      }
    } catch (err) {
      return {
        ok: false,
        text: '',
        forkedThreadId,
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      params.signal?.removeEventListener('abort', onAbort)
      params.onUsage?.(this.kind, params.modelId ?? rt.modelId ?? rt.threadModel,
        usageDelta(ephemeralTurn.usageEnd, ephemeralTurn.usageBaseline))
      if (timer) clearTimeout(timer)
      if (rt.activeTurn === ephemeralTurn) {
        rt.activeTurn = null
      }
      rt.lastUsedAt = Date.now()
    }
  }

  private createTurn(
    rt: CodexSessionRuntime,
    threadId: string,
    params: Pick<AgentSendTurnParams, 'messageId' | 'callbacks' | 'declineAllApprovals' | 'suppressCommentaryText'>
  ) {
    if (rt.activeTurn) throw uiException('turnInProgress')
    if (rt.settledTurns?.threadId !== threadId) rt.settledTurns = { threadId, ids: new Set() }
    let resolveTurn!: () => void
    let rejectTurn!: (err: Error) => void
    const turnDone = new Promise<void>((resolve, reject) => {
      resolveTurn = resolve
      rejectTurn = reject
    })
    turnDone.catch(() => undefined)

    const activeTurn: ActiveTurnState = {
      usageBaseline: rt.usageTotal,
      nativeUsage: { total: null },
      messageId: params.messageId,
      threadId,
      turnId: null,
      startedAtMs: Date.now(),
      declineAllApprovals: Boolean(params.declineAllApprovals),
      suppressCommentaryText: Boolean(params.suppressCommentaryText),
      commentaryTextItems: new Set(),
      callbacks: params.callbacks,
      activeThinkingId: null,
      activeTextId: null,
      emittedThinkingItems: new Set(),
      emittedTextItems: new Set(),
      startedToolItems: new Set(),
      resolveTurn,
      rejectTurn
    }
    return { activeTurn, turnDone }
  }

  public async compactThread(sessionId: string): Promise<boolean | 'interrupted'> {
    const rt = this.runtimes.get(sessionId)
    if (!rt || !rt.client.isAlive || !rt.threadId || !this.ownsRuntime(rt)) return false
    const threadId = rt.threadId
    let failure: Error | undefined
    let stopped = false
    // The empty RPC response only acknowledges the request. Register before
    // sending it so even notifications preceding the response belong to this turn.
    const { activeTurn, turnDone } = this.createTurn(rt, threadId, {
      messageId: randomUUID(),
      callbacks: {
        onExternalThreadId: () => undefined,
        onEvent: event => {
          if (event.type === 'turn_failed') failure = event.error ? errorFromMainResult(event.error, event.mainNotice) : undefined
          if (event.type === 'turn_completed') stopped = Boolean(event.stopped)
        }
      }
    })
    activeTurn.compaction = { completed: false }
    rt.activeTurn = activeTurn
    try {
      await rt.client.request('thread/compact/start', { threadId }, 25_000)
      await turnDone
      if (stopped) return 'interrupted'
      if (failure || !activeTurn.compaction.completed) {
        throw failure ?? uiException('codexFailed')
      }
      return true
    } finally {
      if (rt.activeTurn === activeTurn) rt.activeTurn = null
      if (activeTurn.usageEnd) rt.usageTotal = activeTurn.usageEnd
      rt.lastUsedAt = Date.now()
    }
  }

  public async sendTurn(params: AgentSendTurnParams): Promise<void> {
    if (params.employeeLocalOnly && (
      (params.permissionMode !== 'ask' && params.permissionMode !== 'plan') ||
      params.sandboxOverride === 'danger-full-access' || params.allowNativeMemories ||
      params.mcpEnv || params.knowledgeMcp || params.workbenchMcp || params.subagentMcp ||
      params.browserMcp || params.computerMcp || params.goalAction || params.goalObjective || params.nativeCommand
    )) {
      throw uiException('busySend')
    }
    // Wait before resolving and fingerprinting the executable, so the new
    // installation is also used when deciding whether to reuse a warm process.
    await this.waitForCodexInstall?.(params.signal)
    if (params.signal?.aborted) {
      params.callbacks.onEvent({ type: 'turn_completed', stopped: true, sessionId: params.sessionId, messageId: params.messageId })
      return
    }
    // Codex independently advertises .agents/skills in the current project, even
    // with disable-model-invocation in its frontmatter. Keep these files out of
    // the automatic list. An explicit choice still supplies the exact path.
    const manual = params.librarySkills?.filter(s => s.scope === 'project' && s.manualOnly)
    if (manual?.length) {
      params = { ...params, libraryDisabledPaths: [...(params.libraryDisabledPaths ?? []), ...manual.map(s => s.path)] }
    }
    const rt = await this.ensureRuntime(params)

    if (rt.activeTurn) {
      throw uiException('turnInProgress')
    }

    rt.lastUsedAt = Date.now()
    if (!params.knowledgeExtractionOnly && !params.declineAllApprovals) {
      rt.onEvent = params.callbacks.onEvent
    }
    // Update live per-turn preferences with zero process respawn
    const prevModelId = rt.modelId
    const unpinningModel =
      !params.preserveWarmSessionMode &&
      params.modelId === null &&
      (prevModelId !== null || Boolean(rt.modelUnpinnedPending))
    if (!params.preserveWarmSessionMode) {
      rt.permissionMode = params.permissionMode
      rt.modelId = params.modelId
      rt.modelUnpinnedPending = false
      if (params.reasoningEffort !== rt.reasoningEffort && params.reasoningEffort === null) {
        rt.appliedEffort = undefined
        rt.appliedEffortModel = undefined
      }
      rt.reasoningEffort = params.reasoningEffort
      rt.serviceTier = params.serviceTier
    }

    // Orca sets extra roots before starting or resuming the thread. Grant individual skill folders,
    // never the employee's whole library or a linked project's workspace.
    const library = automaticSkills(params.librarySkills ?? [])
    const extraRoots = library.map(s => path.dirname(s.path))
    const rootsKey = extraRoots.length ? JSON.stringify(library.map(s => [s.path, s.revision])) : undefined
    if (rt.libraryRoots !== rootsKey && !rt.libraryRootsUnsupported) {
      // The server may have received the request even if its reply hasn't arrived.
      rt.libraryRoots = null
      try {
        await rt.client.request('skills/extraRoots/set', { extraRoots }, 2_000)
        rt.libraryRoots = rootsKey
        if (rt.processLease && rt.processLease.rootsKey !== rootsKey) {
          if (this.processLeases.get(rt.processLease.key) === rt.processLease) {
            this.processLeases.delete(rt.processLease.key)
          }
          rt.processLease.rootsKey = rootsKey
        }
      } catch (error) {
        if (!isCodexMethodRefusal(error)) throw error
        rt.libraryRootsUnsupported = true
        rt.libraryRoots = undefined
      }
    }
    if (
      this.pendingSkillReloads.has(rt.client) &&
      !rt.threadId &&
      !params.externalThreadId &&
      !params.preserveWarmSessionMode
    ) {
      await this.listSkills(rt.client, rt.cwd).catch(() => undefined)
    }
    if (!this.ownsRuntime(rt, params.cwd)) throw uiException('resend')
    const continuation = rt.threadId && rt.lastCompletedTurnId && !params.resetThread && !params.externalThreadId
      ? threadContinuation(params) : undefined
    if (
      !params.reasoningEffort &&
      params.externalThreadId &&
      !rt.threadId &&
      rt.appliedEffort === undefined &&
      (!this.cachedCatalog || this.catalogAccountKey !== rt.accountKey)
    ) {
      await this.turnCatalog(rt)
      if (!this.ownsRuntime(rt, params.cwd)) throw uiException('resend')
    }
    const threadId = await this.ensureThread(rt, params)
    if (params.employeeLocalOnly) {
      // Codex still lists disabled servers. Check the effective thread before every turn.
      let cursor: string | null = null
      do {
        params.signal?.throwIfAborted()
        const servers: {
          data: { runtimeStatus?: string }[]
          nextCursor: string | null
        } = await rt.client.request('mcpServerStatus/list', { threadId, cursor }, 10_000)
        if (!Array.isArray(servers?.data) || servers.data.some(s => s?.runtimeStatus !== 'disabled')) {
          throw employeeMcpError()
        }
        cursor = servers.nextCursor
      } while (cursor)
    }
    let effectiveModelId = params.modelId
    if (unpinningModel) {
      const defaultModel = (await this.turnCatalog(rt))?.defaultModelId ?? null
      if (!this.ownsRuntime(rt, params.cwd)) throw uiException('resend')
      if (defaultModel && defaultModel !== rt.threadModel) {
        effectiveModelId = defaultModel
      }
    }
    const reasoningEffort =
      params.preserveWarmSessionMode && !params.reasoningEffort && rt.appliedEffort !== undefined
        ? rt.appliedEffort
        : await this.resolveTurnEffort(rt, effectiveModelId, params.reasoningEffort)
    if (!this.ownsRuntime(rt, params.cwd)) throw uiException('resend')
    const nativePaths = rt.libraryRoots ? new Set(library.map(s => s.path)) : undefined
    return this.sendTurnOnThread(
      rt,
      { ...params, modelId: effectiveModelId, text: continuation?.update ?? params.text, reasoningEffort },
      threadId,
      nativePaths
    )
  }

  private async sendTurnOnThread(
    rt: CodexSessionRuntime,
    params: AgentSendTurnParams,
    threadId: string,
    nativePaths?: ReadonlySet<string>
  ): Promise<void> {
    const goalRequest = params.goalAction === 'resume' || Boolean(params.goalObjective)
    if (goalRequest && !params.signal?.aborted) {
      // Goal turns are started by Codex itself, bypassing the usual turn/start overrides.
      // Resuming a thread on the same process does not apply new permissions.
      const model = params.modelId ?? rt.threadModel
      await rt.client.request('thread/settings/update', {
        threadId,
        approvalPolicy: params.permissionMode === 'full_auto' ? 'never' : 'on-request',
        sandboxPolicy: toCodexSandboxPolicy(resolveCodexSandboxMode(params.permissionMode, params.sandboxOverride),
          params.writableAdditionalDirectories ?? params.additionalDirectories),
        serviceTier: params.serviceTier === 'priority' ? this.resolveFastTier(params.modelId) : null,
        ...(params.reasoningEffort ? { effort: params.reasoningEffort } : {}),
        ...(model ? { model, collaborationMode: {
          mode: params.permissionMode === 'plan' ? 'plan' : 'default',
          settings: { model, reasoning_effort: params.reasoningEffort, developer_instructions: null }
        } } : {})
      })
    }
    if (params.signal?.aborted) {
      params.callbacks.onEvent({ type: 'turn_completed', stopped: true, sessionId: params.sessionId, messageId: params.messageId })
      return
    }

    const { activeTurn, turnDone } = this.createTurn(rt, threadId, params)
    activeTurn.officeTurnTools = params.officeTurnTools
    activeTurn.knowledgeExtractionOnly = Boolean(params.knowledgeExtractionOnly)
    rt.activeTurn = activeTurn

    const recordAppliedEffort = () => {
      if (params.preserveWarmSessionMode && rt.appliedEffort !== undefined) return
      if (!params.preserveWarmSessionMode && params.modelId) {
        rt.threadModel = params.modelId
      }
      rt.appliedEffort = params.reasoningEffort ?? null
      rt.appliedEffortModel = params.modelId ?? rt.threadModel ?? null
    }
    try {
      const trimmedText = params.text.trim()
      if (goalRequest) {
        activeTurn.goalActive = true
        activeTurn.waitingForGoalTurn = true
        const result = await rt.client.request<{ goal: ThreadGoal }>('thread/goal/set', {
          threadId, origin: 'user', status: 'active',
          ...(params.goalObjective ? { objective: params.goalObjective } : {})
        })
        recordAppliedEffort()
        if (rt.activeTurn === activeTurn && !activeTurn.goalNotified) this.publishGoal(rt, result.goal)
        await turnDone
        return
      }
      const isReviewCommand = !params.employeeLocalOnly && !params.knowledgeExtractionOnly && (
        params.nativeCommand?.name === 'review' ||
        (!params.nativeCommand && /^\/review(?:\s|$)/.test(trimmedText))
      )

      if (isReviewCommand) {
        const instructions = stripLeadingCommandPrefix(trimmedText, 'review')
        // review/start takes no effort override and uses the thread's settings.
        if (params.reasoningEffort) {
          await rt.client.request('thread/settings/update', { threadId, effort: params.reasoningEffort })
        }
        const reviewRes = (await rt.client.request(
          'review/start',
          {
            threadId,
            target: instructions
              ? { type: 'custom', instructions }
              : { type: 'uncommittedChanges' },
            delivery: 'inline'
          },
          60_000
        )) as { turn?: { id?: string } } | null
        recordAppliedEffort()

        if (rt.activeTurn && !rt.activeTurn.turnId) {
          const turnId = reviewRes?.turn?.id ?? randomUUID()
          rt.activeTurn.turnId = turnId
          params.callbacks.onEvent({
            type: 'turn_started',
            sessionId: params.sessionId,
            turnId,
            messageId: params.messageId
          })
        }

        if (activeTurn.stopOnStart && rt.activeTurn === activeTurn && activeTurn.turnId) await this.abortTurn(params.sessionId)
        await turnDone
        return
      }

      const input = buildCodexInput(
        params.cwd,
        params.text,
        params.attachments,
        params.skills,
        params.mentions,
        params.nativeCommand
      )
      if (params.knowledgeContext) input.push({ type: 'text', text: params.knowledgeContext })
      // Unsupported versions still get exact path selections and an updated, bounded directory.
      // A resumed thread may retain a previous list even after its last skill has been removed.
      const selected = selectedSkillGuide(params)
      if (selected) input.push({ type: 'text', text: selected })
      const catalog = params.librarySkills && (params.librarySkills.length || rt.libraryCatalog)
        ? libraryGuide(params.librarySkills, nativePaths) : undefined
      if (catalog && (catalog !== rt.libraryCatalog || params.reinjectSystemContext)) {
        input.push({ type: 'text', text: catalog })
      }

      const usePlanCollaborationMode =
        !params.disablePlanCollaborationMode &&
        (params.permissionMode === 'plan' ||
          params.nativeCommand?.name === 'plan' ||
          (!params.nativeCommand && /^\/plan(?:\s|$)/.test(trimmedText)))

      const approvalPolicy = params.knowledgeExtractionOnly
        ? 'on-request'
        : params.permissionMode === 'full_auto'
          ? 'never'
          : 'on-request'
      const sandboxMode = params.knowledgeExtractionOnly
        ? 'read-only'
        : usePlanCollaborationMode
          ? (params.sandboxOverride ?? 'read-only')
          : resolveCodexSandboxMode(params.permissionMode, params.sandboxOverride)
      const turnReq: Record<string, unknown> = {
        threadId,
        input,
        approvalPolicy
      }
      if (params.modelId) turnReq.model = params.modelId
      if (params.reasoningEffort) turnReq.effort = params.reasoningEffort
      // App Server checks model and provider summary support before forwarding.
      if (params.requestReasoningSummary) turnReq.summary = 'auto'
      if (params.serviceTier === 'priority') turnReq.serviceTier = this.resolveFastTier(params.modelId)
      else turnReq.serviceTier = null

      // Codex retains Plan on an existing thread even after its sandbox becomes writable.
      if (usePlanCollaborationMode || (params.externalThreadId && sandboxMode === 'danger-full-access')) {
        const effectiveModel = params.modelId ?? rt.threadModel ?? (await this.turnCatalog(rt))?.defaultModelId
        if (effectiveModel) {
          turnReq.collaborationMode = {
            mode: usePlanCollaborationMode ? 'plan' : 'default',
            settings: {
              model: effectiveModel,
              ...(params.reasoningEffort ? { reasoning_effort: params.reasoningEffort } : {}),
              developer_instructions: null
            }
          }
        }
      }

      let res: { turn?: { id?: string } } | null
      try {
        res = (await rt.client.request(
          'turn/start',
          { ...turnReq, sandboxPolicy: {
            ...toCodexSandboxPolicy(sandboxMode, params.writableAdditionalDirectories ?? params.additionalDirectories),
            ...(params.employeeLocalOnly ? { networkAccess: false } : {})
          } },
          60_000
        )) as { turn?: { id?: string } } | null
      } catch (firstErr) {
        const firstMsg = firstErr instanceof Error ? firstErr.message : String(firstErr)
        if (process.platform !== 'darwin' && !params.employeeLocalOnly && !params.knowledgeExtractionOnly && isUnsupportedSandboxPolicyFieldError(firstMsg)) {
          res = (await rt.client.request('turn/start', turnReq, 60_000)) as {
            turn?: { id?: string }
          } | null
        } else {
          throw firstErr
        }
      }

      if (rt.activeTurn && !rt.activeTurn.turnId) {
        const turnId = res?.turn?.id ?? randomUUID()
        rt.activeTurn.turnId = turnId
        params.callbacks.onEvent({
          type: 'turn_started',
          sessionId: params.sessionId,
          turnId,
          messageId: params.messageId
        })
      }

      recordAppliedEffort()
      if (params.librarySkills) rt.libraryCatalog = params.librarySkills.length ? catalog : undefined
      if (activeTurn.stopOnStart && rt.activeTurn === activeTurn && activeTurn.turnId) await this.abortTurn(params.sessionId)
      await turnDone
    } catch (err) {
      // dispose() rejects pending RPCs before the process exits. Let onExit settle the turn.
      if (rt.closing) return
      const failure = turnFailure(err)
      if (rt.activeTurn === activeTurn || !rt.client.isAlive) {
        this.cancelPendingPrompts(rt, id => !id)
        rt.activeTurn = null
        params.callbacks.onEvent({
          type: 'turn_failed',
          sessionId: params.sessionId,
          messageId: params.messageId,
          ...(activeTurn.compacted ? { compacted: true } : {}),
          ...failure
        })
      }
    } finally {
      if (activeTurn.usageEnd) rt.usageTotal = activeTurn.usageEnd
      const report = params.onUsage
      if (report) {
        const model = params.modelId ?? rt.threadModel
        const parent = usageDelta(activeTurn.usageEnd, activeTurn.usageBaseline)
        const group = activeTurn.nativeUsage
        group.report = children => report(this.kind, model, combineCodexUsage(parent, children))
        this.reportIfSettled(rt, group)
      }
      rt.lastUsedAt = Date.now()
    }
  }

  public canSteer(sessionId: string): boolean {
    const turn = this.runtimes.get(sessionId)?.activeTurn
    return Boolean(turn?.turnId && turn.threadId && !turn.waitingForGoalTurn && !turn.compaction)
  }

  public async steer(sessionId: string, input: SendMessageInput): Promise<string> {
    const rt = this.runtimes.get(sessionId)
    const turn = rt?.activeTurn
    if (!rt || !turn?.turnId || !turn.threadId || turn.waitingForGoalTurn || turn.compaction) {
      throw uiException('processNotRunning')
    }
    const parts = buildCodexInput(rt.cwd, input.text, input.attachments, input.skills, input.mentions)
    const selected = selectedSkillGuide(input)
    if (selected) parts.push({ type: 'text', text: selected })
    await rt.client.request('turn/steer', {
      threadId: turn.threadId, expectedTurnId: turn.turnId,
      input: parts
    })
    return turn.messageId
  }

  public async previewToolApp(sessionId: string, owner: string, threadId: string, callId: string, uri: string,
    isolation: AgentRuntimeIsolation): Promise<string | null> {
    const rt = this.runtimes.get(sessionId)
    const app = rt?.toolApps?.get(callId)
    if (!rt || !app || app.owner !== owner || app.threadId !== threadId || app.route.uri !== uri) return null
    const current = () => rt === this.runtimes.get(sessionId) && rt.threadId === owner &&
      rt.toolApps?.get(callId) === app && !rt.employeeLocalOnly && rt.client.isAlive &&
      rt.codexHomeDir === this.resolveCodexHomeDir(isolation) && rt.accountKey === this.resolveAccountKey()
    if (!current()) return null
    const result = await rt.client.request('mcpServer/resource/read', { threadId, ...app.route }, 10_000)
    return current() ? codexAppHtml(result, app.route) : null
  }

  public async controlGoal(sessionId: string, threadId: string, action: Exclude<GoalAction, 'resume'>,
    cwd: string, isolation: AgentRuntimeIsolation | null): Promise<ThreadGoal | null> {
    const rt = this.runtimes.get(sessionId)
    const live = rt?.threadId === threadId && rt.client.isAlive && this.ownsRuntime(rt, cwd, isolation) &&
      rt.codexHomeDir === this.resolveCodexHomeDir(isolation) ? rt : undefined
    const client = live?.client ?? await this.spawnProbeClient(cwd, this.resolveBinary(),
      this.resolveExtraEnv(), this.resolveCodexHomeDir(isolation))
    try {
      if (action === 'clear') {
        await client.request('thread/goal/clear', { threadId, origin: 'user' })
        if (live) this.publishGoal(live, null)
        return null
      }
      const { goal } = action === 'pause'
        ? await client.request<{ goal: ThreadGoal }>('thread/goal/set', { threadId, status: 'paused', origin: 'user' })
        : await client.request<{ goal: ThreadGoal | null }>('thread/goal/get', { threadId })
      if (live) this.publishGoal(live, goal)
      return goal
    } finally {
      if (!live) await client.dispose()
    }
  }

  private publishGoal(rt: CodexSessionRuntime, goal: ThreadGoal | null): void {
    const turn = rt.activeTurn
    if (!turn) return
    turn.goalNotified = true
    turn.goalActive = goal?.status === 'active'
    turn.callbacks.onEvent({ type: 'goal_updated', sessionId: rt.sessionId, goal })
    if (!turn.goalActive && turn.waitingForGoalTurn) this.finishTurn(rt, turn)
  }

  private finishTurn(rt: CodexSessionRuntime, turn: ActiveTurnState, stopped = false): void {
    if (turn !== rt.activeTurn) return
    this.cancelPendingPrompts(rt, id => !id)
    rt.lastCompletedTurnId = stopped ? undefined : turn.turnId ?? undefined
    rt.activeTurn = null
    turn.callbacks.onEvent({ type: 'turn_completed', stopped, sessionId: rt.sessionId, messageId: turn.messageId,
      completedTextId: turn.completedTextId,
      ...(turn.finalAnswerId && { finalAnswerId: turn.finalAnswerId }),
      ...(turn.compacted && { compacted: true }),
      turnId: turn.turnId ?? undefined, durationMs: Math.max(0, Date.now() - turn.startedAtMs) })
    turn.resolveTurn()
    void this.reconcileSubagentsAfterParentTurn(rt).catch(() => undefined)
  }

  private transitionReconciledChild(
    rt: CodexSessionRuntime,
    child: CodexSubagentState,
    nextStatus: string,
    options?: { markClosed?: boolean; markUnsubscribed?: boolean }
  ): void {
    if (TERMINAL_SUBAGENT_STATUSES.has(child.status) || child.status === nextStatus) return
    this.closeChildThinking(rt, child)
    this.cancelPendingPrompts(rt, id => id === child.id)
    this.endChildTurn(rt, child)
    child.stopOnStart = false
    child.status = nextStatus
    child.lastActivityAt = Date.now()
    if (options?.markClosed) child.closed = true
    if (options?.markUnsubscribed) {
      child.unsubscribed = true
      child.subscribedViaResume = false
    }
    this.emitEvent(rt, {
      type: 'subagent_updated',
      sessionId: rt.sessionId,
      messageId: child.messageId,
      agent: {
        id: child.id,
        source: 'native',
        agentType: 'codex',
        ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
        status: nextStatus,
        updatedAt: new Date().toISOString()
      }
    })
  }

  private async reconcileSubagentViaThreadRead(
    rt: CodexSessionRuntime,
    child: CodexSubagentState
  ): Promise<boolean> {
    if (child.reconciling || !rt.client.isAlive || child.activeTurnId || !isSubagentActive(child)) {
      return false
    }
    child.reconciling = true
    const prevActivityAt = child.lastActivityAt
    try {
      const res = (await rt.client.request(
        'thread/read',
        { threadId: child.id, includeTurns: false },
        this.subagentReconcileRpcTimeoutMs
      )) as { thread?: { status?: unknown } } | null
      if (!rt.subagentThreads?.has(child.id)) return false
      if (child.lastActivityAt !== prevActivityAt || child.activeTurnId || !isSubagentActive(child)) {
        return false
      }
      const rawStatus = res?.thread?.status
      if (!rawStatus || typeof rawStatus !== 'object') {
        return false
      }
      const statusType = String((rawStatus as { type?: unknown }).type ?? '')
      if (statusType === 'active') {
        const mapped = mapCodexThreadStatus(rawStatus, child.status) ?? 'running'
        child.lastActivityAt = Date.now()
        if (mapped !== child.status && !TERMINAL_SUBAGENT_STATUSES.has(child.status)) {
          child.status = mapped
          this.emitEvent(rt, {
            type: 'subagent_updated',
            sessionId: rt.sessionId,
            messageId: child.messageId,
            agent: {
              id: child.id,
              source: 'native',
              agentType: 'codex',
              ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
              status: mapped,
              updatedAt: new Date().toISOString()
            }
          })
        }
        if (!child.sawLiveLifecycle && !child.subscribedViaResume && !child.closed) {
          this.ensureChildSubscribed(rt, child)
        }
        return true
      }
      if (statusType === 'idle') {
        const mapped = mapCodexThreadStatus(rawStatus, child.status) ?? 'completed'
        this.transitionReconciledChild(rt, child, mapped)
        return true
      }
      if (statusType === 'notLoaded') {
        const nextStatus =
          child.sawLiveLifecycle ||
          child.status === 'running' ||
          child.status === 'requires_action'
            ? 'completed'
            : 'idle'
        this.transitionReconciledChild(rt, child, nextStatus, { markUnsubscribed: true })
        return true
      }
      if (statusType === 'systemError') {
        this.transitionReconciledChild(rt, child, 'errored')
        return true
      }
      return false
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (
        CODEX_THREAD_NOT_FOUND_RE.test(msg) &&
        rt.subagentThreads?.has(child.id) &&
        child.lastActivityAt === prevActivityAt &&
        !child.activeTurnId &&
        isSubagentActive(child)
      ) {
        this.transitionReconciledChild(rt, child, 'notFound', {
          markClosed: true,
          markUnsubscribed: true
        })
        return true
      }
      return false
    } finally {
      child.reconciling = false
    }
  }

  private async reconcileSubagentsAfterParentTurn(
    rt: CodexSessionRuntime,
    options?: { nowMs?: number; allowStaleTimeoutFallback?: boolean }
  ): Promise<void> {
    if (rt.activeTurn !== null || !rt.subagentThreads || rt.subagentThreads.size === 0) return
    const candidates = Array.from(rt.subagentThreads.values()).filter(
      (child) => isSubagentActive(child) && !child.activeTurnId && !child.reconciling
    )
    if (candidates.length === 0) return

    await Promise.allSettled(
      candidates.map(async (child) => {
        const confirmed = rt.client.isAlive
          ? await this.reconcileSubagentViaThreadRead(rt, child)
          : false
        if (
          !confirmed &&
          options?.allowStaleTimeoutFallback &&
          rt.activeTurn === null &&
          rt.subagentThreads?.has(child.id) &&
          isSubagentActive(child) &&
          !child.activeTurnId
        ) {
          const nowMs = options.nowMs ?? Date.now()
          if (!rt.client.isAlive || nowMs - child.lastActivityAt >= this.staleSubagentTimeoutMs) {
            const fallbackStatus =
              child.sawLiveLifecycle || child.status === 'running' ? 'completed' : 'idle'
            this.transitionReconciledChild(rt, child, fallbackStatus, {
              markUnsubscribed: !rt.client.isAlive
            })
          }
        }
      })
    )
  }

  // These are live provider RPCs. Async questions are separately persisted in the conversation.
  private cancelPendingPrompts(rt: CodexSessionRuntime, owns: (id?: string) => boolean = () => true): void {
    const { sessionId } = rt
    for (const [approvalId, pending] of rt.pendingApprovals) {
      if (!owns(pending.subagentId)) continue
      rt.pendingApprovals.delete(approvalId)
      pending.resolve('cancel')
      this.emitEvent(rt, {
        type: 'approval_resolved',
        sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        approvalId,
        status: 'denied',
        chosenOption: 'cancel'
      })
    }

    for (const [questionId, pending] of rt.pendingQuestions) {
      if (!owns(pending.subagentId)) continue
      rt.pendingQuestions.delete(questionId)
      pending.resolve({ answers: {} })
      this.emitEvent(rt, {
        type: 'ask_question_resolved',
        sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        questionId,
        status: 'cancelled'
      })
    }
  }

  public async abortTurn(sessionId: string): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    rt.lastUsedAt = Date.now()

    this.cancelPendingPrompts(rt)

    const nowIso = new Date().toISOString()
    for (const child of rt.subagentThreads?.values() ?? []) {
      if (!isSubagentActive(child)) continue
      this.closeChildThinking(rt, child)
      const activeTurnId = child.activeTurnId
      this.endChildTurn(rt, child)
      if (activeTurnId && rt.client.isAlive) {
        child.stopOnStart = false
        void rt.client
          .request('turn/interrupt', { threadId: child.id, turnId: activeTurnId }, 5_000)
          .catch(() => undefined)
      } else {
        child.stopOnStart = true
      }
      child.status = 'cancelled'
      this.emitEvent(rt, {
        type: 'subagent_updated',
        sessionId: rt.sessionId,
        messageId: child.messageId,
        agent: {
          id: child.id,
          source: 'native',
          agentType: 'codex',
          ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
          status: 'cancelled',
          updatedAt: nowIso
        }
      })
    }

    if (rt.threadId && rt.activeTurn?.goalActive) {
      await this.controlGoal(sessionId, rt.threadId, 'pause', rt.cwd, null)
    }
    const current = rt.activeTurn
    if (current && rt.threadId) {
      if (!current.turnId) {
        current.stopOnStart = true
        return
      }
      try {
        await rt.client.request('turn/interrupt', { threadId: current.threadId ?? rt.threadId, turnId: current.turnId }, 5000)
      } catch (err) {
        if (current === rt.activeTurn) throw err
      }
    }
  }

  public async cancelSubagent(sessionId: string, subagentId: string): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    rt.lastUsedAt = Date.now()
    this.cancelPendingPrompts(rt, id => id === subagentId)
    const child = rt.subagentThreads?.get(subagentId)
    if (!child) return
    this.closeChildThinking(rt, child)
    const activeTurnId = child.activeTurnId
    this.endChildTurn(rt, child)
    if (activeTurnId && rt.client.isAlive) {
      child.stopOnStart = false
      await rt.client
        .request('turn/interrupt', { threadId: subagentId, turnId: activeTurnId }, 5_000)
        .catch(() => undefined)
    } else if (!TERMINAL_SUBAGENT_STATUSES.has(child.status)) {
      child.stopOnStart = true
    }
    child.status = 'cancelled'
    this.emitEvent(rt, {
      type: 'subagent_updated',
      sessionId: rt.sessionId,
      messageId: child.messageId,
      agent: {
        id: child.id,
        source: 'native',
        agentType: 'codex',
        ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
        status: 'cancelled',
        updatedAt: new Date().toISOString()
      }
    })
  }

  public async readSubagentTrace(
    sessionId: string,
    subagentId: string,
    options?: { cwd?: string; isolation?: AgentRuntimeIsolation | null }
  ): Promise<LocalMessageBlock[] | null> {
    const readWithClient = async (client: OrcaCodexConnection): Promise<LocalMessageBlock[] | null> => {
      const res = (await client.request(
        'thread/read',
        { threadId: subagentId, includeTurns: true },
        15_000
      )) as {
        thread?: { turns?: Array<{ items?: Array<Record<string, unknown>> }> }
      } | null
      if (!res?.thread) return null
      const items: Array<Record<string, unknown>> = []
      if (Array.isArray(res.thread.turns) && res.thread.turns.length > 0) {
        for (const t of res.thread.turns) {
          if (Array.isArray(t?.items)) items.push(...t.items)
        }
      } else {
        let cursor: string | null = null
        let pages = 0
        do {
          const page = (await client.request(
            'thread/items/list',
            { threadId: subagentId, cursor, sortDirection: 'asc' },
            10_000
          )) as { data?: Array<{ item?: Record<string, unknown> }>; nextCursor?: string | null } | null
          for (const entry of page?.data ?? []) {
            if (entry?.item && typeof entry.item === 'object') items.push(entry.item)
          }
          cursor = page?.nextCursor ?? null
          pages += 1
        } while (cursor && pages < 20)
      }
      return mapCodexThreadItemsToBlocks(items)
    }

    const rt = this.runtimes.get(sessionId)
    if (rt && !this.ownsRuntime(rt, options?.cwd, options?.isolation)) return null
    if (rt && rt.client.isAlive) {
      rt.lastUsedAt = Date.now()
      try {
        return await readWithClient(rt.client)
      } catch {
        return null
      }
    }

    try {
      const existingClient = await this.getAnyAliveClient(options?.isolation, options?.cwd)
      if (existingClient) {
        return await readWithClient(existingClient)
      }
      if (!options?.cwd) return null
      return await this.withSharedProbeClient(
        options.cwd,
        (probeClient) => readWithClient(probeClient),
        options.isolation
      )
    } catch {
      return null
    }
  }

  public supportsReadOnlyAdditionalDirectories(): boolean {
    return true
  }

  public async respondApproval(
    sessionId: string,
    approvalId: string,
    decision: ApprovalDecision,
    formValues?: ApprovalFormValues
  ): Promise<{ ok: boolean; error?: string }> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return { ok: false, error: tMain('adapter.error.processNotRunning') }
    rt.lastUsedAt = Date.now()
    const pending = rt.pendingApprovals.get(approvalId)
    if (!pending) return { ok: false, error: tMain('adapter.error.approvalExpired') }
    if (rt.employeeLocalOnly) {
      return { ok: false, error: tMain('adapter.error.approvalExpired') }
    }
    let content: ApprovalFormValues | undefined
    if (pending.formFields) {
      // A form always needs an explicit, single submission. A validation error
      // leaves it pending, so that the user can correct the same request.
      if (decision === 'allow_once' || decision === 'accept') {
        const validated = codexFormContent(pending.formFields, formValues)
        if (!validated) return { ok: false, ...uiFailure('submission') }
        content = validated
      } else if (decision !== 'deny' && decision !== 'cancel') {
        return { ok: false, error: tMain('adapter.error.approvalExpired') }
      }
    }
    rt.pendingApprovals.delete(approvalId)

    let mapped: 'accept' | 'acceptForSession' | 'decline' | 'cancel' = 'decline'
    let status: 'approved' | 'denied' = 'denied'
    if (decision === 'allow_always' || decision === 'acceptForSession') {
      mapped = 'acceptForSession'
      status = 'approved'
    } else if (decision === 'allow_once' || decision === 'accept') {
      mapped = 'accept'
      status = 'approved'
    } else if (decision === 'cancel') {
      mapped = 'cancel'
      status = 'denied'
    }

    pending.resolve(mapped, content)
    this.emitEvent(rt, {
      type: 'approval_resolved',
      sessionId,
      ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
      approvalId,
      status,
      chosenOption: decision
    })
    return { ok: true }
  }

  public async respondAskQuestion(
    sessionId: string,
    questionId: string,
    input: RespondAskQuestionInput
  ): Promise<{ ok: boolean; error?: string }> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return { ok: false, error: tMain('adapter.error.processNotRunning') }
    rt.lastUsedAt = Date.now()
    const pending = rt.pendingQuestions.get(questionId)
    if (!pending) return { ok: false, error: tMain('adapter.error.questionExpired') }
    rt.pendingQuestions.delete(questionId)

    if (input.cancelled) {
      pending.resolve({ answers: {} })
      this.emitEvent(rt, {
        type: 'ask_question_resolved',
        sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        questionId,
        status: 'cancelled'
      })
      return { ok: true }
    }

    const chosenOpt = input.optionId
      ? pending.options.find((o) => o.optionId === input.optionId)
      : undefined
    const answerText = input.freeText?.trim() || chosenOpt?.label || input.optionId || ''

    pending.resolve({
      answers: {
        [pending.rawQuestionId]: {
          answers: answerText ? [answerText] : []
        }
      }
    })
    this.emitEvent(rt, {
      type: 'ask_question_resolved',
      sessionId,
      ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
      questionId,
      status: 'answered',
      answerText,
      chosenOptionId: chosenOpt?.optionId ?? input.optionId
    })
    return { ok: true }
  }

  private handleRuntimeProcessExit(
    rt: CodexSessionRuntime,
    info: { code: number | null; stderr: string }
  ): void {
    const { code, stderr } = info
    if (this.runtimes.get(rt.sessionId) === rt) {
      this.runtimes.delete(rt.sessionId)
      if (this.runtimes.size === 0) {
        this.stopIdleSweepTimer()
      }
    }
    for (const [approvalId, pending] of Array.from(rt.pendingApprovals.entries())) {
      rt.pendingApprovals.delete(approvalId)
      pending.dismissSilently()
      try {
        this.emitEvent(rt, {
          type: 'approval_resolved',
          sessionId: rt.sessionId,
          ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
          approvalId,
          status: 'denied',
          chosenOption: 'cancel'
        })
      } catch {
        // ignore callback errors during exit cleanup
      }
    }
    for (const [questionId, pending] of Array.from(rt.pendingQuestions.entries())) {
      rt.pendingQuestions.delete(questionId)
      pending.dismissSilently()
      try {
        this.emitEvent(rt, {
          type: 'ask_question_resolved',
          sessionId: rt.sessionId,
          ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
          questionId,
          status: 'cancelled'
        })
      } catch {
        // ignore callback errors during exit cleanup
      }
    }
    for (const child of Array.from(rt.subagentThreads?.values() ?? [])) {
      if (!isSubagentActive(child)) continue
      this.endChildTurn(rt, child)
      child.stopOnStart = false
      child.closed = true
      child.unsubscribed = true
      child.subscribedViaResume = false
      child.status = code === 0 ? 'interrupted' : 'errored'
      try {
        this.emitEvent(rt, {
          type: 'subagent_updated',
          sessionId: rt.sessionId,
          messageId: child.messageId,
          agent: {
            id: child.id,
            source: 'native',
            agentType: 'codex',
            ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
            status: child.status,
            updatedAt: new Date().toISOString()
          }
        })
      } catch {
        // ignore callback errors during exit cleanup
      }
    }
    rt.subagentThreads?.clear()
    if (rt.activeTurn) {
      const turn = rt.activeTurn
      if (rt.closing) {
        this.finishTurn(rt, turn, true)
        return
      }
      rt.activeTurn = null
      const detail = stderr.trim().slice(-300)
      // Keep provider stderr out of application notices.
      turn.rejectTurn(detail
        ? new Error(tMain('adapter.error.codexExitedWithDetail', { code: code ?? 'null', detail }))
        : uiException('codexExited', code ?? 'null'))
    }
  }

  private routeLeaseNotification(lease: CodexProcessLease, notif: JsonRpcNotification): void {
    const p = (notif.params ?? {}) as Record<string, unknown>
    if (notif.method === 'account/rateLimits/updated') {
      if (this.rateLimitsListener && lease.accountKey === this.resolveAccountKey()) {
        try {
          this.rateLimitsListener(p)
        } catch {
          // Ignore quota listener errors so active turn streaming is unaffected
        }
      }
      return
    }
    const sessions = Array.from(lease.sessions)
    if (sessions.length === 0) return
    if (sessions.length === 1 && !lease.everMultiplexed) {
      this.handleNotification(sessions[0]!, notif)
      return
    }
    if (notif.method === 'thread/started') {
      const thread = p.thread && typeof p.thread === 'object' ? (p.thread as Record<string, unknown>) : null
      const parentId = thread ? parseCodexThreadSpawnSource(thread)?.parentThreadId ?? null : null
      if (!parentId) return
      for (const rt of sessions) {
        if (rt.activeTurn?.threadId === parentId || rt.threadId === parentId || rt.subagentThreads?.has(parentId)) {
          this.handleNotification(rt, notif)
          return
        }
      }
      return
    }
    const notifThreadId = extractCodexPayloadThreadId(p)
    if (notifThreadId) {
      for (const rt of sessions) {
        if (
          rt.activeTurn?.threadId === notifThreadId ||
          rt.threadId === notifThreadId ||
          rt.subagentThreads?.has(notifThreadId)
        ) {
          this.handleNotification(rt, notif)
          return
        }
      }
      return
    }
    if (notif.method === 'serverRequest/resolved' && p.requestId !== undefined && p.requestId !== null) {
      for (const rt of sessions) {
        const hasPending =
          Array.from(rt.pendingApprovals.values()).some(item => item.rpcRequestId === p.requestId) ||
          Array.from(rt.pendingQuestions.values()).some(item => item.rpcRequestId === p.requestId)
        if (hasPending) {
          this.handleNotification(rt, notif)
          return
        }
      }
      return
    }
    const turnId = typeof p.turnId === 'string' && p.turnId ? p.turnId : null
    if (turnId) {
      for (const rt of sessions) {
        if (rt.activeTurn?.turnId === turnId) {
          this.handleNotification(rt, notif)
          return
        }
      }
    }
  }

  private async routeLeaseServerRequest(
    lease: CodexProcessLease,
    req: JsonRpcServerRequest
  ): Promise<unknown> {
    const sessions = Array.from(lease.sessions)
    if (sessions.length === 0) return { decision: 'decline' }
    if (sessions.length === 1 && !lease.everMultiplexed) return this.handleServerRequest(sessions[0]!, req)
    const p = (req.params ?? {}) as Record<string, unknown>
    const reqThreadId = extractCodexPayloadThreadId(p)
    if (reqThreadId) {
      const owner = sessions.find(
        rt =>
          rt.activeTurn?.threadId === reqThreadId ||
          rt.threadId === reqThreadId ||
          rt.subagentThreads?.has(reqThreadId)
      )
      if (owner) return this.handleServerRequest(owner, req)
    }
    if (req.method === 'item/permissions/requestApproval') return { permissions: {} }
    if (req.method === 'item/tool/call') return { success: false, errorMessage: 'Tool execution is disabled' }
    if (req.method === 'item/tool/requestUserInput') return { answers: {} }
    if (req.method === 'mcpServer/elicitation/request') return { action: 'decline' }
    return { decision: 'decline' }
  }

  public async closeSession(sessionId: string): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    rt.closing = true
    this.runtimes.delete(sessionId)
    if (this.runtimes.size === 0) {
      this.stopIdleSweepTimer()
    }
    this.unsubscribeAllChildren(rt)
    this.cancelPendingPrompts(rt)
    const lease = rt.processLease
    if (lease) {
      lease.sessions.delete(rt)
      if (lease.sessions.size > 0) {
        const turn = rt.activeTurn
        if (turn) {
          if (turn.turnId && (turn.threadId ?? rt.threadId) && lease.client.isAlive) {
            void lease.client
              .request('turn/interrupt', { threadId: turn.threadId ?? rt.threadId, turnId: turn.turnId }, 5_000)
              .catch(() => undefined)
          }
          this.finishTurn(rt, turn, true)
        }
        return
      }
      if (this.processLeases.get(lease.key) === lease) {
        this.processLeases.delete(lease.key)
      }
    }
    await rt.client.dispose()
    if (rt.activeTurn) {
      this.finishTurn(rt, rt.activeTurn, true)
    }
  }

  public async closeIdleRuntimes(): Promise<void> {
    this.cachedCatalog = null
    this.catalogAccountKey = undefined
    this.pendingTurnCatalog = undefined
    const idleIds: string[] = []
    for (const [sessionId, rt] of Array.from(this.runtimes.entries())) {
      if (this.isRuntimeIdle(rt)) {
        idleIds.push(sessionId)
      }
    }
    const probes = Array.from(this.inFlightProbes.values())
    this.inFlightProbes.clear()
    await Promise.allSettled([
      ...idleIds.map((id) => this.closeSession(id)),
      ...probes.map(async (entry) => {
        const client = entry.client ?? (await entry.clientPromise.catch(() => null))
        entry.client = null
        if (client) {
          await client.dispose().catch(() => undefined)
        }
      })
    ])
  }

  public async disposeAll(): Promise<void> {
    this.stopIdleSweepTimer()
    const probes = Array.from(this.inFlightProbes.values())
    this.inFlightProbes.clear()
    const ids = Array.from(this.runtimes.keys())
    await Promise.allSettled([
      ...ids.map((id) => this.closeSession(id)),
      ...probes.map(async (entry) => {
        const client = entry.client ?? (await entry.clientPromise.catch(() => null))
        entry.client = null
        if (client) {
          await client.dispose().catch(() => undefined)
        }
      })
    ])
    const leftoverLeases = Array.from(this.processLeases.values())
    this.processLeases.clear()
    await Promise.allSettled(leftoverLeases.map((lease) => lease.client.dispose().catch(() => undefined)))
  }

  private async ensureRuntime(params: AgentSendTurnParams): Promise<CodexSessionRuntime> {
    const bin = this.resolveBinary()
    const extraEnv = this.resolveExtraEnv()
    const codexHomeDir = this.resolveCodexHomeDir(params.runtimeIsolation, {
      allowPersonal: params.knowledgeMcp?.allowPersonal
    })
    if (extraEnv.CODEX_HOME !== codexHomeDir) throw uiException('resend')
    const accountKey = this.resolveAccountKey()
    const desiredEnvFp = await envFingerprintOf(bin, extraEnv, codexHomeDir, accountKey)
    const continuation = threadContinuation(params)
    if (continuation) params.signal?.throwIfAborted()
    const grantFingerprint = runtimeFingerprintOf(
      params.mcpEnv,
      desiredEnvFp,
      params.browserMcp,
      params.workbenchMcp,
      params.knowledgeMcp,
      params.subagentMcp,
      params.computerMcp
    )
    const desiredFp = JSON.stringify([grantFingerprint, params.additionalDirectories ?? [], params.writableAdditionalDirectories,
      Boolean(params.meetingImages), params.allowNativeMemories ?? false, continuation?.signature,
      params.libraryDisabledNames, params.libraryDisabledPaths])
    const library = automaticSkills(params.librarySkills ?? [])
    const rootsKey = library.length ? JSON.stringify(library.map(s => [s.path, s.revision])) : undefined
    const processLeaseKey = JSON.stringify([
      grantFingerprint,
      params.cwd,
      Boolean(params.employeeLocalOnly),
      Boolean(params.meetingImages),
      params.allowNativeMemories ?? false,
      rootsKey ?? null
    ])
    if (this.resolveAccountKey() !== accountKey || this.resolveExtraEnv().CODEX_HOME !== codexHomeDir) {
      throw uiException('resend')
    }
    const existing = this.runtimes.get(params.sessionId)
    const leaseRootsCompatible =
      !existing?.processLease ||
      existing.processLease.sessions.size <= 1 ||
      existing.processLease.rootsKey === rootsKey
    const detachLeaseIfRootsChanged = (rt: CodexSessionRuntime) => {
      if (rt.processLease && rt.processLease.rootsKey !== rootsKey) {
        if (this.processLeases.get(rt.processLease.key) === rt.processLease) {
          this.processLeases.delete(rt.processLease.key)
        }
        rt.processLease.rootsKey = rootsKey
      }
    }
    // Reuse a warm extraction process only with the same account, mounts and MCP grants.
    if (
      params.preserveWarmSessionMode &&
      existing && existing.runtimeFingerprint === desiredFp &&
      leaseRootsCompatible &&
      !existing.employeeLocalOnly && !params.employeeLocalOnly &&
      existing.client.isAlive &&
      existing.cwd === params.cwd &&
      existing.threadId &&
      (!params.externalThreadId || existing.threadId === params.externalThreadId)
    ) {
      detachLeaseIfRootsChanged(existing)
      existing.hasKnowledgeMcp = existing.hasKnowledgeMcp || Boolean(params.knowledgeMcp || params.mcpEnv)
      existing.hasIIParkMcp = existing.hasIIParkMcp || Boolean(params.mcpEnv)
      existing.hasBrowserMcp = existing.hasBrowserMcp || Boolean(params.browserMcp)
      existing.hasComputerMcp = existing.hasComputerMcp || Boolean(params.computerMcp)
      existing.hasWorkbenchMcp = existing.hasWorkbenchMcp || Boolean(params.workbenchMcp)
      existing.hasSubagentMcp = existing.hasSubagentMcp || Boolean(params.subagentMcp)
      existing.lastUsedAt = Date.now()
      return existing
    }
    // A warm thread keeps its original configuration until it is resumed.
    if (
      existing &&
      existing.client.isAlive &&
      existing.cwd === params.cwd &&
      existing.employeeLocalOnly === Boolean(params.employeeLocalOnly) &&
      existing.allowNativeMemories === (params.allowNativeMemories ?? false) &&
      existing.runtimeFingerprint === desiredFp &&
      leaseRootsCompatible
    ) {
      detachLeaseIfRootsChanged(existing)
      existing.hasKnowledgeMcp = Boolean(params.knowledgeMcp || params.mcpEnv)
      existing.hasIIParkMcp = Boolean(params.mcpEnv)
      existing.hasBrowserMcp = Boolean(params.browserMcp)
      existing.hasComputerMcp = Boolean(params.computerMcp)
      existing.hasWorkbenchMcp = Boolean(params.workbenchMcp)
      existing.hasSubagentMcp = Boolean(params.subagentMcp)
      existing.lastUsedAt = Date.now()
      return existing
    }

    if (existing) {
      if (!this.isRuntimeIdle(existing)) throw uiException('turnInProgress')
      await this.closeSession(params.sessionId)
    }

    const inMemoryThread = Boolean(continuation)
    if (inMemoryThread) params.signal?.throwIfAborted()
    await this.evictOverflowIdleRuntimes(params.sessionId, inMemoryThread)

    // Multiplex sessions with identical account/CODEX_HOME/env/MCP/cwd/isolation onto a
    // shared codex app-server lease (ORCA_CODEX_SHARED_LEASE-style), isolating all notifications
    // and server requests strictly by threadId.
    const existingLease = this.processLeases.get(processLeaseKey)
    if (
      existingLease &&
      existingLease.client.isAlive &&
      existingLease.sessions.size < Math.max(this.maxRuntimes, this.maxInMemoryRuntimes)
    ) {
      params.signal?.throwIfAborted()
      if (this.resolveAccountKey() !== accountKey || this.resolveExtraEnv().CODEX_HOME !== codexHomeDir) {
        throw uiException('resend')
      }
      const rt: CodexSessionRuntime = {
        sessionId: params.sessionId,
        processLease: existingLease,
        inMemoryThread,
        client: existingLease.client,
        codexHomeDir,
        threadId: null,
        threadModel: null,
        cwd: params.cwd,
        permissionMode: params.permissionMode,
        modelId: params.modelId,
        reasoningEffort: params.reasoningEffort,
        serviceTier: params.serviceTier,
        runtimeFingerprint: desiredFp,
        grantFingerprint,
        employeeLocalOnly: Boolean(params.employeeLocalOnly),
        allowNativeMemories: params.allowNativeMemories ?? false,
        hasKnowledgeMcp: Boolean(params.knowledgeMcp || params.mcpEnv),
        hasIIParkMcp: Boolean(params.mcpEnv),
        hasBrowserMcp: Boolean(params.browserMcp),
        hasComputerMcp: Boolean(params.computerMcp),
        hasWorkbenchMcp: Boolean(params.workbenchMcp),
        hasSubagentMcp: Boolean(params.subagentMcp),
        officeChat: Boolean(params.subagentMcp?.officeChat),
        accountKey,
        envFingerprint: desiredEnvFp,
        lastUsedAt: Date.now(),
        initializing: true,
        onEvent:
          !params.knowledgeExtractionOnly && !params.declineAllApprovals
            ? params.callbacks.onEvent
            : undefined,
        activeTurn: null,
        pendingApprovals: new Map(),
        pendingQuestions: new Map(),
        deniedForkThreadIds: new Set(),
        subagentThreads: new Map()
      }
      existingLease.sessions.add(rt)
      if (existingLease.sessions.size > 1) {
        existingLease.everMultiplexed = true
      }
      this.runtimes.set(params.sessionId, rt)
      this.ensureIdleSweepTimer()
      try {
        await existingLease.initPromise
        params.signal?.throwIfAborted()
        rt.initializing = false
        rt.lastUsedAt = Date.now()
        return rt
      } catch (err) {
        if (this.runtimes.get(params.sessionId) === rt) await this.closeSession(params.sessionId)
        throw err
      }
    }


    const args = appServerArgs(codexHomeDir, params.allowNativeMemories)
    if (params.meetingImages) {
      args.push('-c', 'features.shell_tool=false', '-c', 'features.view_image=false')
    }
    if (params.employeeLocalOnly) {
      args.push(
        '-c', 'features.apps=false', '-c', 'features.plugins=false',
        '-c', 'features.hooks=false', '-c', 'features.multi_agent=false',
        '-c', 'web_search="disabled"', '-c', 'sandbox_workspace_write.network_access=false'
      )
    }
    // Option A 3-MCP split: `iipark_memory` + `iipark_skill` (via Desktop localhost router when available,
    // or server `/mcp/memory` + `/mcp/skill` fallback) + `iipark_board` (`/mcp/board`).
    // Never set blanket `default_tools_approval_mode="approve"` on MCP servers:
    // selective auto-approval happens in `handleServerRequest` so normal turns stay silent
    // while `knowledgeExtractionOnly` pre-compact turns & destructive actions are hard-guarded!
    if (params.knowledgeMcp) {
      args.push(
        '-c',
        `mcp_servers.iipark_memory.url=${JSON.stringify(params.knowledgeMcp.memoryMcpUrl)}`,
        '-c',
        'mcp_servers.iipark_memory.bearer_token_env_var="IIPARK_MEMORY_TOKEN"',
        '-c',
        `mcp_servers.iipark_skill.url=${JSON.stringify(params.knowledgeMcp.skillMcpUrl)}`,
        '-c',
        'mcp_servers.iipark_skill.bearer_token_env_var="IIPARK_SKILL_TOKEN"'
      )
    } else if (params.mcpEnv) {
      args.push(
        '-c',
        `mcp_servers.iipark_memory.url=${JSON.stringify(deriveServerKnowledgeMcpUrl(params.mcpEnv.IIPARK_MCP_URL, 'memory'))}`,
        '-c',
        'mcp_servers.iipark_memory.bearer_token_env_var="IIPARK_MCP_TOKEN"',
        '-c',
        `mcp_servers.iipark_skill.url=${JSON.stringify(deriveServerKnowledgeMcpUrl(params.mcpEnv.IIPARK_MCP_URL, 'skill'))}`,
        '-c',
        'mcp_servers.iipark_skill.bearer_token_env_var="IIPARK_MCP_TOKEN"'
      )
    }
    if (params.mcpEnv) {
      args.push(
        '-c',
        `mcp_servers.iipark_board.url=${JSON.stringify(deriveBoardMcpUrl(params.mcpEnv.IIPARK_MCP_URL))}`,
        '-c',
        'mcp_servers.iipark_board.bearer_token_env_var="IIPARK_MCP_TOKEN"'
      )
    }
    if (params.browserMcp) {
      args.push(
        '-c',
        `mcp_servers.iipark_browser.url=${JSON.stringify(params.browserMcp.mcpUrl)}`,
        '-c',
        'mcp_servers.iipark_browser.bearer_token_env_var="IIPARK_BROWSER_TOKEN"'
      )
    }
    if (params.computerMcp) {
      args.push(
        '-c',
        `mcp_servers.iipark_computer.url=${JSON.stringify(params.computerMcp.mcpUrl)}`,
        '-c',
        'mcp_servers.iipark_computer.bearer_token_env_var="IIPARK_COMPUTER_TOKEN"',
        '-c',
        'mcp_servers.iipark_computer.tool_timeout_sec=150'
      )
    }
    if (params.workbenchMcp) {
      args.push(
        '-c',
        `mcp_servers.iipark_workbench.url=${JSON.stringify(params.workbenchMcp.mcpUrl)}`,
        '-c',
        'mcp_servers.iipark_workbench.bearer_token_env_var="IIPARK_WORKBENCH_TOKEN"'
      )
    }
    if (params.subagentMcp) {
      const server = params.subagentMcp.officeChat ? 'iipark_office' : 'iipark_subagent'
      args.push(
        '-c',
        `mcp_servers.${server}.url=${JSON.stringify(params.subagentMcp.mcpUrl)}`,
        '-c',
        `mcp_servers.${server}.bearer_token_env_var="IIPARK_SUBAGENT_TOKEN"`,
        '-c',
        `mcp_servers.${server}.tool_timeout_sec=360`
      )
    }

    // Keep CODEX_HOME, IIPARK_MEMORY_*, IIPARK_SKILL_*, IIPARK_MCP_*, IIPARK_BROWSER_*, IIPARK_WORKBENCH_*, and IIPARK_SUBAGENT_* authoritative
    const env: NodeJS.ProcessEnv = {
      ...extraEnv,
      CODEX_HOME: codexHomeDir,
      ...(params.knowledgeMcp
        ? {
            IIPARK_MEMORY_TOKEN: params.knowledgeMcp.token,
            IIPARK_SKILL_TOKEN: params.knowledgeMcp.token
          }
        : {}),
      ...(params.mcpEnv
        ? {
            IIPARK_MCP_URL: params.mcpEnv.IIPARK_MCP_URL,
            IIPARK_MCP_TOKEN: params.mcpEnv.IIPARK_MCP_TOKEN
          }
        : {}),
      ...(params.browserMcp
        ? {
            IIPARK_BROWSER_URL: params.browserMcp.baseUrl,
            IIPARK_BROWSER_TOKEN: params.browserMcp.token
          }
        : {}),
      ...(params.computerMcp
        ? {
            IIPARK_COMPUTER_URL: params.computerMcp.baseUrl,
            IIPARK_COMPUTER_TOKEN: params.computerMcp.token,
            ...(params.computerMcp.sessionId
              ? { IIPARK_COMPUTER_SESSION_ID: params.computerMcp.sessionId }
              : {})
          }
        : {}),
      ...(params.workbenchMcp
        ? {
            IIPARK_WORKBENCH_URL: params.workbenchMcp.baseUrl,
            IIPARK_WORKBENCH_TOKEN: params.workbenchMcp.token
          }
        : {}),
      ...(params.subagentMcp
        ? {
            IIPARK_SUBAGENT_TOKEN: params.subagentMcp.token
          }
        : {})
    }
    if (params.employeeLocalOnly) {
      for (const key of Object.keys(env)) {
        if (key.startsWith('IIPARK_')) delete env[key]
      }
    }
    for (const rawBinDir of [params.browserMcp?.binDir, params.computerMcp?.binDir]) {
      const binDir = rawBinDir?.trim()
      if (!binDir) continue
      const currentPath = env.PATH ?? ''
      const segments = currentPath
        .split(path.delimiter)
        .filter((s) => s.length > 0 && s !== binDir)
      env.PATH = [binDir, ...segments].join(path.delimiter)
    }

    params.signal?.throwIfAborted()
    let leaseRef: CodexProcessLease | null = null
    if (this.resolveAccountKey() !== accountKey || this.resolveExtraEnv().CODEX_HOME !== codexHomeDir) {
      throw uiException('resend')
    }
    const client = new OrcaCodexConnection({
      command: bin,
      args,
      cwd: params.cwd,
      env: childEnvironment(env, 'codex', true),
      onNotification: (notif) => {
        if (leaseRef) this.routeLeaseNotification(leaseRef, notif)
      },
      onRequest: async (req) => {
        if (!leaseRef) return { decision: 'decline' }
        return this.routeLeaseServerRequest(leaseRef, req)
      },
      onExit: (info) => {
        if (!leaseRef) return
        if (this.processLeases.get(leaseRef.key) === leaseRef) {
          this.processLeases.delete(leaseRef.key)
        }
        const attached = Array.from(leaseRef.sessions)
        leaseRef.sessions.clear()
        for (const rt of attached) {
          this.handleRuntimeProcessExit(rt, info)
        }
      }
    })

    const initPromise = initializeCodexAppServerConnection(client, 20_000)
    initPromise.catch(() => undefined)
    const lease: CodexProcessLease = {
      key: processLeaseKey,
      client,
      initPromise,
      rootsKey,
      accountKey,
      sessions: new Set(),
      everMultiplexed: false
    }
    leaseRef = lease
    this.processLeases.set(processLeaseKey, lease)

    const rt: CodexSessionRuntime = {
      sessionId: params.sessionId,
      processLease: lease,
      inMemoryThread,
      client,
      codexHomeDir,
      threadId: null,
      threadModel: null,
      cwd: params.cwd,
      permissionMode: params.permissionMode,
      modelId: params.modelId,
      reasoningEffort: params.reasoningEffort,
      serviceTier: params.serviceTier,
      runtimeFingerprint: desiredFp,
      grantFingerprint,
      employeeLocalOnly: Boolean(params.employeeLocalOnly),
      allowNativeMemories: params.allowNativeMemories ?? false,
      hasKnowledgeMcp: Boolean(params.knowledgeMcp || params.mcpEnv),
      hasIIParkMcp: Boolean(params.mcpEnv),
      hasBrowserMcp: Boolean(params.browserMcp),
      hasComputerMcp: Boolean(params.computerMcp),
      hasWorkbenchMcp: Boolean(params.workbenchMcp),
      hasSubagentMcp: Boolean(params.subagentMcp),
      officeChat: Boolean(params.subagentMcp?.officeChat),
      accountKey,
      envFingerprint: desiredEnvFp,
      lastUsedAt: Date.now(),
      initializing: true,
      onEvent:
        !params.knowledgeExtractionOnly && !params.declineAllApprovals
          ? params.callbacks.onEvent
          : undefined,
      activeTurn: null,
      pendingApprovals: new Map(),
      pendingQuestions: new Map(),
      deniedForkThreadIds: new Set(),
      subagentThreads: new Map()
    }
    lease.sessions.add(rt)
    this.runtimes.set(params.sessionId, rt)
    this.ensureIdleSweepTimer()

    try {
      await initPromise
      rt.initializing = false
      rt.lastUsedAt = Date.now()
      return rt
    } catch (err) {
      // A cancelled session may already have been reopened on another client.
      if (this.processLeases.get(processLeaseKey) === lease) {
        this.processLeases.delete(processLeaseKey)
      }
      if (this.runtimes.get(params.sessionId) === rt) await this.closeSession(params.sessionId)
      throw err
    }
  }

  private async ensureThread(
    rt: CodexSessionRuntime,
    params: AgentSendTurnParams
  ): Promise<string> {
    if (params.resetThread) {
      this.unsubscribeAllChildren(rt)
      rt.threadId = null
      rt.threadModel = null
      rt.appliedEffort = undefined
      rt.appliedEffortModel = undefined
    } else if (params.externalThreadId && rt.threadId && rt.threadId !== params.externalThreadId) {
      // Switching to a different cached thread on the same warm runtime (e.g. utility LRU switch)
      this.unsubscribeAllChildren(rt)
      rt.threadId = null
      rt.threadModel = null
      rt.appliedEffort = undefined
      rt.appliedEffortModel = undefined
    }
    if (rt.threadId) return rt.threadId
    rt.libraryCatalog = undefined
    rt.usageTotal = null

    const approvalPolicy = params.permissionMode === 'full_auto' ? 'never' : 'on-request'
    const sandbox = resolveCodexSandboxMode(params.permissionMode, params.sandboxOverride)
    const configObj: Record<string, unknown> = {
      ...nativeMemoryConfig(rt.allowNativeMemories)
    }
    // Codex also discovers a checkout's own skills outside the extra roots. Apply its
    // per-path setting to this thread only, preserving all unrelated account settings.
    const disabled = new Set(params.libraryDisabledPaths ?? [])
    if (params.libraryDisabledNames?.length) {
      const rows = codexSkillRows(await this.listSkills(rt.client, params.cwd), params.cwd)
      for (const row of rows) {
        if (params.libraryDisabledNames.includes(row.slug)) disabled.add(row.path)
      }
    }
    if (disabled.size) {
      const effective = await rt.client.request<{ config?: { skills?: { config?: { path?: string }[] } } }>(
        'config/read', { cwd: params.cwd }, 10_000
      )
      const existing = effective.config?.skills?.config ?? []
      configObj['skills.config'] = [
        ...existing.filter(item => !item.path || !disabled.has(item.path)),
        ...Array.from(disabled, path => ({ path, enabled: false }))
      ]
    }
    if (params.employeeLocalOnly) {
      // Empty config tables merge with user/project settings. Disable each server
      // before thread/start or thread/resume can launch it, leaving account settings intact.
      const effective = await rt.client.request<{ config?: { mcp_servers?: unknown } }>(
        'config/read', { cwd: params.cwd }, 10_000
      )
      params.signal?.throwIfAborted()
      const servers = effective?.config?.mcp_servers
      if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw employeeMcpError()
      configObj.mcp_servers = Object.fromEntries(Object.keys(servers).map(name => [name, { enabled: false }]))
    }
    if (params.mcpEnv) {
      configObj['shell_environment_policy.set.IIPARK_MCP_URL'] = params.mcpEnv.IIPARK_MCP_URL
      configObj['shell_environment_policy.set.IIPARK_MCP_TOKEN'] = params.mcpEnv.IIPARK_MCP_TOKEN
    }
    if (params.browserMcp) {
      configObj['shell_environment_policy.set.IIPARK_BROWSER_URL'] = params.browserMcp.baseUrl
      configObj['shell_environment_policy.set.IIPARK_BROWSER_TOKEN'] = params.browserMcp.token
    }
    if (params.computerMcp) {
      configObj['shell_environment_policy.set.IIPARK_COMPUTER_URL'] = params.computerMcp.baseUrl
      if (params.computerMcp.sessionId) {
        configObj['shell_environment_policy.set.IIPARK_COMPUTER_SESSION_ID'] =
          params.computerMcp.sessionId
      }
      // Omit IIPARK_COMPUTER_TOKEN from shell_environment_policy in read-only sandbox turns
      // (plan mode / read-only utility sessions) so shell commands cannot invoke the REST API directly.
      if (sandbox !== 'read-only') {
        configObj['shell_environment_policy.set.IIPARK_COMPUTER_TOKEN'] = params.computerMcp.token
      }
    }
    if (params.workbenchMcp) {
      configObj['shell_environment_policy.set.IIPARK_WORKBENCH_URL'] = params.workbenchMcp.baseUrl
      configObj['shell_environment_policy.set.IIPARK_WORKBENCH_TOKEN'] = params.workbenchMcp.token
    }
    // Intentionally omit IIPARK_SUBAGENT_TOKEN from shell_environment_policy so shell commands cannot spoof iipark_subagent MCP calls.
    const initialEffort =
      params.reasoningEffort ??
      (rt.appliedEffort !== undefined
        ? rt.appliedEffort
        : (rt.reasoningEffort ?? this.cachedUnpinnedEffort(rt, params.modelId)))
    // On cold thread/resume with unpinned reasoningEffort (null), omit config.model_reasoning_effort
    // so Codex preserves and reports its own persisted rollout effort (falling back to catalog default
    // only when resumed.reasoningEffort is null).
    const resumeConfigObj: Record<string, unknown> = { ...configObj }
    if (params.reasoningEffort) {
      resumeConfigObj.model_reasoning_effort = params.reasoningEffort
    }
    const resumeConfig = Object.keys(resumeConfigObj).length > 0 ? resumeConfigObj : undefined

    const startConfigObj: Record<string, unknown> = { ...configObj }
    if (initialEffort) {
      startConfigObj.model_reasoning_effort = initialEffort
    }
    const config = Object.keys(startConfigObj).length > 0 ? startConfigObj : undefined
    // runtimeWorkspaceRoots replaces the entire list; an explicitly cleared
    // list must also drop roots retained by an earlier thread/resume.
    const roots = params.additionalDirectories
      ? { runtimeWorkspaceRoots: [params.cwd, ...params.additionalDirectories] }
      : {}

    const developerInstructions =
      params.systemContext?.trim() || params.fallbackSystemContext?.trim() || undefined
    if (params.externalThreadId) {
      try {
        const resumed = (await rt.client.request(
          'thread/resume',
          {
            threadId: params.externalThreadId,
            cwd: params.cwd,
            ...roots,
            approvalPolicy,
            sandbox,
            excludeTurns: true,
            // Preserve persisted Turn-1 developerInstructions on thread/resume to protect KV prefix cache;
            // SOUL/MEMORY and secretaryNotes updates are delivered as turn deltas.
            ...(params.modelId ? { model: params.modelId } : {}),
            ...(resumeConfig ? { config: resumeConfig } : {})
          },
          20_000
        )) as { thread?: { id?: string }; model?: string; reasoningEffort?: string | null } | null
        const id = resumed?.thread?.id || params.externalThreadId
        rt.threadId = id
        if (typeof resumed?.model === 'string' && resumed.model.trim()) {
          rt.threadModel = resumed.model.trim()
        }
        const resumedEffort =
          typeof resumed?.reasoningEffort === 'string' && VALID_EFFORTS.has(resumed.reasoningEffort as ReasoningEffort)
            ? (resumed.reasoningEffort as ReasoningEffort)
            : null
        const lockedEffort = params.reasoningEffort ?? resumedEffort ?? initialEffort
        if (lockedEffort) {
          rt.appliedEffort = lockedEffort
          rt.appliedEffortModel = params.modelId ?? rt.threadModel ?? null
        }
        params.callbacks.onExternalThreadId(id)
        return id
      } catch (err) {
        if (params.failOnResumeMiss) {
          throw new ThreadResumeMissError(
            params.externalThreadId,
            `Failed to resume Codex thread ${params.externalThreadId}: ${err instanceof Error ? err.message : String(err)}`
          )
        }
        // Fallback transparently to thread/start if rollout missing or archived
      }
    }

    const isolated = isolatedSession(params) || params.namingOnly
    const started = (await rt.client.request(
      'thread/start',
      {
        cwd: params.cwd,
        ...roots,
        threadSource: 'user',
        approvalPolicy,
        sandbox,
        ...(params.officeTurnTools ? {
          dynamicTools: params.officeTurnTools.map(({ name, description, inputSchema }) =>
            ({ type: 'function', name, description, inputSchema, deferLoading: false }))
        } : {}),
        ...(isolated ? {
          // Strict dynamic-only mode removes the native image tool as well.
          ephemeral: true, isolatedDynamicTools: !params.meetingImages,
          environments: [], selectedCapabilityRoots: [],
          baseInstructions: params.namingOnly ? 'Name this conversation.' : params.officeTurnTools
            ? (params.meetingImages
                ? 'Use only the supplied meeting context and meeting actions. Write public speech naturally. Native image generation is allowed.'
                : 'Use only the supplied context and allowed turn tools.')
            : 'You are a text-only participant in IIPark. Use only the supplied context and return the requested JSON.'
        } : {}),
        ...(params.modelId ? { model: params.modelId } : {}),
        ...(params.serviceTier === 'priority' ? { serviceTier: this.resolveFastTier(params.modelId) } : {}),
        ...(developerInstructions ? { developerInstructions } : {}),
        ...(config ? { config } : {})
      },
      20_000
    )) as { thread?: { id?: string; ephemeral?: boolean }; isolatedDynamicTools?: boolean; model?: string } | null

    const id = started?.thread?.id
    if (!id) throw uiException('codexNoThreadId')
    if (isolated && (!started.thread?.ephemeral || (!params.meetingImages && !started.isolatedDynamicTools))) {
      throw uiException('codexIsolation')
    }
    rt.threadId = id
    rt.usageTotal = { inputTokens: 0, outputTokens: 0, cachedTokens: 0, reasoningTokens: 0, totalTokens: 0 }
    if (typeof started?.model === 'string' && started.model.trim()) {
      rt.threadModel = started.model.trim()
    }
    params.callbacks.onExternalThreadId(id)
    return id
  }

  private emitEvent(rt: CodexSessionRuntime, event: AgentStreamEvent): void {
    const emitter = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    emitter?.(event)
  }

  private canTrackSubagents(rt: CodexSessionRuntime): ActiveTurnState | null {
    const turn = rt.activeTurn
    if (
      !turn ||
      !turn.threadId ||
      turn.declineAllApprovals ||
      turn.knowledgeExtractionOnly ||
      turn.compaction
    ) {
      return null
    }
    return turn
  }

  private registerSubagentThread(
    rt: CodexSessionRuntime,
    turn: ActiveTurnState,
    childId: string,
    patch: {
      parentSubagentId?: string | null
      title?: string | null
      description?: string | null
      role?: string | null
      model?: string | null
      cwd?: string | null
      status?: string
      sawLiveLifecycle?: boolean
      allowCrossTurnRebind?: boolean
      spawnedHere?: boolean
    }
  ): CodexSubagentState | null {
    const trimmed = childId.trim()
    if (!trimmed || trimmed === turn.threadId || rt.deniedForkThreadIds?.has(trimmed)) return null
    const subagentThreads = (rt.subagentThreads ??= new Map())
    const cleanTitle = sanitizeCodexSubagentText(patch.title) ?? null
    const cleanDescription = sanitizeCodexSubagentText(patch.description) ?? null
    const nowMs = Date.now()
    let state = subagentThreads.get(trimmed)
    if (!state) {
      state = {
        counter: new CodexThreadUsage(Boolean(patch.spawnedHere)),
        onImage: turn.callbacks.onImage,
        id: trimmed,
        parentSubagentId: patch.parentSubagentId ?? null,
        messageId: turn.messageId,
        activeTurnId: null,
        title: cleanTitle,
        description: cleanDescription,
        role: patch.role ?? null,
        model: patch.model ?? null,
        cwd: patch.cwd ?? null,
        status: patch.status ?? 'pendingInit',
        subscribedViaResume: false,
        sawLiveLifecycle: Boolean(patch.sawLiveLifecycle),
        lastActivityAt: nowMs,
        activeThinkingId: null,
        activeTextId: null,
        emittedThinkingItems: new Set(),
        emittedTextItems: new Set(),
        startedToolItems: new Set(),
        commentaryTextItems: new Set()
      }
      subagentThreads.set(trimmed, state)
    } else {
      state.lastActivityAt = nowMs
      if (
        state.messageId !== turn.messageId &&
        (!TERMINAL_SUBAGENT_STATUSES.has(state.status) || patch.allowCrossTurnRebind)
      ) {
        state.messageId = turn.messageId
        state.onImage = turn.callbacks.onImage
        state.lastAnswer = undefined
        state.activeThinkingId = null
        state.activeTextId = null
        state.emittedThinkingItems.clear()
        state.emittedTextItems.clear()
        state.startedToolItems.clear()
        state.commentaryTextItems.clear()
        if (patch.status && !TERMINAL_SUBAGENT_STATUSES.has(patch.status)) {
          state.stopOnStart = false
          state.closed = false
          state.unsubscribed = false
        }
      }
      // Never overwrite an already-registered child's parentSubagentId (prevents sibling reparenting).
      if (cleanTitle) state.title = cleanTitle
      if (cleanDescription) state.description = cleanDescription
      if (patch.role) state.role = patch.role
      if (patch.model) state.model = patch.model
      if (patch.cwd) state.cwd = patch.cwd
      if (patch.status && !(state.stopOnStart && !TERMINAL_SUBAGENT_STATUSES.has(patch.status))) {
        state.status = patch.status
      }
      if (patch.sawLiveLifecycle) state.sawLiveLifecycle = true
    }
    return state
  }

  private ensureChildSubscribed(rt: CodexSessionRuntime, child: CodexSubagentState): void {
    if (child.subscribedViaResume || child.sawLiveLifecycle || !rt.client.isAlive) return
    child.subscribedViaResume = true
    child.closed = false
    child.unsubscribed = false
    void rt.client
      .request('thread/resume', { threadId: child.id, excludeTurns: true }, 10_000)
      .then((res) => {
        const obj = res as { thread?: Record<string, unknown>; model?: string } | null
        const thread = obj?.thread
        if (!thread || !rt.subagentThreads?.has(child.id)) return
        const title =
          sanitizeCodexSubagentText(thread.name) ??
          sanitizeCodexSubagentText(thread.agentNickname) ??
          null
        const role =
          typeof thread.agentRole === 'string' && thread.agentRole.trim()
            ? thread.agentRole.trim()
            : null
        const model =
          (typeof obj?.model === 'string' && obj.model.trim()) ||
          (typeof thread.model === 'string' && thread.model.trim()) ||
          null
        const cwd =
          typeof thread.cwd === 'string' && thread.cwd.trim() ? thread.cwd.trim() : null
        let changed = false
        if (title && !child.title) {
          child.title = title
          changed = true
        }
        if (role && !child.role) {
          child.role = role
          changed = true
        }
        if (model && model !== child.model) {
          child.model = model
          changed = true
        }
        if (cwd && !child.cwd) {
          child.cwd = cwd
          changed = true
        }
        if (changed) {
          this.emitEvent(rt, {
            type: 'subagent_updated',
            sessionId: rt.sessionId,
            messageId: child.messageId,
            agent: {
              id: child.id,
              source: 'native',
              agentType: 'codex',
              ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
              ...(child.title ? { title: child.title } : {}),
              ...(child.role ? { role: child.role } : {}),
              ...(child.model ? { model: child.model } : {}),
              ...(child.cwd ? { cwd: child.cwd } : {}),
              updatedAt: new Date().toISOString()
            }
          })
        }
      })
      .catch(() => {
        child.subscribedViaResume = false
      })
  }

  private unsubscribeChildThread(rt: CodexSessionRuntime, child: CodexSubagentState): void {
    if (
      child.unsubscribed ||
      child.closed ||
      child.status === 'shutdown' ||
      child.status === 'notFound'
    ) {
      child.subscribedViaResume = false
      return
    }
    child.unsubscribed = true
    child.subscribedViaResume = false
    if (!rt.client.isAlive) return
    void rt.client
      .request('thread/unsubscribe', { threadId: child.id }, 5_000)
      .catch(() => undefined)
  }

  private unsubscribeAllChildren(rt: CodexSessionRuntime): void {
    if (!rt.subagentThreads) return
    for (const child of rt.subagentThreads.values()) {
      this.endChildTurn(rt, child)
      this.unsubscribeChildThread(rt, child)
    }
    rt.subagentThreads.clear()
  }

  private closeChildThinking(rt: CodexSessionRuntime, child: CodexSubagentState): void {
    if (!child.activeThinkingId) return
    const blockId = child.activeThinkingId
    child.activeThinkingId = null
    this.emitEvent(rt, {
      type: 'thinking_completed',
      sessionId: rt.sessionId,
      messageId: child.messageId,
      subagentId: child.id,
      blockId
    })
  }

  private handleServerRequestResolved(
    rt: CodexSessionRuntime,
    threadId: string | null,
    requestId: unknown
  ): void {
    const reqKey = String(requestId)
    let matched = false
    for (const [approvalId, pending] of Array.from(rt.pendingApprovals.entries())) {
      if (pending.rpcRequestId === undefined || String(pending.rpcRequestId) !== reqKey) continue
      if (threadId && pending.threadId && pending.threadId !== threadId) continue
      matched = true
      rt.pendingApprovals.delete(approvalId)
      pending.dismissSilently()
      this.emitEvent(rt, {
        type: 'approval_resolved',
        sessionId: rt.sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        approvalId,
        status: 'denied',
        chosenOption: 'cancel'
      })
    }
    for (const [questionId, pending] of Array.from(rt.pendingQuestions.entries())) {
      if (pending.rpcRequestId === undefined || String(pending.rpcRequestId) !== reqKey) continue
      if (threadId && pending.threadId && pending.threadId !== threadId) continue
      matched = true
      rt.pendingQuestions.delete(questionId)
      pending.dismissSilently()
      this.emitEvent(rt, {
        type: 'ask_question_resolved',
        sessionId: rt.sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        questionId,
        status: 'cancelled'
      })
    }
    if (matched) {
      rt.lastUsedAt = Date.now()
    }
  }

  private resolveCollabTargetLabel(
    rt: CodexSessionRuntime,
    id: string,
    stateEntry?: Record<string, unknown>,
    singleTargetItem?: Record<string, unknown> | null
  ): string {
    const child = rt.subagentThreads?.get(id)
    const candidates: Array<unknown> = [
      stateEntry?.agentPath,
      stateEntry?.agent_path,
      stateEntry?.agentNickname,
      stateEntry?.agent_nickname,
      stateEntry?.name,
      stateEntry?.title,
      child?.title,
      singleTargetItem?.agentPath,
      singleTargetItem?.agent_path,
      singleTargetItem?.agentNickname,
      singleTargetItem?.agent_nickname,
      singleTargetItem?.nickname,
      singleTargetItem?.name,
      child?.role,
      singleTargetItem?.agentRole,
      singleTargetItem?.agent_role
    ]
    for (const candidate of candidates) {
      const label = extractCodexSubagentTargetLabel(typeof candidate === 'string' ? candidate : null)
      if (label) return label
    }
    return formatShortSubagentId(id)
  }

  private buildCollabToolInput(item: Record<string, unknown>): string | undefined {
    const cleanPrompt =
      sanitizeCodexSubagentText(item.prompt) ??
      sanitizeCodexSubagentText(item.message) ??
      sanitizeCodexSubagentText(item.input) ??
      sanitizeCodexSubagentText(item.text)
    if (!cleanPrompt) return undefined
    return truncateCollabText(cleanPrompt, MAX_COLLAB_INPUT_CHARS)
  }

  private buildCollabToolOutput(
    rt: CodexSessionRuntime,
    item: Record<string, unknown>,
    targetIds: readonly string[],
    states: Record<string, Record<string, unknown>>
  ): string | undefined {
    const lines: string[] = []
    for (const id of targetIds) {
      const state = states[id]
      const label = this.resolveCollabTargetLabel(
        rt,
        id,
        state,
        targetIds.length === 1 ? item : null
      )
      const status =
        typeof state?.status === 'string' && state.status.trim()
          ? state.status.trim()
          : rt.subagentThreads?.get(id)?.status
      const cleanMessage = sanitizeCodexSubagentText(state?.message)
      const cleanError = sanitizeCodexSubagentText(state?.error)
      const detailText = cleanError ?? cleanMessage
      if (status && detailText) {
        lines.push(`${label} (${status}): ${truncateCollabText(detailText, MAX_COLLAB_OUTPUT_LINE_CHARS)}`)
      } else if (detailText) {
        lines.push(`${label}: ${truncateCollabText(detailText, MAX_COLLAB_OUTPUT_LINE_CHARS)}`)
      } else if (status) {
        lines.push(`${label} (${status})`)
      }
    }
    const rawItemError =
      typeof item.error === 'string'
        ? sanitizeCodexSubagentText(item.error)
        : item.error && typeof item.error === 'object' && 'message' in item.error
          ? sanitizeCodexSubagentText((item.error as { message?: unknown }).message)
          : undefined
    if (rawItemError) {
      lines.push(truncateCollabText(rawItemError, MAX_COLLAB_OUTPUT_LINE_CHARS))
    }
    return lines.length > 0 ? lines.join('\n') : undefined
  }

  private emitParentCollabTimelineBlock(
    rt: CodexSessionRuntime,
    turn: ActiveTurnState,
    params: {
      blockId: string
      phase: 'started' | 'completed'
      heading: ToolHeading
      input?: string
      output?: string
      failed?: boolean
      durationMs?: number | null
    }
  ): void {
    const { blockId, phase, heading, input, output, failed, durationMs } = params
    if (phase === 'started') {
      if (turn.startedToolItems.has(blockId)) return
      this.closeActiveThinking(rt)
      turn.startedToolItems.add(blockId)
      turn.callbacks.onEvent({
        type: 'tool_call_started',
        sessionId: rt.sessionId,
        messageId: turn.messageId,
        blockId,
        name: CODEX_COLLAB_TOOL_NAME,
        ...heading,
        kind: CODEX_SUBAGENT_COLLAB_BLOCK_KIND,
        ...(input ? { input } : {})
      })
      return
    }

    const completedItems = (turn.completedCollabItems ??= new Set())
    if (completedItems.has(blockId)) return
    completedItems.add(blockId)
    if (!turn.startedToolItems.has(blockId)) {
      this.closeActiveThinking(rt)
      turn.startedToolItems.add(blockId)
      turn.callbacks.onEvent({
        type: 'tool_call_started',
        sessionId: rt.sessionId,
        messageId: turn.messageId,
        blockId,
        name: CODEX_COLLAB_TOOL_NAME,
        ...heading,
        kind: CODEX_SUBAGENT_COLLAB_BLOCK_KIND,
        ...(input ? { input } : {})
      })
    }
    turn.callbacks.onEvent({
      type: 'tool_call_completed',
      sessionId: rt.sessionId,
      messageId: turn.messageId,
      blockId,
      status: failed ? 'failed' : 'completed',
      ...(output ? { output } : {}),
      exitCode: null,
      durationMs: typeof durationMs === 'number' ? durationMs : null
    })
  }

  private handleCollabOrSubagentActivityItem(
    rt: CodexSessionRuntime,
    turn: ActiveTurnState,
    item: Record<string, unknown>,
    senderSubagentId: string | null,
    phase: 'started' | 'completed' = 'started'
  ): boolean {
    const itemType = String(item.type ?? '')
    const nowIso = new Date().toISOString()

    if (itemType === 'collabAgentToolCall') {
      const tool = typeof item.tool === 'string' ? item.tool : undefined
      const isSpawn = Boolean(tool && CODEX_COLLAB_SPAWN_TOOLS.has(tool))
      const isClose = Boolean(tool && CODEX_COLLAB_CLOSE_TOOLS.has(tool))
      const isNonSpawnLifecycleTool = Boolean(tool && CODEX_COLLAB_NON_SPAWN_LIFECYCLE_TOOLS.has(tool))
      const subscribableCollabTool = Boolean(tool && CODEX_COLLAB_SUBSCRIBABLE_TOOLS.has(tool))
      const candidateParentSubagentId = isSpawn ? senderSubagentId : null
      const prompt = sanitizeCodexSubagentText(item.prompt)
      const model = sanitizeCodexSubagentText(item.model)
      const rawItemStatus = String(item.status ?? (phase === 'completed' ? 'completed' : 'running')).toLowerCase()
      const itemFailed =
        phase === 'completed' &&
        (rawItemStatus.includes('fail') || rawItemStatus.includes('err') || Boolean(item.error))

      const receiverThreadIds = Array.isArray(item.receiverThreadIds)
        ? item.receiverThreadIds
            .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
            .map((v) => v.trim())
        : []
      const states: Record<string, Record<string, unknown>> =
        item.agentsStates && typeof item.agentsStates === 'object'
          ? (item.agentsStates as Record<string, Record<string, unknown>>)
          : {}
      const targetIds = Array.from(new Set([...receiverThreadIds, ...Object.keys(states)])).filter(
        (id) => Boolean(id) && id !== turn.threadId && !rt.deniedForkThreadIds?.has(id)
      )

      const singleTargetItem = targetIds.length === 1 ? item : null
      for (const id of targetIds) {
        const state = states[id]
        const existing = rt.subagentThreads?.get(id)
        const prevTitle = existing?.title ?? null
        const prevModel = existing?.model ?? null
        const stateStatus =
          typeof state?.status === 'string' && state.status.trim() ? state.status.trim() : undefined
        const rawStatus =
          stateStatus ??
          (isSpawn ? 'pendingInit' : isClose && phase === 'completed' && !itemFailed ? 'shutdown' : undefined)
        const suppressNonTerminalStatus = Boolean(
          existing &&
            rawStatus &&
            !TERMINAL_SUBAGENT_STATUSES.has(rawStatus) &&
            (TERMINAL_SUBAGENT_STATUSES.has(existing.status) ||
              (existing.sawLiveLifecycle &&
                (isNonSpawnLifecycleTool || existing.status === 'requires_action')))
        )
        const effectiveStatus = suppressNonTerminalStatus ? undefined : rawStatus
        const cleanMessage = sanitizeCodexSubagentText(state?.message)
        const cleanError = sanitizeCodexSubagentText(state?.error)
        const candidateTitle =
          sanitizeCodexSubagentText(state?.agentPath) ??
          sanitizeCodexSubagentText(state?.agentNickname) ??
          sanitizeCodexSubagentText(state?.name) ??
          sanitizeCodexSubagentText(state?.title) ??
          sanitizeCodexSubagentText(singleTargetItem?.agentPath) ??
          sanitizeCodexSubagentText(singleTargetItem?.agentNickname) ??
          sanitizeCodexSubagentText(singleTargetItem?.nickname) ??
          undefined

        const effectiveModel =
          model ??
          (!existing?.model
            ? (rt.modelId ?? rt.threadModel ?? this.cachedCatalog?.defaultModelId ?? undefined)
            : undefined)
        const child = this.registerSubagentThread(rt, turn, id, {
          parentSubagentId: candidateParentSubagentId,
          title: candidateTitle,
          description: isSpawn && prompt ? prompt : undefined,
          model: effectiveModel,
          status: effectiveStatus,
          spawnedHere: isSpawn,
          allowCrossTurnRebind: subscribableCollabTool
        })
        if (
          child &&
          subscribableCollabTool &&
          !child.sawLiveLifecycle &&
          !child.closed &&
          child.status !== 'shutdown' &&
          child.status !== 'cancelled' &&
          (!stateStatus || !TERMINAL_SUBAGENT_STATUSES.has(stateStatus))
        ) {
          this.ensureChildSubscribed(rt, child)
        }
        if (child && effectiveStatus && TERMINAL_SUBAGENT_STATUSES.has(effectiveStatus)) {
          this.cancelPendingPrompts(rt, id => id === child.id)
        }
        const emittedStatus =
          child?.stopOnStart && child.status === 'cancelled' ? 'cancelled' : effectiveStatus
        const shouldEmitUpdate =
          !existing ||
          emittedStatus !== undefined ||
          Boolean(isSpawn && prompt) ||
          Boolean(effectiveModel && effectiveModel !== prevModel) ||
          Boolean(candidateTitle && candidateTitle !== prevTitle) ||
          Boolean(cleanMessage) ||
          Boolean(cleanError)
        if (shouldEmitUpdate) {
          const agentPayload: NativeSubagent = {
            id,
            source: 'native',
            agentType: 'codex',
            ...(child?.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
            ...(candidateTitle ? { title: candidateTitle } : {}),
            ...(isSpawn && prompt ? { description: prompt } : {}),
            ...(effectiveModel ? { model: effectiveModel } : {}),
            ...(emittedStatus ? { status: emittedStatus } : {}),
            ...(cleanMessage ? { message: cleanMessage } : {}),
            ...(cleanError ? { error: cleanError } : {}),
            updatedAt: nowIso
          }
          this.emitEvent(rt, {
            type: 'subagent_updated',
            sessionId: rt.sessionId,
            messageId: turn.messageId,
            agent: agentPayload
          })
        }
      }

      if (senderSubagentId === null) {
        const covered = (turn.coveredSubagentCollabActions ??= new Set())
        const toolCategory = tool ? CODEX_COLLAB_TOOL_ACTIVITY_CATEGORY[tool] : undefined
        for (const id of targetIds) {
          if (toolCategory) covered.add(`${id}:${toolCategory}`)
          const st = typeof states[id]?.status === 'string' ? states[id]!.status : undefined
          if (st && TERMINAL_SUBAGENT_STATUSES.has(st)) {
            covered.add(`${id}:${st}`)
          }
        }
        const targetLabels = targetIds.map((id) =>
          this.resolveCollabTargetLabel(rt, id, states[id], singleTargetItem)
        )
        if (targetLabels.length === 0) {
          const fallbackLabel =
            extractCodexSubagentTargetLabel(
              typeof item.agentPath === 'string'
                ? item.agentPath
                : typeof item.agentNickname === 'string'
                  ? item.agentNickname
                  : typeof item.nickname === 'string'
                    ? item.nickname
                    : typeof item.name === 'string'
                      ? item.name
                      : null
            ) ?? null
          if (fallbackLabel) targetLabels.push(fallbackLabel)
        }
        const blockId =
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `collab-${randomUUID()}`
        this.emitParentCollabTimelineBlock(rt, turn, {
          blockId,
          phase,
          heading: collabHeading(tool, targetLabels),
          input: this.buildCollabToolInput(item),
          output:
            phase === 'completed'
              ? this.buildCollabToolOutput(rt, item, targetIds, states)
              : undefined,
          failed: itemFailed,
          durationMs: typeof item.durationMs === 'number' ? item.durationMs : null
        })
      }
      return true
    }

    if (itemType === 'subAgentActivity') {
      const agentThreadId =
        typeof item.agentThreadId === 'string' && item.agentThreadId.trim()
          ? item.agentThreadId.trim()
          : ''
      if (!agentThreadId || agentThreadId === turn.threadId || rt.deniedForkThreadIds?.has(agentThreadId)) {
        return true
      }
      const kind = typeof item.kind === 'string' ? item.kind : 'started'
      const isStartActivity = kind === 'started'
      const candidateParentSubagentId = isStartActivity ? senderSubagentId : null
      const existing = rt.subagentThreads?.get(agentThreadId)
      const prevTitle = existing?.title ?? null
      const prevModel = existing?.model ?? null
      const rawStatus = mapCodexSubAgentActivityStatus(kind)
      const suppressNonTerminalStatus = Boolean(
        existing &&
          rawStatus &&
          !TERMINAL_SUBAGENT_STATUSES.has(rawStatus) &&
          (TERMINAL_SUBAGENT_STATUSES.has(existing.status) || existing.sawLiveLifecycle)
      )
      const effectiveStatus = suppressNonTerminalStatus ? undefined : rawStatus
      const initialStatusForNew = effectiveStatus ?? 'idle'
      const agentPath = sanitizeCodexSubagentText(item.agentPath) ?? null
      const model = sanitizeCodexSubagentText(item.model)
      const cleanMessage =
        sanitizeCodexSubagentText(item.message) ?? sanitizeCodexSubagentText(item.summary)

      const child = this.registerSubagentThread(rt, turn, agentThreadId, {
        parentSubagentId: candidateParentSubagentId,
        title: agentPath,
        model,
        status: existing ? effectiveStatus : initialStatusForNew,
        spawnedHere: isStartActivity,
        allowCrossTurnRebind: isStartActivity || kind === 'interacted'
      })
      if (
        child &&
        (isStartActivity || kind === 'interacted') &&
        !child.sawLiveLifecycle &&
        !child.closed &&
        child.status !== 'shutdown' &&
        child.status !== 'cancelled' &&
        (!effectiveStatus || !TERMINAL_SUBAGENT_STATUSES.has(effectiveStatus))
      ) {
        this.ensureChildSubscribed(rt, child)
      }
      if (child && effectiveStatus && TERMINAL_SUBAGENT_STATUSES.has(effectiveStatus)) {
        this.cancelPendingPrompts(rt, id => id === child.id)
      }
      const emittedStatus =
        child?.stopOnStart && child.status === 'cancelled'
          ? 'cancelled'
          : existing
            ? effectiveStatus
            : child?.status
      const shouldEmitUpdate =
        !existing ||
        emittedStatus !== undefined ||
        Boolean(agentPath && agentPath !== prevTitle) ||
        Boolean(model && model !== prevModel) ||
        Boolean(cleanMessage)
      if (shouldEmitUpdate) {
        this.emitEvent(rt, {
          type: 'subagent_updated',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          agent: {
            id: agentThreadId,
            source: 'native',
            agentType: 'codex',
            ...(child?.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
            ...(agentPath ? { title: agentPath } : {}),
            ...(model ? { model } : {}),
            ...(emittedStatus ? { status: emittedStatus } : {}),
            ...(cleanMessage ? { message: cleanMessage } : {}),
            updatedAt: nowIso
          }
        })
      }

      if (senderSubagentId === null) {
        const category = CODEX_SUBAGENT_ACTIVITY_CATEGORY[kind]
        const blockId =
          typeof item.id === 'string' && item.id.trim()
            ? item.id.trim()
            : `activity-${agentThreadId}-${kind}`
        const alreadyStartedBySelf = turn.startedToolItems.has(blockId)
        const covered = (turn.coveredSubagentCollabActions ??= new Set())
        const coveredKey = category ? `${agentThreadId}:${category}` : null
        if (category && (alreadyStartedBySelf || !coveredKey || !covered.has(coveredKey))) {
          if (coveredKey) covered.add(coveredKey)
          const targetLabel = this.resolveCollabTargetLabel(rt, agentThreadId, undefined, item)
          this.emitParentCollabTimelineBlock(rt, turn, {
            blockId,
            phase,
            heading: collabHeading(kind, [targetLabel]),
            input: cleanMessage ? truncateCollabText(cleanMessage, MAX_COLLAB_INPUT_CHARS) : undefined,
            output:
              phase === 'completed' && cleanMessage
                ? truncateCollabText(cleanMessage, MAX_COLLAB_OUTPUT_LINE_CHARS)
                : undefined,
            failed: kind === 'interrupted',
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : null
          })
        }
      }
      return true
    }

    return false
  }

  private reportIfSettled(rt: CodexSessionRuntime, group: NativeUsageGroup): void {
    if (!group.report) return
    for (const child of rt.subagentThreads.values()) {
      if (child.usageOwner === group) return
    }
    const report = group.report
    group.report = undefined
    report(group.total)
  }

  private endChildTurn(rt: CodexSessionRuntime, child: CodexSubagentState): void {
    child.activeTurnId = null
    const group = child.usageOwner
    child.usageOwner = undefined
    if (group) this.reportIfSettled(rt, group)
  }

  private handleImageItem(rt: CodexSessionRuntime, target: ActiveTurnState | CodexSubagentState,
    image: CodexImageItem, started: boolean): void {
    const child = 'id' in target ? target : undefined
    const receiver = 'callbacks' in target ? target.callbacks.onImage : target.onImage
    if (child) this.closeChildThinking(rt, child)
    else this.closeActiveThinking(rt)
    const block = generatedImageBlock(image, started)
    if (block.status === 'completed' && !block.path && image.type === 'imageGeneration' &&
        typeof image.result === 'string' && image.result) {
      // Only pass actual image data into the existing attachment boundary.
      const bytes = Buffer.from(image.result.slice(0, 24), 'base64')
      const mimeType = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png'
        : bytes[0] === 0xff && bytes[1] === 0xd8 ? 'image/jpeg'
        : bytes.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp' : undefined
      if (mimeType && receiver?.(image.id, { type: 'image', mimeType, data: image.result, description: block.description }, child?.id, 'message')) return
    }
    this.emitEvent(rt, {
      type: 'image_generation', sessionId: rt.sessionId, messageId: target.messageId,
      ...(child ? { subagentId: child.id } : {}), block
    })
  }

  private handleToolItem(rt: CodexSessionRuntime, target: ActiveTurnState | CodexSubagentState,
    item: Record<string, unknown>, blockId: string, completed: boolean): void {
    // Votes, proposals and other office actions are private, even in public meetings.
    if (item.type === 'dynamicToolCall' && 'officeTurnTools' in target &&
        target.officeTurnTools?.some(t => t.name === item.tool) && !item.namespace) return
    const tool = codexTool(item, blockId)
    if (!tool) return
    const child = 'id' in target ? target : undefined
    const owner = { sessionId: rt.sessionId, messageId: target.messageId, ...(child ? { subagentId: child.id } : {}) }
    if (!target.startedToolItems.has(blockId)) {
      if (child) this.closeChildThinking(rt, child)
      else this.closeActiveThinking(rt)
      target.startedToolItems.add(blockId)
      this.emitEvent(rt, {
        type: 'tool_call_started', ...owner, blockId,
        name: tool.name, title: tool.title, kind: tool.kind, input: tool.input,
        ...(tool.mcpServer ? { mcpServer: tool.mcpServer } : {}),
        ...(tool.toolName ? { toolName: tool.toolName } : {}),
        ...(tool.titleNotice && { titleNotice: tool.titleNotice })
      })
    }
    if (!completed) return
    const onImage = 'callbacks' in target ? target.callbacks.onImage : target.onImage
    const screenshot = item.type === 'mcpToolCall' && (item.server === 'iipark_browser' ||
      isComputerServerName(typeof item.server === 'string' ? item.server : undefined))
    const receive = tool.status === 'completed' && onImage && !screenshot
      ? (index: number, content: unknown) => onImage(blockId + ':image:' + index, content, child?.id, 'tool')
      : undefined
    const ownerThread = rt.threadId
    const registerApp = ownerThread && !rt.employeeLocalOnly && !rt.activeTurn?.declineAllApprovals &&
        !rt.activeTurn?.knowledgeExtractionOnly ? (route: CodexAppRoute) => {
      rt.toolApps ??= new Map()
      rt.toolApps.set(route.originCallId, { owner: ownerThread, threadId: child?.id ?? ownerThread, route })
    } : undefined
    this.emitEvent(rt, {
      type: 'tool_call_completed', ...owner, blockId, ...codexToolResult(item, receive, registerApp),
      status: tool.status === 'failed' ? 'failed' : 'completed',
      exitCode: tool.exitCode, durationMs: tool.durationMs
    })
    for (const { id, type: _type, ...file } of codexFileBlocks(item, tool)) {
      this.emitEvent(rt, {
        type: 'file_changed', ...owner, blockId: id,
        change: { ...file, source: 'agent', updatedAt: new Date().toISOString() }
      })
    }
  }

  private handleReview(rt: CodexSessionRuntime, target: ActiveTurnState | CodexSubagentState,
    item: Record<string, unknown>, id: string): void {
    const text = codexReviewText(item)
    if (!text) return
    if ('id' in target) this.closeChildThinking(rt, target)
    else this.closeActiveThinking(rt)
    // The completed review may also have arrived as an ordinary streamed answer.
    // Attach the label to that same answer instead of printing the review twice.
    const existing = target.lastAnswer?.text.trim() === text ? target.lastAnswer.id : undefined
    if (!('id' in target)) target.completedTextId = existing ?? id
    this.emitEvent(rt, {
      type: 'text_delta', sessionId: rt.sessionId, messageId: target.messageId, review: true,
      ...('id' in target ? { subagentId: target.id } : {}),
      blockId: existing ?? id, delta: existing ? '' : text
    })
  }

  private handleChildNotification(
    rt: CodexSessionRuntime,
    child: CodexSubagentState,
    method: string,
    p: Record<string, unknown>
  ): void {
    const nowMs = Date.now()
    rt.lastUsedAt = nowMs
    child.lastActivityAt = nowMs
    if (method === 'thread/tokenUsage/updated') {
      if (child.activeTurnId && p.turnId && p.turnId !== child.activeTurnId) return
      const delta = child.counter.update(p.tokenUsage ?? p)
      const turn = this.canTrackSubagents(rt)
      const group = child.usageOwner ?? (turn?.messageId === child.messageId ? turn.nativeUsage : undefined)
      if (group && delta) group.total = combineCodexUsage(group.total, delta)
      return
    }
    if (method === 'turn/diff/updated') {
      if (typeof p.diff === 'string' && (!child.activeTurnId || p.turnId === child.activeTurnId)) {
        this.emitEvent(rt, { type: 'turn_diff', sessionId: rt.sessionId, messageId: child.messageId,
          subagentId: child.id, diff: p.diff })
      }
      return
    }
    if (
      method === 'thread/goal/updated' ||
      method === 'thread/goal/cleared' ||
      method === 'error'
    ) {
      return
    }

    if (
      method === 'thread/status/changed' ||
      method.startsWith('turn/') ||
      method.startsWith('item/')
    ) {
      child.sawLiveLifecycle = true
    }

    const nowIso = new Date().toISOString()

    if (method === 'thread/status/changed') {
      const mapped = mapCodexThreadStatus(p.status, child.status)
      if (
        mapped &&
        mapped !== child.status &&
        !((child.stopOnStart || child.status === 'cancelled') && !TERMINAL_SUBAGENT_STATUSES.has(mapped))
      ) {
        const restartedFromTerminal =
          TERMINAL_SUBAGENT_STATUSES.has(child.status) && !TERMINAL_SUBAGENT_STATUSES.has(mapped)
        child.status = mapped
        this.emitEvent(rt, {
          type: 'subagent_updated',
          sessionId: rt.sessionId,
          messageId: child.messageId,
          agent: {
            id: child.id,
            source: 'native',
            agentType: 'codex',
            ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
            status: mapped,
            ...(restartedFromTerminal ? { error: null } : {}),
            updatedAt: nowIso
          }
        })
      }
      return
    }

    if (method === 'thread/closed') {
      this.closeChildThinking(rt, child)
      this.endChildTurn(rt, child)
      child.stopOnStart = false
      child.closed = true
      child.unsubscribed = true
      child.subscribedViaResume = false
      this.cancelPendingPrompts(rt, id => id === child.id)
      child.status = 'shutdown'
      this.emitEvent(rt, {
        type: 'subagent_updated',
        sessionId: rt.sessionId,
        messageId: child.messageId,
        agent: {
          id: child.id,
          source: 'native',
          agentType: 'codex',
          ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
          status: 'shutdown',
          updatedAt: nowIso
        }
      })
      return
    }

    if (method === 'turn/plan/updated') {
      const rawPlan = Array.isArray(p.plan) ? (p.plan as Array<Record<string, unknown>>) : []
      const planSteps: PlanStep[] = rawPlan
        .filter((s) => typeof s.step === 'string' && s.step.trim())
        .map((s, idx) => {
          const st = String(s.status ?? 'pending')
          const status: PlanStep['status'] =
            st === 'completed'
              ? 'completed'
              : st === 'inProgress' || st === 'in_progress'
                ? 'in_progress'
                : 'pending'
          return {
            id: `plan-${idx + 1}`,
            content: String(s.step).trim(),
            status
          }
        })
      this.emitEvent(rt, {
        type: 'plan_updated',
        sessionId: rt.sessionId,
        messageId: child.messageId,
        subagentId: child.id,
        planExplanation: typeof p.explanation === 'string' ? p.explanation.trim() : undefined,
        planSteps
      })
      return
    }

    if (method === 'turn/started') {
      const turnObj = p.turn as { id?: string } | undefined
      const startedTurnId = turnObj?.id ?? null
      if (child.stopOnStart) {
        child.stopOnStart = false
        this.endChildTurn(rt, child)
        child.status = 'cancelled'
        if (startedTurnId && rt.client.isAlive) {
          void rt.client
            .request('turn/interrupt', { threadId: child.id, turnId: startedTurnId }, 5_000)
            .catch(() => undefined)
        }
        return
      }
      if (startedTurnId && startedTurnId !== child.activeTurnId) {
        if (child.activeTurnId) this.endChildTurn(rt, child)
        child.activeTurnId = startedTurnId
        child.usageOwner = this.canTrackSubagents(rt)?.nativeUsage
      }
      child.status = 'running'
      this.emitEvent(rt, {
        type: 'subagent_updated',
        sessionId: rt.sessionId,
        messageId: child.messageId,
        agent: {
          id: child.id,
          source: 'native',
          agentType: 'codex',
          ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
          status: 'running',
          error: null,
          updatedAt: nowIso
        }
      })
      return
    }

    if (method === 'turn/completed') {
      this.closeChildThinking(rt, child)
      const turnObj = (p.turn ?? {}) as { id?: string; status?: string; error?: unknown }
      if (!child.activeTurnId || !turnObj.id || child.activeTurnId === turnObj.id) {
        this.endChildTurn(rt, child)
      }
      const rawStatus = String(turnObj.status ?? 'completed').toLowerCase()
      const failed = rawStatus === 'failed'
      const interrupted = rawStatus === 'interrupted'
      const status = failed
        ? 'errored'
        : interrupted
          ? child.status === 'cancelled'
            ? 'cancelled'
            : 'interrupted'
          : 'completed'
      const failure = failed ? codexTurnFailure(turnObj.error) : undefined
      child.stopOnStart = false
      child.status = status
      this.cancelPendingPrompts(rt, id => id === child.id)
      // NEVER finish or resolve the parent turn when a child thread's turn completes!
      this.emitEvent(rt, {
        type: 'subagent_updated',
        sessionId: rt.sessionId,
        messageId: child.messageId,
        agent: withNativeErrorNotice({
          id: child.id,
          source: 'native',
          agentType: 'codex',
          ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
          status,
          ...(failure && { error: failure.error }),
          updatedAt: nowIso
        }, failure?.mainNotice)
      })
      return
    }

    if (method === 'item/started' || method === 'item/completed') {
      const rawItem = (p.item ?? {}) as Record<string, unknown>
      const itemType = String(rawItem.type ?? '')
      if (itemType === 'collabAgentToolCall' || itemType === 'subAgentActivity') {
        const parentTurn = this.canTrackSubagents(rt)
        if (parentTurn) {
          this.handleCollabOrSubagentActivityItem(
            rt,
            parentTurn,
            rawItem,
            child.id,
            method === 'item/completed' ? 'completed' : 'started'
          )
        }
        return
      }
      if ((itemType === 'imageGeneration' || itemType === 'imageView') && typeof rawItem.id === 'string' && rawItem.id) {
        this.handleImageItem(rt, child, rawItem as unknown as CodexImageItem, method === 'item/started')
        return
      }
    }

    switch (method) {
      case 'item/reasoning/summaryPartAdded':
      case 'item/reasoning/summaryTextDelta': {
        const blockId = String(p.itemId ?? p.item_id ?? child.activeThinkingId ?? 'thinking-1')
        const delta = method === 'item/reasoning/summaryPartAdded'
          ? (child.emittedThinkingItems.has(blockId) ? '\n\n' : '')
          : String(p.delta ?? '')
        if (!delta) return
        child.activeThinkingId = blockId
        child.emittedThinkingItems.add(blockId)
        this.emitEvent(rt, {
          type: 'thinking_delta',
          summary: true,
          sessionId: rt.sessionId,
          messageId: child.messageId,
          subagentId: child.id,
          blockId,
          delta
        })
        return
      }

      case 'item/agentMessage/delta':
      case 'item/plan/delta': {
        const delta = String(p.delta ?? p.text ?? '')
        if (!delta) return
        const blockId = String(p.itemId ?? p.item_id ?? child.activeTextId ?? 'text-1')
        const commentary = child.commentaryTextItems.has(blockId)
        this.closeChildThinking(rt, child)
        child.activeTextId = blockId
        child.emittedTextItems.add(blockId)
        this.emitEvent(rt, {
          type: 'text_delta',
          sessionId: rt.sessionId,
          messageId: child.messageId,
          subagentId: child.id,
          blockId,
          commentary,
          ...(method === 'item/plan/delta' ? { plan: true } : {}),
          delta
        })
        return
      }

      case 'item/mcpToolCall/progress':
      case 'item/fileChange/outputDelta':
      case 'item/commandExecution/outputDelta': {
        const delta = method === 'item/mcpToolCall/progress'
          ? (typeof p.message === 'string' ? p.message + '\n' : '') : String(p.delta ?? p.output ?? '')
        const blockId = String(p.itemId ?? p.item_id ?? '')
        if (!delta || !blockId) return
        this.emitEvent(rt, {
          type: 'tool_call_delta',
          sessionId: rt.sessionId,
          messageId: child.messageId,
          subagentId: child.id,
          blockId,
          delta
        })
        return
      }

      case 'item/started': {
        const item = (p.item ?? {}) as Record<string, unknown>
        const itemType = String(item.type ?? '')
        const itemId = String(item.id ?? randomUUID())
        if (itemType === 'reasoning') {
          child.activeThinkingId = itemId
          return
        }
        if (itemType === 'agentMessage' || itemType === 'plan') {
          const itemPhase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : ''
          if (itemType === 'agentMessage' && itemPhase === 'commentary') {
            child.commentaryTextItems.add(itemId)
          }
          this.closeChildThinking(rt, child)
          child.activeTextId = itemId
          return
        }
        this.handleToolItem(rt, child, item, itemId, false)
        return
      }

      case 'item/completed': {
        const item = (p.item ?? {}) as Record<string, unknown>
        const itemType = String(item.type ?? '')
        const itemId = String(item.id ?? randomUUID())

        if (itemType === 'reasoning') {
          if (!child.emittedThinkingItems.has(itemId)) {
            const combined = codexReasoningSummary(item)
            if (combined) {
              this.emitEvent(rt, {
                type: 'thinking_delta',
                summary: true,
                sessionId: rt.sessionId,
                messageId: child.messageId,
                subagentId: child.id,
                blockId: itemId,
                delta: combined
              })
            }
          }
          this.emitEvent(rt, {
            type: 'thinking_completed',
            sessionId: rt.sessionId,
            messageId: child.messageId,
            subagentId: child.id,
            blockId: itemId
          })
          if (child.activeThinkingId === itemId) child.activeThinkingId = null
          return
        }

        if (itemType === 'agentMessage' || itemType === 'plan') {
          const itemPhase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : ''
          const commentary =
            itemType === 'agentMessage' &&
            (itemPhase === 'commentary' || child.commentaryTextItems.has(itemId))
          this.closeChildThinking(rt, child)
          const resources = codexMemoryResources(item)
          const text = typeof item.text === 'string' ? item.text : ''
          if (text && !commentary && itemType === 'agentMessage') child.lastAnswer = { id: itemId, text }
          const delta = child.emittedTextItems.has(itemId) ? '' : text
          if (delta || resources?.length) {
            child.emittedTextItems.add(itemId)
            this.emitEvent(rt, {
              type: 'text_delta', sessionId: rt.sessionId, messageId: child.messageId,
              subagentId: child.id, blockId: itemId, commentary, resources,
              ...(itemType === 'plan' ? { plan: true } : {}), delta
            })
          }
          return
        }
        if (itemType === 'exitedReviewMode') {
          this.handleReview(rt, child, item, itemId)
          return
        }
        this.handleToolItem(rt, child, item, itemId, true)
        return
      }
    }
  }

  private closeActiveThinking(rt: CodexSessionRuntime): void {
    const turn = rt.activeTurn
    if (!turn || !turn.activeThinkingId) return
    const blockId = turn.activeThinkingId
    turn.activeThinkingId = null
    turn.callbacks.onEvent({
      type: 'thinking_completed',
      sessionId: rt.sessionId,
      messageId: turn.messageId,
      blockId
    })
  }

  private handleNotification(rt: CodexSessionRuntime, notif: JsonRpcNotification): void {
    const p = (notif.params ?? {}) as Record<string, unknown>

    if (notif.method === 'account/rateLimits/updated') {
      if (this.rateLimitsListener && rt.accountKey === this.resolveAccountKey()) {
        try {
          this.rateLimitsListener(p)
        } catch {
          // Ignore quota listener errors so active turn streaming is unaffected
        }
      }
      return
    }

    if (notif.method === 'serverRequest/resolved') {
      const reqThreadId = extractCodexPayloadThreadId(p)
      const requestId = p.requestId
      if (
        requestId !== undefined &&
        requestId !== null &&
        (!reqThreadId ||
          reqThreadId === rt.activeTurn?.threadId ||
          reqThreadId === rt.threadId ||
          Boolean(rt.subagentThreads?.has(reqThreadId)))
      ) {
        this.handleServerRequestResolved(rt, reqThreadId, requestId)
      }
      return
    }

    if (notif.method === 'thread/started') {
      const thread = p.thread && typeof p.thread === 'object' ? (p.thread as Record<string, unknown>) : null
      const trackTurn = this.canTrackSubagents(rt)
      if (thread && trackTurn) {
        const childId = typeof thread.id === 'string' ? thread.id.trim() : ''
        const spawnMeta = parseCodexThreadSpawnSource(thread)
        const parentId = spawnMeta?.parentThreadId ?? null
        const validParent = Boolean(
          parentId && (parentId === trackTurn.threadId || rt.subagentThreads?.has(parentId))
        )
        if (spawnMeta && validParent && childId && childId !== trackTurn.threadId && !rt.deniedForkThreadIds?.has(childId)) {
          const parentSubagentId = parentId && parentId !== trackTurn.threadId ? parentId : null
          const title =
            sanitizeCodexSubagentText(thread.name) ??
            sanitizeCodexSubagentText(spawnMeta.agentNickname) ??
            sanitizeCodexSubagentText(spawnMeta.agentPath) ??
            null
          const role = spawnMeta.agentRole
          const existingChild = rt.subagentThreads?.get(childId)
          const model =
            (typeof thread.model === 'string' && thread.model.trim() ? thread.model.trim() : null) ??
            (!existingChild?.model
              ? (rt.modelId ?? rt.threadModel ?? this.cachedCatalog?.defaultModelId ?? null)
              : null)
          const cwd = typeof thread.cwd === 'string' && thread.cwd.trim() ? thread.cwd.trim() : null
          const status = mapCodexThreadStatus(thread.status) ?? 'running'
          const child = this.registerSubagentThread(rt, trackTurn, childId, {
            parentSubagentId,
            title,
            role,
            model,
            cwd,
            status,
            spawnedHere: true,
            allowCrossTurnRebind: true
          })
          if (child) {
            rt.lastUsedAt = Date.now()
            const nowIso = new Date().toISOString()
            this.emitEvent(rt, {
              type: 'subagent_updated',
              sessionId: rt.sessionId,
              messageId: child.messageId,
              agent: {
                id: child.id,
                source: 'native',
                agentType: 'codex',
                ...(child.parentSubagentId ? { parentSubagentId: child.parentSubagentId } : {}),
                ...(title ? { title } : {}),
                ...(role ? { role } : {}),
                ...(model ? { model } : {}),
                ...(cwd ? { cwd } : {}),
                status,
                startedAt: nowIso,
                updatedAt: nowIso
              }
            })
          }
        }
      }
      return
    }

    // Route registered subagent child notifications (never matches forks/compaction/prediction threads)
    const notifThreadId = extractCodexPayloadThreadId(p)
    const turn = rt.activeTurn
    const registeredChild = notifThreadId ? rt.subagentThreads?.get(notifThreadId) : undefined
    // An async child may finish during a utility turn. Its original report
    // still needs the final counters and lifecycle event.
    const settlingChild = registeredChild?.usageOwner && (
      notif.method === 'thread/tokenUsage/updated' ||
      notif.method === 'turn/completed' ||
      notif.method === 'thread/closed'
    )
    if (
      registeredChild && notifThreadId !== turn?.threadId &&
      (!turn || settlingChild || (!turn.declineAllApprovals && !turn.knowledgeExtractionOnly && !turn.compaction))
    ) {
      this.handleChildNotification(rt, registeredChild, notif.method, p)
      return
    }

    // Isolate active turn from late notifications emitted by a timed-out/abandoned forked thread
    if ((notifThreadId || turn?.compaction) && turn?.threadId && notifThreadId !== turn.threadId) {
      return
    }

    if (notif.method === 'thread/goal/updated' || notif.method === 'thread/goal/cleared') {
      if (turn && !turn.compaction && notifThreadId === turn.threadId) {
        this.publishGoal(rt, notif.method === 'thread/goal/cleared' ? null : p.goal as ThreadGoal)
      }
      return
    }
    if (notif.method === 'turn/diff/updated' && turn && typeof p.diff === 'string') {
      if (turn.turnId && p.turnId !== turn.turnId) return
      turn.currentDiff = p.diff
      turn.callbacks.onEvent({ type: 'turn_diff', sessionId: rt.sessionId, messageId: turn.messageId,
        diff: (turn.previousDiff ?? '') + p.diff })
      return
    }

    // Usage & plan notifications can arrive right around turn boundaries
    if (notif.method === 'thread/tokenUsage/updated') {
      const tu = (p.tokenUsage ?? p) as Record<string, unknown>
      const notifTurnId = typeof p.turnId === 'string' && p.turnId ? p.turnId : null
      if (turn && notifTurnId) {
        const settledIds = rt.settledTurns?.threadId === turn.threadId ? rt.settledTurns?.ids : undefined
        if (notifTurnId === rt.lastCompletedTurnId || settledIds?.has(notifTurnId)) return
        if (turn.turnId && notifTurnId !== turn.turnId) return
      }
      const snapshot = readTokenUsage(tu.total, { inputIncludesCached: true })
      const lastUsage = readTokenUsage(tu.last, { inputIncludesCached: true })
      if (snapshot && turn) {
        // A resumed or forked thread can already have a long history. Its first
        // update for this specific turn gives us a baseline of total minus last,
        // even when it arrives before turn/start returns turnId.
        if (!turn.usageEnd && !turn.usageBaseline && (!turn.turnId || !notifTurnId || notifTurnId === turn.turnId)) {
          if (lastUsage) {
            turn.usageBaseline = usageDelta(snapshot, lastUsage)
          }
        }
        turn.usageEnd = snapshot
      } else if (snapshot && notifThreadId && notifThreadId === rt.threadId) {
        rt.usageTotal = snapshot
      }
      // Strictly compute current context window occupancy from single-turn `tu.last.inputTokens`.
      // OpenAI/Codex `inputTokens` ALREADY includes `cachedInputTokens` as a subset — NEVER sum
      // `lastInput + lastCached` (which double-counts cached tokens!) and NEVER fall back to `tu.total.totalTokens`!
      const last =
        tu.last && typeof tu.last === 'object' ? (tu.last as Record<string, unknown>) : null
      const lastInput =
        typeof last?.inputTokens === 'number' && Number.isFinite(last.inputTokens)
          ? last.inputTokens
          : null
      const lastCached =
        typeof last?.cachedInputTokens === 'number' && Number.isFinite(last.cachedInputTokens)
          ? last.cachedInputTokens
          : null
      const usedTokens = lastInput !== null ? lastInput : (lastCached ?? 0)
      const liveContextWindow = Number(tu.modelContextWindow ?? 0)
      const resolvedContextWindow = resolveContextWindow3Tier({
        liveContextWindow: liveContextWindow > 0 ? liveContextWindow : null,
        modelId: rt.modelId ?? rt.threadModel ?? this.cachedCatalog?.defaultModelId,
        catalog: this.cachedCatalog
      })
      if (usedTokens > 0 && turn) {
        const effectiveWindow = resolvedContextWindow ?? 0
        const cacheHitRate =
          computeCacheHitRate(
            snapshot
              ? {
                  inputTokens: snapshot.inputTokens,
                  cachedTokens: snapshot.cachedTokens,
                  inputIncludesCached: true
                }
              : {
                  inputTokens: lastInput,
                  cachedTokens: lastCached,
                  inputIncludesCached: true
                },
            { inputIncludesCached: true }
          ) ?? undefined
        const usage: SessionUsage = {
          usedTokens,
          contextWindow: effectiveWindow,
          inputTokens: lastInput ?? undefined,
          outputTokens: typeof last?.outputTokens === 'number' ? last.outputTokens : undefined,
          cachedTokens: lastCached ?? undefined,
          inputIncludesCached: true,
          ...(typeof snapshot?.inputTokens === 'number' ? { cumulativeInputTokens: snapshot.inputTokens } : {}),
          ...(typeof snapshot?.cachedTokens === 'number' ? { cumulativeCachedTokens: snapshot.cachedTokens } : {}),
          ...(typeof snapshot?.outputTokens === 'number' ? { cumulativeOutputTokens: snapshot.outputTokens } : {}),
          ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
          percent:
            effectiveWindow > 0
              ? Math.min(100, Math.max(0, Math.round((usedTokens / effectiveWindow) * 100)))
              : 0
        }
        turn.callbacks.onEvent({
          type: 'usage_updated',
          sessionId: rt.sessionId,
          usage
        })
      }
      return
    }

    if (!turn) return

    // A warm thread can replay a settled turn before the next turn/started.
    // Check ownership before changing blocks, closing thinking or settling a request.
    const lifecycle = notif.method === 'turn/started' || notif.method === 'turn/completed'
    const nativeId = lifecycle ? (p.turn as { id?: string } | undefined)?.id ?? p.turnId : p.turnId
    const settled = rt.settledTurns?.threadId === turn.threadId ? rt.settledTurns?.ids : undefined
    if (lifecycle || notif.method.startsWith('item/') || notif.method === 'turn/plan/updated') {
      if (typeof nativeId === 'string' && nativeId) {
        if (nativeId === rt.lastCompletedTurnId || settled?.has(nativeId)) return
        if (turn.turnId && nativeId !== turn.turnId &&
            !(turn.waitingForGoalTurn && notif.method === 'turn/started')) return
      }
    }

    if (notif.method === 'turn/plan/updated') {
      const rawPlan = Array.isArray(p.plan) ? (p.plan as Array<Record<string, unknown>>) : []
      const planSteps: PlanStep[] = rawPlan
        .filter((s) => typeof s.step === 'string' && s.step.trim())
        .map((s, idx) => {
          const st = String(s.status ?? 'pending')
          const status: PlanStep['status'] =
            st === 'completed'
              ? 'completed'
              : st === 'inProgress' || st === 'in_progress'
                ? 'in_progress'
                : 'pending'
          return {
            id: `plan-${idx + 1}`,
            content: String(s.step).trim(),
            status
          }
        })
      turn.callbacks.onEvent({
        type: 'plan_updated',
        sessionId: rt.sessionId,
        messageId: turn.messageId,
        planExplanation: typeof p.explanation === 'string' ? p.explanation.trim() : undefined,
        planSteps
      })
      return
    }

    if (notif.method === 'item/started' || notif.method === 'item/completed') {
      const image = p.item as CodexImageItem | undefined
      if ((image?.type === 'imageGeneration' || image?.type === 'imageView') && image.id) {
        this.handleImageItem(rt, turn, image, notif.method === 'item/started')
        return
      }
      const item = p.item as {
        type?: string; id?: string; tool?: string; prompt?: string; model?: string; receiverThreadIds?: string[]
        agentsStates?: Record<string, {status: string; message?: string | null}>
      } | undefined
      if (item?.type === 'sleep') {
        // clock.sleep is interruptible by turn/steer. Only the owning user turn can be woken.
        if (!item.id || !turn.turnId || p.turnId !== turn.turnId || notifThreadId !== turn.threadId ||
            turn.compaction || turn.knowledgeExtractionOnly || turn.declineAllApprovals || turn.waitingForGoalTurn) return
        const sleeps = (turn.sleepItemIds ??= new Set<string>())
        const previous = sleeps.size
        if (notif.method === 'item/started') {
          this.closeActiveThinking(rt)
          sleeps.add(item.id)
        } else {
          sleeps.delete(item.id)
        }
        if (sleeps.size !== previous) {
          turn.callbacks.onEvent({ type: 'background_tasks_updated', sessionId: rt.sessionId, count: sleeps.size })
        }
        return
      }
      if (item?.type === 'contextCompaction') {
        if (turn.compaction && typeof p.turnId === 'string') {
          turn.turnId ??= p.turnId
          if (p.turnId === turn.turnId && notif.method === 'item/completed') {
            turn.compaction.completed = true
            turn.compacted = true
          }
          return
        }
        if (!turn.turnId || !p.turnId || p.turnId === turn.turnId) {
          turn.compacted = true
        }
        return
      }
      if (item?.type === 'collabAgentToolCall' || item?.type === 'subAgentActivity') {
        const trackTurn = this.canTrackSubagents(rt)
        if (trackTurn) {
          this.handleCollabOrSubagentActivityItem(
            rt,
            trackTurn,
            item as Record<string, unknown>,
            null,
            notif.method === 'item/completed' ? 'completed' : 'started'
          )
        }
        return
      }
    }
    switch (notif.method) {
      case 'error': {
        if (p.willRetry === true && (!turn.turnId || p.turnId === turn.turnId)) turn.callbacks.onRetry?.()
        return
      }
      case 'turn/started': {
        const turnObj = p.turn as { id?: string } | undefined
        if (turnObj?.id && (!turn.turnId || turn.waitingForGoalTurn)) {
          // The first plan or answer can precede turn/started. Only a continuation
          // reuses this request's message across different native turns.
          if (turn.turnId) {
            turn.completedTextId = undefined
            turn.finalAnswerId = undefined
            turn.lastAnswer = undefined
          }
          turn.waitingForGoalTurn = false
          turn.turnId = turnObj.id
          if (turn.stopOnStart) {
            turn.stopOnStart = false
            void this.abortTurn(rt.sessionId).catch(err => {
              if (rt.activeTurn === turn) turn.rejectTurn(err)
            })
          }
          turn.callbacks.onEvent({
            type: 'turn_started',
            sessionId: rt.sessionId,
            turnId: turnObj.id,
            messageId: turn.messageId
          })
        }
        return
      }

      case 'item/reasoning/summaryPartAdded':
      case 'item/reasoning/summaryTextDelta': {
        const blockId = String(p.itemId ?? p.item_id ?? turn.activeThinkingId ?? 'thinking-1')
        const delta = notif.method === 'item/reasoning/summaryPartAdded'
          ? (turn.emittedThinkingItems.has(blockId) ? '\n\n' : '')
          : String(p.delta ?? '')
        if (!delta) return
        turn.activeThinkingId = blockId
        turn.emittedThinkingItems.add(blockId)
        turn.callbacks.onEvent({
          type: 'thinking_delta',
          summary: true,
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          blockId,
          delta
        })
        return
      }

      case 'item/agentMessage/delta':
      case 'item/plan/delta': {
        const delta = String(p.delta ?? p.text ?? '')
        if (!delta) return
        const blockId = String(p.itemId ?? p.item_id ?? turn.activeTextId ?? 'text-1')
        const commentary = turn.commentaryTextItems?.has(blockId)
        if (turn.suppressCommentaryText && commentary) {
          return
        }
        this.closeActiveThinking(rt)
        turn.activeTextId = blockId
        turn.emittedTextItems.add(blockId)
        turn.callbacks.onEvent({
          type: 'text_delta',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          blockId,
          commentary,
          ...(notif.method === 'item/plan/delta' ? { plan: true } : {}),
          delta
        })
        return
      }

      case 'item/mcpToolCall/progress':
      case 'item/fileChange/outputDelta':
      case 'item/commandExecution/outputDelta': {
        const delta = notif.method === 'item/mcpToolCall/progress'
          ? (typeof p.message === 'string' ? p.message + '\n' : '') : String(p.delta ?? p.output ?? '')
        const blockId = String(p.itemId ?? p.item_id ?? '')
        if (!delta || !blockId) return
        turn.callbacks.onEvent({
          type: 'tool_call_delta',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          blockId,
          delta
        })
        return
      }

      case 'item/started': {
        const item = (p.item ?? {}) as Record<string, unknown>
        const itemType = String(item.type ?? '')
        const itemId = String(item.id ?? randomUUID())
        if (itemType === 'reasoning') {
          turn.activeThinkingId = itemId
          return
        }
        if (itemType === 'agentMessage' || itemType === 'plan') {
          const itemPhase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : ''
          if (itemType === 'agentMessage' && itemPhase === 'commentary') {
            turn.commentaryTextItems?.add(itemId)
            if (turn.suppressCommentaryText) return
          }
          this.closeActiveThinking(rt)
          turn.activeTextId = itemId
          return
        }
        this.handleToolItem(rt, turn, item, itemId, false)
        return
      }

      case 'item/completed': {
        const item = (p.item ?? {}) as Record<string, unknown>
        const itemType = String(item.type ?? '')
        const itemId = String(item.id ?? randomUUID())

        if (itemType === 'reasoning') {
          if (!turn.emittedThinkingItems.has(itemId)) {
            const combined = codexReasoningSummary(item)
            if (combined) {
              turn.callbacks.onEvent({
                type: 'thinking_delta',
                summary: true,
                sessionId: rt.sessionId,
                messageId: turn.messageId,
                blockId: itemId,
                delta: combined
              })
            }
          }
          turn.callbacks.onEvent({
            type: 'thinking_completed',
            sessionId: rt.sessionId,
            messageId: turn.messageId,
            blockId: itemId
          })
          if (turn.activeThinkingId === itemId) turn.activeThinkingId = null
          return
        }

        if (itemType === 'agentMessage' || itemType === 'plan') {
          const itemPhase = typeof item.phase === 'string' ? item.phase.trim().toLowerCase() : ''
          const commentary = itemType === 'agentMessage' &&
            (itemPhase === 'commentary' || turn.commentaryTextItems?.has(itemId))
          if (turn.suppressCommentaryText && commentary) {
            return
          }
          this.closeActiveThinking(rt)
          // request_user_input_async is a completed message, not a pending server RPC.
          // Its text is a Markdown copy of the same questions.
          if (itemType === 'agentMessage' && item.delivery === 'async' &&
              Array.isArray(item.questions) && item.questions.length && !turn.declineAllApprovals) {
            const questions = item.questions as { title: string; options: string[] | null }[]
            questions.forEach((q, index) => {
              const questionId = JSON.stringify(['request_user_input_async', itemId, index])
              turn.callbacks.onEvent({
                type: 'ask_question_requested', sessionId: rt.sessionId, messageId: turn.messageId,
                question: {
                  type: 'ask_question', id: index === 0 ? itemId : `${itemId}-${index}`,
                  asyncItemId: itemId, questionId, title: tMain('adapter.codex.confirmTitle'),
                  titleNotice: uiFailure('codexConfirm').mainNotice,
                  question: q.title,
                  options: (q.options ?? []).map((label, i) => ({ optionId: `opt-${i + 1}`, label })),
                  allowFreeText: true, status: 'pending'
                }
              })
            })
            return
          }
          const resources = codexMemoryResources(item)
          const text = typeof item.text === 'string' ? item.text : ''
          if (text && !commentary && itemType === 'agentMessage') turn.lastAnswer = { id: itemId, text }
          // A streamed item may finish without another delta. Preserve the completion
          // separately, including a delivered plan but never a progress update.
          if (text.trim() && !commentary && (!itemPhase || itemPhase === 'final_answer') && item.delivery !== 'async') {
            turn.completedTextId = itemId
            if (itemPhase === 'final_answer') turn.finalAnswerId = itemId
          }
          const delta = turn.emittedTextItems.has(itemId) ? '' : text
          if (delta || resources?.length) {
            turn.emittedTextItems.add(itemId)
            this.emitEvent(rt, {
              type: 'text_delta', sessionId: rt.sessionId, messageId: turn.messageId,
              blockId: itemId, commentary, resources,
              ...(itemType === 'plan' ? { plan: true } : {}), delta
            })
          }
          return
        }
        if (itemType === 'exitedReviewMode') {
          this.handleReview(rt, turn, item, itemId)
          return
        }
        this.handleToolItem(rt, turn, item, itemId, true)
        return
      }
      case 'turn/completed': {
        const turnObj = (p.turn ?? {}) as { id?: string; status?: string; error?: unknown }
        const finished = turn
        if (finished.compaction && (!finished.turnId || turnObj.id !== finished.turnId)) return
        // Even a very short turn can complete before its start notification.
        const completedId = finished.turnId ?? nativeId
        if (typeof completedId === 'string' && completedId) settled?.add(completedId)
        this.closeActiveThinking(rt)
        rt.lastUsedAt = Date.now()
        const status = String(turnObj.status ?? 'completed').toLowerCase()
        if (finished.goalActive && status === 'completed') {
          // Native continuation belongs to this request until the goal changes state.
          if (typeof completedId === 'string') finished.turnId = completedId
          finished.waitingForGoalTurn = true
          if (finished.currentDiff) finished.previousDiff = (finished.previousDiff ?? '') + finished.currentDiff + '\n'
          finished.currentDiff = undefined
          return
        }
        if (status === 'failed') {
          const failure = codexTurnFailure(turnObj.error)
          this.cancelPendingPrompts(rt, id => !id)
          rt.activeTurn = null
          finished.callbacks.onEvent({
            type: 'turn_failed',
            sessionId: rt.sessionId,
            turnId: turnObj.id ?? finished.turnId ?? undefined,
            messageId: finished.messageId,
            ...(finished.compacted ? { compacted: true } : {}),
            ...failure
          })
          void this.reconcileSubagentsAfterParentTurn(rt).catch(() => undefined)
        } else {
          this.finishTurn(rt, finished, status === 'interrupted')
          return
        }
        finished.resolveTurn()
      }
    }
  }

  private async handleServerRequest(
    rt: CodexSessionRuntime,
    req: JsonRpcServerRequest
  ): Promise<unknown> {
    const turn = rt.activeTurn
    const p = (req.params ?? {}) as Record<string, unknown>
    const reqThreadId = extractCodexPayloadThreadId(p)

    const declineMethod = (): unknown => {
      if (req.method === 'item/permissions/requestApproval') return { permissions: {} }
      if (req.method === 'item/tool/call') return { success: false, errorMessage: 'Tool execution is disabled' }
      if (req.method === 'item/tool/requestUserInput') return { answers: {} }
      if (req.method === 'mcpServer/elicitation/request') return { action: 'decline' }
      return { decision: 'decline' }
    }

    // This is an invocation of a function we supplied, not a request for approval.
    // Never grant native permissions or run an action for a child or an old turn.
    if (req.method === 'item/tool/call' && turn?.officeTurnTools &&
        ((rt.employeeLocalOnly && turn.declineAllApprovals) || (!rt.employeeLocalOnly && !turn.declineAllApprovals && p.tool === browserToolName)) &&
        turn.threadId === reqThreadId && turn.turnId &&
        turn.turnId === p.turnId && !p.namespace) {
      try {
        const result = await callOfficeTool(turn.officeTurnTools, p.tool, p.arguments)
        if (typeof result !== 'string') {
          return { success: true, contentItems: [
            { type: 'inputText', text: result.text },
            { type: 'inputImage', imageUrl: result.imageUrl }
          ] }
        }
        if (p.tool === browserToolName && (p.arguments as {action?: unknown})?.action === 'screenshot') {
          const { image, mimeType } = JSON.parse(result) as { image: string; mimeType?: string }
          const mediaType =
            typeof mimeType === 'string' && /^image\/[a-z0-9.+-]+$/i.test(mimeType.trim())
              ? mimeType.trim()
              : 'image/jpeg'
          return { success: true, contentItems: [{ type: 'inputImage', imageUrl: `data:${mediaType};base64,${image}` }] }
        }
        return { success: true, contentItems: [{ type: 'inputText', text: result }] }
      } catch (error) {
        return { success: false, errorMessage: error instanceof Error ? error.message : String(error) }
      }
    }

    // Hard guard #1: declineAllApprovals turns (zero-spawn forks / non-interactive utility turns)
    // Children can NEVER bypass this guard.
    if (turn?.declineAllApprovals || rt.employeeLocalOnly) return declineMethod()

    // Hard guard #2: Pre-compact warm knowledge extraction guard (Option A):
    // ONLY allow safe non-destructive `iipark_memory` / `iipark_skill` calls on the parent thread
    // (`search_memory`, `save_memory`, `update_memory` non-`mark_stale`, `search_skill`, `read_skill`, `save_skill`, `update_skill` non-`mark_deprecated`).
    // Hard-block children/forks, `iipark_board`, `iipark_workbench`, `iipark_browser`, `iipark_subagent`, `remove`/`delete`, shell/file tools, and interactive questions.
    if (turn?.knowledgeExtractionOnly) {
      if (reqThreadId && (!turn.threadId || reqThreadId !== turn.threadId)) {
        return declineMethod()
      }
      if (req.method === 'mcpServer/elicitation/request') {
        const mode = typeof p.mode === 'string' && p.mode.trim() ? p.mode.trim() : 'form'
        if (
          mode === 'form' &&
          (p.requestedSchema == null || codexFormFields(p.requestedSchema)?.length === 0) &&
          rt.hasKnowledgeMcp &&
          classifyCodexIIParkElicitation(p, { preCompactOnly: true }) === 'safe_knowledge'
        ) {
          return { action: 'accept', content: {} }
        }
        return { action: 'decline' }
      }
      if (req.method === 'item/mcpToolCall/requestApproval') {
        if (
          rt.hasKnowledgeMcp &&
          isSafeAutoApproveIIParkKnowledgeToolCall(p, { preCompactOnly: true })
        ) {
          return { decision: 'accept' }
        }
        return { decision: 'decline' }
      }
      if (req.method === 'item/permissions/requestApproval') return { permissions: {} }
      if (req.method === 'item/tool/call') return { success: false, errorMessage: 'Tool execution is disabled during knowledge extraction' }
      if (req.method === 'item/tool/requestUserInput') return { answers: {} }
      return { decision: 'decline' }
    }

    // Only the foreground turn's own thread OR an explicitly registered collab subagent thread
    // may ask for approval. Threadless requests while idle or during compaction stay declined;
    // prediction/triage forks and internal compact/memory threads stay declined.
    const isParent = Boolean(
      turn &&
        !turn.compaction &&
        (!reqThreadId || (turn.threadId && reqThreadId === turn.threadId))
    )
    const child =
      !isParent && reqThreadId && !turn?.compaction && !rt.deniedForkThreadIds?.has(reqThreadId)
        ? rt.subagentThreads?.get(reqThreadId)
        : undefined
    if (!isParent && !child) {
      return declineMethod()
    }
    if (child) {
      rt.lastUsedAt = Date.now()
      if (child.status === 'cancelled' || child.stopOnStart) {
        return declineMethod()
      }
    }

    const safeMcpOptions = {
      hasSubagentMcp: rt.hasSubagentMcp && (!rt.officeChat || isParent),
      officeChat: rt.officeChat,
      hasKnowledgeMcp: rt.hasKnowledgeMcp,
      hasBrowserMcp: rt.hasBrowserMcp,
      hasComputerMcp: rt.hasComputerMcp,
      hasWorkbenchMcp: rt.hasWorkbenchMcp,
      permissionMode: rt.permissionMode
    }

    const targetMessageId = child ? child.messageId : turn?.messageId
    const subagentId = child?.id
    const subagentTitle = child?.title ?? undefined
    const effectiveThreadId = reqThreadId ?? turn?.threadId ?? rt.threadId
    const closeTargetThinking = () => {
      if (child) this.closeChildThinking(rt, child)
      else this.closeActiveThinking(rt)
    }

    // Ask-User-Question: NEVER auto-approved even in full_auto!
    if (req.method === 'item/tool/requestUserInput') {
      const questions = Array.isArray(p.questions)
        ? (p.questions as Array<{
            id?: string
            header?: string
            question?: string
            isSecret?: boolean
            options?: Array<{ label?: string; description?: string }>
          }>).filter(q => q && !q.isSecret)
        : []
      if (!targetMessageId || !questions.length) return { answers: {} }
      closeTargetThinking()
      const replies = await Promise.all(questions.map((q, index) => {
        const rawQuestionId = q.id || `q${index + 1}`
        const questionId = randomUUID()
        const options: AskQuestionOption[] = (q.options ?? []).map((o, idx) => ({
          optionId: `opt-${idx + 1}`, ...(o.label ? { label: o.label } : promptLabel('numberedOption', idx + 1)),
          description: o.description
        }))
        return new Promise<unknown>((resolve) => {
          rt.pendingQuestions.set(questionId, {
            questionId,
            rawQuestionId,
            subagentId,
            threadId: effectiveThreadId,
            rpcRequestId: req.id,
            options,
            resolve,
            dismissSilently: () => resolve(SILENT_SERVER_REQUEST_DISMISS)
          })
          this.emitEvent(rt, {
            type: 'ask_question_requested',
            sessionId: rt.sessionId,
            messageId: targetMessageId,
            ...(subagentId ? { subagentId, subagentTitle } : {}),
            question: {
              type: 'ask_question',
              id: `ask-${questionId}`,
              questionId,
              ...(subagentId ? { subagentId, subagentTitle } : {}),
              title: q.header || tMain('adapter.codex.confirmTitle'),
              ...(!q.header && { titleNotice: uiFailure('codexConfirm').mainNotice }),
              question: q.question || tMain('adapter.codex.confirmPrompt'),
              ...(!q.question && { summaryNotice: uiFailure('codexPreference').mainNotice }),
              options,
              allowFreeText: true,
              status: 'pending'
            }
          })
        })
      }))
      if (replies.some((r) => r === SILENT_SERVER_REQUEST_DISMISS)) {
        return new Promise<never>(() => undefined)
      }
      return { answers: Object.assign({}, ...replies.map((r) => (r as { answers: object }).answers)) }
    }

    if (req.method === 'mcpServer/elicitation/request') {
      const mode = typeof p.mode === 'string' && p.mode.trim() ? p.mode.trim() : 'form'
      const serverName =
        typeof p.serverName === 'string'
          ? p.serverName
          : typeof p.mcpServer === 'string'
            ? p.mcpServer
            : typeof p.server === 'string'
              ? p.server
              : ''
      const supplied = typeof p.message === 'string' ? p.message.trim() : ''
      const message = supplied || tMain('adapter.approval.defaultSummary')
      if (mode !== 'form' && mode !== 'url') return { action: 'decline' }
      const fields = mode === 'form' && p.requestedSchema != null ? codexFormFields(p.requestedSchema) : []
      if (!fields) return { action: 'decline' }
      const isKnowledgeServer = /^iipark(?:[-_](?:memory|skill))?$/i.test(serverName)
      const iiparkClass = classifyCodexIIParkElicitation(p, { preCompactOnly: false })
      const isComputerCall = isComputerMcpToolCall(p)

      if (rt.permissionMode === 'plan' && isMutatingComputerMcpToolCall(p)) {
        return { action: 'decline' }
      }

      if (
        mode === 'form' &&
        fields.length === 0 &&
        iiparkClass !== 'destructive_knowledge' &&
        ((rt.permissionMode === 'full_auto' && !isComputerCall) ||
          isSafeNormalTurnCodexMcpToolCall(p, safeMcpOptions) ||
          (isKnowledgeServer && rt.hasKnowledgeMcp && iiparkClass === 'safe_knowledge'))
      ) {
        return { action: 'accept', content: {} }
      }

      const elicitationUrl =
        mode === 'url' && typeof p.url === 'string' && /^https?:\/\//i.test(p.url.trim())
          ? p.url.trim()
          : ''
      if (mode === 'url' && !elicitationUrl) {
        return { action: 'decline' }
      }

      if (!targetMessageId) return { action: 'decline' }

      const approvalId = randomUUID()
      const options: ApprovalOption[] =
        mode === 'url' || fields.length > 0
          ? [
              { optionId: 'allow_once', ...promptLabel('allowOnce'), kind: 'allow_once' },
              { optionId: 'deny', ...promptLabel('deny'), kind: 'reject_once' }
            ]
          : [
              { optionId: 'allow_once', ...promptLabel('allowOnce'), kind: 'allow_once' },
              {
                optionId: 'allow_always',
                ...promptLabel('allowSession'),
                kind: 'allow_always'
              },
              { optionId: 'deny', ...promptLabel('deny'), kind: 'reject_once' }
            ]

      let submitted: ApprovalFormValues | undefined
      const decisionPromise = new Promise<
        ApprovalPromptDecision | typeof SILENT_SERVER_REQUEST_DISMISS
      >((resolve) => {
        markHumanOnlyApproval(approvalId, 'interactive_form')
        rt.pendingApprovals.set(approvalId, {
          approvalId,
          subagentId,
          threadId: effectiveThreadId,
          rpcRequestId: req.id,
          formFields: fields.length ? fields : undefined,
          resolve: (decision, content) => {
            clearHumanOnlyApproval(approvalId)
            submitted = content
            resolve(decision)
          },
          dismissSilently: () => {
            clearHumanOnlyApproval(approvalId)
            resolve(SILENT_SERVER_REQUEST_DISMISS)
          }
        })
      })

      const toolDetail = typeof p.toolName === 'string' ? `${serverName}.${p.toolName}`
        : typeof p.tool === 'string' ? `${serverName}.${p.tool}` : serverName
      const heading = formatBrowserMcpTitle(serverName) ||
        formatComputerMcpTitle(toolDetail) ||
        formatSubagentMcpTitle(toolDetail)
      const appendUrl = mode === 'url' && elicitationUrl && !message.includes(elicitationUrl)
      const summaryNotice = supplied ? undefined : appendUrl
        ? promptHeading(toolHeading({ label: 'approveSummary' }, '\n' + elicitationUrl)).titleNotice
        : uiFailure('approveSummary').mainNotice
      closeTargetThinking()
      this.emitEvent(rt, {
        type: 'approval_requested',
        sessionId: rt.sessionId,
        messageId: targetMessageId,
        ...(subagentId ? { subagentId, subagentTitle } : {}),
        approval: {
          type: 'approval',
          id: `approval-${approvalId}`,
          approvalId,
          ...(subagentId ? { subagentId, subagentTitle } : {}),
          ...(heading ? promptHeading(heading) : serverName ? { title: serverName } : {
            title: tMain('adapter.codex.approvePermission'), titleNotice: uiFailure('approvePermission').mainNotice
          }),
          summary: appendUrl ? `${message}\n${elicitationUrl}` : message,
          ...(summaryNotice && { summaryNotice }),
          ...(fields.length ? { form: { fields } } : {}),
          options,
          status: 'pending'
        }
      })

      const decision = await decisionPromise
      if (decision === SILENT_SERVER_REQUEST_DISMISS) {
        return new Promise<never>(() => undefined)
      }

      if (decision === 'accept' || decision === 'acceptForSession') {
        if (fields.length && !submitted) return { action: 'decline' }
        return mode === 'url' ? { action: 'accept' } : { action: 'accept', content: submitted ?? {} }
      }
      if (decision === 'cancel') {
        return { action: 'cancel' }
      }
      return { action: 'decline' }
    }

    const isDestructiveMcpKnowledge =
      req.method === 'item/mcpToolCall/requestApproval' && isDestructiveIIParkKnowledgeToolCall(p)
    const isComputerMcpApproval =
      req.method === 'item/mcpToolCall/requestApproval' && isComputerMcpToolCall(p)

    if (req.method === 'item/mcpToolCall/requestApproval') {
      if (rt.permissionMode === 'plan' && isMutatingComputerMcpToolCall(p)) {
        return { decision: 'decline' }
      }
      if (!isDestructiveMcpKnowledge) {
        if (
          rt.hasKnowledgeMcp &&
          isSafeAutoApproveIIParkKnowledgeToolCall(p, { preCompactOnly: false })
        ) {
          return { decision: 'accept' }
        }
        if (isSafeNormalTurnCodexMcpToolCall(p, safeMcpOptions)) {
          return { decision: 'accept' }
        }
        if (rt.permissionMode === 'full_auto' && !isComputerMcpApproval) {
          return { decision: 'accept' }
        }
      }
    }

    if (
      req.method !== 'item/commandExecution/requestApproval' &&
      req.method !== 'item/fileChange/requestApproval' &&
      req.method !== 'item/permissions/requestApproval' &&
      req.method !== 'item/mcpToolCall/requestApproval'
    ) {
      return { decision: 'decline' }
    }

    const isPermissionsReq = req.method === 'item/permissions/requestApproval'
    const rawGrantRoot =
      typeof p.grantRoot === 'string' && p.grantRoot.trim() ? p.grantRoot.trim() : undefined
    const rawFilePath =
      typeof p.filePath === 'string' && p.filePath.trim()
        ? p.filePath.trim()
        : typeof p.path === 'string' && p.path.trim()
          ? p.path.trim()
          : undefined
    const filePath = rawGrantRoot ?? rawFilePath
    const workspaceRoot = child?.cwd || rt.cwd

    // 4-mode permission enforcement
    if (rt.permissionMode === 'plan') {
      if (req.method === 'item/fileChange/requestApproval') {
        return { decision: 'decline' }
      }
      if (isPermissionsReq && requestsWriteOrNetworkPermissions(p.permissions)) {
        return { permissions: {} }
      }
    }
    if (rt.permissionMode === 'full_auto' && !isDestructiveMcpKnowledge && !isComputerMcpApproval) {
      if (isPermissionsReq) {
        return { permissions: p.permissions ?? {}, scope: 'turn' }
      }
      return { decision: 'accept' }
    }
    const { paths: changePaths, malformed: hasMalformedChanges } = extractFileChangeApprovalPaths(p)
    const allFileChangePaths = [
      ...(rawGrantRoot ? [rawGrantRoot] : []),
      ...(rawFilePath ? [rawFilePath] : []),
      ...changePaths
    ]
    if (
      rt.permissionMode === 'accept_edits' &&
      req.method === 'item/fileChange/requestApproval' &&
      !hasMalformedChanges &&
      allFileChangePaths.length > 0 &&
      allFileChangePaths.every((candidate) => isPathWithinDir(candidate, workspaceRoot))
    ) {
      return { decision: 'accept' }
    }

    if (!targetMessageId) {
      return isPermissionsReq ? { permissions: {} } : { decision: 'decline' }
    }

    const approvalId = randomUUID()
    const command =
      typeof p.command === 'string'
        ? p.command
        : Array.isArray(p.command)
          ? p.command.map(String).join(' ')
          : undefined

    const mcpToolDetail =
      req.method === 'item/mcpToolCall/requestApproval'
        ? (() => {
            const srv =
              typeof p.serverName === 'string'
                ? p.serverName
                : typeof p.mcpServer === 'string'
                  ? p.mcpServer
                  : typeof p.server === 'string'
                    ? p.server
                    : ''
            const tool =
              typeof p.toolName === 'string'
                ? p.toolName
                : typeof p.tool === 'string'
                  ? p.tool
                  : typeof p.name === 'string'
                    ? p.name
                    : ''
            if (!srv && !tool) return undefined
            return codexToolHeading('mcpToolCall', `${srv ? `${srv}.` : ''}${tool}`)
          })()
        : undefined
    const titleKey = req.method === 'item/commandExecution/requestApproval' ? 'approveCommand'
      : req.method === 'item/fileChange/requestApproval' ? 'approveFileChange' : 'approvePermission'
    const heading = isComputerMcpApproval && mcpToolDetail ? promptHeading(mcpToolDetail)
      : { title: tMain(`adapter.codex.${titleKey}`), titleNotice: uiFailure(titleKey).mainNotice }
    const permissionsSummary = isPermissionsReq
      ? formatCodexPermissionsSummary(p.permissions)
      : undefined
    const computerTargetSummary = isComputerMcpApproval
      ? (() => {
          const args =
            p.arguments && typeof p.arguments === 'object'
              ? (p.arguments as Record<string, unknown>)
              : p.args && typeof p.args === 'object'
                ? (p.args as Record<string, unknown>)
                : null
          if (!args) return undefined
          const parts: string[] = []
          if (typeof args.app === 'string' && args.app.trim()) parts.push(args.app.trim())
          if (typeof args.elementIndex === 'number') parts.push(`#${args.elementIndex}`)
          else if (typeof args.x === 'number' && typeof args.y === 'number') parts.push(`(${args.x}, ${args.y})`)
          if (typeof args.key === 'string' && args.key.trim()) parts.push(args.key.trim())
          if (typeof args.action === 'string' && args.action.trim()) parts.push(args.action.trim())
          if (typeof args.direction === 'string' && args.direction.trim()) parts.push(args.direction.trim())
          return parts.length > 0 ? parts.join(' · ') : undefined
        })()
      : undefined
    const reason = typeof p.reason === 'string' && p.reason.trim()
    const target = command || filePath || computerTargetSummary
    const generated = reason ? undefined : permissionsSummary || (!target && mcpToolDetail)
    const summary = reason || permissionsSummary?.title || target || mcpToolDetail?.title ||
      tMain('adapter.approval.defaultSummary')
    const summaryNotice = generated ? promptHeading(generated).titleNotice :
      !reason && !target ? uiFailure('approveSummary').mainNotice : undefined

    const options: ApprovalOption[] = [
      { optionId: 'allow_once', ...promptLabel('allowOnce'), kind: 'allow_once' },
      { optionId: 'allow_always', ...promptLabel('allowSession'), kind: 'allow_always' },
      { optionId: 'deny', ...promptLabel('deny'), kind: 'reject_once' }
    ]

    const humanOnlyReason = isComputerMcpApproval
      ? 'computer_use'
      : isDestructiveMcpKnowledge
        ? 'destructive_knowledge'
        : isPermissionsReq
          ? 'permission_escalation'
          : null
    const decisionPromise = new Promise<
      ApprovalPromptDecision | typeof SILENT_SERVER_REQUEST_DISMISS
    >((resolve) => {
      if (humanOnlyReason) markHumanOnlyApproval(approvalId, humanOnlyReason)
      rt.pendingApprovals.set(approvalId, {
        approvalId,
        subagentId,
        threadId: effectiveThreadId,
        rpcRequestId: req.id,
        resolve: (value) => {
          clearHumanOnlyApproval(approvalId)
          resolve(value)
        },
        dismissSilently: () => {
          clearHumanOnlyApproval(approvalId)
          resolve(SILENT_SERVER_REQUEST_DISMISS)
        }
      })
    })

    closeTargetThinking()
    this.emitEvent(rt, {
      type: 'approval_requested',
      sessionId: rt.sessionId,
      messageId: targetMessageId,
      ...(subagentId ? { subagentId, subagentTitle } : {}),
      approval: {
        type: 'approval',
        id: `approval-${approvalId}`,
        approvalId,
        ...(subagentId ? { subagentId, subagentTitle } : {}),
        ...heading,
        summary,
        ...(summaryNotice && { summaryNotice }),
        command,
        filePath,
        options,
        status: 'pending'
      }
    })

    const decision = await decisionPromise
    if (decision === SILENT_SERVER_REQUEST_DISMISS) {
      return new Promise<never>(() => undefined)
    }

    if (isPermissionsReq) {
      if (decision === 'accept' || decision === 'acceptForSession') {
        return {
          permissions: p.permissions ?? {},
          scope: decision === 'acceptForSession' ? 'session' : 'turn'
        }
      }
      return { permissions: {} }
    }

    return { decision }
  }
}
