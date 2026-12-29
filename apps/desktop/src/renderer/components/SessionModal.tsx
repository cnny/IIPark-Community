import { useLanguage } from '../state/i18n.js'
import { actionError, ipcError, readWorkSession, useLocalizedError, useWorkError } from '../state/useLocalizedError.js'
import type { Translate } from '../../shared/i18n.js'
import { WorkspaceHost, WorkspaceButton, ItemFiles, ItemScope } from './WorkspacePanel.js'
import { RobotPortrait } from './editionPeople.js'
import {
  ArrowLeft, ArrowRightLeft, Bot, Check, CircleDot, ChevronRight, ClipboardList, Clock3, FileCheck, GitFork,
  MessageCircleQuestion, MessageSquareText, MessagesSquare, Paperclip, RotateCw, Target, Terminal, Undo2, User, X
} from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { EmployeeFeedback, RobotTraceEntry, RobotTraceResult, TaskDetail } from '../../shared/company.js'
import type { EmployeeWorkItem } from '../../shared/employees.js'
import type { LocalSession } from '../../shared/types.js'
import { engineLabel, PixelAvatar } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { approvalSummary, ROBOT_STATE, STATE_TEXT, stateToneClass, useTaskDetail } from '../state/taskDetail.js'
import { DialogLayer } from './DialogLayer.js'
import { TaskBrowserButton } from './TaskBrowser.js'
import { DeliveryButton } from './DeliveryButton.js'
import { VirtualList } from './VirtualList.js'
import {
  clockTime, hasWorkContent, ItemState, itemTime, SessionProgress, traceErrorText, TurnDiff,
  WorkBlocks, WorkMessage, workNoticeText, WorkPlan
} from './WorkTrace.js'
import { AgentText, Reference } from './AgentText.js'
import { ChatImages } from './ChatComposer.js'
import '../styles/workflow.css'

export interface SessionModalProps {
  sessionId: string
  taskId: string
  workItemId?: string
  initialRobotId?: string
  fromAudience: boolean
  employeeName?: string
  taskTitle?: string
  onOpenChat?: (botId: string) => void
  onOpenAudience: (requestId: string) => void
  onClose: () => void
}

function FeedbackRow({ entry, botId, reload }: { entry: EmployeeFeedback; botId: string; reload: () => void }) {
  const { t, intlLocale } = useLanguage()
  const store = useIIParkStore()
  const [undoing, setUndoing] = useState(false)
  const [error, setError] = useLocalizedError()
  const label = entry.type === 'praise' ? t('people.praise') : t('people.criticism')
  const undo = async () => {
    setUndoing(true)
    setError('')
    try {
      await store.command({ action: 'undo_feedback', botId, sourceId: entry.sourceId })
      reload()
    } catch (err) {
      setError(err == null ? tr => tr('people.undo') + ' · ' + tr('common.failed') : ipcError(err))
      setUndoing(false)
    }
  }
  return <div className="work-event work-feedback">
    <time dateTime={entry.at} title={new Date(entry.at).toLocaleString(intlLocale)}>{clockTime(entry.at)}</time>
    <div>
      <strong>{entry.delivery ? t('work.version', { n: entry.delivery.toLocaleString(intlLocale) }) : t('app.chat')} · {label}</strong>
      <p dir="auto">{entry.reason}</p>
      {error && <div className="work-warning" role="alert">{error}</div>}
    </div>
    <button type="button" className="small ghost" disabled={undoing} title={t('work.undoHint')}
      onClick={undo}><Undo2 size={15} />{undoing ? t('people.processing') : t('people.undo') + ' · ' + label}</button>
  </div>
}

export function attachmentLabel(filePath: string): string {
  const parts = filePath.split(/[\\/]+/).filter(Boolean)
  return parts.at(-1) || filePath
}

export function WorkItemMeta({ item }: { item: EmployeeWorkItem }) {
  const { t, intlLocale } = useLanguage()
  const showMeta = item.assignedTo === 'owner' || Boolean(item.reassignedFrom)
  const attachments = item.attachments ?? []
  if (!showMeta && !attachments.length) return null
  return <>
    {showMeta && <div className="work-item-meta">
      {item.assignedTo === 'owner' && <span className="work-owner-badge"><User size={13} />{t('work.you')}</span>}
      {item.reassignedFrom && <span className="work-reassigned">
        <ArrowRightLeft size={13} />
        {item.reassignedFrom.botName || item.reassignedFrom.botId}
        {' · '}
        <time dateTime={item.reassignedFrom.at}>{itemTime(item.reassignedFrom.at)}</time>
        {item.reassignedFrom.note ? ' · ' + item.reassignedFrom.note : ''}
      </span>}
    </div>}
    {!!attachments.length && <div className="work-attachments">
      <small><Paperclip size={13} />{t('workspace.files')} · {attachments.length.toLocaleString(intlLocale)}</small>
      <ul>
        {attachments.map(filePath => <li key={filePath}><code title={filePath}>{attachmentLabel(filePath)}</code></li>)}
      </ul>
    </div>}
  </>
}

