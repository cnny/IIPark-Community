import { uiError, promptLabel, promptHeading, subagentTitleParts, officeToolTitleParts, toolHeading, type ToolHeading, uiFailure, uiException, turnFailure } from '../ui-error.js'
import type { ToolTitlePart } from '../../shared/main-display.js'
import { isolatedSession, prepareSessionOverlay, providerSession, threadContinuation, type SessionOptions } from './edition-session.js'
import { textDelta } from '../workspace/checkpoints.js'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { clearHumanOnlyApproval, markHumanOnlyApproval } from './approval-policy.js'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { agentName, computeCacheHitRate, isCustomAgentKind, readTokenUsage, redactSecretsInText, type AgentKind, type TokenUsage } from '@iipark/protocol'
import type {
  AgentCapabilitiesSnapshot,
  AgentModelCatalog,
  AgentNativeCommand,
  AgentStreamEvent,
  AppSettings,
  ApprovalDecision,
  ApprovalFormField,
  ApprovalFormValues,
  ApprovalOption,
  AskQuestionOption,
  AvailableSkillItem,
  FileChangeRecord,
  LocalAttachment,
  ModelOption,
  NativeSubagent,
  AgentPermissionMode,
  PlanStep,
  PromptMentionRef,
  PromptNativeCommandRef,
  PromptSkillRef,
  ReasoningEffort,
  ResponseResource,
  RespondAskQuestionInput,
  SessionUsage,
  SendMessageInput,
  IIParkMcpEnv
} from '../../shared/types.js'
import { isVisionImageAttachment, resolveVisionImageMime } from '../../shared/attachments.js'
import {
  isComputerServerName,
  parsePrefixedComputerMcpTool,
  resolveCanonicalComputerToolName
} from '../../shared/computer-tools.js'
import {
  BOT_MCP_TOOL_NAMES,
  SUBAGENT_MCP_TOOL_NAMES,
  SUBAGENT_SERVER_KEYS,
  extractTrustedAcpToolMeta,
  hasDisallowedSubagentInputKey,
  isComputerMcpToolCall,
  isDestructiveIIParkKnowledgeToolCall,
  isMutatingComputerMcpToolCall,
  isSafeAutoApproveComputerMcpToolCall,
  isSafeAutoApproveSubagentMcpToolCall,
  isSafeAutoApproveIIParkKnowledgeToolCall,
  isSubagentMcpToolName,
  parseStrictMcpWrapperInput,
  parseToolCallInputObject,
  readConsistentNonEmptyString
} from '../../shared/knowledge-extraction.js'
import { t, promptText, tMain, type MainTranslationKey } from '../i18n.js'
import { AGENT_BINARIES, defaultModelEffort, EFFORT_ORDER } from '../../shared/agents.js'
import { acpArguments } from './external-agents.js'
import { acpModelCatalog, applyAcpModel, applyAcpOptions, checkAcpAccess, cursorModelCatalog, isAcpPlanMode, type AcpSessionOptions } from './acp-options.js'
import { codexFormContent, codexFormFields } from './codex-elicitation.js'
import { structured, visible } from './codex-response.js'
import {
  acpContent, acpStructuredOutput, acpToolKind, hermesDelegations, hermesSources,
  kiroMcpTitle, nativeMediaLink, workBuddyGoal, workBuddyMember, workBuddyResult, workBuddyRoster
} from './acp-response.js'
import { resolveContextWindow3Tier } from './context-window.js'
import { AcpRequestTimeoutError, AcpRpcError } from './orca-acp/acp-errors.js'
import { AcpAgentConnection } from './orca-acp/acp-agent-connection.js'
import { acpProcessEnvironment } from './orca-acp/acp-launch.js'
import { accountWorkingHome, isLocalAccount } from './agent-environment.js'
import { acpCommandName, acpSessionSlashCommand, escapeAgyContextCommands, isAcpWithheldCommand } from './orca-acp/acp-session-slash-command.js'
import { fileInside } from './orca-acp/acp-file-mention-links.js'
import { checkAgyAccount, checkAgyDirectoryAsync, checkAgyFileAsync, createAgyOverlay } from './agy-session-storage.js'
import { IncrementalTextRedactor, buildFastMediaDedupeKey } from './incremental-redactor.js'
import { antigravitySkillFiles } from './orca-acp/antigravity-chat-user-skills.js'
import { automaticSkills, libraryGuide, nativeSkillProvider, prepareSkillLinks, selectedSkillGuide } from './library-skills.js'
import { isOrchestrationSkill, ORCHESTRATION_REQUEST } from './orchestration.js'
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
  type ComputerMcpConfig,
  type LocalKnowledgeMcpConfig,
  type SubagentMcpConfig,
  type WorkbenchMcpConfig
} from './types.js'

const AGY_VARIANT = new RegExp(`^(.+)-(${EFFORT_ORDER.join('|')}|off)$`)

const DEFAULT_IDLE_TTL_MS = 30 * 60 * 1000
const DEFAULT_IN_MEMORY_IDLE_TTL_MS = 10 * 60 * 1000
const DEFAULT_IDLE_SWEEP_INTERVAL_MS = 5 * 60 * 1000
const DEFAULT_MAX_RUNTIMES = 16
const DEFAULT_MAX_IN_MEMORY_RUNTIMES = 24
const DEFAULT_CATALOG_CACHE_TTL_MS = 5 * 60 * 1000

const RESOURCE_LINK_ERROR_RE =
  /\bresource[_\s-]?link\b|\b(?:unsupported|unknown|unrecognized|invalid)\s+(?:content[\s_-]*(?:block|part|item|type)|block[\s_-]*type|prompt[\s_-]*(?:block|part|item|type)|resource(?:[\s_-]*type)?)\b|\b(?:content|prompt)\s+(?:block|part|item)\b[^.\n]{0,40}\b(?:unsupported|not\s+supported|unknown|invalid)\b/i

type AcpMessage = { method: string; params: unknown }
type AcpKind = Exclude<AgentKind, 'codex'>

export interface AgyAdapterOptions {
  resolveVersion?: () => string | null
  kind?: AcpKind
  onQuotaUpdate?: (kind: AcpKind, payload: unknown) => void
  idleTtlMs?: number
  inMemoryIdleTtlMs?: number
  idleSweepIntervalMs?: number
  maxRuntimes?: number
  maxInMemoryRuntimes?: number
  catalogCacheTtlMs?: number
  resolveAgyAccountKey?: () => string
}

export function isUnsupportedResourceLinkError(message: string): boolean {
  return RESOURCE_LINK_ERROR_RE.test(message)
}

const AGY_WORKFLOW_HINT_KEYS: Record<string, MainTranslationKey> = {
  goal: 'agy.workflow.goal',
  compact: 'agy.workflow.compact',
  schedule: 'agy.workflow.schedule',
  browser: 'agy.workflow.browser',
  plan: 'agy.workflow.plan',
  'grill-me': 'agy.workflow.grillMe',
  teamwork: 'agy.workflow.teamwork',
  learn: 'agy.workflow.learn',
  boost: 'agy.workflow.boost',
  swarm: 'agy.workflow.swarm'
}

export function parseAcpCommands(raw: unknown, agentType: AcpKind, skillFiles?: ReadonlyMap<string, string>): AgentNativeCommand[] {
  if (!Array.isArray(raw)) return []
  const commands: AgentNativeCommand[] = []
  const seen = new Set<string>()

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const rawName = typeof rec.name === 'string' ? rec.name.replace(/^\/+/, '').trim() : ''
    if (!rawName || seen.has(rawName) || isAcpWithheldCommand(agentType, rawName)) continue
    seen.add(rawName)

    const description =
      typeof rec.description === 'string' ? rec.description.trim() : ''
    const inputObj =
      rec.input && typeof rec.input === 'object'
        ? (rec.input as Record<string, unknown>)
        : undefined
    const rawHint =
      typeof inputObj?.hint === 'string' && inputObj.hint.trim()
        ? inputObj.hint.trim()
        : undefined

    const hintKey = agentType === 'antigravity' && Object.hasOwn(AGY_WORKFLOW_HINT_KEYS, rawName)
      ? AGY_WORKFLOW_HINT_KEYS[rawName] : undefined
    const localizedHint = hintKey ? tMain(hintKey) : undefined
    const command = acpSessionSlashCommand({
      name: rawName,
      description: description || localizedHint || rawName,
      ...(rawHint ? { input: { hint: rawHint } } : {}),
      ...(rec._meta && typeof rec._meta === 'object' ? { _meta: rec._meta } : {})
    }, agentType)
    const file = skillFiles?.get(rawName)
    if (file) {
      command.kind = 'skill'
      command.path = file
    }
    if (!command.inputHint && localizedHint) command.inputHint = localizedHint
    commands.push(command)
  }

  return commands
}

export function agyCommandsToSkills(commands: AgentNativeCommand[]): AvailableSkillItem[] {
  return commands
    .filter((c) => c.kind === 'skill')
    .map((c) => ({
      slug: c.name,
      name: c.name,
      description: c.description || c.name,
      path: c.path || '',
      source: 'local' as const,
      agentType: c.agentType
    }))
}

interface PendingAgyApproval {
  approvalId: string
  fields?: ApprovalFormField[]
  subagentId?: string
  options: ApprovalOption[]
  resolve: (result: unknown) => void
}

type AcpQuestionResponse = {
  outcome:
    | { outcome: 'selected'; optionId: string; optionIds?: string[]; freeText?: string }
    | { outcome: 'cancelled' }
}

interface PendingAgyQuestion {
  questionId: string
  subagentId?: string
  options: AskQuestionOption[]
  allowMultiple?: boolean
  allowFreeText?: boolean
  resolve: (result: AcpQuestionResponse) => void
}

export interface ParsedStructuredAskQuestion {
  question: string
  header?: string
  options: AskQuestionOption[]
  allowMultiple: boolean
}

export function parseStructuredAskQuestions(
  rawInput: Record<string, unknown> | undefined
): ParsedStructuredAskQuestion[] {
  if (!rawInput) return []
  const rawList = Array.isArray(rawInput.questions)
    ? rawInput.questions
    : typeof rawInput.question === 'string' && rawInput.question.trim()
      ? [rawInput]
      : []
  const parsed: ParsedStructuredAskQuestion[] = []
  for (const item of rawList) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const qText = readFirstString(rec, ['question', 'prompt', 'title', 'text'])
    if (!qText) continue
    const header = readFirstString(rec, ['header', 'label', 'title'])
    const rawOpts = Array.isArray(rec.options)
      ? rec.options
      : Array.isArray(rec.choices)
        ? rec.choices
        : []
    const options: AskQuestionOption[] = []
    for (let idx = 0; idx < rawOpts.length; idx++) {
      const entry = rawOpts[idx]
      if (typeof entry === 'string' && entry.trim()) {
        options.push({ optionId: `opt-${idx + 1}`, label: entry.trim() })
      } else if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const optRec = entry as Record<string, unknown>
        const label = readFirstString(optRec, ['label', 'name', 'title', 'text', 'value'])
        if (!label) continue
        const optId = readFirstString(optRec, ['optionId', 'id', 'value']) ?? `opt-${idx + 1}`
        const description = readFirstString(optRec, ['description', 'detail', 'subtitle'])
        options.push({ optionId: optId, label, ...(description ? { description } : {}) })
      }
    }
    const allowMultiple = Boolean(
      rec.is_multi_select ?? rec.isMultiSelect ?? rec.multiSelect ?? rec.multi_select ?? rec.allowMultiple
    )
    parsed.push({
      question: qText.trim(),
      ...(header && header.trim() !== qText.trim() ? { header: header.trim() } : {}),
      options,
      allowMultiple
    })
  }
  return parsed
}

function formatAgyAskQuestionFallbackMarkdown(questions: ParsedStructuredAskQuestion[]): string {
  return questions
    .map((q) => {
      const lines = [q.question, ...q.options.map((opt, idx) => `- [${idx + 1}] ${opt.label}`)]
      return lines.join('\n')
    })
    .join('\n\n')
    .trim()
}

function normalizeAcpToolKey(nameOrTitle: string | undefined): string {
  return (nameOrTitle ?? '')
    .replace(/^Run\s+/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
}

function isAskQuestionToolName(nameOrTitle: string | undefined): boolean {
  const key = normalizeAcpToolKey(nameOrTitle)
  return (
    key === 'askquestion' ||
    key === 'askuserquestion' ||
    key === 'askuser' ||
    key === 'requestuserinput'
  )
}

function isPlanExitToolName(nameOrTitle: string | undefined, kind?: string): boolean {
  if (typeof kind === 'string' && kind.trim().toLowerCase() === 'switch_mode') return true
  const key = normalizeAcpToolKey(nameOrTitle)
  return key === 'exitplanmode' || key === 'switchmode'
}

export function extractPlanStepsFromToolInput(
  toolNameOrTitle: string | undefined,
  rawInput: Record<string, unknown> | undefined
): PlanStep[] | null {
  if (!rawInput) return null
  const key = normalizeAcpToolKey(toolNameOrTitle)
  const isTodoTool =
    key === 'updatesteps' ||
    key === 'todowrite' ||
    key === 'settodolist' ||
    key === 'updatetodos' ||
    key === 'updateplan' ||
    key === 'writetodos'
  if (!isTodoTool) return null
  const list = Array.isArray(rawInput.steps)
    ? rawInput.steps
    : Array.isArray(rawInput.todos)
      ? rawInput.todos
      : Array.isArray(rawInput.items)
        ? rawInput.items
        : Array.isArray(rawInput.plan)
          ? rawInput.plan
          : null
  if (!list) return null
  const steps: PlanStep[] = []
  for (let idx = 0; idx < list.length; idx++) {
    const raw = list[idx]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const rec = raw as Record<string, unknown>
    const content = readFirstString(rec, ['title', 'content', 'step', 'subject', 'text', 'description', 'activeForm'])
    if (!content) continue
    const st = String(rec.status ?? 'pending').toLowerCase().replace(/[^a-z_]/g, '')
    const status: PlanStep['status'] =
      st === 'completed' || st === 'done' || st === 'skipped'
        ? 'completed'
        : st === 'in_progress' || st === 'inprogress' || st === 'running' || st === 'active'
          ? 'in_progress'
          : 'pending'
    const pr = String(rec.priority ?? '').toLowerCase()
    const priority: PlanStep['priority'] =
      pr === 'high' || pr === 'medium' || pr === 'low' ? pr : undefined
    const id = readFirstString(rec, ['id']) ?? `plan-${idx + 1}`
    steps.push({ id, content: content.trim(), status, ...(priority ? { priority } : {}) })
  }
  return steps
}

function isQuietChecklistOrFocusTool(nameOrTitle: string | undefined): boolean {
  const key = normalizeAcpToolKey(nameOrTitle)
  return (
    key === 'updatesteps' ||
    key === 'updatefocus' ||
    key === 'todowrite' ||
    key === 'settodolist' ||
    key === 'updatetodos'
  )
}

// Only used to route interactive questions. A permission name is always
// provider text, even when it matches a built-in action in some language.
function isGenericPermissionOptionLabel(name: string | undefined): boolean {
  if (!name?.trim()) return true
  const normalized = name.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  return (
    normalized === 'allow' ||
    normalized === 'allow once' ||
    normalized === 'allow always' ||
    normalized === 'approve' ||
    normalized === 'approve once' ||
    normalized === 'approve always' ||
    normalized === 'accept' ||
    normalized === 'accept once' ||
    normalized === 'accept for session' ||
    normalized === 'reject' ||
    normalized === 'reject once' ||
    normalized === 'reject always' ||
    normalized === 'deny' ||
    normalized === 'decline' ||
    normalized === 'cancel' ||
    normalized === 'yes' ||
    normalized === 'no'
  )
}

interface AcpToolState {
  name: string
  title: string
  output: string
  redactor?: IncrementalTextRedactor
  kind?: string
  mcpServer?: string
  toolName?: string
  input?: Record<string, unknown>
  mediaIds?: Set<string>
  mediaFastKeys?: Set<string>
  resources?: ResponseResource[]
  structuredOutput?: string
  status?: 'completed' | 'failed'
}

interface AcpSubagentState {
  id: string
  parentSubagentId: string | null
  messageId: string
  title: string | null
  description: string | null
  role: string | null
  model?: string
  cwd?: string | null
  status: string
  synthetic?: boolean
  realSessionId?: string | null
  activeThinkingId: string | null
  activeTextId: string | null
  emittedSessionMessages: Set<string>
  onImage?: AgentTurnCallbacks['onImage']
  startedTools: Map<string, AcpToolState>
  cursorSteps?: PlanStep[]
}

const TERMINAL_ACP_SUBAGENT_STATUSES = new Set<string>([
  'completed',
  'end_turn',
  'idle',
  'errored',
  'error',
  'failed',
  'cancelled',
  'canceled',
  'stopped',
  'shutdown',
  'refusal',
  'max_tokens',
  'max_turn_requests'
])

interface AcpPromptResult {
  usage?: Record<string, unknown>
  stopReason?: string
  compacted?: boolean
}

function readAcpUsageNumber(raw: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const val = raw[key]
    if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val
  }
  return undefined
}

function readAcpRawUsageFields(raw: Record<string, unknown>) {
  const inputDetails =
    raw.input_tokens_details && typeof raw.input_tokens_details === 'object' && !Array.isArray(raw.input_tokens_details)
      ? (raw.input_tokens_details as Record<string, unknown>)
      : raw.prompt_tokens_details && typeof raw.prompt_tokens_details === 'object' && !Array.isArray(raw.prompt_tokens_details)
        ? (raw.prompt_tokens_details as Record<string, unknown>)
        : raw.inputTokensDetails && typeof raw.inputTokensDetails === 'object' && !Array.isArray(raw.inputTokensDetails)
          ? (raw.inputTokensDetails as Record<string, unknown>)
          : raw.promptTokensDetails && typeof raw.promptTokensDetails === 'object' && !Array.isArray(raw.promptTokensDetails)
            ? (raw.promptTokensDetails as Record<string, unknown>)
            : undefined
  const inputTokens = readAcpUsageNumber(raw, ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens'])
  const outputTokens = readAcpUsageNumber(raw, ['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens'])
  const cachedTokens =
    readAcpUsageNumber(raw, [
      'cachedReadTokens',
      'cachedInputTokens',
      'cached_input_tokens',
      'cache_read_tokens',
      'cache_read_input_tokens',
      'cacheReadInputTokens',
      'cached_tokens',
      'cachedTokens'
    ]) ?? (inputDetails ? readAcpUsageNumber(inputDetails, ['cached_tokens', 'cachedTokens']) : undefined)
  const cacheWriteTokens = readAcpUsageNumber(raw, [
    'cacheWriteTokens',
    'cachedWriteTokens',
    'cache_write_tokens',
    'cache_creation_input_tokens',
    'cacheCreationInputTokens'
  ])
  return { inputTokens, outputTokens, cachedTokens, cacheWriteTokens }
}

/**
 * Antigravity and Claude report uncached-only `inputTokens` separately from cached tokens.
 * OpenAI-style ACP backends (Cursor/OpenCode/Copilot/Kimi/etc.) include cached tokens inside
 * `inputTokens` unless Anthropic-style uncached keys or `cachedTokens > inputTokens` indicate otherwise.
 */
function acpInputIncludesCached(
  kind: AcpKind,
  raw: Record<string, unknown> | null | undefined,
  inputTokens?: number,
  cachedTokens?: number,
  cacheWriteTokens?: number
): boolean {
  if (kind === 'antigravity' || kind === 'claude') return false
  if (
    raw &&
    (raw.cache_read_input_tokens !== undefined ||
      raw.cacheReadInputTokens !== undefined ||
      raw.cache_creation_input_tokens !== undefined ||
      raw.cacheCreationInputTokens !== undefined)
  ) {
    return false
  }
  if ((cacheWriteTokens ?? 0) > 0) return false
  if (cachedTokens !== undefined && inputTokens !== undefined && cachedTokens > inputTokens) return false
  return true
}

const ACP_COMPACTION_UPDATE_KINDS = new Set([
  'context_compaction',
  'context_compacted',
  'compaction',
  'compacted',
  'session_compacted',
  'compact_boundary',
  'checkpoint',
  'context_checkpoint'
])

function isAcpCompactionUpdate(
  kind: string,
  update: Record<string, unknown>,
  updateMeta?: Record<string, unknown>
): boolean {
  if (ACP_COMPACTION_UPDATE_KINDS.has(kind.toLowerCase())) return true
  if (update.compacted === true || update.type === 'compact_boundary' || update.subtype === 'compact_boundary') {
    return true
  }
  if (updateMeta?.compacted === true) return true
  const claudeMeta =
    updateMeta?.claudeCode && typeof updateMeta.claudeCode === 'object' && !Array.isArray(updateMeta.claudeCode)
      ? (updateMeta.claudeCode as Record<string, unknown>)
      : undefined
  if (claudeMeta?.type === 'compact_boundary' || claudeMeta?.subtype === 'compact_boundary' || claudeMeta?.compacted === true) {
    return true
  }
  return false
}

interface AcpPromptEntry {
  accepted: boolean
  settled: boolean
  predecessor?: AcpPromptEntry | null
  handedOffTo?: AcpPromptEntry | null
  onAccepted?: () => void
  outcome?: { ok: true; res: AcpPromptResult | null } | { ok: false; err: unknown }
  promise: Promise<{ ok: true; res: AcpPromptResult | null } | { ok: false; err: unknown }>
}

interface ActiveAcpPromptTracker {
  inFlight: Set<AcpPromptEntry>
  latest: AcpPromptEntry | null
  lastResult: AcpPromptResult | null
  lastUsage: Record<string, unknown> | null
  accumulatedUsage: TokenUsage | null
  lastAcceptedError: { error: unknown } | null
  abortRequested: boolean
  signal?: AbortSignal
  isAborted: () => boolean
  abortWaiters: Set<() => void>
  resolveDrained: () => void
  drained: Promise<void>
}

function mergeTokenUsage(acc: TokenUsage | null, next: TokenUsage | null): TokenUsage | null {
  if (!next) return acc
  if (!acc) return { ...next }
  const sumNullable = (a: number | null, b: number | null): number | null =>
    a === null && b === null ? null : (a ?? 0) + (b ?? 0)
  const mergedCacheWrite = sumNullable(acc.cacheWriteTokens ?? null, next.cacheWriteTokens ?? null)
  return {
    inputTokens: sumNullable(acc.inputTokens, next.inputTokens),
    outputTokens: sumNullable(acc.outputTokens, next.outputTokens),
    cachedTokens: sumNullable(acc.cachedTokens, next.cachedTokens),
    ...(mergedCacheWrite !== null ? { cacheWriteTokens: mergedCacheWrite } : {}),
    reasoningTokens: sumNullable(acc.reasoningTokens, next.reasoningTokens),
    totalTokens: acc.totalTokens + next.totalTokens
  }
}

function createAcpPromptTracker(signal?: AbortSignal): ActiveAcpPromptTracker {
  let resolveDrained!: () => void
  const drained = new Promise<void>((resolve) => {
    resolveDrained = resolve
  })
  const tracker: ActiveAcpPromptTracker = {
    inFlight: new Set(),
    latest: null,
    lastResult: null,
    lastUsage: null,
    accumulatedUsage: null,
    lastAcceptedError: null,
    abortRequested: false,
    signal,
    isAborted: () => Boolean(tracker.abortRequested || tracker.signal?.aborted),
    abortWaiters: new Set(),
    resolveDrained,
    drained
  }
  return tracker
}

function unlinkPromptEntry(entry: AcpPromptEntry): void {
  const pred = entry.predecessor
  const next = entry.handedOffTo
  if (pred && pred.handedOffTo === entry) {
    pred.handedOffTo = next ?? null
  }
  if (next && next.predecessor === entry) {
    next.predecessor = pred ?? null
  }
  entry.predecessor = null
  entry.handedOffTo = null
}

function trackAcpPrompt(
  tracker: ActiveAcpPromptTracker,
  reqPromise: Promise<AcpPromptResult | null>,
  initialAccepted: boolean,
  options?: {
    predecessor?: AcpPromptEntry | null
    onAccepted?: () => void
    agentKind?: AcpKind
  }
): AcpPromptEntry {
  let resolveSettled!: (
    outcome: { ok: true; res: AcpPromptResult | null } | { ok: false; err: unknown }
  ) => void
  const settled = new Promise<
    { ok: true; res: AcpPromptResult | null } | { ok: false; err: unknown }
  >((resolve) => {
    resolveSettled = resolve
  })
  const predecessor = options?.predecessor ?? null
  const entry: AcpPromptEntry = {
    accepted: initialAccepted,
    settled: false,
    predecessor,
    handedOffTo: null,
    onAccepted: options?.onAccepted,
    promise: settled
  }
  if (predecessor && !predecessor.settled) {
    predecessor.handedOffTo = entry
  }
  tracker.inFlight.add(entry)
  tracker.latest = entry

  const markAccepted = (target: AcpPromptEntry): void => {
    if (target.accepted) return
    target.accepted = true
    target.onAccepted?.()
  }

  void reqPromise.then(
    (res) => {
      entry.settled = true
      const resolved = res ?? null
      const outcome = { ok: true as const, res: resolved }
      entry.outcome = outcome
      tracker.inFlight.delete(entry)
      if (tracker.latest === entry) {
        tracker.latest = [...tracker.inFlight].at(-1) ?? null
      }
      if (resolved?.usage) {
        tracker.lastUsage = resolved.usage
        const rawFields = readAcpRawUsageFields(resolved.usage)
        const includesCached = options?.agentKind
          ? acpInputIncludesCached(
              options.agentKind,
              resolved.usage,
              rawFields.inputTokens,
              rawFields.cachedTokens,
              rawFields.cacheWriteTokens
            )
          : undefined
        tracker.accumulatedUsage = mergeTokenUsage(
          tracker.accumulatedUsage,
          readTokenUsage(resolved.usage, includesCached !== undefined ? { inputIncludesCached: includesCached } : undefined)
        )
      }
      // Baton-handoff ACP servers (including Antigravity `agy acp`) immediately resolve the
      // previous `session/prompt` when a concurrent steer `session/prompt` arrives and keep
      // the new `session/prompt` open until the combined turn completes.
      const handedOffTo = entry.handedOffTo
      if (handedOffTo && !handedOffTo.settled && !tracker.isAborted()) {
        markAccepted(handedOffTo)
      }
      if (!entry.accepted && !tracker.isAborted() && resolved?.stopReason !== 'cancelled') {
        markAccepted(entry)
      }
      unlinkPromptEntry(entry)
      if (entry.accepted) {
        if (tracker.inFlight.size === 0 || !tracker.lastResult) {
          tracker.lastResult = resolved
        }
        tracker.lastAcceptedError = null
      }
      resolveSettled(outcome)
      if (tracker.inFlight.size === 0) {
        tracker.resolveDrained()
      }
    },
    (err) => {
      entry.settled = true
      const outcome = { ok: false as const, err }
      entry.outcome = outcome
      tracker.inFlight.delete(entry)
      if (tracker.latest === entry) {
        tracker.latest = [...tracker.inFlight].at(-1) ?? null
      }
      unlinkPromptEntry(entry)
      if (entry.accepted) {
        tracker.lastAcceptedError = { error: err }
      }
      resolveSettled(outcome)
      if (tracker.inFlight.size === 0) {
        tracker.resolveDrained()
      }
    }
  )
  return entry
}

interface ActiveAcpTurn {
  messageId: string
  meetingImages?: boolean
  officeActions?: { tools: string[]; calls: Set<string> }
  /** ACP sessionId owning this turn (prevents late notifications from timed-out forks bleeding in) */
  acpSessionId?: string
  turnId: string
  startedAtMs: number
  callbacks: AgentTurnCallbacks
  /** When true (zero-spawn forked triage turn), auto-cancel all permission/question requests silently */
  declineAllApprovals?: boolean
  /** When true (pre-compact warm extraction), allow ONLY safe non-destructive iipark knowledge MCP calls */
  knowledgeExtractionOnly?: boolean
  /** Single-invocation prompt occupancy captured from live ACP usage_update (prevents multi-step sum inflation) */
  lastUsageUpdateUsed?: number
  lastUsageUpdateWindow?: number
  requestCredits?: number
  creditRequestId?: string
  lastUsagePercentage?: number
  /** True when the ACP server emitted a compaction or checkpoint event during this turn. */
  compacted?: boolean
  /** Tracks the initial `session/prompt` and any concurrent mid-turn steer `session/prompt` calls. */
  promptTracker?: ActiveAcpPromptTracker
  /** These tools update the plan without appending a visible tool block. */
  quietToolIds?: Set<string>
  quietToolAfterText?: boolean
  /** Expected plain-Markdown question copies emitted by `agy acp` after structured `ask_question` tool calls. */
  pendingAskQuestionFallbackTexts?: string[]
  activeThinkingId: string | null
  activeTextId: string | null
  startedTools: Map<string, AcpToolState>
  cursorSteps?: PlanStep[]
}

interface AcpInitCapabilities {
  supportsQuota: boolean
  supportsKiroUsage: boolean
  supportsSessionClose: boolean
  supportsResume: boolean
  supportsFork: boolean
  supportsAdditionalDirectories: boolean
}

interface AcpProcessLease {
  key: string
  client: AcpAgentConnection
  initPromise: Promise<AcpInitCapabilities>
  capabilities: AcpInitCapabilities | null
  accountKey: string
  envFingerprint: string
  overlay: PreparedAgySessionOverlay | null
  skillLinks?: ReturnType<typeof prepareSkillLinks>
  skillFiles?: ReadonlyMap<string, string>
  sessions: Set<AcpSessionRuntime>
  everMultiplexed: boolean
  sessionCreateChain: Promise<void>
  pendingSessionCreateRt: AcpSessionRuntime | null
}

interface AcpSessionRuntime {
  sessionId: string
  processLease?: AcpProcessLease
  libraryCatalog?: string
  inMemoryThread?: boolean
  skillLinks?: ReturnType<typeof prepareSkillLinks>
  employeeLocalOnly: boolean
  client: AcpAgentConnection
  skillFiles?: ReadonlyMap<string, string>
  acpSessionId: string | null
  supportsQuota?: boolean
  supportsKiroUsage?: boolean
  supportsSessionClose: boolean
  supportsResume: boolean
  supportsFork: boolean
  supportsAdditionalDirectories: boolean
  options: AcpSessionOptions
  cwd: string
  permissionMode: AgentPermissionMode
  appliedPermissionMode?: AgentPermissionMode | null
  appliedModeId: string | null
  appliedModelId: string | null
  appliedModelKey: string | null
  appliedEffort?: ReasoningEffort | null
  hasKnowledgeMcp: boolean
  hasIIParkMcp: boolean
  hasComputerMcp: boolean
  hasWorkbenchMcp: boolean
  hasSubagentMcp: boolean
  officeChat: boolean
  usesEagerConfigFile: boolean
  agyGeminiDir?: string | null
  overlay?: PreparedAgySessionOverlay | null
  skillsBaseDir?: string | null
  lastContextWindow?: number
  cumulativeUsage?: {
    inputTokens: number
    cachedTokens: number
    cacheWriteTokens: number
    outputTokens: number
    hasCachedTelemetry: boolean
    inputIncludesCached: boolean
  }
  needsPostCompactContextRefresh?: boolean
  sessionDeliveredSystemPrompt?: boolean
  continuationReady?: boolean
  officeTurnToken?: string
  meetingContext?: string
  runtimeFingerprint: string
  envFingerprint: string
  accountKey: string
  lastUsedAt: number
  lastTurnCompletedAt: number
  initializing: boolean
  suppressUpdates: boolean
  availableCommands: AgentNativeCommand[]
  onEvent: (event: AgentStreamEvent) => void
  activeTurn: ActiveAcpTurn | null
  abandonedForkIds: Set<string>
  handledAskQuestionToolIds: Set<string>
  subagents: Map<string, AcpSubagentState>
  subagentAliases: Map<string, string>
  pendingApprovals: Map<string, PendingAgyApproval>
  pendingQuestions: Map<string, PendingAgyQuestion>
}

function envFingerprintOf(
  bin: string,
  extraEnv: Record<string, string>,
  agyGeminiDir?: string | null,
  accountKey?: string | null
): string {
  const sortedEnv = Object.entries(extraEnv)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\0')
  return createHash('sha256').update(`${agyGeminiDir ?? ''}\0${accountKey ?? ''}\0${bin}\0${sortedEnv}`).digest('hex')
}

// ACP discovers commands from the workspace as well as the space's Gemini directory.
function commandScope(cwd: string, envFingerprint: string): string {
  return `${path.resolve(cwd)}\0${envFingerprint}`
}

function deriveAgyBoardMcpUrl(mcpUrl: string): string {
  const trimmed = mcpUrl.trim().replace(/\/+$/, '')
  if (/\/mcp\/board$/i.test(trimmed)) return trimmed
  if (/\/mcp(?:\/[a-z0-9_-]+)?$/i.test(trimmed)) {
    return trimmed.replace(/\/mcp(?:\/[a-z0-9_-]+)?$/i, '/mcp/board')
  }
  return `${trimmed}/mcp/board`
}

function deriveAgyServerKnowledgeUrl(mcpUrl: string, kind: 'memory' | 'skill'): string {
  const trimmed = mcpUrl.trim().replace(/\/+$/, '')
  if (/\/mcp(?:\/[a-z0-9_-]+)?$/i.test(trimmed)) {
    return trimmed.replace(/\/mcp(?:\/[a-z0-9_-]+)?$/i, `/mcp/${kind}`)
  }
  return `${trimmed}/mcp/${kind}`
}

const AGY_MANAGED_MCP_SERVER_KEYS = [
  'iipark',
  'iipark-memory',
  'iipark-skill',
  'iipark_memory',
  'iipark_skill',
  'iipark-subagent',
  'iipark_subagent',
  'iipark-office',
  'iipark_office',
  'iipark-turn',
  'iipark_turn'
] as const

const OFFICE_TURN_SERVER = 'iipark-turn'

function subagentServerName(config: SubagentMcpConfig): string {
  return config.officeTurnTools ? OFFICE_TURN_SERVER : config.officeChat ? 'iipark-office' : 'iipark-subagent'
}

function buildEagerSubagentMcpEntry(subagentMcp: SubagentMcpConfig): Record<string, unknown> {
  const tools: Record<string, { eager: true }> = {}
  for (const name of subagentMcp.officeTurnTools ?? (subagentMcp.officeChat ? BOT_MCP_TOOL_NAMES : SUBAGENT_MCP_TOOL_NAMES)) {
    tools[name] = { eager: true }
  }
  return {
    url: subagentMcp.mcpUrl,
    headers: { Authorization: `Bearer ${subagentMcp.token}` },
    tools
  }
}

async function readSafeAgyMcpConfig(
  configPath: string
): Promise<{ raw: string | null; obj: Record<string, unknown> }> {
  if (!(await checkAgyFileAsync(configPath))) return { raw: null, obj: {} }
  const raw = await readFile(configPath, 'utf8')
  const parsed = raw.trim() ? JSON.parse(raw) : {}
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Antigravity MCP config')
  return { raw, obj: parsed }
}

export function getAgySessionOverlayDir(baseGeminiDir: string, sessionId: string): string {
  const hash = createHash('sha256').update(sessionId).digest('hex').slice(0, 16)
  return path.join(path.dirname(path.resolve(baseGeminiDir)), 'session-gemini', hash)
}

/**
 * Strips any legacy/managed IIPark knowledge entries (`iipark`, `iipark-memory`, `iipark-skill`)
 * from base `<geminiDir>/config/mcp_config.json` so base config remains 100% pure user config
 * and probes never hit dead ephemeral ports from prior runs.
 */
export async function stripManagedAgyMcpConfig(
  agyGeminiDir: string,
  options?: { accountVerified?: boolean }
): Promise<boolean> {
  if (!options?.accountVerified) {
    await checkAgyAccount(agyGeminiDir)
  }
  const configPath = path.join(path.resolve(agyGeminiDir), 'config', 'mcp_config.json')
  const { raw, obj } = await readSafeAgyMcpConfig(configPath)
  if (raw === null) return false
  const prevServers =
    obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)
      ? { ...(obj.mcpServers as Record<string, unknown>) }
      : null
  if (!prevServers) return false

  let changed = false
  for (const key of AGY_MANAGED_MCP_SERVER_KEYS) {
    if (key in prevServers) {
      delete prevServers[key]
      changed = true
    }
  }
  if (!changed) return false

  const nextObj: Record<string, unknown> = {
    ...obj,
    mcpServers: prevServers
  }
  const nextRaw = `${JSON.stringify(nextObj, null, 2)}\n`
  const tmpPath = `${configPath}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tmpPath, nextRaw, { flag: 'wx', mode: 0o600 })
  await rename(tmpPath, configPath)
  return true
}

// Legacy overlays cannot be attributed to a live process after restart.
export async function cleanupStaleAgySessionOverlays(
  _baseGeminiDir: string, _keepDirs?: ReadonlySet<string>
): Promise<number> {
  return 0
}

export interface PreparedAgySessionOverlay {
  agentName?: string
  verify(): void
  verifyAsync?(): Promise<void>
  cleanup(): void
  overlayDir: string
  skillsBaseDir: string | null
  baseGeminiDir: string
}

async function verifyPreparedOverlay(overlay: PreparedAgySessionOverlay | null | undefined): Promise<void> {
  if (!overlay) return
  if (overlay.verifyAsync) await overlay.verifyAsync()
  else overlay.verify()
}

// Reconnect native history via account app data. Use a separate overlay if a
// previous process still owns the preferred path.
export async function prepareAgySessionOverlayDir(params: SessionOptions & {
  sessionId: string
  meetingImages?: boolean
  baseGeminiDir: string
  sharedAgyGeminiDir?: string | null
  agyAppDataDirName: string
  knowledgeMcp?: LocalKnowledgeMcpConfig | null
  subagentMcp?: SubagentMcpConfig | null
  accountVerified?: boolean
}): Promise<PreparedAgySessionOverlay> {
  const { baseGeminiDir, agyAppDataDirName } = params
  const shared = params.sharedAgyGeminiDir || path.join(path.dirname(baseGeminiDir), 'shared-gemini')
  const knowledgeMcp = params.knowledgeMcp ?? null
  const skillsBaseDir = knowledgeMcp?.allowPersonal === false ? shared : baseGeminiDir
  if (!params.accountVerified) {
    await checkAgyAccount(baseGeminiDir, agyAppDataDirName, skillsBaseDir)
  }
  const preferred = getAgySessionOverlayDir(baseGeminiDir, params.sessionId)
  await mkdir(path.join(baseGeminiDir, agyAppDataDirName), { recursive: true, mode: 0o700 })
  const isolated = prepareSessionOverlay(params, preferred, OFFICE_TURN_SERVER, buildEagerSubagentMcpEntry)
  if (isolated) return isolated
  const baseConfigDir = path.join(baseGeminiDir, 'config')
  await mkdir(path.join(skillsBaseDir, 'config', 'skills'), { recursive: true, mode: 0o700 })
  await stripManagedAgyMcpConfig(baseGeminiDir, { accountVerified: true })

  // Build `<overlay>/config/mcp_config.json`
  const inheritUserMcp = Boolean(knowledgeMcp && knowledgeMcp.allowPersonal !== false)
  let baseObj: Record<string, unknown> = {}
  let nextServers: Record<string, unknown> = {}
  if (inheritUserMcp) {
    const baseCfg = await readSafeAgyMcpConfig(path.join(baseConfigDir, 'mcp_config.json'))
    baseObj = baseCfg.obj
    if (baseObj.mcpServers && typeof baseObj.mcpServers === 'object' && !Array.isArray(baseObj.mcpServers)) {
      nextServers = { ...(baseObj.mcpServers as Record<string, unknown>) }
      for (const key of AGY_MANAGED_MCP_SERVER_KEYS) {
        delete nextServers[key]
      }
    }
  }

  if (knowledgeMcp) {
    nextServers['iipark-memory'] = {
      url: knowledgeMcp.memoryMcpUrl,
      headers: { Authorization: `Bearer ${knowledgeMcp.token}` },
      tools: {
        search_memory: { eager: true },
        list_memory_summaries: { eager: true },
        get_memories: { eager: true },
        save_memory: { eager: true },
        update_memory: { eager: true }
      }
    }
    nextServers['iipark-skill'] = {
      url: knowledgeMcp.skillMcpUrl,
      headers: { Authorization: `Bearer ${knowledgeMcp.token}` },
      tools: {
        search_skill: { eager: true },
        read_skill: { eager: true },
        save_skill: { eager: true },
        update_skill: { eager: true }
      }
    }
  }

  const nextObj: Record<string, unknown> = inheritUserMcp
    ? { ...baseObj, mcpServers: nextServers }
    : { mcpServers: nextServers }
  const nextRaw = `${JSON.stringify(nextObj, null, 2)}\n`

  const overlay = createAgyOverlay(baseGeminiDir, preferred, skillsBaseDir)
  try {
    overlay.write('config/mcp_config.json', nextRaw)
    return {
      overlayDir: overlay.dir,
      skillsBaseDir,
      baseGeminiDir,
      verify: overlay.verify,
      verifyAsync: overlay.verifyAsync,
      cleanup: overlay.cleanup
    }
  } catch (error) {
    overlay.cleanup()
    throw error
  }
}

/**
 * Writes `<agyGeminiDir>/config/mcp_config.json` with per-tool `eager: true` for
 * `iipark-memory` + `iipark-skill` ONLY (keeping `iipark-board` lazy in ACP `session/new`).
 *
 * Empirically verified against live `agy 1.5.27`:
 * - `mcp_config.json` per-tool `tools: { <tool>: { eager: true } }` promotes tools to top-level
 *   `mcp_iipark-memory_*` / `mcp_iipark-skill_*` with 0 `read_file` schema lookup turns!
 * - Only writes when serialized JSON actually changes so warm sessions keep frozen files & >=85% KV cache.
 */
export async function syncAgyEagerMcpConfig(
  agyGeminiDir: string,
  knowledgeMcp: LocalKnowledgeMcpConfig | null | undefined,
  subagentMcp?: SubagentMcpConfig | null
): Promise<boolean> {
  await checkAgyAccount(agyGeminiDir)
  const configDir = path.join(agyGeminiDir, 'config')
  const configPath = path.join(configDir, 'mcp_config.json')
  const { raw: existingRaw, obj: existingObj } = await readSafeAgyMcpConfig(configPath)

  const prevServers =
    existingObj.mcpServers && typeof existingObj.mcpServers === 'object' && !Array.isArray(existingObj.mcpServers)
      ? { ...(existingObj.mcpServers as Record<string, unknown>) }
      : {}

  // Remove legacy monolithic key so only Option A `iipark-memory` + `iipark-skill` exist here
  delete prevServers['iipark']

  if (knowledgeMcp) {
    prevServers['iipark-memory'] = {
      url: knowledgeMcp.memoryMcpUrl,
      headers: { Authorization: `Bearer ${knowledgeMcp.token}` },
      tools: {
        search_memory: { eager: true },
        list_memory_summaries: { eager: true },
        get_memories: { eager: true },
        save_memory: { eager: true },
        update_memory: { eager: true }
      }
    }
    prevServers['iipark-skill'] = {
      url: knowledgeMcp.skillMcpUrl,
      headers: { Authorization: `Bearer ${knowledgeMcp.token}` },
      tools: {
        search_skill: { eager: true },
        read_skill: { eager: true },
        save_skill: { eager: true },
        update_skill: { eager: true }
      }
    }
  } else {
    delete prevServers['iipark-memory']
    delete prevServers['iipark-skill']
  }

  delete prevServers['iipark-subagent']
  delete prevServers['iipark_subagent']
  delete prevServers['iipark-office']
  delete prevServers['iipark_office']
  delete prevServers['iipark-turn']
  delete prevServers['iipark_turn']

  const nextObj: Record<string, unknown> = {
    ...existingObj,
    mcpServers: prevServers
  }
  const nextRaw = `${JSON.stringify(nextObj, null, 2)}\n`
  if (existingRaw === nextRaw) return false

  await mkdir(configDir, { recursive: true, mode: 0o700 })
  await chmod(configDir, 0o700).catch(() => undefined)
  const tmpPath = `${configPath}.${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tmpPath, nextRaw, { flag: 'wx', mode: 0o600 })
  await rename(tmpPath, configPath)
  return true
}

