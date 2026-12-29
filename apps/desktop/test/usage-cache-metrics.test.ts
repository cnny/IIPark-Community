import assert from 'node:assert/strict'
import { test } from 'node:test'
import { computeCacheHitRate, readTokenUsage } from '@iipark/protocol'
import { applyAcpOptions, type AcpSessionOptions } from '../src/main/agents/acp-options.js'
import type { AcpAgentConnection } from '../src/main/agents/orca-acp/acp-agent-connection.js'
import { createRuntimeUsageTracker, normalizeSessionUsage } from '../src/main/runtime.js'
import { createTranslator } from '../src/shared/i18n.js'
import { chatMessages } from '../src/shared/messages/chat.js'
import { commonMessages } from '../src/shared/messages/common.js'
import { providersMessages } from '../src/shared/messages/providers.js'
import { contextUsageLabel } from '../src/renderer/components/ChatComposer.js'
import type { LocalSession, SessionUsage } from '../src/shared/types.js'

const testT = createTranslator([chatMessages, commonMessages, providersMessages])

function lang(locale: 'en' | 'zh-CN' | 'ar', intlLocale: string) {
  return {
    preference: locale,
    locale,
    intlLocale,
    dir: locale === 'ar' ? ('rtl' as const) : ('ltr' as const),
    revision: 1,
    t: (key: string, params?: Record<string, string | number | boolean | null | undefined>) =>
      testT(locale, key, params)
  }
}

test('readTokenUsage decodes Anthropic, OpenAI, Codex, and AGY payloads including cacheWriteTokens', () => {
  // Anthropic Messages API style (uncached input + cache read + cache creation, no total_tokens)
  const anthropic = readTokenUsage({
    input_tokens: 250,
    cache_read_input_tokens: 18500,
    cache_creation_input_tokens: 1250,
    output_tokens: 600
  })
  assert.deepEqual(anthropic, {
    inputTokens: 250,
    outputTokens: 600,
    cachedTokens: 18500,
    cacheWriteTokens: 1250,
    reasoningTokens: null,
    totalTokens: 20600
  })
  assert.equal(computeCacheHitRate(anthropic), 92.5)

  // OpenAI Chat / Responses style (input includes cached_tokens)
  const openai = readTokenUsage({
    input_tokens: 12000,
    output_tokens: 450,
    input_tokens_details: { cached_tokens: 10800 },
    output_tokens_details: { reasoning_tokens: 120 }
  })
  assert.deepEqual(openai, {
    inputTokens: 12000,
    outputTokens: 450,
    cachedTokens: 10800,
    reasoningTokens: 120,
    totalTokens: 12450
  })
  assert.equal(computeCacheHitRate(openai, { inputIncludesCached: true }), 90)

  // Codex app-server thread/tokenUsage style
  const codex = readTokenUsage({
    inputTokens: 100000,
    cachedInputTokens: 94000,
    outputTokens: 2500,
    reasoningOutputTokens: 800,
    totalTokens: 102500
  })
  assert.deepEqual(codex, {
    inputTokens: 100000,
    outputTokens: 2500,
    cachedTokens: 94000,
    reasoningTokens: 800,
    totalTokens: 102500
  })
  assert.equal(computeCacheHitRate(codex, { inputIncludesCached: true }), 94)

  // AGY / ACP style (uncached inputTokens + cachedReadTokens + cacheWriteTokens)
  const agy = readTokenUsage(
    {
      inputTokens: 600,
      cachedReadTokens: 5000,
      cacheWriteTokens: 400,
      outputTokens: 300,
      thoughtTokens: 100
    },
    { inputIncludesCached: false }
  )
  assert.deepEqual(agy, {
    inputTokens: 600,
    outputTokens: 300,
    cachedTokens: 5000,
    cacheWriteTokens: 400,
    reasoningTokens: 100,
    totalTokens: 6300
  })
  assert.equal(computeCacheHitRate(agy, { inputIncludesCached: false }), 83.3)

  // Alternate spellings: cached_input_tokens, cache_read_tokens, cached_tokens, cachedTokens,
  // cachedWriteTokens, cache_write_tokens, cacheCreationInputTokens
  assert.equal(
    readTokenUsage({ input_tokens: 500, output_tokens: 50, cached_input_tokens: 400, total_tokens: 550 })?.cachedTokens,
    400
  )
  assert.equal(
    readTokenUsage({ input_tokens: 500, output_tokens: 50, cache_read_tokens: 350, total_tokens: 550 })?.cachedTokens,
    350
  )
  assert.equal(
    readTokenUsage({ input_tokens: 500, output_tokens: 50, cached_tokens: 300, total_tokens: 550 })?.cachedTokens,
    300
  )
  assert.equal(
    readTokenUsage({ inputTokens: 500, outputTokens: 50, cachedTokens: 250, totalTokens: 550 })?.cachedTokens,
    250
  )
  assert.equal(
    readTokenUsage({ inputTokens: 100, outputTokens: 50, cachedWriteTokens: 900 })?.cacheWriteTokens,
    900
  )
  assert.equal(
    readTokenUsage({ input_tokens: 100, output_tokens: 50, cache_write_tokens: 700 })?.cacheWriteTokens,
    700
  )
  assert.equal(
    readTokenUsage({ inputTokens: 100, outputTokens: 50, cacheCreationInputTokens: 600 })?.cacheWriteTokens,
    600
  )

  // Context occupancy objects (used/size) must still be rejected
  assert.equal(readTokenUsage({ used: 12000, size: 200000 }), null)
})