function Overview({ detail, focus, robots, select, reload, onOpenAudience }: {
  detail: TaskDetail
  focus?: EmployeeWorkItem
  robots: RobotTraceEntry[]
  select: (id: string) => void
  reload: () => void
  onOpenAudience: (id: string) => void
}) {
  const { t, locale, intlLocale } = useLanguage()
  const { summary, feedback = [] } = detail
  const statusText = workNoticeText(locale, detail.statusNotice) ?? detail.statusText
  const workItems = focus ? [focus] : detail.workItems ?? []
  const queue = useIIParkState(s => s.hud?.queue)
  const feedbackRow = (entry: EmployeeFeedback) =>
    <FeedbackRow key={entry.sourceId} entry={entry} botId={summary.botId} reload={reload} />
  const interrupted = summary.state === 'interrupted'
  const assignments = robots.filter(r => !r.workerRobotId)
  const completed = assignments.filter(r => r.state === 'done').length
  return <>
    {!focus && <>
      <div className="work-heading">
        <h3><ClipboardList size={17} />{t('work.followLog')}</h3>
        <time dateTime={summary.updatedAt}>{t('providers.updated')} · {clockTime(summary.updatedAt)}</time>
      </div>
      {statusText && (interrupted || !workItems.length) &&
        <div className={interrupted ? 'work-warning' : 'work-status'}><AgentText text={statusText} /></div>}
      {(detail.goal || !!detail.attachments?.length) && <details className="work-goal">
        <summary><ChevronRight size={14} /><Target size={15} />{t('people.goal')}<AgentText inline text={detail.goal} /></summary>
        <ChatImages attachments={detail.attachments} />
        <AgentText text={detail.goal} />
      </details>}
      {feedback.filter(entry => !workItems.some(item => item.id === entry.targetId)).map(feedbackRow)}
    </>}
    {workItems.map(item => {
      const workers = robots.filter(r => r.sessionId && item.workerIds.includes(r.sessionId))
      const history = item.comments.filter((comment, i) =>
        i !== item.comments.length - 1 || comment.author !== 'bot' || comment.text !== item.note || !!comment.attachments?.length)
      return <ItemScope key={item.id} sessionId={summary.sessionId} itemId={item.id}><article className="work-item">
        {focus ? <div className="work-heading">
          <h3><Target size={16} />{t('chat.standard')}</h3>
          {item.status === 'done' && item.delivery
            ? <time dateTime={item.delivery.at}>{t('common.delivered')} · {itemTime(item.delivery.at)}</time>
            : <time dateTime={item.updatedAt}>{t('providers.updated')} · {itemTime(item.updatedAt)}</time>}
        </div> : <div className="work-heading">
          <h3><AgentText inline text={item.title} /></h3>
          <ItemState item={item} />
        </div>}
        <div className="work-criteria">{!focus && t('chat.standard') + ' · '}<AgentText inline text={item.doneMeans} /></div>
        <WorkItemMeta item={item} />
        {focus && item.note && <h3 className="work-report-title">
          <FileCheck size={16} />{item.status === 'done' ? t('work.result') : t('work.latest')}
        </h3>}
        {item.note && <AgentText text={item.note} sessionId={summary.sessionId} />}
        {item.wakeAt && <small>{t('work.nextFollow')} · <time dateTime={item.wakeAt}>{new Date(item.wakeAt).toLocaleString(intlLocale)}</time></small>}
        {item.questions.map(q => {
          const request = queue?.find(entry => entry.workItemId === item.id && entry.promptId === q.questionId &&
            (entry.chatSessionId ?? entry.sessionId) === summary.sessionId)
          return <div key={q.questionId} className="work-question">
            <MessageCircleQuestion size={16} />
            <AgentText inline text={approvalSummary(q, locale)} />
            {request && <button type="button" className="small gold-btn" onClick={() => onOpenAudience(request.id)}>
              <MessagesSquare size={15} />{t('chat.audience')}
            </button>}
          </div>
        })}
        {item.links.map(url => <div className="agent-text" key={url}><Reference href={url}>{url}</Reference></div>)}
        {summary.sessionId && <ItemFiles sessionId={summary.sessionId} workItemId={item.id} version={item.version} />}
        {!focus && !!workers.length && <div className="work-children">
          {workers.map(worker => <button key={worker.robotId} className="small" type="button" onClick={() => select(worker.robotId)}>
            <RobotPortrait id={worker.robotId} source={worker.source} fallback={<Bot size={16} />} /><AgentText inline text={worker.title} /><ChevronRight size={13} />
          </button>)}
        </div>}
        {item.status === 'done' && <div className="work-archive">
          <small>{item.archivedAt ? t('people.archived') + ' · ' + itemTime(item.archivedAt)
            : item.acceptedAt ? t('common.done') + ' · ' + itemTime(item.acceptedAt) : t('work.acceptHint')}</small>
          <DeliveryButton key={item.version} sessionId={summary.sessionId} item={item} reload={reload} />
        </div>}
        {feedback.filter(entry => entry.targetId === item.id).map(feedbackRow)}
        {!!history.length && <details>
          <summary><ChevronRight size={14} />{t('work.followLog')} · {history.length.toLocaleString(intlLocale)}</summary>
          {history.map((comment, i) => <div key={i} className="work-event">
            <time dateTime={comment.at} title={new Date(comment.at).toLocaleString(intlLocale)}>{focus ? itemTime(comment.at) : clockTime(comment.at)}</time>
            <div>
              <strong>{comment.author === 'owner' ? t('work.you') : t('providers.employee')}</strong>
              {comment.text && <AgentText text={comment.text} sessionId={summary.sessionId} />}
              {!!comment.attachments?.length && <div className="work-comment-attachments">
                {comment.attachments.map(filePath => <code key={filePath} title={filePath}>{attachmentLabel(filePath)}</code>)}
              </div>}
            </div>
          </div>)}
        </details>}
      </article></ItemScope>
    })}
    {assignments.length > 0 && <div className="work-activity">
      <div className="work-heading"><h3><GitFork size={17} />{t('people.assignment')} · {t('work.latest')}</h3><small>{t('common.done')} · <bdi dir="ltr">{completed.toLocaleString(intlLocale)} / {assignments.length.toLocaleString(intlLocale)}</bdi></small></div>
      {assignments.map(r => {
        const text = r.report || r.latestProgress
        return <button type="button" key={r.robotId} onClick={() => select(r.robotId)}>
          <span className={`work-state is-${r.state}`}>{ROBOT_STATE[r.state]}</span>
          <span><strong><AgentText inline text={r.title} /></strong>
            {text && <span className="work-snippet"><AgentText inline text={text} /></span>}
          </span>
          <ChevronRight size={15} />
        </button>
      })}
    </div>}
  </>
}

