import { useLanguage } from '../state/i18n.js'
import { ipcError, subscribeWorkSession, useLocalizedError } from '../state/useLocalizedError.js'
import {
  Archive, CalendarDays, ChevronDown, ChevronRight, Circle, CircleAlert, CircleSlash, Clock3, FileCheck, FileText, History, Inbox,
  CircleCheck, ListChecks, LoaderCircle, MessageCircleQuestion, Search, ShieldCheck, UsersRound, X
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { EscalationItem, RosterEntry } from '../../shared/company.js'
import type { OfficeWorkItem } from '../../shared/employees.js'
import { useIIParkStore } from '../state/store.js'
import { IIParkSelect } from './IIParkSelect.js'
import { PixelAvatar } from '../campus/pixels.js'
import { createTimeFormatter } from '../state/logic.js'
import { approvalSummary, approvalTitle, audienceLabel, audienceTopic } from '../state/taskDetail.js'
import { AgentText } from './AgentText.js'
import { DeliveryButton } from './DeliveryButton.js'
import '../styles/office-queue.css'

interface OfficeQueueProps {
  queue: readonly EscalationItem[]
  roster: readonly RosterEntry[]
  initialWork?: OfficeWorkItem[]
  onSelect: (id: string) => void
  onOpenTask: (item: OfficeWorkItem) => void
  onClose: () => void
}

const clock = createTimeFormatter({ month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export const OFFICE_QUEUE_GROUPS = [
  { key: 'needs_you', label: 'work.action', icon: MessageCircleQuestion },
  { key: 'in_progress', label: 'work.active', icon: LoaderCircle },
  { key: 'waiting', label: 'common.waiting', icon: Clock3 },
  { key: 'planned', label: 'work.pending', icon: Circle },
  { key: 'done', label: 'common.delivered', icon: FileCheck },
  { key: 'completed', label: 'common.done', icon: CircleCheck },
  { key: 'archived', label: 'people.archived', icon: Archive },
  { key: 'cancelled', label: 'common.cancelled', icon: CircleSlash }
] as const
export type OfficeQueueGroupKey = (typeof OFFICE_QUEUE_GROUPS)[number]['key']
const groups = OFFICE_QUEUE_GROUPS
type Tab = 'queue' | 'tasks' | 'history'

export function officeQueueGroupKey(
  item: Pick<OfficeWorkItem, 'status' | 'acceptedAt' | 'archivedAt'>
): OfficeQueueGroupKey {
  return item.archivedAt ? 'archived' : item.acceptedAt ? 'completed' : item.status
}

const periods = [0, 1, 3, 7, 30]

export function OfficeQueue({ queue, roster, initialWork, onSelect, onOpenTask, onClose }: OfficeQueueProps) {
  const { t, intlLocale, locale } = useLanguage()
  const number = useMemo(() => new Intl.NumberFormat(intlLocale), [intlLocale])
  const daysUnit = useMemo(() => new Intl.NumberFormat(intlLocale, { style: 'unit', unit: 'day', unitDisplay: 'short' }), [intlLocale])
  const { spaceKey } = useIIParkStore()
  const [tab, setTab] = useState<Tab>(() => queue.length ? 'queue' : 'tasks')
  const [queries, setQueries] = useState({ queue: '', tasks: '', history: '' })
  const [employee, setEmployee] = useState('')
  const [days, setDays] = useState(1)
  const [folded, setFolded] = useState<string[]>([])
  const [work, setWork] = useState<OfficeWorkItem[] | undefined>(initialWork)
  const [error, setError] = useLocalizedError()
  const listRef = useRef<HTMLDivElement>(null)
  const showWork = tab !== 'queue'

  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0
  }, [tab])

  useEffect(() => {
    if (!showWork) return
    let request = 0
    const load = async () => {
      const id = ++request
      try {
        const rows = await window.iipark.sessions.listWorkItems(spaceKey)
        if (id !== request) return
        setWork(rows.sort((a, b) => b.lastActiveAt.localeCompare(a.lastActiveAt)))
        setError('')
      } catch (e) {
        if (id === request) setError(ipcError(e))
      }
    }
    const off = subscribeWorkSession(event => {
      if (event.type === 'work_items_updated' ||
          (event.rootSessionId && (event.type === 'turn_preparing' || event.type === 'turn_completed' || event.type === 'turn_failed')) ||
          (event.employeeChatBotId && (event.type === 'turn_preparing' || event.type === 'queue_updated')) ||
          (event.type === 'steered' && event.correction.deliveryReply)) void load()
    })
    void load()
    return () => { request++; off() }
  }, [spaceKey, showWork])

  const people = useMemo(() => new Map(roster.map(person => [person.botId, person])), [roster])
  const filter = people.has(employee) ? employee : ''
  const query = queries[tab]
  const term = query.trim().toLowerCase()
  const matches = useCallback((id: string, ...texts: (string | undefined)[]) => (!filter || filter === id) &&
    (!term || [people.get(id)?.name, ...texts].some(text => text?.toLowerCase().includes(term))), [filter, term, people])
  // A single visitor can bring several questions or reports from the same task.
  const requests = useMemo(
    () => queue.filter(item => matches(item.botIds[0]!, audienceLabel(item), approvalTitle(item, locale),
      item.sessionTitle, approvalSummary(item, locale), audienceTopic(item, locale))),
    [queue, matches, locale]
  )
  // Count today as day one, using local midnights even across daylight saving changes.
  const { rows, groupedRows } = useMemo(() => {
    const today = new Date()
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1 - days).getTime()
    const filtered = (work ?? []).filter(item => people.has(item.botId) &&
      (tab === 'history') === (!!item.archivedAt || item.status === 'cancelled') &&
      matches(item.botId, item.title, item.preview) && (!days || Date.parse(item.lastActiveAt) >= from))
    const byGroup = new Map<OfficeQueueGroupKey, OfficeWorkItem[]>()
    for (const item of filtered) {
      const key = officeQueueGroupKey(item)
      const list = byGroup.get(key)
      if (list) list.push(item)
      else byGroup.set(key, [item])
    }
    return { rows: filtered, groupedRows: byGroup }
  }, [work, people, tab, matches, days])
  const searching = term || filter || (showWork && days > 0)
  const placeholder = showWork ? t('work.searchTask') : t('work.searchQueue')
  const setQuery = (value: string) => setQueries(old => ({ ...old, [tab]: value }))
  return <section className="office-queue" aria-label={t('app.office')}>
    <div className="office-queue-title">
      <button type="button" aria-pressed={tab === 'queue'} onClick={() => setTab('queue')}>
        <Inbox size={17} />{t('campus.waiting')}{!!queue.length && <span>{number.format(queue.length)}</span>}
      </button>
      <button type="button" aria-pressed={tab === 'tasks'} onClick={() => setTab('tasks')}>
        <ListChecks size={17} />{t('work.tasks')}
      </button>
      <button type="button" aria-pressed={tab === 'history'} onClick={() => setTab('history')}>
        <History size={15} />{t('workspace.history')}
      </button>
      <button type="button" className="close ghost" aria-label={t('app.overview')} title={t('app.overview')} onClick={onClose}>
        <X size={17} />
      </button>
    </div>
    <div className="office-filters">
      <label className="office-queue-search">
        <Search size={15} />
        <input dir="auto" type="search" aria-label={placeholder} placeholder={placeholder} value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape' && query) {
              e.stopPropagation()
              setQuery('')
            }
          }} />
      </label>
      <div className="office-person">
        <UsersRound size={15} />
        <IIParkSelect aria-label={t('work.byEmployee')} value={filter} onChange={setEmployee} options={[
          { value: '', label: t('campus.all') },
          ...roster.map(m => ({ value: m.botId, label: m.name, content:
            <span className="office-option-person"><PixelAvatar pixelOnly avatar={m.avatar} size={23} />{m.name}</span> }))
        ]} />
      </div>
      {showWork && <div className="office-date-filter" role="group" aria-label={t('work.lastActive')}>
        <span><CalendarDays size={14} />{t('work.lastActive')}</span>
        {periods.map(period => <button type="button" key={period} aria-pressed={days === period}
          onClick={() => setDays(period)}>{period === 0 ? t('campus.all') : period === 1 ? t('work.today') : daysUnit.format(period)}</button>)}
      </div>}
    </div>
    <div className="office-queue-list" ref={listRef}>
      {showWork ? <>
        {error ? <p role="alert">{error}</p> : !work ? <p>{t('work.tasks')} · {t('common.loading')}</p> :
          !rows.length && <p>{searching ? t('campus.noMatches') : tab === 'tasks' ? t('work.noTasks') : t('work.noHistory')}</p>}
        {groups.map(({ key, label, icon: Icon }) => {
          const items = groupedRows.get(key)
          if (!items?.length) return null
          const expanded = !!searching || !folded.includes(key)
          return <section className="office-group" key={key} data-status={key}>
            <button type="button" className="office-group-name" aria-expanded={expanded} disabled={!!searching}
              onClick={() => setFolded(prev => expanded ? [...prev, key] : prev.filter(k => k !== key))}>
              <Icon size={15} />{t(label)}<small>{number.format(items.length)}</small>
              {!searching && <ChevronDown size={15} />}
            </button>
            {expanded && items.map(item => {
              const member = people.get(item.botId)!
              const time = item.lastActiveAt
              const pending = key === 'done' && queue.some(q => q.workItemId === item.id && q.chatSessionId === item.sessionId)
              return <div className="office-task-row" key={item.id}>
                <button className="office-task" type="button" onClick={() => onOpenTask(item)}
                  title={[member.name, item.title, t('work.lastActive'), clock(time), t('people.created'), clock(item.createdAt)].join(' · ')}>
                  <PixelAvatar pixelOnly avatar={member.avatar} size={36} />
                  <span className="office-request-info">
                    <span className="office-request-meta">
                      <strong><AgentText inline text={item.title} /></strong>
                      {item.assignedTo === 'owner' && <small className="gold">{t('work.you')}</small>}
                      {item.wakeAt && <small><time dateTime={item.wakeAt}>{clock(item.wakeAt)}</time> {t('work.followUp')}</small>}
                      {pending && <small className="gold">{t('campus.waiting')}</small>}
                      {!!item.questionCount && <small className="gold">{t('work.questions')} · {number.format(item.questionCount)}</small>}
                    </span>
                    <span className="office-task-note">
                      <b>{member.name}</b><time dateTime={time}>{clock(time)}</time>
                      <AgentText inline text={item.preview} />
                    </span>
                  </span>
                  {item.status !== 'done' && <ChevronRight size={15} />}
                </button>
                {item.status === 'done' && <DeliveryButton key={item.version} compact sessionId={item.sessionId} item={item} />}
              </div>
            })}
          </section>
        })}
      </> : <>
      {!requests.length && <p>{searching ? t('campus.noMatches') : t('app.empty')}</p>}
      {requests.map(item => {
        const person = people.get(item.botIds[0]!)
        const topic = audienceTopic(item, locale)
        const context = item.prompt ? approvalTitle(item, locale) || item.sessionTitle : approvalSummary(item, locale)
        const Icon = item.prompt?.type === 'approval' ? ShieldCheck : item.prompt ? MessageCircleQuestion :
          item.tone === 'gold' ? CircleAlert : FileText
        return <button key={item.id} type="button" className="office-request" onClick={() => onSelect(item.id)}
          title={[person?.name, topic].filter(Boolean).join(' · ')}>
          <PixelAvatar pixelOnly avatar={person?.avatar} size={37} />
          <span className="office-request-info">
            <span className="office-request-meta">
              <strong>{person?.name ?? t('providers.employee')}</strong>
              <span data-tone={item.tone}><Icon size={14} />{audienceLabel(item)}</span>
              <time dateTime={item.since}>{clock(item.since)}</time>
            </span>
            <span className="office-request-topic"><AgentText inline text={topic} /></span>
            {context && context !== topic && <small><AgentText inline text={context.slice(0, 180)} /></small>}
          </span>
          <ChevronRight size={16} />
        </button>
      })}
      </>}
    </div>
  </section>
}
