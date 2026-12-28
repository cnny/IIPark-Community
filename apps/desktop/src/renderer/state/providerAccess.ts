import { hasManagedAccounts } from '../../shared/agents.js'
import type { AgentAccountsState, AgentKind, AgentModelCatalog, AiProviderStatus } from '../../shared/types.js'

export function cliInstalled(p: AiProviderStatus) {
  return p.installed && (!p.cliState || p.cliState === 'installed')
}

export function providerLogin(p: AiProviderStatus, accounts: AgentAccountsState | null, catalog?: AgentModelCatalog) {
  const snapshot = hasManagedAccounts(p.id) ? accounts?.providers[p.id] : undefined
  if (hasManagedAccounts(p.id) && (!snapshot?.supported || snapshot.loadError)) return 'unknown'
  const active = snapshot?.accounts?.find(a => a.id === snapshot.activeAccountId)
  if (snapshot && (!active || active.needsSignIn)) return 'unauthenticated'
  if (!cliInstalled(p)) return 'unknown'
  if (catalog?.authStatus === 'unauthenticated' || p.authStatus === 'unauthenticated') return 'unauthenticated'
  // agy can confirm sign-in even when the service rejects model access.
  if (p.id === 'antigravity' && p.authStatus === 'authenticated') return 'authenticated'
  if (catalog?.refreshError) return 'unknown'
  if (catalog?.authStatus === 'authenticated' || p.authStatus === 'authenticated') return 'authenticated'
  return active?.authKind === 'api-key' ? 'key' : 'unknown'
}

export function selectableAgents(providers: AiProviderStatus[], accounts: AgentAccountsState | null,
  catalog: Partial<Record<AgentKind, AgentModelCatalog>>) {
  return providers.filter(p => {
    if (!p.enabled || !cliInstalled(p) || catalog[p.id]?.refreshError) return false
    const login = providerLogin(p, accounts, catalog[p.id])
    return login === 'authenticated' || login === 'key'
  }).map(p => p.id)
}

export type ProviderAction = 'enable' | 'install' | 'disable'
export type ProviderJob = {
  kind: AgentKind
  action: ProviderAction
  retryPath?: string
  phase: 'checking' | 'waiting' | 'installing' | 'verifying' | 'error' | 'manual' | 'success' | 'cancelled'
  message: string
}

export function jobBusy(job?: ProviderJob) {
  return job?.phase === 'waiting' || job?.phase === 'checking' || job?.phase === 'installing' || job?.phase === 'verifying'
}