function Timeline({ detail, scrollRef }: { detail: TaskDetail; scrollRef: RefObject<HTMLDivElement | null> }) {
  const { t, intlLocale } = useLanguage()
  const entries = useMemo(() => {
    const mapped = detail.timeline.map((item, idx) => ({
      at: item.at,
      ts: Date.parse(item.at),
      idx,
      text: item.text,
      state: item.state,
      label: item.state ? STATE_TEXT[item.state] : t('people.record')
    }))
    mapped.reverse()
    mapped.sort((a, b) => b.ts - a.ts)
    return mapped
  }, [detail.timeline, t])
  return <>
    <h3><Clock3 size={17} />{t('work.timeline')}</h3>
    <VirtualList
      items={entries}
      scrollRef={scrollRef}
      estimateHeight={64}
      getKey={(entry, index) => `${entry.at}:${entry.idx}:${index}`}
      renderItem={entry => (
        <div className="work-event">
          <time dateTime={entry.at} title={new Date(entry.at).toLocaleString(intlLocale)}>{clockTime(entry.at)}</time>
          <div>
            <strong className={entry.state && stateToneClass(entry.state)}>{entry.label}</strong>
            {entry.text.length > 240 ? <details>
              <summary><ChevronRight size={14} /><AgentText inline text={entry.text} /></summary>
              <AgentText text={entry.text} />
            </details> : <AgentText text={entry.text} />}
          </div>
        </div>
      )}
    />
  </>
}

