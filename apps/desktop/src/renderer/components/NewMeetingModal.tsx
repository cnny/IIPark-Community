import { Archive, Check, CheckCheck, Folder, ListChecks, MessagesSquare, Play, Search, Square, Users, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { MAX_MEETING_PEOPLE, SECRETARY_ID } from '../../shared/company.js'
import { PixelAvatar } from '../campus/pixels.js'
import { meetingPeople, type MeetingPerson } from '../state/logic.js'
import { useHud, useIIParkStore } from '../state/store.js'
import { DialogLayer } from './DialogLayer.js'
import { IIParkSelect } from './IIParkSelect.js'
import { useLanguage } from '../state/i18n.js'
import { useLocalizedError } from '../state/useLocalizedError.js'
import { meetingFailure, isolate } from './meetingText.js'
import '../styles/office-forms.css'

function toggleSelection(ids: string[], id: string, limit: number) {
  if (ids.includes(id)) return ids.filter(value => value !== id)
  return ids.length < limit ? [...ids, id] : ids
}

export function PeoplePicker({ people, selected, limit = MAX_MEETING_PEOPLE, searchLabel, onChange }: {
  people: MeetingPerson[]
  selected: string[]
  limit?: number
  searchLabel?: string
  onChange: (ids: string[]) => void
}) {
  const { t } = useLanguage()
  const [query, setQuery] = useState('')
  const search = people.length > 6
  const keyword = search ? query.trim().toLowerCase() : ''
  const visible = keyword ? people.filter(p =>
    p.name.toLowerCase().includes(keyword) || p.title.toLowerCase().includes(keyword)
  ) : people
  return <>
    {search && <div className="meeting-search">
      <Search size={15} />
      <input type="search" dir="auto" aria-label={searchLabel ?? t('meetings.find')} placeholder={t('campus.byName')} value={query}
        onChange={e => setQuery(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') e.preventDefault()
          if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery('') }
        }} />
    </div>}
    <div className="meeting-people">
      {visible.map(person => {
        const chosen = selected.includes(person.botId)
        return <button type="button" key={person.botId} title={isolate(person.name) + ' · ' + isolate(person.title)} aria-pressed={chosen}
          disabled={!chosen && selected.length >= limit}
          onClick={() => onChange(toggleSelection(selected.filter(id => people.some(p => p.botId === id)), person.botId, limit))}>
          <PixelAvatar avatar={person.avatar} size={32} />
          <span><strong dir="auto">{person.name}</strong><small dir="auto">{person.title}</small></span>
          {chosen && <Check size={15} aria-hidden />}
        </button>
      })}
      {keyword && !visible.length && <small role="status">{t('meetings.noMatch')}</small>}
    </div>
  </>
}

export function NewMeetingModal({ onCreated, onClose, onHistory }: {
  onCreated: (id: string) => void
  onClose: () => void
  onHistory: (id: string) => void
}) {
  const { t, intlLocale } = useLanguage()
  const number = new Intl.NumberFormat(intlLocale).format
  const store = useIIParkStore()
  const projects = useHud('projects')
  const meetings = useHud('meetings')
  const people = meetingPeople(useHud('roster'), useHud('secretary'))
  const [topic, setTopic] = useState('')
  const [agenda, setAgenda] = useState('')
  const [members, setMembers] = useState<string[]>([])
  const [projectIds, setProjects] = useState<string[]>([])
  const [error, setError] = useLocalizedError()
  const [busy, setBusy] = useState(false)
  const participantIds = members.filter(id => people.some(person => person.botId === id))
  const allSelected = people.length === participantIds.length
  const limit = MAX_MEETING_PEOPLE
  const ready = topic.trim() && participantIds.length <= limit && participantIds.filter(id => id !== SECRETARY_ID).length >= 2
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy || !ready) return
    setBusy(true)
    setError('')
    try {
      const meeting = await store.meetingCreate({
        topic: topic.trim(), participantIds, projectIds,
        agenda: agenda.trim() || undefined
      })
      onCreated(meeting.id)
    } catch (err) {
      setError(meetingFailure(err))
      setBusy(false)
    }
  }

  return <DialogLayer className="iipark-backdrop" onMouseDown={e => {
    if (!busy && e.target === e.currentTarget) onClose()
  }} onKeyDown={e => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing) {
      e.preventDefault()
      if (!busy) onClose()
    }
  }}>
    <form role="dialog" aria-modal="true" aria-label={t('meetings.new')} className="iipark-dialog meeting-new meeting-create"
      onSubmit={submit}>
      <div className="iipark-dialog-head">
        <h2><MessagesSquare size={17} />{t('meetings.new')}</h2>
        <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('meetings.new')} disabled={busy} onClick={onClose}><X size={16} /></button>
      </div>
      <div className="iipark-dialog-body" inert={busy}>
        <div className="meeting-brief">
          <label className="iipark-field">{t('meetings.topic')}
            <input dir="auto" autoFocus maxLength={120} value={topic} onChange={e => setTopic(e.target.value)}
              placeholder={t('meetings.prompt')} />
          </label>
          <label className="iipark-field">{t('meetings.agenda')} <small>{t('providers.optional')}</small>
            <textarea dir="auto" rows={4} maxLength={2000} value={agenda} onChange={e => setAgenda(e.target.value)}
              placeholder={t('meetings.agendaHint')} />
          </label>
          {projects.length > 0 && <div className="iipark-field">
            <b><Folder size={15} />{t('people.link')} <small>{t('providers.optional')} · {t('meetings.max', { n: number(8) })}</small></b>
            <div className="meeting-chips">{projects.map(p => {
              const selected = projectIds.includes(p.id)
              return <button key={p.id} type="button" className="small" aria-pressed={selected}
                disabled={!selected && projectIds.length >= 8}
                onClick={() => setProjects(prev => toggleSelection(prev, p.id, 8))}>
                {selected ? <Check size={15} /> : <Square size={15} />}<bdi>{p.name}</bdi>
              </button>
            })}</div>
          </div>}
        </div>
        <div className="meeting-guests">
          <div className="section-head">
            <b><Users size={16} />{t('meetings.invitePeople')} <small dir="ltr">{number(participantIds.length)} / {number(Math.min(people.length, limit))}</small></b>
            {people.length <= limit &&
              <button type="button" className="small ghost" aria-pressed={allSelected}
                onClick={() => setMembers(allSelected ? [] : people.map(p => p.botId))}>
                {allSelected ? <CheckCheck size={15} /> : <ListChecks size={15} />}
                {t(allSelected ? 'meetings.clear' : 'meetings.all')}
              </button>}
          </div>
          <small>{t('meetings.min', { n: number(2) })}</small>
          <PeoplePicker people={people} selected={participantIds} limit={limit} onChange={setMembers} />
        </div>
      </div>
      <div className="iipark-dialog-foot">
        {error && <span role="alert" className="danger">{error}</span>}
        {!error && meetings.some(m => m.archived) && <div className="meeting-archives">
          <Archive size={15} /><IIParkSelect aria-label={t('meetings.history')} placeholder={t('meetings.history')}
            value="" disabled={busy} onChange={onHistory} options={meetings.filter(m => m.archived).map(m => ({ label: m.title || m.topic, value: m.id }))} />
        </div>}
        <button type="submit" className="primary" disabled={!ready || busy}>
          <Play size={15} />{t(busy ? 'meetings.starting' : 'meetings.start')}
        </button>
      </div>
    </form>
  </DialogLayer>
}
