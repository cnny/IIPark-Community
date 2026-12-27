import { getLanguage, t, useLanguage } from '../state/i18n.js'
import { ChevronLeft, ChevronRight, RefreshCw, Settings, X, Zap } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { hasManagedAccounts } from '../../shared/agents.js'
import type { AgentKind } from '../../shared/types.js'
import { drawRobot, engineColor, LOW_POWER_PERCENT } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { percentage, period, quotaTime, getCampusQuotas, type CampusQuota, type CampusQuotaWindow } from './campusQuota.js'
import '../styles/power.css'

function tightest(windows: CampusQuotaWindow[]) {
  return windows.reduce((a, b) => a.remaining <= b.remaining ? a : b)
}

function lowWindows(row: CampusQuota) {
  return row.groups.flatMap(group => group.windows.filter(w => w.remaining < LOW_POWER_PERCENT)
    .map(w => [group.name, w.minutes ? period(w.minutes) : w.label, w.remaining === 0 ? t('providers.exhausted') : t('providers.remaining') + ' ' + percentage(w.remaining)].filter(Boolean).join(' ')))
}

export function useCampusQuotas(secretary: string | undefined, notify: (render: () => string) => void) {
  const { locale } = useLanguage()
  const providers = useIIParkState(s => s.providers)
  const accounts = useIIParkState(s => s.accounts)
  const quota = useIIParkState(s => s.quota)
  const [expiredAt, setExpiredAt] = useState(0)
  const rows = useMemo(() => getCampusQuotas(providers, accounts, quota, Date.now()), [providers, accounts, quota, expiredAt, locale])
  const warned = useRef(new Map<AgentKind, string | null>())

  useEffect(() => {
    // Drop a finished window immediately. Only the provider can tell us its new balance.
    const deadlines = rows.flatMap(row => [row.balanceResetsAt, ...row.groups.flatMap(g => g.windows.map(w => w.resetsAt))])
    const next = Math.min(...deadlines.filter((t): t is number => t !== null))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setExpiredAt(Date.now()), Math.min(2147483647, next - Date.now() + 1))
    return () => clearTimeout(timer)
  }, [rows])

  useEffect(() => {
    if (!secretary || !accounts) return
    const alerts: CampusQuota[] = []
    for (const row of rows) {
      if (row.status || !row.groups.length) continue
      const id = hasManagedAccounts(row.id) ? accounts.providers[row.id]?.activeAccountId ?? null : null
      const low = lowWindows(row)
      if (!low.length) warned.current.delete(row.id)
      else if (warned.current.get(row.id) !== id) {
        alerts.push(row)
        warned.current.set(row.id, id)
      }
    }
    if (alerts.length) notify(() => secretary + ' · ' + new Intl.ListFormat(getLanguage().intlLocale)
      .format(alerts.map(row => row.name + ' ' + lowWindows(row)[0])))
  }, [rows, accounts, secretary, notify])
  return rows
}

export interface PowerMember {
  id: string
  name: string
  agent: AgentKind
}

function groupCount(row: CampusQuota) {
  return t('providers.groups') + ' · ' + row.groups.length.toLocaleString(getLanguage().intlLocale)
}

function batteryText(row: CampusQuota) {
  if (row.status) return row.status
  if (row.groups.length > 1) return groupCount(row) + (lowWindows(row).length ? ' · ' + t('providers.lowQuota') : '')
  const group = row.groups[0]
  if (!group) return row.balance
  const w = tightest(group.windows)
  return w.label + ' ' + percentage(w.remaining)
}

function Robot({ agent }: { agent: AgentKind }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, 30, 30)
    drawRobot(ctx, 14, 27, engineColor(agent), 1)
  }, [agent])
  return <canvas ref={ref} width={30} height={30} aria-hidden="true" />
}

function QuotaValue({ value }: { value?: CampusQuotaWindow }) {
  if (!value) return <span className="muted">—</span>
  return <span className={`power-value${value.remaining < LOW_POWER_PERCENT ? ' low' : ''}`}>
    {percentage(value.remaining)}
    <span className="power-meter" aria-hidden="true"><span style={{ width: value.remaining + '%' }} /></span>
  </span>
}

