import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clampEffortToModel,
  pickFastModelForAgent,
  selectFastUtilityTarget
} from '../src/main/agents/fast-model.js'
import {
  conversationGuide,
  ORCHESTRATION_REQUEST,
  ORCHESTRATION_SKILL,
  workerGuide
} from '../src/main/agents/orchestration.js'
import {
  buildSessionTitlePrompt,
  MAX_REPLY_CHARS,
  MAX_REQUEST_CHARS,
  MAX_TITLE_PROMPT_CHARS
} from '../src/main/agents/session-title.js'
import {
  buildPersonaContext,
  MAX_MEMORY_CONTEXT_CHARS
} from '../src/main/company/soul.js'
import type { AgentKind, AgentModelCatalog, AiProviderStatus, ModelOption } from '../src/shared/types.js'

function catalog(
  agentType: AgentKind,
  models: ModelOption[],
  defaultModelId: string | null = models[0]?.id ?? null
): AgentModelCatalog {
  return {
    agentType,
    models,
    defaultModelId,
    fetchedAt: '2026-01-01T00:00:00.000Z'
  }
}

test('orchestration skill enforces reuse-first, single-worker default, and worker anti-poll guardrails', () => {
  assert.equal(conversationGuide.includes('Start independent workers in parallel.'), false)

  // Reuse guidance (subagent_list + subagent_send) appears before subagent_spawn delegation.
  const reuseIdx = conversationGuide.indexOf('Before starting a new worker, check subagent_list')
  const sendIdx = conversationGuide.indexOf('subagent_send', reuseIdx)
  const spawnIdx = conversationGuide.indexOf('Give subagent_spawn')
  assert.ok(reuseIdx >= 0, 'missing reuse-first paragraph')
  assert.ok(sendIdx > reuseIdx, 'reuse paragraph should direct subagent_send')
  assert.ok(spawnIdx > sendIdx, 'reuse guidance must precede subagent_spawn guidance')

  // Single-worker default and explicit multi-worker exceptions.
  assert.match(conversationGuide, /Default to one worker per repository task/i)
  assert.match(conversationGuide, /do not simultaneously launch a read-only investigator or reviewer alongside an implementer/i)
  assert.match(conversationGuide, /genuinely different repositories/i)
  assert.match(conversationGuide, /independent blind review/i)
  assert.match(conversationGuide, /clearly disjoint independent slices/i)

  // Inline local lookups and all existing office_* rules remain intact.
  assert.match(conversationGuide, /Answer questions, quick service lookups and small clear local edits/)
  for (const tool of [
    'office_history',
    'office_praise',
    'office_criticize',
    'office_accept_delivery',
    'office_return_delivery',
    'office_learn',
    'office_item',
    'office_models'
  ]) {
    assert.ok(conversationGuide.includes(tool), `missing ${tool} in conversationGuide`)
  }

  // Worker section restores anti-poll/sleep and no-helper-worker guardrails.
  assert.match(workerGuide, /sleep or poll loop/i)
  assert.match(workerGuide, /launch helper workers/i)
  assert.ok(workerGuide.includes('subagent_ask_parent'))
  assert.ok(workerGuide.includes('subagent_report_done'))

  // M2: ORCHESTRATION_SKILL.description and ORCHESTRATION_REQUEST align with single-worker + reuse-first policy.
  assert.equal(ORCHESTRATION_SKILL.description.includes('并行安排独立工作'), false)
  assert.match(ORCHESTRATION_SKILL.description, /续接原执行者/)
  assert.match(ORCHESTRATION_SKILL.description, /单执行者/)
  assert.equal(ORCHESTRATION_REQUEST.includes('Parallelize independent outcomes'), false)
  assert.match(ORCHESTRATION_REQUEST, /Continue related work in its original conversation/i)
  assert.match(ORCHESTRATION_REQUEST, /single worker per repository task/i)
})

