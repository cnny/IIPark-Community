import { useLanguage } from '../state/i18n.js'
import { actionError, sessionActionError, ipcError, sessionErrorText, useLocalizedError } from '../state/useLocalizedError.js'
import { WorkspaceHost, WorkspaceButton } from './WorkspacePanel.js'
import { ArrowDown, Folder, Monitor, Plus, RotateCw, Settings, Square, X } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MutableRefObject, type RefObject } from 'react'
import type { LocalSession, LocalSessionSummary } from '../../shared/types.js'
import { BotMark, engineColor, engineLabel } from '../campus/pixels.js'
import { bossChatStatus } from '../state/bossChats.js'
import { useChatSession } from '../state/employeeSession.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import { ChatComposer, type ChatDraft } from './ChatComposer.js'
import { DialogLayer } from './DialogLayer.js'
import { IIParkSelect } from './IIParkSelect.js'
import { BossBrowser, BossBrowserButton } from './TaskBrowser.js'
import { VirtualList } from './VirtualList.js'
import { hasWorkContent, SessionProgress, WorkMessage, type AnswerPrompt } from './WorkTrace.js'
import '../styles/workflow.css'

interface Props {
  sessions?: LocalSessionSummary[]
  listError: string
  refresh: () => Promise<void>
  initialId?: string
  onSettings: () => void
  onClose: () => void
}

const EMPTY_COMMANDS: ComponentProps<typeof ChatComposer>['commands'] = []

function BossChatComposer({
  sessionId,
  draftsRef,
  memory,
  inputRef,
  session,
  onFork,
  disabled,
  sendDisabled,
  label,
  placeholder,
  tools,
  onSend
}: {
  sessionId: string
  draftsRef: MutableRefObject<Map<string, string>>
  memory?: ChatDraft
  inputRef: RefObject<HTMLTextAreaElement | null>
  session: LocalSession
  onFork: (session: LocalSession) => void
  disabled?: boolean
  sendDisabled?: boolean
  label: string
  placeholder: string
  tools: ComponentProps<typeof ChatComposer>['tools']
  onSend: ComponentProps<typeof ChatComposer>['onSend']
}) {
  const [value, setValue] = useState(() => draftsRef.current.get(sessionId) ?? '')
  const onChange = useCallback((text: string) => {
    draftsRef.current.set(sessionId, text)
    setValue(text)
  }, [draftsRef, sessionId])
  return <ChatComposer
    memory={memory}
    inputRef={inputRef}
    session={session}
    commands={EMPTY_COMMANDS}
    onFork={onFork}
    value={value}
    onChange={onChange}
    disabled={disabled}
    sendDisabled={sendDisabled}
    label={label}
    placeholder={placeholder}
    tools={tools}
    onSend={onSend}
  />
}

