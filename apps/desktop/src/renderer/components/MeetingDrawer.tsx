import {
  activitySource, canRemove, customControls, DetailControls, meetingAttention, readDetail,
  refreshDetail, responseChoice, useAdditionalParticipant, type DetailView
} from './editionMeetings.js'
import { useProviderChoices } from '../state/useProviderChoices.js'
import type { ParkNotice } from './SoulToast.js'
import {
  Archive, ArchiveRestore, ArrowDown, ClipboardCheck, FileText, Folder, ListChecks, ListTodo,
  MessagesSquare, Pause, Play, Plus, Presentation, RefreshCw, Send, UserPlus, X
} from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MAX_MEETING_PEOPLE, defaultMeetingSpeaker, type Meeting, type MeetingActionItem, type MeetingConclusion, type MeetingMessage, type MeetingSummary } from '../../shared/company.js'
import type { PromptSelection } from '../../shared/employees.js'
import { PixelAvatar } from '../campus/pixels.js'
import { describeMovement, MeetingStage } from './MeetingStage.js'
import { responseActivity, type MeetingActivitySource } from '../campus/meetingActivity.js'
import { activityLabel } from './PersonSignal.js'
import { meetingPeople, selectMounts, shortTime, toggleMount, type MeetingPerson } from '../state/logic.js'
import { useHud, useIIParkState, useIIParkStore } from '../state/store.js'
import { AgentText } from './AgentText.js'
import { WorkBlocks } from './WorkTrace.js'
import { VirtualList } from './VirtualList.js'
import { TaskProgress } from './TaskProgress.js'
import { DialogLayer } from './DialogLayer.js'
import { ChatComposer, ChatImages, ChatReferences, contextUsageLabel, type ChatDraft } from './ChatComposer.js'
import type { LocalAttachment, SessionUsage } from '../../shared/types.js'
import '../styles/office-chats.css'
import { PeoplePicker } from './NewMeetingModal.js'
import { IIParkSelect } from './IIParkSelect.js'
import { useLanguage, t as currentText } from '../state/i18n.js'
import { useLocalizedError } from '../state/useLocalizedError.js'
import { displayMeetingLastText, displayMeetingNotice } from '../../shared/main-display.js'
import { dispatchErrorText, isolate, meetingFailure } from './meetingText.js'

export function useMeetingDetail(id: string, alternate = false) {
  const store = useIIParkStore()
  const epoch = useIIParkState(s => s.epoch)
  const [detail, setDetail] = useState<Meeting>()
  const [readError, setError] = useLocalizedError()
  const [retry, setRetry] = useState(0)
  const [view, setView] = useState<DetailView>()
  useEffect(() => {
    let cancelled = false
    let loading = false
    let dirty = false
    let current: Meeting | undefined
    const read = async () => {
      if (loading) {
        dirty = true
        return
      }
      loading = true
      try {
        const next = await readDetail(store, id, alternate, view)
        if (cancelled) return
        current = next
        setDetail(next)
        setError('')
      } catch (err) {
        if (!cancelled) setError(meetingFailure(err))
      } finally {
        loading = false
        if (dirty && !cancelled) {
          dirty = false
          void read()
        }
      }
    }
    const off = store.onEvent(e => {
      if (refreshDetail(e, id, alternate, current)) {
        void read()
        return
      }
      if (alternate || e.type !== 'meeting' || e.meeting.id !== id) return
      // A message may be omitted, batched, or replace the oldest entry at the history limit.
      // A bot reply also commits its provider context, which is only in meeting detail.
      if (loading || !current || current.title !== e.meeting.title || e.meeting.hasConclusion || current.conclusion || e.meeting.archived ||
          e.message?.senderRole === 'employee' || e.message?.senderRole === 'secretary') {
        void read()
      } else if (e.message && e.meeting.messageCount === current.messages.length + 1) {
        current = { ...current, messages: [...current.messages, e.message] }
        setDetail(current)
      } else if (e.message || e.meeting.messageCount !== current.messages.length) {
        void read()
      }
    })
    void read()
    return () => { cancelled = true; off() }
  }, [store, id, epoch, retry, view, alternate])
  return { detail, readError, reload: () => setRetry(n => n + 1), changeView: (next: DetailView) => {
    setDetail(undefined)
    setView(next)
  } }
}

