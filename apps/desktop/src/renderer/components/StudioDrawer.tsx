import type { Translate } from '../../shared/i18n.js'
import { profileAction } from './editionPeople.js'
import { workNoticeText } from './WorkTrace.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import { EmployeeDefaults } from './EmployeeDefaults.js'
import {
  ArrowUpRight, CheckCircle2, ChevronRight, CircleDot, GitFork, House, MessagesSquare,
  NotebookText, Plus, RotateCw, UserMinus, X
} from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { RobotTraceEntry, RobotTraceResult, RosterEntry } from '../../shared/company.js'
import { engineLabel, PixelAvatar, IIParkIcon } from '../campus/pixels.js'
import { AgentText } from './AgentText.js'
import { PersonSignal } from './PersonSignal.js'
import { employeeActivity } from '../state/employeeSession.js'
import { DialogLayer } from './DialogLayer.js'
import '../styles/audience-messages.css'
import { useHudSlice, useIIParkStore } from '../state/store.js'
import { ROBOT_STATE, STATE_TEXT, stateToneClass, useTaskDetail } from '../state/taskDetail.js'
import {
  changeConversation,
  conversationTime,
  EmployeeConversationList,
  pendingConversationStatus,
  useEmployeeConversations,
  type EmployeeConversation
} from './EmployeeConversations.js'

export { changeConversation, EmployeeConversationList, useEmployeeConversations, type EmployeeConversation }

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
  const allMeetings = useHudSlice('meetings')
  const tasks = useHudSlice('tasks')
  const recentCompleted = useHudSlice('recentCompleted')
  const queue = useHudSlice('queue')
  const projects = useHudSlice('projects')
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
  const meetings = (allMeetings ?? []).filter(m => !m.archived && m.roomId && m.participantIds.includes(member.botId))
  // A robot always opens its own work, even when it belongs to a side chat.
  const liveTask = home && (tasks?.find(t => t.sessionId === home.sessionId)
    ?? recentCompleted?.find(t => t.sessionId === home.sessionId))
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
  const pending = home && pendingConversationStatus(home, queue ?? [])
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
                <IIParkIcon name="folder" />{projects?.find(p => p.id === m.projectId)?.name ?? m.projectId} · {m.access === 'write' ? t('people.write') : t('people.read')}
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