export function shouldInjectAcpComputerToken(
  permissionMode: AgentPermissionMode | undefined,
  sandboxOverride?: 'read-only' | 'workspace-write' | 'danger-full-access'
): boolean {
  return permissionMode !== 'plan' && sandboxOverride !== 'read-only'
}

interface AgyHttpMcpServerConfig {
  type: 'http'
  name: string
  url: string
  headers: Array<{ name: string; value: string }>
}

export function buildAgyEagerMcpMeta(
  kind: AcpKind,
  subagentMcp: SubagentMcpConfig | null | undefined
): { antigravity: { eagerMcpServers: string[] } } | undefined {
  if (kind !== 'antigravity' || !subagentMcp) return undefined
  if (subagentMcp.officeTurnTools?.length) {
    return { antigravity: { eagerMcpServers: [OFFICE_TURN_SERVER] } }
  }
  if (subagentMcp.officeChat) {
    return { antigravity: { eagerMcpServers: [subagentServerName(subagentMcp)] } }
  }
  return undefined
}

function buildAcpMcpServers(
  mcpEnv: IIParkMcpEnv | null,
  browserMcp?: BrowserMcpConfig | null,
  workbenchMcp?: WorkbenchMcpConfig | null,
  knowledgeMcp?: LocalKnowledgeMcpConfig | null,
  options?: { includeKnowledgeInAcp?: boolean; includeSubagentInAcp?: boolean },
  subagentMcp?: SubagentMcpConfig | null,
  computerMcp?: ComputerMcpConfig | null
): AgyHttpMcpServerConfig[] {
  const servers: AgyHttpMcpServerConfig[] = []
  const includeKnowledge = options?.includeKnowledgeInAcp === true
  if (includeKnowledge) {
    if (knowledgeMcp) {
      servers.push(
        {
          type: 'http',
          name: 'iipark-memory',
          url: knowledgeMcp.memoryMcpUrl,
          headers: [{ name: 'Authorization', value: `Bearer ${knowledgeMcp.token}` }]
        },
        {
          type: 'http',
          name: 'iipark-skill',
          url: knowledgeMcp.skillMcpUrl,
          headers: [{ name: 'Authorization', value: `Bearer ${knowledgeMcp.token}` }]
        }
      )
    } else if (mcpEnv) {
      servers.push(
        {
          type: 'http',
          name: 'iipark-memory',
          url: deriveAgyServerKnowledgeUrl(mcpEnv.IIPARK_MCP_URL, 'memory'),
          headers: [{ name: 'Authorization', value: `Bearer ${mcpEnv.IIPARK_MCP_TOKEN}` }]
        },
        {
          type: 'http',
          name: 'iipark-skill',
          url: deriveAgyServerKnowledgeUrl(mcpEnv.IIPARK_MCP_URL, 'skill'),
          headers: [{ name: 'Authorization', value: `Bearer ${mcpEnv.IIPARK_MCP_TOKEN}` }]
        }
      )
    }
  }
  // `iipark-board` stays LAZY in ACP `session/new` (never eager in mcp_config.json!)
  if (mcpEnv) {
    servers.push({
      type: 'http',
      name: 'iipark-board',
      url: deriveAgyBoardMcpUrl(mcpEnv.IIPARK_MCP_URL),
      headers: [{ name: 'Authorization', value: `Bearer ${mcpEnv.IIPARK_MCP_TOKEN}` }]
    })
  }
  if (browserMcp) {
    servers.push({
      type: 'http',
      name: 'iipark-browser',
      url: browserMcp.mcpUrl,
      headers: [{ name: 'Authorization', value: `Bearer ${browserMcp.token}` }]
    })
  }
  if (computerMcp) {
    servers.push({
      type: 'http',
      name: 'iipark-computer',
      url: computerMcp.mcpUrl,
      headers: [{ name: 'Authorization', value: `Bearer ${computerMcp.token}` }]
    })
  }
  if (workbenchMcp) {
    servers.push({
      type: 'http',
      name: 'iipark-workbench',
      url: workbenchMcp.mcpUrl,
      headers: [{ name: 'Authorization', value: `Bearer ${workbenchMcp.token}` }]
    })
  }
  if (subagentMcp && options?.includeSubagentInAcp !== false) {
    servers.push({
      type: 'http',
      name: subagentServerName(subagentMcp),
      url: subagentMcp.mcpUrl,
      headers: [{ name: 'Authorization', value: `Bearer ${subagentMcp.token}` }]
    })
  }
  return servers
}

function formatAgyBrowserToolTitle(
  rawTitle: string | undefined,
  kind: string | undefined,
  rawInput?: Record<string, unknown>
): ToolHeading | null {
  const combined = `${rawTitle ?? ''} ${kind ?? ''}`.trim()
  if (!combined) return null
  const lower = combined.toLowerCase()
  const isBrowserServer = /(?:^|[:./_\s-])iipark[-_]browser(?:$|[:./_\s-])/.test(lower)
  const toolMatch = /(?:^|[:./\s]|__)browser_([a-z0-9_]+)/i.exec(combined)
  if (!isBrowserServer && !toolMatch) return null

  const prefix = { label: 'browser' } as const
  let actionKey = toolMatch?.[1]?.toLowerCase() ?? ''
  if (!actionKey && rawTitle) {
    const afterServer = rawTitle.replace(/^.*iipark[-_]browser(?:__|[.:/\s-]+)?/i, '').trim()
    actionKey = afterServer.replace(/^browser_/i, '').toLowerCase()
  }
  if (!actionKey) return toolHeading(prefix)

  const url = readFirstString(rawInput, ['url', 'URL'])
  const target = readFirstString(rawInput, ['ref', 'selector'])
  const detail =
    (actionKey === 'open_url' || actionKey === 'open' || actionKey === 'navigate' || actionKey === 'goto') && url
      ? url
      : (actionKey === 'click' || actionKey === 'fill' || actionKey === 'hover' || actionKey === 'select') && target
        ? target
        : undefined
  if (detail) {
    const shortDetail = detail.length > 48 ? `${detail.slice(0, 48)}…` : detail
    return toolHeading(prefix, ' · ', { browser: actionKey }, ' (' + shortDetail + ')')
  }
  return toolHeading(prefix, ' · ', { browser: actionKey })
}

function formatAgyComputerToolTitleFromIdentity(
  identity: AgyMcpToolIdentity,
  rawInput?: Record<string, unknown>
): ToolHeading {
  const canonical = resolveCanonicalComputerToolName(identity.toolName)
  const appTarget = readFirstString(identity.args ?? rawInput, ['app'])
  const app = canonical && appTarget?.trim()
  return toolHeading({ computer: canonical, ...(app && { app: app.length > 48 ? app.slice(0, 48) + '…' : app }) })
}

/**
 * Merges ACP tool_call `rawOutput` text with text blocks from `update.content`,
 * deduplicating identical chunks and joining distinct chunks with `\n\n` (matching
 * `codex-adapter.ts`) so downstream JSON parsers such as `archiveComputerSessionScreenshot`
 * always parse the leading JSON payload cleanly.
 */
export function mergeAgyToolOutputText(
  initialOutput: string | undefined,
  contentTexts: readonly string[]
): string | undefined {
  const parts: string[] = []
  const seen = new Set<string>()
  const pushUnique = (raw: string | undefined) => {
    if (!raw) return
    const key = raw.trim()
    if (!key || seen.has(key)) return
    seen.add(key)
    parts.push(raw)
  }
  pushUnique(initialOutput)
  for (const text of contentTexts) {
    pushUnique(text)
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

/**
 * Returns true ONLY when structured MCP identifiers confirm this tool call belongs to
 * `iipark-computer` / `iipark_computer` (never matching free-form shell/file `rawTitle` text).
 */
export function isAgyComputerImageTool(params: {
  mcpIdentity?: AgyMcpToolIdentity | null
  rawToolName?: string
  resolvedToolName?: string
  rawInput?: Record<string, unknown>
}): boolean {
  if (params.mcpIdentity && isComputerServerName(params.mcpIdentity.serverName)) {
    return true
  }
  if (parsePrefixedComputerMcpTool(params.rawToolName) !== null) {
    return true
  }
  if (parsePrefixedComputerMcpTool(params.resolvedToolName) !== null) {
    return true
  }
  const nestedServer = readFirstString(params.rawInput, [
    'ServerName',
    'serverName',
    'server',
    'mcpServer'
  ])
  return isComputerServerName(nestedServer)
}

const AUTO_APPROVE_WORKBENCH_MCP_TOOLS = new Set<string>([
  'workbench_update_projects',
  'workbench_migrate_current_session',
  'workbench_upsert_stage_note',
  'workbench_suggest_workflow',
  'workbench_read_stage_note',
  'workbench_get_requirement_overview',
  'workbench_search_group_chat',
  'workbench_read_group_chat',
  'workbench_list_local_projects',
  'workbench_list_requirement_sessions',
  'workbench_read_session_messages'
])

const DIRECT_WORKBENCH_TOOL_RE =
  /^(?:mcp(?:__|_|:|\/|\s+))?(?:iipark[-_]workbench(?:\s*(?:__|_|:|\/|\.)\s*|\s+))?(workbench_[a-z0-9_]+)$/i

const PREFIXED_WORKBENCH_SERVER_TOOL_RE =
  /^(?:(?:call|run|use|invoke)\s+)?(?:mcp(?:\s+tool)?\s*[:\-]?\s*)?iipark[-_]workbench(?:\s*(?:__|_|:|\/|\.|—|-)\s*|\s+)(workbench_[a-z0-9_]+)$/i

const SUFFIXED_WORKBENCH_SERVER_TOOL_RE =
  /^(workbench_[a-z0-9_]+)\s*\(\s*iipark[-_]workbench\s*\)$/i

const DISALLOWED_AUTO_APPROVE_RAW_INPUT_KEYS = [
  'CommandLine',
  'command_line',
  'command',
  'cmd',
  'TargetFile',
  'Path',
  'AbsolutePath',
  'file_path'
] as const

const DISALLOWED_AUTO_APPROVE_KINDS = new Set<string>(['execute', 'edit', 'delete', 'move'])

// The grant belongs to this prompt only. Never infer an approval from prose in a tool title.
export function isOfficeTurnCall(
  tools: string[], call: Record<string, unknown>, meta?: Record<string, unknown>,
  notification = false, fallbackMeta?: Record<string, unknown>, agentKind?: string
): boolean {
  const toolCallId = typeof call.toolCallId === 'string' ? call.toolCallId.trim() : ''
  if (toolCallId.startsWith('interaction_')) return false

  const parsedInput = parseToolCallInputObject(call, ['rawInput', 'arguments', 'args', 'input'])
  if (!parsedInput.ok) return false
  const input = parsedInput.args
  if (hasDisallowedSubagentInputKey(input)) return false

  const trustedMeta = extractTrustedAcpToolMeta(call, { meta, fallbackMeta, agentKind })
  if (trustedMeta.invalid) return false
  if (trustedMeta.serverName && trustedMeta.serverName !== OFFICE_TURN_SERVER) return false

  const explicitNameRes = readConsistentNonEmptyString(
    call,
    ['name', 'toolName', 'tool'],
    (val) => val.replace(/^Run\s+/i, '').trim()
  )
  if (!explicitNameRes.ok) return false
  const explicitName = explicitNameRes.value ?? undefined
  if (explicitName && trustedMeta.toolName && explicitName.toLowerCase() !== trustedMeta.toolName.toLowerCase()) {
    return false
  }

  const name = trustedMeta.toolName ?? explicitName
  // ACP v1 can supply only the wrapper title and structured ServerName/ToolName.
  const title = readFirstString(call, ['title'])?.replace(/^Run\s+/i, '').trim() || undefined
  const titleIsWrapper = title?.toLowerCase() === 'call_mcp_tool'
  const titleAllowsWrapper = !title || titleIsWrapper
  const wrapper =
    titleAllowsWrapper &&
    (name?.toLowerCase() === 'call_mcp_tool' || (!name && titleIsWrapper))

  const kind = typeof call.kind === 'string' ? call.kind.trim().toLowerCase() : ''
  const isDisallowedKind =
    DISALLOWED_AUTO_APPROVE_KINDS.has(kind) ||
    kind === 'write' ||
    kind === 'bash' ||
    kind === 'shell'
  if (kind && isDisallowedKind && !(wrapper && kind === 'execute')) return false

  const callServerRes = readConsistentNonEmptyString(call, SUBAGENT_SERVER_KEYS)
  if (!callServerRes.ok) return false
  if (callServerRes.value && callServerRes.value !== OFFICE_TURN_SERVER) return false

  const inputServerRes = readConsistentNonEmptyString(input, SUBAGENT_SERVER_KEYS)
  if (!inputServerRes.ok) return false
  if (inputServerRes.value && inputServerRes.value !== OFFICE_TURN_SERVER) return false

  if (trustedMeta.hasKiroIdentity) {
    return (
      trustedMeta.serverName === OFFICE_TURN_SERVER &&
      Boolean(trustedMeta.toolName) &&
      tools.includes(trustedMeta.toolName!)
    )
  }
  if (wrapper) {
    const strictWrapper = parseStrictMcpWrapperInput(input, { requireArgs: false })
    if (!strictWrapper || strictWrapper.serverName !== OFFICE_TURN_SERVER) return false
    if (hasDisallowedSubagentInputKey(strictWrapper.args)) return false
    return tools.includes(strictWrapper.toolName)
  }
  const key = name ?? (notification ? title : undefined)
  if (!key) return false
  const directServer = trustedMeta.serverName ?? callServerRes.value
  if (directServer === OFFICE_TURN_SERVER && tools.includes(key)) return true
  const qualified = /^(?:mcp(?:__|_))?iipark[-_]turn(?:__|[_:/.])([a-zA-Z0-9_-]+)$/.exec(key)
  return Boolean(qualified && tools.includes(qualified[1]))
}

function extractWorkbenchMcpToolName(candidate: string): string | null {
  const trimmed = candidate.trim()
  if (!trimmed) return null
  const direct = DIRECT_WORKBENCH_TOOL_RE.exec(trimmed)
  if (direct?.[1]) return direct[1].toLowerCase()
  const prefixed = PREFIXED_WORKBENCH_SERVER_TOOL_RE.exec(trimmed)
  if (prefixed?.[1]) return prefixed[1].toLowerCase()
  const suffixed = SUFFIXED_WORKBENCH_SERVER_TOOL_RE.exec(trimmed)
  if (suffixed?.[1]) return suffixed[1].toLowerCase()
  return null
}

/**
 * Returns true ONLY for harmless internal `iipark-workbench` read-only / local stage and project
 * MCP calls that should be silently auto-approved without interrupting the user.
 * Never approves `interaction_*` questions, shell commands, arbitrary file writes,
 * or workflow-broadcast/session-creation workbench tools.
 */
export function isSafeAutoApproveWorkbenchMcpToolCall(
  toolCall: Record<string, unknown>
): boolean {
  const toolCallId = typeof toolCall.toolCallId === 'string' ? toolCall.toolCallId.trim() : ''
  if (toolCallId.startsWith('interaction_')) return false

  const rawKind = typeof toolCall.kind === 'string' ? toolCall.kind.trim().toLowerCase() : ''
  if (rawKind && DISALLOWED_AUTO_APPROVE_KINDS.has(rawKind)) return false

  const rawInput =
    toolCall.rawInput && typeof toolCall.rawInput === 'object' && !Array.isArray(toolCall.rawInput)
      ? (toolCall.rawInput as Record<string, unknown>)
      : undefined
  if (rawInput) {
    for (const key of DISALLOWED_AUTO_APPROVE_RAW_INPUT_KEYS) {
      if (rawInput[key] !== undefined && rawInput[key] !== null && rawInput[key] !== '') {
        return false
      }
    }
  }

  for (const key of ['serverName', 'server', 'mcpServer'] as const) {
    const toolServer = toolCall[key]
    if (
      typeof toolServer === 'string' &&
      toolServer.trim() &&
      !/^iipark[-_]workbench$/i.test(toolServer.trim())
    ) {
      return false
    }
    const inputServer = rawInput?.[key]
    if (
      typeof inputServer === 'string' &&
      inputServer.trim() &&
      !/^iipark[-_]workbench$/i.test(inputServer.trim())
    ) {
      return false
    }
  }

  const candidates: string[] = []
  if (typeof toolCall.name === 'string' && toolCall.name.trim()) {
    candidates.push(toolCall.name)
  }
  if (typeof toolCall.title === 'string' && toolCall.title.trim()) {
    candidates.push(toolCall.title)
  }

  for (const candidate of candidates) {
    const toolName = extractWorkbenchMcpToolName(candidate)
    if (toolName && AUTO_APPROVE_WORKBENCH_MCP_TOOLS.has(toolName)) {
      return true
    }
  }

  // Fallback when ACP passes generic title/kind="mcp" with server+tool inside rawInput
  if (rawInput && (rawKind === 'mcp' || rawKind === 'other' || rawKind === '')) {
    const serverName = readFirstString(rawInput, ['serverName', 'server', 'mcpServer'])
    if (serverName && /^iipark[-_]workbench$/i.test(serverName.trim())) {
      const nestedTool = readFirstString(rawInput, ['toolName', 'tool', 'name'])
      if (nestedTool) {
        const toolName = extractWorkbenchMcpToolName(nestedTool)
        if (toolName && AUTO_APPROVE_WORKBENCH_MCP_TOOLS.has(toolName)) {
          return true
        }
      }
    }
  }

  return false
}

export { isSafeAutoApproveSubagentMcpToolCall }

function mapPermissionToAgyModeId(mode: AgentPermissionMode): string {
  switch (mode) {
    case 'plan':
      return 'plan'
    case 'accept_edits':
      return 'accept-edits'
    case 'full_auto':
      return 'auto'
    case 'ask':
    default:
      return 'default'
  }
}

function readFirstString(
  obj: Record<string, unknown> | null | undefined,
  keys: string[]
): string | undefined {
  if (!obj) return undefined
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim()) return val
  }
  return undefined
}

function readFirstNumber(
  obj: Record<string, unknown> | null | undefined,
  keys: string[]
): number | null {
  if (!obj) return null
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
  }
  return null
}

interface AgyMcpToolIdentity {
  serverName: string
  toolName: string
  canonicalName: string
  args?: Record<string, unknown>
}

const BOT_MCP_TOOL_NAME_SET = new Set<string>(BOT_MCP_TOOL_NAMES)
const AGY_MEMORY_TOOL_NAME_RE =
  /^(?:mcp(?:__|_|:|\/))?(?:iipark[-_]memory)(?:__|_|:|\/|\.)(search_memory|list_memory_summaries|get_memories|save_memory|update_memory)$/i
const AGY_SKILL_TOOL_NAME_RE =
  /^(?:mcp(?:__|_|:|\/))?(?:iipark[-_]skill)(?:__|_|:|\/|\.)(search_skill|read_skill|save_skill|update_skill)$/i
const AGY_BOARD_OR_WORKBENCH_TOOL_RE =
  /^(?:mcp(?:__|_|:|\/))?(iipark[-_](?:board|workbench|subagent|office|turn))(?:__|_|:|\/|\.)([a-z0-9_-]+)$/i
const AGY_SUBAGENT_SPACED_TOOL_RE =
  /^(?:mcp(?:\s+tool)?\s*[:\-]?\s*)?iipark[-_]subagent(?:\s*(?:__|_|:|\/|\.|—|-|·)\s*|\s+)(subagent_[a-z0-9_]+)$/i
const AGY_SUBAGENT_SUFFIXED_TOOL_RE =
  /^(subagent_[a-z0-9_]+)\s*\(\s*iipark[-_]subagent\s*\)$/i
const AGY_OFFICE_SPACED_TOOL_RE =
  /^(?:mcp(?:\s+tool)?\s*[:\-]?\s*)?iipark[-_]office(?:\s*(?:__|_|:|\/|\.|—|-|·)\s*|\s+)([a-z0-9_]+)$/i
const AGY_OFFICE_SUFFIXED_TOOL_RE =
  /^([a-z0-9_]+)\s*\(\s*iipark[-_]office\s*\)$/i

function parseNestedArgsObject(raw: unknown): Record<string, unknown> | undefined {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed.startsWith('{')) return undefined
    try {
      const parsed = JSON.parse(trimmed)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : undefined
    } catch {
      return undefined
    }
  }
  return undefined
}

export function extractAgyMcpToolIdentity(
  rawNameOrTitle: string | undefined,
  rawInput?: Record<string, unknown>
): AgyMcpToolIdentity | null {
  const normalized = (rawNameOrTitle ?? '').replace(/^Run\s+/i, '').trim()

  // Shape A: ACP `call_mcp_tool` wrapper (often tagged kind='execute')
  const nestedServer = readFirstString(rawInput, ['ServerName', 'serverName', 'server', 'mcpServer'])
  const nestedTool = readFirstString(rawInput, ['ToolName', 'toolName', 'tool'])
  if (
    (nestedServer && nestedTool) ||
    (/^call_mcp_tool$/i.test(normalized) && (nestedServer || nestedTool))
  ) {
    const serverName = (nestedServer ?? '').trim()
    const toolName = (nestedTool ?? '').trim()
    if (serverName && toolName) {
      const nestedArgs = parseNestedArgsObject(
        rawInput?.Arguments ?? rawInput?.arguments ?? rawInput?.args
      )
      const normalizedServer = serverName.toLowerCase().replace(/_/g, '-')
      let normalizedTool = toolName.replace(/^Run\s+/i, '').trim().toLowerCase()
      if (
        normalizedServer === 'iipark-subagent' ||
        normalizedServer === 'iipark-office' ||
        normalizedServer === 'iipark-turn'
      ) {
        const prefixed =
          AGY_BOARD_OR_WORKBENCH_TOOL_RE.exec(normalizedTool) ??
          AGY_SUBAGENT_SPACED_TOOL_RE.exec(normalizedTool) ??
          AGY_OFFICE_SPACED_TOOL_RE.exec(normalizedTool)
        if (prefixed) {
          normalizedTool = (prefixed[2] ?? prefixed[1]).toLowerCase()
        }
      } else if (isComputerServerName(normalizedServer)) {
        const canonical = resolveCanonicalComputerToolName(normalizedTool)
        if (canonical) {
          normalizedTool = canonical
        }
      }
      return {
        serverName: normalizedServer,
        toolName: normalizedTool,
        canonicalName: `mcp_${normalizedServer}_${normalizedTool}`,
        args: nestedArgs
      }
    }
  }

  // Shape B: Direct AGY eager / prefixed Option A knowledge & subagent MCP tools
  const memMatch = AGY_MEMORY_TOOL_NAME_RE.exec(normalized)
  if (memMatch?.[1]) {
    const toolName = memMatch[1].toLowerCase()
    return {
      serverName: 'iipark-memory',
      toolName,
      canonicalName: `mcp_iipark-memory_${toolName}`,
      args: rawInput
    }
  }
  const skillMatch = AGY_SKILL_TOOL_NAME_RE.exec(normalized)
  if (skillMatch?.[1]) {
    const toolName = skillMatch[1].toLowerCase()
    return {
      serverName: 'iipark-skill',
      toolName,
      canonicalName: `mcp_iipark-skill_${toolName}`,
      args: rawInput
    }
  }
  const boardOrWbMatch = AGY_BOARD_OR_WORKBENCH_TOOL_RE.exec(normalized)
  if (boardOrWbMatch?.[1] && boardOrWbMatch?.[2]) {
    const serverName = boardOrWbMatch[1].toLowerCase().replace(/_/g, '-')
    const toolName = boardOrWbMatch[2].toLowerCase()
    return {
      serverName,
      toolName,
      canonicalName: `mcp_${serverName}_${toolName}`,
      args: rawInput
    }
  }
  const spacedSubagentMatch = AGY_SUBAGENT_SPACED_TOOL_RE.exec(normalized)
  if (spacedSubagentMatch?.[1] && isSubagentMcpToolName(spacedSubagentMatch[1])) {
    const toolName = spacedSubagentMatch[1].toLowerCase()
    return {
      serverName: 'iipark-subagent',
      toolName,
      canonicalName: `mcp_iipark-subagent_${toolName}`,
      args: rawInput
    }
  }
  const suffixedSubagentMatch = AGY_SUBAGENT_SUFFIXED_TOOL_RE.exec(normalized)
  if (suffixedSubagentMatch?.[1] && isSubagentMcpToolName(suffixedSubagentMatch[1])) {
    const toolName = suffixedSubagentMatch[1].toLowerCase()
    return {
      serverName: 'iipark-subagent',
      toolName,
      canonicalName: `mcp_iipark-subagent_${toolName}`,
      args: rawInput
    }
  }
  const spacedOfficeMatch = AGY_OFFICE_SPACED_TOOL_RE.exec(normalized)
  if (spacedOfficeMatch?.[1] && BOT_MCP_TOOL_NAME_SET.has(spacedOfficeMatch[1].toLowerCase())) {
    const toolName = spacedOfficeMatch[1].toLowerCase()
    return {
      serverName: 'iipark-office',
      toolName,
      canonicalName: `mcp_iipark-office_${toolName}`,
      args: rawInput
    }
  }
  const suffixedOfficeMatch = AGY_OFFICE_SUFFIXED_TOOL_RE.exec(normalized)
  if (suffixedOfficeMatch?.[1] && BOT_MCP_TOOL_NAME_SET.has(suffixedOfficeMatch[1].toLowerCase())) {
    const toolName = suffixedOfficeMatch[1].toLowerCase()
    return {
      serverName: 'iipark-office',
      toolName,
      canonicalName: `mcp_iipark-office_${toolName}`,
      args: rawInput
    }
  }
  const hasShellOrFileInput = Boolean(
    readFirstString(rawInput, [
      'CommandLine',
      'command_line',
      'command',
      'cmd',
      'TargetFile',
      'Path',
      'AbsolutePath',
      'file_path',
      'path'
    ])
  )
  const prefixedComputer = !hasShellOrFileInput ? parsePrefixedComputerMcpTool(normalized) : null
  if (prefixedComputer) {
    const toolName = prefixedComputer.canonicalName ?? prefixedComputer.rawToolName
    return {
      serverName: 'iipark-computer',
      toolName,
      canonicalName: `mcp_iipark-computer_${toolName}`,
      args: rawInput
    }
  }
  const explicitServerForBareComputer = readFirstString(rawInput, [
    'ServerName',
    'serverName',
    'server',
    'mcpServer'
  ])
  if (
    !hasShellOrFileInput &&
    explicitServerForBareComputer &&
    isComputerServerName(explicitServerForBareComputer)
  ) {
    const canonical = resolveCanonicalComputerToolName(normalized)
    if (canonical) {
      return {
        serverName: 'iipark-computer',
        toolName: canonical,
        canonicalName: `mcp_iipark-computer_${canonical}`,
        args: rawInput
      }
    }
  }
  if (isSubagentMcpToolName(normalized)) {
    const explicitServer = readFirstString(rawInput, ['ServerName', 'serverName', 'server', 'mcpServer'])
    if (!explicitServer || /^iipark[-_]subagent$/i.test(explicitServer.trim())) {
      const toolName = normalized.toLowerCase()
      return {
        serverName: 'iipark-subagent',
        toolName,
        canonicalName: `mcp_iipark-subagent_${toolName}`,
        args: rawInput
      }
    }
  }

  return null
}

function formatAgyKnowledgeMcpTitle(
  identity: AgyMcpToolIdentity
): ToolHeading | null {
  const args = identity.args
  const shorten = (s?: string) => (s ? (s.length > 52 ? `${s.slice(0, 52)}…` : s) : '')
  const queriesFirst = Array.isArray(args?.queries)
    ? args.queries.find((q): q is string => typeof q === 'string' && q.trim().length > 0)?.trim()
    : undefined
  const tagsPreview = Array.isArray(args?.tags)
    ? args.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
        .slice(0, 3)
        .join(', ')
    : undefined
  const idsCount = Array.isArray(args?.ids)
    ? args.ids.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).length
    : 0
  const scopeVal = readFirstString(args, ['scope'])
  const summaryDetail =
    identity.serverName === 'iipark-memory' && identity.toolName === 'list_memory_summaries'
      ? [scopeVal, tagsPreview].filter(Boolean).join(': ') || undefined
      : identity.serverName === 'iipark-memory' && identity.toolName === 'get_memories'
        ? idsCount > 1
          ? { label: 'count' as const, value: idsCount }
          : (Array.isArray(args?.ids) && typeof args.ids[0] === 'string' && args.ids[0].trim()) ||
            readFirstString(args, ['id'])
        : undefined
  const detail =
    summaryDetail ??
    readFirstString(args, ['title', 'name', 'slug', 'query', 'id', 'action', 'subagent_id']) ??
    queriesFirst

  const formatLabel = (...parts: ToolTitlePart[]) =>
    detail ? toolHeading(...parts, ' · ', typeof detail === 'string' ? shorten(detail) : detail) : toolHeading(...parts)

  if (identity.serverName === 'iipark-memory') {
    if (identity.toolName === 'search_memory') return formatLabel({ label: 'searchMemory' })
    if (identity.toolName === 'list_memory_summaries') return formatLabel({ label: 'listMemory' })
    if (identity.toolName === 'get_memories') return formatLabel({ label: 'readMemory' })
    if (identity.toolName === 'save_memory') return formatLabel({ label: 'saveMemory' })
    if (identity.toolName === 'update_memory') return formatLabel({ label: 'updateMemory' })
  }
  if (identity.serverName === 'iipark-skill') {
    if (identity.toolName === 'search_skill') return formatLabel({ label: 'searchSkill' })
    if (identity.toolName === 'read_skill') return formatLabel({ label: 'readSkill' })
    if (identity.toolName === 'save_skill') return formatLabel({ label: 'saveSkill' })
    if (identity.toolName === 'update_skill') return formatLabel({ label: 'updateSkill' })
  }
  if (
    (identity.serverName === 'iipark-subagent' || identity.serverName === 'iipark-office') &&
    isSubagentMcpToolName(identity.toolName)
  ) {
    return formatLabel(...subagentTitleParts(identity.toolName) ?? [identity.toolName])
  }
  if (identity.serverName === 'iipark-office' || identity.serverName === 'iipark-turn') {
    const officeParts = officeToolTitleParts(identity.toolName)
    if (officeParts) return formatLabel(...officeParts)
  }
  return null
}

