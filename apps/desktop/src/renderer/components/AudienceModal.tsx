import { useLanguage } from '../state/i18n.js'
import type { Translate } from '../../shared/i18n.js'
import { actionError, ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { WorkspaceHost, WorkspaceButton } from './WorkspacePanel.js'
import { ArrowRight, CircleCheck, ClipboardCheck, Maximize2, Minimize2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EscalationItem } from '../../shared/company.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { audienceLabel, audienceTopic } from '../state/taskDetail.js'
import { AudienceThread } from './AudienceThread.js'
import type { ChatDraft } from './ChatComposer.js'
import { ReviseDeliveryButton } from './DeliveryButton.js'
import { DialogLayer } from './DialogLayer.js'
import { IIParkSelect } from './IIParkSelect.js'
import { TaskBrowserButton } from './TaskBrowser.js'
import type { AnswerPrompt } from './WorkTrace.js'
import '../styles/workflow.css'

export interface AudienceModalProps {
  selected: EscalationItem
  onClose: () => void
  onSelect: (entry?: EscalationItem) => void
  onOpenChat: (botId: string, sessionId?: string, workItemId?: string) => void
  onOpenSession: (sessionId: string, taskId: string, employeeName: string, taskTitle: string, robotId?: string, workItemId?: string) => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

function followingRequests(queue: EscalationItem[], selected: EscalationItem) {
  const others = queue.filter(q => q.id !== selected.id)
  const sameEmployee = others.filter(q => q.botIds[0] === selected.botIds[0])
  return { sameEmployee, next: sameEmployee[0] ?? others[0] }
}

export function AudienceModal({
  selected, onClose, onSelect, onOpenSession, onOpenChat, onNotify
}: AudienceModalProps) {
  const { t, locale, intlLocale, dir } = useLanguage()
  const store = useIIParkStore()
  const queue = useIIParkState(s => s.hud?.queue) ?? []
  const roster = useIIParkState(s => s.hud?.roster) ?? []
  const [receipt, setReceipt] = useState<{ id: string; text: (translate: Translate) => string }>()
  const [error, setError] = useLocalizedError()
  const [submittingId, setSubmittingId] = useState<string>()
  const submission = useRef<symbol | undefined>(undefined)
  const [fullscreen, setFullscreen] = useState(false)
  const drafts = useRef(new Map<string, ChatDraft & { text?: string }>())
  // Keep other requests from this visitor ahead of the rest of the queue.
  const { sameEmployee, next } = followingRequests(queue, selected)
  const answered = receipt?.id === selected.id
  const current = queue.find(item => item.id === selected.id)
  const keep = !selected.prompt || submittingId === selected.id || (answered && sameEmployee.length > 0)
  const entry = current ?? (keep ? selected : next?.prompt ? next : undefined)
  const id = entry?.id
  const submitting = !!id && submittingId === id
  const chatId = entry?.chatSessionId ?? entry?.sessionId
  const member = roster.find(r => r.botId === entry?.botIds[0])
  const name = member?.name ?? t('providers.employee')
  if (entry && !drafts.current.has(entry.id)) drafts.current.set(entry.id, {})
  useLayoutEffect(() => {
    if (entry !== selected) onSelect(entry)
  }, [entry, selected, onSelect])
  useLayoutEffect(() => {
    setSubmittingId(undefined)
    setError('')
    return () => { submission.current = undefined }
  }, [id])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Escape' || e.defaultPrevented) return
      if (!document.querySelector('.iipark-backdrop:not([inert]) > .iipark-audience')) return
      e.preventDefault()
      e.stopPropagation()
      if (fullscreen) setFullscreen(false)
      else onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fullscreen, onClose])

  const answer: AnswerPrompt = async (prompt, optionId, text, optionIds, formValues) => {
    if (!entry?.sessionId || submission.current || prompt.status !== 'pending') return
    if (prompt.type === 'approval' && !optionId) return
    const request = Symbol()
    submission.current = request
    setSubmittingId(entry.id)
    setError('')
    try {
      const result = prompt.type === 'approval'
        ? await window.iipark.sessions.respondApproval({
            sessionId: entry.sessionId, approvalId: prompt.approvalId, decision: optionId!, formValues
          })
        : await window.iipark.sessions.respondQuestion({
            sessionId: entry.sessionId, questionId: prompt.questionId, optionId, optionIds, freeText: text
          })
      if (submission.current !== request) return
      if (!result.ok) throw actionError(tr => tr('main.submit') + ' · ' + tr('common.failed'), result)
      const kind = prompt.type === 'approval' && prompt.options.find(o => o.optionId === optionId)?.kind
      const outcome = kind === 'allow_once' || kind === 'allow_always' ? 'chat.approved'
        : kind === 'reject_once' || kind === 'reject_always' ? 'chat.rejected' : 'chat.replied'
      const { sameEmployee, next } = followingRequests(store.hud?.queue ?? [], entry)
      if (next?.prompt || sameEmployee.length) {
        if (next?.prompt) onSelect(next)
        setReceipt({ id: entry.id, text: tr => [member?.name ?? tr('providers.employee'), entry.sessionTitle, tr(outcome)].filter(Boolean).join(' · ') })
      } else {
        onClose()
        onNotify(tr => (member?.name ?? tr('providers.employee')) + ' · ' + tr(outcome))
      }
    } catch (err) {
      if (submission.current === request) setError(ipcError(err))
    } finally {
      if (submission.current === request) {
        submission.current = undefined
        setSubmittingId(undefined)
      }
    }
  }

  const select = (item: EscalationItem) => {
    onSelect(item)
    setReceipt(undefined)
    setError('')
  }
  const pendingReport = current?.workItemId && !current.prompt
  const following = sameEmployee[0]
  const finishReport = () => {
    const target = following && store.hud?.queue.find(q => q.id === following.id)
    if (target) select(target)
    else onClose()
  }
  const receive = async () => {
    if (!pendingReport || !current.workItemId || !chatId || submission.current) return
    const request = Symbol()
    submission.current = request
    setSubmittingId(current.id)
    setError('')
    try {
      if (current.deliveryItemVersion !== undefined) {
        await window.iipark.sessions.updateDelivery(chatId, current.workItemId, current.deliveryItemVersion, 'accept')
      } else {
        await window.iipark.sessions.readWorkItem(chatId, current.id)
      }
      if (submission.current !== request) return
      finishReport()
    } catch (err) {
      if (submission.current === request) setError(ipcError(err))
    } finally {
      if (submission.current === request) {
        submission.current = undefined
        setSubmittingId(undefined)
      }
    }
  }
  const [heading, headingTone] = submitting ? [t('main.submit') + '…', 'session-running'] :
    answered ? [t('app.handled'), 'session-done'] : entry ? [audienceLabel(entry), 'session-attention'] : [t('chat.audience'), undefined]
  const reportTitle = entry?.workItemId && !entry.prompt ? entry.title : undefined
  const subtitle = reportTitle ? name + ' · ' + heading : entry?.sessionTitle
  const options = queue.filter(q => !answered || q.id !== selected.id).map(q => {
    const who = roster.find(r => r.botId === q.botIds[0])
    const topic = audienceTopic(q, locale)
    const status = audienceLabel(q)
    const label = [status, who?.name, topic, topic !== q.sessionTitle && q.sessionTitle].filter(Boolean).join(' · ')
    return { value: q.id, label, content: <><span className="session-attention">{status}</span>{label.slice(status.length)}</> }
  })
  return <DialogLayer className="iipark-backdrop office-audience" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <WorkspaceHost scope={{ sessionId: chatId, workItemId: entry?.workItemId }} compose={!!entry && !entry.prompt}>
    <section className={fullscreen ? 'iipark-audience is-fullscreen' : 'iipark-audience'}
      role="dialog" aria-modal="true" aria-label={t('chat.audience')}>
      <div className="iipark-audience-head">
        <div className="audience-title">
          <h2 className={headingTone} title={reportTitle}>{reportTitle || heading}</h2>
          {subtitle && <small title={subtitle}>{subtitle}</small>}
        </div>
        {options.length > (current && !answered ? 1 : 0) && <IIParkSelect aria-label={t('chat.pending')} options={options}
          className="audience-queue" value="" placeholder={t('common.pending') + ' · ' + options.length.toLocaleString(intlLocale)}
          onChange={value => {
            const item = queue.find(item => item.id === value)
            if (item) select(item)
          }} />}
        {chatId && <WorkspaceButton label={t('workspace.files') + ' · ' + t('workspace.changes')} />}
        {chatId && <TaskBrowserButton taskId={chatId} />}
        {entry && chatId && <button type="button" className="ghost" title={t('people.record')} aria-label={t('people.record')}
          onClick={() => onOpenSession(chatId, chatId, name, entry.sessionTitle || entry.title, undefined, entry.workItemId)}>
          <ClipboardCheck size={16} /><span>{t('people.record')}</span>
        </button>}
        <button type="button" className="ghost icon-btn" aria-label={fullscreen ? t('people.exitFull') : t('people.fullscreen')}
          title={fullscreen ? t('people.exitFull') : t('people.fullscreen')} onClick={() => setFullscreen(v => !v)}>
          {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
        <button type="button" className="close ghost" aria-label={t('common.close') + ' · ' + t('common.report')}
          title={pendingReport ? t('chat.later') : t('common.close') + ' · ' + t('common.report')} onClick={onClose}><X size={19} /></button>
      </div>
      {receipt && <div className="audience-receipt" role="status">
        <CircleCheck size={16} /><span>{receipt.text(t)}</span>
      </div>}
      {(pendingReport || (following && (answered || !entry?.prompt))) &&
        <div className="audience-following">
          {following ? <>
            <strong><bdi>{name}</bdi> · {t('common.pending')} · {sameEmployee.length.toLocaleString(intlLocale)}</strong>
            <span>{audienceTopic(following, locale)}</span>
          </> : <span>{current?.deliveryItemVersion !== undefined ? t('chat.received') + ' → ' + t('common.done') : t('chat.read') + ' → ' + t('campus.following')}</span>}
          {pendingReport && chatId && current.workItemId && current.deliveryItemVersion !== undefined &&
            <ReviseDeliveryButton sessionId={chatId} disabled={submitting} onSent={finishReport}
              item={{ id: current.workItemId, title: current.title, version: current.deliveryItemVersion }} />}
          {pendingReport ? <button type="button" className="small primary" disabled={submitting} onClick={receive}>
            <CircleCheck size={15} />{current.deliveryItemVersion !== undefined ? t('chat.received') : t('chat.read')}{following && ' · ' + t('chat.next')}
          </button> : <button type="button" className="small gold-btn" disabled={submitting} onClick={() => select(following)}>
            {t('chat.next')}<ArrowRight style={{ transform: dir === 'rtl' ? 'scaleX(-1)' : undefined }} size={15} />
          </button>}
        </div>}
      {entry && chatId ? <div className="audience-conversation">
        <AudienceThread key={entry.id} entry={entry} member={member} submitting={submitting} answered={answered} answer={answer}
          draft={drafts.current.get(entry.id)!}
          onChat={() => onOpenChat(entry.botIds[0], chatId, entry.workItemId)}
          onFork={session => onOpenChat(entry.botIds[0], session.id)}
          warning={error && <div className="inline-error" role="alert">{error}
            <button type="button" className="ghost small" onClick={() => setError('')}>{t('common.close')}</button>
          </div>} />
      </div> : <div className="audience-empty">{t('app.empty')}</div>}
    </section>
    </WorkspaceHost>
  </DialogLayer>
}