export function BossChatModal({ sessions, listError, refresh, initialId, onSettings, onClose }: Props) {
  const { spaceKey } = useIIParkStore()
  const rawProjects = useIIParkState(s => s.projects)
  const projects = useMemo(() => rawProjects.filter(p => !p.archived), [rawProjects])
  const { selection, kinds } = useProviderChoices()
  const [id, setId] = useState(initialId ?? sessions?.[0]?.id)
  const [browserOpen, setBrowserOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const { t, locale } = useLanguage()
  const [operationError, setError] = useLocalizedError()
  const { native, reload, sessionError, readError } = useChatSession(id, 'boss')
  const error = operationError || readError
  const textDrafts = useRef(new Map<string, string>())
  const attachments = useRef(new Map<string, ChatDraft>())
  const feed = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const [atBottom, setAtBottom] = useState(true)
  const opening = useRef(false)
  const api = window.iipark.sessions

  const busyRef = useRef(busy)
  busyRef.current = busy
  const action = useCallback(async (run: () => Promise<void>) => {
    if (busyRef.current) return
    setBusy(true)
    setError('')
    try { await run() }
    catch (err) { setError(ipcError(err)) }
    finally { setBusy(false) }
  }, [setError])
  const select = (session: LocalSession) => {
    setId(session.id)
    void refresh()
  }
  const create = () => {
    if (!selection || busy) return
    const empty = sessions?.find(s => !s.messageCount && s.status === 'idle')
    if (empty) { setId(empty.id); setError(''); return }
    void action(async () => select(await api.openBossChat(spaceKey, selection.agentType)))
  }
  useEffect(() => {
    if (opening.current || id || !sessions) return
    if (sessions.length) setId(sessions[0].id)
    else if (selection) {
      opening.current = true
      create()
    }
  }, [id, sessions, selection])

  useLayoutEffect(() => {
    setAtBottom(true)
    input.current?.focus({ preventScroll: true })
  }, [native?.id])
  useLayoutEffect(() => { setBrowserOpen(false) }, [id])
  useLayoutEffect(() => {
    if (atBottom && feed.current) feed.current.scrollTop = feed.current.scrollHeight
  }, [native, atBottom])

  const active = sessions?.find(s => s.id === id)
  const latest = native?.messages.at(-1)?.id
  useEffect(() => {
    if (!id || !latest || !atBottom || !active?.bossUnread || !native || native.status !== active.status ||
        native.status === 'running' || native.status === 'waiting_approval') return
    const markViewed = () => {
      if (document.hidden || !document.hasFocus()) return
      void api.readBossReply(id, latest).then(refresh).catch(err => setError(ipcError(err)))
    }
    markViewed()
    window.addEventListener('focus', markViewed)
    document.addEventListener('visibilitychange', markViewed)
    return () => {
      window.removeEventListener('focus', markViewed)
      document.removeEventListener('visibilitychange', markViewed)
    }
  }, [id, latest, atBottom, active?.bossUnread, active?.status, native?.status, api, refresh])

  const answer = useCallback<AnswerPrompt>((prompt, optionId, freeText, optionIds, formValues) => {
    if (!id) return
    void action(async () => {
      const result = prompt.type === 'approval'
        ? await api.respondApproval({ sessionId: id, approvalId: prompt.approvalId, decision: optionId!, formValues })
        : await api.respondQuestion({ sessionId: id, questionId: prompt.questionId, optionId, optionIds, freeText })
      if (!result.ok) throw actionError(tr => tr('main.submit') + ' · ' + tr('common.failed'), result)
      reload.current()
    })
  }, [id, action, api, reload])

  const working = native?.status === 'running' || native?.status === 'waiting_approval'
  const waiting = native?.status === 'waiting_approval' || active?.hasPendingPrompt
  const unavailable = native ? !kinds.includes(native.agentType) : !selection
  const project = projects.find(p => p.id === native?.projectId)
  const messages = useMemo(() => native?.messages.filter(hasWorkContent) ?? [], [native?.messages])
  if (id && !attachments.current.has(id)) attachments.current.set(id, {})

  return <DialogLayer className="iipark-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose() }}
    onKeyDown={e => {
      if (browserOpen && e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
        e.preventDefault()
        setBrowserOpen(false)
      }
    }}>
    <WorkspaceHost scope={{ sessionId: native?.id, projectId: native?.projectId ?? undefined }} compose>
    <section className="iipark-dialog workflow employee-chat boss-chat" role="dialog" aria-modal="true" aria-label={t('app.computer')}>
      <nav className="employee-conversations" aria-label={t('app.computer') + ' · ' + t('app.chat')}>
        <div className="employee-profile"><Monitor size={17} className="gold" /><h2>{t('app.computer')}</h2></div>
        <button type="button" className="accent" onClick={create}
          disabled={!sessions || !selection || busy || !!native && !native.messages.length}>
          <Plus size={16} />{t('people.newChat')}
        </button>
        <div className="conversation-list">
          {sessions?.map(s => {
            const state = bossChatStatus(s)
            const failure = state?.kind === 'error' && (s.id === native?.id ? sessionError : sessionErrorText(locale, s))
            const title = s.titleSource === 'default' ? t('people.newChat') : s.title
            return <div className="conversation-row" key={s.id}>
              <button type="button" className="conversation-open" title={title}
                aria-current={s.id === id ? 'page' : undefined} disabled={busy}
                onClick={() => { setError(''); setId(s.id) }}>
                <span className="conversation-title"><b dir="auto">{title}</b></span>
                <span className="conversation-meta">
                  <BotMark color={engineColor(s.agentType)} />{engineLabel(s.agentType)}
                  {state ? <span title={failure || undefined}
                    className={state.kind === 'working' ? 'session-running' :
                    state.kind === 'error' ? 'session-error' : 'session-attention'}>
                    {state.label}
                  </span> : s.projectId && <span>{projects.find(p => p.id === s.projectId)?.name}</span>}
                </span>
              </button>
            </div>
          })}
        </div>
      </nav>
      <div className="work-panel">
        <div className="work-head">
          <div className="work-identity"><h2>{native?.titleSource === 'default' ? t('people.newChat') : native?.title ?? t('people.newChat')}</h2></div>
          {native && <BossBrowserButton taskId={native.id} expanded={browserOpen} onChange={setBrowserOpen} />}
          {native && <WorkspaceButton />}
          {working && <button type="button" className="small danger-btn" disabled={busy} onClick={() => void action(async () => {
            if (!(await api.abort(native.id)).ok) throw actionError(tr => tr('chat.stop') + ' · ' + tr('common.failed'))
            reload.current()
            void refresh()
          })}><Square size={12} />{t('chat.stop')}</button>}
          <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('app.computer')} onClick={onClose}><X size={17} /></button>
        </div>
        {native && <SessionProgress session={native} />}
        <div className="work-content chat-feed" role="log" aria-label={t('chat.history')} ref={feed}
          onScroll={e => {
            const el = e.currentTarget
            setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 56)
          }}>
          {native && <VirtualList
            items={messages}
            scrollRef={feed}
            estimateHeight={140}
            pinLast
            getKey={message => message.id}
            renderItem={message => <WorkMessage sessionId={native.id} message={message} answer={answer} busy={busy} />}
          />}
          {!messages.length && !error && !listError && <div className="employee-welcome">
            <BotMark color={engineColor(native?.agentType)} />
            {!selection ? <>
              <h2>{t('providers.setup')}</h2>
              <button type="button" className="accent" onClick={onSettings}><Settings size={16} />{t('common.settings') + ' · ' + t('providers.engine')}</button>
            </> : native ? <>
              <h2>{t('chat.ask', { value: engineLabel(native.agentType) })}</h2>
              {project && <p>{project.folderPath || t('chat.temporary')}</p>}
            </> : <p>{t('common.loading')}</p>}
          </div>}
          {working && !waiting && !native.backgroundTaskCount && <p className="chat-typing" role="status">
            {engineLabel(native.agentType)} {' · ' + t('common.working') + '…'}
          </p>}
          {sessionError && <p className="work-warning">{sessionError}</p>}
        </div>
        {!atBottom && active?.bossUnread && <button type="button" className="small accent chat-unread"
          onClick={() => setAtBottom(true)}><ArrowDown size={14} />{t('meetings.latest')}</button>}
        {(error || listError) && <div className="work-warning" role="alert">{error || listError}
          {listError && <button type="button" className="small" onClick={() => void refresh()}><RotateCw size={15} />{t('common.retry')}</button>}
        </div>}
        {native && unavailable && (selection || messages.length > 0) && <div className="work-warning">
          {t('providers.engine')} · {t('common.unavailable')}{selection && ' · ' + t('chat.switch')}
          <button type="button" className="small" onClick={onSettings}><Settings size={15} />{t('common.settings') + ' · ' + t('providers.engine')}</button>
        </div>}
        {native && <div className="chat-bottom">
          <BossChatComposer key={native.id} sessionId={native.id} draftsRef={textDrafts} memory={attachments.current.get(native.id)} inputRef={input}
            session={native} onFork={select}
            disabled={busy || waiting} sendDisabled={unavailable || (working && !native.backgroundTaskCount)}
            label={t('settings.send') + ' · AI'} placeholder={t('chat.prompt')}
            tools={<div className="boss-project" title={project?.folderPath || t('chat.temporary')}>
              <Folder size={15} />
              <IIParkSelect aria-label={t('chat.pick')} value={native.projectId ?? ''} disabled={busy || working}
                placeholder={t('main.project')} options={[{ value: '', label: t('chat.pick') },
                  ...projects.map(p => ({ value: p.id, label: p.name }))]}
                onChange={value => void action(async () => {
                  await api.setBossProject(native.id, value || null)
                  reload.current()
                  void refresh()
                })} />
            </div>}
            onSend={async (text, files, selection) => {
              setAtBottom(true)
              setError('')
              const result = await api.send({ sessionId: native.id, text, attachments: files, ...selection })
              if (!result.ok) throw sessionActionError(tr => tr('people.sendError'), result)
              reload.current()
              return true
            }} />
        </div>}
      </div>
    </section>
    {native && native.id === id &&
      <BossBrowser key={id} taskId={id} expanded={browserOpen} onClose={() => setBrowserOpen(false)} />}
    </WorkspaceHost>
  </DialogLayer>
}
