import type { ReactNode } from 'react'
import { subscribeLanguage, t } from '../state/i18n.js'
import { COMPANY_PRESETS, type CompanyConfig } from '../../shared/company.js'

export interface OfficeSettingsSection {
  title: string
  icon: ReactNode
  dirty: boolean
  reset: () => void
  normalize: () => void
  fields: Partial<CompanyConfig['ui']>
  controls: ReactNode
}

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
export const hasSecretaryDetails = false

export function SecretaryDetails(_props?: { open?: boolean }) {
  return null
}

const noop = () => {}

export function useOfficeSettings(_ui?: CompanyConfig['ui']): OfficeSettingsSection {
  return { title: '', icon: null, dirty: false, reset: noop, normalize: noop, fields: {}, controls: null }
}