function extractTextFromMcpContentArray(arr: unknown[]): string | undefined {
  const parts: string[] = []
  for (const item of arr) {
    const content = acpContent(item)
    if (content.text) parts.push(content.text)
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

export function friendlyAgyToolTitle(
  rawTitle: string | undefined,
  kind: string | undefined,
  rawInput?: Record<string, unknown>
): string {
  return agyToolHeading(rawTitle, kind, rawInput).title
}

function formatAgyMcpIdentityHeading(
  mcpIdentity: AgyMcpToolIdentity,
  rawInput?: Record<string, unknown>
): ToolHeading {
  const shorten = (s?: string) => (s ? (s.length > 68 ? `${s.slice(0, 68)}…` : s) : '')
  if (mcpIdentity.serverName === 'iipark-browser') {
    const browserTitle = formatAgyBrowserToolTitle(
      `${mcpIdentity.serverName}:${mcpIdentity.toolName}`,
      undefined,
      mcpIdentity.args ?? rawInput
    )
    if (browserTitle) return browserTitle
  }
  if (isComputerServerName(mcpIdentity.serverName)) {
    return formatAgyComputerToolTitleFromIdentity(mcpIdentity, rawInput)
  }
  const knowledgeTitle = formatAgyKnowledgeMcpTitle(mcpIdentity)
  if (knowledgeTitle) return knowledgeTitle
  return toolHeading({
    template: 'adapter.tool.teamSkill',
    detail: shorten(`${mcpIdentity.serverName}:${mcpIdentity.toolName}`)
  })
}

function agyToolHeading(
  rawTitle: string | undefined,
  kind: string | undefined,
  rawInput?: Record<string, unknown>
): ToolHeading {
  const browserTitle = formatAgyBrowserToolTitle(rawTitle, kind, rawInput)
  if (browserTitle) return browserTitle

  const shorten = (s?: string) => (s ? (s.length > 68 ? `${s.slice(0, 68)}…` : s) : '')

  // Classify Option A IIPark knowledge / computer MCP calls & ACP `call_mcp_tool` wrappers BEFORE generic
  // execute/read/edit/search heuristics so `mcp_iipark-memory_search_memory`, `mcp_iipark-computer_computer_click`,
  // `read_skill`, and `call_mcp_tool` (kind='execute') are never misclassified as shell/file/generic tools.
  const mcpIdentity = extractAgyMcpToolIdentity(rawTitle, rawInput)
  if (mcpIdentity) {
    return formatAgyMcpIdentityHeading(mcpIdentity, rawInput)
  }

  const command = readFirstString(rawInput, ['CommandLine', 'command_line', 'command', 'cmd'])
  const filePath = readFirstString(rawInput, ['TargetFile', 'Path', 'AbsolutePath', 'file_path', 'path'])
  const query = readFirstString(rawInput, ['Query', 'query', 'SearchText', 'pattern'])

  const lower = `${kind ?? ''} ${rawTitle ?? ''}`.toLowerCase()

  if (lower.includes('mcp') || lower.includes('skill')) {
    return rawTitle
      ? toolHeading({ template: 'adapter.tool.teamSkill', detail: shorten(rawTitle) })
      : toolHeading({ template: 'adapter.tool.teamSkillPlain' })
  }
  if (command || lower.includes('command') || lower.includes('shell') || lower.includes('execute')) {
    return command
      ? toolHeading({ template: 'adapter.tool.runCommand', detail: shorten(command) })
      : rawTitle ? { title: rawTitle } : toolHeading({ template: 'adapter.tool.runCommandPlain' })
  }
  if (lower.includes('read') || lower.includes('view')) {
    return filePath
      ? toolHeading({ template: 'adapter.tool.readFile', detail: shorten(filePath) })
      : rawTitle ? { title: rawTitle } : toolHeading({ template: 'adapter.tool.readFilePlain' })
  }
  if (lower.includes('edit') || lower.includes('write') || lower.includes('replace')) {
    return filePath
      ? toolHeading({ template: 'adapter.tool.editFile', detail: shorten(filePath) })
      : rawTitle ? { title: rawTitle } : toolHeading({ template: 'adapter.tool.editFilePlain' })
  }
  if (lower.includes('search') || lower.includes('grep') || lower.includes('find')) {
    return query
      ? toolHeading({ template: 'adapter.tool.search', detail: shorten(query) })
      : rawTitle ? { title: rawTitle } : toolHeading({ template: 'adapter.tool.searchPlain' })
  }
  const toolKey = normalizeAcpToolKey(rawTitle)
  if (toolKey === 'askquestion' || toolKey === 'askuserquestion' || toolKey === 'askuser') {
    return toolHeading({ label: 'question' })
  }
  if (toolKey === 'updatesteps' || toolKey === 'todowrite' || toolKey === 'settodolist' || toolKey === 'updatetodos') {
    return toolHeading({ label: 'steps' })
  }
  if (toolKey === 'updatefocus') {
    const focus = readFirstString(rawInput, ['focus'])
    return focus
      ? toolHeading({ label: 'focus', value: shorten(focus) })
      : toolHeading({ label: 'status' })
  }

  return rawTitle || kind ? { title: rawTitle || kind! } : toolHeading({ template: 'adapter.tool.genericPlain' })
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

function parseAgyModelsFromSessionNew(raw: unknown): AgentModelCatalog {
  const obj = (raw ?? {}) as Record<string, unknown>
  const modelsObj = (obj.models ?? {}) as {
    currentModelId?: string
    availableModels?: Array<{ modelId?: string; name?: string; description?: string }>
  }
  const configOptions = Array.isArray(obj.configOptions)
    ? (obj.configOptions as Array<{
        id?: string
        currentValue?: string
        options?: Array<{ value?: string; name?: string; description?: string }>
      }>)
    : []

  const concreteModels = Array.isArray(modelsObj.availableModels) ? modelsObj.availableModels : []
  const modelConfig = configOptions.find((c) => c.id === 'model')
  const familyOptions = Array.isArray(modelConfig?.options) ? modelConfig.options : []

  const models: ModelOption[] = []
  let defaultModelId: string | null = modelConfig?.currentValue ?? null

  if (familyOptions.length > 0) {
    for (const fam of familyOptions) {
      const famId = fam.value?.trim()
      if (!famId) continue
      const variantMap: Record<string, string> = {}
      const foundEfforts = new Set<ReasoningEffort>()
      for (const cm of concreteModels) {
        const cid = cm.modelId?.trim()
        if (!cid) continue
        const m = cid.match(AGY_VARIANT)
        if (m && m[1] === famId) {
          const eff = m[2] === 'off' ? 'none' : m[2] as ReasoningEffort
          variantMap[eff] = cid
          foundEfforts.add(eff)
        }
      }

      const efforts = EFFORT_ORDER.filter((e) => foundEfforts.has(e))
      const isDefault = famId === modelConfig?.currentValue
      models.push({
        id: famId,
        displayName: fam.name?.trim() || famId,
        description: fam.description?.trim() || undefined,
        isDefault,
        efforts,
        defaultEffort: defaultModelEffort({ efforts }),
        supportsFastTier: false,
        ...(Object.keys(variantMap).length > 0 ? { variantMap } : {})
      })
    }
  } else {
    // Fallback if configOptions absent: group concrete models directly
    const byFamily = new Map<string, ModelOption>()
    for (const cm of concreteModels) {
      const cid = cm.modelId?.trim()
      if (!cid) continue
      const m = cid.match(AGY_VARIANT)
      if (m) {
        const famId = m[1]!
        const eff = m[2] === 'off' ? 'none' : m[2] as ReasoningEffort
        let opt = byFamily.get(famId)
        if (!opt) {
          opt = {
            id: famId,
            displayName: (cm.name || famId).replace(/\s*\([^)]*\)\s*$/, '').trim() || famId,
            description: cm.description,
            isDefault: (modelsObj.currentModelId?.match(AGY_VARIANT)?.[1] ?? modelsObj.currentModelId) === famId,
            efforts: [],
            variantMap: {}
          }
          byFamily.set(famId, opt)
        }
        if (!opt.efforts.includes(eff)) opt.efforts.push(eff)
        if (opt.variantMap) opt.variantMap[eff] = cid
      } else {
        byFamily.set(cid, {
          id: cid,
          displayName: cm.name?.trim() || cid,
          description: cm.description,
          isDefault: modelsObj.currentModelId === cid,
          efforts: [],
          defaultEffort: null
        })
      }
    }
    for (const opt of byFamily.values()) {
      opt.efforts = EFFORT_ORDER.filter((e) => opt.efforts.includes(e))
      opt.defaultEffort = defaultModelEffort(opt)
      models.push(opt)
    }
  }

  if (!defaultModelId && models.length > 0) {
    defaultModelId = models.find((m) => m.isDefault)?.id ?? models[0]!.id
  }

  return {
    agentType: 'antigravity',
    models,
    defaultModelId,
    fetchedAt: new Date().toISOString()
  }
}

function resolveMentionAbsPath(rawPath: string, cwd: string): string {
  return path.isAbsolute(rawPath) ? path.resolve(rawPath) : path.resolve(cwd, rawPath)
}

export async function buildAcpPromptBlocks(options: {
  agentType?: AcpKind
  additionalDirectories?: readonly string[]
  cwd: string
  text: string
  systemContext?: string
  attachments?: LocalAttachment[]
  skills?: PromptSkillRef[]
  mentions?: PromptMentionRef[]
  nativeCommand?: PromptNativeCommandRef
  knownCommandNames: Set<string>
  allowResourceLinks: boolean
}): Promise<Array<Record<string, unknown>>> {
  const {
    cwd,
    text,
    systemContext,
    attachments,
    skills,
    mentions,
    nativeCommand,
    knownCommandNames,
    allowResourceLinks
  } = options

  const kind = options.agentType ?? nativeCommand?.agentType
  const firstSkill = skills?.find(skill => !skill.path && !isOrchestrationSkill(skill))
  const command = nativeCommand?.name || acpCommandName(text) || firstSkill?.slug
  if (kind && kind !== 'codex' && command && isAcpWithheldCommand(kind, command.replace(/^\/+/, ''))) {
    throw uiException('command')
  }
  const extraBlocks: Array<Record<string, unknown>> = []
  const secondaryNotes: string[] = []
  const selectedGuide = selectedSkillGuide({ skills, mentions })
  if (selectedGuide) secondaryNotes.push(selectedGuide)
  const fileNotes: string[] = []
  const linkedUris = new Set<string>()

  const pushResourceLink = (absPath: string, name: string, mimeType?: string): boolean => {
    if (!allowResourceLinks) return false
    try {
      const uri = pathToFileURL(absPath).href
      if (linkedUris.has(uri)) return true
      linkedUris.add(uri)
      extraBlocks.push({
        type: 'resource_link',
        uri,
        name,
        ...(mimeType ? { mimeType } : {})
      })
      return true
    } catch {
      return false
    }
  }

  // 1. Determine first text block so native /<command> ALWAYS sits at byte 0!
  let primaryText = text
  let invokedCommandName: string | null = null

  if (nativeCommand?.name?.trim()) {
    const cmdName = nativeCommand.name.replace(/^\/+/, '').trim()
    const trimmed = text.trim()
    const prefixRe = new RegExp(`^/${cmdName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`)
    primaryText = prefixRe.test(trimmed)
      ? trimmed
      : trimmed
        ? `/${cmdName} ${trimmed}`
        : `/${cmdName}`
    invokedCommandName = cmdName
  } else {
    const rawCommand = acpCommandName(text)
    if (rawCommand && knownCommandNames.has(rawCommand)) {
      primaryText = text.trimStart()
      invokedCommandName = rawCommand
    } else if (firstSkill) {
      const firstSlug = firstSkill.slug.replace(/^\/+/, '').trim()
      if (firstSlug && knownCommandNames.has(firstSlug)) {
        const trimmed = text.trim()
        primaryText = trimmed ? `/${firstSlug} ${trimmed}` : `/${firstSlug}`
        invokedCommandName = firstSlug
      }
    }
  }

  // 2. Skills -> native resource_link (plus concise fallback note for unlinked skills)
  const fallbackSkills: string[] = []
  const additionalLinkedSkills: string[] = []
  let orchestration = false
  for (const sk of skills ?? []) {
    if (isOrchestrationSkill(sk)) {
      orchestration = true
      continue
    }
    const slug = sk.slug.replace(/^\/+/, '').trim()
    const hasPath = Boolean(sk.path?.trim())
    const linked = hasPath
      ? pushResourceLink(resolveMentionAbsPath(sk.path, cwd), slug || sk.name)
      : false
    if (slug && slug !== invokedCommandName) {
      if (linked) {
        additionalLinkedSkills.push(`/${slug}`)
      } else {
        fallbackSkills.push(`- /${slug} (${sk.name})${hasPath ? `: ${sk.path}` : ''}`)
      }
    }
  }
  if (additionalLinkedSkills.length > 0) {
    secondaryNotes.push(
      `${promptText('adapter.prompt.additionalSkills')}\n${additionalLinkedSkills.join(', ')}`
    )
  }
  if (fallbackSkills.length > 0) {
    secondaryNotes.push(`${promptText('adapter.prompt.specifiedSkills')}\n${fallbackSkills.join('\n')}`)
  }

  // 3. Mentions -> native ACP resource_link for file/folder/skill; text context for thread/memory
  const textMentionLines: string[] = []
  for (const m of mentions ?? []) {
    if ((m.kind === 'file' || m.kind === 'folder') && m.path?.trim()) {
      const absPath = resolveMentionAbsPath(m.path.trim(), cwd)
      const target = allowResourceLinks && await fileInside([cwd, ...(options.additionalDirectories ?? [])], absPath, m.kind)
      const linked = target && pushResourceLink(target, m.label || path.basename(target))
      if (!linked) {
        textMentionLines.push(
          `- [${m.kind === 'folder' ? promptText('adapter.prompt.folderTag') : promptText('adapter.prompt.fileTag')}] ${m.label}: ${absPath}`
        )
      }
    } else if (m.kind === 'skill' && m.path?.trim()) {
      if (isOrchestrationSkill(m)) {
        orchestration = true
        continue
      }
      const absPath = resolveMentionAbsPath(m.path.trim(), cwd)
      const linked = pushResourceLink(absPath, m.label)
      if (!linked) {
        textMentionLines.push(`- [Skill] ${m.label} (${absPath})`)
      }
    } else if (m.kind === 'thread') {
      textMentionLines.push(
        `- [${promptText('adapter.prompt.threadTag')}] ${m.label}${m.content ? `\n${m.content}` : ''}`
      )
    } else if (m.kind === 'memory') {
      textMentionLines.push(
        `- [${promptText('adapter.prompt.memoryTag')}] ${m.label}${m.content ? `\n${m.content}` : ''}`
      )
    } else if (m.kind === 'plugin' || m.kind === 'app' || m.kind === 'mcp') {
      textMentionLines.push(
        `- [${m.kind.toUpperCase()}] ${m.label}${m.uri || m.path ? ` (${m.uri || m.path})` : ''}`
      )
    } else {
      textMentionLines.push(`- [${m.kind}] ${m.label}${m.path ? `: ${m.path}` : ''}`)
    }
  }
  if (orchestration) secondaryNotes.push(ORCHESTRATION_REQUEST)
  if (textMentionLines.length > 0) {
    secondaryNotes.push(
      `${promptText('adapter.prompt.referencedContext')}\n${textMentionLines.join('\n')}`
    )
  }

  // 4. Attachments -> native image blocks & resource_links (fallback to text note if needed)
  for (const att of attachments ?? []) {
    const rawPath = att.path?.trim()
    if (!rawPath) continue
    const absPath = resolveMentionAbsPath(rawPath, cwd)
    if (isVisionImageAttachment(att)) {
      const mimeType = resolveVisionImageMime(att)
      try {
        const buf = await readFile(absPath)
        if (buf.length <= 4 * 1024 * 1024) {
          extraBlocks.push({
            type: 'image',
            data: buf.toString('base64'),
            mimeType
          })
          continue
        }
      } catch {
        // Fallback to resource link or path note
      }
      if (!pushResourceLink(absPath, att.name, mimeType)) {
        fileNotes.push(`- [${promptText('adapter.prompt.imageTag')}] ${att.name}: ${absPath}`)
      }
    } else {
      if (!pushResourceLink(absPath, att.name, att.mimeType)) {
        fileNotes.push(`- ${att.name}: ${absPath}`)
      }
    }
  }
  if (fileNotes.length > 0) {
    secondaryNotes.push(`${promptText('adapter.prompt.attachedFiles')}\n${fileNotes.join('\n')}`)
  }

  // Assemble blocks:
  // - When a native /<command> is active, byte 0 MUST be primaryText (`/<command>`).
  // - For normal turns (including messages starting with Unix paths like `/Users/...` or API
  //   routes like `/api/v1/...`), emit static `systemContext` as Block 0 before `primaryText`
  //   so the static prefix sits at byte 0 for optimal Prompt Cache prefix sharing.
  const isSlashCommand = Boolean(invokedCommandName)
  const blocks: Array<Record<string, unknown>> = []
  if (!isSlashCommand && systemContext?.trim()) {
    blocks.push({ type: 'text', text: systemContext.trim() })
    blocks.push({ type: 'text', text: primaryText })
    if (secondaryNotes.length > 0) {
      blocks.push({ type: 'text', text: secondaryNotes.join('\n\n') })
    }
  } else {
    blocks.push({ type: 'text', text: primaryText })
    const secondaryParts: string[] = []
    if (systemContext?.trim()) secondaryParts.push(systemContext.trim())
    if (secondaryNotes.length > 0) secondaryParts.push(secondaryNotes.join('\n\n'))
    if (secondaryParts.length > 0) {
      blocks.push({ type: 'text', text: secondaryParts.join('\n\n') })
    }
  }

  if (kind === 'antigravity') {
    // ORCA's Antigravity dialect glues text blocks and interprets context commands.
    const primaryIndex = !isSlashCommand && systemContext?.trim() ? 1 : 0
    for (const [i, block] of blocks.entries()) {
      if (typeof block.text !== 'string') continue
      if (i !== primaryIndex) block.text = escapeAgyContextCommands(block.text)
      if (i < blocks.length - 1) block.text += '\n\n'
    }
  }
  blocks.push(...extraBlocks)
  return blocks
}

export class AcpAgentAdapter implements AgentAdapter {
  public readonly kind: AcpKind
  private readonly runtimes = new Map<string, AcpSessionRuntime>()
  private readonly processLeases = new Map<string, AcpProcessLease>()
  private readonly pendingLeaseCreations = new Map<string, Promise<AcpProcessLease | null>>()
  private readonly idleTtlMs: number
  private readonly inMemoryIdleTtlMs: number
  private readonly idleSweepIntervalMs: number
  private readonly maxRuntimes: number
  private readonly maxInMemoryRuntimes: number
  private readonly catalogCacheTtlMs: number
  private idleSweepTimer: NodeJS.Timeout | null = null
  private cachedCatalog: AgentModelCatalog | null = null
  private cachedCatalogEnvFingerprint: string | null = null
  private cachedCatalogFetchedAtMs = 0
  private cachedCapabilities: AgentCapabilitiesSnapshot | null = null
  private cachedCapabilitiesScope: string | null = null
  private cachedCapabilitiesFetchedAtMs = 0
  private readonly inFlightProbes = new Map<
    string,
    Promise<{ catalog: AgentModelCatalog | null; commands: AgentNativeCommand[] }>
  >()

  private readonly resolveAgyAccountKey?: () => string
  private readonly resolveVersion?: AgyAdapterOptions['resolveVersion']
  private readonly onQuotaUpdate?: AgyAdapterOptions['onQuotaUpdate']

  constructor(
    private readonly getSettings?: () => AppSettings,
    private readonly resolveDetectedBinary?: () => string | null,
    private readonly resolveActiveRuntimeIsolation?: () => AgentRuntimeIsolation | null,
    options?: AgyAdapterOptions
  ) {
    this.kind = options?.kind ?? 'antigravity'
    this.onQuotaUpdate = options?.onQuotaUpdate
    this.idleTtlMs = Math.max(1_000, options?.idleTtlMs ?? DEFAULT_IDLE_TTL_MS)
    this.inMemoryIdleTtlMs = Math.max(
      1_000,
      Math.min(this.idleTtlMs, options?.inMemoryIdleTtlMs ?? DEFAULT_IN_MEMORY_IDLE_TTL_MS)
    )
    this.idleSweepIntervalMs = Math.max(
      250,
      options?.idleSweepIntervalMs ?? Math.min(this.inMemoryIdleTtlMs, DEFAULT_IDLE_SWEEP_INTERVAL_MS)
    )
    this.maxRuntimes = Math.max(1, options?.maxRuntimes ?? DEFAULT_MAX_RUNTIMES)
    this.maxInMemoryRuntimes = Math.max(1, options?.maxInMemoryRuntimes ?? DEFAULT_MAX_IN_MEMORY_RUNTIMES)
    this.catalogCacheTtlMs = Math.max(0, options?.catalogCacheTtlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS)
    this.resolveAgyAccountKey = options?.resolveAgyAccountKey
    this.resolveVersion = options?.resolveVersion
  }

  private hasActiveSubagents(rt: AcpSessionRuntime): boolean {
    for (const child of rt.subagents.values()) {
      if (!TERMINAL_ACP_SUBAGENT_STATUSES.has(child.status.toLowerCase())) {
        return true
      }
    }
    return false
  }

  private isRuntimeIdle(rt: AcpSessionRuntime): boolean {
    return (
      !rt.initializing &&
      rt.activeTurn === null &&
      rt.pendingApprovals.size === 0 &&
      rt.pendingQuestions.size === 0 &&
      !this.hasActiveSubagents(rt)
    )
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
      if (!this.isRuntimeIdle(rt)) continue
      const ttlMs = rt.inMemoryThread ? this.inMemoryIdleTtlMs : this.idleTtlMs
      if (!rt.client.isAlive || nowMs - rt.lastUsedAt >= ttlMs) {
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
    const toClose: AcpSessionRuntime[] = []
    if (!incomingInMemory) {
      // In-memory / non-persisted isolated threads are exempt from ordinary runtime pressure.
      const ordinary = Array.from(this.runtimes.values()).filter((rt) => !rt.inMemoryThread)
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
    // Separate hard cap on inMemoryThread runtimes so orphaned isolated threads cannot leak unboundedly.
    const inMemory = Array.from(this.runtimes.values()).filter((rt) => rt.inMemoryThread)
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

  private resolveAccountKey(): string {
    if (isCustomAgentKind(this.kind)) {
      return createHash('sha256').update(JSON.stringify(this.getSettings?.().customAcpAgents?.[this.kind] ?? null)).digest('hex')
    }
    return this.resolveAgyAccountKey?.() ?? 'native'
  }

  private currentEnvFingerprint(isolation?: AgentRuntimeIsolation): string {
    const agyIso = this.resolveAgyIsolation(isolation)
    return envFingerprintOf(
      this.resolveBinary(),
      this.resolveExtraEnv(),
      agyIso?.agyGeminiDir,
      this.resolveAccountKey()
    )
  }

  private findMatchingAliveRuntime(cwd: string, envFp: string, requireCommands = false): AcpSessionRuntime | null {
    const resolvedCwd = path.resolve(cwd)
    let best: AcpSessionRuntime | null = null
    for (const rt of this.runtimes.values()) {
      if (rt.employeeLocalOnly || !rt.client.isAlive || rt.envFingerprint !== envFp) continue
      if (path.resolve(rt.cwd) !== resolvedCwd) continue
      if (requireCommands && (rt.skillLinks || !rt.availableCommands.length)) continue
      if (!best || rt.lastUsedAt > best.lastUsedAt) {
        best = rt
      }
    }
    return best
  }

  private resolveBinary(): string {
    if (isCustomAgentKind(this.kind)) {
      const command = this.getSettings?.().customAcpAgents?.[this.kind]?.command
      if (!command) throw uiException('agentConfig', this.kind)
      if (command.startsWith('~/')) return path.join(os.homedir(), command.slice(2))
      return path.isAbsolute(command) ? command : this.resolveDetectedBinary?.() || command
    }
    const rawOverride = this.getSettings?.().agentBinaryOverrides?.[this.kind]?.trim()
    if (rawOverride) {
      return rawOverride.startsWith('~/') ? path.join(os.homedir(), rawOverride.slice(2)) : rawOverride
    }
    return this.resolveDetectedBinary?.() || AGENT_BINARIES[this.kind]
  }

  private resolveExtraEnv(): Record<string, string> {
    const env = this.getSettings?.().agentExtraEnv ?? {}
    return this.kind === 'antigravity' ? { ...env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' } : env
  }

  private resolveAgyIsolation(
    isolation?: AgentRuntimeIsolation | null,
    options?: { allowPersonal?: boolean }
  ): {
    baseGeminiDir: string
    sharedAgyGeminiDir: string
    agyGeminiDir: string
    agyAppDataDirName: string
  } | null {
    if (this.kind !== 'antigravity') return null
    const chosen = isolation ?? this.resolveActiveRuntimeIsolation?.() ?? null
    const rawDir = this.resolveExtraEnv().GEMINI_HOME
    if (!rawDir) throw uiError('agyHome', new Error('Antigravity requires a private GEMINI_HOME'))
    if (chosen?.agyGeminiDir && path.resolve(chosen.agyGeminiDir) !== path.resolve(rawDir)) {
      throw uiException('accountSelect')
    }
    const baseGeminiDir = path.resolve(rawDir)
    if (rawDir !== path.join(this.resolveExtraEnv().HOME, '.gemini')) throw uiException('accountInvalid')
    const sharedAgyGeminiDir = path.resolve(
      chosen?.sharedAgyGeminiDir?.trim() || path.join(path.dirname(baseGeminiDir), 'shared-gemini')
    )
    const selectedDir = options?.allowPersonal === false ? sharedAgyGeminiDir : baseGeminiDir
    return {
      baseGeminiDir,
      sharedAgyGeminiDir,
      agyGeminiDir: selectedDir,
      agyAppDataDirName: chosen?.agyAppDataDirName?.trim() || 'antigravity-cli'
    }
  }

  /**
   * Returns true when every live AGY runtime using `agyGeminiDir` (via `rt.skillsBaseDir`, covering
   * both direct `gemini` and shared-only `shared-gemini` overlays — or all runtimes when omitted)
   * has no active turn / pending prompt AND has been idle for at least `idleMs` (default 5 min).
   * Used to gate routine AGY skill disk writes so active conversations keep warm KV cache.
   */
  public isIdleForSkillFlush(
    agyGeminiDir?: string | null,
    idleMs = 300_000,
    nowMs = Date.now()
  ): boolean {
    const normalized = agyGeminiDir ? path.resolve(agyGeminiDir) : null
    for (const rt of this.runtimes.values()) {
      if (!rt.client.isAlive) continue
      if (normalized) {
        const effectiveSkillsBase = rt.skillsBaseDir
          ? path.resolve(rt.skillsBaseDir)
          : rt.skillsBaseDir === null
            ? null
            : rt.agyGeminiDir
              ? path.resolve(rt.agyGeminiDir)
              : null
        if (!effectiveSkillsBase || effectiveSkillsBase !== normalized) continue
      }
      if (!this.isRuntimeIdle(rt)) return false
      const idleSince = rt.lastTurnCompletedAt || rt.lastUsedAt
      if (nowMs - idleSince < idleMs) return false
    }
    return true
  }

  public onSkillsChanged(isolation: AgentRuntimeIsolation): void {
    const envFp = this.currentEnvFingerprint(isolation)
    // Cache-safe: NEVER mark live runtimes for respawn or kill active AGY processes mid-session!
    // Only refresh cached capabilities & clear in-flight probes so new sessions see updated skills.
    if (this.cachedCapabilitiesScope?.endsWith(`\0${envFp}`)) {
      this.cachedCapabilities = null
      this.cachedCapabilitiesScope = null
    }
    for (const scope of this.inFlightProbes.keys()) {
      if (scope.endsWith(`\0${envFp}`)) this.inFlightProbes.delete(scope)
    }
  }

  private cacheCommands(scope: string, commands: AgentNativeCommand[]): AgentCapabilitiesSnapshot {
    this.cachedCapabilities = {
      agentType: this.kind,
      commands,
      skills: agyCommandsToSkills(commands),
      plugins: [],
      apps: [],
      mcpServers: [],
      fetchedAt: new Date().toISOString()
    }
    this.cachedCapabilitiesScope = scope
    this.cachedCapabilitiesFetchedAtMs = Date.now()
    return this.cachedCapabilities
  }

  private knownCommandNames(rt: AcpSessionRuntime): Set<string> {
    const names = new Set<string>()
    const cached = this.cachedCapabilitiesScope === commandScope(rt.cwd, rt.envFingerprint)
      ? this.cachedCapabilities?.commands
      : undefined
    for (const c of rt.availableCommands.length ? rt.availableCommands : cached ?? []) names.add(c.name)
    return names
  }

  private parseCatalog(session: AcpSessionOptions): AgentModelCatalog {
    return this.kind === 'antigravity'
      ? parseAgyModelsFromSessionNew(session)
      : acpModelCatalog(this.kind, session)
  }

  private async probeAcpSession(cwd: string): Promise<{
    catalog: AgentModelCatalog | null
    commands: AgentNativeCommand[]
  }> {
    const envFp = this.currentEnvFingerprint()
    const scope = commandScope(cwd, envFp)
    const existing = this.inFlightProbes.get(scope)
    if (existing) return existing

    const promise = this.runAcpProbe(cwd, envFp).then(result => {
      // A sync may have invalidated this probe while ACP was discovering commands.
      if (this.inFlightProbes.get(scope) !== promise) return { ...result, commands: [] }
      if (result.commands.length) this.cacheCommands(scope, result.commands)
      return result
    }).finally(() => {
      if (this.inFlightProbes.get(scope) === promise) {
        this.inFlightProbes.delete(scope)
      }
    })
    this.inFlightProbes.set(scope, promise)
    return promise
  }

  private initializeParams(employeeLocalOnly = false) {
    return {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        cursors: {},
        ...(!employeeLocalOnly ? { subagents: {}, elicitation: { form: {} } } : {}),
        ...(this.kind === 'opencode' && !employeeLocalOnly ? { _meta: { 'opencode/child-session-updates': true } } : {}),
        ...(this.kind === 'workbuddy' && !employeeLocalOnly ? { _meta: { 'codebuddy.ai': { question: true } } } : {}),
        // Request the same model IDs as cursor/list_available_models, with effort separate.
        ...(this.kind === 'cursor' ? { _meta: { parameterizedModelPicker: true } } : {})
      },
      clientInfo: { name: 'iipark', version: '0.1.0' }
    }
  }

  public async readAccountQuota(): Promise<unknown> {
    const fingerprint = this.currentEnvFingerprint()
    const live = [...this.runtimes.values()].find(rt =>
      rt.client.isAlive && rt.acpSessionId && rt.envFingerprint === fingerprint
    )
    const warmLease = !live
      ? [...this.processLeases.values()].find(
          (lease) => lease.client.isAlive && lease.capabilities && lease.envFingerprint === fingerprint
        )
      : undefined
    const isolation = this.resolveAgyIsolation()
    if (isolation && !live && !warmLease) {
      await checkAgyAccount(isolation.baseGeminiDir, isolation.agyAppDataDirName)
    }
    await verifyPreparedOverlay(live?.overlay ?? warmLease?.overlay)
    const env = await acpProcessEnvironment(this.resolveExtraEnv())
    if (fingerprint !== this.currentEnvFingerprint()) throw new Error('ACP account changed before quota')
    const cwd = env.TMPDIR
    if (!cwd || cwd !== path.join(accountWorkingHome(env)!, '.tmp')) throw new Error('Invalid ACP temporary directory')
    await checkAgyDirectoryAsync(cwd)
    const args = acpArguments(this.kind, this.getSettings?.())
    if (isolation) args.push('--gemini-dir', isolation.baseGeminiDir, '--app-data-dir', isolation.agyAppDataDirName)
    const reusedClient = live?.client ?? warmLease?.client
    const client = reusedClient ?? new AcpAgentConnection({
      command: this.resolveBinary(), args,
      env, cwd, onNotification: () => {}
    })
    try {
      const capabilities = reusedClient ? undefined : (await client.request<{
        agentCapabilities?: { quota?: object; _meta?: { kiro?: { extensionMethods?: string[] } } }
      }>('initialize', this.initializeParams(), 15_000)).agentCapabilities
      const supportsQuota = live
        ? live.supportsQuota
        : warmLease?.capabilities
          ? warmLease.capabilities.supportsQuota
          : Boolean(capabilities?.quota)
      if (!supportsQuota) {
        // IIPark starts Kiro v3. Its account endpoint is optional per server.
        const methods = capabilities?._meta?.kiro?.extensionMethods
        const available = live
          ? live.supportsKiroUsage
          : warmLease?.capabilities
            ? warmLease.capabilities.supportsKiroUsage
            : Array.isArray(methods) && methods.includes('_kiro/account/getUsage')
        if (this.kind !== 'kiro' || !available) return null
        return await client.request('_kiro/account/getUsage', {}, 10_000)
      }
      // claude-agent-acp performs its usage read through a live query. Never send a prompt.
      const hasWarmClaudeSession = Boolean(
        live?.acpSessionId ||
          (warmLease && Array.from(warmLease.sessions).some((s) => Boolean(s.acpSessionId)))
      )
      if (!hasWarmClaudeSession && this.kind === 'claude') {
        await client.request('session/new', { cwd, mcpServers: [] }, 20_000)
      }
      return await client.request('quota/status', {}, 10_000)
    } finally {
      if (!reusedClient) await client.dispose()
    }
  }

  private async runAcpProbe(
    cwd: string,
    envFp: string
  ): Promise<{
    catalog: AgentModelCatalog | null
    commands: AgentNativeCommand[]
  }> {
    let probe: AcpAgentConnection | null = null
    let capturedCommands: AgentNativeCommand[] = []
    let probeSessionId: string | undefined
    let canDeleteSession = false
    let provisional: { sessionId: string; commands: AgentNativeCommand[] } | undefined
    let agentVersion: string | undefined
    let resolveCommands!: () => void
    const commandsReceived = new Promise<void>((resolve) => {
      resolveCommands = resolve
    })

    try {
      const agyIso = this.resolveAgyIsolation()
      if (agyIso) await checkAgyAccount(agyIso.baseGeminiDir, agyIso.agyAppDataDirName)
      const settings = this.getSettings?.()
      const command = this.resolveBinary()
      const env = await acpProcessEnvironment(this.resolveExtraEnv())
      const acpArgs = acpArguments(this.kind, settings)
      if (agyIso) {
        if (env.GEMINI_HOME !== agyIso.baseGeminiDir) throw uiException('accountInvalid')
        await mkdir(path.join(agyIso.baseGeminiDir, 'config', 'skills'), { recursive: true, mode: 0o700 })
        await stripManagedAgyMcpConfig(agyIso.baseGeminiDir, { accountVerified: true })
        acpArgs.push(
          '--gemini-dir',
          agyIso.baseGeminiDir,
          '--app-data-dir',
          agyIso.agyAppDataDirName
        )
      }
      const skillFiles = agyIso
        ? await antigravitySkillFiles(agyIso.baseGeminiDir, agyIso.agyAppDataDirName)
        : undefined
      if (envFp !== this.currentEnvFingerprint()) throw new Error('ACP account changed before probe')
      probe = new AcpAgentConnection({
        command,
        args: acpArgs,
        cwd,
        env,
        onNotification: (method, payload) => {
          if (method !== 'session/update') return
          const params = (payload ?? {}) as Record<string, unknown>
          const update = (params.update ?? {}) as Record<string, unknown>
          if (update.sessionUpdate !== 'available_commands_update' || !Array.isArray(update.availableCommands)) return
          const sessionId = params.sessionId
          if (typeof sessionId !== 'string' || (probeSessionId && sessionId !== probeSessionId)) return
          const commands = parseAcpCommands(update.availableCommands, this.kind, skillFiles)
          // Orca readAcpSessionCommands: updates can precede the session/new response.
          if (!probeSessionId) {
            provisional = { sessionId, commands }
            return
          }
          capturedCommands = commands
          resolveCommands()
        }
      })
      const initialized = await probe.request<{
        agentInfo?: { version?: string }
        agentCapabilities?: { auth?: { status?: object }; sessionCapabilities?: { delete?: object } }
        authMethods?: { id: string; type?: string }[]
      }>(
        'initialize',
        this.initializeParams(),
        15_000
      )
      agentVersion = initialized?.agentInfo?.version
      const auth = this.kind !== 'antigravity' && initialized?.agentCapabilities?.auth?.status
        ? await probe.request<{ state: string }>('auth/status', {}, 5_000).catch(() => ({ state: 'unknown' }))
        : null
      // Hermes resolves the local profile's configured provider itself. The
      // independently added profile still requires its selected backend.
      if (this.kind === 'hermes' && !auth &&
          !initialized.authMethods?.some(method => (!method.type || method.type === 'agent') &&
            (isLocalAccount(env) && !env.HERMES_INFERENCE_PROVIDER ? !!method.id : method.id === env.HERMES_INFERENCE_PROVIDER))) {
        this.cachedCatalog = null
        return {
          catalog: { ...acpModelCatalog('hermes', {}), authStatus: 'unauthenticated', agentVersion },
          commands: []
        }
      }
      let catalog: AgentModelCatalog
      if (this.kind === 'cursor') {
        catalog = await cursorModelCatalog(probe)
      } else {
        const session = await probe.request<AcpSessionOptions & { sessionId: string }>(
          'session/new', { cwd, mcpServers: [] }, 20_000
        )
        if (!session?.sessionId) return { catalog: null, commands: [] }
        probeSessionId = session.sessionId
        canDeleteSession = Boolean(initialized.agentCapabilities?.sessionCapabilities?.delete)
        if (provisional?.sessionId === probeSessionId) {
          capturedCommands = provisional.commands
          resolveCommands()
        }
        catalog = this.parseCatalog(session)
        if (this.kind !== 'antigravity') {
          await checkAcpAccess(catalog, command, cwd, env, auth,
            isCustomAgentKind(this.kind) ? settings?.customAcpAgents?.[this.kind] : undefined)
        }
      }
      if (agentVersion) catalog.agentVersion = agentVersion
      if (auth?.state === 'unauthenticated') catalog.authStatus = auth.state
      // A custom agent may return a public catalog even without credentials.
      if (catalog.authStatus === 'unauthenticated' ||
          (isCustomAgentKind(this.kind) && catalog.authStatus !== 'authenticated')) {
        this.cachedCatalog = null
        return { catalog: { ...catalog, models: [], defaultModelId: null }, commands: [] }
      }
      if (catalog.models.length > 0) {
        this.cachedCatalog = catalog
        this.cachedCatalogEnvFingerprint = envFp
        this.cachedCatalogFetchedAtMs = Date.now()
      }

      // Wait up to 1500ms for available_commands_update notification after session/new
      if (this.kind !== 'cursor' && capturedCommands.length === 0) {
        let timer: NodeJS.Timeout | undefined
        await Promise.race([
          commandsReceived,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 1500)
          })
        ])
        if (timer) clearTimeout(timer)
      }

      return { catalog, commands: capturedCommands }
    } catch (error) {
      if (error instanceof AcpRpcError && error.code === -32000) {
        const catalog = this.parseCatalog({})
        catalog.authStatus = 'unauthenticated'
        catalog.agentVersion = agentVersion
        this.cachedCatalog = null
        return { catalog, commands: [] }
      }
      if (this.kind === 'opencode' || isCustomAgentKind(this.kind)) this.cachedCatalog = null
      return { catalog: null, commands: capturedCommands }
    } finally {
      if (probe && canDeleteSession && probeSessionId) {
        await probe.request('session/delete', { sessionId: probeSessionId }, 5_000).catch(() => undefined)
      }
      await probe?.dispose()
    }
  }

  public async getModelCatalog(cwd: string, refresh = false): Promise<AgentModelCatalog> {
    const envFp = this.currentEnvFingerprint()
    if (
      !refresh && this.cachedCatalog &&
      this.cachedCatalog.models.length > 0 &&
      this.cachedCatalogEnvFingerprint === envFp
    ) {
      if (Date.now() - this.cachedCatalogFetchedAtMs < this.catalogCacheTtlMs) {
        return this.cachedCatalog
      }
      const matchingRuntime = this.findMatchingAliveRuntime(cwd, envFp)
      if (matchingRuntime) {
        matchingRuntime.lastUsedAt = Date.now()
        return this.cachedCatalog
      }
    }

    const { catalog } = await this.probeAcpSession(cwd)
    if (catalog && (this.kind !== 'antigravity' || catalog.models.length > 0)) return catalog
    return (
      (this.cachedCatalogEnvFingerprint === envFp ? this.cachedCatalog : null) ?? {
        agentType: this.kind,
        models: [],
        defaultModelId: null,
        fetchedAt: new Date().toISOString()
      }
    )
  }

  public async getCapabilities(cwd: string): Promise<AgentCapabilitiesSnapshot> {
    const envFp = this.currentEnvFingerprint()
    const scope = commandScope(cwd, envFp)
    const reusableRuntime = this.findMatchingAliveRuntime(cwd, envFp, true)
    if (reusableRuntime) {
      reusableRuntime.lastUsedAt = Date.now()
      return this.cacheCommands(scope, reusableRuntime.availableCommands)
    }

    if (
      this.cachedCapabilities &&
      this.cachedCapabilities.commands.length > 0 &&
      this.cachedCapabilitiesScope === scope &&
      Date.now() - this.cachedCapabilitiesFetchedAtMs < this.catalogCacheTtlMs
    ) {
      return this.cachedCapabilities
    }

    // Cursor announces its commands only when an actual session is opened.
    const commands = this.kind === 'cursor' ? [] : (await this.probeAcpSession(cwd)).commands
    if (commands.length > 0) {
      return this.cacheCommands(scope, commands)
    }
    return (
      (this.cachedCapabilitiesScope === scope ? this.cachedCapabilities : null) ?? {
        agentType: this.kind,
        commands: [],
        skills: [],
        plugins: [],
        apps: [],
        mcpServers: [],
        fetchedAt: new Date().toISOString()
      }
    )
  }

  public async compactThread(sessionId: string): Promise<boolean | 'interrupted'> {
    const rt = this.runtimes.get(sessionId)
    if (!rt || !rt.client.isAlive || !rt.acpSessionId || rt.activeTurn) return false
    if (this.kind !== 'antigravity' && !rt.availableCommands.some(cmd => cmd.name === 'compact')) return false
    const acpSessionId = rt.acpSessionId
    const compactTurn: ActiveAcpTurn = {
      messageId: `compact-${randomUUID()}`,
      acpSessionId,
      turnId: randomUUID(),
      startedAtMs: Date.now(),
      declineAllApprovals: true,
      callbacks: {
        onEvent: () => undefined,
        onExternalThreadId: () => undefined
      },
      activeThinkingId: null,
      activeTextId: null,
      startedTools: new Map()
    }
    rt.activeTurn = compactTurn
    rt.lastUsedAt = Date.now()
    try {
      const res = (await rt.client.request(
        'session/prompt',
        {
          sessionId: acpSessionId,
          prompt: [{ type: 'text', text: '/compact' }]
        },
        60_000
      )) as { stopReason?: string } | null
      const now = Date.now()
      rt.lastUsedAt = now
      rt.lastTurnCompletedAt = now
      if (res?.stopReason === 'cancelled') return 'interrupted'
      rt.needsPostCompactContextRefresh = true
      return true
    } catch {
      return false
    } finally {
      if (rt.activeTurn === compactTurn) {
        rt.activeTurn = null
      }
      const now = Date.now()
      rt.lastUsedAt = now
      rt.lastTurnCompletedAt = now
    }
  }

  public async applyLiveConfig(sessionId: string, patch: AgentLiveConfigPatch): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt || rt.employeeLocalOnly) return
    rt.lastUsedAt = Date.now()
    if (patch.permissionMode) {
      rt.permissionMode = patch.permissionMode
    }
    if (rt.client.isAlive && rt.acpSessionId) {
      await this.syncAcpModeAndModel(
        rt,
        rt.permissionMode,
        patch.modelId !== undefined ? patch.modelId : rt.appliedModelId,
        patch.reasoningEffort !== undefined ? patch.reasoningEffort : (rt.appliedEffort ?? null)
      )
    }
  }

  public async forkThread(
    sessionId: string,
    cwd: string,
    mcpEnv: IIParkMcpEnv | null,
    browserMcp?: BrowserMcpConfig | null,
    workbenchMcp?: WorkbenchMcpConfig | null,
    point?: { threadId: string; messageId?: string },
    knowledgeMcp?: LocalKnowledgeMcpConfig | null,
    subagentMcp?: SubagentMcpConfig | null,
    computerMcp?: ComputerMcpConfig | null
  ): Promise<string | null> {
    const rt = this.runtimes.get(sessionId)
    if (!rt || rt.employeeLocalOnly || !rt.client.isAlive || !rt.acpSessionId || !rt.supportsFork || (point && rt.acpSessionId !== point.threadId)) return null
    rt.lastUsedAt = Date.now()
    const mcpServers = buildAcpMcpServers(
      mcpEnv,
      browserMcp,
      workbenchMcp,
      knowledgeMcp,
      {
        includeKnowledgeInAcp: !rt.usesEagerConfigFile,
        includeSubagentInAcp: true
      },
      subagentMcp,
      computerMcp
    )
    try {
      const res = (await rt.client.request(
        'session/fork',
        { sessionId: rt.acpSessionId, cwd, mcpServers, ...(point?.messageId ? { cursorId: point.messageId } : {}) },
        15_000
      )) as { sessionId?: string } | null
      if (res?.sessionId) {
        rt.abandonedForkIds.add(res.sessionId)
      }
      return res?.sessionId ?? null
    } catch {
      return null
    }
  }

  /**
   * Zero-spawn warm-process forked turn: forks directly on the parent session's already-warm
   * ACP client using the parent's same MCP servers (preserving prefix cache), runs a single
   * `session/prompt` with `declineAllApprovals: true` (silently cancelling any permission/question
   * requests), and never mutates `rt.acpSessionId`.
   */
  public async runForkedTurn(params: AgentForkedTurnParams): Promise<AgentForkedTurnResult> {
    params.signal?.throwIfAborted()
    const rt = this.runtimes.get(params.parentSessionId)
    if (
      !rt ||
      rt.employeeLocalOnly ||
      !rt.client.isAlive ||
      !rt.acpSessionId ||
      rt.cwd !== params.cwd || rt.envFingerprint !== this.currentEnvFingerprint() ||
      !rt.supportsFork ||
      rt.activeTurn !== null ||
      rt.pendingApprovals.size > 0 ||
      rt.pendingQuestions.size > 0 ||
      this.hasActiveSubagents(rt)
    ) {
      return {
        ok: false,
        text: '',
        error: `No available ${agentName(this.kind)} session to fork`
      }
    }

    rt.lastUsedAt = Date.now()
    const mcpServers = buildAcpMcpServers(
      params.mcpEnv,
      params.browserMcp,
      params.workbenchMcp,
      params.knowledgeMcp,
      {
        includeKnowledgeInAcp: !rt.usesEagerConfigFile,
        includeSubagentInAcp: true
      },
      params.subagentMcp,
      params.computerMcp
    )
    let forkedSessionId: string | null = null
    try {
      const res = (await rt.client.request(
        'session/fork',
        { sessionId: rt.acpSessionId, cwd: params.cwd, mcpServers },
        15_000
      )) as { sessionId?: string } | null
      forkedSessionId = res?.sessionId ?? null
      if (forkedSessionId) {
        rt.abandonedForkIds.add(forkedSessionId)
      }
    } catch (err) {
      return {
        ok: false,
        text: '',
        error: `session/fork failed: ${err instanceof Error ? err.message : String(err)}`
      }
    }
    params.signal?.throwIfAborted()
    if (!forkedSessionId) {
      return { ok: false, text: '', error: 'session/fork returned empty sessionId' }
    }

    if (
      !rt.client.isAlive ||
      rt.activeTurn !== null ||
      rt.pendingApprovals.size > 0 ||
      rt.pendingQuestions.size > 0 ||
      this.hasActiveSubagents(rt)
    ) {
      return {
        ok: false,
        text: '',
        forkedThreadId: forkedSessionId,
        error: 'Parent Antigravity runtime became busy during fork'
      }
    }

    const timeoutMs = Math.max(50, Math.min(30_000, params.timeoutMs ?? 15_000))
    let buf = ''
    let lastNonEmptyBuf = ''
    let sawToolSinceLastText = false
    let lastTextBlockId: string | null = null
    const ephemeralTurn: ActiveAcpTurn = {
      messageId: `fork-${randomUUID()}`,
      acpSessionId: forkedSessionId,
      turnId: randomUUID(),
      startedAtMs: Date.now(),
      declineAllApprovals: true,
      callbacks: {
        onExternalThreadId: () => undefined,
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
          }
        }
      },
      activeThinkingId: null,
      activeTextId: null,
      startedTools: new Map()
    }

    rt.activeTurn = ephemeralTurn
    let timer: NodeJS.Timeout | null = null
    let promptResult: { usage?: unknown } | null = null
    let onAbort: (() => void) | undefined

    try {
      // ACP forks inherit the parent's effort. Apply the requested variant only to the child.
      const effort = params.reasoningEffort ?? null
      const selection = this.modelSelection(rt, params.modelId ?? rt.appliedModelId, effort)
      if (selection.concreteModelId) {
        await rt.client.request('session/set_model', {
          sessionId: forkedSessionId,
          modelId: selection.concreteModelId
        }, Math.min(timeoutMs, 10_000))
      } else {
        await applyAcpModel(rt.client, forkedSessionId, structuredClone(rt.options), selection.modelId, effort)
      }
      params.signal?.throwIfAborted()
      const promptReq = rt.client.request(
        'session/prompt',
        {
          sessionId: forkedSessionId,
          prompt: [{ type: 'text', text: params.prompt }]
        },
        timeoutMs
      )
      // Suppress unhandled rejection if timeout settles first and promptReq rejects after session/cancel
      promptReq.catch(() => undefined)
      promptResult = await Promise.race([
        promptReq,
        new Promise<never>((_resolve, reject) => {
          const cancel = (error: Error) => {
            if (rt.client.isAlive) {
              rt.client.notify('session/cancel', { sessionId: forkedSessionId })
            }
            reject(error)
          }
          onAbort = () => cancel(params.signal!.reason)
          params.signal?.addEventListener('abort', onAbort, { once: true })
          timer = setTimeout(() => cancel(new Error(`Forked ${agentName(this.kind)} turn timed out after ${timeoutMs}ms`)), timeoutMs)
          timer.unref?.()
        })
      ]) as { usage?: unknown } | null

      return {
        ok: true,
        text: (buf.trim() || lastNonEmptyBuf.trim()),
        forkedThreadId: forkedSessionId
      }
    } catch (err) {
      return {
        ok: false,
        text: '',
        forkedThreadId: forkedSessionId,
        error: err instanceof Error ? err.message : String(err)
      }
    } finally {
      if (onAbort) params.signal?.removeEventListener('abort', onAbort)
      const rawForkUsage =
        promptResult?.usage && typeof promptResult.usage === 'object' && !Array.isArray(promptResult.usage)
          ? (promptResult.usage as Record<string, unknown>)
          : null
      const forkFields = rawForkUsage ? readAcpRawUsageFields(rawForkUsage) : null
      const forkIncludesCached = acpInputIncludesCached(
        this.kind,
        rawForkUsage,
        forkFields?.inputTokens,
        forkFields?.cachedTokens,
        forkFields?.cacheWriteTokens
      )
      const resolvedForkModelId =
        params.modelId ?? rt.appliedModelId ?? this.cachedCatalog?.defaultModelId ?? null
      params.onUsage?.(
        this.kind,
        resolvedForkModelId,
        readTokenUsage(promptResult?.usage, { inputIncludesCached: forkIncludesCached })
      )
      if (timer) clearTimeout(timer)
      if (rt.activeTurn === ephemeralTurn) {
        rt.activeTurn = null
      }
      rt.lastUsedAt = Date.now()
    }
  }

  public async sendTurn(params: AgentSendTurnParams): Promise<void> {
    if (params.nativeCommand && params.nativeCommand.agentType !== this.kind) {
      throw uiException('agentCommand')
    }
    const config = params.subagentMcp
    const officeTurn = config?.officeTurnTools?.length && !config.officeChat &&
      config.currentDepth === 0 && config.maxDepth === 0 && params.employeeLocalOnly &&
      params.permissionMode === 'plan' && params.requirePlanMode && params.declineAllApprovals &&
      config.officeTurnTools.every(name => /^[a-zA-Z0-9_-]+$/.test(name))
    if (config?.officeTurnTools && !officeTurn) throw uiException('officePermission')
    if (params.reuseOfficeTurnToken) {
      const validSession = isolatedSession(params)
        ? threadContinuation(params) && !params.resetThread && !params.externalThreadId
        : params.officeToolSignature && Boolean(params.resetThread) !== Boolean(params.externalThreadId)
      if (!officeTurn || !validSession) throw uiException('sessionChanged')
    }
    if (params.browserCli) {
      const validScope = params.browserCli.bossChat ? !config || config.currentDepth === 0 : config && config.currentDepth > 0
      if (!validScope || params.employeeLocalOnly || params.declineAllApprovals || isolatedSession(params) ||
          !params.browserCli.token || config?.officeTurnTools || config?.officeChat || params.browserMcp) {
        throw uiException('browserPermission')
      }
    }
    if (params.employeeLocalOnly && (
      (params.permissionMode !== 'ask' && params.permissionMode !== 'plan') ||
      params.sandboxOverride !== (params.permissionMode === 'plan' ? 'read-only' : 'workspace-write') ||
      params.preserveWarmSessionMode || params.allowNativeMemories || params.knowledgeExtractionOnly ||
      params.mcpEnv || params.knowledgeMcp || params.browserMcp || params.computerMcp ||
      params.workbenchMcp || (params.subagentMcp && !officeTurn) ||
      (params.nativeCommand && params.nativeCommand.kind !== 'skill') || params.goalAction || params.goalObjective
    )) {
      throw uiException('employeeIsolated')
    }
    if (params.employeeLocalOnly && params.serviceTier === 'priority') {
      throw uiException('standard')
    }
    if (isolatedSession(params) && this.kind !== 'antigravity' && this.kind !== 'claude') {
      throw uiException('isolation')
    }
    const rt = await this.ensureRuntime(params)

    if (rt.activeTurn) {
      throw uiException('turnInProgress')
    }
    if (rt.employeeLocalOnly && this.kind !== 'antigravity' && params.additionalDirectories?.length &&
        !rt.supportsAdditionalDirectories) {
      throw uiException('extraFolder')
    }
    if (rt.employeeLocalOnly && params.permissionMode !== 'plan' && !params.requirePlanMode &&
        params.additionalDirectories?.length && params.writableAdditionalDirectories !== undefined &&
        params.writableAdditionalDirectories.length < params.additionalDirectories.length) {
      throw uiException('isolation')
    }

    rt.lastUsedAt = Date.now()
    if (!params.preserveWarmSessionMode) {
      rt.permissionMode = params.permissionMode
    }
    try {
      const { sessionId, createdFresh } = await this.ensureAcpSession(rt, params)
      await this.promptSession(rt, params, sessionId, createdFresh)
    } catch (error) {
      if (error instanceof AcpRpcError) {
        if (error.code === -32000) {
          if (this.runtimes.get(params.sessionId) === rt) await this.closeSession(params.sessionId)
          const name = agentName(this.kind)
          throw uiException('signIn', name)
        }
        const details = (error.data as { details?: unknown } | null)?.details
        if (typeof details === 'string') throw new Error(details)
      }
      throw error
    }
  }

  private async promptSession(
    rt: AcpSessionRuntime,
    params: AgentSendTurnParams,
    acpSessionId: string,
    createdFresh: boolean
  ): Promise<void> {
    if (!params.preserveWarmSessionMode || createdFresh) {
      await this.syncAcpModeAndModel(
        rt,
        params.permissionMode,
        params.modelId,
        params.reasoningEffort
      )
    }
    if (params.requirePlanMode && !isAcpPlanMode(rt.appliedModeId)) {
      throw uiException('planCancelled', agentName(this.kind))
    }

    if (params.signal?.aborted) {
      params.callbacks.onEvent({ type: 'turn_completed', stopped: true, sessionId: params.sessionId, messageId: params.messageId })
      return
    }
    const turnId = randomUUID()
    const startedAtMs = Date.now()
    const promptTracker = createAcpPromptTracker(params.signal)
    const turn: ActiveAcpTurn = {
      messageId: params.messageId,
      acpSessionId,
      turnId,
      startedAtMs,
      meetingImages: params.meetingImages,
      officeActions: params.subagentMcp?.officeTurnTools
        ? { tools: params.subagentMcp.officeTurnTools, calls: new Set() } : undefined,
      declineAllApprovals: Boolean(params.declineAllApprovals),
      knowledgeExtractionOnly: Boolean(params.knowledgeExtractionOnly),
      promptTracker,
      callbacks: params.callbacks,
      activeThinkingId: null,
      activeTextId: null,
      startedTools: new Map()
    }
    rt.activeTurn = turn

    params.callbacks.onEvent({
      type: 'turn_started',
      sessionId: params.sessionId,
      turnId,
      messageId: params.messageId
    })

    // An interactive request lives until the server replies, exits or receives session/cancel.
    // Utility work retains a bounded deadline and never waits for interactive input.
    const promptTimeout = params.declineAllApprovals ? 600_000 : 0
    try {
      const knownCmds = this.knownCommandNames(rt)
      if (params.employeeLocalOnly) {
        // Only an agent-declared skill may start a constrained business turn. Trust
        // the agent's catalog, not a kind or a command name supplied by the renderer.
        const raw = acpCommandName(params.text)
        // A raw command can arrive before available_commands_update. Do not treat
        // paths such as /Users/me/repo as commands when typing a file reference.
        const rawCommand = raw && (knownCmds.has(raw) || /^[\p{L}\p{N}_.:-]+$/u.test(raw)) ? raw : undefined
        const skill = params.skills?.find(item => !isOrchestrationSkill(item))
        const requested = params.nativeCommand?.name || rawCommand ||
          (skill && !skill.path ? skill.slug : undefined)
        if (requested) {
          const catalog = rt.availableCommands.length
            ? rt.availableCommands
            : (await this.getCapabilities(params.cwd)).commands
          if (!catalog.some(c => c.name === requested && c.kind === 'skill')) {
            throw uiException('skillMissing')
          }
          knownCmds.add(requested)
        }
      }
      const context = params.systemContext ?? params.fallbackSystemContext
      const meetingContext = params.meetingImages && context ? createHash('sha256').update(context).digest('hex') : undefined
      const shouldInjectInitialContext = createdFresh || Boolean(rt.needsPostCompactContextRefresh) ||
        Boolean(params.reinjectSystemContext && (!meetingContext || rt.meetingContext !== meetingContext))
      const continuation = threadContinuation(params)
      const content = !shouldInjectInitialContext && rt.continuationReady && continuation
        ? continuation.update : params.text
      const text = params.reuseOfficeTurnToken
        ? `${content}\n\nInclude turnKey="${params.messageId}" in every tool call this turn. Never say it aloud.`
        : content
      rt.continuationReady = false
      // Isolated Claude ACP sessions already receive `systemPrompt` via `_meta.claudeCode.options.systemPrompt`
      // on `session/new`; skip duplicating it into Block 0 of the Turn-1 user prompt.
      const claudeSessionDeliveredSystemPrompt =
        createdFresh && (Boolean(rt.sessionDeliveredSystemPrompt) || (isolatedSession(params) && this.kind === 'claude'))
      rt.sessionDeliveredSystemPrompt = false
      const initialContext = shouldInjectInitialContext && !claudeSessionDeliveredSystemPrompt ? context : undefined
      // Keep the catalog scoped to this ACP session. Changing a Bot's links should also reach a warm thread.
      // Only emit the cleared-list notice when this session previously delivered a non-empty skill catalog.
      const library = params.librarySkills ?? []
      const catalog = params.librarySkills && (library.length || rt.libraryCatalog)
        ? libraryGuide(library, rt.skillLinks?.paths) : undefined
      const libraryUpdate = shouldInjectInitialContext || rt.libraryCatalog !== catalog ? catalog : undefined
      const turnSystemContext = [initialContext, params.knowledgeContext, libraryUpdate].filter(Boolean).join('\n\n') || undefined

      const promptBlocks = await buildAcpPromptBlocks({
        agentType: this.kind,
        additionalDirectories: params.additionalDirectories,
        cwd: params.cwd,
        text,
        systemContext: turnSystemContext,
        attachments: params.attachments,
        skills: params.skills,
        mentions: params.mentions,
        nativeCommand: params.nativeCommand,
        knownCommandNames: knownCmds,
        allowResourceLinks: true
      })

      if (params.signal?.aborted) {
        rt.activeTurn = null
        params.callbacks.onEvent({ type: 'turn_completed', stopped: true, sessionId: params.sessionId, messageId: params.messageId })
        return
      }

      const usedResourceLink = promptBlocks.some((b) => b.type === 'resource_link')
      const sendInitialPrompt = async (): Promise<AcpPromptResult | null> => {
        try {
          return (await rt.client.request(
            'session/prompt',
            { sessionId: acpSessionId, prompt: promptBlocks },
            promptTimeout
          )) as AcpPromptResult | null
        } catch (firstErr) {
          const msg = firstErr instanceof Error ? firstErr.message : String(firstErr)
          if (usedResourceLink && isUnsupportedResourceLinkError(msg)) {
            const fallbackBlocks = await buildAcpPromptBlocks({
              agentType: this.kind,
              additionalDirectories: params.additionalDirectories,
              cwd: params.cwd,
              text,
              systemContext: turnSystemContext,
              attachments: params.attachments,
              skills: params.skills,
              mentions: params.mentions,
              nativeCommand: params.nativeCommand,
              knownCommandNames: knownCmds,
              allowResourceLinks: false
            })
            if (params.signal?.aborted) {
              return { stopReason: 'cancelled' }
            }
            return (await rt.client.request(
              'session/prompt',
              { sessionId: acpSessionId, prompt: fallbackBlocks },
              promptTimeout
            )) as AcpPromptResult | null
          }
          throw firstErr
        }
      }

      trackAcpPrompt(promptTracker, sendInitialPrompt(), true, { agentKind: this.kind })
      await promptTracker.drained

      if (promptTracker.lastAcceptedError) {
        throw promptTracker.lastAcceptedError.error
      }

      if (params.librarySkills) rt.libraryCatalog = library.length ? catalog : undefined
      const promptRes = promptTracker.lastResult
      if (rt.activeTurn && (promptRes?.compacted === true || promptRes?.stopReason === 'compacted')) {
        rt.activeTurn.compacted = true
        rt.needsPostCompactContextRefresh = true
      }
      const finalUsage = promptRes?.usage ?? promptTracker.lastUsage
      if (finalUsage && rt.activeTurn) {
        const rawFields = readAcpRawUsageFields(finalUsage)
        const inputTokens = rawFields.inputTokens
        const cachedTokens = rawFields.cachedTokens
        const cacheWriteTokens = rawFields.cacheWriteTokens
        const outputTokens = rawFields.outputTokens
        const inputIncludesCached = acpInputIncludesCached(
          this.kind,
          finalUsage,
          inputTokens,
          cachedTokens,
          cacheWriteTokens
        )
        const rawPromptOccupied =
          inputTokens !== undefined || cachedTokens !== undefined || cacheWriteTokens !== undefined
            ? (inputIncludesCached
                ? Math.max(inputTokens ?? 0, cachedTokens ?? 0) + (cacheWriteTokens ?? 0)
                : (inputTokens ?? 0) + (cachedTokens ?? 0) + (cacheWriteTokens ?? 0))
            : Number(finalUsage.totalTokens ?? finalUsage.used ?? 0)
        // Accumulate per-session cumulative usage across turns on this ACP session.
        const turnAccum = promptTracker.accumulatedUsage
        const addInput = turnAccum?.inputTokens ?? inputTokens ?? 0
        const addCached = turnAccum?.cachedTokens ?? cachedTokens
        const addCacheWrite = turnAccum?.cacheWriteTokens ?? cacheWriteTokens ?? 0
        const addOutput = turnAccum?.outputTokens ?? outputTokens ?? 0
        const hasNewCacheTelemetry = addCached !== null && addCached !== undefined || addCacheWrite > 0
        if (addInput > 0 || (addCached ?? 0) > 0 || addCacheWrite > 0 || addOutput > 0) {
          const prev = rt.cumulativeUsage
          rt.cumulativeUsage = {
            inputTokens: (prev?.inputTokens ?? 0) + addInput,
            cachedTokens: (prev?.cachedTokens ?? 0) + (addCached ?? 0),
            cacheWriteTokens: (prev?.cacheWriteTokens ?? 0) + addCacheWrite,
            outputTokens: (prev?.outputTokens ?? 0) + addOutput,
            hasCachedTelemetry: Boolean(prev?.hasCachedTelemetry || hasNewCacheTelemetry),
            inputIncludesCached
          }
        }
        const cum = rt.cumulativeUsage
        const cacheHitRate =
          computeCacheHitRate(
            cum
              ? {
                  inputTokens: cum.inputTokens,
                  cachedTokens: cum.hasCachedTelemetry ? cum.cachedTokens : null,
                  cacheWriteTokens: cum.cacheWriteTokens,
                  inputIncludesCached: cum.inputIncludesCached
                }
              : {
                  inputTokens,
                  cachedTokens,
                  cacheWriteTokens,
                  inputIncludesCached
                },
            { inputIncludesCached: cum?.inputIncludesCached ?? inputIncludesCached }
          ) ?? undefined
        // Prefer single-invocation usage_update snapshot when present; otherwise prevent
        // multi-step tool loops from inflating summed promptRes.usage into false auto-compact triggers.
        const stepCount = Math.max(1, rt.activeTurn.startedTools.size + 1)
        const singleInvocationOccupied =
          typeof rt.activeTurn.lastUsageUpdateUsed === 'number' && rt.activeTurn.lastUsageUpdateUsed > 0
            ? rt.activeTurn.lastUsageUpdateUsed
            : stepCount > 1 && rawPromptOccupied > 0
              ? Math.round(rawPromptOccupied / stepCount)
              : rawPromptOccupied
        const liveSize = Number(
          finalUsage.contextWindow ??
            finalUsage.size ??
            rt.activeTurn.lastUsageUpdateWindow ??
            rt.lastContextWindow ??
            0
        )
        const resolvedSize = resolveContextWindow3Tier({
          liveContextWindow: liveSize > 0 ? liveSize : null,
          modelId: params.modelId ?? rt.appliedModelId ?? this.cachedCatalog?.defaultModelId,
          catalog: this.cachedCatalog
        })
        if (liveSize > 0) {
          rt.lastContextWindow = liveSize
        }
        if (singleInvocationOccupied > 0 && rt.activeTurn.lastUsagePercentage === undefined) {
          const effectiveWindow = resolvedSize ?? 0
          rt.activeTurn.callbacks.onEvent({
            type: 'usage_updated',
            sessionId: params.sessionId,
            usage: {
              requestCredits: rt.activeTurn.requestCredits,
              usedTokens: singleInvocationOccupied,
              contextWindow: effectiveWindow,
              inputTokens,
              outputTokens,
              cachedTokens,
              ...(cacheWriteTokens !== undefined ? { cacheWriteTokens } : {}),
              inputIncludesCached,
              ...(cum
                ? {
                    cumulativeInputTokens: cum.inputTokens,
                    ...(cum.hasCachedTelemetry ? { cumulativeCachedTokens: cum.cachedTokens } : {}),
                    ...(cum.cacheWriteTokens > 0 ? { cumulativeCacheWriteTokens: cum.cacheWriteTokens } : {}),
                    cumulativeOutputTokens: cum.outputTokens
                  }
                : {}),
              ...(cacheHitRate !== undefined ? { cacheHitRate } : {}),
              percent:
                effectiveWindow > 0
                  ? Math.min(100, Math.max(0, Math.round((singleInvocationOccupied / effectiveWindow) * 100)))
                  : 0
            }
          })
        }
      }

      this.closeActiveThinking(rt)
      if (shouldInjectInitialContext && (initialContext || (claudeSessionDeliveredSystemPrompt && context))) {
        rt.needsPostCompactContextRefresh = false
      }
      const finished = rt.activeTurn
      rt.meetingContext = finished && !promptTracker.isAborted() && promptRes?.stopReason !== 'cancelled'
        ? meetingContext : undefined
      if (finished) this.cancelPendingPrompts(rt, id => !id)
      rt.activeTurn = null
      rt.continuationReady = !!continuation && !!finished && !promptTracker.isAborted() &&
        promptRes?.stopReason !== 'cancelled'
      const completedNow = Date.now()
      rt.lastUsedAt = completedNow
      rt.lastTurnCompletedAt = completedNow
      if (finished) {
        finished.callbacks.onEvent({
          type: 'turn_completed',
          sessionId: params.sessionId,
          turnId: finished.turnId,
          messageId: finished.messageId,
          stopped: promptRes?.stopReason === 'cancelled' || Boolean(params.signal?.aborted) || promptTracker.isAborted(),
          ...(finished.compacted && { compacted: true }),
          ...(finished.quietToolAfterText && { acpQuietToolAfterText: true }),
          ...(promptRes?.stopReason === 'max_tokens' || promptRes?.stopReason === 'max_turn_requests'
            ? { acpLimitReached: true } : {}),
          durationMs: Math.max(0, completedNow - finished.startedAtMs)
        })
      }
    } catch (err) {
      this.closeActiveThinking(rt)
      const failure = turnFailure(err)
      const failedTurn = rt.activeTurn
      if (failedTurn) this.cancelPendingPrompts(rt, id => !id)
      rt.activeTurn = null
      const failedNow = Date.now()
      rt.lastUsedAt = failedNow
      rt.lastTurnCompletedAt = failedNow
      if (failedTurn) {
        failedTurn.callbacks.onEvent({
          type: 'turn_failed',
          sessionId: params.sessionId,
          turnId: failedTurn.turnId,
          messageId: failedTurn.messageId,
          ...(failedTurn.compacted ? { compacted: true } : {}),
          ...failure
        })
      }
    } finally {
      const resolvedModelId =
        params.modelId ?? rt.appliedModelId ?? this.cachedCatalog?.defaultModelId ?? null
      params.onUsage?.(this.kind, resolvedModelId, promptTracker.accumulatedUsage)
      rt.lastUsedAt = Date.now()
    }
  }

  public canSteer(sessionId: string): boolean {
    const rt = this.runtimes.get(sessionId)
    const turn = rt?.activeTurn
    return Boolean(rt?.client.isAlive && turn?.promptTracker?.inFlight.size && !turn.promptTracker.isAborted() &&
      !turn.declineAllApprovals && !turn.knowledgeExtractionOnly && turn.acpSessionId === rt.acpSessionId)
  }

  public async steer(sessionId: string, input: SendMessageInput): Promise<string> {
    const rt = this.runtimes.get(sessionId)
    const turn = rt?.activeTurn
    const tracker = turn?.promptTracker
    if (
      !rt ||
      !rt.client.isAlive ||
      !turn ||
      !tracker ||
      tracker.isAborted() ||
      turn.declineAllApprovals ||
      turn.knowledgeExtractionOnly ||
      turn.acpSessionId !== rt.acpSessionId
    ) {
      throw uiException('processNotRunning')
    }
    const acpSessionId = turn.acpSessionId
    const prompt = await buildAcpPromptBlocks({
      agentType: this.kind,
      cwd: rt.cwd,
      text: input.text,
      attachments: input.attachments,
      mentions: input.mentions,
      skills: input.skills,
      knownCommandNames: this.knownCommandNames(rt),
      allowResourceLinks: true
    })
    if (
      !rt.client.isAlive ||
      rt.activeTurn !== turn ||
      tracker.isAborted() ||
      tracker.inFlight.size === 0
    ) {
      throw uiException('processNotRunning')
    }

    const predecessor = tracker.latest
    const usedResourceLink = prompt.some((b) => b.type === 'resource_link')
    const sendSteerPrompt = async (): Promise<AcpPromptResult | null> => {
      try {
        return (await rt.client.request(
          'session/prompt',
          { sessionId: acpSessionId, prompt },
          0
        )) as AcpPromptResult | null
      } catch (firstErr) {
        const msg = firstErr instanceof Error ? firstErr.message : String(firstErr)
        if (usedResourceLink && isUnsupportedResourceLinkError(msg)) {
          const fallbackBlocks = await buildAcpPromptBlocks({
            agentType: this.kind,
            cwd: rt.cwd,
            text: input.text,
            attachments: input.attachments,
            mentions: input.mentions,
            skills: input.skills,
            knownCommandNames: this.knownCommandNames(rt),
            allowResourceLinks: false
          })
          if (!rt.client.isAlive || rt.activeTurn !== turn || tracker.isAborted()) {
            throw uiException('processNotRunning')
          }
          return (await rt.client.request(
            'session/prompt',
            { sessionId: acpSessionId, prompt: fallbackBlocks },
            0
          )) as AcpPromptResult | null
        }
        throw firstErr
      }
    }

    const onSteerAccepted = () => {
      if (rt.activeTurn !== turn) return
      this.closeActiveThinking(rt)
    }

    const entry = trackAcpPrompt(tracker, sendSteerPrompt(), false, {
      predecessor,
      onAccepted: onSteerAccepted,
      agentKind: this.kind
    })

    let abortListener: (() => void) | null = null
    try {
      const outcome = await new Promise<'accepted' | { rejected: unknown }>((resolve) => {
        let done = false
        const finish = (result: 'accepted' | { rejected: unknown }) => {
          if (done) return
          done = true
          resolve(result)
        }

        abortListener = () => finish({ rejected: uiException('processNotRunning') })
        tracker.abortWaiters.add(abortListener)

        void entry.promise.then((res) => {
          if (res.ok) {
            if (tracker.isAborted() || res.res?.stopReason === 'cancelled') {
              finish({ rejected: uiException('processNotRunning') })
            } else {
              finish('accepted')
            }
          } else {
            finish({ rejected: res.err })
          }
        })

        if (predecessor) {
          void predecessor.promise.then((predRes) => {
            if (predRes.ok && !tracker.isAborted() && entry.accepted) {
              finish('accepted')
            }
          })
        }
      })

      if (outcome !== 'accepted') {
        throw outcome.rejected
      }
      return turn.messageId
    } finally {
      if (abortListener) {
        tracker.abortWaiters.delete(abortListener)
      }
    }
  }

  // These are live provider RPCs. Async questions are separately persisted in the conversation.
  private cancelPendingPrompts(rt: AcpSessionRuntime, owns: (id?: string) => boolean = () => true): void {
    const { sessionId } = rt
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    for (const [approvalId, pending] of rt.pendingApprovals) {
      if (!owns(pending.subagentId)) continue
      rt.pendingApprovals.delete(approvalId)
      pending.resolve({ outcome: { outcome: 'cancelled' } })
      emit({
        type: 'approval_resolved',
        sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        approvalId,
        status: 'denied',
        chosenOption: 'cancelled'
      })
    }

    for (const [questionId, pending] of rt.pendingQuestions) {
      if (!owns(pending.subagentId)) continue
      rt.pendingQuestions.delete(questionId)
      pending.resolve({ outcome: { outcome: 'cancelled' } })
      emit({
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
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    if (rt.activeTurn?.promptTracker) {
      rt.activeTurn.promptTracker.abortRequested = true
      for (const notify of rt.activeTurn.promptTracker.abortWaiters) {
        notify()
      }
      rt.activeTurn.promptTracker.abortWaiters.clear()
    }

    this.cancelPendingPrompts(rt)

    for (const child of rt.subagents.values()) {
      this.closeSubagentActiveThinking(rt, child)
      if (!TERMINAL_ACP_SUBAGENT_STATUSES.has(child.status.toLowerCase())) {
        child.status = 'cancelled'
        const cancelTargetId = !child.synthetic ? child.id : child.realSessionId
        if (cancelTargetId && rt.client.isAlive) {
          rt.client.notify('session/cancel', { sessionId: cancelTargetId })
        }
        const messageId = child.messageId || rt.activeTurn?.messageId
        if (messageId) {
          emit({
            type: 'subagent_updated',
            sessionId,
            messageId,
            agent: {
              id: child.id,
              source: 'native',
              agentType: this.kind,
              status: 'cancelled',
              updatedAt: new Date().toISOString()
            }
          })
        }
      }
    }

    if (rt.acpSessionId) {
      rt.client.notify('session/cancel', { sessionId: rt.acpSessionId })
    }
  }

  public async cancelSubagent(sessionId: string, subagentId: string): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    rt.lastUsedAt = Date.now()
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    const child = this.resolveSubagent(rt, subagentId)
    const canonicalId = child?.id ?? subagentId

    this.cancelPendingPrompts(rt, id => id === canonicalId || id === subagentId)

    if (child) {
      this.closeSubagentActiveThinking(rt, child)
      child.status = 'cancelled'
    }

    const cancelTargetId = child ? (!child.synthetic ? child.id : child.realSessionId) : subagentId
    if (rt.client.isAlive && cancelTargetId) {
      rt.client.notify('session/cancel', { sessionId: cancelTargetId })
    }

    const messageId = child?.messageId ?? rt.activeTurn?.messageId
    if (messageId) {
      emit({
        type: 'subagent_updated',
        sessionId,
        messageId,
        agent: {
          id: canonicalId,
          source: 'native',
          agentType: this.kind,
          status: 'cancelled',
          updatedAt: new Date().toISOString()
        }
      })
    }
  }

  public canMountAdditionalDirectories(sessionId?: string): boolean {
    if (this.kind === 'antigravity') return true
    const rt = sessionId ? this.runtimes.get(sessionId) : undefined
    return rt ? rt.supportsAdditionalDirectories : true
  }

  public supportsReadOnlyAdditionalDirectories(): boolean {
    return false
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
    let chosen = pending.options.find((o) => o.optionId === decision)
    const form = pending.fields && chosen?.kind === 'allow_once'
      ? codexFormContent(pending.fields, pending.fields.length ? formValues : {})
      : undefined
    if (form === null) return { ok: false, ...uiFailure('submission') }
    if (rt.employeeLocalOnly) {
      return { ok: false, error: tMain('adapter.error.approvalExpired') }
    }
    rt.pendingApprovals.delete(approvalId)
    if (!chosen) {
      if (decision === 'allow_always') {
        chosen =
          pending.options.find((o) => o.kind === 'allow_always') ??
          pending.options.find((o) => o.kind === 'allow_once')
      } else if (decision === 'allow_once') {
        chosen =
          pending.options.find((o) => o.kind === 'allow_once') ??
          pending.options.find((o) => o.kind === 'allow_always')
      } else {
        chosen =
          pending.options.find((o) => o.kind === 'reject_once') ??
          pending.options.find((o) => o.kind === 'reject_always')
      }
    }

    const approved = Boolean(
      chosen && (chosen.kind === 'allow_once' || chosen.kind === 'allow_always')
    )
    if (pending.fields) {
      pending.resolve(form ? { action: 'accept', content: form } : { action: 'decline' })
    } else if (chosen) {
      pending.resolve({ outcome: { outcome: 'selected', optionId: chosen.optionId } })
    } else {
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }

    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    emit({
      type: 'approval_resolved',
      sessionId,
      ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
      approvalId,
      status: approved ? 'approved' : 'denied',
      chosenOption: chosen?.optionId ?? decision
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
    if (!input.cancelled && (input.optionIds && (!pending.allowMultiple || !input.optionIds.length ||
          !input.optionIds.every(id => pending.options.some(option => option.optionId === id))) ||
        input.optionId && !pending.options.some(option => option.optionId === input.optionId) ||
        input.freeText?.trim() && !pending.allowFreeText ||
        !input.optionId && !input.optionIds?.length && !input.freeText?.trim())) {
      return { ok: false, error: tMain('adapter.error.questionExpired') }
    }
    rt.pendingQuestions.delete(questionId)
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent

    if (input.cancelled) {
      pending.resolve({ outcome: { outcome: 'cancelled' } })
      emit({
        type: 'ask_question_resolved',
        sessionId,
        ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
        questionId,
        status: 'cancelled'
      })
      return { ok: true }
    }

    const selectedOptions = input.optionIds?.length
      ? pending.options.filter((o) => input.optionIds!.includes(o.optionId))
      : input.optionId
        ? pending.options.filter((o) => o.optionId === input.optionId)
        : []
    const chosen = selectedOptions[0]
    const free = input.freeText?.trim()

    if (chosen || (free && pending.allowFreeText)) {
      const optionIds = selectedOptions.length > 0
        ? selectedOptions.map((o) => o.optionId)
        : chosen
          ? [chosen.optionId]
          : undefined
      pending.resolve({
        outcome: {
          outcome: 'selected',
          optionId: chosen?.optionId ?? optionIds?.[0] ?? '',
          ...(optionIds ? { optionIds } : {}),
          ...(free ? { freeText: free } : {})
        }
      })
    } else {
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }

    const answerParts = [
      ...selectedOptions.map((o) => o.label),
      ...(selectedOptions.length === 0 && chosen ? [chosen.label] : []),
      ...(free ? [free] : [])
    ]
    emit({
      type: 'ask_question_resolved',
      sessionId,
      ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
      questionId,
      status: 'answered',
      answerText: answerParts.join(', ') || chosen?.label,
      chosenOptionId: chosen?.optionId
    })
    return { ok: true }
  }

  private supportsProcessPooling(): boolean {
    return !isCustomAgentKind(this.kind)
  }

  private routeLeaseNotification(lease: AcpProcessLease, notif: AcpMessage): void {
    if (notif.method === 'quota/status_update') {
      if (
        lease.capabilities?.supportsQuota &&
        lease.accountKey === this.resolveAccountKey() &&
        lease.envFingerprint === this.currentEnvFingerprint()
      ) {
        this.onQuotaUpdate?.(this.kind, notif.params)
      }
      return
    }
    const sessions = Array.from(lease.sessions)
    if (sessions.length === 0) return
    if (sessions.length === 1 && !lease.everMultiplexed) {
      this.handleNotification(sessions[0]!, notif)
      return
    }
    const p = (notif.params ?? {}) as Record<string, unknown>
    const sid =
      this.kind === 'opencode' && notif.method === 'opencode/session/child_update'
        ? readFirstString(p, ['rootSessionId'])
        : typeof p.sessionId === 'string' && p.sessionId.trim()
          ? p.sessionId.trim()
          : null
    if (sid) {
      for (const rt of sessions) {
        if (
          rt.activeTurn?.acpSessionId === sid ||
          rt.acpSessionId === sid ||
          this.resolveSubagent(rt, sid)
        ) {
          this.handleNotification(rt, notif)
          return
        }
        if (rt.abandonedForkIds.has(sid)) return
      }
      if (notif.method === 'session/update') {
        const update = (p.update ?? {}) as Record<string, unknown>
        if (update.sessionUpdate === 'available_commands_update' && lease.pendingSessionCreateRt) {
          this.handleNotification(lease.pendingSessionCreateRt, notif)
        }
      }
      return
    }
    if (sessions.length === 1 && lease.pendingSessionCreateRt === sessions[0]) {
      this.handleNotification(sessions[0]!, notif)
    }
  }

  private async routeLeaseServerRequest(
    lease: AcpProcessLease,
    req: AcpMessage
  ): Promise<unknown> {
    const cancelled =
      req.method === 'elicitation/create'
        ? { action: 'cancel' }
        : this.kind === 'workbuddy' && req.method === '_codebuddy.ai/question'
          ? { outcome: 'cancelled' }
          : { outcome: { outcome: 'cancelled' } }
    const sessions = Array.from(lease.sessions)
    if (sessions.length === 0) return cancelled
    if (sessions.length === 1 && !lease.everMultiplexed) {
      return this.handleServerRequest(sessions[0]!, req)
    }
    const p = (req.params ?? {}) as Record<string, unknown>
    const reqSessionId =
      typeof p.sessionId === 'string' && p.sessionId.trim() ? p.sessionId.trim() : null
    if (reqSessionId) {
      const owner = sessions.find(
        (rt) =>
          rt.activeTurn?.acpSessionId === reqSessionId ||
          rt.acpSessionId === reqSessionId ||
          Boolean(this.resolveSubagent(rt, reqSessionId))
      )
      if (owner) return this.handleServerRequest(owner, req)
    }
    return cancelled
  }

  private handleRuntimeProcessExit(rt: AcpSessionRuntime): void {
    if (this.runtimes.get(rt.sessionId) === rt) {
      this.runtimes.delete(rt.sessionId)
      if (this.runtimes.size === 0) {
        this.stopIdleSweepTimer()
      }
    }
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    for (const [approvalId, pending] of Array.from(rt.pendingApprovals.entries())) {
      rt.pendingApprovals.delete(approvalId)
      try {
        emit({
          type: 'approval_resolved',
          sessionId: rt.sessionId,
          ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
          approvalId,
          status: 'denied',
          chosenOption: 'cancelled'
        })
      } catch {
        // Best-effort cleanup event emission during process exit
      }
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }
    rt.pendingApprovals.clear()
    for (const [questionId, pending] of Array.from(rt.pendingQuestions.entries())) {
      rt.pendingQuestions.delete(questionId)
      try {
        emit({
          type: 'ask_question_resolved',
          sessionId: rt.sessionId,
          ...(pending.subagentId ? { subagentId: pending.subagentId } : {}),
          questionId,
          status: 'cancelled'
        })
      } catch {
        // Best-effort cleanup event emission during process exit
      }
      pending.resolve({ outcome: { outcome: 'cancelled' } })
    }
    rt.pendingQuestions.clear()
    rt.subagents.clear()
    rt.subagentAliases.clear()
  }

  public async closeSession(sessionId: string): Promise<void> {
    const rt = this.runtimes.get(sessionId)
    if (!rt) return
    this.runtimes.delete(sessionId)
    if (this.runtimes.size === 0) {
      this.stopIdleSweepTimer()
    }
    this.cancelPendingPrompts(rt)
    rt.subagents.clear()
    rt.subagentAliases.clear()
    const lease = rt.processLease
    if (lease) {
      lease.sessions.delete(rt)
      if (lease.pendingSessionCreateRt === rt) {
        lease.pendingSessionCreateRt = null
      }
      if (lease.sessions.size > 0) {
        const cancelTargetId = rt.activeTurn?.acpSessionId ?? rt.acpSessionId
        if (rt.activeTurn && cancelTargetId && lease.client.isAlive) {
          lease.client.notify('session/cancel', { sessionId: cancelTargetId })
        }
        if (rt.supportsSessionClose && rt.acpSessionId && lease.client.isAlive) {
          void lease.client.request('session/close', { sessionId: rt.acpSessionId }, 5_000).catch(() => undefined)
        }
        return
      }
      if (this.processLeases.get(lease.key) === lease) {
        this.processLeases.delete(lease.key)
      }
    }
    try { await rt.client.dispose() } finally {
      if (lease) {
        lease.skillLinks?.cleanup()
        lease.overlay?.cleanup()
      } else {
        rt.skillLinks?.cleanup()
        rt.overlay?.cleanup()
      }
    }
  }

  public async closeIdleRuntimes(): Promise<void> {
    this.cachedCatalog = null
    this.cachedCatalogEnvFingerprint = null
    this.cachedCapabilities = null
    this.cachedCapabilitiesScope = null
    const idleIds: string[] = []
    for (const [sessionId, rt] of Array.from(this.runtimes.entries())) {
      if (this.isRuntimeIdle(rt)) {
        idleIds.push(sessionId)
      }
    }
    await Promise.allSettled(idleIds.map((id) => this.closeSession(id)))
  }

  public async disposeAll(): Promise<void> {
    this.stopIdleSweepTimer()
    const ids = Array.from(this.runtimes.keys())
    await Promise.allSettled(ids.map((id) => this.closeSession(id)))
    const leftoverLeases = Array.from(this.processLeases.values())
    this.processLeases.clear()
    await Promise.allSettled(
      leftoverLeases.map(async (lease) => {
        try {
          await lease.client.dispose()
        } catch {
          // ignore
        } finally {
          lease.skillLinks?.cleanup()
          lease.overlay?.cleanup()
        }
      })
    )
  }

  private modelSelection(rt: AcpSessionRuntime, requested: string | null, effort: ReasoningEffort | null) {
    if (this.kind !== 'antigravity') return { modelId: requested }
    const live = parseAgyModelsFromSessionNew(rt.options)
    const catalog = live.models.length ? live : this.cachedCatalogEnvFingerprint === rt.envFingerprint ? this.cachedCatalog : null
    const modelId = requested?.split('|')[0]?.trim() || catalog?.defaultModelId || null
    const family = catalog?.models.find(item => item.id === modelId)
    const level = !effort || effort === 'none' ? defaultModelEffort(family) : effort
    return { modelId, concreteModelId: level ? family?.variantMap?.[level] : undefined }
  }

  private async syncAcpModeAndModel(
    rt: AcpSessionRuntime,
    permissionMode: AgentPermissionMode,
    modelId: string | null,
    reasoningEffort: ReasoningEffort | null
  ): Promise<void> {
    if (!rt.acpSessionId || !rt.client.isAlive) return

    const selection = this.modelSelection(rt, modelId, reasoningEffort)
    modelId = selection.modelId
    const { concreteModelId } = selection
    const targetModelKey = concreteModelId ?? null
    if (rt.employeeLocalOnly) {
      const modelAlreadyApplied =
        rt.appliedPermissionMode !== undefined &&
        rt.appliedPermissionMode !== null &&
        rt.appliedModelId === modelId &&
        rt.appliedModelKey === targetModelKey &&
        (concreteModelId !== undefined || (rt.appliedEffort ?? null) === reasoningEffort)
      if (rt.appliedModeId !== null && rt.appliedPermissionMode === permissionMode && modelAlreadyApplied) {
        return
      }
      rt.appliedModeId = await applyAcpOptions(
        this.kind,
        rt.client,
        rt.acpSessionId,
        rt.options,
        permissionMode,
        modelAlreadyApplied ? null : modelId,
        modelAlreadyApplied && concreteModelId !== undefined ? null : reasoningEffort,
        {
          concreteModelId: modelAlreadyApplied ? undefined : concreteModelId,
          ...(modelAlreadyApplied ? { skipModel: true } : {})
        }
      )
      if (modelId !== rt.appliedModelId) rt.lastContextWindow = undefined
      rt.appliedPermissionMode = permissionMode
      rt.appliedModelId = modelId
      rt.appliedModelKey = targetModelKey
      rt.appliedEffort = reasoningEffort
      return
    }

    if (this.kind !== 'antigravity') {
      // A fresh Hermes home has no configured model. Its ACP server still advertises
      // the first choice as current, but only set_model applies it to the agent.
      const hermesDefault = this.kind === 'hermes' && !rt.appliedModelId
        ? rt.options.models?.currentModelId : null
      if (hermesDefault && (!modelId || modelId === hermesDefault)) {
        modelId = hermesDefault
        await rt.client.request('session/set_model', { sessionId: rt.acpSessionId, modelId }, 10_000)
      }
      // A group mention can select OpenCode without an explicit model. Apply
      // the same connected default as the picker, not the public CLI default.
      if (this.kind === 'opencode' && !modelId) {
        const catalog = await this.getModelCatalog(rt.cwd)
        const current = acpModelCatalog('opencode', rt.options).defaultModelId
        modelId = catalog.models.some(model => model.id === current) ? current : catalog.defaultModelId
        if (!modelId) throw uiException('openCode')
      }
      rt.appliedModeId = await applyAcpOptions(this.kind, rt.client, rt.acpSessionId, rt.options, permissionMode, modelId, reasoningEffort)
      if (modelId && modelId !== rt.appliedModelId) rt.lastContextWindow = undefined
      rt.appliedPermissionMode = permissionMode
      if (modelId) rt.appliedModelId = modelId
      rt.appliedEffort = reasoningEffort
      return
    }
    const modeId = mapPermissionToAgyModeId(permissionMode)
    if (rt.appliedModeId !== modeId) {
      try {
        await rt.client.request('session/set_mode', { sessionId: rt.acpSessionId, modeId }, 10_000)
        rt.appliedModeId = modeId
      } catch {
        // Non-fatal if older agy ignores mode
      }
    }

    if (rt.appliedModelId !== modelId) rt.lastContextWindow = undefined
    if (concreteModelId) {
      if (rt.appliedModelKey === concreteModelId) {
        rt.appliedPermissionMode = permissionMode
        rt.appliedEffort = reasoningEffort
        return
      }
      try {
        await rt.client.request('session/set_model', { sessionId: rt.acpSessionId, modelId: concreteModelId }, 10_000)
      } catch (err) {
        // Older AGY servers may expose the same choice only via ACP controls.
        if (!rt.options.configOptions?.some(item => (item.category ?? item.id) === 'thought_level')) throw err
        await applyAcpModel(rt.client, rt.acpSessionId, rt.options, modelId, reasoningEffort)
      }
    } else {
      await applyAcpModel(rt.client, rt.acpSessionId, rt.options, modelId, reasoningEffort)
    }
    rt.appliedPermissionMode = permissionMode
    rt.appliedModelId = modelId
    rt.appliedModelKey = targetModelKey
    rt.appliedEffort = reasoningEffort
  }

  private async ensureRuntime(params: AgentSendTurnParams): Promise<AcpSessionRuntime> {
    const bin = this.resolveBinary()
    const extraEnv = this.resolveExtraEnv()
    const agyIso = this.resolveAgyIsolation(params.runtimeIsolation, {
      allowPersonal: params.knowledgeMcp?.allowPersonal
    })
    if (params.employeeLocalOnly && this.kind === 'antigravity' && !agyIso) {
      throw uiException('isolateAgy')
    }
    const accountKey = this.resolveAccountKey()
    const desiredEnvFp = envFingerprintOf(bin, extraEnv, agyIso?.baseGeminiDir, accountKey)
    const provider = params.employeeLocalOnly || isolatedSession(params) ? undefined
      : nativeSkillProvider(this.kind, this.resolveVersion?.())
    const nativeSkills = provider ? automaticSkills(params.librarySkills ?? []) : []
    const continuation = threadContinuation(params)
    // Only a turn-key-protected grant can be reattached to a live session. All other
    // grants still require an exact token match, including ordinary worker tools.
    const mcp = params.reuseOfficeTurnToken ? { ...params.subagentMcp, token: undefined } : params.subagentMcp
    // Permission mode changes are applied live via syncAcpModeAndModel / applyLiveConfig;
    // only computer-control token injection across plan/read-only boundaries affects process env.
    const allowComputerToken = Boolean(params.computerMcp) &&
      shouldInjectAcpComputerToken(params.permissionMode, params.sandboxOverride)
    // BrowserTransport keeps tokens session-stable; token only changes on revocation/reissue,
    // which MUST trigger a respawn so the warm process refreshes IIPARK_BROWSER_TOKEN.
    const browserCliFp = params.browserCli
      ? {
          bossChat: Boolean(params.browserCli.bossChat),
          binDir: params.browserCli.binDir,
          socketPath: params.browserCli.socketPath,
          token: params.browserCli.token
        }
      : null
    const desiredFp = createHash('sha256').update(JSON.stringify([
      desiredEnvFp, agyIso, params.cwd, params.additionalDirectories, params.writableAdditionalDirectories,
      allowComputerToken, isolatedSession(params), Boolean(params.isolatedToolOnly), params.meetingImages,
      params.mcpEnv, params.browserMcp, browserCliFp, params.workbenchMcp, params.knowledgeMcp, mcp, params.computerMcp,
      continuation?.signature, params.officeToolSignature,
      nativeSkills.map(skill => [skill.path, skill.revision, skill.name, skill.description])
    ])).digest('hex')
    const processLeaseKey = createHash('sha256').update(JSON.stringify([
      desiredEnvFp,
      agyIso,
      params.cwd,
      params.additionalDirectories,
      params.writableAdditionalDirectories,
      Boolean(params.employeeLocalOnly),
      allowComputerToken,
      isolatedSession(params),
      Boolean(params.isolatedToolOnly),
      Boolean(params.meetingImages),
      isolatedSession(params) ? (params.subagentMcp?.officeTurnTools ?? null) : null,
      params.mcpEnv,
      params.browserMcp,
      browserCliFp,
      params.workbenchMcp,
      params.knowledgeMcp,
      allowComputerToken ? params.computerMcp : null,
      nativeSkills.map(skill => [skill.path, skill.revision, skill.name, skill.description])
    ])).digest('hex')
    const existing = this.runtimes.get(params.sessionId)
    // Warm prompts require the same account, mounts and MCP grants as ordinary turns.
    if (
      existing &&
      existing.employeeLocalOnly === Boolean(params.employeeLocalOnly) &&
      !existing.initializing && existing.client.isAlive &&
      existing.cwd === params.cwd &&
      (!continuation || (existing.acpSessionId && existing.continuationReady && this.isRuntimeIdle(existing))) &&
      // The old bearer has no binding between turns. Only reattach on the
      // same idle native session, with the same account, tool schemas and scope.
      (!params.officeToolSignature || (params.externalThreadId && existing.acpSessionId === params.externalThreadId &&
        !params.resetThread && this.isRuntimeIdle(existing))) &&
      existing.runtimeFingerprint === desiredFp
    ) {
      await verifyPreparedOverlay(existing.overlay)
      if (params.reuseOfficeTurnToken) {
        params.signal?.throwIfAborted()
        if (!existing.officeTurnToken) throw uiException('officePermission')
        params.reuseOfficeTurnToken(existing.officeTurnToken)
      }
      if (!params.knowledgeExtractionOnly && !params.declineAllApprovals) {
        existing.onEvent = params.callbacks.onEvent
      }
      existing.hasKnowledgeMcp = Boolean(params.knowledgeMcp || params.mcpEnv)
      existing.hasIIParkMcp = Boolean(params.mcpEnv)
      existing.hasComputerMcp = Boolean(params.computerMcp)
      existing.hasWorkbenchMcp = Boolean(params.workbenchMcp)
      existing.hasSubagentMcp = Boolean(params.subagentMcp)
      existing.lastUsedAt = Date.now()
      return existing
    }

    if (existing) {
      if (existing.activeTurn || existing.initializing) throw uiException('turnInProgress')
      await this.closeSession(params.sessionId)
    }

    const inMemoryThread = Boolean(continuation || (isolatedSession(params) && this.kind === 'claude'))
    if (inMemoryThread) params.signal?.throwIfAborted()
    await this.evictOverflowIdleRuntimes(params.sessionId, inMemoryThread)

    const usesEagerConfigFile = Boolean(agyIso && params.knowledgeMcp)

    // Multiplex compatible ACP sessions onto a shared process lease keyed by exact
    // launch environment, isolation, CWD, capabilities, skill links, and overlay spec.
    // Also coalesce concurrent cold starts for the same lease key so parallel employee
    // launches share ONE OS process instead of racing to spawn N processes.
    const tryAttachToLease = async (
      lease: AcpProcessLease
    ): Promise<AcpSessionRuntime> => {
      params.signal?.throwIfAborted()
      if (desiredEnvFp !== this.currentEnvFingerprint()) throw uiException('accountSelect')
      await verifyPreparedOverlay(lease.overlay)
      const rt: AcpSessionRuntime = {
        skillFiles: lease.skillFiles,
        skillLinks: lease.skillLinks,
        sessionId: params.sessionId,
        processLease: lease,
        inMemoryThread,
        client: lease.client,
        acpSessionId: null,
        supportsQuota: lease.capabilities?.supportsQuota,
        supportsKiroUsage: lease.capabilities?.supportsKiroUsage,
        supportsSessionClose: lease.capabilities?.supportsSessionClose ?? false,
        supportsResume: lease.capabilities?.supportsResume ?? false,
        supportsFork: lease.capabilities?.supportsFork ?? false,
        supportsAdditionalDirectories: lease.capabilities?.supportsAdditionalDirectories ?? false,
        options: {},
        cwd: params.cwd,
        employeeLocalOnly: Boolean(params.employeeLocalOnly),
        permissionMode: params.permissionMode,
        appliedPermissionMode: null,
        appliedModeId: null,
        appliedModelId: null,
        appliedModelKey: null,
        appliedEffort: null,
        hasKnowledgeMcp: Boolean(params.knowledgeMcp || params.mcpEnv),
        hasIIParkMcp: Boolean(params.mcpEnv),
        hasComputerMcp: Boolean(params.computerMcp),
        hasWorkbenchMcp: Boolean(params.workbenchMcp),
        hasSubagentMcp: Boolean(params.subagentMcp),
        officeChat: Boolean(params.subagentMcp?.officeChat),
        usesEagerConfigFile,
        agyGeminiDir: lease.overlay?.overlayDir ?? agyIso?.agyGeminiDir ?? null,
        overlay: lease.overlay,
        skillsBaseDir: lease.overlay ? lease.overlay.skillsBaseDir : (agyIso?.agyGeminiDir ?? null),
        runtimeFingerprint: desiredFp,
        officeTurnToken: params.reuseOfficeTurnToken ? params.subagentMcp?.token : undefined,
        accountKey,
        envFingerprint: desiredEnvFp,
        lastUsedAt: Date.now(),
        lastTurnCompletedAt: Date.now(),
        initializing: true,
        suppressUpdates: false,
        availableCommands: [],
        onEvent: params.callbacks.onEvent,
        activeTurn: null,
        abandonedForkIds: new Set(),
        handledAskQuestionToolIds: new Set(),
        subagents: new Map(),
        subagentAliases: new Map(),
        pendingApprovals: new Map(),
        pendingQuestions: new Map()
      }
      lease.sessions.add(rt)
      if (lease.sessions.size > 1) {
        lease.everMultiplexed = true
      }
      this.runtimes.set(params.sessionId, rt)
      this.ensureIdleSweepTimer()
      try {
        const caps = await lease.initPromise
        params.signal?.throwIfAborted()
        rt.supportsQuota = caps.supportsQuota
        rt.supportsKiroUsage = caps.supportsKiroUsage
        rt.supportsSessionClose = caps.supportsSessionClose
        rt.supportsResume = caps.supportsResume
        rt.supportsFork = caps.supportsFork
        rt.supportsAdditionalDirectories = caps.supportsAdditionalDirectories
        rt.initializing = false
        rt.lastUsedAt = Date.now()
        return rt
      } catch (err) {
        if (this.runtimes.get(params.sessionId) === rt) await this.closeSession(params.sessionId)
        throw err
      }
    }

    const canPool = this.supportsProcessPooling()
    const maxLeaseSessions = Math.max(this.maxRuntimes, this.maxInMemoryRuntimes)
    let resolvePendingLease: ((lease: AcpProcessLease | null) => void) | null = null
    let pendingLeasePromise: Promise<AcpProcessLease | null> | null = null

    if (canPool) {
      while (true) {
        const existingLease = this.processLeases.get(processLeaseKey)
        if (
          existingLease &&
          existingLease.client.isAlive &&
          existingLease.sessions.size < maxLeaseSessions
        ) {
          return tryAttachToLease(existingLease)
        }
        const inFlightCreate = this.pendingLeaseCreations.get(processLeaseKey)
        if (!inFlightCreate) break
        await inFlightCreate.catch(() => null)
        params.signal?.throwIfAborted()
      }
      pendingLeasePromise = new Promise<AcpProcessLease | null>((resolve) => {
        resolvePendingLease = resolve
      })
      this.pendingLeaseCreations.set(processLeaseKey, pendingLeasePromise)
    }

    const releasePendingLease = (created: AcpProcessLease | null): void => {
      if (!resolvePendingLease) return
      const resolve = resolvePendingLease
      resolvePendingLease = null
      if (pendingLeasePromise && this.pendingLeaseCreations.get(processLeaseKey) === pendingLeasePromise) {
        this.pendingLeaseCreations.delete(processLeaseKey)
      }
      resolve(created)
    }

    try {
      if (agyIso) await checkAgyAccount(agyIso.baseGeminiDir, agyIso.agyAppDataDirName, agyIso.sharedAgyGeminiDir)

      const acpArgs = acpArguments(this.kind, this.getSettings?.())
      if (this.kind === 'antigravity' || this.kind === 'copilot') {
        for (const dir of params.additionalDirectories ?? []) acpArgs.push('--add-dir', dir)
      }
      // Keep IIPARK_SUBAGENT_TOKEN out of disk-backed mcp_config.json; pass subagent/office/turn MCP
      // over ACP session/new HTTP headers and promote via in-memory `_meta.antigravity.eagerMcpServers`.
      const browserEnv: Record<string, string> = params.browserCli ? {
        IIPARK_BROWSER_SOCKET: params.browserCli.socketPath,
        IIPARK_BROWSER_TOKEN: params.browserCli.token
      } : {}
      // Keep IIPARK_MCP_*, IIPARK_BROWSER_*, and AGY_CLI_DISABLE_AUTO_UPDATE authoritative over user extra env
      const env = await acpProcessEnvironment({
        ...extraEnv,
        ...browserEnv,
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
              ...(allowComputerToken ? { IIPARK_COMPUTER_TOKEN: params.computerMcp.token } : {}),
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
          : {})
      })
      if (agyIso && env.GEMINI_HOME !== agyIso.baseGeminiDir) throw uiException('accountInvalid')
      if (params.employeeLocalOnly) {
        for (const key of Object.keys(env)) {
          if (key.startsWith('IIPARK_') && !Object.hasOwn(browserEnv, key)) delete env[key]
        }
      }
      for (const rawBinDir of [
        params.browserCli?.binDir,
        params.browserMcp?.binDir,
        allowComputerToken ? params.computerMcp?.binDir : undefined
      ]) {
        const binDir = rawBinDir?.trim()
        if (!binDir) continue
        const currentPath = env.PATH ?? ''
        const segments = currentPath
          .split(path.delimiter)
          .filter((s) => s.length > 0 && s !== binDir)
        env.PATH = [binDir, ...segments].join(path.delimiter)
      }

      params.signal?.throwIfAborted()
      let leaseRef: AcpProcessLease | null = null
      const skillFiles = agyIso && !isolatedSession(params)
        ? await antigravitySkillFiles(agyIso.agyGeminiDir, agyIso.agyAppDataDirName)
        : undefined
      if (desiredEnvFp !== this.currentEnvFingerprint()) throw uiException('accountSelect')
      let preparedOverlay: PreparedAgySessionOverlay | null = null
      if (agyIso) {
        preparedOverlay = await prepareAgySessionOverlayDir({
          // An in-memory lane can outlive its process. The CLI may leave files
          // that we cannot claim or delete, so each new process owns a new path.
          sessionId: continuation || canPool ? randomUUID() : params.sessionId,
          ...providerSession(isolatedSession(params), undefined, { toolOnly: Boolean(params.isolatedToolOnly) }),
          meetingImages: params.meetingImages,
          baseGeminiDir: agyIso.baseGeminiDir,
          sharedAgyGeminiDir: agyIso.sharedAgyGeminiDir,
          agyAppDataDirName: agyIso.agyAppDataDirName,
          knowledgeMcp: params.knowledgeMcp,
          subagentMcp: params.subagentMcp,
          accountVerified: true
        })
        acpArgs.push(
          '--gemini-dir',
          preparedOverlay.overlayDir,
          '--app-data-dir',
          agyIso.agyAppDataDirName
        )
        if (preparedOverlay.agentName) acpArgs.push('--agent', preparedOverlay.agentName, '--include-default-customizations=false')
      }

      if (preparedOverlay) env.GEMINI_HOME = preparedOverlay.overlayDir
      const skillLinks = provider && env.TMPDIR ? prepareSkillLinks(provider, env.TMPDIR, nativeSkills) : undefined
      let client: AcpAgentConnection
      try {
        params.signal?.throwIfAborted()
        if (desiredEnvFp !== this.currentEnvFingerprint()) throw uiException('accountSelect')
        await verifyPreparedOverlay(preparedOverlay)
        client = new AcpAgentConnection({
          command: bin,
          args: acpArgs,
          cwd: params.cwd,
          env,
          skillLinks,
          onNotification: (method, params) => {
            if (leaseRef) this.routeLeaseNotification(leaseRef, { method, params })
          },
          onRequest: async (method, params, context) => {
            if (!leaseRef || context.signal.aborted) return { outcome: { outcome: 'cancelled' } }
            return this.routeLeaseServerRequest(leaseRef, { method, params })
          },
          onExit: () => {
            skillLinks?.cleanup()
            if (!leaseRef) {
              preparedOverlay?.cleanup()
              return
            }
            if (this.processLeases.get(leaseRef.key) === leaseRef) {
              this.processLeases.delete(leaseRef.key)
            }
            leaseRef.overlay?.cleanup()
            const attached = Array.from(leaseRef.sessions)
            leaseRef.sessions.clear()
            leaseRef.pendingSessionCreateRt = null
            for (const member of attached) {
              this.handleRuntimeProcessExit(member)
            }
          }
        })
      } catch (error) {
        skillLinks?.cleanup()
        preparedOverlay?.cleanup()
        throw error
      }

      const employeeLocalOnly = Boolean(params.employeeLocalOnly)
      const initPromise: Promise<AcpInitCapabilities> = client
        .request<{
          agentCapabilities?: {
            quota?: object
            _meta?: { kiro?: { extensionMethods?: string[] } }
            sessionCapabilities?: { close?: object; resume?: object; fork?: object; additionalDirectories?: object }
          }
        }>('initialize', this.initializeParams(employeeLocalOnly), 20_000)
        .then((initialized) => {
          const capabilities = initialized?.agentCapabilities?.sessionCapabilities
          const methods = initialized?.agentCapabilities?._meta?.kiro?.extensionMethods
          const parsed: AcpInitCapabilities = {
            supportsQuota: Boolean(initialized?.agentCapabilities?.quota),
            supportsKiroUsage: Array.isArray(methods) && methods.includes('_kiro/account/getUsage'),
            supportsSessionClose: Boolean(capabilities?.close),
            supportsResume: Boolean(capabilities?.resume),
            supportsFork: this.kind === 'antigravity' || Boolean(capabilities?.fork),
            supportsAdditionalDirectories: Boolean(capabilities?.additionalDirectories)
          }
          if (leaseRef) leaseRef.capabilities = parsed
          return parsed
        })
      initPromise.catch(() => undefined)

      const lease: AcpProcessLease = {
        key: processLeaseKey,
        client,
        initPromise,
        capabilities: null,
        accountKey,
        envFingerprint: desiredEnvFp,
        overlay: preparedOverlay,
        skillLinks,
        skillFiles,
        sessions: new Set(),
        everMultiplexed: false,
        sessionCreateChain: Promise.resolve(),
        pendingSessionCreateRt: null
      }
      leaseRef = lease
      if (canPool) {
        this.processLeases.set(processLeaseKey, lease)
      }

      const rt: AcpSessionRuntime = {
        skillFiles,
        skillLinks,
        sessionId: params.sessionId,
        processLease: lease,
        inMemoryThread,
        client,
        acpSessionId: null,
        supportsSessionClose: false,
        supportsResume: false,
        supportsFork: false,
        supportsAdditionalDirectories: false,
        options: {},
        cwd: params.cwd,
        employeeLocalOnly,
        permissionMode: params.permissionMode,
        appliedPermissionMode: null,
        appliedModeId: null,
        appliedModelId: null,
        appliedModelKey: null,
        appliedEffort: null,
        hasKnowledgeMcp: Boolean(params.knowledgeMcp || params.mcpEnv),
        hasIIParkMcp: Boolean(params.mcpEnv),
        hasComputerMcp: Boolean(params.computerMcp),
        hasWorkbenchMcp: Boolean(params.workbenchMcp),
        hasSubagentMcp: Boolean(params.subagentMcp),
        officeChat: Boolean(params.subagentMcp?.officeChat),
        usesEagerConfigFile,
        agyGeminiDir: preparedOverlay?.overlayDir ?? agyIso?.agyGeminiDir ?? null,
        overlay: preparedOverlay,
        skillsBaseDir: preparedOverlay ? preparedOverlay.skillsBaseDir : (agyIso?.agyGeminiDir ?? null),
        runtimeFingerprint: desiredFp,
        officeTurnToken: params.reuseOfficeTurnToken ? params.subagentMcp?.token : undefined,
        accountKey,
        envFingerprint: desiredEnvFp,
        lastUsedAt: Date.now(),
        lastTurnCompletedAt: Date.now(),
        initializing: true,
        suppressUpdates: false,
        availableCommands: [],
        onEvent: params.callbacks.onEvent,
        activeTurn: null,
        abandonedForkIds: new Set(),
        handledAskQuestionToolIds: new Set(),
        subagents: new Map(),
        subagentAliases: new Map(),
        pendingApprovals: new Map(),
        pendingQuestions: new Map()
      }
      lease.sessions.add(rt)
      this.runtimes.set(params.sessionId, rt)
      this.ensureIdleSweepTimer()
      // Unblock any concurrent cold-start waiters now that the shared lease is registered.
      releasePendingLease(lease)

      try {
        const caps = await initPromise
        rt.supportsQuota = caps.supportsQuota
        rt.supportsKiroUsage = caps.supportsKiroUsage
        rt.supportsSessionClose = caps.supportsSessionClose
        rt.supportsResume = caps.supportsResume
        rt.supportsFork = caps.supportsFork
        rt.supportsAdditionalDirectories = caps.supportsAdditionalDirectories
        rt.initializing = false
        rt.lastUsedAt = Date.now()
        return rt
      } catch (err) {
        if (this.processLeases.get(processLeaseKey) === lease) {
          this.processLeases.delete(processLeaseKey)
        }
        if (this.runtimes.get(params.sessionId) === rt) await this.closeSession(params.sessionId)
        throw err
      }
    } finally {
      releasePendingLease(null)
    }
  }

  private async ensureAcpSession(
    rt: AcpSessionRuntime,
    params: AgentSendTurnParams
  ): Promise<{ sessionId: string; createdFresh: boolean }> {
    if (rt.envFingerprint !== this.currentEnvFingerprint()) throw uiException('accountSelect')
    await verifyPreparedOverlay(rt.overlay)
    if (params.resetThread) {
      rt.acpSessionId = null
      rt.appliedPermissionMode = null
      rt.appliedModeId = null
      rt.appliedModelId = null
      rt.appliedModelKey = null
      rt.appliedEffort = null
      rt.lastContextWindow = undefined
      rt.cumulativeUsage = undefined
      rt.needsPostCompactContextRefresh = false
      rt.subagents.clear()
      rt.subagentAliases.clear()
    } else if (
      params.externalThreadId &&
      rt.acpSessionId &&
      rt.acpSessionId !== params.externalThreadId
    ) {
      // Switching to a different cached ACP session on the same warm runtime (e.g. utility LRU switch)
      rt.acpSessionId = null
      rt.appliedPermissionMode = null
      rt.appliedModeId = null
      rt.appliedModelId = null
      rt.appliedModelKey = null
      rt.appliedEffort = null
      rt.lastContextWindow = undefined
      rt.cumulativeUsage = undefined
      rt.needsPostCompactContextRefresh = false
      rt.subagents.clear()
      rt.subagentAliases.clear()
    }
    if (rt.acpSessionId) return { sessionId: rt.acpSessionId, createdFresh: false }
    rt.libraryCatalog = undefined
    rt.sessionDeliveredSystemPrompt = false

    const mcpServers = buildAcpMcpServers(
      params.mcpEnv,
      params.browserMcp,
      params.workbenchMcp,
      params.knowledgeMcp,
      {
        includeKnowledgeInAcp: !rt.usesEagerConfigFile,
        includeSubagentInAcp: true
      },
      params.subagentMcp,
      params.computerMcp
    )

    const claudeSessionSystemPrompt = isolatedSession(params) && this.kind === 'claude'
      ? (params.systemContext ?? params.fallbackSystemContext)
      : undefined
    const agyEagerMeta = buildAgyEagerMcpMeta(this.kind, params.subagentMcp)
    const sessionMeta: Record<string, unknown> = {}
    if (rt.skillLinks?.provider === 'claude') {
      sessionMeta.claudeCode = { options: { additionalDirectories: [rt.skillLinks.root] } }
    }
    // Promote `iipark-office` and `iipark-turn` via ACP `_meta` in memory
    // without writing `IIPARK_SUBAGENT_TOKEN` into disk-backed `mcp_config.json`.
    if (agyEagerMeta) {
      Object.assign(sessionMeta, agyEagerMeta)
    }
    if (isolatedSession(params) && this.kind === 'claude') {
      const prevClaude =
        sessionMeta.claudeCode && typeof sessionMeta.claudeCode === 'object'
          ? (sessionMeta.claudeCode as Record<string, unknown>)
          : {}
      const prevOptions =
        prevClaude.options && typeof prevClaude.options === 'object'
          ? (prevClaude.options as Record<string, unknown>)
          : {}
      // The Claude Agent ACP bridge forwards these options to the Claude Agent SDK.
      sessionMeta.claudeCode = {
        ...prevClaude,
        options: {
          ...prevOptions,
          tools: [], strictMcpConfig: true,
          ...(params.subagentMcp?.officeTurnTools?.length
            ? { allowedTools: params.subagentMcp.officeTurnTools.map(name => `mcp__${OFFICE_TURN_SERVER}__${name}`) }
            : { disallowedTools: ['*'] }),
          settingSources: [], settings: { disableAllHooks: true, autoMemoryEnabled: false },
          persistSession: false, promptSuggestions: false, allowDangerouslySkipPermissions: false,
          systemPrompt: claudeSessionSystemPrompt
        }
      }
    }
    const sessionParams = {
      cwd: params.cwd,
      mcpServers,
      ...(Object.keys(sessionMeta).length > 0 ? { _meta: sessionMeta } : {}),
      ...(rt.supportsAdditionalDirectories && params.additionalDirectories?.length
        ? { additionalDirectories: params.additionalDirectories } : {})
    }
    const createOrResumeSession = async (): Promise<{ sessionId: string; createdFresh: boolean }> => {
      if (params.externalThreadId) {
        rt.suppressUpdates = true
        try {
          const loaded = await rt.client.request<AcpSessionOptions | null>(
            rt.supportsResume ? 'session/resume' : 'session/load',
            { ...sessionParams, sessionId: params.externalThreadId }, 20_000
          )
          if (this.kind === 'hermes' && loaded === null) throw new ThreadResumeMissError(params.externalThreadId, undefined, true)
          rt.options = loaded ?? {}
          rt.acpSessionId = params.externalThreadId
          params.callbacks.onExternalThreadId(params.externalThreadId)
          return { sessionId: params.externalThreadId, createdFresh: false }
        } catch (err) {
          if (err instanceof AcpRpcError && err.code === -32000) throw err
          if (params.failOnResumeMiss || rt.employeeLocalOnly) {
            if (err instanceof ThreadResumeMissError) throw err
            // ACP Resource not found. Other RPC errors (including permission denial),
            // transport errors and timeouts do not establish that this session is gone.
            const missing = err instanceof AcpRpcError && err.code === -32002
            const reportedId = missing ? (err.data as { sessionId?: unknown } | null)?.sessionId : undefined
            const miss = new ThreadResumeMissError(
              params.externalThreadId,
              `Failed to resume ${agentName(this.kind)} session ${params.externalThreadId}: ${err instanceof Error ? err.message : String(err)}`,
              missing && (reportedId === undefined || reportedId === params.externalThreadId)
            )
            // Keep the resume guard intact while carrying a safe cause to the office caller.
            if (params.employeeLocalOnly && params.subagentMcp?.officeTurnTools?.length) {
              if (err instanceof AcpRequestTimeoutError) throw uiError('utilityTimeout', miss, err.timeoutMs + ' ms')
              if (err instanceof AcpRpcError && err.code === 403) throw uiError('officeAccessDenied', miss)
            }
            throw miss
          }
          // Fallback transparently to session/new if expired
        } finally {
          rt.suppressUpdates = false
        }
      }

      const created = await rt.client.request<AcpSessionOptions & { sessionId: string }>(
        'session/new', sessionParams, 20_000
      )
      if (!created?.sessionId) {
        if (this.kind === 'antigravity') throw uiException('agyNoSessionId')
        const name = agentName(this.kind)
        throw uiError('acpSession', new Error(`${name}: missing ACP sessionId`), name)
      }
      rt.options = created
      // Session data omits Cursor's per-model effort and bypasses OpenCode/custom login checks.
      const parsedCatalog = this.kind === 'cursor' || this.kind === 'opencode' || isCustomAgentKind(this.kind)
        ? null : this.parseCatalog(created)
      if (parsedCatalog?.models.length) {
        if (this.cachedCatalogEnvFingerprint === rt.envFingerprint) {
          parsedCatalog.authStatus = this.cachedCatalog?.authStatus
        }
        this.cachedCatalog = parsedCatalog
        this.cachedCatalogEnvFingerprint = rt.envFingerprint
        this.cachedCatalogFetchedAtMs = Date.now()
      }

      const id = created.sessionId
      rt.acpSessionId = id
      rt.sessionDeliveredSystemPrompt = Boolean(claudeSessionSystemPrompt)
      params.callbacks.onExternalThreadId(id)
      return { sessionId: id, createdFresh: true }
    }

    const lease = rt.processLease
    if (!lease) return createOrResumeSession()

    let release!: () => void
    const prevChain = lease.sessionCreateChain
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    lease.sessionCreateChain = prevChain.then(() => gate, () => gate)
    await prevChain
    lease.pendingSessionCreateRt = rt
    try {
      return await createOrResumeSession()
    } finally {
      if (lease.pendingSessionCreateRt === rt) {
        lease.pendingSessionCreateRt = null
      }
      release()
    }
  }

  private closeActiveThinking(rt: AcpSessionRuntime): void {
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

  private closeSubagentActiveThinking(rt: AcpSessionRuntime, child: AcpSubagentState): void {
    if (!child.activeThinkingId) return
    const blockId = child.activeThinkingId
    child.activeThinkingId = null
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    emit({
      type: 'thinking_completed',
      sessionId: rt.sessionId,
      messageId: child.messageId,
      subagentId: child.id,
      blockId
    })
  }

  private resolveSubagent(
    rt: AcpSessionRuntime,
    rawId: unknown
  ): AcpSubagentState | null {
    const id = typeof rawId === 'string' ? rawId.trim() : ''
    if (!id || rt.abandonedForkIds.has(id)) return null
    const direct = rt.subagents.get(id)
    if (direct) return direct
    const aliasedId = rt.subagentAliases.get(id)
    if (!aliasedId || rt.abandonedForkIds.has(aliasedId)) return null
    return rt.subagents.get(aliasedId) ?? null
  }

  private registerSubagentAlias(
    rt: AcpSessionRuntime,
    aliasId: string | null | undefined,
    canonicalId: string
  ): void {
    const alias = typeof aliasId === 'string' ? aliasId.trim() : ''
    if (
      !alias ||
      alias === canonicalId ||
      alias === rt.acpSessionId ||
      alias === rt.activeTurn?.acpSessionId ||
      rt.abandonedForkIds.has(alias) ||
      rt.subagents.has(alias)
    ) {
      return
    }
    rt.subagentAliases.set(alias, canonicalId)
  }

  private extractExplicitParentToolRefFromMeta(
    meta: Record<string, unknown> | undefined
  ): string | null {
    if (!meta) return null
    const claudeMeta =
      meta.claudeCode && typeof meta.claudeCode === 'object' && !Array.isArray(meta.claudeCode)
        ? (meta.claudeCode as Record<string, unknown>)
        : undefined
    const subagentMeta =
      meta.subagent && typeof meta.subagent === 'object' && !Array.isArray(meta.subagent)
        ? (meta.subagent as Record<string, unknown>)
        : undefined
    const agyMeta =
      meta.antigravity && typeof meta.antigravity === 'object' && !Array.isArray(meta.antigravity)
        ? (meta.antigravity as Record<string, unknown>)
        : meta.agy && typeof meta.agy === 'object' && !Array.isArray(meta.agy)
          ? (meta.agy as Record<string, unknown>)
          : undefined
    return (
      readFirstString(claudeMeta, ['parent_tool_use_id', 'parentToolUseId']) ??
      readFirstString(subagentMeta, [
        'parent_tool_use_id',
        'parentToolUseId',
        'parent_tool_call_id',
        'parentToolCallId'
      ]) ??
      readFirstString(agyMeta, [
        'parent_tool_use_id',
        'parentToolUseId',
        'parent_tool_call_id',
        'parentToolCallId'
      ]) ??
      readFirstString(meta, [
        'parent_tool_use_id',
        'parentToolUseId',
        'parent_tool_call_id',
        'parentToolCallId'
      ]) ??
      null
    )
  }

  private extractChildRefFromMeta(
    meta: Record<string, unknown> | undefined
  ): string | null {
    if (!meta) return null
    const explicitParent = this.extractExplicitParentToolRefFromMeta(meta)
    if (explicitParent) return explicitParent
    const subagentMeta =
      meta.subagent && typeof meta.subagent === 'object' && !Array.isArray(meta.subagent)
        ? (meta.subagent as Record<string, unknown>)
        : undefined
    const agyMeta =
      meta.antigravity && typeof meta.antigravity === 'object' && !Array.isArray(meta.antigravity)
        ? (meta.antigravity as Record<string, unknown>)
        : meta.agy && typeof meta.agy === 'object' && !Array.isArray(meta.agy)
          ? (meta.agy as Record<string, unknown>)
          : undefined
    return (
      readFirstString(subagentMeta, [
        'subagentSessionId',
        'subagent_session_id',
        'childSessionId',
        'child_session_id',
        'subagentId',
        'subagent_id',
        'sessionId',
        'session_id',
        'conversationId',
        'conversation_id',
        'id'
      ]) ??
      readFirstString(agyMeta, [
        'subagentSessionId',
        'subagent_session_id',
        'childSessionId',
        'child_session_id',
        'subagentId',
        'subagent_id'
      ]) ??
      readFirstString(meta, [
        'subagentSessionId',
        'subagent_session_id',
        'childSessionId',
        'child_session_id',
        'subagentId',
        'subagent_id'
      ]) ??
      null
    )
  }

  private extractReferencedChildSessionId(
    meta: Record<string, unknown> | undefined,
    rawInput: Record<string, unknown> | undefined,
    rawOutput: Record<string, unknown> | undefined,
    allowGenericSessionKeys: boolean
  ): string | null {
    const subagentMeta =
      meta?.subagent && typeof meta.subagent === 'object' && !Array.isArray(meta.subagent)
        ? (meta.subagent as Record<string, unknown>)
        : undefined
    const agyMeta =
      meta?.antigravity && typeof meta.antigravity === 'object' && !Array.isArray(meta.antigravity)
        ? (meta.antigravity as Record<string, unknown>)
        : meta?.agy && typeof meta.agy === 'object' && !Array.isArray(meta.agy)
          ? (meta.agy as Record<string, unknown>)
          : undefined
    const strictKeys = [
      'subagentSessionId',
      'subagent_session_id',
      'childSessionId',
      'child_session_id'
    ]
    const spawnKeys = [
      ...strictKeys,
      'subagentId',
      'subagent_id',
      'sessionId',
      'session_id',
      'conversationId',
      'conversation_id'
    ]
    const keys = allowGenericSessionKeys ? spawnKeys : strictKeys
    return (
      readFirstString(subagentMeta, allowGenericSessionKeys ? [...spawnKeys, 'id'] : strictKeys) ??
      readFirstString(agyMeta, keys) ??
      readFirstString(meta, allowGenericSessionKeys ? [...strictKeys, 'subagentId', 'subagent_id'] : strictKeys) ??
      readFirstString(rawOutput, keys) ??
      (allowGenericSessionKeys ? readFirstString(rawInput, [...strictKeys, 'subagentId', 'subagent_id']) : undefined) ??
      null
    )
  }

  private updateRegisteredSubagent(
    rt: AcpSessionRuntime,
    child: AcpSubagentState,
    opts: {
      parentSubagentId?: string | null
      title?: string | null
      description?: string | null
      role?: string | null
      model?: string
      cwd?: string | null
      status?: string
      error?: string | null
      message?: string | null
      synthetic?: boolean
      realSessionId?: string | null
    },
    emit: (event: AgentStreamEvent) => void
  ): AcpSubagentState {
    rt.lastUsedAt = Date.now()
    if (opts.parentSubagentId !== undefined) child.parentSubagentId = opts.parentSubagentId
    if (opts.title !== undefined) child.title = opts.title
    if (opts.description !== undefined) child.description = opts.description
    if (opts.role !== undefined) child.role = opts.role
    if (opts.model !== undefined) child.model = opts.model
    if (opts.cwd !== undefined) child.cwd = opts.cwd
    if (opts.status !== undefined) child.status = opts.status
    if (opts.synthetic !== undefined) child.synthetic = opts.synthetic
    if (opts.realSessionId !== undefined) child.realSessionId = opts.realSessionId

    if (opts.status && TERMINAL_ACP_SUBAGENT_STATUSES.has(opts.status.toLowerCase())) {
      this.cancelPendingPrompts(rt, id => id === child.id)
      this.closeSubagentActiveThinking(rt, child)
    }

    const agentPatch: NativeSubagent = {
      id: child.id,
      source: 'native',
      agentType: this.kind,
      ...(opts.parentSubagentId !== undefined ? { parentSubagentId: opts.parentSubagentId } : {}),
      ...(opts.title !== undefined ? { title: opts.title } : {}),
      ...(opts.description !== undefined ? { description: opts.description } : {}),
      ...(opts.role !== undefined ? { role: opts.role } : {}),
      ...(opts.model !== undefined ? { model: opts.model } : {}),
      ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
      ...(opts.status !== undefined ? { status: opts.status } : {}),
      ...(opts.error !== undefined ? { error: opts.error } : {}),
      ...(opts.message !== undefined ? { message: opts.message } : {}),
      updatedAt: new Date().toISOString()
    }
    emit({
      type: 'subagent_updated',
      sessionId: rt.sessionId,
      messageId: child.messageId,
      agent: agentPatch
    })
    return child
  }

  private registerOrUpdateSubagent(
    rt: AcpSessionRuntime,
    turn: ActiveAcpTurn,
    opts: {
      id: string
      parentSubagentId?: string | null
      title?: string | null
      description?: string | null
      role?: string | null
      model?: string
      cwd?: string | null
      status?: string
      error?: string | null
      message?: string | null
      synthetic?: boolean
      realSessionId?: string | null
    }
  ): AcpSubagentState | null {
    if (turn.declineAllApprovals || turn.knowledgeExtractionOnly) return null
    const id = opts.id.trim()
    if (!id || id === turn.acpSessionId || id === rt.acpSessionId || rt.abandonedForkIds.has(id)) return null

    rt.lastUsedAt = Date.now()
    let child = this.resolveSubagent(rt, id)
    const rawModel = typeof opts.model === 'string' ? opts.model.trim() : ''
    const explicitModel =
      rawModel && rawModel.toLowerCase() !== 'inherit' ? rawModel : undefined
    const effectiveModel =
      explicitModel ??
      (!child?.model
        ? (rt.appliedModelId ?? this.cachedCatalog?.defaultModelId ?? undefined)
        : undefined)
    if (!child) {
      child = {
        id,
        parentSubagentId: opts.parentSubagentId ?? null,
        messageId: turn.messageId,
        title: opts.title ?? null,
        description: opts.description ?? null,
        role: opts.role ?? null,
        model: effectiveModel,
        cwd: opts.cwd ?? null,
        status: opts.status ?? 'running',
        synthetic: opts.synthetic,
        realSessionId: opts.realSessionId ?? null,
        activeThinkingId: null,
        activeTextId: null,
        emittedSessionMessages: new Set(),
        startedTools: new Map()
      }
      rt.subagents.set(id, child)
    } else if (child.messageId !== turn.messageId) {
      this.closeSubagentActiveThinking(rt, child)
      child.messageId = turn.messageId
      child.activeThinkingId = null
      child.activeTextId = null
      child.startedTools.clear()
      child.emittedSessionMessages.clear()
      child.cursorSteps = undefined
    }
    child.onImage = turn.callbacks.onImage

    const nextOpts =
      effectiveModel !== undefined
        ? { ...opts, model: effectiveModel }
        : { ...opts, model: undefined }
    return this.updateRegisteredSubagent(rt, child, nextOpts, turn.callbacks.onEvent)
  }

  private extractAcpUpdateText(update: Record<string, unknown>): string {
    const content = update.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) return extractTextFromMcpContentArray(content) ?? ''
    if (content && typeof content === 'object') {
      const text = (content as { text?: unknown }).text
      if (typeof text === 'string') return text
    }
    return readFirstString(update, ['text', 'message']) ?? ''
  }

  /** Binary content belongs to the turn that started the child, including
   * notifications sent after its parent has already finished. */
  private messageContent(rt: AcpSessionRuntime, value: unknown, child: AcpSubagentState | null) {
    const target = child ?? rt.activeTurn
    if (!target) return ''
    const receive = child ? child.onImage : rt.activeTurn?.callbacks.onImage
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    const texts: string[] = []
    for (const item of Array.isArray(value) ? value : [value]) {
      const content = acpContent(item, block => !!receive?.(randomUUID(), block, child?.id, 'message'))
      if (content.text) texts.push(content.text)
      if (!content.resource && !content.media) continue
      if (child) this.closeSubagentActiveThinking(rt, child)
      else this.closeActiveThinking(rt)
      target.activeTextId = null
      if (content.resource) emit({
        type: 'text_delta', sessionId: rt.sessionId, messageId: target.messageId,
        subagentId: child?.id, blockId: `resource-${randomUUID()}`, delta: '', resources: [content.resource]
      })
    }
    return texts.join('\n\n')
  }

  private handleCursorTaskPayload(
    rt: AcpSessionRuntime,
    params: Record<string, unknown>,
    parentChild?: AcpSubagentState | null
  ): void {
    const turn = rt.activeTurn
    if (!turn || turn.declineAllApprovals || turn.knowledgeExtractionOnly) return
    const payloadSessionId = readFirstString(params, ['sessionId'])
    if (
      payloadSessionId &&
      turn.acpSessionId &&
      payloadSessionId !== turn.acpSessionId &&
      !this.resolveSubagent(rt, payloadSessionId)
    ) {
      return
    }
    if (payloadSessionId && rt.abandonedForkIds.has(payloadSessionId)) return

    const childSessionId = readFirstString(params, ['subagentSessionId', 'childSessionId', 'agentId'])
    const callId = readFirstString(params, ['toolCallId'])
    const known = this.resolveSubagent(rt, callId) ?? this.resolveSubagent(rt, childSessionId)
    const id =
      known?.id ?? childSessionId ??
      readFirstString(params, ['taskId', 'toolCallId', 'id']) ??
      `cursor-task-${randomUUID()}`
    const title = readFirstString(params, ['description', 'title']) ?? null
    const description = readFirstString(params, ['prompt']) ?? null
    const role = readFirstString(params, ['subagent_type', 'subagentType', 'type']) ?? null
    const model = readFirstString(params, ['model'])
    const status = readFirstString(params, ['status', 'state']) ??
      (typeof params.durationMs === 'number' ? 'completed' : known?.status ?? 'running')
    const message = readFirstString(params, ['result', 'output', 'message'])
    const error = readFirstString(params, ['error'])
    const parentSubagentId =
      parentChild?.id ??
      (payloadSessionId && payloadSessionId !== turn.acpSessionId ? payloadSessionId : null)

    const child = this.registerOrUpdateSubagent(rt, turn, {
      id,
      parentSubagentId: parentSubagentId ?? known?.parentSubagentId,
      title: title ?? known?.title,
      description: description ?? known?.description,
      role: role ?? known?.role,
      model,
      status,
      ...(message !== undefined ? { message } : {}),
      ...(error !== undefined ? { error } : {}),
      synthetic: !childSessionId
    })
    if (child) this.registerSubagentAlias(rt, callId, child.id)
  }

  private cursorSteps(rt: AcpSessionRuntime, params: Record<string, unknown>, child?: AcpSubagentState | null) {
    const turn = rt.activeTurn
    const target = child ?? turn
    if (!turn || !target) return
    const phases = Array.isArray(params.phases) ? params.phases.flatMap(phase =>
      Array.isArray(phase?.todos) ? phase.todos : []) : []
    const todos = phases.length ? phases : params.todos
    const steps = extractPlanStepsFromToolInput('update_todos', { todos })
    if (!steps) return
    const byId = new Map((params.merge === true ? target.cursorSteps : [])?.map(step => [step.id, step]))
    for (const step of steps) byId.set(step.id, step)
    target.cursorSteps = [...byId.values()]
    turn.callbacks.onEvent({
      type: 'plan_updated', sessionId: rt.sessionId, messageId: target.messageId,
      subagentId: child?.id, planSteps: target.cursorSteps
    })
  }

  // Cursor sends these receipts after the standard tool completion. The
  // extension request carries no sessionId and grants no tool permissions.
  private cursorReceipt(rt: AcpSessionRuntime, method: string, params: Record<string, unknown>, child?: AcpSubagentState | null) {
    const turn = rt.activeTurn
    if (!turn || turn.knowledgeExtractionOnly ||
        (turn.declineAllApprovals && !(turn.meetingImages && !child && method === 'cursor/generate_image'))) return
    const callId = readFirstString(params, ['toolCallId'])
    const owner = child ?? (callId && !turn.startedTools.has(callId)
      ? [...rt.subagents.values()].find(sub => sub.messageId === turn.messageId && sub.startedTools.has(callId))
      : undefined)
    const tool = callId ? (owner ?? turn).startedTools.get(callId) : undefined
    if (method === 'cursor/task') this.handleCursorTaskPayload(rt, params, owner)
    if (method === 'cursor/update_todos') this.cursorSteps(rt, params, owner)
    if (method === 'cursor/generate_image') {
      const filename = readFirstString(params, ['filePath'])
      const id = `${turn.turnId}:${callId ?? randomUUID()}:image`
      const description = readFirstString(params, ['description'])
      if (tool?.mediaIds?.size) return
      if (tool?.status !== 'failed' && filename && turn.callbacks.onImage?.(id, nativeMediaLink(filename, rt.cwd, description), owner?.id, 'message')) {
        if (tool) (tool.mediaIds ??= new Set()).add(id)
        return
      }
      const failure = uiFailure('imageMissing')
      turn.callbacks.onEvent({
        type: 'image_generation', sessionId: rt.sessionId, messageId: owner?.messageId ?? turn.messageId,
        subagentId: owner?.id,
        block: { type: 'generated_image', id, description, status: 'failed',
          error: failure.error, errorNotice: failure.mainNotice }
      })
    }
  }

  private handleNotification(rt: AcpSessionRuntime, notif: AcpMessage): void {
    if (notif.method === 'quota/status_update' && rt.supportsQuota) {
      if (this.runtimes.get(rt.sessionId) === rt && rt.accountKey === this.resolveAccountKey() && rt.envFingerprint === this.currentEnvFingerprint()) {
        this.onQuotaUpdate?.(this.kind, notif.params)
      }
      return
    }
    if (this.kind === 'cursor' && notif.method?.startsWith('cursor/')) {
      const params = (notif.params ?? {}) as Record<string, unknown>
      const child = this.resolveSubagent(rt, params.sessionId)
      if (!params.sessionId || params.sessionId === rt.activeTurn?.acpSessionId || child) {
        this.cursorReceipt(rt, notif.method, params, child)
      }
      return
    }
    if (this.kind === 'opencode' && notif.method === 'opencode/session/child_update') {
      const data = (notif.params ?? {}) as Record<string, unknown>
      const rootId = rt.activeTurn?.acpSessionId ?? rt.acpSessionId
      const id = readFirstString(data, ['childSessionId'])
      if (!id || !rootId || data.rootSessionId !== rootId || id === rootId || rt.abandonedForkIds.has(id)) return
      const parent = this.resolveSubagent(rt, data.parentSessionId)
      if (data.parentSessionId !== rootId && !parent) return
      if (data.type === 'status') {
        const status = readFirstString(data, ['status'])
        const patch = {
          title: readFirstString(data, ['title']), parentSubagentId: parent?.id,
          status: status === 'interrupted' ? 'cancelled' : status === 'created' ? 'running' : status,
          error: readFirstString(parseNestedArgsObject(data.error), ['message'])
        }
        const existing = this.resolveSubagent(rt, id)
        if (existing) this.updateRegisteredSubagent(rt, existing, patch, rt.onEvent)
        else if (rt.activeTurn) this.registerOrUpdateSubagent(rt, rt.activeTurn, { id, ...patch })
      } else if (data.type === 'update' && data.update) {
        this.handleNotification(rt, { method: 'session/update', params: { sessionId: id, update: data.update } })
      }
      return
    }
    if (
      notif.method === 'session/compacted' ||
      notif.method === 'context/compacted' ||
      notif.method === 'thread/compacted'
    ) {
      const data = (notif.params ?? {}) as Record<string, unknown>
      const sid = typeof data.sessionId === 'string' && data.sessionId.trim() ? data.sessionId.trim() : null
      if (!sid || sid === (rt.activeTurn?.acpSessionId ?? rt.acpSessionId)) {
        if (rt.activeTurn) rt.activeTurn.compacted = true
        rt.needsPostCompactContextRefresh = true
      }
      return
    }
    if (notif.method !== 'session/update') return

    const params = (notif.params ?? {}) as Record<string, unknown>
    const update = (params.update ?? {}) as Record<string, unknown>
    const kind = String(update.sessionUpdate ?? '')
    const notifSessionId =
      typeof params.sessionId === 'string' && params.sessionId.trim()
        ? params.sessionId.trim()
        : null

    // Capture available_commands_update even before activeTurn starts or during session/load,
    // strictly scoped to the parent ACP session (never child subagents or forks).
    if (kind === 'available_commands_update') {
      if (notifSessionId && rt.acpSessionId && notifSessionId !== rt.acpSessionId) return
      if (this.runtimes.get(rt.sessionId) !== rt || rt.accountKey !== this.resolveAccountKey() || rt.envFingerprint !== this.currentEnvFingerprint()) return
      if (Array.isArray(update.availableCommands)) {
        const commands = parseAcpCommands(update.availableCommands, this.kind, rt.skillFiles)
        rt.availableCommands = commands
        // A per-process library must not enter the account-wide command cache or another Bot's picker.
        if (rt.skillLinks) return
        this.cacheCommands(commandScope(rt.cwd, rt.envFingerprint), commands)
        const emitter = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
        emitter({
          type: 'available_commands_updated',
          sessionId: rt.sessionId,
          agentType: this.kind,
          commands
        })
      }
      return
    }

    if (rt.suppressUpdates) return
    if (!notifSessionId || notifSessionId === rt.acpSessionId) {
      if (this.kind !== 'antigravity' && kind === 'config_option_update' && Array.isArray(update.configOptions)) {
        const prevModeVal = rt.options.configOptions?.find(item => (item.category ?? item.id) === 'mode')?.currentValue
        rt.options.configOptions = update.configOptions
        const nextModeOpt = rt.options.configOptions.find(item => (item.category ?? item.id) === 'mode')
        if (nextModeOpt && (nextModeOpt.currentValue !== prevModeVal || (rt.appliedModeId !== null && nextModeOpt.currentValue !== rt.appliedModeId))) {
          rt.appliedModeId = nextModeOpt.currentValue
          rt.appliedPermissionMode = null
        }
        const nextModelOpt = rt.options.configOptions.find(item => (item.category ?? item.id) === 'model' || item.id === 'model')
        if (nextModelOpt && nextModelOpt.currentValue && rt.appliedModelId !== null && nextModelOpt.currentValue !== rt.appliedModelId) {
          rt.appliedModelId = nextModelOpt.currentValue
          rt.appliedPermissionMode = null
        }
        const nextThoughtOpt = rt.options.configOptions.find(item => (item.category ?? item.id) === 'thought_level')
        if (nextThoughtOpt && nextThoughtOpt.currentValue && rt.appliedEffort !== undefined) {
          const nextEffort = nextThoughtOpt.currentValue === 'off' ? 'none' : nextThoughtOpt.currentValue
          if (nextEffort !== (rt.appliedEffort ?? null)) {
            rt.appliedPermissionMode = null
          }
        }
      }
      if (kind === 'current_mode_update' && typeof update.currentModeId === 'string') {
        if (rt.options.modes) {
          rt.options.modes.currentModeId = update.currentModeId
        }
        if (update.currentModeId !== rt.appliedModeId) {
          rt.appliedModeId = update.currentModeId
          rt.appliedPermissionMode = null
        }
      }
    }

    const turn = rt.activeTurn
    const isParentNotif = Boolean(
      turn && (!notifSessionId || !turn.acpSessionId || notifSessionId === turn.acpSessionId)
    )
    const isPostTurnParentNotif = Boolean(
      !turn &&
        notifSessionId &&
        rt.acpSessionId &&
        notifSessionId === rt.acpSessionId &&
        !rt.abandonedForkIds.has(notifSessionId)
    )
    const updateMeta =
      update._meta && typeof update._meta === 'object' && !Array.isArray(update._meta)
        ? (update._meta as Record<string, unknown>)
        : undefined
    const isToolCallUpdate = kind === 'tool_call' || kind === 'tool_call_update'
    let childTarget: AcpSubagentState | null = null
    const buddy = this.kind === 'workbuddy' ? updateMeta : undefined
    if (buddy?.['codebuddy.ai/isCompactInternal'] === true) {
      if (isParentNotif && turn) {
        turn.compacted = true
        rt.needsPostCompactContextRefresh = true
      }
      return
    }
    if (buddy && kind === 'session_info_update' && isParentNotif && !workBuddyMember(buddy)) {
      const goal = workBuddyGoal(buddy)
      if (goal !== undefined && turn && !turn.declineAllApprovals && !turn.knowledgeExtractionOnly) {
        turn.callbacks.onEvent({ type: 'goal_updated', sessionId: rt.sessionId, goal })
      }
    }
    if (buddy && kind === 'session_info_update' && (isParentNotif || isPostTurnParentNotif)) {
      const rootId = turn?.acpSessionId ?? rt.acpSessionId
      const roster = workBuddyRoster(buddy)
      for (const { root, parent, call, member, id, ...patch } of roster) {
        if (root && root !== rootId || turn?.declineAllApprovals || turn?.knowledgeExtractionOnly) continue
        const parentChild = this.resolveSubagent(rt, parent)
        if (parent && parent !== rootId && !parentChild) continue
        const known = this.resolveSubagent(rt, id)
        const fields = { ...patch, parentSubagentId: parentChild?.id }
        const child = known ? this.updateRegisteredSubagent(rt, known, fields, rt.onEvent)
          : turn && this.registerOrUpdateSubagent(rt, turn, { id, ...fields })
        if (!child) continue
        if (member) this.registerSubagentAlias(rt, 'member:' + member, child.id)
        if (call) this.registerSubagentAlias(rt, call, child.id)
      }
      if (roster.length) return
    }

    if (!isParentNotif && !isPostTurnParentNotif) {
      // Strictly isolate active turn from late notifications emitted by timed-out/abandoned forks:
      // only explicitly registered child subagents (never abandonedForkIds) may route here.
      if (!notifSessionId || rt.abandonedForkIds.has(notifSessionId)) return
      childTarget = this.resolveSubagent(rt, notifSessionId)
      if (!childTarget) return
      if (turn && (turn.declineAllApprovals || turn.knowledgeExtractionOnly)) return
    } else if (
      (isParentNotif && turn && !turn.declineAllApprovals && !turn.knowledgeExtractionOnly) ||
      isPostTurnParentNotif
    ) {
      const parentAcpId = turn?.acpSessionId ?? rt.acpSessionId
      let metaChildId: string | null = null
      if (isToolCallUpdate) {
        const tcId = typeof update.toolCallId === 'string' && update.toolCallId.trim() ? update.toolCallId.trim() : ''
        const tcName = typeof update.name === 'string' && update.name.trim() ? update.name.trim() : undefined
        const tcTitle = typeof update.title === 'string' ? update.title : undefined
        const tcInput = parseNestedArgsObject(update.rawInput)
        const tcClaudeMeta =
          updateMeta?.claudeCode && typeof updateMeta.claudeCode === 'object' && !Array.isArray(updateMeta.claudeCode)
            ? (updateMeta.claudeCode as Record<string, unknown>)
            : undefined
        const tcClaudeToolName = readFirstString(tcClaudeMeta, ['toolName', 'tool_name'])
        const tcMcpIdentity =
          extractAgyMcpToolIdentity(tcName ?? tcTitle, tcInput) ??
          (tcName && tcTitle && tcTitle !== tcName ? extractAgyMcpToolIdentity(tcTitle, tcInput) : null)
        const tcNormalizedName = (tcName ?? tcTitle ?? '').replace(/^Run\s+/i, '').trim()
        const isSpawnToolItself =
          tcClaudeMeta?.subagent === true ||
          /^(?:task|agent)$/i.test(tcClaudeToolName ?? '') ||
          (this.kind === 'claude' &&
            /^(?:task|agent)$/i.test(tcName ?? tcTitle ?? '') &&
            Boolean(readFirstString(tcInput, ['prompt', 'subagent_type', 'subagentType']))) ||
          (!tcMcpIdentity &&
            !isSubagentMcpToolName(tcNormalizedName) &&
            (/^(?:invoke_subagent|run_subagent|browser_subagent|invoke\s+subagent)$/i.test(tcNormalizedName) ||
              updateMeta?.subagent === true ||
              Boolean(updateMeta?.subagent && typeof updateMeta.subagent === 'object' && !Array.isArray(updateMeta.subagent)))) ||
          Boolean(tcId && this.resolveSubagent(rt, tcId))

        if (isSpawnToolItself) {
          // Only route a spawn tool_call as a nested grandchild step when an explicit parent tool reference
          // differs from this toolCallId.
          const explicitParent = this.extractExplicitParentToolRefFromMeta(updateMeta)
          if (explicitParent && explicitParent !== tcId) {
            metaChildId = explicitParent
          }
        } else {
          metaChildId = this.extractChildRefFromMeta(updateMeta)
          if (!metaChildId && this.kind === 'antigravity' && tcId) {
            const compositeMatch = /^(?:child|subagent):([^:]+):/i.exec(tcId)
            if (compositeMatch?.[1]) {
              metaChildId = compositeMatch[1].trim()
            }
          }
        }
      } else {
        metaChildId = this.extractChildRefFromMeta(updateMeta)
      }

      metaChildId = workBuddyMember(buddy) ?? metaChildId
      if (metaChildId && metaChildId !== parentAcpId) {
        if (rt.abandonedForkIds.has(metaChildId)) return
        childTarget = this.resolveSubagent(rt, metaChildId)
        if (!childTarget && isParentNotif && turn) {
          childTarget = this.registerOrUpdateSubagent(rt, turn, {
            id: metaChildId,
            status: 'running',
            synthetic: true
          })
        }
      }

      if (
        isPostTurnParentNotif &&
        !childTarget &&
        kind !== 'subagent_update' &&
        kind !== 'session_message' &&
        kind !== 'session_message_chunk' &&
        kind !== 'tool_call_update'
      ) {
        return
      }
    }

    if (childTarget) {
      rt.lastUsedAt = Date.now()
    }

    const emit = turn?.callbacks.onEvent ?? rt.onEvent
    const targetMessageId = childTarget ? childTarget.messageId : turn?.messageId
    if (!targetMessageId && !isPostTurnParentNotif) return

    // Parent-only notifications MUST NOT be applied from child subagent sessions.
    if (kind === 'config_option_update' || kind === 'current_mode_update') {
      return
    }

    if (!childTarget && isParentNotif && turn && isAcpCompactionUpdate(kind, update, updateMeta)) {
      turn.compacted = true
      rt.needsPostCompactContextRefresh = true
      if (ACP_COMPACTION_UPDATE_KINDS.has(kind.toLowerCase())) return
    }

    if (kind === 'plan') {
      const entries = Array.isArray(update.entries)
        ? (update.entries as Array<Record<string, unknown>>)
        : []
      const planSteps: PlanStep[] = entries
        .filter((e) => typeof e.content === 'string' && e.content.trim())
        .map((e, idx) => {
          const st = String(e.status ?? 'pending')
          const status: PlanStep['status'] =
            st === 'completed'
              ? 'completed'
              : st === 'in_progress' || st === 'inProgress'
                ? 'in_progress'
                : 'pending'
          const pr = String(e.priority ?? '')
          const priority: PlanStep['priority'] =
            pr === 'high' || pr === 'medium' || pr === 'low' ? pr : undefined
          return {
            id: `plan-${idx + 1}`,
            content: String(e.content).trim(),
            status,
            priority
          }
        })
      emit({
        type: 'plan_updated',
        sessionId: rt.sessionId,
        ...(childTarget ? { messageId: childTarget.messageId, subagentId: childTarget.id } : {}),
        planSteps
      })
      return
    }

    if (kind === 'usage_update') {
      // Child usage updates must NEVER overwrite parent context window occupancy / auto-compact.
      if (childTarget || !turn) return
      // WorkBuddy sends cost-only frames with zero context values. cost.amount
      // is a single charge. requestCredits is a cumulative per-request snapshot.
      const request = readFirstString(buddy, ['codebuddy.ai/requestId'])
      const credits = request ? parseNestedArgsObject(buddy?.['codebuddy.ai/requestCredits'])?.[request] : undefined
      if (request && typeof credits === 'number' && Number.isFinite(credits) && credits >= 0) {
        turn.requestCredits = turn.creditRequestId === request ? Math.max(turn.requestCredits ?? 0, credits) : credits
        turn.creditRequestId = request
      }
      const usedTokens = Number(update.used || (credits != null && turn.lastUsageUpdateUsed) || 0)
      const contextWindow = Number(update.size ?? 0)
      if (usedTokens > 0) {
        turn.lastUsageUpdateUsed = usedTokens
      }
      if (contextWindow > 0) {
        turn.lastUsageUpdateWindow = contextWindow
        rt.lastContextWindow = contextWindow
      }
      const effectiveWindow = resolveContextWindow3Tier({
        liveContextWindow: contextWindow > 0 ? contextWindow : rt.lastContextWindow,
        modelId: rt.appliedModelId ?? this.cachedCatalog?.defaultModelId,
        catalog: this.cachedCatalog
      })
      if (usedTokens > 0 && effectiveWindow) {
        turn.lastUsagePercentage = undefined
        const cum = rt.cumulativeUsage
        const cacheHitRate = cum
          ? computeCacheHitRate(
              {
                inputTokens: cum.inputTokens,
                cachedTokens: cum.hasCachedTelemetry ? cum.cachedTokens : null,
                cacheWriteTokens: cum.cacheWriteTokens,
                inputIncludesCached: cum.inputIncludesCached
              },
              { inputIncludesCached: cum.inputIncludesCached }
            ) ?? undefined
          : undefined
        const usage: SessionUsage = {
          usedTokens,
          contextWindow: effectiveWindow,
          requestCredits: turn.requestCredits,
          ...(cum
            ? {
                inputIncludesCached: cum.inputIncludesCached,
                cumulativeInputTokens: cum.inputTokens,
                ...(cum.hasCachedTelemetry ? { cumulativeCachedTokens: cum.cachedTokens } : {}),
                ...(cum.cacheWriteTokens > 0 ? { cumulativeCacheWriteTokens: cum.cacheWriteTokens } : {}),
                cumulativeOutputTokens: cum.outputTokens,
                ...(cacheHitRate !== undefined ? { cacheHitRate } : {})
              }
            : this.kind === 'antigravity' || this.kind === 'claude'
              ? { inputIncludesCached: false }
              : {}),
          percent: Math.min(100, Math.max(0, Math.round((usedTokens / effectiveWindow) * 100)))
        }
        turn.callbacks.onEvent({
          type: 'usage_updated',
          sessionId: rt.sessionId,
          usage
        })
      }
      return
    }

    if (kind === 'state_update') {
      if (!childTarget) return
      const stateObj =
        update.state && typeof update.state === 'object'
          ? (update.state as { state?: string; stopReason?: string; error?: string; message?: string })
          : null
      const rawState =
        typeof stateObj?.state === 'string'
          ? stateObj.state
          : typeof update.state === 'string'
            ? update.state
            : undefined
      const stopReason =
        typeof stateObj?.stopReason === 'string'
          ? stateObj.stopReason
          : typeof update.stopReason === 'string'
            ? update.stopReason
            : undefined
      const status = rawState === 'idle' ? (stopReason ?? 'idle') : rawState
      const error =
        typeof stateObj?.error === 'string'
          ? stateObj.error
          : typeof update.error === 'string'
            ? update.error
            : status === 'error' || status === 'errored'
              ? readFirstString(stateObj ?? update, ['message', 'reason'])
              : undefined
      if (status) {
        childTarget.status = status
        if (TERMINAL_ACP_SUBAGENT_STATUSES.has(status.toLowerCase())) {
          this.cancelPendingPrompts(rt, id => id === childTarget.id)
          this.closeSubagentActiveThinking(rt, childTarget)
        }
      }
      if (status || error) {
        emit({
          type: 'subagent_updated',
          sessionId: rt.sessionId,
          messageId: childTarget.messageId,
          agent: {
            id: childTarget.id,
            source: 'native',
            agentType: this.kind,
            ...(status ? { status } : {}),
            ...(error ? { error } : {}),
            updatedAt: new Date().toISOString()
          }
        })
      }
      return
    }

    if (kind === 'agent_thought_chunk') {
      const content = update.content as { text?: string } | string | undefined
      const delta = typeof content === 'string' ? content : (content?.text ?? '')
      if (!delta) return
      if (childTarget) {
        const blockId = childTarget.activeThinkingId ?? `thinking-${childTarget.id}-${randomUUID()}`
        childTarget.activeThinkingId = blockId
        emit({
          type: 'thinking_delta',
          sessionId: rt.sessionId,
          messageId: childTarget.messageId,
          subagentId: childTarget.id,
          blockId,
          delta
        })
      } else if (turn) {
        // Reusing a closed block would append new content before the intervening text.
        turn.activeTextId = null
        const blockId = turn.activeThinkingId ?? `thinking-${randomUUID()}`
        turn.activeThinkingId = blockId
        turn.callbacks.onEvent({
          type: 'thinking_delta',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          blockId,
          delta
        })
      }
      return
    }

    if (kind === 'subagent_update') {
      if (turn && (turn.declineAllApprovals || turn.knowledgeExtractionOnly)) return
      const id = typeof update.sessionId === 'string' ? update.sessionId.trim() : ''
      const parentAcpId = turn?.acpSessionId ?? rt.acpSessionId
      if (!id || (parentAcpId && id === parentAcpId) || rt.abandonedForkIds.has(id)) return
      const snapshot = update.state as {
        state?: string
        stopReason?: string
        error?: string
        message?: string
      } | null
      const status = snapshot?.state === 'idle' ? (snapshot.stopReason ?? 'idle') : snapshot?.state
      const error =
        typeof snapshot?.error === 'string'
          ? snapshot.error
          : status === 'error' || status === 'errored'
            ? (typeof snapshot?.message === 'string' ? snapshot.message : undefined)
            : undefined
      const cwd = 'cwd' in update ? (typeof update.cwd === 'string' ? update.cwd : null) : undefined
      const rawUpdateModel =
        readFirstString(update, ['model']) ??
        readFirstString(snapshot as Record<string, unknown> | null, ['model'])
      const patch = {
        ...(childTarget ? { parentSubagentId: childTarget.id } : {}),
        ...('title' in update ? { title: typeof update.title === 'string' ? update.title : null } : {}),
        ...('description' in update ? { description: typeof update.description === 'string' ? update.description : null } : {}),
        ...(rawUpdateModel && rawUpdateModel.toLowerCase() !== 'inherit' ? { model: rawUpdateModel } : {}),
        ...(cwd !== undefined ? { cwd } : {}),
        ...('state' in update ? { status: status || 'unknown' } : {}),
        ...(error !== undefined ? { error } : {})
      }
      if (turn) {
        this.registerOrUpdateSubagent(rt, turn, { id, ...patch })
      } else {
        const existing = this.resolveSubagent(rt, id)
        if (!existing) return
        this.updateRegisteredSubagent(rt, existing, patch, rt.onEvent)
      }
      return
    }

    if (kind === 'cursor_update') {
      if (childTarget || !turn) return
      const caps = update.capabilities as { fork?: object } | undefined
      const anchor = update.anchor as { type?: string; position?: string } | undefined
      if (caps?.fork && anchor?.type === 'agent_message' && anchor.position === 'after' && typeof update.cursorId === 'string') {
        turn.callbacks.onEvent({
          type: 'fork_point',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          nativeMessageId: update.cursorId
        })
      }
      return
    }

    if (kind === 'session_message_chunk' || kind === 'session_message') {
      if (turn && (turn.declineAllApprovals || turn.knowledgeExtractionOnly)) return
      const targetChild =
        childTarget ??
        (() => {
          const senderId = readFirstString(update, ['senderSessionId', 'fromSessionId'])
          return senderId ? this.resolveSubagent(rt, senderId) : null
        })()
      if (!targetChild) return
      rt.lastUsedAt = Date.now()
      const msgId = readFirstString(update, ['messageId', 'id'])
      const text = kind === 'session_message' && msgId && targetChild.emittedSessionMessages.has(msgId)
        ? this.extractAcpUpdateText(update)
        : this.messageContent(rt, update.content ?? update.text ?? update.message, targetChild)
      if (!text) return
      if (childTarget) {
        this.closeSubagentActiveThinking(rt, targetChild)
        if (kind === 'session_message_chunk') {
          const blockId = msgId ? `session-msg-${msgId}` : (targetChild.activeTextId ?? `text-${randomUUID()}`)
          targetChild.activeTextId = blockId
          if (msgId) targetChild.emittedSessionMessages.add(msgId)
          emit({
            type: 'text_delta',
            sessionId: rt.sessionId,
            messageId: targetChild.messageId,
            subagentId: targetChild.id,
            blockId,
            delta: text
          })
        } else {
          if (!msgId || !targetChild.emittedSessionMessages.has(msgId)) {
            if (msgId) targetChild.emittedSessionMessages.add(msgId)
            const blockId = msgId ? `session-msg-${msgId}` : `text-${randomUUID()}`
            targetChild.activeTextId = null
            emit({
              type: 'text_delta',
              sessionId: rt.sessionId,
              messageId: targetChild.messageId,
              subagentId: targetChild.id,
              blockId,
              delta: text
            })
          }
          emit({
            type: 'subagent_updated',
            sessionId: rt.sessionId,
            messageId: targetChild.messageId,
            agent: {
              id: targetChild.id,
              source: 'native',
              agentType: this.kind,
              message: text,
              updatedAt: new Date().toISOString()
            }
          })
        }
      } else if (kind === 'session_message_chunk') {
        this.closeSubagentActiveThinking(rt, targetChild)
        const blockId = msgId ? `session-msg-${msgId}` : (targetChild.activeTextId ?? `text-${randomUUID()}`)
        targetChild.activeTextId = blockId
        if (msgId) targetChild.emittedSessionMessages.add(msgId)
        emit({
          type: 'text_delta',
          sessionId: rt.sessionId,
          messageId: targetChild.messageId,
          subagentId: targetChild.id,
          blockId,
          delta: text
        })
      } else {
        targetChild.activeTextId = null
        emit({
          type: 'subagent_updated',
          sessionId: rt.sessionId,
          messageId: targetChild.messageId,
          agent: {
            id: targetChild.id,
            source: 'native',
            agentType: this.kind,
            message: text,
            updatedAt: new Date().toISOString()
          }
        })
      }
      return
    }

    if (kind === 'agent_message_chunk') {
      const delta = this.messageContent(rt, update.content, childTarget)
      if (!delta) return
      if (childTarget) {
        this.closeSubagentActiveThinking(rt, childTarget)
        const blockId = childTarget.activeTextId ?? `text-${randomUUID()}`
        childTarget.activeTextId = blockId
        emit({
          type: 'text_delta',
          sessionId: rt.sessionId,
          messageId: childTarget.messageId,
          subagentId: childTarget.id,
          blockId,
          delta
        })
      } else if (turn) {
        if (turn.pendingAskQuestionFallbackTexts?.length) {
          const normalizedDelta = delta.replace(/\r\n/g, '\n').trim()
          const matchIdx = turn.pendingAskQuestionFallbackTexts.indexOf(normalizedDelta)
          if (matchIdx >= 0) {
            turn.pendingAskQuestionFallbackTexts.splice(matchIdx, 1)
            return
          }
        }
        this.closeActiveThinking(rt)
        if (delta.trim()) turn.quietToolAfterText = false
        const blockId = turn.activeTextId ?? `text-${randomUUID()}`
        turn.activeTextId = blockId
        turn.callbacks.onEvent({
          type: 'text_delta',
          sessionId: rt.sessionId,
          messageId: turn.messageId,
          blockId,
          delta
        })
      }
      return
    }

    if (kind === 'session_info_update') {
      if (this.kind === 'kiro' && !childTarget && turn) {
        const info = parseNestedArgsObject(updateMeta?.kiro)
        const percent = info?.usagePercentage
        if (info?.kind === 'context_usage' && typeof percent === 'number' && Number.isFinite(percent)) {
          turn.lastUsagePercentage = percent
          emit({ type: 'usage_updated', sessionId: rt.sessionId,
            usage: { usedTokens: 0, contextWindow: 0, percent, percentageOnly: true } })
        }
      }
      const title = typeof update.title === 'string' ? update.title.trim() : ''
      if (title) {
        if (childTarget) {
          childTarget.title = title
          emit({
            type: 'subagent_updated',
            sessionId: rt.sessionId,
            messageId: childTarget.messageId,
            agent: {
              id: childTarget.id,
              source: 'native',
              agentType: this.kind,
              title,
              updatedAt: new Date().toISOString()
            }
          })
        } else if (turn) {
          turn.callbacks.onEvent({
            type: 'session_title_updated',
            sessionId: rt.sessionId,
            title
          })
        }
      }
      return
    }

    if (kind === 'tool_call' || kind === 'tool_call_update') {
      const toolCallId = String(update.toolCallId ?? randomUUID())
      // Office actions have their own typed result. Keep arguments, receipts and
      // follow-up updates off the public stream, including during isolated meetings.
      const actions = turn?.officeActions
      if (actions && isParentNotif && !childTarget && !this.extractChildRefFromMeta(updateMeta) &&
          !workBuddyMember(buddy) && ((kind === 'tool_call_update' && actions.calls.has(toolCallId)) ||
            isOfficeTurnCall(actions.tools, update, updateMeta, true, undefined, this.kind))) {
        actions.calls.add(toolCallId)
        return
      }
      const previous = (childTarget ?? turn)?.startedTools.get(toolCallId)
      const rawInput = parseNestedArgsObject(update.rawInput ?? update.args ?? update.input) ?? previous?.input
      const parsedOutput = parseNestedArgsObject(update.rawOutput)
      const rawOutput = parsedOutput && visible(parsedOutput) ? parsedOutput : undefined
      const rawTitle = typeof update.title === 'string' ? update.title : undefined
      const rawKind = typeof update.kind === 'string' ? update.kind : previous?.kind
      const rawToolName = readFirstString(update, ['name']) ?? readFirstString(buddy, ['codebuddy.ai/toolName']) ??
        readFirstString(parseNestedArgsObject(updateMeta?.claudeCode), ['toolName', 'tool_name'])

      // Post-turn ACP v1 subagent tool_call_update completion (e.g. agy 1.5.27 invoke_subagent or Claude Task)
      if (!childTarget && !turn) {
        if (kind !== 'tool_call_update') return
        if (rt.handledAskQuestionToolIds.has(toolCallId)) {
          const st = String(update.status ?? '').toLowerCase()
          if (st === 'completed' || st === 'failed' || st === 'error' || st === 'cancelled') {
            rt.handledAskQuestionToolIds.delete(toolCallId)
          }
          return
        }
        const existingSub = this.resolveSubagent(rt, toolCallId)
        if (!existingSub) return
        const initial =
          readFirstString(rawOutput, ['combinedOutput', 'combined_output', 'stdout', 'output', 'content']) ??
          (Array.isArray(rawOutput?.content) ? extractTextFromMcpContentArray(rawOutput.content) : undefined) ??
          (typeof update.rawOutput === 'string' ? parsedOutput ? structured(rawOutput) : redactSecretsInText(update.rawOutput) : undefined)
        const parts = Array.isArray(update.content) ? extractTextFromMcpContentArray(update.content) : undefined
        const merged = mergeAgyToolOutputText(initial, parts ? [parts] : [])
        const postOutput = merged && redactSecretsInText(merged)
        const statusRaw = String(update.status ?? '').toLowerCase()
        const isTerminal =
          statusRaw === 'completed' ||
          statusRaw === 'failed' ||
          statusRaw === 'error' ||
          statusRaw === 'cancelled'
        const failed = statusRaw === 'failed' || statusRaw === 'error' || statusRaw === 'cancelled'
        const subStatus = isTerminal
          ? failed
            ? (statusRaw === 'cancelled' ? 'cancelled' : 'errored')
            : 'completed'
          : (statusRaw || 'running')
        this.updateRegisteredSubagent(
          rt,
          existingSub,
          {
            status: subStatus,
            ...(isTerminal && !failed && postOutput ? { message: postOutput } : {}),
            ...(isTerminal && failed ? { error: postOutput || statusRaw || 'failed' } : {})
          },
          rt.onEvent
        )
        return
      }

      const preStatusRaw = String(update.status ?? '').toLowerCase()
      const preIsTerminal =
        preStatusRaw === 'completed' ||
        preStatusRaw === 'failed' ||
        preStatusRaw === 'error' ||
        preStatusRaw === 'cancelled'

      // Antigravity (`agy acp`) and ACP non-blocking `ask_question` tool calls:
      // Convert structured `questions` into interactive async QuestionPanel blocks instead of
      // leaving a stuck `Run ask_question` spinner and leaking a completion echo into the next turn.
      // These bridges bind interactive calls to elicitation/create or a
      // dedicated RPC. Only a non-blocking tool gets a follow-up question.
      const interactiveBridge = this.kind === 'claude' || this.kind === 'opencode' ||
        this.kind === 'kimi' || this.kind === 'cursor' || this.kind === 'workbuddy'
      if (!interactiveBridge && !childTarget && turn && isAskQuestionToolName(rawToolName ?? rawTitle)) {
        if (rt.handledAskQuestionToolIds.has(toolCallId)) {
          if (preIsTerminal) rt.handledAskQuestionToolIds.delete(toolCallId)
          return
        }
        const isFreshAskQuestion = kind === 'tool_call' || preStatusRaw === 'pending'
        if (isFreshAskQuestion && !preIsTerminal && !turn.declineAllApprovals && !turn.knowledgeExtractionOnly) {
          const structuredQuestions = parseStructuredAskQuestions(rawInput)
          if (structuredQuestions.length > 0) {
            rt.handledAskQuestionToolIds.add(toolCallId)
            const fallbackMarkdown = formatAgyAskQuestionFallbackMarkdown(structuredQuestions)
            if (fallbackMarkdown) {
              ;(turn.pendingAskQuestionFallbackTexts ??= []).push(fallbackMarkdown)
            }
            this.closeActiveThinking(rt)
            turn.activeTextId = null
            const defaultTitle =
              this.kind === 'antigravity' ? tMain('adapter.agy.confirmTitle') : agentName(this.kind)
            structuredQuestions.forEach((q, index) => {
              const questionId = JSON.stringify(['acp_ask_question', toolCallId, index])
              turn.callbacks.onEvent({
                type: 'ask_question_requested',
                sessionId: rt.sessionId,
                messageId: turn.messageId,
                question: {
                  type: 'ask_question',
                  id: index === 0 ? toolCallId : `${toolCallId}-${index}`,
                  asyncItemId: toolCallId,
                  questionId,
                  title: q.header || defaultTitle,
                  ...(!q.header && this.kind === 'antigravity' && { titleNotice: uiFailure('agyConfirm').mainNotice }),
                  question: q.question,
                  options: q.options,
                  allowFreeText: true,
                  ...(q.allowMultiple ? { allowMultiple: true } : {}),
                  status: 'pending'
                }
              })
            })
            return
          }
        }
        // Ignore stale `tool_call_update` (`in_progress` / `completed`) echoes from a previous
        // turn's `ask_question` (including after app restart when `handledAskQuestionToolIds` is empty).
        if (kind === 'tool_call_update' && !turn.startedTools.has(toolCallId)) {
          return
        }
      }

      // Live checklist/step tools (`update_steps`, `TodoWrite`, `SetTodoList`, etc.) -> PlanCard
      const extractedPlanSteps = extractPlanStepsFromToolInput(rawToolName ?? rawTitle, rawInput)
      if (extractedPlanSteps && (childTarget || turn)) {
        emit({
          type: 'plan_updated',
          sessionId: rt.sessionId,
          ...(childTarget ? { messageId: childTarget.messageId, subagentId: childTarget.id } : {}),
          planSteps: extractedPlanSteps
        })
      }
      if (!childTarget && turn) {
        // A late completion of the same quiet call must not interrupt a later answer.
        if (turn.quietToolIds?.has(toolCallId)) return
        const quiet = extractedPlanSteps ? isQuietChecklistOrFocusTool(rawToolName ?? rawTitle)
          : normalizeAcpToolKey(rawToolName ?? rawTitle) === 'updatefocus'
        if (quiet) {
          ;(turn.quietToolIds ??= new Set()).add(toolCallId)
          this.closeActiveThinking(rt)
          turn.activeTextId = null
          turn.quietToolAfterText = true
          return
        }
      }

      if (childTarget) {
        this.closeSubagentActiveThinking(rt, childTarget)
        childTarget.activeTextId = null
      } else if (turn) {
        this.closeActiveThinking(rt)
        turn.activeTextId = null
      } else {
        return
      }

      const startedTools = childTarget ? childTarget.startedTools : turn!.startedTools
      const subagentEventFields = childTarget ? { subagentId: childTarget.id } : {}
      const effectiveMessageId = targetMessageId!

      const kiroTool = this.kind === 'kiro' ? kiroMcpTitle(updateMeta) : undefined
      const mcpIdentity =
        extractAgyMcpToolIdentity(rawToolName ?? rawTitle, rawInput) ??
        (rawToolName && rawTitle && rawTitle !== rawToolName
          ? extractAgyMcpToolIdentity(rawTitle, rawInput)
          : null) ??
        (kiroTool ? extractAgyMcpToolIdentity(kiroTool, rawInput) : null)
      const { title, titleNotice } = (kiroTool && { title: kiroTool, titleNotice: undefined }) ||
        (mcpIdentity ? formatAgyMcpIdentityHeading(mcpIdentity, rawInput) : null) ||
        agyToolHeading(rawTitle ?? rawToolName, rawKind, rawInput)
      const resolvedToolName =
        mcpIdentity?.canonicalName ||
        rawToolName ||
        (rawKind && rawKind !== 'other' ? rawKind : undefined) ||
        rawTitle ||
        rawKind ||
        'tool'
      const trustedMcpMeta = !mcpIdentity
        ? extractTrustedAcpToolMeta(update, { meta: updateMeta, agentKind: this.kind })
        : null
      const resolvedMcpServer =
        mcpIdentity?.serverName ??
        (!trustedMcpMeta?.invalid && trustedMcpMeta?.serverName
          ? trustedMcpMeta.serverName.toLowerCase()
          : undefined)
      const resolvedMcpToolName =
        mcpIdentity?.toolName ??
        (!trustedMcpMeta?.invalid && trustedMcpMeta?.serverName && trustedMcpMeta?.toolName
          ? trustedMcpMeta.toolName.toLowerCase()
          : undefined)
      const resolvedKind = mcpIdentity || kiroTool || resolvedMcpServer ? 'mcp' : acpToolKind(this.kind, rawKind, rawToolName, rawInput)

      if (!startedTools.has(toolCallId)) {
        const command = mcpIdentity
          ? undefined
          : readFirstString(rawInput, ['CommandLine', 'command_line', 'command'])
        const inputText = command ? redactSecretsInText(command) :
          rawInput && Object.keys(rawInput).length > 0 ? structured(rawInput) : undefined
        startedTools.set(toolCallId, {
          name: resolvedToolName,
          title,
          output: '',
          kind: resolvedKind,
          mcpServer: resolvedMcpServer,
          toolName: resolvedMcpToolName,
          input: rawInput
        })
        emit({
          type: 'tool_call_started',
          sessionId: rt.sessionId,
          messageId: effectiveMessageId,
          ...subagentEventFields,
          blockId: toolCallId,
          name: resolvedToolName,
          title,
          ...(titleNotice && { titleNotice }),
          kind: resolvedKind,
          ...(resolvedMcpServer ? { mcpServer: resolvedMcpServer } : {}),
          ...(resolvedMcpToolName ? { toolName: resolvedMcpToolName } : {}),
          input: inputText
        })
      }

      const tool = startedTools.get(toolCallId)!
      if (rawInput) tool.input = rawInput
      if (resolvedKind && (!tool.kind || tool.kind === 'other')) tool.kind = resolvedKind
      if (resolvedMcpServer && !tool.mcpServer) tool.mcpServer = resolvedMcpServer
      if (resolvedMcpToolName && !tool.toolName) tool.toolName = resolvedMcpToolName
      const contentArr: unknown[] = Array.isArray(update.content) ? [...update.content] : []
      if (Array.isArray(rawOutput?.content)) contentArr.push(...rawOutput.content)
      const buddyResult = buddy ? workBuddyResult(buddy) : undefined
      if (Array.isArray(buddyResult?.result?.content)) contentArr.push(...buddyResult.result.content)
      const copilotExit = this.kind === 'copilot' && Array.isArray(rawOutput?.contents)
        ? rawOutput.contents.find(entry => entry?.type === 'shell_exit')?.exitCode : undefined
      const nativeExit = buddyResult?.exitCode ?? copilotExit
      const exitCode = typeof nativeExit === 'number' && Number.isInteger(nativeExit)
        ? nativeExit : readFirstNumber(rawOutput, ['exitCode', 'exit_code'])
      const initialOutput =
        (this.kind === 'workbuddy' && rawOutput?.type === 'text' ? acpContent(rawOutput).text : undefined) ??
        readFirstString(rawOutput, [
          'combinedOutput',
          'combined_output',
          'stdout',
          'output',
          'content'
        ]) ??
        (typeof update.rawOutput !== 'string' ? undefined : !parsedOutput ? update.rawOutput :
          !Array.isArray(rawOutput?.content) && !rawOutput?.structuredContent ? structured(rawOutput) : undefined)
      const contentTexts: string[] = []
      const isComputerImageTool = isAgyComputerImageTool({
        mcpIdentity,
        rawToolName,
        resolvedToolName: tool.name,
        rawInput
      })
      const statusRaw = preStatusRaw
      const isTerminal = preIsTerminal || !!(tool.status && buddyResult?.app)
      const failed = statusRaw === 'failed' || statusRaw === 'error' || statusRaw === 'cancelled' ||
        tool.status === 'failed' || (exitCode != null && exitCode !== 0) ||
        rawOutput?.isError === true || (this.kind === 'hermes' && rawOutput?.success === false) ||
        (this.kind === 'cursor' && !!(rawOutput?.error || rawOutput?.rejected || rawOutput?.permissionDenied))
      const receive = childTarget ? childTarget.onImage : turn?.callbacks.onImage
      const addResource = (resource: ResponseResource) => {
        const resources = tool.resources ??= []
        if (!resources.some(r => r.uri === resource.uri && r.title === resource.title && r.text === resource.text)) {
          resources.push(resource)
        }
      }
      // Both content and rawOutput.content can carry the same MCP bytes,
      // and later updates can repeat them at another position.
      const receiveToolMedia = (block: Record<string, unknown>) => {
        if (isComputerImageTool || failed) return true
        if (!receive) return false
        const fastKey = buildFastMediaDedupeKey(block)
        if (fastKey && tool.mediaFastKeys?.has(fastKey)) return true
        const digest = createHash('sha256').update(String(block.data ?? block.uri)).digest('hex')
        const id = `${effectiveMessageId}:${toolCallId}:media:${digest}`
        if (tool.mediaIds?.has(id)) {
          if (fastKey) (tool.mediaFastKeys ??= new Set()).add(fastKey)
          return true
        }
        if (!receive(id, block, childTarget?.id, 'tool')) return false
        ;(tool.mediaIds ??= new Set()).add(id)
        if (fastKey) (tool.mediaFastKeys ??= new Set()).add(fastKey)
        return true
      }

      for (const item of contentArr) {
        if (!item || typeof item !== 'object') {
          if (typeof item === 'string') contentTexts.push(item)
          continue
        }
        const block = item as Record<string, unknown>
        if (block.type === 'diff') {
          let filePath = readFirstString(block, ['path', 'filePath', 'TargetFile'])
          if (this.kind === 'kiro' && filePath?.startsWith('file:')) {
            try { filePath = fileURLToPath(filePath) } catch { continue }
          }
          if (filePath) {
            let diff = typeof block.diff === 'string' ? block.diff : undefined
            let additions = 0
            let deletions = 0
            if (diff) {
              const counts = countDiffLines(diff)
              additions = counts.additions
              deletions = counts.deletions
            } else {
              const built = textDelta(
                typeof block.oldText === 'string' ? block.oldText : '',
                typeof block.newText === 'string' ? block.newText : ''
              )
              diff = built.diff
              additions = built.additions
              deletions = built.deletions
            }
            const change: FileChangeRecord = {
              path: filePath,
              kind: block.newText === null ? 'deleted' : typeof block.oldText === 'string' || block.diff ? 'modified' : 'added',
              diff,
              additions,
              deletions,
              source: 'agent',
              updatedAt: new Date().toISOString()
            }
            emit({
              type: 'file_changed',
              sessionId: rt.sessionId,
              messageId: effectiveMessageId,
              ...subagentEventFields,
              blockId: `${toolCallId}:${filePath}`,
              change
            })
          }
        } else {
          const content = acpContent(block, receiveToolMedia)
          if (content.text && (!parsedOutput || content.text !== update.rawOutput)) contentTexts.push(content.text)
          if (content.resource) addResource(content.resource)
        }
      }

      const failureReason = this.kind === 'kiro' && failed ? parseNestedArgsObject(updateMeta?.kiro)?.failureReason : undefined
      const combined = mergeAgyToolOutputText(initialOutput, contentTexts)
      let incrementalDelta = ''
      let extractedOutput: string | undefined
      if (combined) {
        const redactor = (tool.redactor ??= new IncrementalTextRedactor())
        const res = redactor.update(combined)
        extractedOutput = res.output || undefined
        incrementalDelta = res.delta
      } else if (failureReason === 'cancelled') {
        extractedOutput = t('common.cancelled')
      } else if (failureReason === 'denied') {
        extractedOutput = tMain('adapter.approval.deny')
      }
      if (buddyResult?.app) {
        tool.kind = 'mcp'
        addResource(buddyResult.app)
      }
      if (buddyResult?.progress && !isTerminal && !tool.status) {
        emit({ type: 'tool_call_delta', sessionId: rt.sessionId, messageId: effectiveMessageId,
          ...subagentEventFields, blockId: toolCallId, delta: buddyResult.progress + '\n' })
      }
      tool.structuredOutput = acpStructuredOutput(buddyResult?.result ?? rawOutput, !!extractedOutput) ?? tool.structuredOutput

      // Secondary claude-agent-acp & ACP v1 (agy 1.5.27) compatibility:
      // initialize/update native subagent from Task/Agent, invoke_subagent, or explicit child session metadata
      if (turn && !turn.declineAllApprovals && !turn.knowledgeExtractionOnly) {
        const claudeMeta =
          updateMeta?.claudeCode && typeof updateMeta.claudeCode === 'object' && !Array.isArray(updateMeta.claudeCode)
            ? (updateMeta.claudeCode as Record<string, unknown>)
            : undefined
        const subagentMeta =
          updateMeta?.subagent && typeof updateMeta.subagent === 'object' && !Array.isArray(updateMeta.subagent)
            ? (updateMeta.subagent as Record<string, unknown>)
            : undefined
        const claudeToolName = readFirstString(claudeMeta, ['toolName', 'tool_name'])
        const isClaudeSubagentSpawn =
          claudeMeta?.subagent === true ||
          /^(?:task|agent)$/i.test(claudeToolName ?? '') ||
          (this.kind === 'claude' &&
            /^(?:task|agent)$/i.test(rawToolName ?? rawTitle ?? '') &&
            Boolean(readFirstString(rawInput, ['prompt', 'subagent_type', 'subagentType'])))
        const normalizedNameOrTitle = (rawToolName ?? rawTitle ?? '').replace(/^Run\s+/i, '').trim()
        const isAgySubagentSpawn =
          !mcpIdentity &&
          !isSubagentMcpToolName(normalizedNameOrTitle) &&
          (/^(?:invoke_subagent|run_subagent|browser_subagent|invoke\s+subagent)$/i.test(normalizedNameOrTitle) ||
            updateMeta?.subagent === true ||
            Boolean(subagentMeta))
        const rawChildSessionRef =
          !mcpIdentity && !isSubagentMcpToolName(normalizedNameOrTitle)
            ? this.extractReferencedChildSessionId(
                updateMeta,
                rawInput,
                rawOutput,
                isAgySubagentSpawn || isClaudeSubagentSpawn
              )
            : null
        const parentAcpId = turn.acpSessionId ?? rt.acpSessionId
        const isAbandonedChildRef = Boolean(rawChildSessionRef && rt.abandonedForkIds.has(rawChildSessionRef))
        const validChildSessionRef =
          rawChildSessionRef &&
          !isAbandonedChildRef &&
          rawChildSessionRef !== parentAcpId
            ? rawChildSessionRef
            : null
        const existingByTool = this.resolveSubagent(rt, toolCallId)
        const existingByRef = validChildSessionRef ? this.resolveSubagent(rt, validChildSessionRef) : null
        const isNonChildOutputRef = Boolean(!childTarget && validChildSessionRef && !isAbandonedChildRef)

        if (
          !isAbandonedChildRef &&
          (isClaudeSubagentSpawn || isAgySubagentSpawn || existingByTool || isNonChildOutputRef)
        ) {
          const canonicalId = existingByTool?.id ?? existingByRef?.id ?? validChildSessionRef ?? toolCallId
          const subStatus = isTerminal
            ? failed
              ? (statusRaw === 'cancelled' ? 'cancelled' : 'errored')
              : 'completed'
            : (statusRaw || 'running')
          const spawnTitle =
            readFirstString(rawInput, [
              'description',
              'title',
              'name',
              'Name',
              'TaskName',
              'task_name',
              'taskName',
              'intention'
            ]) ??
            readFirstString(subagentMeta, ['title', 'name']) ??
            rawTitle ??
            title
          const spawnPrompt =
            readFirstString(rawInput, ['prompt', 'Prompt', 'Task', 'task', 'instructions', 'intention']) ??
            readFirstString(subagentMeta, ['description', 'prompt'])
          const spawnRole =
            readFirstString(rawInput, [
              'subagent_type',
              'subagentType',
              'type_name',
              'typeName',
              'SubagentType',
              'role',
              'agent_type',
              'agentType'
            ]) ?? readFirstString(subagentMeta, ['role', 'type', 'typeName'])
          const spawnModel =
            readFirstString(rawInput, ['model', 'Model']) ?? readFirstString(subagentMeta, ['model'])
          const spawnCwd =
            readFirstString(rawInput, ['cwd', 'working_directory', 'workingDirectory']) ??
            readFirstString(subagentMeta, ['cwd'])
          const isSynthetic = existingByTool
            ? existingByTool.synthetic
            : validChildSessionRef
              ? canonicalId !== validChildSessionRef
              : true
          const registered = this.registerOrUpdateSubagent(rt, turn, {
            id: canonicalId,
            ...(childTarget && childTarget.id !== canonicalId ? { parentSubagentId: childTarget.id } : {}),
            ...(spawnTitle ? { title: spawnTitle } : {}),
            ...(spawnPrompt ? { description: spawnPrompt } : {}),
            ...(spawnRole ? { role: spawnRole } : {}),
            ...(spawnModel ? { model: spawnModel } : {}),
            ...(spawnCwd ? { cwd: spawnCwd } : {}),
            status: subStatus,
            ...(isTerminal && !failed && extractedOutput ? { message: extractedOutput } : {}),
            ...(isTerminal && failed ? { error: extractedOutput || statusRaw || 'failed' } : {}),
            synthetic: isSynthetic,
            ...(validChildSessionRef ? { realSessionId: validChildSessionRef } : {})
          })
          if (registered) {
            if (toolCallId && toolCallId !== registered.id) {
              this.registerSubagentAlias(rt, toolCallId, registered.id)
            }
            if (validChildSessionRef && validChildSessionRef !== registered.id) {
              this.registerSubagentAlias(rt, validChildSessionRef, registered.id)
            }
          }
        }
      }

      if (isTerminal) {
        tool.status = failed ? 'failed' : 'completed'
        const trackedOutput = !preIsTerminal ? undefined : (tool.redactor?.output || tool.output || undefined)
        tool.redactor = undefined
        if (!failed && this.kind === 'cursor' && tool.kind === 'video_generation' && typeof rawOutput?.filePath === 'string') {
          receiveToolMedia(nativeMediaLink(rawOutput.filePath, rt.cwd))
        }
        if (!failed && this.kind === 'hermes' && rawOutput) {
          const sources = hermesSources(rawOutput)
          if (sources.length) {
            tool.kind = 'webSearch'
            sources.forEach(addResource)
          }
          if (rawOutput.success === true && typeof rawOutput.image === 'string') {
            tool.kind = 'image_generation'
            const image = nativeMediaLink(rawOutput.image, rt.cwd)
            const result = acpContent({ ...image, mimeType: 'image/*' }, receiveToolMedia)
            if (result.resource) addResource(result.resource)
          }
          if (rawOutput.success === true && typeof rawOutput.voice_compatible === 'boolean' && typeof rawOutput.file_path === 'string') {
            tool.kind = 'audio_generation'
            receiveToolMedia(nativeMediaLink(rawOutput.file_path, rt.cwd))
          }
          if (turn && turn.messageId === effectiveMessageId) {
            for (const result of hermesDelegations(tool.input, rawOutput)) {
              tool.kind = 'subagent_collab'
              const { index, calls, ...patch } = result
              const child = this.registerOrUpdateSubagent(rt, turn, {
                id: `${toolCallId}:task:${index}`, parentSubagentId: childTarget?.id, synthetic: true, ...patch
              })
              if (!child) continue
              calls.forEach((call, i) => {
                const target = { sessionId: rt.sessionId, messageId: effectiveMessageId, subagentId: child.id, blockId: `${child.id}:tool:${i}` }
                emit({ type: 'tool_call_started', ...target, name: call.name, title: call.name })
                emit({ type: 'tool_call_completed', ...target, status: call.failed ? 'failed' : 'completed' })
              })
            }
          }
        }
        emit({
          type: 'tool_call_completed',
          sessionId: rt.sessionId,
          messageId: effectiveMessageId,
          ...subagentEventFields,
          blockId: toolCallId,
          status: tool.status,
          kind: tool.kind,
          ...(tool.mcpServer ? { mcpServer: tool.mcpServer } : {}),
          ...(tool.toolName ? { toolName: tool.toolName } : {}),
          structuredOutput: tool.structuredOutput,
          resources: tool.resources,
          durationMs: readFirstNumber(rawOutput, ['durationMs']),
          output: extractedOutput || trackedOutput,
          exitCode
        })
      } else if (extractedOutput) {
        const tracked = startedTools.get(toolCallId)
        if (tracked) {
          let delta = ''
          if (combined) {
            delta = incrementalDelta
            tracked.output = extractedOutput
          } else if (extractedOutput !== tracked.output) {
            delta = extractedOutput.startsWith(tracked.output)
              ? extractedOutput.slice(tracked.output.length)
              : extractedOutput
            tracked.output = extractedOutput
          }
          if (delta) {
            emit({
              type: 'tool_call_delta',
              sessionId: rt.sessionId,
              messageId: effectiveMessageId,
              ...subagentEventFields,
              blockId: toolCallId,
              delta
            })
          }
        }
      }
    }
  }

  private askQuestion(
    rt: AcpSessionRuntime,
    title: string,
    question: string,
    options: AskQuestionOption[],
    childTarget?: AcpSubagentState | null,
    config?: { allowMultiple?: boolean; allowFreeText?: boolean; titleNotice?: string; summaryNotice?: string }
  ): Promise<AcpQuestionResponse> {
    if (childTarget?.status.toLowerCase() === 'cancelled') {
      return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    }
    const messageId = childTarget ? childTarget.messageId : rt.activeTurn?.messageId
    if (!messageId) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    const questionId = randomUUID()
    if (childTarget) {
      this.closeSubagentActiveThinking(rt, childTarget)
    } else {
      this.closeActiveThinking(rt)
    }
    const subagentFields = childTarget
      ? {
          subagentId: childTarget.id,
          ...(childTarget.title ? { subagentTitle: childTarget.title } : {})
        }
      : {}
    const allowMultiple = Boolean(config?.allowMultiple)
    const allowFreeText = Boolean(config?.allowFreeText)
    return new Promise(resolve => {
      rt.pendingQuestions.set(questionId, {
        questionId,
        subagentId: childTarget?.id,
        options,
        allowMultiple,
        allowFreeText,
        resolve
      })
      emit({
        type: 'ask_question_requested',
        sessionId: rt.sessionId,
        messageId,
        ...subagentFields,
        question: {
          type: 'ask_question',
          id: `ask-${questionId}`,
          questionId,
          ...subagentFields,
          title,
          ...(config?.titleNotice && { titleNotice: config.titleNotice }),
          question,
          ...(config?.summaryNotice && { summaryNotice: config.summaryNotice }),
          options,
          allowFreeText,
          ...(allowMultiple ? { allowMultiple: true } : {}),
          status: 'pending'
        }
      })
    })
  }

  private async handleCursorQuestions(
    rt: AcpSessionRuntime,
    params: Record<string, unknown>,
    childTarget?: AcpSubagentState | null
  ) {
    const questions = params.questions as Array<{
      id: string
      prompt: string
      allowMultiple?: boolean
      options: { id: string; label: string }[]
    }>
    const title = readFirstString(params, ['title']) || agentName('cursor')
    const answers = []
    for (const question of questions) {
      const options = question.options.map(({ id, label }) => ({ optionId: id, label }))
      const { outcome } = await this.askQuestion(rt, title, question.prompt, options, childTarget, {
        allowMultiple: Boolean(question.allowMultiple)
      })
      if (outcome.outcome === 'cancelled') return { outcome }
      const selectedOptionIds = outcome.optionIds?.length
        ? outcome.optionIds
        : outcome.optionId
          ? [outcome.optionId]
          : []
      answers.push({ questionId: question.id, selectedOptionIds })
    }
    return { outcome: { outcome: 'answered', answers } }
  }

  private async handleWorkBuddyQuestions(
    rt: AcpSessionRuntime, params: Record<string, unknown>, child: AcpSubagentState | null
  ) {
    const schema = parseNestedArgsObject(params.schema)
    const questions = parseStructuredAskQuestions(schema)
    if (params.inputType !== 'question' || !Array.isArray(schema?.questions) ||
        !questions.length || schema.questions.length !== questions.length) return { outcome: 'cancelled' }
    const answers: Record<string, string | string[]> = Object.create(null)
    for (const [i, question] of questions.entries()) {
      const id = readFirstString(schema.questions[i], ['id'])
      if (!id || Object.hasOwn(answers, id)) return { outcome: 'cancelled' }
      const { outcome } = await this.askQuestion(rt, question.header || agentName('workbuddy'),
        question.question, question.options, child, { allowMultiple: question.allowMultiple, allowFreeText: true })
      if (outcome.outcome !== 'selected') return { outcome: 'cancelled' }
      const values = question.options.filter(option => outcome.optionIds?.includes(option.optionId)).map(option => option.label)
      if (outcome.freeText) values.push(outcome.freeText)
      if (!values.length) return { outcome: 'cancelled' }
      answers[id] = question.allowMultiple ? values : values[0]!
    }
    return { outcome: 'submitted', answers }
  }

  private async handleServerRequest(
    rt: AcpSessionRuntime,
    req: AcpMessage
  ): Promise<unknown> {
    const p = (req.params ?? {}) as Record<string, unknown>
    const reqSessionId =
      typeof p.sessionId === 'string' && p.sessionId.trim() ? p.sessionId.trim() : null
    const rawToolCall =
      p.toolCall && typeof p.toolCall === 'object' && !Array.isArray(p.toolCall)
        ? (p.toolCall as Record<string, unknown>)
        : undefined
    const reqMeta =
      p._meta && typeof p._meta === 'object' && !Array.isArray(p._meta)
        ? (p._meta as Record<string, unknown>)
        : undefined
    const toolCallMeta =
      rawToolCall?._meta && typeof rawToolCall._meta === 'object' && !Array.isArray(rawToolCall._meta)
        ? (rawToolCall._meta as Record<string, unknown>)
        : undefined
    const buddyQuestion = this.kind === 'workbuddy' && req.method === '_codebuddy.ai/question'
    const projectedCall = this.kind === 'opencode' ? readFirstString(rawToolCall ?? p, ['toolCallId']) : undefined
    const projectedChild = projectedCall && [...rt.subagents.keys()].find(id => projectedCall.startsWith(id + ':'))
    const metaChildId = (this.kind === 'workbuddy' ? workBuddyMember(toolCallMeta) ?? workBuddyMember(reqMeta) : undefined) ??
      this.extractChildRefFromMeta(toolCallMeta) ?? this.extractChildRefFromMeta(reqMeta) ?? projectedChild
    const form = req.method === 'elicitation/create'
    const cursorRequest = this.kind === 'cursor' && (req.method === 'cursor/ask_question' ||
      req.method === 'cursor/create_plan' || req.method === 'cursor/task' ||
      req.method === 'cursor/update_todos' || req.method === 'cursor/generate_image')
    const cancelled = form ? { action: 'cancel' } : buddyQuestion ? { outcome: 'cancelled' } : { outcome: { outcome: 'cancelled' } }

    if ((form || buddyQuestion) && (rt.employeeLocalOnly || rt.activeTurn?.declineAllApprovals ||
        rt.activeTurn?.knowledgeExtractionOnly || !reqSessionId || rt.abandonedForkIds.has(reqSessionId))) {
      return cancelled
    }

    // Cursor can deliver the completed image as an RPC receipt. This is not a permission request.
    if (cursorRequest && req.method === 'cursor/generate_image' && rt.activeTurn?.meetingImages &&
        !metaChildId && (!reqSessionId || reqSessionId === rt.activeTurn.acpSessionId)) {
      this.cursorReceipt(rt, req.method, p)
      return {}
    }
    // Private office actions are scoped to this parent prompt.
    const actions = rt.activeTurn?.officeActions
    if (actions && !rt.activeTurn?.promptTracker?.isAborted() && rt.employeeLocalOnly && req.method === 'session/request_permission' &&
        reqSessionId && reqSessionId === rt.activeTurn?.acpSessionId && !metaChildId && rawToolCall &&
        isOfficeTurnCall(actions.tools, rawToolCall, toolCallMeta, false, reqMeta, this.kind)) {
      const options = Array.isArray(p.options) ? p.options : []
      const once = options.find(option => option?.kind === 'allow_once')
      const id = once?.optionId
      if (typeof id === 'string' && id.trim() && id !== 'allow_always' && id !== 'acceptForSession' &&
          id !== 'deny' && options.filter(option => option?.optionId === id).length === 1) {
        const callId = readFirstString(rawToolCall, ['toolCallId'])
        if (callId) actions.calls.add(callId)
        return { outcome: { outcome: 'selected', optionId: id } }
      }
      return cancelled
    }
    if (rt.activeTurn?.declineAllApprovals || rt.employeeLocalOnly) return cancelled

    // 2. Pre-compact warm knowledge extraction guard (Option A) MUST run BEFORE child routing:
    //    ONLY allow safe non-destructive `iipark-memory` / `iipark-skill` calls on the parent session.
    //    Silently cancel child sessions, `iipark-subagent`, `iipark-board`, `iipark-workbench`,
    //    `iipark-browser`, destructive actions, and interactive questions.
    if (rt.activeTurn?.knowledgeExtractionOnly) {
      const matchesParent =
        !reqSessionId ||
        !rt.activeTurn.acpSessionId ||
        reqSessionId === rt.activeTurn.acpSessionId
      if (!matchesParent || metaChildId || req.method !== 'session/request_permission') {
        return { outcome: { outcome: 'cancelled' } }
      }
      const toolCall = (p.toolCall ?? {}) as Record<string, unknown>
      const rawOptions = Array.isArray(p.options)
        ? (p.options as Array<{ optionId?: string; name?: string; description?: string; kind?: string }>)
        : []
      if (
        rt.hasKnowledgeMcp &&
        isSafeAutoApproveIIParkKnowledgeToolCall(toolCall, { preCompactOnly: true })
      ) {
        const allow =
          rawOptions.find((o) => o.kind === 'allow_once') ??
          rawOptions.find((o) => o.kind === 'allow_always')
        return {
          outcome: {
            outcome: 'selected',
            optionId: allow?.optionId ? String(allow.optionId) : 'allow_once'
          }
        }
      }
      return { outcome: { outcome: 'cancelled' } }
    }

    // 3. Resolve parent vs explicitly registered child subagent; hard-deny abandoned forks & unknown sessions.
    const isParentSession = Boolean(
      rt.activeTurn && (!reqSessionId || !rt.activeTurn.acpSessionId || reqSessionId === rt.activeTurn.acpSessionId)
    )
    const isPostTurnParentSession = Boolean(
      !rt.activeTurn &&
        reqSessionId &&
        rt.acpSessionId &&
        reqSessionId === rt.acpSessionId &&
        !rt.abandonedForkIds.has(reqSessionId)
    )
    let childTarget: AcpSubagentState | null = null
    if (!isParentSession && !isPostTurnParentSession) {
      if (reqSessionId && !rt.abandonedForkIds.has(reqSessionId)) {
        childTarget = this.resolveSubagent(rt, reqSessionId)
      }
    } else if (metaChildId) {
      const parentAcpId = rt.activeTurn?.acpSessionId ?? rt.acpSessionId
      if (metaChildId !== parentAcpId) {
        if (rt.abandonedForkIds.has(metaChildId)) {
          return cancelled
        }
        childTarget = this.resolveSubagent(rt, metaChildId)
        if (
          !childTarget &&
          isParentSession &&
          rt.activeTurn &&
          !rt.activeTurn.declineAllApprovals &&
          !rt.activeTurn.knowledgeExtractionOnly
        ) {
          childTarget = this.registerOrUpdateSubagent(rt, rt.activeTurn, {
            id: metaChildId,
            status: 'running',
            synthetic: true
          })
        }
      }
    }
    if (!isParentSession && !childTarget) {
      return cancelled
    }
    if (childTarget) {
      rt.lastUsedAt = Date.now()
      if (childTarget.status.toLowerCase() === 'cancelled') {
        return cancelled
      }
    }
    if (buddyQuestion) return this.handleWorkBuddyQuestions(rt, p, childTarget)

    if (form) {
      // ACP v1 Claude, Kimi and OpenCode send a single form for all questions.
      // It is an owner interaction, including in full-auto. No URL elicitation.
      const fields = p.mode === 'form' ? codexFormFields(p.requestedSchema) : null
      const messageId = childTarget?.messageId ?? rt.activeTurn?.messageId
      if (!fields || !messageId) return { action: 'decline' }
      const approvalId = randomUUID()
      const options: ApprovalOption[] = [
        { optionId: 'allow_once', kind: 'allow_once', ...promptLabel('submit') },
        { optionId: 'reject_once', kind: 'reject_once', ...promptLabel('deny') }
      ]
      const subagentId = childTarget?.id
      if (childTarget) this.closeSubagentActiveThinking(rt, childTarget)
      else this.closeActiveThinking(rt)
      return new Promise(resolve => {
        markHumanOnlyApproval(approvalId, 'interactive_form')
        rt.pendingApprovals.set(approvalId, {
          approvalId, fields, options, subagentId,
          resolve: value => {
            clearHumanOnlyApproval(approvalId)
            resolve(value && typeof value === 'object' && 'action' in value ? value : { action: 'cancel' })
          }
        })
        const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
        emit({
          type: 'approval_requested', sessionId: rt.sessionId, messageId, subagentId,
          approval: {
            type: 'approval', id: `approval-${approvalId}`, approvalId, subagentId,
            title: agentName(this.kind), summary: readFirstString(p, ['message']) ?? '',
            status: 'pending', options, form: { fields }
          }
        })
      })
    }

    if (this.kind === 'cursor') {
      switch (req.method) {
        case 'cursor/ask_question':
          return this.handleCursorQuestions(rt, p, childTarget)
        case 'cursor/create_plan': {
          const plan = readFirstString(p, ['plan', 'overview'])
          const messageId = childTarget ? childTarget.messageId : rt.activeTurn?.messageId
          if (!plan || !messageId) return { outcome: { outcome: 'cancelled' } }
          this.cursorSteps(rt, p, childTarget)
          if (childTarget) {
            this.closeSubagentActiveThinking(rt, childTarget)
            childTarget.activeTextId = null
          } else if (rt.activeTurn) {
            this.closeActiveThinking(rt)
            rt.activeTurn.activeTextId = null
          }
          const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
          emit({
            type: 'text_delta',
            sessionId: rt.sessionId,
            messageId,
            ...(childTarget ? { subagentId: childTarget.id } : {}),
            blockId: `text-${randomUUID()}`,
            plan: true,
            delta: plan
          })
          // Acknowledge delivery so Cursor can save the plan. Execution is a separate turn.
          return { outcome: { outcome: 'accepted' } }
        }
        case 'cursor/task':
        case 'cursor/update_todos':
        case 'cursor/generate_image':
          this.cursorReceipt(rt, req.method, p, childTarget)
          return {}
      }
    }

    if (req.method !== 'session/request_permission') {
      return { outcome: { outcome: 'cancelled' } }
    }

    const toolCall = (p.toolCall ?? {}) as Record<string, unknown>
    const toolCallId = String(toolCall.toolCallId ?? '')
    const buddyMeta = this.kind === 'workbuddy' ? toolCallMeta : undefined
    const plan = readFirstString(buddyMeta, ['codebuddy.ai/plan'])
    const planPath = readFirstString(buddyMeta, ['codebuddy.ai/planFilePath'])
    const kiroMeta = this.kind === 'kiro' ? parseNestedArgsObject(reqMeta?.kiro) : undefined
    const kiroConsent = parseNestedArgsObject(kiroMeta?.consent)
    const kiroTool = this.kind === 'kiro' ? kiroMcpTitle(reqMeta) : undefined
    const trustedMcpMeta = extractTrustedAcpToolMeta(toolCall, {
      meta: toolCallMeta,
      fallbackMeta: reqMeta,
      agentKind: this.kind
    })
    const permToolNameCandidates: string[] = []
    if (trustedMcpMeta.toolName) permToolNameCandidates.push(trustedMcpMeta.toolName)
    if (this.kind === 'claude') {
      for (const candidateMeta of [toolCallMeta, parseNestedArgsObject(toolCall._meta), reqMeta]) {
        const claudeMeta = parseNestedArgsObject(candidateMeta?.claudeCode)
        for (const key of ['toolName', 'tool_name'] as const) {
          const val = claudeMeta?.[key]
          if (typeof val === 'string' && val.trim()) permToolNameCandidates.push(val.trim())
        }
      }
    }
    for (const key of ['name', 'toolName', 'tool', 'title'] as const) {
      const val = toolCall[key]
      if (typeof val === 'string' && val.trim()) permToolNameCandidates.push(val.trim())
    }
    const permToolKind = typeof toolCall.kind === 'string' ? toolCall.kind : undefined
    const permRawInput = parseNestedArgsObject(toolCall.rawInput ?? toolCall.args ?? toolCall.input)
    let rawOptions = Array.isArray(p.options)
      ? (p.options as Array<{ optionId?: string; name?: string; description?: string; kind?: string }>)
      : []
    if (this.kind === 'kiro') {
      // A persistent Kiro rule requires a separate scope and resource
      // pattern. Never invent one from a one-time permission decision.
      rawOptions = rawOptions.filter(o => (o.kind === 'allow_once' || o.kind === 'reject_once') &&
        typeof o.optionId === 'string' && o.optionId.trim())
      if (!rawOptions.length) return { outcome: { outcome: 'cancelled' } }
    }
    const trimmedToolCallId = toolCallId.trim()
    const isAskQuestionPermission =
      trimmedToolCallId.startsWith('interaction_') ||
      permToolNameCandidates.some((candidate) => isAskQuestionToolName(candidate))
    const isPlanExitPermission =
      Boolean(plan || planPath) ||
      isPlanExitToolName(undefined, permToolKind) ||
      permToolNameCandidates.some((candidate) => isPlanExitToolName(candidate, permToolKind))

    // Interactive user questions (`interaction_*`, Claude `AskUserQuestion`, ACP `ask_user`/`ask_question`):
    // NEVER auto-approve even in full_auto!
    if (isAskQuestionPermission) {
      const hasCustomAnswerOptions =
        trimmedToolCallId.startsWith('interaction_') ||
        rawOptions.some((o) => !o.kind || !isGenericPermissionOptionLabel(o.name))
      if (hasCustomAnswerOptions && rawOptions.length > 0) {
        const qOptions: AskQuestionOption[] = rawOptions.map((o, idx) => ({
          optionId: String(o.optionId ?? `opt-${idx + 1}`),
          ...(o.name?.trim() ? { label: o.name } : promptLabel('numberedOption', idx + 1)),
          description: o.description?.trim()
        }))
        const parsedQs = parseStructuredAskQuestions(permRawInput)
        const providedTitle =
          (parsedQs.length === 1 && parsedQs[0]?.header) ||
          (typeof toolCall.title === 'string' && toolCall.title.trim()
            ? toolCall.title.trim()
            : undefined)
        const fallback = !providedTitle && this.kind === 'antigravity' ? uiFailure('agyConfirm') : undefined
        const title = providedTitle || fallback?.error || agentName(this.kind)
        // request_permission returns one optionId for the entire prompt.
        // Native multi-field answers travel over elicitation/create instead.
        const questionText =
          parsedQs.map(q => q.question).join('\n\n') ||
          readFirstString(permRawInput, ['question', 'Question', 'prompt', 'message']) ||
          (Array.isArray(toolCall.content) ? extractTextFromMcpContentArray(toolCall.content) : undefined)
        const response = await this.askQuestion(rt, title, questionText || title, qOptions, childTarget,
          fallback ? { titleNotice: fallback.mainNotice, ...(!questionText && { summaryNotice: fallback.mainNotice }) } : undefined)
        return response.outcome.outcome === 'selected'
          ? { outcome: { outcome: 'selected', optionId: response.outcome.optionId } }
          : { outcome: { outcome: 'cancelled' } }
      }
    }

    const options: ApprovalOption[] =
      rawOptions.length > 0
        ? rawOptions.map((o, idx) => {
            const k = String(o.kind ?? '')
            const kind: ApprovalOption['kind'] =
              k === 'allow_always' || k === 'allow_once' || k === 'reject_once' || k === 'reject_always'
                ? k
                : idx === 0
                  ? 'allow_once'
                  : 'reject_once'
            const copy = o.name?.trim() ? { label: o.name }
              : promptLabel(kind === 'allow_once' ? 'allowOnce' : kind === 'allow_always'
                ? 'allowSession' : kind === 'reject_always' ? 'denyAlways' : 'deny')
            return { optionId: String(o.optionId ?? kind), kind, ...copy }
          })
        : [
            { optionId: 'allow_once', ...promptLabel('allowOnce'), kind: 'allow_once' },
            {
              optionId: 'allow_always',
              ...promptLabel('allowSession'),
              kind: 'allow_always'
            },
            { optionId: 'reject_once', ...promptLabel('deny'), kind: 'reject_once' }
          ]

    // Destructive Option A knowledge calls (action='remove'|'delete') MUST ALWAYS ask the user,
    // even in full_auto mode! Same for plan-exit (`switch_mode` / `ExitPlanMode`) & user questions.
    const isDestructiveKnowledge = isDestructiveIIParkKnowledgeToolCall(toolCall)
    const isComputerCall = isComputerMcpToolCall(toolCall)

    if (rt.permissionMode === 'plan' && isMutatingComputerMcpToolCall(toolCall)) {
      return { outcome: { outcome: 'cancelled' } }
    }

    // In full_auto, or for harmless internal iipark-workbench / iipark-subagent / read-only iipark-computer /
    // non-destructive Option A knowledge MCP calls, silently auto-approve without interrupting the user
    // (prefer allow_once to avoid widening scope).
    if (
      !isDestructiveKnowledge &&
      !isAskQuestionPermission &&
      !isPlanExitPermission &&
      ((rt.permissionMode === 'full_auto' && !isComputerCall) ||
        isSafeAutoApproveWorkbenchMcpToolCall(toolCall) ||
        isSafeAutoApproveSubagentMcpToolCall(toolCall, {
          permissionMode: rt.permissionMode,
          hasSubagentMcp: rt.hasSubagentMcp && (!rt.officeChat || (isParentSession && !childTarget)),
          officeChat: rt.officeChat,
          meta: toolCallMeta,
          fallbackMeta: reqMeta,
          agentKind: this.kind,
          trustedToolName: trustedMcpMeta.toolName ?? undefined,
          trustedServerName: trustedMcpMeta.serverName ?? undefined
        }) ||
        isSafeAutoApproveComputerMcpToolCall(toolCall, {
          permissionMode: rt.permissionMode,
          hasComputerMcp: rt.hasComputerMcp
        }) ||
        (rt.hasKnowledgeMcp &&
          isSafeAutoApproveIIParkKnowledgeToolCall(toolCall, { preCompactOnly: false })))
    ) {
      const allow =
        options.find((o) => o.kind === 'allow_once') ??
        options.find((o) => o.kind === 'allow_always')
      if (allow) {
        return { outcome: { outcome: 'selected', optionId: allow.optionId } }
      }
    }

    const approvalId = randomUUID()
    const rawInput = parseNestedArgsObject(toolCall.rawInput)
    const command = readFirstString(rawInput, ['CommandLine', 'command_line', 'command'])
    const filePath = planPath ?? readFirstString(rawInput, ['TargetFile', 'Path', 'AbsolutePath', 'file_path'])
    const computerTargetSummary = isComputerCall
      ? (() => {
          const nestedArgs = parseNestedArgsObject(
            rawInput?.Arguments ?? rawInput?.arguments ?? rawInput?.args
          )
          const args = nestedArgs ?? rawInput
          if (!args) return undefined
          const parts: string[] = []
          const app = readFirstString(args, ['app'])
          if (app) parts.push(app)
          if (typeof args.elementIndex === 'number') parts.push(`#${args.elementIndex}`)
          else if (typeof args.x === 'number' && typeof args.y === 'number') {
            parts.push(`(${args.x}, ${args.y})`)
          }
          const key = readFirstString(args, ['key', 'action', 'direction'])
          if (key) parts.push(key)
          return parts.length > 0 ? parts.join(' · ') : undefined
        })()
      : undefined
    const providedTitle = typeof toolCall.name === 'string' && extractAgyMcpToolIdentity(toolCall.name, rawInput)
      ? toolCall.name
      : typeof toolCall.title === 'string' && toolCall.title.trim() ? toolCall.title
        : typeof toolCall.name === 'string' && toolCall.name.trim() ? toolCall.name : undefined
    const fallback = !providedTitle && this.kind === 'antigravity' ? uiFailure('agyApprove') : undefined
    const heading = kiroTool != null ? { title: kiroTool } : promptHeading(agyToolHeading(
      providedTitle ?? fallback?.error ?? agentName(this.kind),
      typeof toolCall.kind === 'string' ? toolCall.kind : undefined, rawInput
    ))
    const titleNotice = heading.titleNotice ?? (kiroTool == null && fallback && heading.title === fallback.error
      ? fallback.mainNotice : undefined)
    const detail = plan || readFirstString(kiroConsent, ['triggeringResource', 'resource']) ||
      command || filePath || computerTargetSummary
    const summary = detail || tMain('adapter.approval.defaultSummary')

    const messageId = childTarget ? childTarget.messageId : rt.activeTurn?.messageId
    if (!messageId) {
      return { outcome: { outcome: 'cancelled' } }
    }
    const emit = rt.activeTurn?.callbacks.onEvent ?? rt.onEvent
    const subagentFields = childTarget
      ? {
          subagentId: childTarget.id,
          ...(childTarget.title ? { subagentTitle: childTarget.title } : {})
        }
      : {}

    const humanOnlyReason = isComputerCall
      ? 'computer_use'
      : isDestructiveKnowledge
        ? 'destructive_knowledge'
        : isPlanExitPermission
          ? 'permission_escalation'
          : null

    return new Promise<unknown>((resolve) => {
      if (humanOnlyReason) markHumanOnlyApproval(approvalId, humanOnlyReason)
      rt.pendingApprovals.set(approvalId, {
        approvalId,
        subagentId: childTarget?.id,
        options,
        resolve: (value) => {
          clearHumanOnlyApproval(approvalId)
          resolve(value)
        }
      })
      if (messageId) {
        if (childTarget) {
          this.closeSubagentActiveThinking(rt, childTarget)
        } else {
          this.closeActiveThinking(rt)
        }
        emit({
          type: 'approval_requested',
          sessionId: rt.sessionId,
          messageId,
          ...subagentFields,
          approval: {
            type: 'approval',
            id: `approval-${approvalId}`,
            approvalId,
            ...subagentFields,
            title: heading.title,
            ...(titleNotice && { titleNotice }),
            summary,
            ...(!detail && { summaryNotice: uiFailure('approveSummary').mainNotice }),
            command,
            filePath,
            options,
            status: 'pending'
          }
        })
      }
    })
  }
}

export { AcpAgentAdapter as AgyAcpAdapter }
