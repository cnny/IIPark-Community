export interface CacheHitRateInput {
  inputTokens?: number | null;
  cachedTokens?: number | null;
  cacheWriteTokens?: number | null;
  inputIncludesCached?: boolean;
}

/**
 * Computes prompt cache hit rate as a percentage in `[0, 100]` rounded to 1 decimal place.
 * Returns `null` when cache telemetry is absent or total prompt input tokens are `<= 0`.
 */
export function computeCacheHitRate(
  usage: CacheHitRateInput | null | undefined,
  options?: { inputIncludesCached?: boolean },
): number | null {
  if (!usage) return null;
  const input =
    typeof usage.inputTokens === 'number' && Number.isFinite(usage.inputTokens) && usage.inputTokens >= 0
      ? usage.inputTokens
      : null;
  const cached =
    typeof usage.cachedTokens === 'number' && Number.isFinite(usage.cachedTokens) && usage.cachedTokens >= 0
      ? usage.cachedTokens
      : null;
  const cacheWrite =
    typeof usage.cacheWriteTokens === 'number' && Number.isFinite(usage.cacheWriteTokens) && usage.cacheWriteTokens >= 0
      ? usage.cacheWriteTokens
      : 0;
  if (cached === null && cacheWrite === 0) return null;
  const effectiveCached = cached ?? 0;
  const effectiveInput = input ?? 0;
  const explicitIncludes = options?.inputIncludesCached ?? usage.inputIncludesCached;
  const inputIncludesCached =
    explicitIncludes !== undefined
      ? explicitIncludes
      : !(effectiveCached > effectiveInput || cacheWrite > 0);
  const totalInput = inputIncludesCached
    ? Math.max(effectiveInput, effectiveCached) + cacheWrite
    : effectiveInput + effectiveCached + cacheWrite;
  if (totalInput <= 0) return null;
  const clampedCached = Math.min(effectiveCached, totalInput);
  return Math.round((clampedCached / totalInput) * 1000) / 10;
}
