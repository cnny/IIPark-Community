import { redactSecretsInText } from '@iipark/protocol'

export const MAX_TRACKED_TOOL_OUTPUT_CHARS = 64_000
const REDACT_BOUNDARY_OVERLAP_CHARS = 512
const MAX_UNCOMMITTED_LINE_CHARS = 4_096
const MAX_PEM_LOOKBACK_CHARS = 32_768
const PREFIX_CHECK_CHARS = 64
const FAST_MEDIA_HASH_THRESHOLD_BYTES = 4_096
const FAST_MEDIA_SAMPLE_CHARS = 64

const PEM_MARKER_RE = /-----|\u2010|\u2011|\u2012|\u2013|\u2014|\u2015|\u2212|\uFE58|\uFE63|\uFF0D/
const PEM_BEGIN_RE = /-{5}\s*BEGIN\b/gi
const PEM_END_RE = /-{5}\s*END\b/gi

function hasUnclosedPemHeader(text: string): boolean {
  if (!PEM_MARKER_RE.test(text)) return false
  const normalized = text.normalize('NFKC')
  const begins = normalized.match(PEM_BEGIN_RE)?.length ?? 0
  if (begins === 0) return false
  const ends = normalized.match(PEM_END_RE)?.length ?? 0
  return begins > ends
}

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length)
  let i = 0
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++
  return i
}

/**
 * O(delta) secret redactor for cumulative streaming tool outputs.
 *
 * Commits complete redacted lines into a bounded tail buffer and only re-scans
 * the trailing uncommitted line (or active multi-line PEM block / fixed overlap
 * margin for newline-free streams), avoiding O(N^2) full-buffer regex scans and
 * unbounded string retention.
 */
export class IncrementalTextRedactor {
  private prevRawLen = 0
  private prevRawHead = ''
  private prevRawTail = ''
  private committedRawLen = 0
  private committedRedactedTail = ''
  private prevWindowRedacted = ''
  private openPem = false
  private readonly maxOutputChars: number

  constructor(maxOutputChars = MAX_TRACKED_TOOL_OUTPUT_CHARS) {
    this.maxOutputChars = Math.max(4_096, maxOutputChars)
  }

  public get output(): string {
    const combined = this.committedRedactedTail + this.prevWindowRedacted
    return combined.length > this.maxOutputChars ? combined.slice(-this.maxOutputChars) : combined
  }

  public update(rawCombined: string): { output: string; delta: string } {
    if (!rawCombined) {
      return { output: this.output, delta: '' }
    }

    const isSameOrAppend =
      this.prevRawLen > 0 &&
      rawCombined.length >= this.prevRawLen &&
      rawCombined.startsWith(this.prevRawHead) &&
      rawCombined.slice(this.prevRawLen - this.prevRawTail.length, this.prevRawLen) ===
        this.prevRawTail

    if (isSameOrAppend) {
      if (rawCombined.length === this.prevRawLen) {
        return { output: this.output, delta: '' }
      }
      return this.applyAppend(rawCombined)
    }

    return this.applyReset(rawCombined)
  }

  private applyAppend(rawCombined: string): { output: string; delta: string } {
    const windowStart = Math.min(this.committedRawLen, rawCombined.length)
    const windowRaw = rawCombined.slice(windowStart)
    const windowRedacted = redactSecretsInText(windowRaw)

    let delta = ''
    if (windowRedacted !== this.prevWindowRedacted) {
      if (windowRedacted.startsWith(this.prevWindowRedacted)) {
        delta = windowRedacted.slice(this.prevWindowRedacted.length)
      } else {
        const cp = commonPrefixLength(this.prevWindowRedacted, windowRedacted)
        delta = windowRedacted.slice(cp)
      }
    }

    this.prevRawLen = rawCombined.length
    this.prevRawTail = rawCombined.slice(-REDACT_BOUNDARY_OVERLAP_CHARS)
    this.prevWindowRedacted = windowRedacted

    this.tryCommitWindow(windowStart, windowRaw, windowRedacted)
    return { output: this.output, delta }
  }

  private applyReset(rawCombined: string): { output: string; delta: string } {
    const prevOutput = this.output
    const maxScan = this.maxOutputChars * 2
    const scanStart =
      rawCombined.length > maxScan ? rawCombined.length - maxScan : 0
    const scannedRaw = scanStart > 0 ? rawCombined.slice(scanStart) : rawCombined
    const scannedRedacted = redactSecretsInText(scannedRaw)

    this.prevRawLen = rawCombined.length
    this.prevRawHead = rawCombined.slice(0, PREFIX_CHECK_CHARS)
    this.prevRawTail = rawCombined.slice(-REDACT_BOUNDARY_OVERLAP_CHARS)
    this.committedRawLen = scanStart
    this.committedRedactedTail = ''
    this.prevWindowRedacted = scannedRedacted
    this.openPem = false

    this.tryCommitWindow(scanStart, scannedRaw, scannedRedacted)

    const nextOutput = this.output
    let delta = ''
    if (nextOutput && nextOutput !== prevOutput) {
      delta =
        prevOutput && nextOutput.startsWith(prevOutput)
          ? nextOutput.slice(prevOutput.length)
          : nextOutput
    }
    return { output: nextOutput, delta }
  }

