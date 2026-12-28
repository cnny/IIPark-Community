import { accountErrorText, accountLabelText, ipcError, noticeText, useLocalizedError } from '../state/useLocalizedError.js'
import type { Translate } from '../../shared/i18n.js'
import { SecretaryDetails, useOfficeSettings } from './editionForms.js'
import { SecretaryPicker } from './SecretaryPicker.js'
import { ShortcutSettings } from './ShortcutSettings.js'
import { DialogLayer } from './DialogLayer.js'
import {
  Bell, Building2, Check, ChevronRight, CirclePower, Cpu, Crown, ExternalLink, FolderOpen, Gauge, Keyboard, UserRound,
  Languages, Map, Plus, RefreshCw, RotateCw, Save, Settings, SlidersHorizontal, Terminal, Trash2, UserRoundPen, Volume2, X
} from 'lucide-react'
import { isCustomAgentKind, type CustomAgentKind } from '@iipark/protocol'
import { useLanguage, type LanguagePreference, type LocaleOption } from '../state/i18n.js'
import { IIParkSelect } from './IIParkSelect.js'
import { ProviderButtons } from './ProviderButtons.js'
import { ProviderAccounts } from './ProviderAccounts.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import { cliInstalled, jobBusy, providerLogin, type ProviderAction } from '../state/providerAccess.js'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_BOSS_NAME, type AgentModelSelection, type CampusCity } from '../../shared/company.js'
import { CampusLocation } from './CampusLocation.js'
import type { AgentKind, AgentProvider, AiProviderStatus, CustomAcpAgent } from '../../shared/types.js'
import { engineColor, engineLabel } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { percentage, quotaTime, getCampusQuotas, type CampusQuota } from './campusQuota.js'
import { renderQuotaSummary } from './quotaSummary.js'
import { ModelPicker } from './ModelPicker.js'

const AUTH_LABELS: Record<string, { text: string; tone: 'mint' | 'gold' | 'danger' | '' }> = {
  authenticated: { text: 'common.signedIn', tone: 'mint' },
  unauthenticated: { text: 'common.signOutState', tone: 'gold' },
  key: { text: 'providers.keySet', tone: 'mint' },
  unknown: { text: 'providers.authUnknown', tone: '' }
}

type SettingsPage = 'providers' | 'campus' | 'shortcuts' | 'office' | 'secretary' | 'add' | AgentKind


function QuotaUsage({ row, compact = false }: { row: CampusQuota; compact?: boolean }) {
  const { t, intlLocale } = useLanguage()
  const windows = row.groups.flatMap(group => group.windows.map(w => ({ ...w, group: group.name })))
  return <span className="quota-usage">
    {row.status && <small>{row.status}</small>}
    {(compact ? windows.slice(0, 2) : windows).map((w, i) => {
      const used = Math.round(100 - w.remaining)
      const period = w.minutes === 10080 ? t('providers.weekly') : w.label
      const title = [w.group, period].filter(Boolean).join(' · ')
      return <span key={i} className="quota-window" title={title + ' · ' + t('providers.used') + ' ' + percentage(used)}>
        <span>{title}</span>
        <progress max={100} value={used} aria-label={title + ' · ' + t('providers.used')} />
        <b>{percentage(used)}</b>
        {!compact && (w.resetsAt || w.resetDescription) && <small>
          {w.resetsAt ? t('providers.resets') + ' · ' + quotaTime(w.resetsAt) : w.resetDescription}
        </small>}
      </span>
    })}
    {compact && windows.length > 2 && <small>+{(windows.length - 2).toLocaleString(intlLocale)}</small>}
    {row.balance && <small>{t('providers.balance')} {row.balance}</small>}
  </span>
}

export interface LanguageSelectProps {
  label: string
  systemLabel: string
  hint: ReactNode
  languages: readonly LocaleOption[]
  value: LanguagePreference
  onChange: (value: LanguagePreference) => void
  disabled?: boolean
}

