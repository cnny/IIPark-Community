import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { translate, type Translate } from '../../shared/i18n.js'
import { captureMainMessage, displayMainMessage } from '../../shared/main-display.js'
import type { AgentAccountItem, AgentStreamEvent, CompactSessionResult, LocalSession, ProviderAccountsSnapshot, SendMessageResult } from '../../shared/types.js'
import { getLanguage, useLanguage, type Locale } from './i18n.js'

type CachedError = string | (() => string)
type ErrorText = string | null | ((translate: Translate, locale: Locale) => string)

// A failed action can cross a component boundary (e.g. send -> composer).
// Preserve the distinction between deferred app copy and a literal diagnostic
// when the composer catches the action as an exception.
class ActionError extends Error {
  constructor(readonly display: CachedError) {
    super(errorText(display))
  }
}

function cachedNotice(input: unknown) {
  const source = captureMainMessage(input)
  if (source) return (_translate?: Translate, locale = getLanguage().locale) => displayMainMessage(locale, source)
}

// A resolved result can contain arbitrary provider output, even a complete
// Electron error string. Only its separate notice field carries provenance.
export function resultError(error: string | null | undefined, notice?: string) {
  return cachedNotice(notice) ?? error ?? ''
}

export function actionError(fallback: (translate: Translate) => string, result?: { mainNotice?: string; error?: string }) {
  return new ActionError(resultError(result?.error, result?.mainNotice) || (() => fallback(getLanguage().t)))
}

export function sessionActionError(fallback: (translate: Translate) => string, result: SendMessageResult | CompactSessionResult) {
  return actionError(fallback, result)
}

// Capture only at an IPC boundary, before Electron's error prefix is stripped.
// Keep the validated notice, never the exception or its stack, in UI state.
export function ipcError(err: unknown): CachedError {
  if (err instanceof ActionError) return err.display
  const display = cachedNotice(err)
  if (display) return display
  const text = err instanceof Error ? err.message : String(err)
  // Ignore unknown markers for translation. Hide the internal type even when
  // an older renderer receives an unknown key or a mismatched template.
  return text.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    .replace(/^IIPark_[\w-]+Error: /, '')
}

export function errorText(message: CachedError): string {
  return typeof message === 'function' ? message() : message
}

// Only pass a dedicated notice field. A provider's original diagnostic, label
// or resource title can itself be identical to a complete application marker.
export function noticeText(locale: Locale, notice?: string) {
  const source = captureMainMessage(notice)
  return source ? displayMainMessage(locale, source) : undefined
}

export function sessionErrorText(locale: Locale, session: Pick<LocalSession, 'lastError' | 'lastErrorNotice'>) {
  return noticeText(locale, session.lastErrorNotice) ?? session.lastError
}

// The diagnostic listener and transcript watcher share one IPC subscription.
type SessionListener = (event: AgentStreamEvent) => void
const listeners = new Set<SessionListener>()
let unsubscribe: (() => void) | undefined
export function subscribeWorkSession(listener: SessionListener) {
  listeners.add(listener)
  unsubscribe ??= window.iipark.sessions.onEvent(event => {
    for (const receive of listeners) receive(event)
  })
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    unsubscribe?.()
    unsubscribe = undefined
  }
}

// Remember when a read began, without writing transient UI state to the session.
let sequence = 0
const readOrder = new WeakMap<LocalSession, number>()

export function stampWorkSession(session: LocalSession) {
  readOrder.set(session, ++sequence)
}

export function readWorkSession(id: string) {
  const order = ++sequence
  const read = window.iipark.sessions.get(id)
  // Observe the original promise before the watcher resumes. It handles
  // rejections itself and serializes any queued follow-up read.
  void read.then(session => {
    if (session) readOrder.set(session, order)
  }, () => {})
  return read
}

type Diagnostic = Pick<LocalSession, 'lastError' | 'lastErrorNotice'>
type StreamFailure = Diagnostic & { id: string; order: number; queue: boolean; baseline?: Diagnostic }

// Subscribe before the initial read. Only show events once the caller has
// confirmed the session's owner. A queue failure may never enter a snapshot.
export function useWorkError(session?: LocalSession | null, id = session?.id) {
  const { locale } = useLanguage()
  const [failure, setFailure] = useState<StreamFailure>()
  const latest = useRef<Diagnostic | undefined>(undefined)
  useLayoutEffect(() => {
    setFailure(undefined)
    latest.current = undefined
    if (!id) return
    return subscribeWorkSession(event => {
      if (event.sessionId !== id) return
      const queue = event.type === 'queue_updated'
      if (!queue && event.type !== 'turn_failed' && event.type !== 'turn_preparing' &&
          event.type !== 'turn_started' && event.type !== 'turn_completed') return
      const state = { id, order: ++sequence, baseline: latest.current, queue: false }
      if (queue || event.type === 'turn_failed') {
        if (event.error || event.mainNotice) {
          setFailure({ ...state, queue, lastError: event.error, lastErrorNotice: event.mainNotice })
        } else if (queue) {
          setFailure(old => old?.queue ? state : old)
        }
      } else {
        // A retry or success must hide the previous error even before the read finishes.
        setFailure(state)
      }
    })
  }, [id])

  useLayoutEffect(() => {
    if (!session || session.id !== id) return
    const current = { lastError: session.lastError, lastErrorNotice: session.lastErrorNotice }
    latest.current = current
    const order = readOrder.get(session)
    setFailure(old => {
      if (!old || old.id !== id) return old
      const previous = old.baseline
      if (previous?.lastErrorNotice === current.lastErrorNotice &&
          (current.lastErrorNotice || (previous?.lastError ?? '') === (current.lastError ?? ''))) return old
      // A read already in flight when the event arrived can only establish
      // its baseline. A later change, including a cleared diagnostic, wins.
      return order != null && order < old.order ? { ...old, baseline: current } : undefined
    })
  }, [session, id])

  if (!session || session.id !== id) return
  if (failure?.id === id) return sessionErrorText(locale, failure) ?? ''
  return sessionErrorText(locale, session)
}

type AccountFailure = Pick<ProviderAccountsSnapshot,
  'loadError' | 'loadErrorNotice' | 'unsupportedReason' | 'unsupportedReasonNotice'>

export function accountErrorText(locale: Locale, profile: AccountFailure) {
  const notice = profile.loadError ? profile.loadErrorNotice : profile.unsupportedReasonNotice
  return noticeText(locale, notice) ?? (profile.loadError || profile.unsupportedReason)
}

export function accountLabelText(locale: Locale, account: Pick<AgentAccountItem, 'provider' | 'label' | 'labelNotice' | 'displayName' | 'email' | 'local'>) {
  if (account.local) return translate(locale, 'providers.localAccount') + ' · ' + account.label
  if (account.provider !== 'workbuddy' || account.displayName?.trim() || account.email?.trim()) return account.label
  return noticeText(locale, account.labelNotice) ?? account.label
}

// App errors can be redrawn in another language. Treat external errors as opaque text.
export function useLocalizedError() {
  const { t, locale } = useLanguage()
  const [message, update] = useState<ErrorText>(null)
  const setError = useCallback((value: ErrorText) => update(() => value), [])
  return [typeof message === 'function' ? message(t, locale) : message ?? '', setError] as const
}