test('applyAcpOptions with skipModel: true updates mode without mutating model or thought_level', async () => {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const session: AcpSessionOptions = {
    configOptions: [
      {
        id: 'mode',
        category: 'mode',
        currentValue: 'default',
        options: [
          { value: 'default', name: 'Default' },
          { value: 'plan', name: 'Plan' }
        ]
      },
      {
        id: 'model',
        category: 'model',
        currentValue: 'claude-sonnet-4',
        options: [
          { value: 'claude-sonnet-4', name: 'Sonnet 4' },
          { value: 'claude-opus-4', name: 'Opus 4' }
        ]
      },
      {
        id: 'thought_level',
        category: 'thought_level',
        currentValue: 'high',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' }
        ]
      }
    ]
  }
  const client = {
    request: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params })
      if (method === 'session/set_config_option') {
        const next = session.configOptions!.map((opt) =>
          opt.id === params.configId ? { ...opt, currentValue: String(params.value) } : opt
        )
        return { configOptions: next }
      }
      return {}
    }
  } as unknown as AcpAgentConnection

  // Employee branch: skipModel in 8th arg switches permission mode to plan without touching model or thought_level
  const modeId = await applyAcpOptions(
    'claude',
    client,
    'sess-1',
    session,
    'plan',
    'claude-opus-4',
    null,
    { skipModel: true }
  )
  assert.equal(modeId, 'plan')
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.method, 'session/set_config_option')
  assert.deepEqual(calls[0]?.params, { sessionId: 'sess-1', configId: 'mode', value: 'plan' })
  assert.equal(session.configOptions?.find((o) => o.id === 'model')?.currentValue, 'claude-sonnet-4')
  assert.equal(session.configOptions?.find((o) => o.id === 'thought_level')?.currentValue, 'high')

  // Non-employee branch: skipModel in 9th arg switches mode back to default without touching thought_level
  calls.length = 0
  const modeId2 = await applyAcpOptions(
    'claude',
    client,
    'sess-1',
    session,
    'ask',
    'claude-opus-4',
    'low',
    undefined,
    { skipModel: true }
  )
  assert.equal(modeId2, 'default')
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0]?.params, { sessionId: 'sess-1', configId: 'mode', value: 'default' })
  assert.equal(session.configOptions?.find((o) => o.id === 'thought_level')?.currentValue, 'high')

  // Control: when skipModel is omitted/false, thought_level IS updated to requested effort
  calls.length = 0
  await applyAcpOptions('claude', client, 'sess-1', session, 'ask', null, 'low', {})
  assert.ok(
    calls.some((c) => c.method === 'session/set_config_option' && c.params.configId === 'thought_level' && c.params.value === 'low')
  )
  assert.equal(session.configOptions?.find((o) => o.id === 'thought_level')?.currentValue, 'low')
})

