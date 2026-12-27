import { WorkspaceHost, WorkspaceButton, ItemFiles, ItemScope } from './WorkspacePanel.js'
import { RobotPortrait } from './editionPeople.js'
import {
  ArrowLeft, Bot, Check, CircleDot, ChevronRight, ClipboardList, Clock3, FileCheck, GitFork,
  MessageCircleQuestion, MessageSquareText, MessagesSquare, RotateCw, Target, Terminal, Undo2, X
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EmployeeFeedback, RobotTraceEntry, RobotTraceResult, TaskDetail } from '../../shared/company.js'
import type { EmployeeWorkItem } from '../../shared/employees.js'
import type { LocalSession } from '../../shared/types.js'
import { engineLabel, PixelAvatar } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { ROBOT_STATE, STATE_TEXT, stateToneClass, useTaskDetail } from '../state/taskDetail.js'
import { DialogLayer } from './DialogLayer.js'
import { TaskBrowserButton } from './TaskBrowser.js'
import { DeliveryButton } from './DeliveryButton.js'
import { clockTime, hasWorkContent, ItemState, itemTime, SessionProgress, TurnDiff, WorkBlocks, WorkMessage, WorkPlan } from './WorkTrace.js'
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
  const store = useIIParkStore()
  const [undoing, setUndoing] = useState(false)
  const [error, setError] = useState('')
  const label = entry.type === 'praise' ? '表扬' : '批评'
  const undo = async () => {
    setUndoing(true)
    setError('')
    try {
      await store.command({ action: 'undo_feedback', botId, sourceId: entry.sourceId })
      reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : '撤销失败')
      setUndoing(false)
    }
  }
  return <div className="work-event work-feedback">
    <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>{clockTime(entry.at)}</time>
    <div>
      <strong>{entry.delivery ? `第 ${entry.delivery} 版` : '会话'} · {label}</strong>
      <p>{entry.reason}</p>
      {error && <div className="work-warning" role="alert">{error}</div>}
    </div>
    <button type="button" className="small ghost" disabled={undoing} title="仅撤销本次评价和计数，工作安排保持不变"
      onClick={undo}><Undo2 size={15} />{undoing ? '撤销中…' : `撤销${label}记录`}</button>
  </div>
}

