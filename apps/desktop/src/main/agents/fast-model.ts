import { EFFORT_ORDER, agentEnabled, defaultModelEffort } from '../../shared/agents.js'
import type {
  AgentKind,
  AgentModelCatalog,
  AiProviderStatus,
  AppSettings,
  ModelOption,
  ReasoningEffort,
  ServiceTier
} from '../../shared/types.js'

export interface FastModelSelection {
  agentType: AgentKind
  modelId: string | null
  reasoningEffort: ReasoningEffort | null
  serviceTier: ServiceTier
}

const EXCLUDED_MODEL_TOKENS = new Set([
  'deprecated', 'retired', 'legacy', 'sunset', 'obsolete',
  'embed', 'embedding', 'embeddings', 'rerank', 'reranker', 'moderation',
  'vision', 'vl', 'image', 'imagen', 'dalle', 'diffusion',
  'audio', 'tts', 'stt', 'whisper', 'transcribe', 'transcription', 'speech', 'voice',
  'realtime', 'live',
  'video', 'sora', 'veo', 'ocr',
  'search'
])

const EXCLUDED_NAME_PHRASE_RE =
  /\b(?:dall[-_\s]?e|image[-_\s]?gen(?:eration)?|vision[-_\s]?only|deep[-_\s]?research|computer[-_\s]?use)\b/i

const EXCLUDED_DESCRIPTION_RE =
  /\b(?:deprecated|retired|sunset|obsolete|vision[- ]only|image[- ]only|audio[- ]only|embedding[- ]only|embeddings?\s+model|image\s+generation|text-to-speech|speech-to-text)\b/i

const HEAVY_MODEL_TOKENS = new Set([
  'opus', 'sonnet', 'pro', 'ultra', 'max', 'neon', 'hydrogen', 'astra'
])

const PREVIEW_MODEL_TOKENS = new Set([
  'preview', 'exp', 'experimental', 'alpha', 'beta'
])

const THINKING_MODEL_TOKENS = new Set([
  'thinking', 'reasoning', 'reasoner'
])

const PRIMARY_FAST_TOKENS = new Set([
  'mini', 'haiku', 'flash', 'carbon',
  'luna', 'sol', 'turbo', 'small', 'fast', 'instant', 'air', 'spark'
])
const ULTRA_LIGHT_FAST_TOKENS = new Set(['nano', 'lite', 'micro'])

const AUTO_ROUTER_MODEL_RE = /^(?:auto|default|router)$/i

type ModelFamily =
  | 'claude'
  | 'gemini'
  | 'openai'
  | 'deepseek'
  | 'qwen'
  | 'kimi'
  | 'glm'
  | 'llama'
  | 'nova'
  | 'mistral'

function stripEffortSuffix(modelId: string): string {
  return modelId.split('|')[0]?.trim() ?? ''
}

