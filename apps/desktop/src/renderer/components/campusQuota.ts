import { getLanguage, t } from '../state/i18n.js'
import { hasManagedAccounts } from '../../shared/agents.js'
import type {
  AgentAccountsState,
  AgentKind,
  AiProviderStatus,
  ProviderQuotaSnapshot,
  QuotaExtraUsage,
  QuotaSummaryState,
  QuotaWindow
} from '../../shared/types.js'

export interface CampusQuotaWindow {
  label: string
  minutes: number | null
  remaining: number
  resetsAt: number | null
  resetDescription?: string | null
}

export interface CampusQuotaGroup {
  name?: string
  windows: CampusQuotaWindow[]
}

export interface CampusQuota {
  id: AgentKind
  name: string
  groups: CampusQuotaGroup[]
  status: string | null
  stale: boolean
  updatedAt: number | null
  balance: string | null
  balanceResetsAt: number | null
  canQuery: boolean
}

export function period(minutes: number): string {
  const [size, unit] = minutes % 1440 === 0 ? [1440, 'day'] as const
    : minutes % 60 === 0 ? [60, 'hour'] as const : [1, 'minute'] as const
  return (minutes / size).toLocaleString(getLanguage().intlLocale, { style: 'unit', unit, unitDisplay: 'short' })
}

export function percentage(value: number) {
  return (value / 100).toLocaleString(getLanguage().intlLocale, { style: 'percent', maximumFractionDigits: 2 })
}

export function quotaTime(value: number) {
  return new Date(value).toLocaleString(getLanguage().intlLocale, {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
  })
}

function quotaGroups(snapshot: ProviderQuotaSnapshot, now: number): CampusQuotaGroup[] {
  const groups: CampusQuotaGroup[] = []
  const buckets = snapshot.buckets ?? []
  // AGY derives its summary windows from different model pools. Codex's
  // rateLimitsByLimitId includes the primary pool alongside additional ones.
  const groupedSummary = buckets.length > 0 &&
    (snapshot.provider === 'antigravity' || snapshot.provider === 'codex')
  if (!groupedSummary) {
    const windows = [snapshot.session, snapshot.weekly]
      .filter((w): w is QuotaWindow => !!w && (w.resetsAt === null || w.resetsAt > now))
      .map(w => ({
        label: period(w.windowMinutes),
        minutes: w.windowMinutes,
        remaining: 100 - w.usedPercent,
        resetsAt: w.resetsAt,
        resetDescription: w.resetDescription
      }))
    if (windows.length) groups.push({ windows })
  }

  const byGroup = new Map<string, CampusQuotaGroup>()
  for (const bucket of buckets) {
    if (bucket.disabled || (bucket.resetsAt !== null && bucket.resetsAt <= now)) continue
    const minutes = bucket.windowMinutes ?? null
    let group = bucket.group ? byGroup.get(bucket.group) : undefined
    if (!group) {
      const name = snapshot.provider === 'codex' ? bucket.name : bucket.group ?? (minutes ? bucket.name : undefined)
      group = { name, windows: [] }
      groups.push(group)
      if (bucket.group) byGroup.set(bucket.group, group)
    }
    group.windows.push({
      label: minutes ? period(minutes) : bucket.name,
      minutes,
      remaining: 100 - bucket.usedPercent,
      resetsAt: bucket.resetsAt
    })
  }
  return groups
}

function formatBalance(extra: QuotaExtraUsage): string | null {
  const amount = extra.balance ?? (extra.spendLimit != null && extra.spent != null
    ? Math.max(0, extra.spendLimit - extra.spent) : null)
  if (amount == null) {
    return extra.spentPercent == null ? null : percentage(Math.max(0, 100 - Math.round(extra.spentPercent)))
  }
  const unit = extra.unit === 'credits' ? t('providers.credits') : extra.currencyCode
  const value = amount > 0 && amount < 0.01 ? '<' + (0.01).toLocaleString(getLanguage().intlLocale) : amount.toLocaleString(getLanguage().intlLocale, { maximumFractionDigits: 2 })
  return unit ? `${value} ${unit}` : value
}

function quotaStatus(snapshot: ProviderQuotaSnapshot | undefined): string | null {
  if (!snapshot || snapshot.status === 'idle') return t('common.waiting')
  if (snapshot.stale) return t('providers.stale')
  if (snapshot.status === 'fetching') return t('common.refreshing')
  if (snapshot.status === 'ok') return null
  switch (snapshot.failureKind) {
    case 'missing-credentials': return t('common.signOutState')
    case 'stale-token': return t('providers.expired')
    case 'rate-limited': return t('providers.limit')
    case 'cli-unavailable': return t('providers.engine') + ' · ' + t('common.unavailable')
    default: return snapshot.status === 'unavailable' ? t('common.unavailable') : t('common.failed')
  }
}

export function getCampusQuotas(
  providers: AiProviderStatus[],
  accounts: AgentAccountsState | null,
  quota: QuotaSummaryState | null,
  now = Date.now()
): CampusQuota[] {
  return providers.filter(p => p.enabled).map(({ id, name, installed, authStatus }) => {
    const account = hasManagedAccounts(id) ? accounts?.providers[id] : undefined
    const active = account?.accounts.find(item => item.id === account.activeAccountId)
    const snapshot = quota?.providers[id]
    const row: CampusQuota = {
      id, name, groups: [], status: null, stale: false,
      updatedAt: null, balance: null, balanceResetsAt: null, canQuery: false
    }
    if (!installed) return { ...row, status: t('common.missing') }
    if (account && !account.supported) return { ...row, status: t('common.unavailable') }
    if (account && !active) return { ...row, status: t('common.signOutState') }
    if (active?.needsSignIn || (authStatus === 'unauthenticated' && snapshot?.status !== 'ok')) return { ...row, status: t('common.needsLogin') }

    row.canQuery = snapshot?.failureKind !== 'missing-credentials' && snapshot?.failureKind !== 'stale-token'
    row.status = quotaStatus(snapshot)
    if (!snapshot) return row
    row.groups = quotaGroups(snapshot, now)
    row.stale = !!snapshot.stale
    row.updatedAt = snapshot.updatedAt
    const extra = snapshot.extraUsage
    if (extra?.enabled && (extra.resetsAt == null || extra.resetsAt > now)) {
      row.balance = formatBalance(extra)
      row.balanceResetsAt = extra.resetsAt ?? null
    }
    if (!row.status && !row.groups.length && !row.balance) row.status = t('common.waiting')
    return row
  })
}
