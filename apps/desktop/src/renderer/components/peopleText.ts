import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol/i18n'
import { captureMainMessage, displayMainMessage, mainErrorName } from '../../shared/main-display.js'
import type { EmployeePersona, SecretaryMessage, SecretaryThread } from '../../shared/company.js'
import type { Translate } from '../../shared/i18n.js'
import { ipcError } from '../state/useLocalizedError.js'
import { getLanguage, t, type Locale } from '../state/i18n.js'

export const CONVERSATION_KEYS = {
  chat: 'app.chat',
  unread: 'campus.unread',
  approval: 'common.approval',
  cancel: 'common.cancel',
  close: 'common.close',
  failed: 'common.failed',
  rename: 'common.rename',
  retry: 'common.retry',
  save: 'common.save',
  archived: 'people.archived',
  background: 'people.background',
  delete: 'people.delete',
  deleteChat: 'people.deleteChat',
  empty: 'people.empty',
  home: 'people.home',
  manage: 'people.manage',
  name: 'people.name',
  newChat: 'people.newChat',
  pin: 'people.pin',
  processing: 'people.processing',
  readFailed: 'people.readFailed',
  replying: 'people.replying',
  required: 'people.required',
  separate: 'people.separate',
  startChat: 'people.startChat',
  unpin: 'people.unpin',
  archive: 'work.archive',
  restore: 'work.restore'
} as const

// Only for command error fields, never for a message or user-authored card text.
// ipcError keeps the source for displayMainMessage and hides unknown IPC types.
export type CommandFailure = string | ((translate: Translate, locale: Locale) => string)

export function renderFailure(source: CommandFailure, translate: Translate, locale: Locale) {
  return typeof source === 'string' ? source : source(translate, locale)
}

// Unlike thrown IPC errors, result text can be arbitrary provider output,
// even a literal copy of an internal marker. Only inspect its companion field.
export function commandError(locale: Locale, message: string, notice?: string | null) {
  const source = notice && captureMainMessage(notice)
  return source ? displayMainMessage(locale, source) : message
}

export function commandErrors(errors: readonly string[], notices?: readonly (string | null)[]) {
  // The compact array indexes failures, not the original plan items.
  const sources = errors.map((error, i) => ({ error, notice: notices?.[i] }))
  return (_translate: Translate, locale: Locale) =>
    sources.map(({ error, notice }) => commandError(locale, error, notice)).join(' · ')
}

export function secretaryTitle(thread: Pick<SecretaryThread, 'title' | 'titleKind'>, translate: Translate) {
  const { title, titleKind } = thread
  if (titleKind === 'new' && (title === '新对话' || title === 'New thread')) return translate('people.newChat')
  if (titleKind === 'interview' && (title === '招聘面试' || title === 'Interview')) return translate('campus.interview')
  return title
}

export function dispatchFailureText(message: Pick<SecretaryMessage, 'role' | 'dispatchFailure' | 'response' | 'attachments' | 'questions'>,
  translate: Translate, locale: Locale) {
  // The generated receipt has the secretary role. It survives retries and renames.
  const receipt = message.dispatchFailure
  if (!receipt || message.role === 'boss' || message.response || message.attachments || message.questions) return
  const headline = translate('people.directFailed', { name: '\u2068' + receipt.targetName + '\u2069' })
  const reason = commandError(locale, receipt.error || translate('common.retry'), receipt.mainNotice)
  return headline + '\n' + reason
}

// Only controls whether to offer a reload. Display stays with ipcError.
export function notebookConflict(err: unknown, source = ipcError(err)) {
  const notice = captureMainMessage(err)
  if (notice) {
    return SUPPORTED_LOCALE_CODES.some(code =>
      notice.startsWith(mainErrorName('noteConflict', code) + ': ') ||
      notice.startsWith(mainErrorName('noteChanged', code) + ': '))
  }
  // Older notebook commands returned unmarked conflict diagnostics.
  const message = typeof source === 'string' ? source.toLowerCase() : ''
  return ['conflict', 'sha', '变更', '冲突', '更新'].some(word => message.includes(word))
}

export function personaLabel(persona: EmployeePersona) {
  return [t('people.' + persona.gender), t('people.age') + ' ' + persona.age.toLocaleString(getLanguage().intlLocale)].join(' · ')
}