function tokenizeModelText(text: string): string[] {
  const splitCamel = text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return splitCamel
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

function vendorPrefix(modelId: string | null | undefined): string | null {
  if (!modelId) return null
  const base = stripEffortSuffix(modelId)
  const slash = base.indexOf('/')
  return slash > 0 ? base.slice(0, slash + 1).toLowerCase() : null
}

function isDisqualifiedFastModel(model: ModelOption): boolean {
  const baseId = stripEffortSuffix(model.id)
  const displayName = model.displayName ?? ''
  if (EXCLUDED_NAME_PHRASE_RE.test(baseId) || EXCLUDED_NAME_PHRASE_RE.test(displayName)) {
    return true
  }
  if (model.description && EXCLUDED_DESCRIPTION_RE.test(model.description)) {
    return true
  }
  const idTokens = tokenizeModelText(baseId)
  const displayTokens = tokenizeModelText(displayName)
  return (
    idTokens.some(token => EXCLUDED_MODEL_TOKENS.has(token)) ||
    displayTokens.some(token => EXCLUDED_MODEL_TOKENS.has(token))
  )
}

/**
 * Returns fast-tier rank for a model:
 * - 2: standard fast tier (mini, haiku, flash, carbon, luna, sol, turbo, small, fast, instant, air, spark) without ultra-light qualifier
 * - 1: ultra-light fast tier (nano, lite, micro — including e.g. flash-lite)
 * - 0: not a recognized fast-tier model
 */
function fastTierRank(model: ModelOption): number {
  if (isDisqualifiedFastModel(model)) return 0
  const idTokens = tokenizeModelText(stripEffortSuffix(model.id))
  // If the ID itself names a heavy flagship tier (e.g. opus-fast, pro-fast, astra), never classify it as a cheap fast tier.
  if (idTokens.some(token => HEAVY_MODEL_TOKENS.has(token))) return 0

  const idHasPrimary = idTokens.some(token => PRIMARY_FAST_TOKENS.has(token))
  const idHasUltraLight = idTokens.some(token => ULTRA_LIGHT_FAST_TOKENS.has(token))
  if (idHasUltraLight) return 1
  if (idHasPrimary) return 2

  const displayTokens = tokenizeModelText(model.displayName ?? '')
  if (displayTokens.some(token => ULTRA_LIGHT_FAST_TOKENS.has(token))) return 1
  if (displayTokens.some(token => PRIMARY_FAST_TOKENS.has(token))) return 2
  return 0
}

function detectModelFamily(id: string | null | undefined, displayName?: string): ModelFamily | null {
  const combined = `${id ? stripEffortSuffix(id) : ''} ${displayName ?? ''}`.trim()
  if (!combined) return null
  const tokens = new Set(tokenizeModelText(combined))
  if (tokens.has('claude') || tokens.has('haiku') || tokens.has('sonnet') || tokens.has('opus')) return 'claude'
  if (tokens.has('gemini') || tokens.has('flash') || tokens.has('neon') || tokens.has('carbon') || tokens.has('hydrogen')) {
    return 'gemini'
  }
  if (
    tokens.has('gpt') ||
    tokens.has('codex') ||
    tokens.has('chatgpt') ||
    tokens.has('o1') ||
    tokens.has('o3') ||
    tokens.has('o4')
  ) {
    return 'openai'
  }
  if (tokens.has('deepseek')) return 'deepseek'
  if (tokens.has('qwen')) return 'qwen'
  if (tokens.has('kimi') || tokens.has('moonshot')) return 'kimi'
  if (tokens.has('glm')) return 'glm'
  if (tokens.has('llama')) return 'llama'
  if (tokens.has('nova')) return 'nova'
  if (tokens.has('mistral') || tokens.has('ministral') || tokens.has('codestral')) return 'mistral'
  return null
}

function defaultFamilyForAgent(agentType: AgentKind): ModelFamily | null {
  switch (agentType) {
    case 'codex': return 'openai'
    case 'claude': return 'claude'
    case 'antigravity': return 'gemini'
    case 'kimi': return 'kimi'
    default: return null
  }
}

interface ParsedModelVersion {
  major: number
  minor: number
  date: number
  isLatest: boolean
}

function parseVersionFromText(text: string): ParsedModelVersion {
  const lower = text.toLowerCase()
  const isLatest = tokenizeModelText(lower).includes('latest')

  const isoDateMatch = lower.match(/(?:^|[^0-9])(20\d{2})-(\d{2})-(\d{2})(?:$|[^0-9])/)
  const compactDateMatch = lower.match(/(?:^|[^0-9])(20\d{6})(?:$|[^0-9])/)
  const monthYearSuffixMatch = lower.match(/(?:^|[^a-z0-9])(0[1-9]|1[0-2])-(20\d{2})$/)
  const yearMonthSuffixMatch = lower.match(/(?:^|[^a-z0-9])(2\d)-(0[1-9]|1[0-2])$/)
  const shortDateSuffixMatch = lower.match(/(?:^|[^a-z0-9])(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)

  const date = isoDateMatch
    ? Number(`${isoDateMatch[1]}${isoDateMatch[2]}${isoDateMatch[3]}`)
    : compactDateMatch
      ? Number(compactDateMatch[1])
      : monthYearSuffixMatch
        ? Number(`${monthYearSuffixMatch[2]}${monthYearSuffixMatch[1]}00`)
        : yearMonthSuffixMatch
          ? Number(`20${yearMonthSuffixMatch[1]}${yearMonthSuffixMatch[2]}00`)
          : shortDateSuffixMatch
            ? Number(`${shortDateSuffixMatch[1]}${shortDateSuffixMatch[2]}`)
            : 0

  // Remove ISO/compact dates, trailing -MM-YYYY / -YY-MM / -MM-DD / -MM-YY date suffixes,
  // parameter sizes (e.g. 120b), and context tags (e.g. 1m, 128k).
  const cleaned = lower
    .replace(/(?:^|[^0-9])20\d{2}-\d{2}-\d{2}(?:$|[^0-9])/g, ' ')
    .replace(/(?:^|[^0-9])20\d{6}(?:$|[^0-9])/g, ' ')
    .replace(/(?:^|[^a-z0-9])(?:0[1-9]|1[0-2])-20\d{2}$/, '')
    .replace(/(?:^|[^a-z0-9])(?:2\d)-(?:0[1-9]|1[0-2])$/, '')
    .replace(/(?:^|[^a-z0-9])(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, '')
    .replace(/(?:^|[^a-z0-9])\d+(?:\.\d+)?[bkm](?:$|[^a-z0-9])/g, ' ')

  const dotted = cleaned.match(/(?:^|[^a-z0-9])[okvr]?(\d{1,2})\.(\d{1,2})(?:$|[^a-z0-9])/)
  if (dotted) {
    return { major: Number(dotted[1]), minor: Number(dotted[2]), date, isLatest }
  }

  const hyphenated = cleaned.match(/(?:^|[^a-z0-9])(\d{1,2})-(\d{1,2})(?:$|[^a-z0-9])/)
  if (hyphenated) {
    return { major: Number(hyphenated[1]), minor: Number(hyphenated[2]), date, isLatest }
  }

  const single = cleaned.match(/(?:^|[^a-z0-9])[okvr]?(\d{1,2})o?(?:$|[^a-z0-9])/)
  if (single) {
    return { major: Number(single[1]), minor: 0, date, isLatest }
  }

  return { major: 0, minor: 0, date, isLatest }
}

function extractModelVersion(model: ModelOption): ParsedModelVersion {
  const fromId = parseVersionFromText(stripEffortSuffix(model.id))
  if (fromId.major > 0 || fromId.minor > 0) return fromId
  const fromDisplay = parseVersionFromText(model.displayName ?? '')
  if (fromDisplay.major > 0 || fromDisplay.minor > 0) {
    return {
      major: fromDisplay.major,
      minor: fromDisplay.minor,
      date: fromId.date || fromDisplay.date,
      isLatest: fromId.isLatest || fromDisplay.isLatest
    }
  }
  return {
    ...fromId,
    isLatest: fromId.isLatest || fromDisplay.isLatest
  }
}

function isStableModel(model: ModelOption): boolean {
  const tokens = tokenizeModelText(`${stripEffortSuffix(model.id)} ${model.displayName ?? ''}`)
  return !tokens.some(token => PREVIEW_MODEL_TOKENS.has(token))
}

function isThinkingModel(model: ModelOption): boolean {
  const tokens = tokenizeModelText(`${stripEffortSuffix(model.id)} ${model.displayName ?? ''}`)
  return tokens.some(token => THINKING_MODEL_TOKENS.has(token))
}

function isAutoOrRouterModel(
  modelId: string | null | undefined,
  model: ModelOption | undefined
): boolean {
  const baseId = modelId ? stripEffortSuffix(modelId).trim() : ''
  if (baseId && AUTO_ROUTER_MODEL_RE.test(baseId)) return true
  const optionId = model?.id ? stripEffortSuffix(model.id).trim() : ''
  if (optionId && AUTO_ROUTER_MODEL_RE.test(optionId)) return true
  return false
}

function findCatalogModel(models: readonly ModelOption[], modelId: string | null): ModelOption | undefined {
  if (!modelId) return undefined
  const exact = models.find(option => option.id === modelId)
  if (exact) return exact
  const base = stripEffortSuffix(modelId)
  if (base && base !== modelId) {
    return models.find(option => option.id === base)
  }
  return undefined
}

function pickCheaperFastModel(
  agentType: AgentKind,
  models: readonly ModelOption[],
  fallbackModelId: string | null,
  fallbackModel: ModelOption | undefined
): ModelOption | undefined {
  if (!models.length) return undefined

  // Keep dynamic router defaults (e.g. Cursor "auto") rather than jumping vendors.
  if (isAutoOrRouterModel(fallbackModelId, fallbackModel)) {
    return undefined
  }

  // If the baseline model is already a valid fast-tier model, keep it rather than switching.
  if (fallbackModel && fastTierRank(fallbackModel) > 0) {
    return fallbackModel
  }

  const requiredPrefix = vendorPrefix(fallbackModelId)
  const targetFamily =
    detectModelFamily(fallbackModelId, fallbackModel?.displayName) ?? defaultFamilyForAgent(agentType)

  // Unknown multi-vendor router baseline (no detected family & no dedicated agent family):
  // keep baseline instead of arbitrarily switching vendors.
  if (!targetFamily) {
    return undefined
  }

  const candidates = models
    .map((model, index) => ({
      model,
      index,
      tier: fastTierRank(model),
      sameFamily: detectModelFamily(model.id, model.displayName) === targetFamily ? 1 : 0,
      nonThinking: isThinkingModel(model) ? 0 : 1,
      stable: isStableModel(model) ? 1 : 0,
      ver: extractModelVersion(model)
    }))
    .filter(item => {
      if (item.tier <= 0) return false
      if (requiredPrefix && vendorPrefix(item.model.id) !== requiredPrefix) return false
      return true
    })

  if (!candidates.length) return undefined

  candidates.sort((a, b) => {
    if (b.sameFamily !== a.sameFamily) return b.sameFamily - a.sameFamily
    if (b.nonThinking !== a.nonThinking) return b.nonThinking - a.nonThinking
    if (b.stable !== a.stable) return b.stable - a.stable

    const aEffectiveMajor = a.ver.major === 0 && a.ver.minor === 0 && a.ver.isLatest ? 999 : a.ver.major
    const bEffectiveMajor = b.ver.major === 0 && b.ver.minor === 0 && b.ver.isLatest ? 999 : b.ver.major
    if (bEffectiveMajor !== aEffectiveMajor) return bEffectiveMajor - aEffectiveMajor
    if (b.ver.minor !== a.ver.minor) return b.ver.minor - a.ver.minor

    const aLatest = a.ver.isLatest ? 1 : 0
    const bLatest = b.ver.isLatest ? 1 : 0
    if (bLatest !== aLatest) return bLatest - aLatest

    if (b.tier !== a.tier) return b.tier - a.tier

    if (b.ver.date !== a.ver.date) return b.ver.date - a.ver.date

    return a.index - b.index
  })

  return candidates[0]?.model
}

/**
 * Clamp an explicit reasoning effort to the closest effort supported by `model`
 * (preferring lower effort on ties), or `null` when the model supports no effort levels.
 */
export function clampEffortToModel(
  effort: ReasoningEffort | null | undefined,
  model: ModelOption | null | undefined
): ReasoningEffort | null {
  if (!effort) return null
  if (!model) return effort
  const supported = EFFORT_ORDER.filter((value) => model.efforts?.includes(value))
  if (supported.length === 0) return null
  if (supported.includes(effort)) return effort
  const targetIdx = EFFORT_ORDER.indexOf(effort)
  if (targetIdx < 0) return supported[0] ?? null
  let best: ReasoningEffort = supported[0]!
  let bestDiff = Math.abs(EFFORT_ORDER.indexOf(best) - targetIdx)
  for (let i = 1; i < supported.length; i++) {
    const candidate = supported[i]!
    const diff = Math.abs(EFFORT_ORDER.indexOf(candidate) - targetIdx)
    if (diff < bestDiff) {
      best = candidate
      bestDiff = diff
    }
  }
  return best
}

/**
 * Pick a lighter, fast-tier model from the provider's catalog with lowest supported effort
 * for utility turns, falling back to the requested/default model when no fast tier exists.
 */
export function pickFastModelForAgent(
  agentType: AgentKind,
  catalog: AgentModelCatalog | null | undefined,
  settings?: Pick<AppSettings, 'defaultModelByAgent'> | null,
  selectedModelId?: string | null
): FastModelSelection {
  const normalizedSelected =
    typeof selectedModelId === 'string' && selectedModelId.trim() ? selectedModelId.trim() : null
  const requested = normalizedSelected ?? settings?.defaultModelByAgent?.[agentType] ?? null
  const fallbackModelId = requested ?? catalog?.defaultModelId ?? null
  const models = catalog?.models ?? []
  const fallbackModel = findCatalogModel(models, fallbackModelId)
  const fastModel = pickCheaperFastModel(agentType, models, fallbackModelId, fallbackModel)
  const chosenModel = fastModel ?? fallbackModel
  const modelId = fastModel?.id ?? fallbackModelId
  const reasoningEffort = defaultModelEffort(chosenModel)
  return {
    agentType,
    modelId,
    reasoningEffort,
    serviceTier: 'default'
  }
}

export function isProviderReadyForFastTurn(
  kind: AgentKind,
  providers: readonly AiProviderStatus[] | null | undefined,
  settings: Pick<AppSettings, 'enabledAgents'>
): boolean {
  if (!agentEnabled(settings.enabledAgents, kind)) return false
  if (!providers || providers.length === 0) return true
  const status = providers.find((p) => p.id === kind)
  if (!status) return true
  if (!status.enabled || !status.installed) return false
  return status.authStatus !== 'unauthenticated' && status.authStatus !== 'not_installed'
}

export function selectFastUtilityTarget(options: {
  preferredAgentType?: AgentKind | null
  modelId?: string | null
  providers?: readonly AiProviderStatus[] | null
  catalogs?: Partial<Record<AgentKind, AgentModelCatalog>> | null
  settings: Pick<AppSettings, 'enabledAgents' | 'defaultAgentType' | 'defaultModelByAgent'>
}): FastModelSelection | null {
  const { preferredAgentType, providers, catalogs, settings, modelId } = options
  const agentType = preferredAgentType ?? settings.defaultAgentType
  if (!isProviderReadyForFastTurn(agentType, providers, settings)) return null
  return pickFastModelForAgent(agentType, catalogs?.[agentType], settings, modelId)
}