test('runtime usage tracker & normalizeSessionUsage preserve cumulative metrics and cacheHitRate across frames', () => {
  const tracker = createRuntimeUsageTracker()

  // Turn 1: Codex turn with cumulative totals
  const turn1: SessionUsage = {
    usedTokens: 12000,
    contextWindow: 200000,
    inputTokens: 12000,
    cachedTokens: 11280,
    outputTokens: 400,
    inputIncludesCached: true,
    cumulativeInputTokens: 100000,
    cumulativeCachedTokens: 94000,
    cumulativeOutputTokens: 3200,
    percent: 6
  }
  const normalized1 = tracker.observeSessionUsage('sess-codex', turn1)
  assert.equal(normalized1.cacheHitRate, 94)
  assert.equal(normalized1.cumulativeInputTokens, 100000)

  // Turn 2 mid-turn occupancy-only frame (e.g., ACP usage_update) must NOT erase prior cumulative totals or cacheHitRate
  const midTurn: SessionUsage = {
    usedTokens: 18000,
    contextWindow: 200000,
    percent: 9
  }
  const normalizedMid = tracker.observeSessionUsage('sess-codex', midTurn)
  assert.equal(normalizedMid.usedTokens, 18000)
  assert.equal(normalizedMid.percent, 9)
  assert.equal(normalizedMid.cumulativeInputTokens, 100000)
  assert.equal(normalizedMid.cumulativeCachedTokens, 94000)
  assert.equal(normalizedMid.cumulativeOutputTokens, 3200)
  assert.equal(normalizedMid.cacheHitRate, 94)

  // Unchanged legacy payload with no cache fields returns exact same object reference
  const legacy: SessionUsage = { usedTokens: 1250, contextWindow: 5000, percent: 25 }
  assert.equal(normalizeSessionUsage(legacy), legacy)

  // Record turn-level reports across mixed Codex (inclusive input) + Claude (uncached input + cacheWrite)
  tracker.recordTurn('personal', 'codex', {
    inputTokens: 10000,
    outputTokens: 500,
    cachedTokens: 9000,
    reasoningTokens: 100,
    totalTokens: 10500
  })
  tracker.recordTurn('personal', 'claude', {
    inputTokens: 200,
    outputTokens: 300,
    cachedTokens: 9000,
    cacheWriteTokens: 800,
    reasoningTokens: null,
    totalTokens: 10300
  })
  const summary = tracker.getSummary()
  assert.equal(summary.total.turns, 2)
  assert.equal(summary.total.cachedTokens, 18000)
  assert.equal(summary.total.cacheWriteTokens, 800)
  assert.equal(summary.total.totalTokens, 20800)
  // 18000 / (10000 + (200 + 9000 + 800)) = 18000 / 20000 = 90%
  assert.equal(summary.total.cacheHitRate, 90)
  assert.equal(summary.bySpace.personal?.cacheHitRate, 90)

  tracker.forgetSession('sess-codex')
  assert.equal(tracker.getSummary().bySession['sess-codex'], undefined)
})

test('contextUsageLabel surfaces cumulative tokens and cache hit rate while preserving legacy formatting and i18n safety', () => {
  const en = lang('en', 'en-US')
  const zh = lang('zh-CN', 'zh-CN')
  const ar = lang('ar', 'ar-SA')

  // Legacy usage without cumulative/cache fields stays clean and unchanged
  const legacy: LocalSession['usage'] = { usedTokens: 1250, contextWindow: 5000, percent: 25 }
  const legacyEn = contextUsageLabel(legacy, en)
  assert.ok(!legacyEn.includes('Σ'))
  assert.ok(!legacyEn.includes('Cache'))

  // Codex cumulative usage (inputIncludesCached: true)
  const codexUsage: LocalSession['usage'] = {
    usedTokens: 12000,
    contextWindow: 200000,
    percent: 6,
    inputIncludesCached: true,
    cumulativeInputTokens: 1000000,
    cumulativeCachedTokens: 940000,
    cumulativeOutputTokens: 25000,
    cacheHitRate: 94
  }
  const codexEn = contextUsageLabel(codexUsage, en)
  assert.ok(codexEn.includes('12,000 / 200,000'), codexEn)
  assert.ok(codexEn.includes('Σ 1,025,000'), codexEn)
  assert.ok(codexEn.includes('Cache 94%'), codexEn)

  // Anthropic/AGY uncached-only cumulative usage (input + cached + cacheWrite + output)
  const agyUsage: LocalSession['usage'] = {
    usedTokens: 10000,
    contextWindow: 200000,
    percent: 5,
    inputIncludesCached: false,
    cumulativeInputTokens: 500,
    cumulativeCachedTokens: 9000,
    cumulativeCacheWriteTokens: 500,
    cumulativeOutputTokens: 1000
  }
  const agyEn = contextUsageLabel(agyUsage, en)
  // total = (500 + 9000 + 500) + 1000 = 11,000; cache hit = 9000 / 10000 = 90%
  assert.ok(agyEn.includes('Σ 11,000'), agyEn)
  assert.ok(agyEn.includes('Cache 90%'), agyEn)

  // Arabic locale must never contain stray Han characters
  const arLabel = contextUsageLabel(codexUsage, ar)
  assert.ok(!/\p{Script=Han}/u.test(arLabel), arLabel)
  assert.ok(arLabel.includes('Cache'), arLabel)

  // zh-CN locale renders localized context + cumulative + cache rate
  const zhLabel = contextUsageLabel(codexUsage, zh)
  assert.ok(zhLabel.includes('上下文用量'), zhLabel)
  assert.ok(zhLabel.includes('Σ 1,025,000'), zhLabel)
  assert.ok(zhLabel.includes('Cache 94%'), zhLabel)
})
