// Validates persisted or external IANA timezone identifiers before passing them to Intl.
// Corrupted or deprecated persisted city.timezone values fall back gracefully to the host
// timezone instead of throwing RangeError during render and triggering a crash loop.

const MAX_CACHE_ENTRIES = 128
const validatedTimeZones = new Map<string, boolean>()

export function safeTimeZone(tz?: string | null): string | undefined {
  if (typeof tz !== 'string') return undefined
  const trimmed = tz.trim()
  if (!trimmed) return undefined
  const cached = validatedTimeZones.get(trimmed)
  if (cached !== undefined) return cached ? trimmed : undefined
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: trimmed })
    if (validatedTimeZones.size >= MAX_CACHE_ENTRIES) validatedTimeZones.clear()
    validatedTimeZones.set(trimmed, true)
    return trimmed
  } catch {
    if (validatedTimeZones.size >= MAX_CACHE_ENTRIES) validatedTimeZones.clear()
    validatedTimeZones.set(trimmed, false)
    return undefined
  }
}

export function safeDateTimeFormat(
  locales?: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const timeZone = options?.timeZone ? safeTimeZone(options.timeZone) : undefined
  const nextOptions = options ? { ...options, timeZone } : undefined
  try {
    return new Intl.DateTimeFormat(locales, nextOptions)
  } catch {
    const fallbackOptions = options ? { ...options, timeZone: undefined } : undefined
    try {
      return new Intl.DateTimeFormat(locales, fallbackOptions)
    } catch {
      return new Intl.DateTimeFormat(undefined, fallbackOptions)
    }
  }
}

const MAX_EPOCH_MS = 8.64e15

export function safeFormatTime(
  value: Date | number,
  locales?: Intl.LocalesArgument,
  options?: Intl.DateTimeFormatOptions
): string {
  const ts = value instanceof Date ? value.getTime() : value
  if (typeof ts !== 'number' || !Number.isFinite(ts) || Math.abs(ts) > MAX_EPOCH_MS) {
    return ''
  }
  try {
    return safeDateTimeFormat(locales, options).format(ts)
  } catch {
    return ''
  }
}
