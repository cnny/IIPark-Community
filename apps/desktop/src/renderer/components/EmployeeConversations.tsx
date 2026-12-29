import { CONVERSATION_KEYS, renderFailure, type CommandFailure } from './peopleText.js'
import { ipcError, subscribeWorkSession, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import {
  Archive, ChevronRight, House, MessageSquare, MoreHorizontal, Pencil, Pin, PinOff, RotateCw, Save, Trash2, X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { EscalationItem } from '../../shared/company.js'
import { DEFAULT_CHAT_AUTO_ARCHIVE_DAYS } from '../../shared/employees.js'
import type { EmployeeChatChange } from '../../shared/iipark-api.js'
import type { LocalSessionSummary } from '../../shared/types.js'
import { DialogLayer } from './DialogLayer.js'
import { createTimeFormatter } from '../state/logic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { audienceLabel, STATE_TEXT, stateToneClass } from '../state/taskDetail.js'

export interface EmployeeConversation {
  sessionId: string
  home?: boolean
  pinned?: boolean
  title: string
  defaultTitle?: boolean
  updatedAt: string
  idleSince?: number
  closedAt?: string
  preview?: string
  status?: LocalSessionSummary['status']
  backgroundTaskCount?: number
  unreadReplyCount?: number
}

export function pendingConversationStatus(chat: EmployeeConversation, queue: readonly EscalationItem[]) {
  const request = queue.find(q => (q.chatSessionId ?? q.sessionId) === chat.sessionId)
  if (!request) return chat.unreadReplyCount ? t(CONVERSATION_KEYS.unread) : ''
  return audienceLabel(request)
}

function conversations(sessions: LocalSessionSummary[]): EmployeeConversation[] {
  return sessions.map(s => ({
    sessionId: s.id, pinned: s.pinned, home: s.employeeHomeChat, idleSince: s.employeeChatIdleSince, closedAt: s.closedAt,
    title: s.titleSource !== 'default' && s.title || '', defaultTitle: s.titleSource === 'default' || !s.title,
    updatedAt: s.updatedAt, status: s.status, unreadReplyCount: s.unreadReplyCount, preview: s.lastMessagePreview, backgroundTaskCount: s.backgroundTaskCount
  })).sort(compareChats)
}

function compareChats(a: EmployeeConversation, b: EmployeeConversation) {
  return Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt.localeCompare(a.updatedAt)
}

// The drawer stays mounted while its reads are suspended behind the chat.
type ChatUpdate = (space: string, bot: string, id: string, change: EmployeeChatChange) => void
const chatUpdates = new Set<ChatUpdate>()

export async function changeConversation(space: string, botId: string, id: string, change: EmployeeChatChange) {
  await window.iipark.sessions.manageEmployeeChat(space, botId, id, change)
  for (const update of chatUpdates) update(space, botId, id, change)
}

function applyChange(list: EmployeeConversation[], id: string, change: EmployeeChatChange) {
  if (change.action === 'delete') return list.filter(chat => chat.sessionId !== id)
  if (change.action === 'focus') return list.map(chat => chat.sessionId === id ? { ...chat, idleSince: Date.now() } : chat)
  if (change.action === 'close') return list.map(chat => chat.sessionId === id ? { ...chat, closedAt: new Date().toISOString() } : chat)
  if (change.action === 'reopen') return list.map(chat => chat.sessionId === id ? { ...chat, closedAt: undefined, idleSince: Date.now() } : chat)
  const patch = change.action === 'pin' ? { pinned: change.pinned } : { title: change.title, defaultTitle: false }
  return list.map(chat => chat.sessionId === id ? { ...chat, ...patch } : chat).sort(compareChats)
}

const CONVERSATION_REFRESH_EVENTS = new Set([
  'turn_preparing', 'turn_started', 'session_title_updated', 'session_updated', 'turn_failed', 'turn_completed',
  'steered', 'queue_updated', 'work_items_updated', 'subagent_updated', 'background_tasks_updated',
  'approval_requested', 'approval_resolved', 'ask_question_requested', 'ask_question_resolved'
])

export function useEmployeeConversations(botId: string, suspended = false) {
  const store = useIIParkStore()
  const { t: translate } = useLanguage()
  const [rawList, setList] = useState<EmployeeConversation[]>()
  const list = useMemo(() => rawList?.map(chat => chat.defaultTitle
    ? { ...chat, title: translate(chat.home ? CONVERSATION_KEYS.home : CONVERSATION_KEYS.newChat) } : chat), [rawList, translate])
  const [listError, setListError] = useLocalizedError()
  const refresh = useRef<(invalidatePending?: boolean) => void>(() => {})
  useEffect(() => {
    let version = 0
    const update: ChatUpdate = (space, bot, id, change) => {
      if (space !== store.spaceKey || bot !== botId) return
      version++
      setList(current => current && applyChange(current, id, change))
      refresh.current()
    }
    chatUpdates.add(update)
    let disposed = false
    let pending = false
    let dirty = false
    let sessionIds = new Set<string>()
    const read = async () => {
      if (pending) { dirty = true; return }
      pending = true
      const started = version
      try {
        const all = await window.iipark.sessions.list(store.spaceKey)
        if (disposed || started !== version) return
        const mine = all.filter(s => s.employeeChatBotId === botId && s.spaceKey === store.spaceKey)
        sessionIds = new Set(mine.map(s => s.id))
        setList(conversations(mine))
        setListError('')
      } catch (e) {
        if (!disposed && started === version) setListError(e instanceof Error ? ipcError(e) : tr => tr(CONVERSATION_KEYS.readFailed))
      } finally {
        pending = false
        if (dirty && !disposed) { dirty = false; void read() }
      }
    }
    const offSession = subscribeWorkSession(e => {
      // The receipt can arrive while the drawer is suspended or a pre-read list is in flight.
      if (e.type === 'employee_reply_read') {
        if (e.spaceKey !== store.spaceKey || e.employeeChatBotId !== botId) return
        version++
        setList(current => current?.map(chat => chat.sessionId === e.sessionId ? { ...chat, unreadReplyCount: 0 } : chat))
        if (pending) dirty = true
        return
      }
      if (suspended || (e.employeeChatBotId !== botId && !sessionIds.has(e.rootSessionId ?? e.sessionId))) return
      if (CONVERSATION_REFRESH_EVENTS.has(e.type)) void read()
    })
    if (suspended) return () => { chatUpdates.delete(update); offSession() }
    refresh.current = invalidatePending => {
      if (invalidatePending && pending) version++
      void read()
    }
    const offCompany = store.onEvent(e => {
      if (e.type === 'queue') void read()
    })
    void read()
    return () => { disposed = true; chatUpdates.delete(update); offCompany(); offSession(); refresh.current = () => {} }
  }, [botId, store, suspended])
  return { list, home: list?.find(c => c.home), others: list?.filter(c => !c.home) ?? [], listError, refresh }
}

export const conversationTime = createTimeFormatter({ month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function ConversationManager({ chat, botId, onClose }: {
  chat: EmployeeConversation
  botId: string
  onClose: () => void
}) {
  const store = useIIParkStore()
  const [mode, setMode] = useState<'manage' | 'rename'>('manage')
  const [draft, setTitle] = useState<string>()
  const title = draft ?? chat.title
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useLocalizedError()
  const heading = mode === 'rename' ? t(CONVERSATION_KEYS.rename) + ' · ' + t(CONVERSATION_KEYS.chat) : t(CONVERSATION_KEYS.manage) + ' · ' + t(CONVERSATION_KEYS.separate)
  const submit = async (change: Exclude<EmployeeChatChange, { action: 'delete' }>) => {
    const id = chat.sessionId
    if (saving || !id || chat.home) return
    setSaving(true)
    setFailure('')
    try {
      await changeConversation(store.spaceKey, botId, id, change)
    } catch (error) {
      setFailure(error instanceof Error ? ipcError(error) : tr => tr(CONVERSATION_KEYS.failed) + ' · ' + tr(CONVERSATION_KEYS.retry))
      setSaving(false)
      return
    }
    onClose()
  }
  return createPortal(<DialogLayer className="iipark-backdrop" onKeyDown={event => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    if (!saving) onClose()
  }} onMouseDown={event => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="iipark-dialog conversation-manager" role="dialog" aria-modal="true" aria-label={heading}>
      <div className="iipark-dialog-head">
        <h2>{mode === 'rename' ? <Pencil size={16} /> : <MessageSquare size={16} />}{heading}</h2>
        <button type="button" className="close" aria-label={t(CONVERSATION_KEYS.close)} disabled={saving} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="iipark-dialog-body">
        {mode === 'manage' && <>
          <strong>{chat.title}</strong>
          <button type="button" disabled={saving} onClick={() => void submit({ action: 'pin', pinned: !chat.pinned })}>
            {chat.pinned ? <PinOff size={16} /> : <Pin size={16} />}{chat.pinned ? t(CONVERSATION_KEYS.unpin) : t(CONVERSATION_KEYS.pin)}
          </button>
          <button type="button" disabled={saving} onClick={() => { setFailure(''); setMode('rename') }}>
            <Pencil size={16} />{t(CONVERSATION_KEYS.rename)}
          </button>
          <button type="button" disabled={saving} onClick={() => void submit(chat.closedAt ? { action: 'reopen' } : { action: 'close' })}>
            {chat.closedAt ? <RotateCw size={16} /> : <Archive size={16} />}{chat.closedAt ? t(CONVERSATION_KEYS.restore) : t(CONVERSATION_KEYS.archive)}
          </button>
        </>}
        {mode === 'rename' && <>
          <input autoFocus dir="auto" aria-label={t(CONVERSATION_KEYS.name)} value={title} disabled={saving} onFocus={e => e.target.select()}
            onChange={e => { setTitle(e.target.value); setFailure('') }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && title.trim()) {
                e.preventDefault()
                void submit({ action: 'rename', title: title.trim() })
              }
            }} />
          {!title.trim() && <span role="alert">{t(CONVERSATION_KEYS.required)}</span>}
        </>}
        {failure && <p className="danger" role="alert">{failure}</p>}
        {saving && <p role="status">{t(CONVERSATION_KEYS.processing)}</p>}
      </div>
      <div className="iipark-dialog-foot">
        <button type="button" disabled={saving} onClick={onClose}>{t(CONVERSATION_KEYS.cancel)}</button>
        {mode === 'rename' && <button type="button" className="primary" disabled={saving || !title.trim()}
          onClick={() => void submit({ action: 'rename', title: title.trim() })}><Save size={16} />{t(CONVERSATION_KEYS.save)}</button>}
      </div>
    </section>
  </DialogLayer>, document.getElementById('root')!)
}

export function EmployeeConversationList({ list, selected, onOpen, busy, botId, retired, onDeleted, hideIdleStatus,
  archiveDays = DEFAULT_CHAT_AUTO_ARCHIVE_DAYS }: {
  list: EmployeeConversation[]
  archiveDays?: number
  selected?: string
  onOpen: (entry: EmployeeConversation) => void
  busy: boolean
  botId: string
  retired?: boolean
  onDeleted?: (id: string) => void
  hideIdleStatus?: boolean
}) {
  const { intlLocale, t, locale } = useLanguage()
  const store = useIIParkStore()
  const queue = useIIParkState(s => s.hud?.queue)
  const tasks = useIIParkState(s => s.hud?.tasks)
  const [managing, setManaging] = useState<string>()
  const [reopeningId, setReopeningId] = useState<string>()
  const [deletion, setDeletion] = useState<{ id: string; saving?: boolean; error?: CommandFailure | null }>()
  const disabled = busy || deletion?.saving
  const remove = async (id: string) => {
    if (disabled) return
    setDeletion({ id, saving: true })
    try {
      await changeConversation(store.spaceKey, botId, id, { action: 'delete' })
      setDeletion(undefined)
      onDeleted?.(id)
    } catch (error) {
      setDeletion({ id, error: error instanceof Error ? ipcError(error) : null })
    }
  }
  const target = managing && list.find(chat => chat.sessionId === managing && !chat.home)
  const home = list[0]?.home
  const [now, setNow] = useState(Date.now)
  const recent: EmployeeConversation[] = []
  const archived: EmployeeConversation[] = []
  let nextArchiveAt = Infinity
  for (const chat of list) {
    if (chat.closedAt && !chat.home && chat.sessionId !== selected) {
      archived.push(chat)
      continue
    }
    const deadline = chat.idleSince === undefined || chat.home || chat.pinned || chat.sessionId === selected
      ? Infinity : chat.idleSince + archiveDays * 86_400_000
    if (deadline < now) archived.push(chat)
    else {
      recent.push(chat)
      nextArchiveAt = Math.min(nextArchiveAt, deadline + 1)
    }
  }
  useEffect(() => {
    if (!Number.isFinite(nextArchiveAt)) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, nextArchiveAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [nextArchiveAt, now])
  const renderConversation = (chat: EmployeeConversation) => {
    const pending = pendingConversationStatus(chat, queue ?? [])
    const problem = chat.status === 'error'
    const working = chat.status === 'running' || !!chat.backgroundTaskCount
    const taskState = tasks?.find(t => t.sessionId === chat.sessionId)?.state ?? 'idle'
    const taskStatus = hideIdleStatus && taskState === 'idle' ? '' : STATE_TEXT[taskState]
    const status = pending || (problem ? t(CONVERSATION_KEYS.failed) : chat.status === 'waiting_approval' ? t(CONVERSATION_KEYS.approval) :
      chat.backgroundTaskCount ? t(CONVERSATION_KEYS.background) : working ? t(CONVERSATION_KEYS.replying) : taskStatus)
    const preview = chat.preview?.trim() || t(CONVERSATION_KEYS.empty)
    const label = chat.title
    const manage = t(CONVERSATION_KEYS.manage) + ' · ' + label
    const trash = t(CONVERSATION_KEYS.delete) + ' · ' + label
    const id = chat.sessionId
    const confirming = deletion && deletion.id === id
    return <div className="conversation-row" key={id}>
      <button type="button" className="conversation-open" title={label}
        aria-current={selected && selected === id ? 'page' : undefined} disabled={disabled || reopeningId === id}
        onClick={() => {
          setDeletion(undefined)
          if (chat.closedAt && !chat.home && !retired) {
            if (reopeningId === id) return
            setReopeningId(id)
            void changeConversation(store.spaceKey, botId, id, { action: 'reopen' })
              .catch(() => undefined)
              .finally(() => {
                setReopeningId(current => (current === id ? undefined : current))
                onOpen(chat)
              })
            return
          }
          onOpen(chat)
        }}>
        <span className="conversation-title">
          {chat.home ? <House size={15} /> : chat.pinned ? <span className="conversation-pin"><Pin size={13} />{t(CONVERSATION_KEYS.pin)}</span> : null}
          <b dir="auto">{label}</b>
        </span>
        {!chat.home && <span className="conversation-preview">{preview}</span>}
        <span className="conversation-meta">
          {status && <span className={pending || chat.status === 'waiting_approval' ? 'session-attention' :
            problem ? 'session-error' : working ? 'session-running' : stateToneClass(taskState)}>{status}</span>}
          <time dateTime={chat.updatedAt}>{conversationTime(chat.updatedAt)}</time>
        </span>
      </button>
      {!chat.home && !retired && (confirming ?
        <div className="conversation-confirm" role="group" aria-label={trash} onKeyDown={e => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          if (!deletion.saving) setDeletion(undefined)
        }}>
          <span>{t(CONVERSATION_KEYS.deleteChat)}</span>
          {deletion.error !== undefined && <span className="danger" role="alert">{renderFailure(deletion.error || t(CONVERSATION_KEYS.failed), t, locale)}</span>}
          <button type="button" className="danger-btn" disabled={disabled}
            onClick={() => void remove(id)}><Trash2 size={15} />{deletion.saving ? t(CONVERSATION_KEYS.processing) : t(CONVERSATION_KEYS.delete)}</button>
          <button type="button" autoFocus disabled={deletion.saving} onClick={() => setDeletion(undefined)}>{t(CONVERSATION_KEYS.cancel)}</button>
        </div> :
        <div className="conversation-actions">
          <button type="button" title={manage} aria-label={manage} aria-haspopup="dialog"
            disabled={disabled} onClick={() => { setDeletion(undefined); setManaging(id) }}>
            <MoreHorizontal size={17} /><span>{t(CONVERSATION_KEYS.manage)}</span>
          </button>
          <button type="button" className="conversation-delete" title={trash} aria-label={trash}
            disabled={disabled} onClick={() => setDeletion({ id })}>
            <Trash2 size={15} /><span>{t(CONVERSATION_KEYS.delete)}</span>
          </button>
        </div>)}
    </div>
  }
  return <>
    {!home && <h3 className="studio-history-title"><MessageSquare size={16} />{t(CONVERSATION_KEYS.separate)} <small>{recent.length.toLocaleString(intlLocale)}</small></h3>}
    <div className={home ? 'conversation-list home-chat' : 'conversation-list'}>
      {!list.length && <div className="conversation-empty">
        <b>{t(CONVERSATION_KEYS.empty)}</b>
        {!retired && <p>{t(CONVERSATION_KEYS.startChat)}</p>}
      </div>}
      {recent.map(renderConversation)}
      {!!archived.length && <details className="conversation-archive">
        <summary><ChevronRight size={14} /><Archive size={15} />{t(CONVERSATION_KEYS.archived)} <span>{archived.length.toLocaleString(intlLocale)}</span>
          {archived.some(chat => chat.unreadReplyCount) && <span className="session-attention">{t(CONVERSATION_KEYS.unread)}</span>}
        </summary>
        {archived.map(renderConversation)}
      </details>}
    </div>
    {target && <ConversationManager chat={target} botId={botId} onClose={() => setManaging(undefined)} />}
  </>
}