function Member({ person, meeting, usage, disabled, remove }: {
  person: MeetingPerson
  usage: SessionUsage | null
  meeting: MeetingActivitySource & Pick<MeetingSummary, 'participantIds'>
  disabled: boolean
  remove: () => void
}) {
  const { t, intlLocale } = useLanguage()
  const id = person.botId
  const activity = responseActivity(meeting, id)
  const queued = meeting.status === 'active' && (meeting.queuedSpeakerIds.includes(id) || meeting.activeSpeakerIds.includes(id))
  const hasPercent = usage && (usage.percentageOnly || usage.contextWindow > 0)
  return <div className={`meeting-member${activity ? ' speaking' : ''}`}
    title={`${isolate(person.name)} · ${isolate(person.title)}\n${contextUsageLabel(usage)}`}>
    <PixelAvatar avatar={person.avatar} size={32} />
    <div><strong dir="auto">{person.name}</strong>
      <small>{activity ? activityLabel[activity] : t(queued ? 'meetings.queued' : 'meetings.idle')}
        {hasPercent && ` · ${(usage.percent / 100).toLocaleString(intlLocale, { style: 'percent', maximumFractionDigits: 2 })}`}
      </small>
    </div>
    {!meeting.archived && canRemove(meeting.participantIds) && <button type="button" className="ghost" aria-label={t('meetings.remove', { name: isolate(person.name) })}
      title={t('meetings.remove', { name: isolate(person.name) })} onClick={remove} disabled={disabled || meeting.participantIds.length <= 1}>
      <X size={12} />
    </button>}
  </div>
}

function mentionPattern(tokens: string[]) {
  const alternatives = tokens.sort((a, b) => b.length - a.length).map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp('@(' + alternatives.join('|') + ')(?=$|[\\s,，。！？；：()（）【】\\[\\].,!?:;])', 'gi')
}

const MentionText = memo(function MentionText({ message, names }: { message: MeetingMessage; names: Map<string, string> }) {
  const mentionKey = message.mentions.join('\0')
  const re = useMemo(() => {
    if (!message.mentions.length) return null
    const tokens = message.mentions.flatMap(id => [names.get(id) || id, id])
    tokens.push('所有人', '全体', '大家', 'all')
    return mentionPattern(tokens)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mentionKey, names])
  const highlight = useCallback((text: string) => {
    if (!re) return text
    const parts: ReactNode[] = []
    let index = 0
    for (const match of text.matchAll(re)) {
      parts.push(text.slice(index, match.index), <mark key={match.index}>@{names.get(match[1]!) ?? match[1]}</mark>)
      index = match.index! + match[0].length
    }
    parts.push(text.slice(index))
    return parts
  }, [re, names])
  if (!re) return <AgentText text={message.text} imagePaths={message.response?.imagePaths} />
  const mentions = !message.text.match(re) && message.mentions.map(id => <mark key={id}>@{names.get(id) ?? id}</mark>)
  return <><AgentText text={message.text} imagePaths={message.response?.imagePaths} renderText={highlight} />{mentions}</>
})

export const Speech = memo(function Speech({ message, parent, names }: {
  message: MeetingMessage
  parent?: MeetingMessage
  names: Map<string, string>
}) {
  const { t } = useLanguage()
  const choice = responseChoice(message)
  return <>
    <div className="meeting-byline">
      <b dir="auto">{message.senderRole === 'boss' ? t('campus.boss') : message.senderName}</b>
      {parent && <small>{t('meetings.reply', { name: isolate(parent.senderRole === 'boss' ? t('campus.boss') : parent.senderName) })}</small>}
      <time>{shortTime(message.at)}</time>
    </div>
    {choice && choice !== message.text && <strong className="meeting-response-choice">{choice}</strong>}
    {!message.text && !choice && message.body && <em>{describeMovement(message.body, names)}</em>}
    {message.text && <div className="meeting-message-body"><MentionText message={message} names={names} /></div>}
    {message.response && <WorkBlocks compactImages blocks={message.response.blocks} sessionId={message.response.id} />}
    <ChatReferences selection={message.agentPrompt} />
    <ChatImages attachments={message.attachments} />
  </>
})

interface ActionDraft {
  excluded: string[]
  edits: Record<string, Partial<MeetingActionItem>>
}

interface ViewMemory extends ChatDraft {
  actions?: ActionDraft
  draft: string
  scroll?: number
  lastId?: string
  conclusionAt?: string
  viewedConclusion?: string
}