  private tryCommitWindow(windowStart: number, windowRaw: string, windowRedacted: string): void {
    this.openPem = hasUnclosedPemHeader(windowRaw)
    if (this.openPem && windowRaw.length <= MAX_PEM_LOOKBACK_CHARS) {
      return
    }

    const lastNl = windowRaw.lastIndexOf('\n')
    if (lastNl >= 0) {
      // Keep the trailing incomplete line uncommitted so tokens crossing chunks re-scan cleanly.
      const commitRawEnd = lastNl + 1
      const hasPemMarker = PEM_MARKER_RE.test(windowRaw)
      if (!hasPemMarker) {
        const lastRedactedNl = windowRedacted.lastIndexOf('\n')
        if (lastRedactedNl >= 0) {
          this.appendCommitted(windowRedacted.slice(0, lastRedactedNl + 1))
          this.committedRawLen = windowStart + commitRawEnd
          this.prevWindowRedacted = windowRedacted.slice(lastRedactedNl + 1)
          return
        }
      } else if (!this.openPem) {
        // PEM block has closed; commit the complete lines cleanly by redacting the suffix separately.
        const remainingRaw = windowRaw.slice(commitRawEnd)
        const remainingRedacted = remainingRaw ? redactSecretsInText(remainingRaw) : ''
        const committedRedacted = remainingRedacted
          ? windowRedacted.endsWith(remainingRedacted)
            ? windowRedacted.slice(0, windowRedacted.length - remainingRedacted.length)
            : redactSecretsInText(windowRaw.slice(0, commitRawEnd))
          : windowRedacted
        this.appendCommitted(committedRedacted)
        this.committedRawLen = windowStart + commitRawEnd
        this.prevWindowRedacted = remainingRedacted
        return
      }
    }

    // Newline-free stream (e.g., minified JSON / long single line): commit beyond overlap window.
    if (windowRaw.length > MAX_UNCOMMITTED_LINE_CHARS) {
      const cut = windowRaw.length - REDACT_BOUNDARY_OVERLAP_CHARS
      const committedPart = redactSecretsInText(windowRaw.slice(0, cut))
      const suffixPart = redactSecretsInText(windowRaw.slice(cut))
      this.appendCommitted(committedPart)
      this.committedRawLen = windowStart + cut
      this.prevWindowRedacted = suffixPart
      this.openPem = hasUnclosedPemHeader(windowRaw.slice(cut))
    }
  }

  private appendCommitted(chunk: string): void {
    if (!chunk) return
    const next = this.committedRedactedTail + chunk
    this.committedRedactedTail =
      next.length > this.maxOutputChars ? next.slice(-this.maxOutputChars) : next
  }
}

/**
 * Computes an O(1) fast-path deduplication key for repeated ACP tool media blocks
 * before invoking full-buffer SHA-256 on multi-MB base64 payloads.
 * Returns `null` for small inline payloads where SHA-256 is already negligible.
 */
export function buildFastMediaDedupeKey(block: Record<string, unknown>): string | null {
  const mime = typeof block.mimeType === 'string' ? block.mimeType : ''
  if (typeof block.data === 'string') {
    const data = block.data
    if (data.length < FAST_MEDIA_HASH_THRESHOLD_BYTES) return null
    const len = data.length
    const s0 = data.slice(0, FAST_MEDIA_SAMPLE_CHARS)
    const s1 = data.slice(len >>> 2, (len >>> 2) + FAST_MEDIA_SAMPLE_CHARS)
    const s2 = data.slice(len >>> 1, (len >>> 1) + FAST_MEDIA_SAMPLE_CHARS)
    const s3 = data.slice((len * 3) >>> 2, ((len * 3) >>> 2) + FAST_MEDIA_SAMPLE_CHARS)
    const s4 = data.slice(-FAST_MEDIA_SAMPLE_CHARS)
    return `d:${len}:${mime}:${s0}:${s1}:${s2}:${s3}:${s4}`
  }
  if (typeof block.uri === 'string' && block.uri.length > 0) {
    return `u:${mime}:${block.uri}`
  }
  return null
}