export function LanguageSelect({ label, systemLabel, hint, languages, value, onChange, disabled }: LanguageSelectProps) {
  const items = [
    { value: 'system' as const, label: systemLabel, content: <bdi>{systemLabel}</bdi> },
    ...languages.map(({ code, nativeLabel, htmlLang, dir }) => ({
      value: code,
      label: nativeLabel,
      content: <bdi lang={htmlLang} dir={dir}>{nativeLabel}</bdi>
    }))
  ]
  return <label className="settings-language">
    <Languages size={16} aria-hidden />
    <span>{label}<small>{hint}</small></span>
    <IIParkSelect aria-label={label} options={items} value={value} disabled={disabled} showSelectedContent portalInDialog
      listClassName="settings-language-options" onChange={next => {
        const item = items.find(item => item.value === next)
        if (item) onChange(item.value)
      }} />
  </label>
}

function LanguageSetting() {
  const { languages, preference, locale, setLanguage, t } = useLanguage()
  const [status, setStatus] = useState<'idle' | 'pending' | 'error'>('idle')
  const current = languages.find(item => item.code === locale)?.nativeLabel ?? locale
  const hint = preference === 'system'
    ? t('language.current', { language: `\u2068${current}\u2069` })
    : t('language.description')

  const change = async (next: LanguagePreference) => {
    setStatus('pending')
    try {
      await setLanguage(next)
      setStatus('idle')
    } catch {
      setStatus('error')
    }
  }

  return <LanguageSelect label={t('language.label')} systemLabel={t('language.system')}
    hint={status === 'error' ? <span className="danger" role="alert">{t('language.saveError')}</span> : hint}
    languages={languages} value={preference} disabled={status === 'pending'} onChange={change} />
}

