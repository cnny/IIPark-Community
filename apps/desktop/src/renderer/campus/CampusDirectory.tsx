import { t, useLanguage } from '../state/i18n.js'
import { ChevronUp, DoorOpen, MessageCircle, Search, UserRoundPlus, UsersRound, X } from 'lucide-react'
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react'
import { useShortcuts } from '../state/shortcuts.js'
import type { MeetingSummary, RosterEntry, TaskSummary } from '../../shared/company.js'
import { isWorkingTask } from '../../shared/company-logic.js'
import type { Visitor } from './audienceWalk.js'
import { requestsBoss } from './edition-activity.js'
import { PixelAvatar } from './pixels.js'

type Menu = 'rooms' | 'staff'
export interface DirectoryHandle { toggle(menu: Menu): void }
const filters = { all: 'campus.all', attention: 'common.attention', working: 'common.working', following: 'campus.following', idle: 'common.idle' } as const
type Filter = keyof typeof filters

export interface RoomLink {
  roomId: string
  name: string
  description: string
  descriptionContent?: ReactNode
  icon: ReactNode
  onSelect: () => void
}

export function roomSession(meeting: MeetingSummary, activeLabel = t('campus.inMeeting')) {
  const [label, tone] = requestsBoss(meeting) ? [t('campus.waitYou'), 'session-attention'] :
    meeting.status === 'active' ? [activeLabel, 'session-running'] :
    meeting.status === 'paused' ? [t('campus.paused'), 'session-attention'] : [t('campus.ended'), 'session-done']
  const status = <span className={tone}>{label}</span>
  const title = meeting.title || meeting.topic
  return {
    status,
    link: { description: label + ' · ' + title, descriptionContent: <>{status} · {title}</> }
  }
}

// The map plate and the directory describe the same workload, even when a plate is hidden.
export function studioInfo(entry: RosterEntry, tasks: TaskSummary[], alert?: Visitor) {
  const totalRobots = tasks.reduce((sum, t) => sum + t.robotCount, 0)
  const info = (group: Exclude<Filter, 'all'>, status = t(filters[group]), toneClass = 'muted') =>
    ({ entry, totalRobots, group, status, toneClass })
  if (alert) return info('attention', alert.kind === 'delivered' ? t('campus.unread') : t('common.attention'), 'gold')
  if (tasks.some(isWorkingTask)) return info('working', t(filters.working), 'mint')
  if (tasks.some(t => t.state === 'interrupted')) return info('attention', t('common.interrupted'))
  return info(tasks.length ? 'following' : 'idle')
}

interface Props {
  ref?: Ref<DirectoryHandle>
  rooms: RoomLink[]
  studios: Map<string, ReturnType<typeof studioInfo>>
  selectedRoomId?: string
  onSelectRoom: (roomId: string) => void
  onOpenChat: (botId: string) => void
  onQuickHire?: () => void
  onOpenChange?: (open: boolean) => void
}

