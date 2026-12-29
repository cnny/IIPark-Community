import { z } from 'zod';
import {
  AgentKindSchema,
  CANONICAL_GIT_REMOTE_REGEX,
  IdSchema,
  parseNetworkGitRemote,
} from './common.js';

const count = z.number().int().nonnegative().safe();
export const TokenUsageSchema = z.object({
  inputTokens: count.nullable(),
  outputTokens: count.nullable(),
  cachedTokens: count.nullable(),
  cacheWriteTokens: count.nullable().optional(),
  reasoningTokens: count.nullable(),
  totalTokens: count,
});
export type TokenUsage = z.infer<typeof TokenUsageSchema>;

export interface ReadTokenUsageOptions {
  /**
   * Explicitly indicate whether the provider's `inputTokens` already includes `cachedTokens`
   * (`true` for OpenAI/Codex; `false` for Anthropic/AGY uncached-only `inputTokens`).
   */
  inputIncludesCached?: boolean;
}

export { computeCacheHitRate, type CacheHitRateInput } from './usage-metrics.js';

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Only decode model usage, never context occupancy (used/size) or quota windows. */
export function readTokenUsage(value: unknown, options?: ReadTokenUsageOptions): TokenUsage | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const inputDetails =
    asRecord(raw.input_tokens_details) ??
    asRecord(raw.prompt_tokens_details) ??
    asRecord(raw.inputTokensDetails) ??
    asRecord(raw.promptTokensDetails);
  const outputDetails =
    asRecord(raw.output_tokens_details) ??
    asRecord(raw.completion_tokens_details) ??
    asRecord(raw.outputTokensDetails) ??
    asRecord(raw.completionTokensDetails);

  const input = raw.inputTokens ?? raw.input_tokens ?? raw.promptTokens ?? raw.prompt_tokens;
  const output = raw.outputTokens ?? raw.output_tokens ?? raw.completionTokens ?? raw.completion_tokens;
  const cached =
    raw.cachedInputTokens ??
    raw.cachedReadTokens ??
    raw.cached_input_tokens ??
    raw.cache_read_tokens ??
    raw.cache_read_input_tokens ??
    raw.cacheReadInputTokens ??
    raw.cached_tokens ??
    raw.cachedTokens ??
    inputDetails?.cached_tokens ??
    inputDetails?.cachedTokens;
  const cacheWrite =
    raw.cacheWriteTokens ??
    raw.cachedWriteTokens ??
    raw.cache_write_tokens ??
    raw.cache_creation_input_tokens ??
    raw.cacheCreationInputTokens;
  const reasoning =
    raw.reasoningOutputTokens ??
    raw.thoughtTokens ??
    raw.reasoning_output_tokens ??
    raw.thinking_tokens ??
    raw.reasoningTokens ??
    raw.reasoning_tokens ??
    outputDetails?.reasoning_tokens ??
    outputDetails?.reasoningTokens;

  const explicitTotal = raw.totalTokens ?? raw.total_tokens;
  let totalTokens: unknown = explicitTotal;
  if (totalTokens === undefined || totalTokens === null) {
    if (typeof input === 'number' && typeof output === 'number') {
      const hasAnthropicUncachedKey =
        raw.cache_read_input_tokens !== undefined ||
        raw.cacheReadInputTokens !== undefined ||
        raw.cache_creation_input_tokens !== undefined ||
        raw.cacheCreationInputTokens !== undefined;
      const cacheWriteNum = typeof cacheWrite === 'number' ? cacheWrite : 0;
      const cachedNum = typeof cached === 'number' ? cached : 0;
      const inputIsUncachedOnly =
        options?.inputIncludesCached !== undefined
          ? !options.inputIncludesCached
          : hasAnthropicUncachedKey || cacheWriteNum > 0 || cachedNum > input;
      const effectiveInput = input + (inputIsUncachedOnly ? cachedNum : 0) + cacheWriteNum;
      totalTokens = effectiveInput + output;
    } else {
      totalTokens = null;
    }
  }

  const candidate: Record<string, unknown> = {
    inputTokens: input ?? null,
    outputTokens: output ?? null,
    cachedTokens: cached ?? null,
    reasoningTokens: reasoning ?? null,
    totalTokens,
  };
  if (cacheWrite !== undefined) {
    candidate.cacheWriteTokens = cacheWrite;
  }
  const result = TokenUsageSchema.safeParse(candidate);
  return result.success ? result.data : null;
}

// Send only a canonical network repository identifier, never a local path or URL credentials.
const gitRemoteSchema = z
  .string()
  .max(500)
  .regex(CANONICAL_GIT_REMOTE_REGEX);
export function usageGitRemote(origin: string): string | null {
  return parseNetworkGitRemote(origin);
}

const report = z.object({
  occurredAt: z.string().datetime().optional(),
  gitRemote: z.union([gitRemoteSchema, z.literal('').transform(() => null)]).nullable(),
  usage: TokenUsageSchema.nullable(),
});
export const DesktopUsageReportSchema = report.extend({
  eventId: z.string().uuid(),
  nodeId: IdSchema.optional(),
  agentKind: AgentKindSchema,
  modelId: z.string().max(250).nullable(),
  requirementId: IdSchema.nullable(),
  isBackground: z.boolean(),
});
export type DesktopUsageReport = z.infer<typeof DesktopUsageReportSchema>;

export const ConnectorUsageReportSchema = report.extend({
  jobId: IdSchema,
  attempt: z.number().int().positive(),
});
export type ConnectorUsageReport = z.infer<typeof ConnectorUsageReportSchema>;
