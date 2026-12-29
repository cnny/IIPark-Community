import type { Locale } from '@iipark/protocol/i18n'
import type { MeetingActionItem } from '../../shared/company.js'
import { captureMainMessage, displayMainMessage } from '../../shared/main-display.js'
import { getLanguage } from '../state/i18n.js'
import { ipcError } from '../state/useLocalizedError.js'

export const isolate = (value: string) => '\u2068' + value + '\u2069'

// Preserve only the source, so an open dialog can redraw without retrying.
export function meetingFailure(error: unknown) {
  if (!(error instanceof Error) && typeof error !== 'string') return () => getLanguage().t('main.meetingLoad')
  const cached = ipcError(error)
  return typeof cached === 'function' ? cached : () => cached
}

// Legacy receipts and unmarked provider failures retain their original text.
export function dispatchErrorText(locale: Locale, item: MeetingActionItem) {
  const notice = captureMainMessage(item.dispatchErrorNotice)
  return notice && item.dispatchError ? displayMainMessage(locale, notice) : item.dispatchError
}
