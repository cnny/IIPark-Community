import { accountLabelText, ipcError, noticeText, useLocalizedError } from '../state/useLocalizedError.js'
import { useLanguage } from '../state/i18n.js'
import { Check, Copy, ExternalLink, Settings2, KeyRound, LogIn, Pencil, Save, ShieldCheck, Trash2, UserPlus, UserRound, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { AgentAccountItem, AgentAccountLoginStartResult, AgentAccountMutationResult, ProviderAccountsSnapshot } from '../../shared/types.js'
import { KEY_PROVIDERS, usesProviderKey } from '../../shared/agents.js'
import { cliInstalled } from '../state/providerAccess.js'
import { useIIParkStore } from '../state/store.js'
import { IIParkSelect } from './IIParkSelect.js'

type Mutation = () => Promise<AgentAccountLoginStartResult | AgentAccountMutationResult>

export function ProviderAccounts({ snapshot, name, enabled }: {
  snapshot: ProviderAccountsSnapshot
  name: string
  enabled: boolean
}) {
  const { t, locale } = useLanguage()
  const store = useIIParkStore()
  const api = window.iipark.providers
  const { provider, activeAccountId, accounts, pendingLogin: login } = snapshot
  const [mode, setMode] = useState<'add' | 'rename' | 'remove'>()
  const [label, setLabel] = useState('')
  const [integration, setIntegration] = useState('')
  const [method, setMethod] = useState('')
  const [region, setRegion] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useLocalizedError()
  const [busy, setBusy] = useState(false)
  const [managing, setManaging] = useState(false)
  const active = accounts.find(account => account.id === activeAccountId)
  const editing = busy || !!mode || !!login
  const loginError = noticeText(locale, login?.mainNotice) ?? login?.error
  const credential = usesProviderKey(provider) ? KEY_PROVIDERS[provider] : null

  const credentialLabel = provider === 'copilot' ? 'GitHub · ' + t('providers.github')
    : provider === 'qoder' ? 'Qoder · ' + t('providers.token')
    : provider === 'kiro' ? 'Kiro · ' + t('providers.key') + ' · ' + t('providers.kiro')
    : 'CodeBuddy · ' + t('providers.key')
  const run = async (perform: Mutation) => {
    setBusy(true)
    setError('')
    try {
      const result = await perform()
      store.updateAccounts(result.state)
      if (!result.ok) {
        const { mainNotice, error } = result
        const pending = result.state.providers[provider]?.pendingLogin
        // A pending failure can be replaced asynchronously. Don't retain a second copy.
        if (pending && (mainNotice ? pending.mainNotice === mainNotice : error && pending.error === error)) return
        return setError((tr, lang) => noticeText(lang, mainNotice) ??
          (error || tr('common.accounts') + ' · ' + tr('common.failed')))
      }
      setMode(undefined)
      setManaging(false)
      setCode('')
      setLabel('')
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.accounts') + ' · ' + translate('common.failed'))
    } finally {
      setBusy(false)
    }
  }
  // A form or menu can still be open when a disable completes.
  const canLogin = () => enabled && store.providers.some(p => p.id === provider && p.enabled && cliInstalled(p))
  const reauthenticate = (account: AgentAccountItem) => {
    if (busy || !canLogin() || account.canReauthenticate === false) return
    void run(() => api.reauthenticateAccount({ provider, accountId: account.id }))
  }
  const finish = () => {
    if (busy || !canLogin() || !login?.acceptsInput || !code.trim()) return
    if (credential) setCode('')
    void run(() => api.finishLogin({ provider, loginSessionId: login.loginSessionId, code: code.trim() }))
  }
  useEffect(() => setCode(''), [login?.loginSessionId, enabled])
  useEffect(() => {
    if (!enabled && mode === 'add') setMode(undefined)
  }, [enabled, mode])

  return <div className="provider-accounts" aria-label={name + ' · ' + t('common.accounts')}>
    <div className="section-head">
      <h3><UserRound size={16} />{t('providers.accountList')}</h3>
      <button type="button" className={accounts.length ? 'small accent' : 'small primary'} disabled={!enabled || editing}
        onClick={() => {
          if (!canLogin()) return
          setLabel(''); setRegion(''); setMode('add'); setManaging(false); setError('')
        }}><UserPlus size={15} />{t('providers.addAccount')}</button>
    </div>
    {!accounts.length && !mode && !login && <p>{t('providers.emptyAccounts')}</p>}
    {!!accounts.length && !active && <small>{t('providers.currentAccount')} · {t('providers.noAccount')}</small>}
    {!!accounts.length && <ul className="provider-account-list">
      {accounts.map(account => {
        const current = account.id === activeAccountId
        const details = account.secondaryLabel || account.planType
        const needsLogin = account.needsSignIn
        return <li key={account.id} aria-current={current || undefined}>
          <div className="provider-identity">
            <div className="provider-account-name">
              <bdi>{accountLabelText(locale, account)}</bdi>
              {current && <span className="mint"><Check size={14} />{t('providers.currentAccount')}</span>}
            </div>
            {details && <small dir="auto">{details}</small>}
            {needsLogin && <small className="gold">{t('common.needsLogin')}</small>}
          </div>
          {needsLogin && account.canReauthenticate !== false ?
            <button type="button" className="small" disabled={editing || !enabled}
              onClick={() => reauthenticate(account)}>{t('providers.relogin')}</button>
            : !current && <button type="button" className="small" disabled={editing || needsLogin}
              onClick={() => void run(() => api.selectAccount({ provider, accountId: account.id }))}>
              {t('providers.switchAccount')}
            </button>}
          {current && <button type="button" className="small ghost" disabled={editing} aria-expanded={managing}
            onClick={() => setManaging(!managing)}><Settings2 size={15} />{t('providers.manage')}</button>}
          {current && managing && !mode && !login && <div className="account-manage">
            {!account.local && <>
              {enabled && !needsLogin && account.canReauthenticate !== false && <button type="button" className="small" disabled={busy}
                onClick={() => reauthenticate(account)}><LogIn size={15} />{t('providers.relogin')}</button>}
              <button type="button" className="small" disabled={busy}
                onClick={() => { setLabel(account.displayName ?? ''); setMode('rename') }}><Pencil size={15} />{t('common.rename')}</button>
              <button type="button" className="small ghost" disabled={busy}
                onClick={() => { setMode('remove'); setError('') }}><Trash2 size={15} />{t('common.remove')}</button>
            </>}
            <button type="button" className="small ghost" disabled={busy}
              onClick={() => void run(() => api.selectAccount({ provider, accountId: null }))}>{t('providers.noAccount')}</button>
          </div>}
        </li>
      })}
    </ul>}
    {enabled && !login && !mode && accounts.some(account => !account.local && account.canReauthenticate === false) &&
      <small>{t('providers.reauth')}</small>}
    {login ? <div className="account-auth">
      <strong><KeyRound size={15} /> {login.kind === 'add' ? t('providers.addAccount') : t('providers.relogin')} · {name}</strong>
      {credential && <small>
        {credentialLabel} · {t('providers.encrypted')}{' '}
        <a href={credential.docs} onClick={event => {
          event.preventDefault()
          void window.iipark.workspace.openExternal(credential.docs).catch(() => setError(translate => translate('providers.docs') + ' · ' + translate('common.unavailable')))
        }}>{t('providers.info')} <ExternalLink size={14} /></a>
      </small>}
      {enabled && login.authUrl && <>
        <a href={login.authUrl} onClick={e => {
          e.preventDefault()
          if (!canLogin()) return
          void window.iipark.workspace.openExternal(login.authUrl!).then(result => {
            if (!result.ok) setError(translate => translate('providers.linkError'))
          }).catch(() => setError(translate => translate('providers.linkError')))
        }}>{login.authUrl}</a>
        <button type="button" className="small" onClick={() => void navigator.clipboard.writeText(login.authUrl!)
          .catch(() => setError(translate => translate('providers.copyError')))}><Copy size={15} />{t('providers.copy')}</button>
      </>}
      {enabled && login.userCode && <div>{t('providers.device')} <code>{login.userCode}</code></div>}
      {loginError ? <div className="inline-error" role="alert">{loginError}</div>
        : login.acceptsInput && !login.ready ? <input type="password" autoComplete="off" aria-label={credential ? credentialLabel : t('providers.paste')}
            placeholder={credential ? t('providers.pasteKey') : t('providers.paste')} disabled={busy || !enabled} value={code} onChange={e => setCode(e.target.value)} />
        : <small role="status">{login.ready ? t('common.saving') : t('common.signIn') + ' · ' + t('common.waiting')}</small>}
      <div className="account-picker">
        {login.acceptsInput && !login.ready && !loginError && <button type="button" className="small primary"
          disabled={busy || !enabled || !code.trim()} onClick={finish}><ShieldCheck size={15} />{credential ? t('providers.verify') : t('providers.finishLogin')}</button>}
        <button type="button" className="small" disabled={login.ready}
          onClick={() => void run(() => api.cancelLogin({ provider, loginSessionId: login.loginSessionId }))}>
          <X size={15} />{loginError ? t('common.close') : t('providers.cancelLogin')}</button>
      </div>
    </div> : mode && <form className="account-picker" onSubmit={e => {
      e.preventDefault()
      if (busy || (mode === 'add' && !canLogin())) return
      if (mode === 'add') void run(() => api.addAccount({
        provider, mode: 'login', displayName: label.trim() || null,
        ...(provider === 'workbuddy' ? { loginProvider: region } : {}),
        ...(provider === 'opencode' ? { loginProvider: integration.trim(), loginMethod: method.trim() || undefined } : {})
      }))
      if (mode === 'rename' && active) void run(() => api.renameAccount({ provider, accountId: active.id, displayName: label.trim() || null }))
      if (mode === 'remove' && active) void run(() => api.removeAccount({ provider, accountId: active.id }))
    }}>
      {mode === 'remove' ? <span>{t('providers.deleteAccount', { value: '\u2068' + (active ? accountLabelText(locale, active) : '') + '\u2069' })}</span>
        : <input dir="auto" aria-label={t('providers.editLabel')} autoFocus value={label} maxLength={80} placeholder={t('providers.editLabel') + ' · ' + t('providers.optional')}
            onChange={e => setLabel(e.target.value)} />}
      {mode === 'add' && provider === 'opencode' && <>
        <input dir="ltr" required placeholder={t('providers.service') + ' · github-copilot'} aria-label={t('providers.service')} value={integration} onChange={e => setIntegration(e.target.value)} />
        <input dir="ltr" placeholder={t('providers.method') + ' · ' + t('providers.optional')} aria-label={t('providers.method')} value={method} onChange={e => setMethod(e.target.value)} />
      </>}
      {mode === 'add' && provider === 'workbuddy' && <IIParkSelect aria-label={'CodeBuddy · ' + t('providers.region')}
        value={region} onChange={setRegion} disabled={busy} placeholder={'CodeBuddy · ' + t('providers.region')} options={[
          { value: 'internal', label: t('providers.china') + ' · copilot.tencent.com' },
          { value: 'international', label: t('providers.international') + ' · codebuddy.ai' }
        ]} />}
      <button type="submit" className={mode === 'remove' ? 'small danger-btn' : 'small primary'}
        disabled={busy || (mode === 'add' && (!enabled || (provider === 'workbuddy' && !region)))}>
        {mode === 'remove' ? <><Trash2 size={15} />{t('common.confirmRemove')}</>
          : mode === 'rename' ? <><Save size={15} />{t('common.save')}</>
          : credential ? <><KeyRound size={15} />{t('providers.pasteKey')}</> : <><LogIn size={15} />{t('common.signIn')}</>}
      </button>
      <button type="button" className="small" disabled={busy} onClick={() => { setMode(undefined); setError('') }}>{t('common.cancel')}</button>
    </form>}
    {error && <div role="alert" className="inline-error">{error}</div>}
  </div>
}
