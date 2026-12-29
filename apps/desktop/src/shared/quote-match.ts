const CJK_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const CJK_GLOBAL_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const QUOTE_STRIP_RE = /["'`“”‘’「」『』《》〈〉]/g
const QUOTE_CHAR_RE = /["'`“”‘’「」『』《》〈〉]/
const NON_QUOTE_CONTENT_RE = /["'`“”‘’「」『』《》〈〉\s]+/g
const COMBINING_MARK_RE = /\p{M}/u
const PUNCT_TRIM_SPACE_RE = /^[,.;:!?()[\]]$/

const QUOTE_NORMALIZE_MAP: Record<string, string> = {
  '“': '"',
  '”': '"',
  '「': '"',
  '」': '"',
  '『': '"',
  '』': '"',
  '《': '"',
  '》': '"',
  '〈': '"',
  '〉': '"',
  '‘': "'",
  '’': "'"
}

const PUNCT_NORMALIZE_MAP: Record<string, string> = {
  '。': '.',
  '、': ',',
  '—': '-',
  '–': '-'
}

const OUTER_QUOTE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
  ['〈', '〉']
]

interface NormalizedToken {
  ch: string
  start: number
  end: number
  isSpace: boolean
}

function stripOuterQuotes(raw: string): string {
  let current = raw.trim()
  while (current.length >= 2) {
    const pair = OUTER_QUOTE_PAIRS.find(([open, close]) => current.startsWith(open) && current.endsWith(close))
    if (!pair) break
    current = current.slice(pair[0].length, current.length - pair[1].length).trim()
  }
  return current
}

function isHangulLeadingJamo(cp: number): boolean {
  return cp >= 0x1100 && cp <= 0x1112
}

function isHangulVowelJamo(cp: number): boolean {
  return cp >= 0x1161 && cp <= 0x1175
}

function isHangulTrailingJamo(cp: number): boolean {
  return cp >= 0x11a8 && cp <= 0x11c2
}

function isHangulLvSyllable(cp: number): boolean {
  return cp >= 0xac00 && cp <= 0xd7a3 && (cp - 0xac00) % 28 === 0
}

function normalizeWithMap(
  source: string,
  stripQuotes: boolean
): { norm: string; starts: number[]; ends: number[] } {
  const rawTokens: NormalizedToken[] = []
  let i = 0
  while (i < source.length) {
    const segStart = i
    const cp = source.codePointAt(i)!
    i += cp > 0xffff ? 2 : 1
    // Group canonical Hangul Jamo sequences (L + V [+ T] or LV + T) before NFKC
    // so NFD/NFC Hangul composition matches whole-string normalizeQuoteText().
    if (isHangulLeadingJamo(cp) && i < source.length) {
      const vowelCp = source.codePointAt(i)!
      if (isHangulVowelJamo(vowelCp)) {
        i += 1
        if (i < source.length && isHangulTrailingJamo(source.codePointAt(i)!)) {
          i += 1
        }
      }
    } else if (isHangulLvSyllable(cp) && i < source.length) {
      if (isHangulTrailingJamo(source.codePointAt(i)!)) {
        i += 1
      }
    }
    while (i < source.length) {
      const nextCp = source.codePointAt(i)!
      const nextLen = nextCp > 0xffff ? 2 : 1
      const nextChar = source.slice(i, i + nextLen)
      if (!COMBINING_MARK_RE.test(nextChar)) break
      i += nextLen
    }
    const segEnd = i
    const nfkc = source.slice(segStart, segEnd).normalize('NFKC')

    for (const ch of nfkc) {
      if (stripQuotes && QUOTE_CHAR_RE.test(ch)) continue
      const mapped = !stripQuotes && ch in QUOTE_NORMALIZE_MAP
        ? QUOTE_NORMALIZE_MAP[ch]!
        : PUNCT_NORMALIZE_MAP[ch] ?? ch

      for (const outCh of mapped) {
        if (/\s/.test(outCh)) {
          const prev = rawTokens[rawTokens.length - 1]
          if (prev?.isSpace) {
            prev.end = segEnd
          } else {
            rawTokens.push({ ch: ' ', start: segStart, end: segEnd, isSpace: true })
          }
        } else {
          rawTokens.push({ ch: outCh, start: segStart, end: segEnd, isSpace: false })
        }
      }
    }
  }

  let norm = ''
  const starts: number[] = []
  const ends: number[] = []
  for (let idx = 0; idx < rawTokens.length; idx++) {
    const tok = rawTokens[idx]!
    if (tok.isSpace) {
      const prev = rawTokens[idx - 1]
      const next = rawTokens[idx + 1]
      if (!prev || !next) continue
      if (PUNCT_TRIM_SPACE_RE.test(prev.ch) || PUNCT_TRIM_SPACE_RE.test(next.ch)) continue
    }
    norm += tok.ch
    for (let k = 0; k < tok.ch.length; k++) {
      starts.push(tok.start)
      ends.push(tok.end)
    }
  }

  return { norm, starts, ends }
}

function matchNormalizedSlice(
  text: string,
  query: string,
  stripQuotes: boolean,
  maxLen: number
): string | undefined {
  const qNorm = normalizeWithMap(query, stripQuotes).norm
  if (!qNorm) return undefined
  const tMap = normalizeWithMap(text, stripQuotes)
  let searchFrom = 0
  while (searchFrom <= tMap.norm.length - qNorm.length) {
    const pos = tMap.norm.indexOf(qNorm, searchFrom)
    if (pos < 0) return undefined
    const endPos = pos + qNorm.length - 1
    const start = tMap.starts[pos]!
    const end = tMap.ends[endPos]!
    // Reject partial matches that cut into the middle of a single source character's
    // multi-character NFKC expansion (e.g. "ile" inside "ﬁle", or "." inside "…").
    const cutsStart =
      pos > 0 && tMap.starts[pos - 1] === start && tMap.ends[pos - 1] === tMap.ends[pos]
    const cutsEnd =
      endPos + 1 < tMap.norm.length &&
      tMap.starts[endPos + 1] === tMap.starts[endPos] &&
      tMap.ends[endPos + 1] === end
    if (!cutsStart && !cutsEnd) {
      const slice = text.slice(start, end).trim()
      if (slice && slice.length <= maxLen && text.includes(slice)) return slice
    }
    searchFrom = pos + 1
  }
  return undefined
}

/**
 * Normalizes text for quote matching: NFKC normalization, stripping quote marks,
 * unifying CJK/ASCII punctuation, collapsing whitespace, and removing whitespace
 * adjacent to punctuation.
 */
export function normalizeQuoteText(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(QUOTE_STRIP_RE, '')
    .replace(/。/g, '.')
    .replace(/[、]/g, ',')
    .replace(/[—–]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/\s*([,.;:!?()[\]])\s*/g, '$1')
    .trim()
}

/**
 * Matches a model-supplied quote against original text (exact substring first, then
 * stripping matched outer quotes, then index-mapped normalized matching) and returns
 * the verbatim slice from `text` bounded by `maxLen`.
 */
export function findVerbatimQuote(text: string, rawQuote: string, maxLen = 240): string | undefined {
  if (!text || !rawQuote || maxLen <= 0) return undefined
  const trimmed = rawQuote.trim()
  if (!trimmed || !trimmed.replace(NON_QUOTE_CONTENT_RE, '')) return undefined

  if (trimmed.length <= maxLen && text.includes(trimmed)) return trimmed

  const unwrapped = stripOuterQuotes(trimmed)
  if (unwrapped && unwrapped !== trimmed && unwrapped.length <= maxLen && text.includes(unwrapped)) {
    return unwrapped
  }

  // Prefer quote-preserving normalization first so matched quotes inside `text` remain balanced.
  const preserved = matchNormalizedSlice(text, trimmed, false, maxLen)
  if (preserved) return preserved
  if (unwrapped && unwrapped !== trimmed) {
    const preservedUnwrapped = matchNormalizedSlice(text, unwrapped, false, maxLen)
    if (preservedUnwrapped) return preservedUnwrapped
  }

  return matchNormalizedSlice(text, trimmed, true, maxLen)
}

/**
 * Verifies that `quote` is a substantive verbatim excerpt from the current owner
 * message, tolerating CJK/ASCII punctuation, quote marks, and whitespace
 * normalization while blocking 1-character or punctuation-only substring bypasses.
 */
export function hasValidOwnerQuote(ownerText: string, quote: string): boolean {
  const normOwner = normalizeQuoteText(ownerText)
  const normQuote = normalizeQuoteText(quote)
  if (!normOwner || !normQuote) return false
  if (!normOwner.includes(normQuote)) return false
  if (normQuote === normOwner) return true
  const substantive = normQuote.replace(/[\p{P}\p{S}\s]+/gu, '')
  if (!substantive) return false
  if (CJK_RE.test(substantive)) {
    const cjkCount = substantive.match(CJK_GLOBAL_RE)?.length ?? 0
    return cjkCount >= 2 || substantive.length >= 4
  }
  return substantive.length >= 4
}
