import { readTokenUsage, type TokenUsage } from '@iipark/protocol';

// Codex repeats cumulative thread snapshots. Cached and reasoning tokens are
// subsets of input and output, not additional contributions to the total.
export function codexUsageDelta(end?: TokenUsage | null, start?: TokenUsage | null): TokenUsage | null {
  if (!end || !start || end.totalTokens < start.totalTokens) return null;
  const delta = (a: number | null, b: number | null) =>
    a !== null && b !== null && a >= b ? a - b : null;
  return {
    inputTokens: delta(end.inputTokens, start.inputTokens),
    outputTokens: delta(end.outputTokens, start.outputTokens),
    cachedTokens: delta(end.cachedTokens, start.cachedTokens),
    reasoningTokens: delta(end.reasoningTokens, start.reasoningTokens),
    totalTokens: end.totalTokens - start.totalTokens,
  };
}

export function combineCodexUsage(a: TokenUsage | null, b: TokenUsage | null): TokenUsage | null {
  if (!a || !b) return a ?? b;
  const sum = (x: number | null, y: number | null) => x !== null && y !== null ? x + y : null;
  return {
    inputTokens: sum(a.inputTokens, b.inputTokens),
    outputTokens: sum(a.outputTokens, b.outputTokens),
    cachedTokens: sum(a.cachedTokens, b.cachedTokens),
    reasoningTokens: sum(a.reasoningTokens, b.reasoningTokens),
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

// Each native thread has its own cumulative counter across follow-ups.
export class CodexThreadUsage {
  private previous: TokenUsage | null = null;
  private baseline: TokenUsage | null = null;

  constructor(private readonly spawnedHere: boolean) {}

  get usage(): TokenUsage | null {
    if (this.spawnedHere) return this.previous;
    // A baseline alone is not evidence of usage in this execution.
    if (this.previous?.totalTokens === this.baseline?.totalTokens) return null;
    return codexUsageDelta(this.previous, this.baseline);
  }

  update(tokenUsage: unknown): TokenUsage | null {
    if (!tokenUsage || typeof tokenUsage !== 'object') return null;
    const { total, last } = tokenUsage as Record<string, unknown>;
    const next = readTokenUsage(total);
    if (!next || (this.previous && next.totalTokens <= this.previous.totalTokens)) return null;
    const previous = this.previous;
    this.previous = next;
    if (previous) return codexUsageDelta(next, previous);
    // Reattaching to an existing thread can replay its entire history.
    if (this.spawnedHere) return next;
    const latest = readTokenUsage(last);
    this.baseline = codexUsageDelta(next, latest) ?? next;
    return this.usage;
  }
}