function Composer({ participants, memory, meeting, speakerId, paused, busy, send, toggle, conclude }: {
  participants: MeetingPerson[]
  meeting: Meeting
  speakerId?: string
  memory: ViewMemory
  paused: boolean
  busy: boolean
  send: (text: string, ids: string[], attachments: LocalAttachment[], selection: PromptSelection) => Promise<boolean>
  toggle: () => void
  conclude: () => void
}) {
  const { t } = useLanguage()
  const [value, setValue] = useState(memory.draft)
  const { selection } = useProviderChoices()
  const project = useHud('projects').find(p => p.id === meeting.projectIds[0])
  const update = (text: string) => {
    memory.draft = text
    setValue(text)
  }
  const alias = (person: MeetingPerson) =>
    participants.some(p => p.botId !== person.botId && p.name === person.name) ? person.botId : person.name
  const recipients = participants.map(p => ({
    id: p.botId, position: value.search(mentionPattern([alias(p)]))
  })).filter(p => p.position >= 0).sort((a, b) => a.position - b.position).map(p => p.id)
  const current = participants.find(p => p.botId === (recipients[0] ?? speakerId)) ?? participants[0]
  const target = participants.find(p => p.botId === (recipients[0] ?? defaultMeetingSpeaker(meeting)))
  const canResume = paused || meeting.status === 'concluded'

  return <div className="prompt-wrap">
    <ChatComposer
      memory={memory}
      usage={current ? meeting.speakerContexts?.[current.botId]?.usage ?? null : undefined}
      usageName={current?.name}
      agentType={target?.config?.agentType ?? (target && 'agentType' in target ? target.agentType : undefined)
        ?? selection?.agentType}
      workspacePath={project?.folderPath ?? undefined}
      people={participants.map(p => ({
        id: p.botId, label: p.name, description: p.title, insert: '@' + alias(p)
      }))}
      maxLength={4000}
      label={t('meetings.message')}
      disabled={busy || !participants.length}
      placeholder={t(canResume ? 'meetings.continue' : 'meetings.join')}
      value={value}
      onChange={update}
      onSend={(text, attachments, selection) => send(text, recipients, attachments, selection)}
      commands={[
        { name: canResume ? 'resume' : 'pause', label: canResume ? t('meetings.resume') : t('meetings.pause'), run: toggle },
        ...meeting.status === 'concluded' ? [] : [{ name: 'summary', label: t('meetings.summarize'), run: conclude }]
      ]}
    />
  </div>
}