test('pickFastModelForAgent chooses the newest fast-tier Codex model with lowest supported effort', () => {
  const codexCatalog = catalog('codex', [
    { id: 'gpt-5.4', displayName: 'GPT-5.4', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-4o-mini-2024-07-18', displayName: 'GPT-4o Mini', efforts: [] },
    { id: 'gpt-5.1-codex-mini', displayName: 'GPT-5.1 Codex Mini', efforts: ['low', 'medium'] },
    { id: 'gpt-5.4-nano', displayName: 'GPT-5.4 Nano', efforts: ['minimal', 'low', 'medium'] },
    { id: 'gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['high', 'minimal', 'low', 'medium'] }
  ])

  const picked = pickFastModelForAgent(
    'codex',
    codexCatalog,
    { defaultModelByAgent: { codex: 'gpt-5.4' } },
    'gpt-5.4'
  )
  assert.deepEqual(picked, {
    agentType: 'codex',
    modelId: 'gpt-5.4-mini',
    reasoningEffort: 'minimal',
    serviceTier: 'default'
  })

  // When only nano exists alongside flagship, picks nano with lowest effort.
  const nanoOnly = catalog('codex', [
    { id: 'gpt-5.4', displayName: 'GPT-5.4', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gpt-5.4-nano', displayName: 'GPT-5.4 Nano', efforts: ['high', 'low'] }
  ])
  assert.deepEqual(pickFastModelForAgent('codex', nanoOnly, { defaultModelByAgent: {} }), {
    agentType: 'codex',
    modelId: 'gpt-5.4-nano',
    reasoningEffort: 'low',
    serviceTier: 'default'
  })
})

test('pickFastModelForAgent chooses Haiku for Claude and Flash/Carbon/Lite for Antigravity', () => {
  const claudeAliasCatalog = catalog('claude', [
    { id: 'opus', displayName: 'Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'sonnet', displayName: 'Sonnet 4.6', isDefault: true, efforts: ['low', 'medium', 'high'] },
    { id: 'haiku', displayName: 'Haiku 4.5', efforts: ['medium', 'low'] }
  ], 'sonnet')
  assert.deepEqual(
    pickFastModelForAgent('claude', claudeAliasCatalog, { defaultModelByAgent: { claude: 'opus' } }),
    { agentType: 'claude', modelId: 'haiku', reasoningEffort: 'low', serviceTier: 'default' }
  )

  const claudeVersioned = catalog('claude', [
    { id: 'claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'claude-3-5-haiku-20241022', displayName: 'Claude 3.5 Haiku', efforts: [] },
    { id: 'claude-haiku-4-5-20251001', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] }
  ], 'claude-opus-4-6')
  assert.equal(pickFastModelForAgent('claude', claudeVersioned).modelId, 'claude-haiku-4-5-20251001')

  const agyFlashCatalog = catalog('antigravity', [
    { id: 'gemini-3-pro', displayName: 'Gemini 3 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', efforts: ['none', 'low', 'high'] },
    { id: 'gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', efforts: ['none', 'low'] },
    { id: 'gemini-3-flash', displayName: 'Gemini 3 Flash', efforts: ['none', 'low', 'medium'] }
  ], 'gemini-3-pro')
  assert.deepEqual(pickFastModelForAgent('antigravity', agyFlashCatalog), {
    agentType: 'antigravity',
    modelId: 'gemini-3-flash',
    reasoningEffort: 'none',
    serviceTier: 'default'
  })

  const agyCarbonCatalog = catalog('antigravity', [
    { id: 'gemini-neon', displayName: 'Gemini Neon', isDefault: true, efforts: ['low', 'medium', 'high'] },
    { id: 'gemini-carbon', displayName: 'Gemini Carbon', efforts: ['low', 'medium'] }
  ], 'gemini-neon')
  assert.deepEqual(
    pickFastModelForAgent('antigravity', agyCarbonCatalog, undefined, 'gemini-neon'),
    { agentType: 'antigravity', modelId: 'gemini-carbon', reasoningEffort: 'low', serviceTier: 'default' }
  )

  const agyLiteOnly = catalog('antigravity', [
    { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', efforts: ['low'] }
  ], 'gemini-2.5-pro')
  assert.equal(pickFastModelForAgent('antigravity', agyLiteOnly).modelId, 'gemini-2.5-flash-lite')
})

test('pickFastModelForAgent respects family affinity, vendor prefixes, and avoids gemini substring traps', () => {
  // Multi-family catalog (Antigravity): prefer same family when available, cross-family fast model otherwise.
  const mixedAgy = catalog('antigravity', [
    { id: 'claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] },
    { id: 'gemini-3-pro', displayName: 'Gemini 3 Pro', efforts: ['low', 'high'] },
    { id: 'gemini-3-flash', displayName: 'Gemini 3 Flash', efforts: ['none', 'low'] }
  ], 'gemini-3-pro')
  assert.equal(
    pickFastModelForAgent('antigravity', mixedAgy, undefined, 'claude-opus-4-6').modelId,
    'claude-haiku-4-5'
  )

  const mixedAgyNoHaiku = catalog('antigravity', [
    { id: 'claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'gemini-3-pro', displayName: 'Gemini 3 Pro', efforts: ['low', 'high'] },
    { id: 'gemini-3-flash', displayName: 'Gemini 3 Flash', efforts: ['none', 'low'] }
  ], 'gemini-3-pro')
  assert.equal(
    pickFastModelForAgent('antigravity', mixedAgyNoHaiku, undefined, 'claude-opus-4-6').modelId,
    'gemini-3-flash'
  )

  // OpenCode vendor/model prefix isolation: never jump across vendor prefixes.
  const opencodeCatalog = catalog('opencode', [
    { id: 'anthropic/claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'anthropic/claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] },
    { id: 'openai/gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'medium'] }
  ], 'anthropic/claude-opus-4-6')
  assert.equal(
    pickFastModelForAgent('opencode', opencodeCatalog, undefined, 'anthropic/claude-opus-4-6').modelId,
    'anthropic/claude-haiku-4-5'
  )

  const opencodeNoSameVendorFast = catalog('opencode', [
    { id: 'anthropic/claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'openai/gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'medium'] }
  ], 'anthropic/claude-opus-4-6')
  assert.deepEqual(
    pickFastModelForAgent('opencode', opencodeNoSameVendorFast, undefined, 'anthropic/claude-opus-4-6'),
    { agentType: 'opencode', modelId: 'anthropic/claude-opus-4-6', reasoningEffort: 'medium', serviceTier: 'default' }
  )

  // "gemini" contains "mini" as a substring — must NEVER treat gemini-3-pro as a mini model.
  const proOnly = catalog('antigravity', [
    { id: 'gemini-3-pro', displayName: 'Gemini 3 Pro', isDefault: true, efforts: ['medium', 'high'] },
    { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', efforts: ['low', 'high'] }
  ], 'gemini-3-pro')
  assert.deepEqual(
    pickFastModelForAgent('antigravity', proOnly, { defaultModelByAgent: { antigravity: 'gemini-3-pro' } }),
    { agentType: 'antigravity', modelId: 'gemini-3-pro', reasoningEffort: 'medium', serviceTier: 'default' }
  )
})

test('pickFastModelForAgent skips deprecated, vision-only, image, audio, realtime, and embedding models', () => {
  const hazardousCatalog = catalog('codex', [
    { id: 'gpt-5.4', displayName: 'GPT-5.4', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gpt-4o-mini-deprecated', displayName: 'GPT-4o Mini', efforts: [] },
    { id: 'claude-3-haiku', displayName: 'Claude 3 Haiku', description: 'Deprecated legacy model', efforts: [] },
    { id: 'gpt-4o-mini-realtime-preview', displayName: 'GPT-4o Mini Realtime', efforts: [] },
    { id: 'gpt-4o-mini-tts', displayName: 'GPT-4o Mini TTS', efforts: [] },
    { id: 'gpt-4o-mini-transcribe', displayName: 'GPT-4o Mini Transcribe', efforts: [] },
    { id: 'gpt-4o-mini-audio-preview', displayName: 'GPT-4o Mini Audio', efforts: [] },
    { id: 'gpt-4o-mini-search-preview', displayName: 'GPT-4o Mini Search', efforts: [] },
    { id: 'gemini-2.5-flash-image', displayName: 'Gemini 2.5 Flash Image', efforts: [] },
    { id: 'gemini-2.0-flash-live', displayName: 'Gemini 2.0 Flash Live', efforts: [] },
    { id: 'qwen-vl-mini', displayName: 'Qwen VL Mini', efforts: [] },
    { id: 'embed-lite-v1', displayName: 'Embed Lite', efforts: [] },
    { id: 'custom-flash', displayName: 'Custom Flash', description: 'Vision-only helper', efforts: [] }
  ], 'gpt-5.4')

  assert.deepEqual(
    pickFastModelForAgent('codex', hazardousCatalog, { defaultModelByAgent: { codex: 'gpt-5.4' } }),
    { agentType: 'codex', modelId: 'gpt-5.4', reasoningEffort: 'low', serviceTier: 'default' }
  )
})

test('pickFastModelForAgent preserves an already-fast selection and falls back cleanly without catalog', () => {
  const codexCatalog = catalog('codex', [
    { id: 'gpt-5.4', displayName: 'GPT-5.4', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'high'] },
    { id: 'gpt-5.4-nano', displayName: 'GPT-5.4 Nano', efforts: ['minimal', 'low'] }
  ])
  // Already on nano -> stay on nano, do not upgrade to mini.
  assert.deepEqual(
    pickFastModelForAgent('codex', codexCatalog, { defaultModelByAgent: { codex: 'gpt-5.4' } }, 'gpt-5.4-nano'),
    { agentType: 'codex', modelId: 'gpt-5.4-nano', reasoningEffort: 'minimal', serviceTier: 'default' }
  )

  // Missing or empty catalog falls back cleanly to settings default, selectedModelId, or catalog default.
  assert.deepEqual(
    pickFastModelForAgent('codex', null, { defaultModelByAgent: { codex: 'gpt-5.4' } }),
    { agentType: 'codex', modelId: 'gpt-5.4', reasoningEffort: null, serviceTier: 'default' }
  )
  assert.deepEqual(
    pickFastModelForAgent('codex', catalog('codex', [], 'gpt-5.4'), { defaultModelByAgent: {} }),
    { agentType: 'codex', modelId: 'gpt-5.4', reasoningEffort: null, serviceTier: 'default' }
  )

  // selectFastUtilityTarget respects provider readiness and delegates fast selection.
  const readyProvider = {
    id: 'codex', name: 'Codex', installed: true, enabled: true, authStatus: 'authenticated'
  } as AiProviderStatus
  const disabledProvider = { ...readyProvider, enabled: false } as AiProviderStatus
  const settings = {
    enabledAgents: { codex: true },
    defaultAgentType: 'codex' as const,
    defaultModelByAgent: { codex: 'gpt-5.4' }
  }
  assert.equal(
    selectFastUtilityTarget({ providers: [disabledProvider], catalogs: { codex: codexCatalog }, settings }),
    null
  )
  assert.equal(
    selectFastUtilityTarget({ providers: [readyProvider], catalogs: { codex: codexCatalog }, settings })?.modelId,
    'gpt-5.4-mini'
  )
})

test('session-title prompt enforces compact 2,000-char caps for both request and reply', () => {
  assert.equal(MAX_REQUEST_CHARS, 2_000)
  assert.equal(MAX_REPLY_CHARS, 2_000)
  assert.equal(MAX_TITLE_PROMPT_CHARS, 2_000)

  const hugeRequest = 'REQ_HEAD_' + 'A'.repeat(16_000) + '_REQ_TAIL'
  const hugeReply = 'REP_HEAD_' + 'B'.repeat(16_000) + '_REP_TAIL'
  const prompt = buildSessionTitlePrompt(hugeRequest, hugeReply)

  // Total prompt is dramatically smaller than the previous 32K+ cap while keeping both ends.
  assert.ok(prompt.length < 4_600, `expected compact prompt < 4600 chars, got ${prompt.length}`)

  const jsonLine = prompt.split('\n')[1]!
  const payload = JSON.parse(jsonLine) as { request: string; reply: string }
  assert.ok(payload.request.startsWith('REQ_HEAD_'))
  assert.ok(payload.request.endsWith('_REQ_TAIL'))
  assert.ok(payload.request.includes('\n…\n'))
  assert.equal(payload.request.length, MAX_REQUEST_CHARS)

  assert.ok(payload.reply.startsWith('REP_HEAD_'))
  assert.ok(payload.reply.endsWith('_REP_TAIL'))
  assert.ok(payload.reply.includes('\n…\n'))
  assert.equal(payload.reply.length, MAX_REPLY_CHARS)
})

test('fast-model H8 & M3: handles null selectedModelId, stability before version, date stripping, letter versions, thinking penalty, expanded fast tokens, auto router, and clampEffortToModel', () => {
  // H8(a): selectedModelId === null falls back to settings.defaultModelByAgent (never skipping vendor default)
  const opencodeCatalog = catalog('opencode', [
    { id: 'anthropic/claude-opus-4-6', displayName: 'Claude Opus 4.6', efforts: ['medium', 'high'] },
    { id: 'anthropic/claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] },
    { id: 'openai/gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'medium'] }
  ], 'openai/gpt-5.4-mini')
  assert.equal(
    pickFastModelForAgent(
      'opencode',
      opencodeCatalog,
      { defaultModelByAgent: { opencode: 'anthropic/claude-opus-4-6' } },
      null
    ).modelId,
    'anthropic/claude-haiku-4-5'
  )

  // H8(b): isStableModel sorted before version AND trailing -MM-DD / -MM-YY stripped so gemini-flash-exp-12-06 is NOT v12.6
  const geminiDateTrap = catalog('antigravity', [
    { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-flash-exp-12-06', displayName: 'Gemini Flash Exp 12-06', efforts: [] },
    { id: 'gemini-3-flash-preview-04-17', displayName: 'Gemini 3 Flash Preview', efforts: ['low'] },
    { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', efforts: ['none', 'low'] }
  ], 'gemini-2.5-pro')
  assert.equal(pickFastModelForAgent('antigravity', geminiDateTrap).modelId, 'gemini-2.5-flash')

  // Even among exp/preview models only, -12-06 is stripped so gemini-2.0-flash-exp beats gemini-flash-exp-12-06
  const geminiExpOnly = catalog('antigravity', [
    { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-flash-exp-12-06', displayName: 'Gemini Flash Exp 12-06', efforts: [] },
    { id: 'gemini-2.0-flash-exp', displayName: 'Gemini 2.0 Flash Exp', efforts: [] }
  ], 'gemini-2.5-pro')
  assert.equal(pickFastModelForAgent('antigravity', geminiExpOnly).modelId, 'gemini-2.0-flash-exp')

  // Letter-prefixed versions (o3/o4/k2) & latest alias
  const oSeriesCatalog = catalog('codex', [
    { id: 'gpt-5', displayName: 'GPT-5', isDefault: true, efforts: ['low', 'high'] },
    { id: 'o3-mini', displayName: 'o3-mini', efforts: ['low', 'medium'] },
    { id: 'o4-mini', displayName: 'o4-mini', efforts: ['low', 'medium'] },
    { id: 'gpt-3.5-turbo', displayName: 'GPT-3.5 Turbo', efforts: [] }
  ], 'gpt-5')
  assert.equal(pickFastModelForAgent('codex', oSeriesCatalog).modelId, 'o4-mini')

  const latestCatalog = catalog('antigravity', [
    { id: 'gemini-2.5-pro', displayName: 'Gemini 2.5 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', efforts: ['none', 'low'] },
    { id: 'gemini-flash-latest', displayName: 'Gemini Flash Latest', efforts: ['none', 'low'] }
  ], 'gemini-2.5-pro')
  assert.equal(pickFastModelForAgent('antigravity', latestCatalog).modelId, 'gemini-flash-latest')

  // M3: thinking / reasoning suffixes are penalized behind non-thinking fast variants
  const thinkingCatalog = catalog('antigravity', [
    { id: 'gemini-3-pro', displayName: 'Gemini 3 Pro', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gemini-3-flash-thinking', displayName: 'Gemini 3 Flash Thinking', efforts: ['low', 'high'] },
    { id: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', efforts: ['none', 'low'] }
  ], 'gemini-3-pro')
  assert.equal(pickFastModelForAgent('antigravity', thinkingCatalog).modelId, 'gemini-2.5-flash')

  // H8(c): expanded fast-tier tokens for real Codex (gpt-6.3-astra -> gpt-6.2-sol / gpt-6-luna) and Kimi (kimi-k2.5 -> kimi-k2-turbo-preview)
  const realCodexCatalog = catalog('codex', [
    { id: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra', isDefault: true, efforts: ['low', 'medium', 'high', 'xhigh'] },
    { id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium'] },
    { id: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', efforts: ['low', 'medium'] }
  ], 'gpt-6.3-astra')
  assert.equal(pickFastModelForAgent('codex', realCodexCatalog, null, 'gpt-6.3-astra').modelId, 'gpt-6.2-sol')

  const realCodexLunaOnly = catalog('codex', [
    { id: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra', isDefault: true, efforts: ['low', 'high'] },
    { id: 'gpt-6-luna', displayName: 'GPT-6 Luna', efforts: ['low', 'medium'] }
  ], 'gpt-6.3-astra')
  assert.equal(pickFastModelForAgent('codex', realCodexLunaOnly, null, 'gpt-6.3-astra').modelId, 'gpt-6-luna')

  const kimiCatalog = catalog('kimi', [
    { id: 'kimi-k2.5', displayName: 'Kimi K2.5', isDefault: true, efforts: ['low', 'high'] },
    { id: 'kimi-k2-thinking-turbo', displayName: 'Kimi K2 Thinking Turbo', efforts: ['low', 'high'] },
    { id: 'kimi-k2-turbo-preview', displayName: 'Kimi K2 Turbo Preview', efforts: ['low'] }
  ], 'kimi-k2.5')
  assert.equal(pickFastModelForAgent('kimi', kimiCatalog, null, 'kimi-k2.5').modelId, 'kimi-k2-turbo-preview')

  // Heavy flagship with -fast suffix must NOT be treated as cheap fast tier
  const heavyFastCatalog = catalog('claude', [
    { id: 'claude-opus-4-6-fast', displayName: 'Claude Opus 4.6 Fast', efforts: ['high'] },
    { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] }
  ], 'claude-opus-4-6-fast')
  assert.equal(pickFastModelForAgent('claude', heavyFastCatalog).modelId, 'claude-haiku-4-5')

  // M3: Cursor "auto" and unknown multi-vendor null baseline stay on baseline instead of jumping vendors
  const cursorCatalog = catalog('cursor', [
    { id: 'auto', displayName: 'Auto', isDefault: true, efforts: [] },
    { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] },
    { id: 'gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'medium'] }
  ], 'auto')
  assert.equal(pickFastModelForAgent('cursor', cursorCatalog, null, 'auto').modelId, 'auto')
  assert.equal(pickFastModelForAgent('cursor', cursorCatalog, null, null).modelId, 'auto')

  const cursorNoDefault = catalog('cursor', [
    { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5', efforts: ['low', 'medium'] },
    { id: 'gpt-5.4-mini', displayName: 'GPT-5.4 Mini', efforts: ['low', 'medium'] }
  ], null)
  assert.equal(pickFastModelForAgent('cursor', cursorNoDefault, null, null).modelId, null)

  // M7: clampEffortToModel clamps explicit effort to target model's supported range
  const lowMedModel: ModelOption = { id: 'gpt-5.4-mini', displayName: 'Mini', efforts: ['low', 'medium'] }
  const noEffortModel: ModelOption = { id: 'gpt-4o-mini', displayName: '4o Mini', efforts: [] }
  const lowHighModel: ModelOption = { id: 'gemini-3-flash', displayName: 'Flash', efforts: ['low', 'high'] }

  assert.equal(clampEffortToModel('xhigh', lowMedModel), 'medium')
  assert.equal(clampEffortToModel('none', lowMedModel), 'low')
  assert.equal(clampEffortToModel('low', lowMedModel), 'low')
  assert.equal(clampEffortToModel('medium', lowHighModel), 'low')
  assert.equal(clampEffortToModel('high', noEffortModel), null)
  assert.equal(clampEffortToModel(null, lowMedModel), null)
  assert.equal(clampEffortToModel('medium', null), 'medium')
})

test('soul.ts Gap-5: buildPersonaContext bounds MEMORY.md to MAX_MEMORY_CONTEXT_CHARS without splitting surrogate pairs', () => {
  assert.equal(MAX_MEMORY_CONTEXT_CHARS, 12_000)

  // Multi-line memory exceeding 12,000 chars keeps newest-first lines within both 200-line and 12,000-char caps
  const manyLargeLines = [
    '# Memory',
    ...Array.from({ length: 120 }, (_, i) => `- 2026-12-29 fact-${i + 1} ${'X'.repeat(200)}`)
  ].join('\n')
  const ctx = buildPersonaContext('', manyLargeLines)!
  assert.ok(ctx.includes('fact-1 '))
  assert.ok(!ctx.includes('fact-120 '))
  assert.match(ctx, /MEMORY\.md truncated at 12000 chars/)
  const fencedBody = ctx.split('<<<\n')[1]!.split('\n>>>')[0]!
  const contentWithoutFooter = fencedBody.replace(/\n\(MEMORY\.md truncated at 12000 chars\)$/, '')
  assert.ok(contentWithoutFooter.length <= MAX_MEMORY_CONTEXT_CHARS)

  // Single oversized astral-emoji line after header must truncate surrogate-safely
  const emojiMemory = `# Memory\n\n- 2026-12-29 ${'🚀'.repeat(7_000)}`
  const emojiCtx = buildPersonaContext('', emojiMemory)!
  assert.match(emojiCtx, /MEMORY\.md truncated at 12000 chars/)
  for (let i = 0; i < emojiCtx.length; i++) {
    const code = emojiCtx.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = emojiCtx.charCodeAt(i + 1)
      assert.ok(next >= 0xdc00 && next <= 0xdfff, `found lone high surrogate at index ${i}`)
      i++
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      assert.fail(`found lone low surrogate at index ${i}`)
    }
  }
})
