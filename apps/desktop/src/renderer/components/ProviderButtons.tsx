import { useLanguage } from '../state/i18n.js'
import * as React from 'react'
import { Plug, Search } from 'lucide-react'
import type { Translate } from '../../shared/i18n.js'
import type { AiProviderStatus } from '../../shared/types.js'
import { cliInstalled, type ProviderAction } from '../state/providerAccess.js'

function needsConnection(provider: AiProviderStatus) {
  return provider.cliState === 'missing' || (!provider.cliState && !provider.installed)
}

export function connectLabel(t: Translate, provider: AiProviderStatus) {
  if (!needsConnection(provider)) return t('common.enable')
  return provider.binaryOverride ? t('providers.restoreDetection') : t('providers.autoInstall', { name: provider.name })
}

export function ProviderButtons({ provider, disabled, run }: {
  provider: AiProviderStatus
  disabled: boolean
  run: (action: ProviderAction) => void
}) {
  const { t } = useLanguage()
  const enabled = cliInstalled(provider) && provider.enabled
  if (needsConnection(provider)) return <button type="button" className="primary provider-install" disabled={disabled}
    onClick={() => run('install')}>
    {provider.binaryOverride ? <Search size={16} /> : <Plug size={16} />}
    {connectLabel(t, provider)}
  </button>
  return <button type="button" className={enabled ? 'small ghost' : 'small primary'}
    disabled={disabled}
    onClick={() => run(enabled ? 'disable' : 'enable')}>
    {enabled ? t('providers.disable') : connectLabel(t, provider)}
  </button>
}