function ConclusionCard({ conclusion, archived, busy, dispatch, memory }: {
  memory: ViewMemory
  conclusion: MeetingConclusion
  archived: boolean
  busy: boolean
  dispatch: (items: MeetingActionItem[]) => void
}) {
  const { t, locale, intlLocale } = useLanguage()
  const number = useMemo(() => new Intl.NumberFormat(intlLocale).format, [intlLocale])
  const employees = useHud('roster').filter(p => !p.retired)
  const projects = useHud('projects')
  const tasks = useHud('tasks')
  const [{ excluded, edits }, setDraft] = useState<ActionDraft>(() =>
    memory.conclusionAt === conclusion.generatedAt && memory.actions ? memory.actions : { excluded: [], edits: {} }
  )
  const update = (id: string, patch: Partial<MeetingActionItem>) =>
    setDraft({ excluded, edits: { ...edits, [id]: { ...edits[id], ...patch } } })
  useLayoutEffect(() => {
    memory.actions = { edits, excluded }
    memory.conclusionAt = conclusion.generatedAt
  }, [memory, conclusion.generatedAt, excluded, edits])
  const items = conclusion.actionItems.map(item => item.dispatchedTaskId ? item : { ...item, ...edits[item.id] })
  const pending = items.filter(i => !i.dispatchedTaskId)
  const selected = pending.filter(i => !excluded.includes(i.id))
  const valid = selected.every(i => i.goal.trim() && employees.some(p => p.botId === i.botId))
  return <section className="meeting-conclusion proposal">
    <h3><ClipboardCheck size={16} />{t('meetings.summary')}<time>{shortTime(conclusion.generatedAt)}</time></h3>
    <AgentText text={conclusion.summary} imagePaths={conclusion.response?.imagePaths} />
    {conclusion.response && <WorkBlocks compactImages blocks={conclusion.response.blocks} sessionId={conclusion.response.id} />}
    {!!conclusion.decisions.length && <section className="meeting-decisions">
      <h4><ListChecks size={15} />{t('meetings.decisions')}</h4>
      <ol>{conclusion.decisions.map((decision, i) =>
        <li key={i}><AgentText text={decision} /></li>)}</ol>
    </section>}
    {!!items.length && <div className="section-head">
      <h4><ListTodo size={15} />{t('meetings.actions')}</h4><small>{t('meetings.sent')} · <bdi dir="ltr">{number(items.length - pending.length)} / {number(items.length)}</bdi></small>
    </div>}
    {items.map(item => {
      const taskId = item.dispatchedTaskId
      const interrupted = taskId && tasks.some(t => t.taskId === taskId && t.state === 'interrupted')
      const editable = !archived && !taskId
      const checked = !excluded.includes(item.id)
      const owner = employees.find(p => p.botId === item.botId)
      return <div key={item.id} className="meeting-action">
        <div className="section-head">
          {editable ? <>
            <input type="checkbox" disabled={busy} aria-label={t('meetings.assign') + ' · ' + isolate(item.goal)} checked={checked}
              onChange={() => setDraft({ edits, excluded: checked ? [...excluded, item.id] : excluded.filter(id => id !== item.id) })} />
            <IIParkSelect aria-label={t('people.assign')} disabled={busy} value={item.botId} placeholder={t('meetings.choose')}
              options={employees.map(p => ({ value: p.botId, label: isolate(p.name) + ' · ' + isolate(p.title) }))}
              onChange={botId => update(item.id, { botId })} />
          </> : <>
            <strong>{owner?.name ?? item.botId}</strong>
            <small className={interrupted ? 'session-error' : taskId ? 'session-done' : undefined}>
              {t(interrupted ? 'common.interrupted' : taskId ? 'meetings.sent' : 'meetings.unsent')}
            </small>
          </>}
        </div>
        {editable ? <textarea dir="auto" aria-label={t('meetings.goal')} rows={2} maxLength={6000} value={item.goal} disabled={busy}
          onChange={e => update(item.id, { goal: e.target.value })} /> : <AgentText text={item.goal} />}
        {item.reason && <div className="proposal-field"><small>{t('meetings.reason')}</small><AgentText text={item.reason} /></div>}
        <div className="meeting-chips">
          {item.mounts.map(m => {
            const name = projects.find(p => p.id === m.projectId)?.name ?? m.projectId
            return <span key={m.projectId} className={`iipark-project-chip is-${m.access}`}>
              {editable ? <>
                <button type="button" disabled={busy} aria-label={t('meetings.toggle') + ' · ' + isolate(name)}
                  onClick={() => update(item.id, { mounts: toggleMount(item.mounts, m.projectId) })}>
                  #<bdi>{name}</bdi> · {t(m.access === 'write' ? 'people.write' : 'people.read')}
                </button>
                <button type="button" disabled={busy} aria-label={t('meetings.unlink') + ' · ' + isolate(name)}
                  onClick={() => update(item.id, { mounts: item.mounts.filter(p => p.projectId !== m.projectId) })}>
                  <X size={12} />
                </button>
              </> : `#${isolate(name)} · ${t(m.access === 'write' ? 'people.write' : 'people.read')}`}
            </span>
          })}
          {editable && projects.length > item.mounts.length && item.mounts.length < 8 && <IIParkSelect
            aria-label={t('people.link')} disabled={busy} value="" placeholder={'+ ' + t('people.project')}
            options={projects.filter(p => !item.mounts.some(m => m.projectId === p.id)).map(p => ({ value: p.id, label: p.name }))}
            onChange={id => update(item.id, { mounts: selectMounts(item.mounts, [...item.mounts.map(m => m.projectId), id]) })} />}
        </div>
        {item.dispatchError && <small className="danger" role="alert">
          {dispatchErrorText(locale, item)}
        </small>}
      </div>
    })}
    {!archived && pending.length > 0 && <button type="button" className="primary" disabled={busy || !selected.length || !valid}
      onClick={() => dispatch(selected)}><Send size={15} />{t('meetings.assign')} ({number(selected.length)})</button>}
  </section>
}

interface DrawerProps {
  meetingId: string
  onSelect: (id: string) => void
  onNew: () => void
  onClose: () => void
  onNotify: (text: string | ParkNotice) => void
}

