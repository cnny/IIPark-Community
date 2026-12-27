import { useMemo } from 'react'
import { useIIParkState } from './store.js'
import { secretaryDefault } from './logic.js'
import { selectableAgents } from './providerAccess.js'

export function useProviderChoices() {
  const settings = useIIParkState(s => s.settings)
  const providers = useIIParkState(s => s.providers)
  const accounts = useIIParkState(s => s.accounts)
  const catalog = useIIParkState(s => s.catalog)
  return useMemo(() => {
    const kinds = selectableAgents(providers, accounts, catalog)
    const selection = secretaryDefault(settings, catalog, kinds)
    return { kinds, selection }
  }, [settings, providers, accounts, catalog])
}
