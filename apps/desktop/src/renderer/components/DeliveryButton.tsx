import { Archive, ArchiveRestore, CircleCheck, LoaderCircle, Undo2, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { nextDeliveryAction, type EmployeeWorkItem } from '../../shared/employees.js'
import { useLanguage } from '../state/i18n.js'
import { actionError, ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { DialogLayer } from './DialogLayer.js'

const actions = {
  accept: { key: 'chat.received', icon: CircleCheck },
  archive: { key: 'work.archive', icon: Archive },
  restore: { key: 'work.restore', icon: ArchiveRestore }
}

export function deliveryReplyFor(item?: EmployeeWorkItem) {
  if (item?.status !== 'done' || nextDeliveryAction(item) !== 'accept') return
  return { itemId: item.id, version: item.version }
}

interface RevisionTarget {
  sessionId: string
  item: Pick<EmployeeWorkItem, 'id' | 'title' | 'version'>
}

function RevisionDialog({ sessionId, item, close, onSent }: RevisionTarget & {
  close: () => void
  onSent?: () => void
}) {
  const { t } = useLanguage()
  const input = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useLocalizedError()
  useLayoutEffect(() => { input.current?.focus() }, [])

  const submit = async () => {
    if (sending || !text.trim()) return
    input.current?.focus()
    setSending(true)
    setError('')
    try {
      const result = await window.iipark.sessions.send({
        sessionId, text: text.trim(), deliveryReply: { itemId: item.id, version: item.version, revise: true }
      })
      if (!result.ok) throw actionError(tr => tr('work.feedback') + ' · ' + tr('work.sendFailed'), result)
    } catch (err) {
      setSending(false)
      setError(ipcError(err))
      return
    }
    close()
    onSent?.()
  }

  return createPortal(<DialogLayer className="iipark-backdrop" onKeyDown={e => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || e.keyCode === 229) return
    e.preventDefault()
    e.stopPropagation()
    if (!sending) close()
  }}>
    <form className="iipark-dialog delivery-revision" role="dialog" aria-modal="true" aria-label={t('work.revise')}
      onSubmit={e => { e.preventDefault(); void submit() }}>
      <div className="iipark-dialog-head">
        <h2><Undo2 size={17} />{t('work.revise')}</h2>
        <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('work.revise')} disabled={sending} onClick={close}><X size={17} /></button>
      </div>
      <div className="iipark-dialog-body">
        <strong dir="auto" title={item.title}>{item.title}</strong>
        <label className="iipark-field">{t('work.feedback')}
          <textarea dir="auto" ref={input} required rows={4} readOnly={sending} value={text}
            placeholder={t('work.hint')}
            onChange={e => { setText(e.target.value); setError('') }} />
        </label>
        {error && <div className="inline-error" role="alert">{error}</div>}
      </div>
      <div className="iipark-dialog-foot">
        <button type="button" disabled={sending} onClick={close}>{t('common.cancel')}</button>
        <button type="submit" className="primary" disabled={sending || !text.trim()}>
          {sending ? <LoaderCircle size={15} /> : <Undo2 size={15} />}{sending ? t('meetings.sending') : t('work.revise')}
        </button>
      </div>
    </form>
  </DialogLayer>, document.getElementById('root')!)
}

export function ReviseDeliveryButton({ sessionId, item, onSent, disabled, compact }: RevisionTarget & {
  onSent?: () => void
  disabled?: boolean
  compact?: boolean
}) {
  const { t } = useLanguage()
  const [target, setTarget] = useState<RevisionTarget>()
  const label = t('work.revise') + ' · ' + item.title
  return <>
    <button type="button" className="small delivery-action" data-action="revise" title={label} aria-label={label}
      disabled={disabled} onClick={() => setTarget({ sessionId, item })}>
      <Undo2 size={15} />{!compact && t('work.revise')}
    </button>
    {target && <RevisionDialog {...target} close={() => setTarget(undefined)} onSent={onSent} />}
  </>
}

export function DeliveryButton({ sessionId, item, reload, compact }: {
  sessionId: string
  item: Pick<EmployeeWorkItem, 'id' | 'title' | 'version' | 'status' | 'acceptedAt' | 'archivedAt'>
  reload?: () => void
  compact?: boolean
}) {
  const { t } = useLanguage()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useLocalizedError()
  if (item.status !== 'done') return null
  const action = nextDeliveryAction(item)
  const { key, icon: Icon } = actions[action]
  const label = t(key)
  const submit = async () => {
    setSaving(true)
    setError('')
    try {
      await window.iipark.sessions.updateDelivery(sessionId, item.id, item.version, action)
      reload?.()
    } catch (err) {
      setSaving(false)
      setError(ipcError(err))
    }
  }
  return <>
    {action === 'accept' && <ReviseDeliveryButton sessionId={sessionId} item={item}
      disabled={saving} compact={compact} onSent={reload} />}
    <button type="button" className="small delivery-action" data-action={action}
      aria-label={label + ' · ' + item.title} title={label + ' · ' + item.title}
      disabled={saving} onClick={event => { if (event.detail < 2) void submit() }}>
      {saving ? <LoaderCircle size={15} /> : <Icon size={15} />}
      {(!compact || action === 'accept') && label}
    </button>
    {error && <div className="work-warning" role="alert">{error}</div>}
  </>
}
