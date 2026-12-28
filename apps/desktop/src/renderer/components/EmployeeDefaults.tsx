import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { useLanguage } from '../state/i18n.js'
import { Archive, Bot, ChevronRight, Link2, Save, ShieldCheck, SlidersHorizontal, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { AgentModelSelection, RosterEntry } from '../../shared/company.js'
import { DEFAULT_CHAT_AUTO_ARCHIVE_DAYS, DEFAULT_EMPLOYEE_PERMISSION, employeeHireSettings, isChatAutoArchiveDays } from '../../shared/employees.js'
import { PixelAvatar } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import { DialogLayer } from './DialogLayer.js'
import { commandErrors } from './peopleText.js'
import { effortLabel, ModelPicker, PermissionPicker, permissionOptions } from './ModelPicker.js'

function permissionOf(member: RosterEntry) {
  return member.config?.permissionMode ?? member.inheritedPermissionMode ?? DEFAULT_EMPLOYEE_PERMISSION
}

export function EmployeeDefaults({ member, compact }: { member: RosterEntry; compact?: boolean }) {
  const { t } = useLanguage()
  const [open, setOpen] = useState(false)
  const { selection } = useProviderChoices()
  const choice = member.config ?? selection
  const models = useIIParkState(s => choice ? s.catalog[choice.agentType]?.models : undefined)
  const model = choice?.modelId ? models?.find(m => m.id === choice.modelId) : models?.find(m => m.isDefault) ?? models?.[0]
  const summary = [model?.displayName || choice?.modelId || t('app.campus') + ' · ' + t('common.default'), effortLabel(model, choice?.reasoningEffort),
    permissionOptions.find(p => p.value === permissionOf(member))?.label].filter(Boolean).join(' · ')
  return <>
    <button type="button" className={compact ? 'employee-defaults-icon' : 'employee-defaults-link'}
      title={t('providers.work') + ' · ' + summary} aria-label={t('providers.work')} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <SlidersHorizontal size={16} />
      {!compact && <><b>{t('providers.work')}</b><span>{summary}</span><ChevronRight size={15} /></>}
    </button>
    {open && createPortal(<DefaultsDialog member={member} park={selection} close={() => setOpen(false)} />,
      document.getElementById('root')!)}
  </>
}

function DefaultsDialog({ member, park, close }: { member: RosterEntry; park: AgentModelSelection | null; close: () => void }) {
  const { t } = useLanguage()
  const store = useIIParkStore()
  const [employee, setEmployee] = useState<AgentModelSelection | null>(member.config ?? null)
  const [worker, setWorker] = useState<AgentModelSelection | null>(member.workerConfig ?? null)
  const [permission, setPermission] = useState(permissionOf(member))
  const [days, setDays] = useState(String(member.chatAutoArchiveDays ?? DEFAULT_CHAT_AUTO_ARCHIVE_DAYS))
  const validDays = isChatAutoArchiveDays(Number(days))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useLocalizedError()
  const save = async () => {
    setBusy(true)
    try {
      const result = await store.command({
        action: 'set_employee_defaults', botId: member.botId,
        ...employeeHireSettings(employee, permission), workerConfig: worker, chatAutoArchiveDays: Number(days)
      })
      if (!result.ok) return setError(result.errors?.length
        ? commandErrors(result.errors, result.errorNotices)
        : translate => translate('common.saveError'))
      close()
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.saveError'))
    } finally {
      setBusy(false)
    }
  }
  const picker = (robot: boolean) => {
    const value = robot ? worker : employee
    const set = robot ? setWorker : setEmployee
    const source = robot ? employee ?? park : park
    const label = robot ? t('providers.worker') + ' · ' + t('providers.model') : t('providers.employee') + ' · ' + t('providers.model')
    const follow = robot ? t('providers.follow') + ' · ' + t('providers.employee') : t('providers.follow') + ' · ' + t('app.campus')
    return <section aria-label={label}>
      <div className="defaults-label">
        {robot ? <Bot size={18} /> : <UserRound size={17} />}
        <h3>{label}</h3>
        <button type="button" className="defaults-follow" aria-pressed={!value} disabled={busy || !source}
          onClick={() => {
            if (!source) return
            const { agentType, modelId, reasoningEffort, serviceTier } = source
            set(value ? null : { agentType, modelId, reasoningEffort, serviceTier })
          }}>
          <Link2 size={14} />{follow}
        </button>
      </div>
      <ModelPicker value={value ?? source} disabled={busy} onChange={set} />
    </section>
  }
  return <DialogLayer className="iipark-backdrop" onClick={e => {
    e.stopPropagation()
    if (e.target === e.currentTarget && !busy) close()
  }} onKeyDown={e => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
      e.preventDefault()
      e.stopPropagation()
      if (!busy) close()
    }
  }}>
    <section className="iipark-dialog employee-defaults" role="dialog" aria-modal="true" aria-label={t('providers.work')}>
      <div className="iipark-dialog-head">
        <PixelAvatar avatar={member.avatar} size={34} ariaLabel={member.name} />
        <h2>{t('providers.work')} · <bdi>{member.name}</bdi></h2>
        <button type="button" className="close" aria-label={t('common.close')} disabled={busy} onClick={close}><X size={17} /></button>
      </div>
      <div className="iipark-dialog-body">
        {picker(false)}
        <div className="defaults-permission">
          <div className="defaults-label"><ShieldCheck size={17} /><h3>{t('providers.access')}</h3></div>
          <PermissionPicker aria-label={t('providers.access')} value={permission} detailed disabled={busy} onChange={setPermission} />
        </div>
        <section className="defaults-archive">
          <div className="defaults-label">
            <Archive size={17} /><h3>{t('providers.archive')}</h3>
            <label>{t('providers.days')}
              <input type="number" min="1" step="1" aria-label={t('providers.days')} aria-invalid={!validDays}
                disabled={busy} value={days} onChange={e => setDays(e.target.value)} />
            </label>
          </div>
          {validDays ? <small>{t('providers.keep')}</small>
            : <small className="inline-error" role="alert">{t('providers.invalidDays')}</small>}
        </section>
        <div className="defaults-worker">
          {picker(true)}
          <small>{t('providers.inherit')}</small>
        </div>
        {error && <div className="inline-error" role="alert">{error}</div>}
      </div>
      <div className="iipark-dialog-foot">
        <small>{t('providers.next')}</small>
        <button type="button" onClick={close} disabled={busy}>{t('common.cancel')}</button>
        <button type="button" className="primary" onClick={() => void save()} disabled={busy || !validDays}><Save size={16} />{busy ? t('common.saving') : t('common.save')}</button>
      </div>
    </section>
  </DialogLayer>
}