function QuotaRow({ row }: { row: CampusQuota }) {
  const simple = row.groups.length === 1 && !row.groups[0].name
  return <>
    <span className="power-grid">
      <span className="power-name"><Robot agent={row.id} /><b>{row.name}</b></span>
      {simple ? <>
        <QuotaValue value={row.groups[0].windows.find(w => w.minutes === 300)} />
        <QuotaValue value={row.groups[0].windows.find(w => w.minutes === 10080)} />
      </> : <small className="power-summary">{row.groups.length ? groupCount(row) : row.status || row.balance}</small>}
    </span>
    {row.groups.map((group, i) => {
      const standard = group.windows.filter(w => w.minutes === 300 || w.minutes === 10080)
      return <span key={i} className="power-group">
        {!simple && standard.length > 0 && <span className="power-grid">
          <span>{group.name || t('common.default')}</span>
          <QuotaValue value={standard.find(w => w.minutes === 300)} />
          <QuotaValue value={standard.find(w => w.minutes === 10080)} />
        </span>}
        {group.windows.filter(w => w.minutes !== 300 && w.minutes !== 10080).map((w, j) =>
          <span className="power-other" key={j}>
            <span>{[group.name, w.label].filter(Boolean).join(' · ')}</span>
            <QuotaValue value={w} />
          </span>)}
      </span>
    })}
    {row.groups.length > 0 && (row.balance || row.status) &&
      <small className="power-caption">{[row.balance, row.status].filter(Boolean).join(' · ')}</small>}
  </>
}


function QuotaDetail({ row, members }: { row: CampusQuota; members: PowerMember[] }) {
  const users = members.filter(m => m.agent === row.id)
  return <div className="power-details">
    {row.status && <div className="power-status">{row.status}</div>}
    {row.groups.map((group, i) => <div key={i}>
      {group.name && <div className="power-model">{group.name}</div>}
      {group.windows.map((w, j) => <div className="power-period" key={j}>
        <span>{w.label} · {t('providers.remaining')}</span>
        <QuotaValue value={w} />
        <small>{w.resetsAt ? t('providers.resets') + ' · ' + quotaTime(w.resetsAt) : w.resetDescription || t('providers.resets') + ' · ' + t('common.unknown')}</small>
      </div>)}
    </div>)}
    {row.balance && <div className="power-period">{t('providers.balance')} <b>{row.balance}</b>
      {row.balanceResetsAt && <small>{t('providers.resets')} · {quotaTime(row.balanceResetsAt)}</small>}
    </div>}
    <div className="power-users"><small>{t('common.default') + ' · ' + t('providers.engine')}</small>
      <div>{new Intl.ListFormat(getLanguage().intlLocale).format(users.map(m => m.name)) || t('providers.noMembers')}</div>
    </div>
    {row.updatedAt && <small>{t('providers.updated')} · {quotaTime(row.updatedAt)}</small>}
  </div>
}

interface Props {
  anchor: Ref<HTMLDivElement>
  mirrored?: boolean
  rows: CampusQuota[]
  members: PowerMember[]
  onHighlight: (id?: AgentKind) => void
  onSettings: (kind?: AgentKind) => void
}