export function MeetingDrawer(props: DrawerProps) {
  const { t, locale, intlLocale, dir } = useLanguage()
  const number = useMemo(() => new Intl.NumberFormat(intlLocale).format, [intlLocale])
  const { meetingId, onSelect, onNew, onClose } = props
  const meetings = useHud('meetings')
  const openTabs = meetings.filter(m => !m.archived)
  const archives = meetings.filter(m => m.archived)
  const memory = useRef(new Map<string, ViewMemory>())
  const tabs = useRef<HTMLDivElement>(null)
  const [tools, setTools] = useState<HTMLDivElement | null>(null)
  const [pending, setPending] = useState<Record<string, string>>({})
  if (!memory.current.has(meetingId)) memory.current.set(meetingId, { draft: '' })
  const selected = meetings.find(m => m.id === meetingId)
  useLayoutEffect(() => {
    tabs.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [meetingId, openTabs.length, selected?.archived])
  return createPortal(
    <DialogLayer className="iipark-backdrop office-chat-backdrop" onClick={event => {
      if (event.target === event.currentTarget) onClose()
    }}>
      <section className="meeting-drawer office-meeting" role="dialog" aria-modal="true" aria-label={t('campus.meetingRoom')}>
        <div className="meeting-tabs">
          <div className="iipark-tabs" ref={tabs} onWheel={e => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += dir === 'rtl' ? -e.deltaY : e.deltaY
          }}>
            {openTabs.map(m => {
              const attention = meetingAttention(m) ?? (m.status === 'concluded' && m.undispatchedActionCount > 0
                ? t('app.dispatch', { value: number(m.undispatchedActionCount) }) : undefined)
              return <button type="button" key={m.id} className="iipark-tab" aria-pressed={m.id === meetingId}
                title={`${m.topic}\n${displayMeetingLastText(locale, m)}`} onClick={() => onSelect(m.id)}>
                <i className={m.status} /><span dir="auto">{m.title || m.topic}</span>
                <small className={attention && 'session-attention'}>{attention ?? t('meetings.participants') + ' · ' + number(m.participantIds.length)}</small>
              </button>
            })}
          </div>
          {archives.length > 0 && <div className="meeting-history">
            <ArchiveRestore size={15} /><span>{t('people.archived')}</span>
            <IIParkSelect aria-label={t('meetings.history')} value={selected?.archived ? meetingId : ''} placeholder={t('meetings.history')}
              options={archives.map(m => ({ label: m.title || m.topic, value: m.id }))} onChange={onSelect} />
          </div>}
          <div className="round-actions" ref={setTools} />
          <button type="button" className="small ghost" onClick={onNew} title={t('meetings.new')} aria-label={t('meetings.new')}><Plus size={16} />{t('meetings.new')}</button>
          <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('app.meeting')} onClick={onClose}><X size={16} /></button>
        </div>
        <MeetingPanel key={meetingId} {...props} onClose={() => {
          const next = openTabs.find(m => m.id !== meetingId)
          if (next) onSelect(next.id)
          else onClose()
        }} tools={tools} summary={selected} memory={memory.current.get(meetingId)!}
          operation={pending[meetingId]} setOperation={name => setPending(prev => ({ ...prev, [meetingId]: name }))} />
      </section>
    </DialogLayer>, document.getElementById('root')!
  )
}

