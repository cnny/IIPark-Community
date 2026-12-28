import { renderFailure, secretaryTitle, type CommandFailure } from './peopleText.js'
import { ipcError } from '../state/useLocalizedError.js'
import { X, Undo2, BookOpen, ChevronRight, Info } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { SECRETARY_ID, type SecretaryThreadSummary } from '../../shared/company.js'
import { LinxiPortrait } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { useLanguage } from '../state/i18n.js'

const AgentText = lazy(() => import('./AgentText.js').then(module => ({ default: module.AgentText })))

export type ParkNotice =
  | { kind?: 'dispatch'; text: string }
  | { kind: 'reply'; threadId: string; text: string }

// Pending decisions belong to the live thread summaries, independently of the
// temporary reply notice. Reading a message never settles its proposal.
export function SecretaryReminders({ pending, reply, onOpen, onDismiss }: {
  pending: SecretaryThreadSummary[]
  reply?: Extract<ParkNotice, { kind: 'reply' }>
  onOpen?: (id: string, pending: boolean) => void
  onDismiss: () => void
}) {
  const { t: tr, intlLocale } = useLanguage()
  const secretary = useIIParkState(s => s.hud?.secretary)
  const replyThread = useIIParkState(s => reply && s.hud?.threads.find(t => t.id === reply.threadId))
  const showReply = reply && !pending.some(t => t.id === reply.threadId)
  const first = showReply
    ? { id: reply.threadId, title: reply.text, titleKind: replyThread?.title === reply.text ? replyThread.titleKind : undefined, openCards: 0 }
    : pending[0]
  if (!first) return null
  const title = secretaryTitle(first, tr)
  const rest = (showReply ? pending : pending.slice(1)).map(thread => ({
    id: thread.id, openCards: thread.openCards, title: secretaryTitle(thread, tr)
  }))
  const label = showReply ? tr('people.reply') : first.openCards.toLocaleString(intlLocale) + ' · ' + tr('common.pending')

  return (
    <div className="secretary-reply" role="status" aria-live="polite">
      <button type="button" className="reply-body" title={title}
        aria-label={`${showReply ? tr('people.reply') : label} · ${title}`}
        disabled={!onOpen} onClick={() => onOpen?.(first.id, first.openCards > 0)}>
        <LinxiPortrait id="reply-portrait" avatar={secretary?.avatar} mood="plan" />
        <span className="reply-byline"><strong>{secretary?.name ?? '林汐'}</strong>{label}</span>
        <span className="reply-subject">{title}</span>
        {onOpen && <ChevronRight size={16} aria-hidden />}
      </button>
      {showReply && <button type="button" className="notice-close" aria-label={tr('common.close')} onClick={onDismiss}>
        <X size={14} aria-hidden />
      </button>}
      {rest.length > 0 && <div className="reply-pending">
        {rest.map(t => <button key={t.id} type="button" disabled={!onOpen} title={t.title}
          onClick={() => onOpen?.(t.id, true)}>
          <small>{t.openCards.toLocaleString(intlLocale)} · {tr('common.pending')}</small>
          <span className="reply-subject">{t.title}</span>
          {onOpen && <ChevronRight size={16} aria-hidden />}
        </button>)}
      </div>}
    </div>
  )
}

export interface SoulToastProps {
  notice?: Exclude<ParkNotice, { kind: 'reply' }> | null
  onDismissNotice?: () => void
}

export function SoulToast({ notice, onDismissNotice }: SoulToastProps) {
  const { t: tr, locale } = useLanguage()
  const store = useIIParkStore()
  const soulToast = useIIParkState((s) => s.soulToast)
  const roster = useIIParkState((s) => s.hud?.roster)
  const secretary = useIIParkState((s) => s.hud?.secretary)
  const [undoing, setUndoing] = useState(false)
  const [undoError, setUndoError] = useState<{ id: string; text: CommandFailure } | null>(null)

  if (soulToast) {
    const ownerName =
      soulToast.botId === SECRETARY_ID
        ? secretary?.name ?? '林汐'
        : roster?.find((r) => r.botId === soulToast.botId)?.name ?? soulToast.botId
    const fileLabel = soulToast.target === 'memory' ? 'MEMORY.md' : 'SOUL.md'
    const text =
      soulToast.entry?.text ??
      (soulToast.op === 'remove' ? tr('people.removeOld') : tr('people.updated'))

    const handleUndo = async () => {
      if (undoing) return
      setUndoing(true)
      setUndoError(null)
      try {
        await store.undoSoulToast()
      } catch (err) {
        setUndoError({ id: soulToast.id, text: err instanceof Error ? ipcError(err) : '' })
      } finally {
        setUndoing(false)
      }
    }

    return (
      <div id="notice" className="soul" role="status" aria-live="polite">
        <BookOpen size={17} aria-hidden />
        <span>
          <strong>{ownerName}</strong> · <code>{fileLabel}</code>　<Suspense fallback={null}><AgentText inline text={text} /></Suspense>
          {undoError?.id === soulToast.id ? <small role="alert" className="danger"> ({renderFailure(undoError.text || tr('common.failed'), tr, locale)})</small> : null}
        </span>
        <button type="button" className="small" disabled={undoing} onClick={() => void handleUndo()}>
          <Undo2 size={14} aria-hidden />
          {undoing ? tr('people.processing') : tr('people.undo')}
        </button>
        <button
          type="button"
          className="small ghost"
          aria-label={tr('common.close')}
          onClick={() => store.dismissSoulToast()}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
    )
  }

  if (!notice) return null

  const close = onDismissNotice && (
    <button type="button" className="notice-close" aria-label={tr('common.close')} onClick={onDismissNotice}>
      <X size={14} aria-hidden />
    </button>
  )
  return (
    <div id="notice" className="park-notice" role="status" aria-live="polite">
      {notice.kind === 'dispatch' ? (
        <svg aria-hidden width="22" height="22" viewBox="0 0 16 16" shapeRendering="crispEdges">
          <path fill="#fff2cd" d="M0 7h2V6h2V5h2V4h2V3h3V2h2V1h3v2h-2v1h-2v1h-2v1H8v1H6v1H4v1H2V8H0z" />
          <path fill="#bd8145" d="M4 9h1V8h2V7h2V6h1V5h2V4h2V3h1v2L9 11H8v1H7v1H6v1H5v-4H4z" />
          <path fill="#ffcb78" d="M7 9h1V8h1V7h2V6h1V5h1V4h1V3h1V2h1v3h-1v3h-1v3h-1v3h-1v-1h-1v-1H9v-1H8v-1H7z" />
        </svg>
      ) : <Info size={17} aria-hidden />}
      <span>{notice.text}</span>
      {close}
    </div>
  )
}