export interface SettingsModalProps {
  initialTab?: 'providers' | 'campus' | AgentKind
  onClose: () => void
  onShowGuide?: () => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export function SettingsModal({ initialTab = 'providers', onClose, onShowGuide, onNotify }: SettingsModalProps) {
  const { t, locale } = useLanguage()
  const store = useIIParkStore()
  const hud = useIIParkState((s) => s.hud)
  const settings = useIIParkState((s) => s.settings)
  const providers = useIIParkState((s) => s.providers)
  const accounts = useIIParkState((s) => s.accounts)
  const catalog = useIIParkState(s => s.catalog)
  const quota = useIIParkState((s) => s.quota)
  const appInfo = useIIParkState((s) => s.appInfo)
  const update = useIIParkState(s => s.desktopUpdate)
  const updating = update?.phase === 'checking' || update?.phase === 'downloading'

  const [tab, setTab] = useState<SettingsPage>(() => {
    if (initialTab !== 'providers' || providers.some(p => p.enabled && cliInstalled(p))) return initialTab
    // With no active engine, start at the installed or preferred engine's setup controls.
    return (providers.find(cliInstalled) ?? providers.find(p => p.id === settings?.defaultAgentType) ?? providers[0])?.id ?? initialTab
  })
  const [refreshing, setRefreshing] = useState(true)
  const [isSaving, setSaving] = useState(false)
  const job = useIIParkState(s => s.providerJob)
  const saving = isSaving || jobBusy(job)
  const mounted = useRef(false)
  const closeSettings = () => {
    mounted.current = false
    onClose()
  }
  const [error, setError] = useLocalizedError()
  const [removingAgent, setRemovingAgent] = useState<CustomAgentKind>()

  const [companyName, setCompanyName] = useState(hud?.config.name ?? 'IIPark')
  const [bossName, setBossName] = useState(hud?.config.bossName ?? DEFAULT_BOSS_NAME.zh)

  const extra = useOfficeSettings(hud?.config.ui)
  const [soundEnabled, setSoundEnabled] = useState<boolean>(hud?.config.ui.soundEnabled ?? true)
  const [city, setCity] = useState<CampusCity | null | undefined>(hud?.config.ui.city ?? null)

  useEffect(() => {
    mounted.current = true
    void Promise.allSettled([
      store.refreshProviders({ probeAuth: true }),
      store.refreshAccounts({ refresh: true }),
      store.refreshQuota()
    ]).finally(() => setRefreshing(false))
    return () => { mounted.current = false }
  }, [store])

  // The main process owns the Codex and Antigravity descriptions. Re-read
  // localized metadata on a language change without requesting an auth probe.
  const previousLocale = useRef(locale)
  useEffect(() => {
    if (previousLocale.current === locale) return
    previousLocale.current = locale
    void store.refreshProviders({ probeAuth: false })
  }, [locale, store])

  const { selection: defaultSelection, kinds } = useProviderChoices()

  const handleRefreshAll = async () => {
    setRefreshing(true)
    setError(null)
    try {
      const [latest, catalogs, accountList, quotaState] = await Promise.all([
        store.refreshProviders({ refresh: true, probeAuth: true }),
        store.refreshCatalog({ refresh: true }),
        store.refreshAccounts({ refresh: true }),
        store.refreshQuota({ force: true })
      ])
      if (!latest?.length || !catalogs || !accountList || !quotaState ||
          Object.values(accountList.providers).some(a => a?.loadError) ||
          Object.values(catalogs).some(c => c?.refreshError) ||
          Object.values(quotaState.providers).some(q => q?.status === 'error' || q?.stale)) {
        setError(translate => translate('settings.refreshError'))
      } else onNotify(translate => translate('settings.refreshed'))
    } finally {
      setRefreshing(false)
    }
  }

  const handleToggleProvider = (kind: AgentKind, action: ProviderAction, path?: string) => {
    setError(null)
    void store.toggleProvider(kind, action, () => mounted.current, path)
  }

  const saveCustomAgent = async (id: CustomAgentKind, config?: CustomAcpAgent) => {
    if (!settings || saving) return
    const customAcpAgents = { ...settings.customAcpAgents }
    if (config && customAcpAgents[id]) return setError(translate => translate('settings.duplicate'))
    if (config) customAcpAgents[id] = config
    else delete customAcpAgents[id]
    setSaving(true)
    setError(null)
    try {
      const next = await store.updateSettings({ customAcpAgents })
      if (config && !next.customAcpAgents?.[id]) return setError(translate => translate('settings.check'))
      setRemovingAgent(undefined)
      const detected = await store.refreshProviders({ refresh: true, agentType: id })
      if (config && detected?.find(p => p.id === id)?.installed) {
        await store.refreshCatalog({ refresh: true, agentType: id })
      }
      setTab(config && detected?.some(p => p.id === id) ? id : 'providers')
      onNotify(translate => engineLabel(id) + ' · ' + translate(config ? 'common.added' : 'common.removed'))
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const handleDefaultModelChange = async (next: AgentModelSelection | null) => {
    if (!next || !settings || !kinds.includes(next.agentType)) return
    setSaving(true)
    setError(null)
    try {
      await store.updateSettings({
        defaultAgentType: next.agentType,
        // The settings bridge merges per-agent maps. Empty entries clear stale overrides.
        defaultModelByAgent: { [next.agentType]: next.modelId ?? '' },
        defaultEffortByAgent: { [next.agentType]: next.reasoningEffort },
        defaultServiceTier: next.serviceTier
      })
      onNotify(translate => translate('providers.defaultModel') + ' · ' + translate('providers.saved'))
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('providers.defaultModel') + ' · ' + translate('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const handleSaveCampus = async (e: React.FormEvent) => {
    e.preventDefault()
    const office = tab === 'office'
    const cleanCompany = companyName.trim()
    const cleanBoss = bossName.trim()
    if (!office && city === undefined) {
      setError(translate => translate('settings.city'))
      return
    }
    if (!office && (!cleanCompany || cleanCompany.length > 24)) {
      setError(translate => translate('settings.length', { value: translate('settings.campusName') }))
      return
    }
    if (!office && (!cleanBoss || cleanBoss.length > 24)) {
      setError(translate => translate('settings.length', { value: translate('settings.bossName') }))
      return
    }
    setSaving(true)
    setError(null)
    try {
      await store.command(office ? { action: 'set_ui', ui: extra.fields } : {
        action: 'set_ui', name: cleanCompany, bossName: cleanBoss, ui: { soundEnabled, city }
      })
      onNotify(translate => (office ? extra.title : translate('settings.preferences')) + ' · ' + translate('providers.saved'))
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const featuredProviders = [...providers].sort((a, b) => {
    const priority = (id: string) =>
      id === 'codex' ? 0 : id === 'claude' ? 1 : id === 'antigravity' ? 2 : 10
    return priority(a.id) - priority(b.id)
  })


  const connected = featuredProviders.filter(p => p.enabled && cliInstalled(p))
  const available = featuredProviders.filter(p => !p.enabled || !cliInstalled(p))
  const usage = getCampusQuotas(providers, accounts, quota)
  const selected = providers.find(p => p.id === tab)
  const pageTitle = tab === 'campus' ? t('settings.preferences')
    : tab === 'shortcuts' ? t('common.shortcuts')
    : tab === 'office' ? extra.title
    : tab === 'secretary' ? t('app.secretary')
    : tab === 'add' ? t('providers.addAgent') : selected?.name ?? t('providers.model') + ' · ' + t('providers.quota')

  const navigate = (page: SettingsPage) => {
    setError(null)
    setRemovingAgent(undefined)
    setTab(page)
  }

  const engineLink = (p: AiProviderStatus) => (
    <button type="button" key={p.id} aria-pressed={tab === p.id} onClick={() => navigate(p.id)} title={p.name}>
      <i style={{ background: engineColor(p.id) }} /><span>{p.name}</span>
      {accounts?.providers[p.id as AgentProvider]?.pendingLogin ? <small className="gold">{t('common.signIn') + '…'}</small>
        : p.id === settings?.defaultAgentType && <small>{t('common.default')}</small>}
    </button>
  )

  function description(p: AiProviderStatus) {
    switch (p.id) {
      case 'claude': return t('providers.via', { name: 'Claude Code', value: 'Claude Agent ACP' }) + ' ' + t('providers.requires', { value: 'Node.js 22+' })
      case 'hermes': return t('providers.available', { value: 'Hermes Agent' })
      case 'workbuddy': return t('providers.via', { name: 'WorkBuddy Code', value: 'Tencent CodeBuddy Code CLI' })
      case 'opencode': return t('providers.connected', { value: 'OpenCode 2' })
      case 'qoder': return t('providers.available', { value: p.name })
      case 'cursor': return t('providers.available', { value: 'Cursor Agent CLI' })
      case 'copilot': return t('providers.available', { value: 'GitHub Copilot CLI' })
      case 'kimi': return t('providers.available', { value: 'Kimi Code CLI' })
      case 'kiro': return t('providers.available', { value: 'Kiro CLI' })
      default: return p.description
    }
  }

  const renderProvider = (p: AiProviderStatus) => {
    const accSnap = accounts?.providers?.[p.id as AgentProvider]
    const active = accSnap?.accounts?.find(a => a.id === accSnap.activeAccountId)
    const customId = isCustomAgentKind(p.id) ? p.id : null
    const blocked = accSnap?.supported === false || !!accSnap?.loadError || (!customId && !accSnap)
    const installed = cliInstalled(p)
    const cliFailure = noticeText(locale, p.cliNotice) ?? p.cliError
    const enabled = installed && p.enabled
    const missing = p.cliState === 'missing' || (!p.cliState && !installed)
    const reachedTarget = enabled === (job?.action !== 'disable')
    const showResult = job?.phase === 'error' || (job?.phase === 'success' ? reachedTarget : !reachedTarget)
    const status = job?.kind === p.id && (jobBusy(job) || showResult) ? job : undefined
    const auth = !customId && !accSnap ? AUTH_LABELS.unknown : accSnap?.loadError ? { text: 'providers.readError', tone: 'danger' }
      : blocked ? { text: 'providers.noLogin', tone: 'gold' }
      : AUTH_LABELS[providerLogin(p, accounts, catalog[p.id])]
    const path = customId ? settings?.customAcpAgents?.[customId]?.command : p.binaryOverride
    const qSnap = quota?.providers?.[p.id]
    const row = usage.find(r => r.id === p.id)
    return <div className="settings-provider">
      <div className="provider-state">
        <div className="provider-status">
          <span className={installed ? 'mint' : 'gold'}>
            {installed ? t('common.installed') : missing ? t('common.missing') : p.cliState === 'error' ? t('common.error') : t('common.checking')}
          </span>
          {p.version && <code>{p.version}</code>}
          {installed && <span className={auth.tone}>{t(auth.text)}</span>}
        </div>
        <div className="settings-actions">
          <ProviderButtons provider={p} disabled={saving}
            run={action => handleToggleProvider(p.id, action)} />
          {customId && <button type="button" className="small ghost" disabled={saving}
            onClick={() => setRemovingAgent(customId)}><Trash2 size={15} />{t('common.remove')}</button>}
          {p.docsUrl && (
            <button
              type="button"
              className="small ghost"
              aria-label={t('providers.docs')} title={t('providers.docs')}
              onClick={() => void window.iipark.workspace.openExternal(p.docsUrl).catch(() => setError(translate => translate('providers.docs') + ' · ' + translate('common.unavailable')))}
            >
              <ExternalLink size={15} />
            </button>
          )}
        </div>
      </div>
      <p>{description(p)}</p>
      {customId && removingAgent === customId && <div className="account-picker">
        <small>{t('settings.disconnect')}</small>
        <button type="button" className="small danger-btn" disabled={saving}
          onClick={() => void saveCustomAgent(customId)}><Trash2 size={15} />{t('common.confirmRemove')}</button>
        <button type="button" className="small" disabled={saving} onClick={() => setRemovingAgent(undefined)}>{t('common.cancel')}</button>
      </div>}

      {status &&
        <div className="account-picker" role={status.phase === 'error' ? 'alert' : 'status'}>
          <small className={status.phase === 'error' ? 'danger' : ''}>{status.message}</small>
          {status.phase === 'error' && <button type="button" className="small" disabled={saving}
            onClick={() => handleToggleProvider(p.id, status.action, status.retryPath)}><RotateCw size={15} />{t('common.retry')}</button>}
        </div>}
      {cliFailure && <small className="danger">{cliFailure}</small>}
      {customId && <small>{installed ? t('providers.customAuth') : t('settings.manualHint')}</small>}
      {!installed && !p.installCommand && !customId && <small>{p.binaryName} · {t('providers.docs')} · {t('settings.manualHint')}</small>}

      {accSnap?.supported && !accSnap.loadError && (installed || !!accSnap.accounts?.length || accSnap.pendingLogin) &&
        <section className="provider-section">
          <h3><UserRound size={16} />{t('common.accounts')}</h3>
          <ProviderAccounts snapshot={accSnap} name={p.name} enabled={enabled} />
          {installed && !enabled && <small>{t('providers.enableFirst')}</small>}
          <small>{t('providers.isolated')}</small>
        </section>}
      {blocked && accSnap && <small>{accountErrorText(locale, accSnap) || t('providers.noLogin')}</small>}

      {installed && !blocked && (!accSnap || active) && <section className="provider-section">
        <div className="section-head">
          <h3><Gauge size={16} />{t('providers.quota') + ' · ' + t('providers.used')}</h3>
          <button
            type="button"
            className="small ghost"
            onClick={async () => {
              setError(null)
              const result = await store.refreshQuota({ provider: p.id, force: true })
              const fresh = result?.providers[p.id]
              if (!fresh || fresh.status !== 'ok' || fresh.stale) setError(translate => p.name + ' · ' + translate('providers.quota') + ' · ' + translate('common.failed'))
            }}
          >
            <RefreshCw size={15} />{t('common.refresh') + ' · ' + t('providers.quota')}
          </button>
        </div>
        {row && qSnap?.status !== 'error' ? <QuotaUsage row={row} /> :
          <small className={qSnap?.status === 'error' ? 'danger' : ''}>{renderQuotaSummary(qSnap)}</small>}
      </section>}
      {(!installed || path || status?.phase === 'manual') && <details>
        <summary><Terminal size={15} /> {t('providers.manual') + ' · ' + t('providers.configurePath')}</summary>
        {!installed && p.installCommand && <small>
          {t('settings.impact')} <code>{p.installCommand}</code>
        </small>}
        <small>{t('settings.trusted')}{!customId && ' ' + t('settings.autoPath')}</small>
        <form className="account-picker" onSubmit={e => {
          e.preventDefault()
          handleToggleProvider(p.id, 'enable', String(new FormData(e.currentTarget).get('path') ?? '').trim())
        }}>
          <input key={path} aria-label={p.name + ' · ' + t('providers.path')} name="path" defaultValue={path ?? ''}
            required={!!customId} maxLength={512} disabled={saving || !settings} />
          <button type="submit" className="small" disabled={saving || !settings}><Save size={15} />{t('common.save') + ' · ' + t('providers.checkEnable')}</button>
        </form>
        {!installed && <div><button type="button" className="small ghost" disabled={saving}
          onClick={() => handleToggleProvider(p.id, 'enable')}><RefreshCw size={15} />{t('providers.checkEnable')}</button></div>}
      </details>}
    </div>
  }

  return (
    <DialogLayer className="iipark-backdrop" onClick={e => { if (e.target === e.currentTarget) closeSettings() }}>
      <section className="iipark-dialog settings-dialog" role="dialog" aria-modal="true" aria-label={t('common.settings') + ' · ' + t('providers.model')}>
        <nav className="settings-nav" aria-label={t('common.settings')}>
          <h2><Settings size={18} />{t('common.settings')}</h2>
          <button type="button" aria-pressed={tab === 'providers'} onClick={() => navigate('providers')}>
            <SlidersHorizontal size={16} />{t('providers.model') + ' · ' + t('providers.quota')}
          </button>
          <button type="button" aria-pressed={tab === 'campus'} onClick={() => navigate('campus')}>
            <Building2 size={16} />{t('settings.preferences')}
          </button>
          <button type="button" aria-pressed={tab === 'shortcuts'} onClick={() => navigate('shortcuts')}>
            <Keyboard size={16} />{t('common.shortcuts')}
          </button>
          {!!extra.title && <button type="button" aria-pressed={tab === 'office'} onClick={() => navigate('office')}>
            {extra.icon}{extra.title}
          </button>}
          <button type="button" aria-pressed={tab === 'secretary'} onClick={() => navigate('secretary')}>
            <UserRoundPen size={16} />{t('app.secretary')}
          </button>
          <div className="settings-engines">
            {!!connected.length && <h3>{t('common.enabled')}</h3>}
            {connected.map(engineLink)}
            {!!available.length && <h3>{t('providers.other')}</h3>}
            {available.map(engineLink)}
          </div>
          <button type="button" className="acp-entry" disabled={!settings || saving} aria-pressed={tab === 'add'}
            onClick={() => navigate('add')}><Plus size={16} />{t('providers.addAgent')}</button>
        </nav>
        <div className="settings-content">
          <div className="iipark-dialog-head">
            <h2>{pageTitle}</h2>
            {tab === 'secretary' && onShowGuide && <button type="button" className="small ghost" onClick={() => {
              closeSettings()
              onShowGuide()
            }}><Map size={15} />{t('settings.guide')}</button>}
            {tab === 'office' && <button type="submit" form="office-settings" className="primary small" disabled={saving}>
              <Save size={15} />{t('common.save')}
            </button>}
            {(tab === 'providers' || selected) && <button type="button" className="small ghost"
              disabled={refreshing || saving} onClick={() => void handleRefreshAll()}>
              <RefreshCw size={15} />{refreshing ? t('common.refreshing') : t('common.refresh')}
            </button>}
            <button type="button" className="close ghost" aria-label={t('common.close') + ' · ' + t('common.settings')} onClick={closeSettings}>
              <X size={18} />
            </button>
          </div>
          <div className="iipark-dialog-body" key={tab}>
            {error && <div className="inline-error" role="alert">{error}</div>}
            {tab === 'shortcuts' ? <ShortcutSettings />
              : tab === 'office' ? <form id="office-settings" onSubmit={handleSaveCampus}>{extra.controls}</form>
              : tab === 'secretary' ? <>
                <SecretaryPicker onNotify={onNotify} />
                <SecretaryDetails />
              </>
              : tab === 'campus' ? (
              <form onSubmit={(e) => void handleSaveCampus(e)} className="settings-campus">
                <div className="settings-names">
                  <div className="iipark-field">
                    <label><Building2 size={15} />{t('settings.campusName')}</label>
                    <input
                      aria-label={t('settings.campusName')}
                      value={companyName}
                      onChange={(e) => setCompanyName(e.target.value)}
                      maxLength={24}
                      required
                    />
                  </div>
                  <div className="iipark-field">
                    <label><Crown size={15} />{t('settings.bossName')}</label>
                    <input
                      aria-label={t('settings.bossName')}
                      value={bossName}
                      onChange={(e) => setBossName(e.target.value)}
                      maxLength={24}
                      required
                    />
                  </div>
                </div>

                <CampusLocation value={city} onChange={value => { setCity(value); setError(null) }} />

                <div className="settings-options">
                  <LanguageSetting />
                  <label>
                    <input
                      type="checkbox"
                      checked={soundEnabled}
                      onChange={(e) => setSoundEnabled(e.target.checked)}
                    />
                    <Volume2 size={16} /><span>{t('settings.sounds')}<small>{t('settings.soundsHelp')}</small></span>
                  </label>

                  {settings && (
                    <label>
                      <input
                        type="checkbox"
                        checked={settings.notificationsEnabled}
                        onChange={(e) =>
                          void store.updateSettings({ notificationsEnabled: e.target.checked })
                            .catch(() => setError(translate => translate('settings.notify') + ' · ' + translate('common.saveError')))
                        }
                      />
                      <Bell size={16} /><span>{t('settings.notify')}<small>{t('settings.notifyHelp')}</small></span>
                    </label>
                  )}
                  {settings && update && update.phase !== 'unavailable' && (
                    <div className="settings-updates">
                      <label>
                        <input type="checkbox" checked={settings.updateCheckEnabled}
                          onChange={e => void store.updateSettings({ updateCheckEnabled: e.target.checked })
                            .catch(() => setError(translate => translate('updates.auto') + ' · ' + translate('common.saveError')))} />
                        <RefreshCw size={16} />
                        <span>{t('updates.auto')}
                          <small role="status" className={update.phase === 'failed' ? 'danger' : undefined}>
                            {update.phase === 'ready' ? t('updates.ready', { version: update.version })
                              : update.phase === 'current' || update.phase === 'failed' ? t('updates.' + update.phase) : null}
                          </small>
                        </span>
                      </label>
                      <button type="button" className={update.phase === 'ready' ? 'small primary' : 'small'}
                        disabled={updating || saving} onClick={() => {
                          const action = update.phase === 'ready' ? window.iipark.updates.restart() : window.iipark.updates.check()
                          void action.catch(() => setError(translate => translate('updates.failed')))
                        }}>
                        {update.phase === 'ready' ? t('updates.restart') : updating ? t('updates.' + update.phase) : t('updates.check')}
                      </button>
                    </div>
                  )}
                </div>

                <div className="settings-actions settings-save">
                  {appInfo && <>
                    <div>
                      <div>
                        <strong>IIPark</strong> <code>v{appInfo.version}</code>
                      </div>
                      {update?.phase === 'unavailable' && <small>{t('updates.unavailable')}</small>}
                      <small title={appInfo.dataDir}><bdi dir="ltr">{appInfo.dataDir}</bdi></small>
                    </div>
                    <button
                      type="button"
                      className="small"
                      onClick={() => void window.iipark.workspace.revealInFinder(appInfo.dataDir).catch(() => setError(translate => translate('settings.data') + ' · ' + translate('common.failed')))}
                    >
                      <FolderOpen size={15} />
                      {t('settings.data')}
                    </button>
                  </>}
                  <button type="submit" className="primary" disabled={saving}>
                    <Save size={15} />
                    {saving ? t('common.saving') : t('common.save')}
                  </button>
                </div>
              </form>
            ) : tab === 'add' ? (
              <form className="custom-acp" onSubmit={event => {
                event.preventDefault()
                const data = new FormData(event.currentTarget)
                const field = (key: string) => String(data.get(key) ?? '').trim()
                const args = (key: string) => field(key).split(/\r?\n/).filter(Boolean)
                const id = 'acp-' + field('name')
                if (!isCustomAgentKind(id)) return setError(translate => translate('settings.invalid'))
                const authCheckArgs = args('check')
                void saveCustomAgent(id, {
                  command: field('command'), args: args('args'),
                  ...(authCheckArgs.length ? { authCheckArgs } : {})
                })
              }}>
                <label>{t('providers.agentName')}<input autoFocus required name="name" maxLength={40} placeholder={t('providers.agentName')} /></label>
                <label>{t('providers.executable')}<input required name="command" placeholder={t('settings.programHint')} /></label>
                <label>{t('providers.args')}<textarea rows={2} name="args" placeholder={t('providers.line') + ' · acp'} /></label>
                <label>{t('providers.testArgs') + ' · ' + t('providers.optional')}<textarea rows={2} name="check" placeholder={t('providers.line') + ' · ' + t('settings.checkHint')} /></label>
                <small>{t('settings.safeArgs') + ' ' + t('settings.argWarning')}</small>
                <button type="submit" className="small primary" disabled={saving}><CirclePower size={15} />{t('common.save') + ' · ' + t('common.enable')}</button>
              </form>
            ) : selected ? renderProvider(selected) : (
              <>
                <section className="settings-model">
                  <h3><Cpu size={17} />{t('providers.defaultModel')}</h3>
                  <small>{t('settings.defaults')}</small>
                  {settings && defaultSelection && defaultSelection.agentType !== settings.defaultAgentType &&
                    <div className="account-picker">
                      <small>{t('settings.temp', { value: engineLabel(defaultSelection.agentType) })}</small>
                      <button type="button" className="small" disabled={saving}
                        onClick={() => void handleDefaultModelChange(defaultSelection)}><Check size={15} />{t('providers.setDefault')}</button>
                    </div>}
                  {kinds.length ? <ModelPicker labeled disabled={saving || !settings} value={defaultSelection}
                    onChange={next => void handleDefaultModelChange(next)} /> :
                    <p>{refreshing ? t('common.checking') : t('providers.setup')}</p>}
                </section>
                <section className="provider-overview">
                  <h3><Gauge size={17} />{t('common.accounts') + ' · ' + t('providers.quota')}</h3>
                  {connected.map(p => {
                    const snapshot = accounts?.providers[p.id as AgentProvider]
                    const active = snapshot?.accounts.find(a => a.id === snapshot.activeAccountId)
                    const accountName = active && accountLabelText(locale, active)
                    const row = usage.find(r => r.id === p.id)
                    const login = providerLogin(p, accounts, catalog[p.id])
                    return <button key={p.id} type="button" className="provider-link" onClick={() => navigate(p.id)}
                      aria-label={p.name + ' · ' + t('providers.manage')}>
                      <i style={{ background: engineColor(p.id) }} />
                      <span className="provider-identity">
                        <strong>{p.name}</strong>
                        <small title={accountName}>{active ? [accountName, active.planType].filter(Boolean).join(' · ') : t(AUTH_LABELS[login].text)}</small>
                      </span>
                      {snapshot?.supported && login === 'unauthenticated'
                        ? <span className="provider-action">{t('common.signIn')}</span>
                        : row && <QuotaUsage row={row} compact />}
                      <ChevronRight size={16} />
                    </button>
                  })}
                  {!connected.length && <p>{refreshing ? t('common.loading') : t('providers.setup')}</p>}
                </section>
              </>
            )}
          </div>
        </div>
      </section>
    </DialogLayer>
  )
}
