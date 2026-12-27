import { subscribeLanguage, t } from '../state/i18n.js'
import { COMPANY_PRESETS, type CompanyConfig } from '../../shared/company.js'

export const customHireAvatar = COMPANY_PRESETS[5].avatar
// Consumers in both editions read these live bindings at render time.
export let hireExample: string
export let hireHelp: string
export let interviewHint: string
function refreshHints() {
  hireExample = t('people.hireExample')
  hireHelp = t('people.hireHelp')
  interviewHint = t('people.interviewHint')
}
refreshHints()
const unsubscribe = subscribeLanguage(refreshHints)
const hot = (import.meta as ImportMeta & { hot?: { dispose: (fn: () => void) => void } }).hot
hot?.dispose(unsubscribe)

export const secretaryStyleHint = ''

export function SecretaryDetails() {
  return null
}

export function useOfficeSettings(_ui?: CompanyConfig['ui']) {
  return { title: '', icon: null, fields: {}, controls: null }
}
