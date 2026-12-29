import { renderFailure, secretaryTitle, type CommandFailure } from './peopleText.js'
import { ipcError } from '../state/useLocalizedError.js'
import { X, Undo2, BookOpen, ChevronRight, Info } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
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
        <span className="reply-byline"><strong>{secretary?.name ?? tr('app.secretary')}</strong>{label}</span>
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

export function reconcileSoulToastFocus(
  focused: boolean,
  container: Pick<Node, 'contains'> | null,
  activeElement: Node | null | undefined
): boolean {
  if (!focused) return false
  if (container && activeElement !== undefined) {
    return container.contains(activeElement)
  }
  return focused
}

export function syncSoulToastPause(
  store: Pick<ReturnType<typeof useIIParkStore>, 'pauseSoulToastTimer' | 'resumeSoulToastTimer'>,
  state: { hovered: boolean; focused: boolean },
  container: Pick<Node, 'contains'> | null,
  activeElement: Node | null | undefined
): boolean {
  const stillFocused = reconcileSoulToastFocus(state.focused, container, activeElement)
  if (state.hovered || stillFocused) store.pauseSoulToastTimer()
  else store.resumeSoulToastTimer()
  return stillFocused
}

export interface SoulToastProps {
  notice?: Exclude<ParkNotice, { kind: 'reply' }> | null
  onDismissNotice?: () => void
}

export function SoulToast({ notice, onDismissNotice }: SoulToastProps) {
  const { t: tr, locale, intlLocale } = useLanguage()
  const store = useIIParkStore()
  const soulToast = useIIParkState((s) => s.soulToast)
  const queuedCount = useIIParkState((s) => s.soulToastPendingCount)
  const roster = useIIParkState((s) => s.hud?.roster)
  const secretary = useIIParkState((s) => s.hud?.secretary)
  const [undoingId, setUndoingId] = useState<string | null>(null)
  const [undoError, setUndoError] = useState<{ id: string; text: CommandFailure } | null>(null)
  const soulRef = useRef<HTMLDivElement | null>(null)
  const hoveredRef = useRef(false)
  const focusedRef = useRef(false)
  const soulToastId = soulToast?.id ?? null

  const syncPause = () => {
    const activeEl = typeof document !== 'undefined' ? document.activeElement : undefined
    focusedRef.current = syncSoulToastPause(
      store,
      { hovered: hoveredRef.current, focused: focusedRef.current },
      soulRef.current,
      activeEl
    )
  }

  useEffect(() => {
    if (!soulToastId) {
      hoveredRef.current = false
      focusedRef.current = false
      store.resumeSoulToastTimer()
      return
    }
    const activeEl = typeof document !== 'undefined' ? document.activeElement : undefined
    focusedRef.current = syncSoulToastPause(
      store,
      { hovered: hoveredRef.current, focused: focusedRef.current },
      soulRef.current,
      activeEl
    )
  }, [store, soulToastId, undoingId])

  useEffect(() => () => {
    hoveredRef.current = false
    focusedRef.current = false
    store.resumeSoulToastTimer()
  }, [store])

  if (!soulToast && !notice) return null

  const close = onDismissNotice && (
    <button type="button" className="notice-close" aria-label={tr('common.close')} onClick={onDismissNotice}>
      <X size={14} aria-hidden />
    </button>
  )

  const noticeEl = notice ? (
    <div key="park-notice" id="notice" className="park-notice" role="status" aria-live="polite">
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
  ) : null

  let soulEl = null
  if (soulToast) {
    const activeId = soulToast.id
    const isUndoing = undoingId === activeId
    const ownerName =
      soulToast.botId === SECRETARY_ID
        ? secretary?.name ?? tr('app.secretary')
        : roster?.find((r) => r.botId === soulToast.botId)?.name ?? soulToast.botId
    const fileLabel =
      soulToast.target === 'memory'
        ? (soulToast.topic ? `memory/${soulToast.topic}.md` : 'MEMORY.md')
        : 'SOUL.md'
    const text =
      soulToast.entry?.text ??
      (soulToast.op === 'remove' ? tr('people.removeOld') : tr('people.updated'))

    const handleUndo = async () => {
      if (undoingId === activeId) return
      setUndoingId(activeId)
      setUndoError((prev) => (prev?.id === activeId ? null : prev))
      try {
        await store.undoSoulToast(activeId)
      } catch (err) {
        setUndoError({ id: activeId, text: err instanceof Error ? ipcError(err) : '' })
      } finally {
        setUndoingId((prev) => (prev === activeId ? null : prev))
      }
    }

    soulEl = (
      <div
        key="soul-notice"
        ref={soulRef}
        id="soul-notice"
        className="soul"
        role="status"
        aria-live="polite"
        onMouseEnter={() => {
          hoveredRef.current = true
          syncPause()
        }}
        onMouseLeave={() => {
          hoveredRef.current = false
          syncPause()
        }}
        onFocus={() => {
          focusedRef.current = true
          syncPause()
        }}
        onBlur={(e) => {
          const nextTarget = e?.relatedTarget as Node | null | undefined
          if (nextTarget && e?.currentTarget?.contains?.(nextTarget)) return
          focusedRef.current = false
          syncPause()
        }}
      >
        <BookOpen size={17} aria-hidden />
        <span>
          <strong>{ownerName}</strong> · <code style={{ marginInlineEnd: 6 }}>{fileLabel}</code> <Suspense fallback={text}><AgentText inline text={text} /></Suspense>
          {queuedCount > 0 ? <small style={{ opacity: 0.78 }}> (+{queuedCount.toLocaleString(intlLocale)})</small> : null}
          {undoError?.id === activeId ? <small role="alert" className="danger"> ({renderFailure(undoError.text || tr('common.failed'), tr, locale)})</small> : null}
        </span>
        <button type="button" className="small" disabled={isUndoing} onClick={() => void handleUndo()}>
          <Undo2 size={14} aria-hidden />
          {isUndoing ? tr('people.processing') : tr('people.undo')}
        </button>
        <button
          type="button"
          className="small ghost"
          aria-label={tr('common.close')}
          disabled={isUndoing}
          onClick={() => store.dismissSoulToast(activeId)}
        >
          <X size={16} aria-hidden />
        </button>
      </div>
    )
  }

  return (
    <div className="notice-stack">
      {noticeEl}
      {soulEl}
    </div>
  )
}
