import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  TokenUsageSchema,
  computeCacheHitRate,
  readTokenUsage,
} from '../src/usage.js';

test('readTokenUsage decodes Anthropic/Claude cache read & write keys and computes accurate fallback totalTokens', () => {
  const anthropic = readTokenUsage({
    input_tokens: 120,
    output_tokens: 340,
    cache_read_input_tokens: 9400,
    cache_creation_input_tokens: 480,
  });
  assert.deepEqual(anthropic, {
    inputTokens: 120,
    outputTokens: 340,
    cachedTokens: 9400,
    cacheWriteTokens: 480,
    reasoningTokens: null,
    totalTokens: 10340,
  });
  assert.equal(computeCacheHitRate(anthropic), 94);

  const camelAnthropic = readTokenUsage({
    inputTokens: 100,
    outputTokens: 50,
    cacheReadInputTokens: 400,
    cacheCreationInputTokens: 500,
  });
  assert.deepEqual(camelAnthropic, {
    inputTokens: 100,
    outputTokens: 50,
    cachedTokens: 400,
    cacheWriteTokens: 500,
    reasoningTokens: null,
    totalTokens: 1050,
  });
  assert.equal(computeCacheHitRate(camelAnthropic), 40);
});

test('readTokenUsage decodes OpenAI/Codex/AGY key variants without double-counting inclusive inputTokens', () => {
  const openaiNoTotal = readTokenUsage({
    prompt_tokens: 10000,
    completion_tokens: 500,
    prompt_tokens_details: { cached_tokens: 8500 },
    completion_tokens_details: { reasoning_tokens: 150 },
  });
  assert.deepEqual(openaiNoTotal, {
    inputTokens: 10000,
    outputTokens: 500,
    cachedTokens: 8500,
    reasoningTokens: 150,
    totalTokens: 10500,
  });
  assert.equal(computeCacheHitRate(openaiNoTotal), 85);

  const codex = readTokenUsage({
    inputTokens: 50000,
    cachedInputTokens: 47000,
    outputTokens: 1200,
    reasoningOutputTokens: 400,
    totalTokens: 51200,
  });
  assert.deepEqual(codex, {
    inputTokens: 50000,
    outputTokens: 1200,
    cachedTokens: 47000,
    reasoningTokens: 400,
    totalTokens: 51200,
  });
  assert.equal(computeCacheHitRate(codex, { inputIncludesCached: true }), 94);

  const agyUncached = readTokenUsage(
    {
      inputTokens: 800,
      cachedReadTokens: 200,
      cachedWriteTokens: 0,
      outputTokens: 150,
      thoughtTokens: 40,
    },
    { inputIncludesCached: false },
  );
  assert.deepEqual(agyUncached, {
    inputTokens: 800,
    outputTokens: 150,
    cachedTokens: 200,
    cacheWriteTokens: 0,
    reasoningTokens: 40,
    totalTokens: 1150,
  });
  assert.equal(computeCacheHitRate(agyUncached, { inputIncludesCached: false }), 20);
});

test('readTokenUsage recognizes every cache read & cache write spelling and rejects non-usage payloads', () => {
  for (const cachedKey of [
    'cachedInputTokens',
    'cachedReadTokens',
    'cached_input_tokens',
    'cache_read_tokens',
    'cache_read_input_tokens',
    'cacheReadInputTokens',
    'cached_tokens',
    'cachedTokens',
  ]) {
    const parsed = readTokenUsage({
      inputTokens: 1000,
      outputTokens: 100,
      [cachedKey]: 600,
      totalTokens: 1100,
    });
    assert.equal(parsed?.cachedTokens, 600, cachedKey);
  }

  for (const writeKey of [
    'cacheWriteTokens',
    'cachedWriteTokens',
    'cache_write_tokens',
    'cache_creation_input_tokens',
    'cacheCreationInputTokens',
  ]) {
    const parsed = readTokenUsage({
      inputTokens: 200,
      outputTokens: 50,
      [writeKey]: 800,
    });
    assert.equal(parsed?.cacheWriteTokens, 800, writeKey);
    assert.equal(parsed?.totalTokens, 1050, writeKey);
  }

  assert.equal(readTokenUsage({ used: 5000, size: 200000 }), null);
  assert.equal(readTokenUsage({ inputTokens: 100, outputTokens: 20, cacheWriteTokens: -1 }), null);
  assert.equal(
    TokenUsageSchema.safeParse({
      inputTokens: 10,
      outputTokens: 5,
      cachedTokens: null,
      reasoningTokens: null,
      totalTokens: 15,
    }).success,
    true,
  );
});

test('computeCacheHitRate handles edge cases cleanly', () => {
  assert.equal(computeCacheHitRate(null), null);
  assert.equal(computeCacheHitRate({ inputTokens: 1000, cachedTokens: null }), null);
  assert.equal(computeCacheHitRate({ inputTokens: 1000, cachedTokens: 0 }), 0);
  assert.equal(computeCacheHitRate({ inputTokens: 100, cachedTokens: 0, cacheWriteTokens: 900 }), 0);
  assert.equal(computeCacheHitRate({ inputTokens: 100, cachedTokens: 942, cacheWriteTokens: 0 }), 90.4);
  assert.equal(
    computeCacheHitRate({ inputTokens: 1000, cachedTokens: 942 }, { inputIncludesCached: true }),
    94.2,
  );
  assert.equal(
    computeCacheHitRate({ inputTokens: 100, cachedTokens: 9400, cacheWriteTokens: 500 }, { inputIncludesCached: false }),
    94,
  );
});
