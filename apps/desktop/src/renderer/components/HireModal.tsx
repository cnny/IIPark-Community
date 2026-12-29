import { ArrowLeft, ChevronRight, History, Send, Shuffle, UserCheck, UserPlus, UserRoundSearch, X, Zap } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { COMPANY_PRESETS, type SecretaryThreadSummary } from '../../shared/company.js'
import { quickCandidate } from '../../shared/company-logic.js'
import { PixelAvatar } from '../campus/pixels.js'
import { playIIParkCue, useIIParkState, useIIParkStore } from '../state/store.js'
import { DialogLayer } from './DialogLayer.js'
import { customHireAvatar, hireExample, hireHelp } from './editionForms.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import '../styles/office-forms.css'

export interface HireModalProps {
  onClose: () => void
  initialMode: 'menu' | 'quick'
  onQuickHired: (name: string) => void
  onInterview: (threadId: string) => void
  onReview: (threadId: string) => void
  onRehired: (botId: string) => void
  interview?: SecretaryThreadSummary
}

export function HireModal({ onClose, initialMode, onQuickHired, onInterview, onReview, onRehired, interview }: HireModalProps) {
  const { intlLocale } = useLanguage()
  const store = useIIParkStore()
  const secretaryObj = useIIParkState(s => s.hud?.secretary)
  const roster = useIIParkState(s => s.hud?.roster)
  const soundEnabled = useIIParkState(s => s.hud?.config.ui.soundEnabled ?? true)
  const secretary = secretaryObj?.name ?? '林汐'
  const retired = roster?.filter(member => member.retired) ?? []
  const people = secretaryObj && roster ? [secretaryObj, ...roster] : []
  const [candidate, setCandidate] = useState(() => initialMode === 'quick' ? quickCandidate(people) : undefined)
  const [custom, setCustom] = useState(false)
  const preview = useRef<HTMLDivElement>(null)
  const confirming = useRef(false)
  const [request, setRequest] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useLocalizedError()
  const quick = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const busy = pending
  const stage = interview?.recruitment?.stage
  const title = stage === 'interviewing' ? t('people.viewInterview') : stage === 'ready' ? t('people.screening')
    : stage === 'failed' ? t('app.hiring') : t('people.custom')
  const hint = stage === 'interviewing' ? secretary + ' · ' + t('campus.interview') : stage === 'ready' ? t('app.screening')
    : stage === 'failed' ? t('app.incomplete') + ' · ' + t('app.callSecretary') : secretary + ' · ' + t('people.hireHelp')

  useLayoutEffect(() => {
    // Keep keyboard focus off the hire button until the owner explicitly selects it.
    (custom ? input.current : candidate ? preview.current : quick.current)?.focus({ preventScroll: true })
  }, [custom, candidate])

  const back = () => {
    setError('')
    setCustom(false)
    setCandidate(undefined)
  }

  const confirmQuickHire = async () => {
    if (!candidate || confirming.current) return
    confirming.current = true
    setPending(true)
    setError('')
    try {
      const result = await store.command({ action: 'confirm_quick_hire', candidate })
      if (!result.botId) throw new Error()
      playIIParkCue('hire', soundEnabled)
      onQuickHired(candidate.name)
    } catch (err) {
      confirming.current = false
      setPending(false)
      setError(err instanceof Error && err.message ? ipcError(err) : tr => tr('people.hireFailed'))
    }
  }

  const submit = async (rehireId?: string) => {
    if (busy || (!rehireId && !request.trim())) return
    setPending(true)
    setError('')
    try {
      if (rehireId) {
        await store.command({ action: 'rehire', botId: rehireId })
        playIIParkCue('hire', soundEnabled)
        onRehired(rehireId)
      } else {
        const result = await store.command({ action: 'recruit', request: request.trim() })
        if (!result.threadId) throw new Error()
        onInterview(result.threadId)
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? ipcError(err) : tr => tr('people.hireFailed'))
    } finally {
      setPending(false)
    }
  }

  return <DialogLayer className="iipark-backdrop hire-backdrop" onClick={e => {
    if (!busy && e.detail <= 1 && e.target === e.currentTarget) onClose()
  }} onKeyDown={e => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape' && (busy || custom || (candidate && initialMode === 'menu'))) {
      e.preventDefault()
      if (!busy) back()
    }
    if (e.key === 'Enter' && e.repeat) e.preventDefault()
  }}>
    <section className="iipark-dialog hire-dialog" role="dialog" aria-modal="true" aria-label={t('app.hiring')}>
      <div className="hire-header">
        {(custom || (candidate && initialMode === 'menu')) && <button type="button" className="ghost icon-btn"
          aria-label={t('campus.back')} disabled={busy} onClick={back}><ArrowLeft size={18} /></button>}
        <h2><UserPlus size={17} />{custom ? t('people.custom') : candidate ? t('campus.quickHire') : t('app.hiring')}</h2>
        <button type="button" className="close ghost" aria-label={t('common.close')} disabled={busy} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      {candidate ? <>
        <div className="quick-candidate" ref={preview} tabIndex={-1} aria-live="polite">
          <PixelAvatar key={candidate.id} avatar={candidate.avatar} size={84} full />
          <div>
            <small>{t('people.candidate')}</small>
            <strong>{candidate.name}</strong>
            <span>{t('people.hireNow')}</span>
          </div>
        </div>
        <div className="quick-actions">
          <button type="button" className="ghost" disabled={busy} onClick={() => {
            setError('')
            setCandidate(quickCandidate([...people, candidate]))
          }}><Shuffle size={15} />{t('people.another')}</button>
          <button type="button" disabled={busy} className="primary" onClick={e => {
            if (e.detail <= 1) void confirmQuickHire()
          }}><UserCheck size={16} />{busy ? t('people.processing') : t('people.hire') + ' · ' + candidate.name}</button>
        </div>
      </> : custom ? <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <label htmlFor="hire-request">{t('people.hirePrompt')}</label>
        <textarea id="hire-request" ref={input} rows={3} maxLength={6000} disabled={busy}
          value={request} onChange={e => setRequest(e.target.value)} placeholder={hireExample} dir="auto"
          onKeyDown={e => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            if (!e.repeat) void submit()
          }} />
        <div className="hire-submit">
          <small>{t('people.interviewBy', { name: secretary })} {hireHelp}</small>
          <button type="submit" className="primary" disabled={busy || !request.trim()}>
            <Send size={16} />{pending ? t('people.processing') : t('people.assign') + ' · ' + secretary}
          </button>
        </div>
      </form> : <>
        <button ref={quick} type="button" className="hire-option primary" aria-label={t('campus.quickHire')}
          disabled={busy} onClick={() => { setError(''); setCandidate(quickCandidate(people)) }}>
          <span className="hire-characters">
            {[4, 1, 0].map((i, position) =>
              <PixelAvatar key={i} size={position === 1 ? 51 : 40} full avatar={COMPANY_PRESETS[i].avatar} />)}
          </span>
          <span><strong><Zap size={16} />{t('campus.quickHire')}</strong><small>{t('people.shortlist')}</small></span>
          <ChevronRight size={18} />
        </button>
        <button type="button" className="hire-option" aria-label={title} disabled={busy} onClick={() => {
          if (interview) {
            if (stage === 'interviewing') onInterview(interview.id)
            else onReview(interview.id)
          } else {
            setError('')
            setCustom(true)
          }
        }}>
          <span className="hire-characters">
            <PixelAvatar size={54} full avatar={interview?.recruitment?.avatar ?? customHireAvatar} />
          </span>
          <span><strong><UserRoundSearch size={16} />{title}</strong><small>{hint}</small></span>
          <ChevronRight size={18} />
        </button>
        {retired.length > 0 && <details className="hire-retired">
          <summary><History size={15} />{t('people.rehire')} ({retired.length.toLocaleString(intlLocale)})</summary>
          {retired.map(member => <div key={member.botId}>
            <PixelAvatar avatar={member.avatar} size={32} />
            <div><b>{member.name}</b><small>{member.title}</small></div>
            <button type="button" className="small accent" disabled={busy}
              onClick={() => void submit(member.botId)}><UserPlus size={15} />{t('people.rehire')}</button>
          </div>)}
        </details>}
      </>}
      {error && <div className="inline-error" role="alert">{error}</div>}
    </section>
  </DialogLayer>
}
