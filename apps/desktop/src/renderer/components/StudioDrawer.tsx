import type { Translate } from '../../shared/i18n.js'
import { profileAction } from './editionPeople.js'
import { workNoticeText } from './WorkTrace.js'
import { renderFailure, type CommandFailure } from './peopleText.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import { EmployeeDefaults } from './EmployeeDefaults.js'
import {
  Archive, ArrowUpRight, CheckCircle2, ChevronRight, CircleDot, GitFork, House, MessageSquare, MessagesSquare,
  MoreHorizontal, NotebookText, Pencil, Pin, PinOff, Plus, RotateCw, Save, Trash2, UserMinus, X
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { EscalationItem, RobotTraceEntry, RobotTraceResult, RosterEntry } from '../../shared/company.js'
import { DEFAULT_CHAT_AUTO_ARCHIVE_DAYS } from '../../shared/employees.js'
import type { EmployeeChatChange } from '../../shared/iipark-api.js'
import type { LocalSessionSummary } from '../../shared/types.js'
import { engineLabel, PixelAvatar, IIParkIcon } from '../campus/pixels.js'
import { AgentText } from './AgentText.js'
import { PersonSignal } from './PersonSignal.js'
import { employeeActivity } from '../state/employeeSession.js'
import { DialogLayer } from './DialogLayer.js'
import '../styles/audience-messages.css'
import { createTimeFormatter } from '../state/logic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { audienceLabel, ROBOT_STATE, STATE_TEXT, stateToneClass, useTaskDetail } from '../state/taskDetail.js'

export interface StudioDrawerProps {
  member: RosterEntry
  selectedTaskId?: string
  initialRobotId?: string
  onNavigateMeeting: (id: string) => void
  chatOpen: boolean
  onClose: () => void
  onOpenProfile: (botId: string) => void
  onOpenNotebook: (botId: string) => void
  onOpenChat: (botId: string, sessionId?: string) => void
  onOpenSession: (sessionId: string, taskId: string, employeeName: string, taskTitle: string, robotId?: string) => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export interface EmployeeConversation {
  sessionId: string
  home?: boolean
  pinned?: boolean
  title: string
  defaultTitle?: boolean
  updatedAt: string
  idleSince?: number
  preview?: string
  status?: LocalSessionSummary['status']
  backgroundTaskCount?: number
  unreadReplyCount?: number
}

function pendingStatus(chat: EmployeeConversation, queue: EscalationItem[]) {
  const request = queue.find(q => (q.chatSessionId ?? q.sessionId) === chat.sessionId)
  if (!request) return chat.unreadReplyCount ? t('campus.unread') : ''
  return audienceLabel(request)
}

function conversations(sessions: LocalSessionSummary[]): EmployeeConversation[] {
  return sessions.map(s => ({
    sessionId: s.id, pinned: s.pinned, home: s.employeeHomeChat, idleSince: s.employeeChatIdleSince,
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
  const patch = change.action === 'pin' ? { pinned: change.pinned } : { title: change.title, defaultTitle: false }
  return list.map(chat => chat.sessionId === id ? { ...chat, ...patch } : chat).sort(compareChats)
}

export function useEmployeeConversations(botId: string, suspended = false) {
  const store = useIIParkStore()
  const { t: translate } = useLanguage()
  const [rawList, setList] = useState<EmployeeConversation[]>()
  const list = useMemo(() => rawList?.map(chat => chat.defaultTitle
    ? { ...chat, title: translate(chat.home ? 'people.home' : 'people.newChat') } : chat), [rawList, translate])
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
        if (!disposed && started === version) setListError(e instanceof Error ? ipcError(e) : tr => tr('people.readFailed'))
      } finally {
        pending = false
        if (dirty && !disposed) { dirty = false; void read() }
      }
    }
    const offSession = window.iipark.sessions.onEvent(e => {
      // The receipt can arrive while the drawer is suspended or a pre-read list is in flight.
      if (e.type === 'employee_reply_read') {
        if (e.spaceKey !== store.spaceKey || e.employeeChatBotId !== botId) return
        version++
        setList(current => current?.map(chat => chat.sessionId === e.sessionId ? { ...chat, unreadReplyCount: 0 } : chat))
        if (pending) dirty = true
        return
      }
      if (suspended || (e.employeeChatBotId !== botId && !sessionIds.has(e.rootSessionId ?? e.sessionId))) return
      if (['turn_preparing', 'turn_started', 'session_title_updated', 'turn_failed', 'turn_completed',
        'steered', 'queue_updated', 'work_items_updated', 'subagent_updated', 'background_tasks_updated', 'approval_requested', 'approval_resolved',
        'ask_question_requested', 'ask_question_resolved'].includes(e.type)) void read()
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

const conversationTime = createTimeFormatter({ month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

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
  const heading = mode === 'rename' ? t('common.rename') + ' · ' + t('app.chat') : t('people.manage') + ' · ' + t('people.separate')
  const submit = async (change: Exclude<EmployeeChatChange, { action: 'delete' }>) => {
    const id = chat.sessionId
    if (saving || !id || chat.home) return
    setSaving(true)
    setFailure('')
    try {
      await changeConversation(store.spaceKey, botId, id, change)
    } catch (error) {
      setFailure(error instanceof Error ? ipcError(error) : tr => tr('common.failed') + ' · ' + tr('common.retry'))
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
        <button type="button" className="close" aria-label={t('common.close')} disabled={saving} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="iipark-dialog-body">
        {mode === 'manage' && <>
          <strong>{chat.title}</strong>
          <button type="button" disabled={saving} onClick={() => void submit({ action: 'pin', pinned: !chat.pinned })}>
            {chat.pinned ? <PinOff size={16} /> : <Pin size={16} />}{chat.pinned ? t('people.unpin') : t('people.pin')}
          </button>
          <button type="button" disabled={saving} onClick={() => { setFailure(''); setMode('rename') }}>
            <Pencil size={16} />{t('common.rename')}
          </button>
        </>}
        {mode === 'rename' && <>
          <input autoFocus dir="auto" aria-label={t('people.name')} value={title} disabled={saving} onFocus={e => e.target.select()}
            onChange={e => { setTitle(e.target.value); setFailure('') }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && title.trim()) {
                e.preventDefault()
                void submit({ action: 'rename', title: title.trim() })
              }
            }} />
          {!title.trim() && <span role="alert">{t('people.required')}</span>}
        </>}
        {failure && <p className="danger" role="alert">{failure}</p>}
        {saving && <p role="status">{t('people.processing')}</p>}
      </div>
      <div className="iipark-dialog-foot">
        <button type="button" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        {mode === 'rename' && <button type="button" className="primary" disabled={saving || !title.trim()}
          onClick={() => void submit({ action: 'rename', title: title.trim() })}><Save size={16} />{t('common.save')}</button>}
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
    const pending = pendingStatus(chat, queue ?? [])
    const problem = chat.status === 'error'
    const working = chat.status === 'running' || !!chat.backgroundTaskCount
    const taskState = tasks?.find(t => t.sessionId === chat.sessionId)?.state ?? 'idle'
    const taskStatus = hideIdleStatus && taskState === 'idle' ? '' : STATE_TEXT[taskState]
    const status = pending || (problem ? t('common.failed') : chat.status === 'waiting_approval' ? t('common.approval') :
      chat.backgroundTaskCount ? t('people.background') : working ? t('people.replying') : taskStatus)
    const preview = chat.preview?.trim() || t('people.empty')
    const label = chat.title
    const manage = t('people.manage') + ' · ' + label
    const trash = t('people.delete') + ' · ' + label
    const id = chat.sessionId
    const confirming = deletion && deletion.id === id
    return <div className="conversation-row" key={id}>
      <button type="button" className="conversation-open" title={label}
        aria-current={selected && selected === id ? 'page' : undefined} disabled={disabled}
        onClick={() => { setDeletion(undefined); onOpen(chat) }}>
        <span className="conversation-title">
          {chat.home ? <House size={15} /> : chat.pinned ? <span className="conversation-pin"><Pin size={13} />{t('people.pin')}</span> : null}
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
          <span>{t('people.deleteChat')}</span>
          {deletion.error !== undefined && <span className="danger" role="alert">{renderFailure(deletion.error || t('common.failed'), t, locale)}</span>}
          <button type="button" className="danger-btn" disabled={disabled}
            onClick={() => void remove(id)}><Trash2 size={15} />{deletion.saving ? t('people.processing') : t('people.delete')}</button>
          <button type="button" autoFocus disabled={deletion.saving} onClick={() => setDeletion(undefined)}>{t('common.cancel')}</button>
        </div> :
        <div className="conversation-actions">
          <button type="button" title={manage} aria-label={manage} aria-haspopup="dialog"
            disabled={disabled} onClick={() => { setDeletion(undefined); setManaging(id) }}>
            <MoreHorizontal size={17} /><span>{t('people.manage')}</span>
          </button>
          <button type="button" className="conversation-delete" title={trash} aria-label={trash}
            disabled={disabled} onClick={() => setDeletion({ id })}>
            <Trash2 size={15} /><span>{t('people.delete')}</span>
          </button>
        </div>)}
    </div>
  }
  return <>
    {!home && <h3 className="studio-history-title"><MessageSquare size={16} />{t('people.separate')} <small>{recent.length.toLocaleString(intlLocale)}</small></h3>}
    <div className={home ? 'conversation-list home-chat' : 'conversation-list'}>
      {!list.length && <div className="conversation-empty">
        <b>{t('people.empty')}</b>
        {!retired && <p>{t('people.startChat')}</p>}
      </div>}
      {recent.map(renderConversation)}
      {!!archived.length && <details className="conversation-archive">
        <summary><ChevronRight size={14} /><Archive size={15} />{t('people.archived')} <span>{archived.length.toLocaleString(intlLocale)}</span>
          {archived.some(chat => chat.unreadReplyCount) && <span className="session-attention">{t('campus.unread')}</span>}
        </summary>
        {archived.map(renderConversation)}
      </details>}
    </div>
    {target && <ConversationManager chat={target} botId={botId} onClose={() => setManaging(undefined)} />}
  </>
}

export function StudioDrawer({
  member,
  selectedTaskId,
  initialRobotId,
  chatOpen,
  onNavigateMeeting,
  onClose,
  onOpenProfile,
  onOpenNotebook,
  onOpenChat,
  onOpenSession,
  onNotify
}: StudioDrawerProps) {
  const { intlLocale, locale } = useLanguage()
  const store = useIIParkStore()
  const hud = useIIParkState((s) => s.hud)
  const activity = useSyncExternalStore(store.onEvent, () => employeeActivity(store.actors.get(member.botId)?.activity))

  const { list, home, others, listError, refresh } = useEmployeeConversations(member.botId, chatOpen)
  const [creating, setCreating] = useState(false)
  const [confirmRetire, setConfirmRetire] = useState(false)
  const [retiring, setRetiring] = useState(false)
  const [retireError, setRetireError] = useLocalizedError()
  const closeRetire = () => { if (!retiring) setConfirmRetire(false) }
  const retire = async () => {
    if (retiring) return
    setRetiring(true)
    try {
      await store.command({ action: 'retire', botId: member.botId })
      onClose()
      onNotify(tr => [member.name, tr('people.retired'), tr('app.hiring') + ' / ' + tr('people.rehire')].join(' · '))
    } catch (error) {
      setRetireError(error instanceof Error ? ipcError(error) : tr => tr('people.retire') + ' · ' + tr('common.failed'))
      setRetiring(false)
    }
  }
  const meetings = (hud?.meetings ?? []).filter(m => !m.archived && m.roomId && m.participantIds.includes(member.botId))
  // A robot always opens its own work, even when it belongs to a side chat.
  const liveTask = home && (hud?.tasks.find(t => t.sessionId === home.sessionId)
    ?? hud?.recentCompleted.find(t => t.sessionId === home.sessionId))
  const { detail, detailError, reloadDetail } = useTaskDetail(
    initialRobotId ? selectedTaskId : !chatOpen ? liveTask?.taskId : undefined, member.botId
  )
  const robot = detail?.robots.find(r => r.robotId === initialRobotId)
  const assignments = detail?.robots.filter(r => !r.workerRobotId) ?? []
  const detailStatus = workNoticeText(locale, detail?.statusNotice) ?? detail?.statusText
  const status = detailStatus || liveTask?.label || home?.preview
  // TaskDetail only carries a worker summary. Read the selected failure once per
  // snapshot and discard stale responses when another worker opens or retries.
  const [failure, setFailure] = useState<{
    robot: RobotTraceEntry
    trace: Pick<RobotTraceResult, 'error' | 'errorNotice'>
  }>()
  useEffect(() => {
    if (!selectedTaskId || robot?.state !== 'failed') {
      setFailure(undefined)
      return
    }
    let active = true
    void store.robotTrace(selectedTaskId, robot.robotId).then(trace => {
      if (!active || trace.robotId !== robot.robotId) return
      const { error, errorNotice } = trace
      setFailure(error || errorNotice ? { robot, trace: { error, errorNotice } } : undefined)
    }, () => {
      // The existing report and task summary remain available when a trace expires.
      if (active) setFailure(undefined)
    })
    return () => { active = false }
  }, [store, selectedTaskId, robot])
  const trace = failure && failure.robot === robot ? failure.trace : undefined
  const robotError = workNoticeText(locale, trace?.errorNotice) ?? trace?.error
  const robotText = robot?.report || robot?.latestProgress || (!robotError && (detailStatus || detail?.summary.label))
  const pending = home && pendingStatus(home, hud?.queue ?? [])
  const open = (entry: EmployeeConversation) =>
    onOpenChat(member.botId, entry.sessionId)
  const create = async () => {
    setCreating(true)
    try {
      const session = await window.iipark.sessions.createEmployeeChat(store.spaceKey, member.botId)
      onOpenChat(member.botId, session.id)
    } catch (e) {
      onNotify(e instanceof Error ? ipcError(e) : tr => tr('people.newChat') + ' · ' + tr('common.failed'))
    } finally {
      setCreating(false)
    }
  }

  return (
    <>
      <section className="studio-profile" aria-label={member.name + ' · ' + t('app.studio')}>
        <div className="identity">
          <span className="employee-portrait">
            <PixelAvatar avatar={member.avatar} size={60} ariaLabel={member.name} activity={activity} />
            {activity && <span className="employee-signal"><PersonSignal activity={activity} /></span>}
          </span>
          <h2 title={`${member.name} · ${member.title}`}><bdi>{member.name}</bdi> · {t('app.studio')}</h2>
          <div className="studio-head-actions">
            <button type="button" className="small" aria-label={profileAction.title} title={profileAction.title}
              onClick={() => onOpenProfile(member.botId)}>
              <IIParkIcon name={profileAction.icon} /><span>{profileAction.employee}</span>
            </button>
            <button type="button" className="small" aria-label={t('people.notes')} title="SOUL.md · MEMORY.md"
              onClick={() => onOpenNotebook(member.botId)}>
              <NotebookText size={15} /><span>{t('people.notes')}</span>
            </button>
            <button type="button" className="small" aria-label={t('people.retire')} title={t('people.retire')}
              onClick={() => { setRetireError(''); setConfirmRetire(true) }}>
              <UserMinus size={15} /><span>{t('people.retire')}</span>
            </button>
          </div>
          <small>
            {member.title}
            {member.stats.delivered > 0 && <span>{t('common.delivered')} {member.stats.delivered.toLocaleString(intlLocale)}</span>}
            {member.stats.praised > 0 && <span>{t('people.praise')} {member.stats.praised.toLocaleString(intlLocale)}</span>}
            {member.stats.revised > 0 && <span>{t('people.criticism')} {member.stats.revised.toLocaleString(intlLocale)}</span>}
          </small>
        </div>
        {!member.retired && <EmployeeDefaults member={member} />}
        {meetings.length > 0 && <div className="meeting-chips studio-meetings">
          <small>{t('app.meeting')}</small>
          {meetings.map(m => <button type="button" className="small" key={m.id} title={m.topic}
            onClick={() => onNavigateMeeting(m.id)}>
            <IIParkIcon name="meeting" /><span>{m.title || m.topic}</span>
          </button>)}
        </div>}
      </section>
      {confirmRetire && createPortal(<DialogLayer className="iipark-backdrop" onMouseDown={e => {
        if (e.target === e.currentTarget) closeRetire()
      }} onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); closeRetire() }
      }}>
        <section className="iipark-dialog" role="dialog" aria-label={t('people.retire')} aria-modal="true" style={{ maxWidth: 440 }}>
          <div className="iipark-dialog-head">
            <h2>{t('people.retire')} · <bdi>{member.name}</bdi>?</h2>
            <button type="button" className="close" aria-label={t('common.close')} disabled={retiring} onClick={closeRetire}><X size={16} /></button>
          </div>
          <div className="iipark-dialog-body">
            <p>{t('people.retireHelp')}</p>
            {retireError && <div className="inline-error" role="alert">{retireError}</div>}
          </div>
          <div className="iipark-dialog-foot">
            <button type="button" disabled={retiring} onClick={closeRetire}>{t('common.cancel')}</button>
            <button type="button" className="danger-btn" disabled={retiring} onClick={() => void retire()}><UserMinus size={15} />{t('people.retire')}</button>
          </div>
        </section>
      </DialogLayer>, document.getElementById('root')!)}

      <section className="studio-workspace" aria-label={member.name + ' · ' + t('app.chat')}>
        <div className="studio-toolbar">
          <h2><MessagesSquare size={17} />{t('app.chat')}</h2>
          <button type="button" className="primary" disabled={creating} onClick={() => onOpenChat(member.botId)}>
            <House size={16} />{t('people.home')}
          </button>
          <button type="button" disabled={creating} onClick={() => void create()}>
            <Plus size={16} />{t('people.newSeparate')}
          </button>
          <button type="button" className="close" aria-label={t('common.close')} onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="studio-stream">
          {listError && <div className="inline-error" role="alert">{listError}
            <button className="small" onClick={() => refresh.current()}><RotateCw size={15} />{t('common.retry')}</button>
          </div>}
          {detailError && <div className="inline-error" role="alert">{detailError}
            <button className="small" onClick={reloadDetail}><RotateCw size={15} />{t('common.retry')}</button>
          </div>}
          {initialRobotId && !detailError && <div className="studio-robot">
            {detail ? <>
              <div className="section-head">
                <h3><AgentText text={robot?.title ?? detail.summary.title} inline /></h3>
                {robot && <small className={'work-state is-' + robot.state}>{ROBOT_STATE[robot.state]}</small>}
              </div>
              {robot && <small>{[robot.agentType && engineLabel(robot.agentType), robot.modelId === null ? t('providers.defaultModel') : robot.modelId,
                robot.readOnly ? t('people.read') : null, robot.branch].filter(Boolean).join(' · ')}</small>}
              {robotText && <AgentText text={robotText} />}
              {robotError && <p className="work-warning" dir="auto">{robotError}</p>}
              <button type="button" className="small" onClick={() => onOpenSession(
                detail.summary.sessionId, detail.summary.taskId, member.name, detail.summary.title, initialRobotId
              )}>{t('people.record')} <ArrowUpRight size={14} /></button>
            </> : <small>{t('common.loading')}</small>}
          </div>}
          {home && <article className="studio-recent">
            <button type="button" className="studio-title" disabled={creating} onClick={() => open(home)}>
              {home.title}<ChevronRight size={19} />
            </button>
            <div className="studio-meta">
              {pending && <span className="session-attention">{pending}</span>}
              {home.status === 'running' ? <span className="session-running">{t('people.replying')}</span> :
                home.status === 'error' ? <span className="session-error">{t('common.failed')}</span> :
                liveTask && !pending && <span className={stateToneClass(liveTask.state)}>{STATE_TEXT[liveTask.state]}</span>}
              {liveTask?.mounts.map(m => <span key={m.projectId}>
                <IIParkIcon name="folder" />{hud?.projects.find(p => p.id === m.projectId)?.name ?? m.projectId} · {m.access === 'write' ? t('people.write') : t('people.read')}
              </span>)}
              <time dateTime={home.updatedAt}>{conversationTime(home.updatedAt)}</time>
              {liveTask && <button type="button" className="ghost small" onClick={() =>
                onOpenSession(home.sessionId, liveTask.taskId, member.name, home.title)}>
                {t('people.record')} <ArrowUpRight size={14} />
              </button>}
            </div>
            {!initialRobotId && <>
              {status && status !== home.title && <AgentText text={status} />}
              {detail && assignments.length > 0 && <>
                <div className="section-head">
                  <h3><GitFork size={16} />{t('people.assignment')}</h3>
                  <small>{t('common.done')} <bdi dir="ltr">{assignments.filter(r => r.state === 'done').length.toLocaleString(intlLocale)} / {assignments.length.toLocaleString(intlLocale)}</bdi></small>
                </div>
                <div className="studio-branches">
                  {assignments.map(r => <button type="button" key={r.robotId} onClick={() =>
                    onOpenSession(detail.summary.sessionId, detail.summary.taskId, member.name, detail.summary.title, r.robotId)}>
                    {r.state === 'done' ? <CheckCircle2 size={16} className="session-done" /> :
                      <CircleDot size={16} className={'work-state is-' + r.state} />}
                    <span style={{ textAlign: 'start', overflowWrap: 'anywhere' }}>
                      <AgentText inline text={r.title} />
                      {r.agentType && <small style={{ display: 'block' }}>{[engineLabel(r.agentType), r.modelId === null ? t('providers.defaultModel') : r.modelId].filter(Boolean).join(' · ')}</small>}
                    </span>
                    <span className={'work-state is-' + r.state}>{ROBOT_STATE[r.state]}</span>
                  </button>)}
                </div>
              </>}
            </>}
          </article>}
          {list && <EmployeeConversationList botId={member.botId} list={others} archiveDays={member.chatAutoArchiveDays}
            onOpen={open} busy={creating} retired={member.retired} hideIdleStatus />}
          {!listError && !list && <small>{t('common.loading')}</small>}
        </div>
      </section>
    </>
  )
}