export function CampusDirectory({ ref, rooms, studios, selectedRoomId, onSelectRoom, onOpenChat, onQuickHire, onOpenChange }: Props) {
  const { intlLocale } = useLanguage()
  const { title } = useShortcuts()
  const [menu, setMenu] = useState<Menu>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const root = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const staff = menu === 'staff'
  const toggle = (next: Menu) => {
    setMenu(menu === next ? undefined : next)
    setQuery('')
    setFilter('all')
  }
  const close = () => {
    root.current?.querySelector<HTMLButtonElement>('[aria-expanded=true]')?.focus({ preventScroll: true })
    setMenu(undefined)
  }
  useImperativeHandle(ref, () => ({ toggle: next => menu === next ? close() : toggle(next) }))

  useEffect(() => {
    if (!menu) return
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setMenu(undefined)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside, true)
    }
  }, [menu])

  useLayoutEffect(() => {
    onOpenChange?.(!!menu)
    const list = results.current
    if (!menu || !list) return
    list.scrollTop = 0
    search.current?.focus({ preventScroll: true })
    list.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' })
  }, [menu, onOpenChange])

  const keyword = query.trim().toLowerCase()
  const matches = (name: string, description: string) =>
    !keyword || name.toLowerCase().includes(keyword) || description.toLowerCase().includes(keyword)
  const people = staff ? [...studios].filter(([, { entry }]) => matches(entry.name, entry.title)) : []
  const visible = filter === 'all' ? people : people.filter(([, person]) => person.group === filter)
  const places = menu === 'rooms' ? rooms.filter(room => matches(room.name, room.description)) : []
  const activeRoom = rooms.some(room => room.roomId === selectedRoomId)
  const activeStudio = !!selectedRoomId && studios.has(selectedRoomId)

  return <div className="campus-switcher" ref={root} onKeyDown={event => {
    if (!menu || event.metaKey || event.ctrlKey) return
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
    } else if (event.target === search.current && (event.key === 'Enter' || event.key === 'ArrowDown')) {
      event.preventDefault()
      const first = results.current?.querySelector('button')
      if (event.key === 'ArrowDown') first?.focus()
      else if (!event.repeat) first?.click()
    }
  }}>
    <button type="button" data-guide="rooms" aria-expanded={menu === 'rooms'} aria-haspopup="dialog" title={title('rooms', t('app.rooms'))}
      className={activeRoom ? 'active' : ''} onClick={() => toggle('rooms')}>
      <DoorOpen size={16} />{t('campus.rooms')}<ChevronUp size={12} />
    </button>
    <button type="button" data-guide="staff" aria-expanded={staff} aria-haspopup="dialog" title={title('staff', t('app.searchStaff'))}
      className={activeStudio ? 'active' : ''} onClick={() => toggle('staff')}>
      <UsersRound size={16} />{t('campus.staff')}<ChevronUp size={12} />
    </button>
    <button type="button" aria-label={t('campus.quickHire')} title={t('campus.quickHire')} aria-haspopup="dialog" className="quick-hire"
      disabled={!onQuickHire} onClick={() => { close(); onQuickHire?.() }}>
      <UserRoundPlus size={16} />{t('campus.quickHire')}
    </button>
    {menu && <div className="campus-directory" role="dialog" aria-label={staff ? t('campus.staff') : t('campus.rooms')}
      data-full={staff && studios.size > 12}>
      <div className="directory-search">
        <Search size={16} />
        <input ref={search} type="search" value={query} aria-label={staff ? t('app.searchStaff') : t('app.rooms')}
          placeholder={staff ? t('campus.byName') : t('campus.byRoom')} onChange={event => {
            setQuery(event.target.value)
            results.current?.scrollTo(0, 0)
          }} />
        <button type="button" aria-label={t('campus.collapse')} onClick={close}><X size={16} /></button>
      </div>
      {staff && studios.size > 0 && <div className="directory-filters">
        {(Object.keys(filters) as Filter[]).map(key => <button key={key} type="button"
          aria-pressed={filter === key} title={key === 'attention' ? [t('common.attention'), t('campus.unread'), t('common.interrupted')].join(' · ') : undefined} onClick={() => {
            setFilter(key)
            results.current?.scrollTo(0, 0)
          }}>
          {t(filters[key])}<span>{(key === 'all' ? people.length : people.filter(([, p]) => p.group === key).length).toLocaleString(intlLocale)}</span>
        </button>)}
      </div>}
      <div ref={results} className="directory-results">
        {visible.map(([roomId, { entry, status, toneClass }]) => (
          <div key={roomId} className="directory-row" aria-current={selectedRoomId === roomId}>
            <button type="button" className="directory-link" title={entry.name + ' · ' + entry.title + ' · ' + t('campus.open') + ' · ' + t('app.studio')}
              onClick={() => { close(); onSelectRoom(roomId) }}>
              <PixelAvatar pixelOnly avatar={entry.avatar} size={34} />
              <span><b dir="auto">{entry.name}</b><small dir="auto">{entry.title}</small></span>
              <small className={toneClass}>{status}</small>
            </button>
            <button type="button" className="directory-chat" title={t('campus.chatWith', { name: entry.name })}
              aria-label={t('campus.chatWith', { name: entry.name })} onClick={() => { close(); onOpenChat(entry.botId) }}>
              <MessageCircle size={16} />
            </button>
          </div>
        ))}
        {places.map(room => (
          <div key={room.roomId} className="directory-row" aria-current={selectedRoomId === room.roomId}>
            <button type="button" data-room-id={room.roomId} className="directory-link" title={room.name + ' · ' + room.description}
              onClick={() => { close(); room.onSelect() }}>
              {room.icon}<span><b>{room.name}</b><small>{room.descriptionContent ?? room.description}</small></span>
            </button>
          </div>
        ))}
        {!visible.length && !places.length && <p role="status">
          {staff ? studios.size ? t('campus.noMatches') : t('campus.firstHire') : t('campus.noMatches')}
        </p>}
      </div>
    </div>}
  </div>
}
