import { useLanguage } from '../state/i18n.js'
import { displayToolTitle } from '../../shared/main-display.js'
import { ChevronRight } from 'lucide-react'
import { useLayoutEffect, useState } from 'react'
import { useIIParkState } from '../state/store.js'
import { createTimeFormatter } from '../state/logic.js'
import { STATE_TEXT, stateToneClass, useTaskDetail } from '../state/taskDetail.js'
import { AgentText } from './AgentText.js'
import { workNoticeText } from './WorkTrace.js'

const time = createTimeFormatter({
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
})

/** An update belongs to the recorded dispatch, even if the employee has since started other work. */
export function TaskProgress({ taskId, onFollow, onUpdate }: {
  taskId: string
  onFollow: (botId: string, taskId: string) => void
  onUpdate: () => void
}) {
  const { t, locale, intlLocale } = useLanguage()
  const [expanded, setExpanded] = useState(false)
  const active = useIIParkState(store => store.hud?.tasks.find(t => t.taskId === taskId))
  const recent = useIIParkState(store => store.hud?.recentCompleted.find(t => t.taskId === taskId))
  // Subscribe to live sessions only for active tasks or an explicitly opened record.
  const { detail, detailError, reloadDetail } = useTaskDetail(active || expanded ? taskId : undefined, active?.botId ?? '')
  const task = active ?? recent ?? detail?.summary
  const employee = useIIParkState(store => store.hud?.roster.find(r => r.botId === task?.botId))
  const name = employee?.name ?? task?.botId
  const progress = detail?.robots.find(r => r.state === 'running' && r.latestProgress)?.latestProgress
  // Language changes redraw the status without signaling a new task update.
  const notice = progress ? undefined : workNoticeText(locale, detail?.statusNotice)
  const detailText = progress || detail?.statusText
  const update = detailText || task?.label
  useLayoutEffect(() => {
    if (active && !expanded) onUpdate()
  }, [update, task?.updatedAt])

  if (!task && !expanded) return <button className="ghost small work-history" type="button" onClick={() => setExpanded(true)}>
    {t('chat.history')}<ChevronRight size={13} />
  </button>
  if (!task) return detailError
    ? <div className="inline-error">{detailError}<button type="button" onClick={reloadDetail}>{t('common.retry')}</button></div>
    : <small>{t('work.progress')} · {t('common.loading')}</small>

  const entries = detail?.timeline ?? []
  // A notice on the HUD label never applies to a progress report or detail,
  // even when those texts happen to match the original tool heading.
  const text = !detailText && task.labelNotice && task.label
    ? displayToolTitle(locale, { title: task.label, titleNotice: task.labelNotice }) : update
  return <article className="office-task-progress" aria-label={`${name ?? t('providers.employee')} · ${task.title}`}>
    <div className="office-task-heading">
      <strong>{name}</strong>
      <span className={stateToneClass(task.state)}>{STATE_TEXT[task.state]}</span>
      {task.progress && <small><bdi dir="ltr">{task.progress.met.toLocaleString(intlLocale)}/{task.progress.total.toLocaleString(intlLocale)}</bdi></small>}
      <span dir="auto" title={task.title}>{task.title}</span>
      <time dateTime={task.updatedAt}>{time(task.updatedAt)}</time>
      {employee && !employee.retired && <button className="ghost small" type="button"
        onClick={() => onFollow(task.botId, taskId)}>{t('work.openChat')}<ChevronRight size={13} /></button>}
    </div>
    {notice ? <AgentText text={notice} /> : text && update !== task.title && <AgentText text={text} />}
    {detailError && <div className="inline-error">{detailError}<button type="button" onClick={reloadDetail}>{t('common.retry')}</button></div>}
    {(!active || !!entries.length) && <details open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>{t('work.progress')}</summary>
      {expanded && !detail && !detailError && <small>{t('work.progress')} · {t('common.loading')}</small>}
      {expanded && entries.map((item, i) => <div key={item.at + i} className="office-task-entry">
        <time dateTime={item.at}>{time(item.at)}</time>
        <b className={item.state && stateToneClass(item.state)}>{item.state ? STATE_TEXT[item.state] : t('people.record')}</b>
        <div>{item.text && <AgentText text={item.text} />}</div>
      </div>)}
    </details>}
  </article>
}
