import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { captureMainMessage, mainErrorName } from '../../shared/main-display.js'
import type { EmployeePersona } from '../../shared/company.js'
import type { Translate } from '../../shared/i18n.js'
import { ipcError } from '../state/useLocalizedError.js'
import { getLanguage, t, type Locale } from '../state/i18n.js'

// Only for command error fields, never for a message or user-authored card text.
// ipcError keeps the source for displayMainMessage and hides unknown IPC types.
export type CommandFailure = string | ((translate: Translate, locale: Locale) => string)

export function renderFailure(source: CommandFailure, translate: Translate, locale: Locale) {
  return typeof source === 'string' ? source : source(translate, locale)
}

export function commandError(locale: Locale, message: string) {
  return renderFailure(ipcError(message), t, locale)
}

export function commandErrors(errors: readonly string[]) {
  // Joining before capture would turn subsequent markers into opaque dynamic values.
  const sources = errors.map(ipcError)
  return (translate: Translate, locale: Locale) =>
    sources.map(source => renderFailure(source, translate, locale)).join(' · ')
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