function executionLabel(t: Translate, { agentType, modelId }: Pick<RobotTraceEntry, 'agentType' | 'modelId'>) {
  return [agentType && engineLabel(agentType), modelId === null ? t('providers.defaultModel') : modelId].filter(Boolean).join(' · ')
}

function Assignment({ robot, trace, robots, select }: {
  robot: RobotTraceEntry
  trace: RobotTraceResult | null
  robots: RobotTraceEntry[]
  select: (id: string) => void
}) {
  const { t, locale } = useLanguage()
  const error = traceErrorText(locale, trace)
  const parent = robots.find(r => r.robotId === robot.workerRobotId)
  const children = robots.filter(r => r.workerRobotId === robot.robotId)
  return <>
    {parent && <button className="work-parent" onClick={() => select(parent.robotId)}><ArrowLeft size={15} />{t('people.assignment')} · <AgentText inline text={parent.title} /></button>}
    <div className="work-heading">
      <h3><RobotPortrait id={robot.robotId} source={robot.source} fallback={<Bot size={17} />} /><AgentText inline text={robot.title} /></h3><span className={`work-state is-${robot.state}`}>{ROBOT_STATE[robot.state]}</span>
    </div>
    {robot.sessionTitle && robot.sessionTitle !== robot.title && <strong>{robot.sessionTitle}</strong>}
    <small>{[executionLabel(t, trace?.agentType ? trace : robot), robot.readOnly ? t('workspace.readOnly') : null, robot.branch, parent && t('main.subagent')].filter(Boolean).join(' · ')}</small>
    {children.length > 0 && <div className="work-children">
      <small>{t('main.subagent')}</small>
      {children.map(r => <button key={r.robotId} type="button" className="small" onClick={() => select(r.robotId)}>
        <RobotPortrait id={r.robotId} source={r.source} fallback={<Bot size={16} />} /><AgentText inline text={r.title} /> <span className={`work-state is-${r.state}`}>{ROBOT_STATE[r.state]}</span> <ChevronRight size={13} />
      </button>)}
    </div>}
    {trace ? <>
      {error && <p className="work-warning">{error}</p>}
      {trace.instruction && <div className="work-instruction"><strong>{t('work.instructions')}</strong><AgentText text={trace.instruction} /></div>}
      <WorkPlan steps={trace.planSteps} explanation={trace.planExplanation} />
      <WorkBlocks blocks={trace.blocks} sessionId={trace.sessionId} />
      <TurnDiff diff={trace.turnDiff} />
      {trace.report && (robot.state === 'failed' || !trace.blocks.some(b => b.type === 'text' && !b.commentary && !b.plan)) &&
        <><h3><FileCheck size={17} />{t('work.assignmentReport')}</h3><AgentText text={trace.report} sessionId={trace.sessionId} /></>}
      {!trace.blocks.length && !trace.report && !error && !trace.turnDiff && !trace.planSteps?.length && !trace.planExplanation && <p>{t('work.execution')} · {t('common.waiting')}</p>}
    </> : <p>{t('people.assignment')} · {t('common.loading')}</p>}
  </>
}

const pages = [
  { id: 'overview', label: 'work.followLog', icon: ClipboardList },
  { id: 'timeline', label: 'work.timeline', icon: Clock3 },
  { id: 'session', label: 'work.execution', icon: Terminal }
]

const sessionStates = { running: 'main.running', waiting_approval: 'common.pending', error: 'common.failed', idle: 'common.idle' }
const sessionTones = {
  running: 'session-running', waiting_approval: 'session-attention', error: 'session-error', idle: 'session-muted'
}

function matchesWorkSession(value: LocalSession | null, id: string, spaceKey: string, botId?: string): value is LocalSession {
  return !!value && value.id === id && value.spaceKey === spaceKey && !!botId && value.employeeChatBotId === botId
}

