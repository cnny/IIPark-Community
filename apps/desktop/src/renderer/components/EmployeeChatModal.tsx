import { useLanguage } from '../state/i18n.js'
import { actionError, sessionActionError, errorText, ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { WorkspaceHost, WorkspaceButton, ItemFiles, ItemScope } from './WorkspacePanel.js'
import { hasPortrait } from './editionPeople.js'
import { ArrowDown, ChevronRight, ClipboardCheck, House, MessagesSquare, Plus, RotateCw, Square, SquarePen, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { RosterEntry } from '../../shared/company.js'
import type { EmployeeWorkItem } from '../../shared/employees.js'
import type { LocalMessage } from '../../shared/types.js'
import { messageHasPendingPrompt, replyReceiptTarget } from '../../shared/turn-blocks.js'
import { useEmployeeSession } from '../state/employeeSession.js'
import { PersonSignal } from './PersonSignal.js'
import { engineLabel, PixelAvatar } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { approvalSummary, approvalTitle, audienceLabel } from '../state/taskDetail.js'
import { changeConversation, EmployeeConversationList, useEmployeeConversations, type EmployeeConversation } from './EmployeeConversations.js'
import { EmployeeDefaults } from './EmployeeDefaults.js'
import { AgentText } from './AgentText.js'
import { ChatComposer, ChatImages, ChatReferences, type ChatDraft } from './ChatComposer.js'
import { DialogLayer } from './DialogLayer.js'
import { TaskBrowserButton } from './TaskBrowser.js'
import { DeliveryButton, deliveryReplyFor } from './DeliveryButton.js'
import { VirtualList } from './VirtualList.js'
import { ChatRequests, hasWorkContent, ItemState, ReplySeen, SessionProgress, WorkMessage, WorkPrompt, type AnswerPrompt } from './WorkTrace.js'
import '../styles/workflow.css'

interface Props {
  member: RosterEntry
  newHire?: boolean
  sessionId?: string
  workItemId?: string
  onClose: () => void
  onWorkflow: (sessionId: string, title: string, workItemId?: string) => void
  onAudience: (id: string) => void
}

export function resolveReplyTask(
  workItems: readonly EmployeeWorkItem[] | undefined,
  messages: readonly Pick<LocalMessage, 'id' | 'role'>[] | undefined,
  targetId?: string
): EmployeeWorkItem | undefined {
  if (!workItems?.length) return undefined
  if (targetId) return workItems.find(item => item.id === targetId)
  const last = messages?.at(-1)
  if (last?.role === 'assistant') {
    const anchored = workItems.filter(item => item.anchorMessageId === last.id && deliveryReplyFor(item))
    if (anchored.length === 1) return anchored[0]
    if (anchored.length > 1) return undefined
  }
  const activeDeliveries = workItems.filter(item => deliveryReplyFor(item))
  return activeDeliveries.length === 1 ? activeDeliveries[0] : undefined
}

function EmployeeChatComposer({
  sessionId,
  draftsRef,
  memory,
  inputRef,
  session,
  commands,
  onFork,
  label,
  disabled,
  placeholder,
  onSend
}: {
  sessionId: string
  draftsRef: React.MutableRefObject<Map<string, string>>
  memory?: ChatDraft
  inputRef: React.RefObject<HTMLTextAreaElement | null>
  session: NonNullable<ReturnType<typeof useEmployeeSession>['native']>
  commands: { name: string; label: string; run: () => void }[]
  onFork: (fork: { id: string }) => void
  label: string
  disabled: boolean
  placeholder: string
  onSend: React.ComponentProps<typeof ChatComposer>['onSend']
}) {
  const [draft, setDraft] = useState(() => draftsRef.current.get(sessionId) ?? '')
  const onChange = useCallback((text: string) => {
    draftsRef.current.set(sessionId, text)
    setDraft(text)
  }, [draftsRef, sessionId])
  return <ChatComposer
    memory={memory}
    inputRef={inputRef}
    session={session}
    commands={commands}
    onFork={onFork}
    label={label}
    value={draft}
    onChange={onChange}
    disabled={disabled}
    placeholder={placeholder}
    onSend={onSend}
  />
}

export function EmployeeChatModal({ member, newHire, sessionId, workItemId, onClose, onWorkflow, onAudience }: Props) {
  const store = useIIParkStore()
  const queue = useIIParkState(s => s.hud?.queue)
  const { list, home, others, listError, refresh } = useEmployeeConversations(member.botId)
  const [id, setId] = useState(sessionId ?? '')
  const textDrafts = useRef(new Map<string, string>())
  const composerDrafts = useRef(new Map<string, ChatDraft>())
  const { t, locale } = useLanguage()
  const [operationError, setError] = useLocalizedError()
  const [busy, setBusy] = useState(false)
  const [confirmHome, setConfirmHome] = useState(false)
  const [unread, setUnread] = useState(false)
  const [receiptFailure, setReceiptFailure] = useState<{
    sessionId: string; messageId: string; message: ReturnType<typeof ipcError>
  }>()
  const feed = useRef<HTMLDivElement>(null)
  const taskMessage = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const sticky = useRef(true)
  const initial = useRef<'pending' | 'failed' | 'done'>('pending')
  const selection = useRef(0)
  const active = list?.find(c => c.sessionId === id)
  const { native, reload, activity, sessionError, readError } = useEmployeeSession(id, member.botId)
  // Only opening a conversation counts as focus. Background transcript reads do not.
  const focused = native && !native.employeeHomeChat && !member.retired ? native.id : undefined
  useEffect(() => {
    if (!focused) return
    let current = true
    void changeConversation(store.spaceKey, member.botId, focused, { action: 'focus' })
      .catch(error => { if (current) setError(ipcError(error)) })
    return () => { current = false }
  }, [store.spaceKey, member.botId, focused])
  const requests = useMemo(() => queue?.filter(q => (q.chatSessionId ?? q.sessionId) === id) ?? [], [queue, id])
  const targetId = id === sessionId ? workItemId : undefined
  const task = targetId ? native?.workItems?.find(item => item.id === targetId) : undefined
  const request = targetId ? requests.find(q => q.workItemId === targetId) : requests[0]
  // Only the originating session can answer. Worker rows in the chat carry a
  // status and counts, while reception already has the actual pending blocks.
  const pending = useMemo(() => requests.flatMap(entry => entry.sessionId && entry.prompt?.status === 'pending'
    ? [{ ...entry, sessionId: entry.sessionId, prompt: entry.prompt }] : []), [requests])
  const replyTask = resolveReplyTask(native?.workItems, native?.messages, targetId)
  const receiptTarget = active?.unreadReplyCount && native ? replyReceiptTarget(native) : undefined
  const unreadReply = receiptTarget?.role === 'assistant' ? receiptTarget.id : undefined
  const failedReceipt = receiptFailure?.sessionId === id && receiptFailure.messageId === unreadReply
  const error = operationError || readError || (failedReceipt && errorText(receiptFailure.message))
  useEffect(() => {
    if (receiptFailure && !failedReceipt) setReceiptFailure(undefined)
  }, [receiptFailure, failedReceipt])
  // Leave a failed marker unmounted until an explicit retry rechecks visibility.
  const receipt = unreadReply && !failedReceipt && <ReplySeen sessionId={id} messageId={unreadReply}
    onRead={() => refresh.current(!native?.employeeHomeChat)}
    onError={e => setReceiptFailure({ sessionId: id, messageId: unreadReply, message: ipcError(e) })} />
  // An empty follow-up has no row. Keep the receipt at the end of the visible history.
  const trailingReceipt = receiptTarget && !hasWorkContent(receiptTarget) ? receipt : null
  const name = member.name
  const open = async (entry: EmployeeConversation | 'home' | 'side' | 'replace', first = false) => {
    if (busy) return
    const attempt = ++selection.current
    initial.current = 'done'
    // An explicit session ID already started its own read. Preserve any read error.
    if (first && typeof entry === 'object' && entry.sessionId === id) return
    setError('')
    if (typeof entry === 'object') {
      setId(entry.sessionId)
      return
    }
    setBusy(true)
    try {
      const result = entry === 'home' || entry === 'replace'
        ? await window.iipark.sessions.openHomeChat(store.spaceKey, member.botId, entry === 'replace' ? id : undefined)
        : await window.iipark.sessions.createEmployeeChat(store.spaceKey, member.botId)
      if (attempt === selection.current) setId(result.id)
    } catch (e) {
      if (attempt !== selection.current) return
      if (first) initial.current = 'failed'
      setError(ipcError(e))
    } finally { setConfirmHome(false); setBusy(false); refresh.current() }
  }

  useEffect(() => {
    if (initial.current !== 'pending') return
    // A new employee has no history to resolve. Open the home chat alongside the sidebar read.
    if (newHire && !sessionId && !member.retired) {
      void open('home', true)
      return
    }
    if (!list) return
    initial.current = 'done'
    const requested = sessionId ? list.find(c => c.sessionId === sessionId) : home ?? (member.retired ? list[0] : undefined)
    if (!requested && sessionId) {
      initial.current = 'failed'
      setError(tr => tr('main.chat'))
      return
    }
    if (requested || !member.retired) void open(requested ?? 'home', true)
  }, [list, home, member.retired, sessionId, newHire])

  useEffect(() => {
    if (!id && !busy && initial.current === 'done' && home) setId(home.sessionId)
  }, [home, id, busy])

  const retry = () => {
    if (busy) return
    setError('')
    if (failedReceipt) setReceiptFailure(undefined)
    // Resolve the original target against a fresh snapshot before creating any chat.
    if (initial.current === 'failed') initial.current = 'pending'
    refresh.current(initial.current === 'pending')
    if (id) reload.current()
  }

  const handleDeleted = (deleted: string) => {
    composerDrafts.current.delete(deleted)
    textDrafts.current.delete(deleted)
    if (deleted !== id) return
    initial.current = 'done'
    selection.current++
    setError('')
    setId(home?.sessionId ?? others.find(chat => chat.sessionId !== deleted)?.sessionId ?? '')
  }

  const bottom = () => {
    sticky.current = true
    setUnread(false)
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }
  useLayoutEffect(() => {
    bottom()
    input.current?.focus({ preventScroll: true })
  }, [id, native?.id])
  useLayoutEffect(() => {
    if (sticky.current) bottom()
    else setUnread(true)
  }, [native, pending.at(-1)?.id])
  // Show the selected delivery once, without pinning later replies.
  useLayoutEffect(() => {
    taskMessage.current?.scrollIntoView({ block: 'start' })
  }, [task?.id])

  const action = useCallback(async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError('')
    try { await fn() }
    catch (e) { setError(ipcError(e)) }
    finally { setBusy(false); refresh.current(); reload.current() }
  }, [busy, refresh, reload])
  const answer = useCallback<AnswerPrompt>((prompt, optionId, text, optionIds, formValues, childId) => void action(async () => {
    const result = prompt.type === 'approval'
      ? await window.iipark.sessions.respondApproval({ sessionId: childId ?? id, approvalId: prompt.approvalId, decision: optionId!, formValues })
      : await window.iipark.sessions.respondQuestion({ sessionId: childId ?? id, questionId: prompt.questionId, optionId, optionIds, freeText: text })
    if (!result.ok) throw actionError(tr => tr('main.submit') + ' · ' + tr('common.failed'), result)
  }), [action, id])

  const running = native?.status === 'running'
  const waiting = running && !!native.backgroundTaskCount
  const canSend = !busy && !!native && native.status !== 'waiting_approval'
  const homeBlocked = native?.status === 'waiting_approval' || native?.messages.some(messageHasPendingPrompt)
    ? t('chat.answer')
    : running ? t('chat.wait') : ''
  const taskBar = useCallback((item: EmployeeWorkItem, inline = false) => (
    <div className="chat-task">
      <button type="button" className="chat-task-title" title={t('people.task') + ' · ' + item.title}
        onClick={() => onWorkflow(id, item.title, item.id)}>
        <ItemState item={item} /><strong>{item.title}</strong><ChevronRight size={14} />
      </button>
      {item.status === 'done' && (!inline || !item.acceptedAt) &&
        <DeliveryButton key={item.version} sessionId={id} item={item} reload={() => reload.current()} />}
    </div>
  ), [id, onWorkflow, reload, t])
  // Editing a draft does not change the messages already on screen.
  const messages = useMemo(() => (native?.messages ?? []).filter(hasWorkContent).map(m => {
    const items = native?.workItems?.filter(item => item.anchorMessageId === m.id && item.delivery) ?? []
    return {
      key: m.id, at: m.createdAt,
      node: <ItemScope sessionId={id} itemId={items.length === 1 ? items[0].id : undefined}>
        <WorkMessage message={m} busy={busy} answer={answer} employeeName={name} sessionId={id} chatId={id} />
        {items.map(item => <div key={item.id}>
          <ItemFiles sessionId={id} workItemId={item.id} version={item.version} />
          {!targetId && item.status === 'done' && !item.archivedAt && taskBar(item, true)}
        </div>)}
      </ItemScope>
    }
  }), [native?.messages, native?.workItems, busy, answer, name, id, targetId, taskBar])
  const history = useMemo(() => {
    const merged: { key: string; at: string; node: ReactNode }[] = [...messages]
    for (const message of native?.queuedMessages ?? []) {
      if (message.automated) continue
      merged.push({ key: message.id, at: message.createdAt, node:
        <div className="chat-bubble owner">
          <small>{t('common.queued')}</small>
          <ChatReferences selection={message} />
          <ChatImages attachments={message.attachments} />
          <AgentText text={message.text} />
        </div> })
    }
    merged.sort((a, b) => a.at.localeCompare(b.at))
    return merged
  }, [messages, native?.queuedMessages, t])
  const pinnedHistoryKeys = useMemo(() => {
    const keys = new Set<string>()
    if (unreadReply) keys.add(unreadReply)
    if (task?.status === 'done' && task.anchorMessageId) keys.add(task.anchorMessageId)
    return keys.size ? keys : undefined
  }, [unreadReply, task?.status, task?.anchorMessageId])
  const commands = useMemo(() => [{ name: 'new', label: t('chat.separate'), run: () => void open('side') }], [t])
  if (!composerDrafts.current.has(id)) composerDrafts.current.set(id, {})
  return <>
  <DialogLayer className="iipark-backdrop" onClick={e => { if (e.currentTarget === e.target) onClose() }}>
    <WorkspaceHost scope={{ sessionId: id, workItemId: task?.id }} compose={!member.retired}>
    <section className="iipark-dialog workflow employee-chat" role="dialog" aria-modal="true" aria-label={t('campus.chatWith', { name })}>
      <nav className="employee-conversations" aria-label={t('providers.employee') + ' · ' + t('app.chat')}>
        <div className={hasPortrait(member.avatar) ? 'employee-profile has-portrait' : 'employee-profile'}>
          <span className="employee-portrait">
            <PixelAvatar avatar={member.avatar} size={hasPortrait(member.avatar) ? 154 : 48} full={hasPortrait(member.avatar)}
              ariaLabel={name} activity={activity} />
            {activity && <span className="employee-signal"><PersonSignal activity={activity} /></span>}
          </span>
          <div><h2>{name}</h2><small>{member.title}</small></div>
          {!member.retired && <EmployeeDefaults member={member} compact />}
        </div>
        {home ? <EmployeeConversationList botId={member.botId} list={[home]} selected={id} busy={busy} onOpen={entry => void open(entry)} /> :
          !member.retired && <button type="button" className="employee-open-home" disabled={!list || busy} onClick={() => void open('home')}>
            <House size={16} />{t('people.home')}
          </button>}
        <button type="button" className="accent" disabled={!list || busy || member.retired} onClick={() => void open('side')}>
          <Plus size={16} />{t('chat.separate')}
        </button>
        {list && <EmployeeConversationList botId={member.botId} list={others} archiveDays={member.chatAutoArchiveDays} selected={id} busy={busy}
          retired={member.retired} onDeleted={handleDeleted} onOpen={entry => void open(entry)} />}
      </nav>
      <div className="work-panel">
        <div className="work-head">
          <div className="work-identity"><h2>{active?.title ?? t('app.chat')}</h2>
            {native && <div>{name} · {active?.home && t('people.home') + ' · '}{engineLabel(native.agentType)}</div>}
          </div>
          {active?.home && native && !member.retired && <button type="button" className="small ghost replace-home"
            title={t('chat.replace')} aria-label={t('chat.replace')} disabled={busy} onClick={() => setConfirmHome(true)}>
            <SquarePen size={15} /><span>{t('chat.replace')}</span>
          </button>}
          {native && <WorkspaceButton />}
          {native && <TaskBrowserButton taskId={id} />}
          {native && native.messages.length > 0 && <button type="button" className="small ghost" title={t('people.record')} aria-label={t('people.record')}
            onClick={() => onWorkflow(id, active?.title ?? native.title)}><ClipboardCheck size={15} /></button>}
          {request && <button type="button" className="small gold-btn" disabled={busy} onClick={() => onAudience(request.id)}><MessagesSquare size={15} />{audienceLabel(request)} · {t('chat.audience')}</button>}
          {running && <button type="button" className="small danger-btn" disabled={busy} onClick={() => void action(async () => {
            if (!(await window.iipark.sessions.abort(id)).ok) throw actionError(tr => tr('chat.stop') + ' · ' + tr('common.failed'))
          })}><Square size={12} />{t('chat.stop')}</button>}
          <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('app.chat')} onClick={onClose}><X size={17} /></button>
        </div>
        {task && taskBar(task)}
        {native && <SessionProgress session={native} />}
        <div className="work-content chat-feed" role="log" aria-label={t('chat.history')} ref={feed} onScroll={e => {
          const el = e.currentTarget
          sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 56
          if (sticky.current) setUnread(false)
        }}>
          {!id && list && !busy && !error && <div className="employee-welcome">
            <h2>{t('chat.empty')}</h2><p>{member.retired ? t('chat.history') : t('campus.open') + ' · ' + t('people.home') + ' / ' + t('chat.separate')}</p>
          </div>}
          <ChatRequests.Provider value={pending}>
            <VirtualList
              items={history}
              scrollRef={feed}
              estimateHeight={140}
              pinLast
              pinnedKeys={pinnedHistoryKeys}
              getKey={row => row.key}
              renderItem={row => (
                <div ref={task?.status === 'done' && task.anchorMessageId === row.key ? taskMessage : undefined}>
                  {row.node}
                  {row.key === unreadReply && receipt}
                </div>
              )}
            />
          </ChatRequests.Provider>
          {!history.length && task && <AgentText text={task.note || task.doneMeans} sessionId={id} />}
          {!history.length && !task && native && !error && <div className="employee-welcome">
            {!hasPortrait(member.avatar) && <PixelAvatar avatar={member.avatar} size={100} full />}
            {newHire && native.employeeHomeChat ? <h2>{t('people.hello')}</h2> : <>
              <h2>{name}</h2><p>{member.purpose || member.title}</p>
              <small>{t('chat.progress')}</small>
            </>}
          </div>}
          {running && !waiting && <p className="chat-typing" role="status">{name} {' · ' + t('people.replying') + '…'}</p>}
          {sessionError ? <p className="work-warning">{sessionError}{trailingReceipt}</p>
            : !native?.employeeHomeChat && trailingReceipt}
          {native && pending.map(entry => <div key={entry.id} className="chat-request" id={'chat-request-' + entry.id} tabIndex={-1}>
            {entry.workItemId && <strong>{approvalTitle(entry, locale)}</strong>}
            {entry.workItemId && entry.summary && <AgentText text={approvalSummary(entry, locale)} sessionId={id} />}
            <WorkPrompt prompt={entry.prompt} sessionId={entry.sessionId} busy={busy}
              source={entry.sessionId !== id ? entry.sessionTitle : undefined}
              titled={!!entry.workItemId && entry.prompt.title === entry.title && entry.prompt.titleNotice === entry.titleNotice}
              answer={(prompt, option, text, options, form) => answer(prompt, option, text, options, form, entry.sessionId)} />
          </div>)}
        </div>
        {unread && <button type="button" className="small accent chat-unread" onClick={bottom}><ArrowDown size={14} />{t('people.newMessages')}</button>}
        {(error || listError) && <div className="work-warning" role="alert">{error || listError}
          <button className="small" disabled={busy} onClick={retry}><RotateCw size={15} />{t('common.retry')}</button></div>}
        {native && !member.retired && <div className="chat-bottom">
          <EmployeeChatComposer key={id} sessionId={id} draftsRef={textDrafts} memory={composerDrafts.current.get(id)} inputRef={input}
            session={native} commands={commands} onFork={fork => {
              initial.current = 'done'
              selection.current++
              setId(fork.id)
              refresh.current()
            }}
            label={t('chat.send', { value: name })} disabled={!canSend}
            placeholder={running ? t('chat.more') : t('chat.send', { value: name }) + '…'}
            onSend={async (text, attachments, selection) => {
              if (!canSend) return false
              bottom()
              const result = await window.iipark.sessions.send({
                sessionId: native.id, text, attachments, ...selection, deliveryReply: deliveryReplyFor(replyTask)
              })
              if (!result.ok) throw sessionActionError(tr => tr('people.sendError'), result)
              reload.current()
              refresh.current()
              return true
            }} />
        </div>}
      </div>
    </section>
    </WorkspaceHost>
  </DialogLayer>
  {confirmHome && <DialogLayer className="iipark-backdrop" onKeyDown={e => {
    if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (!busy) setConfirmHome(false)
    }
  }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) setConfirmHome(false) }}>
    <section className="iipark-dialog" role="dialog" aria-modal="true" aria-label={t('chat.replace')} style={{ maxWidth: 410 }}>
      <div className="iipark-dialog-head">
        <h2>{t('chat.replace')}</h2>
        <button type="button" className="close" aria-label={t('common.close')} disabled={busy} onClick={() => setConfirmHome(false)}><X size={16} /></button>
      </div>
      <div className="iipark-dialog-body">
        <p>{homeBlocked || t('chat.transfer')}</p>
      </div>
      <div className="iipark-dialog-foot">
        <button type="button" disabled={busy} onClick={() => setConfirmHome(false)}>{homeBlocked ? t('common.close') : t('common.cancel')}</button>
        {!homeBlocked && <button type="button" className="primary" disabled={busy} onClick={() => void open('replace')}><SquarePen size={15} />{t('chat.confirm')}</button>}
      </div>
    </section>
  </DialogLayer>}
  </>
}
