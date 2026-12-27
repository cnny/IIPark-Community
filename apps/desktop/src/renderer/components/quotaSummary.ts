import { t } from '../state/i18n.js'
import { percentage } from './campusQuota.js'
import type { ProviderQuotaSnapshot } from '../../shared/types.js'

export function renderQuotaSummary(q?: ProviderQuotaSnapshot | null): string {
  if (!q) return t('providers.noData')
  if (q.status === 'fetching') return t('common.refreshing')
  if (q.status === 'error') return q.error ? t('common.failed') + ' · ' + q.error : t('providers.quota') + ' · ' + t('common.failed')
  if (q.status === 'unavailable') return t('providers.quota') + ' · ' + t('common.unavailable')
  const parts: string[] = []
  if (q.planType) parts.push(q.planType)
  if (q.session) {
    parts.push(t('providers.used') + ' ' + percentage(q.session.usedPercent))
  }
  if (q.weekly) {
    parts.push(t('providers.weekly') + ' · ' + t('providers.used') + ' ' + percentage(q.weekly.usedPercent))
  }
  if (!parts.length && q.buckets?.length) {
    const first = q.buckets[0]
    parts.push(`${first.name} ${percentage(first.usedPercent)}`)
  }
  return parts.join(' · ') || t('providers.ok')
}