function MeetingPanel({ meetingId: id, summary: live, tools, memory, onNotify, onClose, operation, setOperation }: DrawerProps & {
  summary?: MeetingSummary
  tools: HTMLDivElement | null
  memory: ViewMemory
  operation?: string
  setOperation: (name: string) => void
}) {
  const store = useIIParkStore()
  const { t, locale, intlLocale, dir } = useLanguage()
  const number = useMemo(() => new Intl.NumberFormat(intlLocale).format, [intlLocale])
  const { detail, readError, reload, changeView } = useMeetingDetail(id)
  // A secretary card can reference a meeting older than the recent archives in the HUD.
  const custom = customControls(detail)
  const summary = custom ? detail : live ?? detail
  const room = useHud('layout').rooms.find(value => value.id === summary?.roomId)
  const [error, setError] = useLocalizedError()
  const [sheet, setSheet] = useState<'invite' | 'archive'>()
  const [invites, setInvites] = useState<string[]>([])
  const [unread, setUnread] = useState(false)
  const [recordOpen, setRecordOpen] = useState<boolean>()
  const [selectedTurn, selectTurn] = useState<string>()
  const showRecord = recordOpen ?? (!!summary?.archived || summary?.status === 'concluded')
  const scroll = useRef<HTMLDivElement>(null)
  const mounted = useRef(false)
  const saved = useRef(false)
  const roster = useHud('roster')
  const secretary = useHud('secretary')
  const projects = useHud('projects')
  const extra = useAdditionalParticipant(detail)
  const people: MeetingPerson[] = useMemo(() => {
    const list: MeetingPerson[] = [...meetingPeople(roster, secretary)]
    if (extra) list.push(extra)
    return list
  }, [roster, secretary, extra])
  const names = useMemo(() => {
    const map = new Map(roster.map(p => [p.botId, p.name]))
    map.set(secretary.id, secretary.name)
    if (extra) map.set(extra.botId, extra.name)
    return map
  }, [roster, secretary.id, secretary.name, extra])
  const avatarById = useMemo(() => {
    const map = new Map(roster.map(p => [p.botId, p.avatar]))
    map.set(secretary.id, secretary.avatar)
    return map
  }, [roster, secretary.id, secretary.avatar])
  const messagesById = useMemo(() => {
    const map = new Map<string, MeetingMessage>()
    for (const msg of detail?.messages ?? []) map.set(msg.id, msg)
    return map
  }, [detail?.messages])
  const busy = !!operation
  const messages = detail?.messages
  const lastId = messages?.at(-1)?.id
  const bottom = () => {
    const node = scroll.current
    if (node) node.scrollTop = node.scrollHeight
    memory.scroll = undefined
    setUnread(false)
  }
  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useLayoutEffect(() => {
    const node = scroll.current
    if (!node || !messages) { saved.current = false; return }
    const conclusion = detail?.conclusion
    if (conclusion && memory.viewedConclusion !== conclusion.generatedAt && memory.scroll === undefined) {
      node.querySelector('.meeting-conclusion')?.scrollIntoView({ block: 'start' })
      memory.viewedConclusion = conclusion.generatedAt
    } else if (memory.scroll === undefined) bottom()
    else {
      if (!saved.current) node.scrollTop = memory.scroll
      if (memory.lastId !== lastId) setUnread(true)
    }
    saved.current = true
    memory.lastId = lastId
  }, [messages, lastId, detail?.conclusion, memory, summary?.activeSpeakerIds.length, showRecord])

  const run = async (name: string, action: () => Promise<Meeting>) => {
    if (busy) return false
    setError('')
    setOperation(name)
    try {
      const result = await action()
      if (mounted.current && name === 'conclude') setRecordOpen(true)
      if (name === 'dispatch') {
        const failures = result.conclusion?.actionItems.filter(i => i.dispatchError).length ?? 0
        const interrupted = result.conclusion?.actionItems.some(i => i.dispatchedTaskId &&
          store.hud?.tasks.some(t => t.taskId === i.dispatchedTaskId && t.state === 'interrupted'))
        const key = failures ? 'meetings.dispatchFailed' : interrupted ? 'meetings.checkChat' : 'meetings.progress'
        onNotify({ kind: failures || interrupted ? undefined : 'dispatch', get text() { return currentText(key) } })
      }
      if (mounted.current) {
        setSheet(undefined)
        if (name === 'archive') onClose()
      }
      return true
    } catch (err) {
      if (mounted.current) setError(meetingFailure(err))
      else {
        const render = meetingFailure(err)
        onNotify({ get text() { return render() } })
      }
      return false
    } finally {
      setOperation('')
    }
  }

  if (!summary || !detail) return <div className="scroll">
    {readError ? <div className="inline-error">{readError}<button onClick={reload}><RefreshCw size={15} />{t('common.retry')}</button></div>
      : <p>{summary ? t('meetings.joinWait') : t('meetings.sync')}</p>}
  </div>
  const participants = summary.participantIds.flatMap(pid => people.filter(p => p.botId === pid))
  const speakerId = summary.activeSpeakerIds[0] ?? summary.queuedSpeakerIds[0] ??
    [...detail.messages].reverse().find(m => summary.participantIds.includes(m.senderId))?.senderId ?? detail.hostId
  const candidates = people.filter(p => !summary.participantIds.includes(p.botId))
  const outstanding = live?.undispatchedActionCount ?? detail.conclusion?.actionItems.filter(i => !i.dispatchedTaskId).length ?? 0
  const archived = !!summary.archived || custom
  const paused = summary.status === 'paused'
  const concluded = summary.status === 'concluded'
  const creatingSummary = operation === 'conclude'
  const reason = summary.autoPausedReason && ({
    max_hops: t('meetings.limit'), all_quiet: t('meetings.quiet'), error: t('meetings.speechError')
  })[summary.autoPausedReason]
  const thinking = summary.activeSpeakerIds.filter(id => responseActivity(summary, id) === 'thinking').map(pid => names.get(pid)).filter(Boolean)
  const [presenceText, presenceTone] = archived ? [t('people.archived'), 'session-done'] :
    creatingSummary ? [t('meetings.summarizing'), 'session-running'] : concluded ? [t('meetings.concluded'), 'session-done'] :
    paused ? [t('campus.paused') + (reason ? ' · ' + reason : ''), 'session-attention'] : [t('meetings.active'), 'session-running']
  const closeSheet = () => { if (!busy) { setSheet(undefined); setError('') } }
  const linkedTasks = new Set(detail.linkedTaskIds)
  for (const item of detail.conclusion?.actionItems ?? []) {
    if (item.dispatchedTaskId) linkedTasks.add(item.dispatchedTaskId)
  }
  const toggle = () => void run('toggle', () => paused || concluded ? store.meetingResume(id) : store.meetingPause(id))
  const conclude = () => {
    bottom()
    void run('conclude', () => store.meetingConclude(id))
  }
  const remove = (personId: string) => void run('remove', () => store.meetingParticipants(id, { remove: [personId] }))
  const seats = participants.map(person => <Member key={person.botId} person={person} meeting={activitySource(detail, summary)}
    usage={detail.speakerContexts?.[person.botId]?.usage ?? null}
    disabled={busy} remove={() => remove(person.botId)} />)
  const invite = <button type="button" className="small ghost" title={t('meetings.invitePeople')} aria-label={t('meetings.invitePeople')} disabled={busy || !candidates.length || participants.length >= MAX_MEETING_PEOPLE}
    onClick={() => { setError(''); setInvites([]); setSheet('invite') }}><UserPlus size={15} /><span>{t('meetings.invite')}</span></button>
  return <>
    {tools && createPortal(<div className="meeting-toolbar">
        <small className={presenceTone} title={isolate(summary.topic) + ' · ' + presenceText + ' · ' + isolate(number(summary.hopCount) + ' / ' + number(summary.maxAutoHops))}>{presenceText}</small>
        <div className="meeting-actions">
          <button type="button" className="small ghost" onClick={() => {
            setRecordOpen(!showRecord)
            selectTurn(undefined)
          }}>
            {showRecord ? <Presentation size={15} /> : <MessagesSquare size={15} />}
            {showRecord ? t('meetings.live') : t('meetings.record')}
          </button>
          {!showRecord && !archived && invite}
          {!archived && !concluded && <>
            <button type="button" className="small" disabled={busy || (paused && !participants.length)} onClick={toggle}>
              {paused ? <Play size={15} /> : <Pause size={15} />}{paused ? t('meetings.resume') : t('meetings.pause')}
            </button>
            <button type="button" className="small ghost" aria-label={t('meetings.summarize')} title={t('meetings.summarize')} disabled={busy} onClick={conclude}>
              <FileText size={15} /><span>{creatingSummary ? t('meetings.summarizing') : t('meetings.summarize')}</span>
            </button>
          </>}
          {!archived && <button type="button" className="small ghost" title={t('meetings.archive')} aria-label={t('meetings.archive')} disabled={busy}
            onClick={() => { setError(''); setSheet('archive') }}><Archive size={15} /><span>{t('meetings.archive')}</span></button>}
        </div>
      </div>, tools)}
    {showRecord && <div className="meeting-head">
      <div className="section-head"><h2 dir="auto" title={summary.topic}>{summary.title || summary.topic}</h2>
        {!archived && <small>{t('meetings.round')} <bdi dir="ltr">{number(summary.hopCount)} / {number(summary.maxAutoHops)}</bdi></small>}
      </div>
      {!archived && <div className="meeting-seats">
        <div onWheel={e => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += dir === 'rtl' ? -e.deltaY : e.deltaY
        }}>{seats}</div>
        {invite}
      </div>}
    </div>}
    {!showRecord ? <MeetingStage meeting={detail} summary={summary} room={room} participants={participants} names={names}
      selectedId={selectedTurn} select={selectTurn} busy={busy} remove={archived ? undefined : remove}
      speech={msg => <Speech message={msg} names={names}
        parent={msg.replyToId ? messagesById.get(msg.replyToId) : undefined} />} /> :
    <div className="meeting-feed" ref={scroll} aria-label={t('meetings.record')} aria-live="polite"
      onLoadCapture={() => { if (memory.scroll === undefined) bottom() }}
      onScroll={e => {
        const node = e.currentTarget
        const follow = node.scrollHeight - node.clientHeight - node.scrollTop < 28
        memory.scroll = follow ? undefined : node.scrollTop
        if (follow) setUnread(false)
      }}>
      {(detail.agenda || detail.projectIds.length > 0) && <div className="meeting-agenda">
        {detail.agenda && <AgentText text={detail.agenda} />}
        {detail.projectIds.map(pid => <span key={pid} className="iipark-project-chip"><Folder size={15} />{projects.find(p => p.id === pid)?.name ?? pid}</span>)}
      </div>}
      {!detail.messages.length && !detail.conclusion && <div className="iipark-empty">{t('meetings.empty')}</div>}
      <VirtualList
        items={detail.messages}
        scrollRef={scroll}
        estimateHeight={120}
        pinLast
        getKey={msg => msg.id}
        renderItem={msg => {
          if (msg.senderRole === 'system') return <p className="meeting-notice">{displayMeetingNotice(locale, msg)}</p>
          const owner = msg.senderRole === 'boss'
          const parent = msg.replyToId ? messagesById.get(msg.replyToId) : undefined
          const avatar = avatarById.get(msg.senderId)
          return <article className={`meeting-message${owner ? ' is-boss' : ''}`}>
            {!owner && <PixelAvatar avatar={avatar} size={32} />}
            <div><Speech message={msg} parent={parent} names={names} /></div>
          </article>
        }}
      />
      {operation === 'send' && <div className="meeting-typing" role="status">{t('meetings.sending')}</div>}
      {!!thinking.length && !creatingSummary && !archived && <div className="meeting-typing" role="status">
        <span><i /><i /><i /></span>{t('campus.thinking')} · {new Intl.ListFormat(intlLocale).format(thinking.map(name => isolate(name!)))}
      </div>}
      {detail.conclusion && (concluded || archived) && <ConclusionCard memory={memory} key={detail.conclusion.generatedAt} conclusion={detail.conclusion}
        archived={archived} busy={busy} dispatch={items => void run('dispatch', () => store.meetingDispatch(
          id, items.map(i => i.id), items.map(({ id, botId, goal, mounts }) => ({ id, botId, goal: goal.trim(), mounts }))
        ))} />}
      {Array.from(linkedTasks, taskId => (
        <TaskProgress key={taskId} taskId={taskId} onFollow={(botId, id) => store.visit(botId, id)}
          onUpdate={() => { if (memory.scroll === undefined) bottom() }} />
      ))}
    </div>}
    {showRecord && unread && <button type="button" className="small accent meeting-unread" onClick={bottom}><ArrowDown size={14} />{t('people.newMessages')}</button>}
    {(custom || !archived || readError || (!sheet && error)) && <div className="meeting-controls">
      {readError && <div className="inline-error">{readError}<button onClick={reload}><RefreshCw size={15} />{t('common.retry')}</button></div>}
      {!sheet && error && <div className="inline-error" role="alert">{error}</div>}
      {!archived && concluded && outstanding > 0 && <small className="gold">
        {t('app.dispatch', { value: number(outstanding) })} · {t('meetings.resumeWarning')}
      </small>}
      {custom && <DetailControls detail={detail} selectedTurn={selectedTurn} names={names} busy={busy} changeView={changeView} />}
      {!archived && <Composer memory={memory} meeting={detail} speakerId={speakerId} paused={paused} participants={participants}
        toggle={toggle} conclude={conclude} busy={busy} send={(text, ids, attachments, selection) => {
          bottom()
          selectTurn(undefined)
          return run('send', () => store.meetingSend(id, text, ids, attachments, selection))
        }} />}
    </div>}
    {sheet && !archived && createPortal(<DialogLayer className="iipark-backdrop" onMouseDown={e => {
      if (e.target === e.currentTarget) closeSheet()
    }} onKeyDown={e => {
      if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.preventDefault(); closeSheet() }
    }}>
      <div className={`iipark-dialog meeting-new meeting-${sheet}`} role="dialog" aria-modal="true" aria-label={sheet === 'invite' ? t('meetings.invitePeople') : t('meetings.archive')}>
        <div className="iipark-dialog-head">
          <h2>{sheet === 'invite' ? <><UserPlus size={17} />{t('meetings.invitePeople')}</> : <><Archive size={17} />{t('meetings.archive')}</>}</h2>
          <button disabled={busy} type="button" className="close" onClick={closeSheet} aria-label={t('common.cancel')}><X size={16} /></button>
        </div>
        <div className="iipark-dialog-body">
          {sheet === 'invite' ? <PeoplePicker people={candidates} limit={MAX_MEETING_PEOPLE - participants.length}
            selected={invites} onChange={setInvites} /> : <p>{t('meetings.archivePrompt', { topic: isolate(summary.topic) })}
            {!!outstanding && <strong className="gold"> {t('app.dispatch', { value: number(outstanding) })}</strong>}</p>}
          {error && <div className="inline-error" role="alert">{error}</div>}
        </div>
        <div className="iipark-dialog-foot">
          <button type="button" disabled={busy} onClick={closeSheet}>{t('common.cancel')}</button>
          {sheet === 'invite' ? <button type="button" className="primary" disabled={busy || !invites.length}
            onClick={() => void run('invite', () => store.meetingParticipants(id, { add: invites }))}>
            <UserPlus size={15} />{t('meetings.invite')} ({number(invites.length)})</button> :
            <button type="button" className="danger-btn" disabled={busy}
              onClick={() => void run('archive', () => store.meetingArchive(id))}><Archive size={15} />{t('meetings.confirmArchive')}</button>}
        </div>
      </div>
    </DialogLayer>, document.getElementById('root')!)}
  </>
}
