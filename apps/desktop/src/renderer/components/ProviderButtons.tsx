import { useLanguage } from '../state/i18n.js'
import * as React from 'react'
import type { AiProviderStatus } from '../../shared/types.js'
import { cliInstalled, type ProviderAction } from '../state/providerAccess.js'

export function ProviderButtons({ provider, disabled, run }: {
  provider: AiProviderStatus
  disabled: boolean
  run: (action: ProviderAction) => void
}) {
  const { t } = useLanguage()
  const enabled = cliInstalled(provider) && provider.enabled
  const missing = provider.cliState === 'missing' || (!provider.cliState && !provider.installed)
  return <React.Fragment>
    {missing && <button type="button" className="small primary" disabled={disabled}
      onClick={() => run('install')}>{t('providers.install')}</button>}
    <button type="button" className={enabled ? 'small accent' : 'small'}
      disabled={disabled} aria-pressed={enabled}
      title={enabled ? t('providers.disable') : t('providers.checkEnable')}
      onClick={() => run(enabled ? 'disable' : 'enable')}>
      {enabled ? t('common.enabled') : t('common.enable')}
    </button>
  </React.Fragment>
}
