import { useCallback, useState } from 'react'
import type { Translate } from '../../shared/i18n.js'
import { captureMainMessage, displayMainMessage } from '../../shared/main-display.js'
import type { LocalSession, ProviderAccountsSnapshot } from '../../shared/types.js'
import { getLanguage, useLanguage, type Locale } from './i18n.js'

type CachedError = string | (() => string)
type ErrorText = string | null | ((translate: Translate, locale: Locale) => string)

// A failed action can cross a component boundary (e.g. send -> composer).
// Keep opaque result.error separate from a marked IPC notice, even if it looks like one.
class ActionError extends Error {
  constructor(readonly display: CachedError) {
    super(errorText(display))
  }
}

export function actionError(fallback: (translate: Translate) => string, result?: { mainNotice?: string; error?: string }) {
  return new ActionError(result?.mainNotice ? ipcError(result.mainNotice)
    : result?.error || (() => fallback(getLanguage().t)))
}

// Capture only at an IPC boundary, before Electron's error prefix is stripped.
// Keep the validated notice, never the exception or its stack, in UI state.
export function ipcError(err: unknown): CachedError {
  if (err instanceof ActionError) return err.display
  const source = captureMainMessage(err)
  if (source) return (_translate?: Translate, locale = getLanguage().locale) => displayMainMessage(locale, source)
  const text = err instanceof Error ? err.message : String(err)
  // Ignore unknown markers for translation. Hide the internal type even when
  // an older renderer receives an unknown key or a mismatched template.
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    .replace(/^IIPark_[\w-]+Error: /, '')
}

export function errorText(message: CachedError): string {
  return typeof message === 'function' ? message() : message
}

// Only the companion notice has application provenance. The original session
// diagnostic can contain arbitrary provider output, even text resembling a tag.
export function sessionErrorText(locale: Locale, session: Pick<LocalSession, 'lastError' | 'lastErrorNotice'>) {
  const notice = captureMainMessage(session.lastErrorNotice)
  return notice ? displayMainMessage(locale, notice) : session.lastError
}

type AccountFailure = Pick<ProviderAccountsSnapshot,
  'loadError' | 'loadErrorNotice' | 'unsupportedReason' | 'unsupportedReasonNotice'>

export function accountErrorText(locale: Locale, profile: AccountFailure) {
  const notice = captureMainMessage(profile.loadError ? profile.loadErrorNotice : profile.unsupportedReasonNotice)
  return notice ? displayMainMessage(locale, notice) : profile.loadError || profile.unsupportedReason
}

// App errors can be redrawn in another language. Treat external errors as opaque text.
export function useLocalizedError() {
  const { t, locale } = useLanguage()
  const [message, update] = useState<ErrorText>(null)
  const setError = useCallback((value: ErrorText) => update(() => value), [])
  return [typeof message === 'function' ? message(t, locale) : message ?? '', setError] as const
}