export function SessionModal({
  sessionId, taskId, workItemId, initialRobotId, employeeName, taskTitle, fromAudience, onClose, onOpenAudience, onOpenChat
}: SessionModalProps) {
  const { t, intlLocale } = useLanguage()
  const store = useIIParkStore()
  const task = useIIParkState(s => s.hud?.tasks.find(t => t.taskId === taskId) ?? s.hud?.recentCompleted.find(t => t.taskId === taskId))
  const { detail, detailError, reloadDetail } = useTaskDetail(taskId, task?.botId ?? '')
  const targetBotId = detail?.summary.botId ?? task?.botId
  const member = useIIParkState(s => targetBotId ? s.hud?.roster.find(m => m.botId === targetBotId) : undefined)
  const name = member?.name || employeeName || t('providers.employee')
  const summary = detail?.summary ?? task
  const sessionKey = summary?.sessionId ?? sessionId
  const [selected, setSelected] = useState<string | undefined>(initialRobotId)
  const focus = workItemId ? detail?.workItems?.find(item => item.id === workItemId) : undefined
  // A chat can contain unrelated assignments. Only the linked worker sessions belong to this item.
  const robots = detail?.robots.filter(r => !workItemId || (r.sessionId && focus?.workerIds.includes(r.sessionId))) ?? []
  const assignments = robots.filter(r => !r.workerRobotId)
  const robot = robots.find(r => r.robotId === selected)
  const tabs = workItemId ? pages.slice(0, 1) : pages
  const page = robot?.robotId ?? (tabs.some(p => p.id === selected) ? selected : 'overview')
  const [snapshot, setSession] = useState<LocalSession | null>(null)
  const [trace, setTrace] = useState<RobotTraceResult | null>(null)
  const [readError, setReadError] = useLocalizedError()
  const stream = useRef<HTMLDivElement>(null)
  const sticky = useRef(true)
  const queued = useIIParkState(s => s.hud?.queue.find(q => (q.chatSessionId ?? q.sessionId) === sessionKey &&
    (!workItemId || (q.workItemId === workItemId && !q.prompt))))
  const isSession = page === 'session'
  const robotId = robot?.robotId
  // Subscribe before the first read, but never render a previous owner's snapshot.
  const session = isSession && matchesWorkSession(snapshot, sessionKey, store.spaceKey, summary?.botId) ? snapshot : null
  const sessionError = useWorkError(session, isSession ? sessionKey : undefined)

  const refreshReader = useRef<() => void>(null)
  useEffect(() => {
    setSession(null)
    setTrace(null)
    setReadError('')
    if (!isSession && !robotId) return
    let closed = false
    let pending = false
    let dirty = false
    const read = async () => {
      if (pending) { dirty = true; return }
      pending = true
      try {
        if (robotId) {
          const result = await store.robotTrace(taskId, robotId)
          if (!closed) setTrace(result)
        } else {
          const result = await readWorkSession(sessionKey)
          if (!matchesWorkSession(result, sessionKey, store.spaceKey, summary?.botId)) {
            throw actionError(tr => tr('work.execution') + ' · ' + tr('common.unavailable'))
          }
          if (!closed) setSession(result)
        }
        if (!closed) setReadError('')
      } catch (err) {
        if (!closed) setReadError(err == null ? tr => tr('people.record') + ' · ' + tr('people.readFailed') : ipcError(err))
      } finally {
        pending = false
        if (dirty && !closed) { dirty = false; void read() }
      }
    }
    refreshReader.current = read
    return () => { closed = true; refreshReader.current = null }
  }, [store, taskId, sessionKey, summary?.botId, robotId, isSession])

  // Completed branches are immutable. Live events from other branches need not re-read them.
  const revision = robot && (robot.state === 'done' || robot.state === 'failed') ? robot.state : detail
  useEffect(() => { if (revision) refreshReader.current?.() }, [revision, page, sessionKey])
  useLayoutEffect(() => {
    sticky.current = true
    if (stream.current) stream.current.scrollTop = 0
  }, [page])
  useLayoutEffect(() => {
    const el = stream.current
    if (el && isSession && sticky.current) el.scrollTop = el.scrollHeight
  }, [session, isSession])

  return <DialogLayer className="iipark-backdrop" onClick={e => { if (e.target === e.currentTarget) onClose() }}>
    <WorkspaceHost scope={{ sessionId: sessionKey, robotId: robot?.robotId, workItemId }}>
    <section className="iipark-dialog workflow" role="dialog" aria-modal="true"
      data-item={workItemId} aria-label={workItemId ? t('work.details') : t('people.record')}>
      <div className="work-head">
        {member && <PixelAvatar avatar={member.avatar} size={40} ariaLabel={name} />}
        <div className="work-identity">
          <h2 dir="auto">{workItemId ? focus?.title || taskTitle || t('work.details') : detail?.sessionTitle || taskTitle || summary?.title || t('people.record')}</h2>
          <div>{name}
            {focus ? <ItemState item={focus} /> : !workItemId && summary &&
              <span className={stateToneClass(summary.state)}>{STATE_TEXT[summary.state]}</span>}
          </div>
        </div>
        <WorkspaceButton />
        {(!workItemId || robot?.sessionId) && <TaskBrowserButton taskId={taskId} sessionId={robot?.sessionId} />}
        {summary && onOpenChat && <button type="button" className="small accent" onClick={() => onOpenChat(summary.botId)}>
          <MessageSquareText size={15} />{t('work.employeeChat')}
        </button>}
        {fromAudience
          ? <button type="button" className="small gold-btn" onClick={onClose}><ArrowLeft size={15} />{t('main.back')} · {t('chat.audience')}</button>
          : queued && <button type="button" className="small gold-btn" onClick={() => onOpenAudience(queued.id)}><MessagesSquare size={15} />{t('chat.audience')}</button>}
        <button className="close" aria-label={t('common.close') + ' · ' + t('people.record')} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="work-layout">
        {(!workItemId || !!assignments.length) && <nav className="work-nav" aria-label={t('people.record')}>
          {tabs.map(item => <button key={item.id} aria-current={page === item.id ? 'page' : undefined}
            onClick={() => setSelected(item.id)}>
            <item.icon size={16} />{t(item.label)}
          </button>)}
          {detail && assignments.length > 0 && <>
            <h3><GitFork size={15} />{t('people.assignment')} <span>{assignments.length.toLocaleString(intlLocale)}</span></h3>
            {assignments.map(r => {
              const childCount = robots.filter(child => child.workerRobotId === r.robotId).length
              const metadata = [executionLabel(t, r), childCount > 0 && t('campus.subagents') + ' · ' + childCount.toLocaleString(intlLocale)].filter(Boolean).join(' · ')
              return <button key={r.robotId} className="work-nav-robot"
              aria-current={r.robotId === (robot?.workerRobotId ?? robotId) ? 'page' : undefined}
              onClick={() => setSelected(r.robotId)}>
              <span className={`work-state is-${r.state}`} aria-label={ROBOT_STATE[r.state]}>
                {r.state === 'done' ? <Check size={14} /> : <CircleDot size={13} />}
              </span>
              <span><AgentText inline text={r.title} /><small>
                <span className={`work-state is-${r.state}`}>{ROBOT_STATE[r.state]}</span>
                {metadata && ' · ' + metadata}
              </small></span>
            </button>
            })}
          </>}
        </nav>}
        <div className="work-panel">
          {(detailError || readError) && <div className="work-warning" role="alert">
            {detailError || readError}
            <button className="small" onClick={() => detailError ? reloadDetail() : refreshReader.current?.()}><RotateCw size={15} />{t('common.retry')}</button>
          </div>}
          <div className="work-content" ref={stream} tabIndex={0}
            onScroll={e => {
              const el = e.currentTarget
              sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
            }}>
            {!detail ? !detailError && <p>{t('people.record')} · {t('common.loading')}</p> :
              workItemId && !focus ? <p role="status">{t('work.missing')}</p> :
              robot ? <Assignment key={robot.robotId} robot={robot} robots={robots} select={setSelected} trace={trace?.robotId === robot.robotId ? trace : null} /> :
              page === 'overview' ? <Overview detail={detail} focus={focus} robots={robots} select={setSelected}
                reload={reloadDetail} onOpenAudience={onOpenAudience} /> :
              page === 'timeline' ? <Timeline detail={detail} scrollRef={stream} /> :
              session ? <>
                <div className="work-heading"><h3><Terminal size={17} />{t('work.execution')}</h3>
                  <small>{[session.agentType ? engineLabel(session.agentType) : t('work.agent'), session.modelId, session.worktreeBranch].filter(Boolean).join(' · ')} · <span
                    className={sessionTones[session.status]}>{t(sessionStates[session.status])}</span></small>
                </div>
                <SessionProgress session={session} />
                {!session.messages.some(hasWorkContent) && <p>{t('work.execution')} · {t('people.empty')}</p>}
                <VirtualList
                  items={session.messages.filter(hasWorkContent)}
                  scrollRef={stream}
                  estimateHeight={120}
                  pinLast
                  getKey={message => message.id}
                  renderItem={message => <WorkMessage sessionId={session.id} chatId={taskId}
                    message={message} employeeName={name} busy={false} />}
                />
                {sessionError && <p className="work-warning">{sessionError}</p>}
              </> : !readError && <p>{t('work.execution')} · {t('common.loading')}</p>}
          </div>
        </div>
      </div>
    </section>
    </WorkspaceHost>
  </DialogLayer>
}