function Overview({ detail, focus, robots, select, reload, onOpenAudience }: {
  detail: TaskDetail
  focus?: EmployeeWorkItem
  robots: RobotTraceEntry[]
  select: (id: string) => void
  reload: () => void
  onOpenAudience: (id: string) => void
}) {
  const { statusText, summary, feedback = [] } = detail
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
        <h3><ClipboardList size={17} />跟进记录</h3>
        <time dateTime={summary.updatedAt}>更新于 {clockTime(summary.updatedAt)}</time>
      </div>
      {statusText && (interrupted || !workItems.length) &&
        <div className={interrupted ? 'work-warning' : 'work-status'}><AgentText text={statusText} /></div>}
      {(detail.goal || !!detail.attachments?.length) && <details className="work-goal">
        <summary><ChevronRight size={14} /><Target size={15} />工作目标<AgentText inline text={detail.goal} /></summary>
        <ChatImages attachments={detail.attachments} />
        <AgentText text={detail.goal} />
      </details>}
      {feedback.filter(entry => !workItems.some(item => item.id === entry.targetId)).map(feedbackRow)}
    </>}
    {workItems.map(item => {
      const workers = robots.filter(r => r.sessionId && item.workerIds.includes(r.sessionId))
      const history = item.comments.filter((comment, i) =>
        i !== item.comments.length - 1 || comment.author !== 'bot' || comment.text !== item.note)
      return <ItemScope key={item.id} sessionId={summary.sessionId} itemId={item.id}><article className="work-item">
        {focus ? <div className="work-heading">
          <h3><Target size={16} />完成标准</h3>
          {item.status === 'done' && item.delivery
            ? <time dateTime={item.delivery.at}>交付于 {itemTime(item.delivery.at)}</time>
            : <time dateTime={item.updatedAt}>更新于 {itemTime(item.updatedAt)}</time>}
        </div> : <div className="work-heading">
          <h3><AgentText inline text={item.title} /></h3>
          <ItemState item={item} />
        </div>}
        <div className="work-criteria">{!focus && '完成标准 · '}<AgentText inline text={item.doneMeans} /></div>
        {focus && item.note && <h3 className="work-report-title">
          <FileCheck size={16} />{item.status === 'done' ? '交付结果' : '最新进展'}
        </h3>}
        {item.note && <AgentText text={item.note} sessionId={summary.sessionId} />}
        {item.wakeAt && <small>下次跟进 · <time dateTime={item.wakeAt}>{new Date(item.wakeAt).toLocaleString()}</time></small>}
        {item.questions.map(q => {
          const request = queue?.find(entry => entry.workItemId === item.id && entry.promptId === q.questionId &&
            (entry.chatSessionId ?? entry.sessionId) === summary.sessionId)
          return <div key={q.questionId} className="work-question">
            <MessageCircleQuestion size={16} />
            <AgentText inline text={q.question} />
            {request && <button type="button" className="small gold-btn" onClick={() => onOpenAudience(request.id)}>
              <MessagesSquare size={15} />前往接见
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
          <small>{item.archivedAt ? '归档于 ' + itemTime(item.archivedAt)
            : item.acceptedAt ? '完成于 ' + itemTime(item.acceptedAt) : '收下后，任务会移至「已完成」。'}</small>
          <DeliveryButton key={item.version} sessionId={summary.sessionId} item={item} reload={reload} />
        </div>}
        {feedback.filter(entry => entry.targetId === item.id).map(feedbackRow)}
        {!!history.length && <details>
          <summary><ChevronRight size={14} />跟进记录 · {history.length}</summary>
          {history.map((comment, i) => <div key={i} className="work-event">
            <time dateTime={comment.at} title={new Date(comment.at).toLocaleString()}>{focus ? itemTime(comment.at) : clockTime(comment.at)}</time>
            <div><strong>{comment.author === 'owner' ? '你' : '员工'}</strong><AgentText text={comment.text} sessionId={summary.sessionId} /></div>
          </div>)}
        </details>}
      </article></ItemScope>
    })}
    {assignments.length > 0 && <div className="work-activity">
      <div className="work-heading"><h3><GitFork size={17} />分工进展</h3><small>{completed} / {assignments.length} 已完成</small></div>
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

function Timeline({ detail }: { detail: TaskDetail }) {
  const entries = detail.timeline.map(item => ({
    at: item.at, text: item.text, state: item.state, label: item.state ? STATE_TEXT[item.state] : '工作记录'
  })).reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  return <>
    <h3><Clock3 size={17} />进展时间线</h3>
    {entries.map((entry, index) => <div className="work-event" key={entry.at + index}>
      <time dateTime={entry.at} title={new Date(entry.at).toLocaleString()}>{clockTime(entry.at)}</time>
      <div>
        <strong className={entry.state && stateToneClass(entry.state)}>{entry.label}</strong>
        {entry.text.length > 240 ? <details>
          <summary><ChevronRight size={14} /><AgentText inline text={entry.text} /></summary>
          <AgentText text={entry.text} />
        </details> : <AgentText text={entry.text} />}
      </div>
    </div>)}
  </>
}

function executionLabel({ agentType, modelId }: Pick<RobotTraceEntry, 'agentType' | 'modelId'>) {
  return [agentType && engineLabel(agentType), modelId === null ? '默认模型' : modelId].filter(Boolean).join(' · ')
}

function Assignment({ robot, trace, robots, select }: {
  robot: RobotTraceEntry
  trace: RobotTraceResult | null
  robots: RobotTraceEntry[]
  select: (id: string) => void
}) {
  const parent = robots.find(r => r.robotId === robot.workerRobotId)
  const children = robots.filter(r => r.workerRobotId === robot.robotId)
  return <>
    {parent && <button className="work-parent" onClick={() => select(parent.robotId)}><ArrowLeft size={15} />返回分工 · <AgentText inline text={parent.title} /></button>}
    <div className="work-heading">
      <h3><RobotPortrait id={robot.robotId} source={robot.source} fallback={<Bot size={17} />} /><AgentText inline text={robot.title} /></h3><span className={`work-state is-${robot.state}`}>{ROBOT_STATE[robot.state]}</span>
    </div>
    {robot.sessionTitle && robot.sessionTitle !== robot.title && <strong>{robot.sessionTitle}</strong>}
    <small>{[executionLabel(trace?.agentType ? trace : robot), robot.readOnly ? '只读执行' : null, robot.branch, parent && '子代理'].filter(Boolean).join(' · ')}</small>
    {children.length > 0 && <div className="work-children">
      <small>子代理</small>
      {children.map(r => <button key={r.robotId} type="button" className="small" onClick={() => select(r.robotId)}>
        <RobotPortrait id={r.robotId} source={r.source} fallback={<Bot size={16} />} /><AgentText inline text={r.title} /> <span className={`work-state is-${r.state}`}>{ROBOT_STATE[r.state]}</span> <ChevronRight size={13} />
      </button>)}
    </div>}
    {trace ? <>
      {trace.error && <p className="work-warning">{trace.error}</p>}
      {trace.instruction && <div className="work-instruction"><strong>分工要求</strong><AgentText text={trace.instruction} /></div>}
      <WorkPlan steps={trace.planSteps} explanation={trace.planExplanation} />
      <WorkBlocks blocks={trace.blocks} sessionId={trace.sessionId} />
      <TurnDiff diff={trace.turnDiff} />
      {trace.report && (robot.state === 'failed' || !trace.blocks.some(b => b.type === 'text' && !b.commentary && !b.plan)) &&
        <><h3><FileCheck size={17} />分工报告</h3><AgentText text={trace.report} sessionId={trace.sessionId} /></>}
      {!trace.blocks.length && !trace.report && !trace.error && !trace.turnDiff && !trace.planSteps?.length && !trace.planExplanation && <p>等待执行记录…</p>}
    </> : <p>正在读取分工记录…</p>}
  </>
}

const pages = [
  { id: 'overview', label: '跟进记录', icon: ClipboardList },
  { id: 'timeline', label: '进展时间线', icon: Clock3 },
  { id: 'session', label: '执行记录', icon: Terminal }
]

const sessionStates = { running: '执行中', waiting_approval: '待确认', error: '出错', idle: '空闲' }
const sessionTones = {
  running: 'session-running', waiting_approval: 'session-attention', error: 'session-error', idle: 'session-muted'
}

export function SessionModal({
  sessionId, taskId, workItemId, initialRobotId, employeeName, taskTitle, fromAudience, onClose, onOpenAudience, onOpenChat
}: SessionModalProps) {
  const store = useIIParkStore()
  const hud = useIIParkState(s => s.hud)
  const task = hud?.tasks.find(t => t.taskId === taskId) ?? hud?.recentCompleted.find(t => t.taskId === taskId)
  const { detail, detailError, reloadDetail } = useTaskDetail(taskId, task?.botId ?? '')
  const member = hud?.roster.find(m => m.botId === (detail?.summary.botId ?? task?.botId))
  const name = member?.name || employeeName || '员工'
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
  const [session, setSession] = useState<LocalSession | null>(null)
  const [trace, setTrace] = useState<RobotTraceResult | null>(null)
  const [readError, setReadError] = useState('')
  const stream = useRef<HTMLDivElement>(null)
  const sticky = useRef(true)
  const queued = hud?.queue.find(q => (q.chatSessionId ?? q.sessionId) === sessionKey &&
    (!workItemId || (q.workItemId === workItemId && !q.prompt)))
  const isSession = page === 'session'
  const robotId = robot?.robotId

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
          const result = await window.iipark.sessions.get(sessionKey)
          if (!result || result.spaceKey !== store.spaceKey || result.id !== sessionKey || !result.employeeChatBotId || result.employeeChatBotId !== summary?.botId) {
            throw new Error('该事项的执行记录不可用')
          }
          if (!closed) setSession(result)
        }
        if (!closed) setReadError('')
      } catch (err) {
        if (!closed) setReadError(err instanceof Error ? err.message : '读取工作记录失败')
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
      data-item={workItemId} aria-label={workItemId ? '任务详情' : '工作记录'}>
      <div className="work-head">
        {member && <PixelAvatar avatar={member.avatar} size={40} ariaLabel={name} />}
        <div className="work-identity">
          <h2>{workItemId ? focus?.title || taskTitle || '任务详情' : detail?.sessionTitle || taskTitle || summary?.title || '工作记录'}</h2>
          <div>{name}
            {focus ? <ItemState item={focus} /> : !workItemId && summary &&
              <span className={stateToneClass(summary.state)}>{STATE_TEXT[summary.state]}</span>}
          </div>
        </div>
        <WorkspaceButton />
        {(!workItemId || robot?.sessionId) && <TaskBrowserButton taskId={taskId} sessionId={robot?.sessionId} />}
        {summary && onOpenChat && <button type="button" className="small accent" onClick={() => onOpenChat(summary.botId)}>
          <MessageSquareText size={15} />员工会话
        </button>}
        {fromAudience
          ? <button type="button" className="small gold-btn" onClick={onClose}><ArrowLeft size={15} />返回接见</button>
          : queued && <button type="button" className="small gold-btn" onClick={() => onOpenAudience(queued.id)}><MessagesSquare size={15} />前往接见</button>}
        <button className="close" aria-label="关闭工作记录" onClick={onClose}><X size={16} /></button>
      </div>
      <div className="work-layout">
        {(!workItemId || !!assignments.length) && <nav className="work-nav" aria-label="工作记录">
          {tabs.map(item => <button key={item.id} aria-current={page === item.id ? 'page' : undefined}
            onClick={() => setSelected(item.id)}>
            <item.icon size={16} />{item.label}
          </button>)}
          {detail && assignments.length > 0 && <>
            <h3><GitFork size={15} />执行分工 <span>{assignments.length}</span></h3>
            {assignments.map(r => {
              const childCount = robots.filter(child => child.workerRobotId === r.robotId).length
              const metadata = [executionLabel(r), childCount > 0 && `${childCount} 个子代理`].filter(Boolean).join(' · ')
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
            <button className="small" onClick={() => detailError ? reloadDetail() : refreshReader.current?.()}><RotateCw size={15} />重试</button>
          </div>}
          <div className="work-content" ref={stream} tabIndex={0}
            onScroll={e => {
              const el = e.currentTarget
              sticky.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
            }}>
            {!detail ? !detailError && <p>正在读取工作记录…</p> :
              workItemId && !focus ? <p role="status">当前会话中没有这项任务。</p> :
              robot ? <Assignment key={robot.robotId} robot={robot} robots={robots} select={setSelected} trace={trace?.robotId === robot.robotId ? trace : null} /> :
              page === 'overview' ? <Overview detail={detail} focus={focus} robots={robots} select={setSelected}
                reload={reloadDetail} onOpenAudience={onOpenAudience} /> :
              page === 'timeline' ? <Timeline detail={detail} /> :
              session?.id === sessionKey ? <>
                <div className="work-heading"><h3><Terminal size={17} />执行记录</h3>
                  <small>{[engineLabel(session.agentType), session.modelId, session.worktreeBranch].filter(Boolean).join(' · ')} · <span
                    className={sessionTones[session.status]}>{sessionStates[session.status]}</span></small>
                </div>
                <SessionProgress session={session} />
                {!session.messages.some(hasWorkContent) && <p>暂无执行记录。</p>}
                {session.messages.filter(hasWorkContent).map(message => <WorkMessage sessionId={session.id} key={message.id} message={message} employeeName={name} busy={false} />)}
                {session.lastError && <p className="work-warning">{session.lastError}</p>}
              </> : !readError && <p>正在读取执行记录…</p>}
          </div>
        </div>
      </div>
    </section>
    </WorkspaceHost>
  </DialogLayer>
}