export function PowerStation({ anchor, rows, members, mirrored = false, onHighlight, onSettings }: Props) {
  const { intlLocale } = useLanguage()
  const store = useIIParkStore()
  const [open, setOpen] = useState(false)
  const [selected, select] = useState<AgentKind>()
  const [refreshing, setRefreshing] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const detail = rows.find(r => r.id === selected)

  function show(id?: AgentKind) {
    setOpen(true)
    select(id)
    onHighlight(id)
  }
  function close() {
    setOpen(false)
    select(undefined)
    onHighlight()
  }

  useEffect(() => {
    if (!open) return
    back.current?.focus({ preventScroll: true })
    const dismiss = (e: PointerEvent) => {
      if (!container.current?.contains(e.target as Node)) close()
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open, selected])

  useEffect(() => () => onHighlight(), [onHighlight])

  async function refresh() {
    setRefreshing(true)
    try {
      await store.refreshQuota({ provider: detail?.id, force: true })
    } finally {
      setRefreshing(false)
    }
  }

  const [left, right, start, end] = mirrored ? ['right', 'left', 'end', 'start'] : ['left', 'right', 'start', 'end']
  const slots = rows.length === 1 ? ['top'] : rows.length === 2 ? [left, right] : [
    left, rows.length > 5 ? 'top ' + start : 'top', right,
    rows.length > 4 ? 'front ' + start : 'front', 'front ' + end, 'top ' + end
  ]
  const low = rows.some(r => !r.status && lowWindows(r).length)
  const goBack = () => {
    if (detail) show()
    else {
      close()
      trigger.current?.focus({ preventScroll: true })
    }
  }
  return <div ref={container} className="campus-power" onKeyDown={e => {
    if (open && e.key === 'Escape') {
      e.preventDefault()
      goBack()
    }
  }}>
    <div ref={anchor} className="power-anchor">
      <button type="button" ref={trigger} className={`power-entry${low ? ' low' : ''}`} aria-expanded={open}
        aria-label={t('providers.station') + ' · ' + t('providers.remaining')} onClick={() => open ? close() : show()}>
        <span><Zap size={15} />{t('providers.station')} <b>{rows.length.toLocaleString(intlLocale)}</b><ChevronRight size={14} /></span>
      </button>
      {rows.slice(0, slots.length).map((row, i) => {
        const label = batteryText(row)
        const warning = !row.status && lowWindows(row).length > 0
        return <button key={row.id} type="button" className={`power-cell ${slots[i]}${warning ? ' low' : ''}`}
          title={`${row.name} · ${label}`} onClick={() => show(row.id)}>
          <span>{row.id === 'antigravity' ? 'AGY' : row.id === 'claude' ? 'Claude' : row.name}</span><b>{label}</b>
        </button>
      })}
    </div>

    {open && <section className="power-board" aria-label={t('providers.quota')}>
      <div className="power-head">
        <button type="button" ref={back} className="power-return" onClick={goBack}
          aria-label={detail ? t('providers.station') : t('common.close')}>
          {detail ? <><ChevronLeft size={16} /><Robot agent={detail.id} /><b>{detail.name}</b></> : <><Zap size={15} />{t('providers.quota') + ' · ' + t('providers.remaining')}</>}
        </button>
        <button type="button" disabled={refreshing || (detail ? !detail.canQuery : !rows.some(r => r.canQuery))}
          aria-label={t('common.refresh') + ' · ' + t('providers.quota')} title={t('common.refresh') + ' · ' + t('providers.quota')} onClick={() => void refresh()}>
          <RefreshCw size={15} className={refreshing ? 'power-spin' : ''} />
        </button>
        <button type="button" title={t('common.accounts') + ' · ' + t('common.settings')} aria-label={t('common.accounts') + ' · ' + t('common.settings')} onClick={() => { close(); onSettings(detail?.id) }}>
          <Settings size={16} />
        </button>
        <button type="button" aria-label={t('common.close')} onClick={() => { close(); trigger.current?.focus() }}><X size={17} /></button>
      </div>
      {detail ? <QuotaDetail row={detail} members={members} /> : <>
        <div className="power-grid power-header"><span>{t('common.enabled')} · {rows.length.toLocaleString(intlLocale)}</span><span>{period(300)}</span><span>{period(10080)}</span></div>
        <div className="power-rows" onMouseLeave={() => onHighlight()}>
          {rows.map(row => <button type="button" key={row.id} className="power-row"
            onMouseEnter={() => onHighlight(row.id)} onFocus={() => onHighlight(row.id)}
            onBlur={() => onHighlight()} onClick={() => show(row.id)}>
            <QuotaRow row={row} />
          </button>)}
        </div>
      </>}
    </section>}
  </div>
}
