import { ChevronLeft, ChevronRight, Focus, Pause, Play, Presentation, Scan, SkipForward, SquarePen, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Meeting, MeetingBody, MeetingMessage, MeetingSummary, RoomSlot } from '../../shared/company.js'
import { responseChoice } from './editionMeetings.js'
import {
  continuesTurn, describeAction, seatOverlay, stageActivity, stageDetails, stageLayout, stageSeats, type Background
} from './editionStage.js'
import { meetingActivity, speechDuration, type MeetingActivitySource } from '../campus/meetingActivity.js'
import { activityLabel, PersonSignal } from './PersonSignal.js'
import { useCampusEnvironment } from '../campus/environment.js'
import { isObserver } from '../campus/edition-activity.js'
import { meetingTableSeats } from '../campus/meetingSeats.js'
import { bodyArt, bodyCanvas, brandLogo, drawMeetingPerson, hasForeground } from '../campus/pixels.js'
import { paintRoundTable } from '../campus/roundTableArt.js'
import type { MeetingPerson } from '../state/logic.js'
import { AgentText } from './AgentText.js'
import { contextUsageLabel } from './ChatComposer.js'
import { displayMeetingNotice } from '../../shared/main-display.js'
import { getLanguage, useLanguage } from '../state/i18n.js'
import { isolate } from './meetingText.js'
import '../styles/meeting-stage.css'

const poses: Record<Exclude<NonNullable<MeetingBody['pose']>, 'point'>, string> = {
  sit: 'meetings.sit', stand: 'meetings.stand', lean: 'meetings.lean', rest: 'meetings.rest',
  raise: 'meetings.raise', clap: 'meetings.clap', wave: 'meetings.wave', nod: 'meetings.nod',
  shake: 'meetings.shake', cover: 'meetings.cover', write: 'meetings.write'
}

export function describeMovement(body: MeetingBody | undefined, names: Map<string, string>) {
  if (!body) return ''
  const { t, intlLocale } = getLanguage()
  const target = body.lookAt && names.get(body.lookAt)
  const pose = body.pose === 'point'
    ? target ? t('meetings.point', { name: isolate(target) }) : t('meetings.ahead')
    : body.pose && t(poses[body.pose])
  const parts = [
    body.eyes && t(body.eyes === 'closed' ? 'meetings.closed' : 'meetings.open'), pose,
    target && body.pose !== 'point' && t('meetings.look', { name: isolate(target) }),
    describeAction(body)
  ].filter((text): text is string => !!text)
  return new Intl.ListFormat(intlLocale, { type: 'unit', style: 'short' }).format(parts)
}

function groupTurns(messages: MeetingMessage[]) {
  const groups: MeetingMessage[][] = []
  for (const message of messages) {
    if (message.senderRole === 'system') continue
    const previous = groups.at(-1)
    if (previous && continuesTurn(previous[0], message)) previous.push(message)
    else groups.push([message])
  }
  return groups
}

// Segment display text only. The subtitle and the meeting log keep the full response.
function speechPages(text: string, limit: number, intlLocale: string) {
  const sentences = new Intl.Segmenter(intlLocale, { granularity: 'sentence' })
  const characters = new Intl.Segmenter(intlLocale, { granularity: 'grapheme' })
  const pages: string[] = []
  for (const { segment } of sentences.segment(text)) {
    let part = ''
    let width = 0
    for (const { segment: char } of characters.segment(segment.trim())) {
      const size = char.charCodeAt(0) < 128 ? .58 : 1
      if (width + size > limit || (width >= 5 && '，、；,;'.includes(part.slice(-1)))) {
        pages.push(part.trim())
        part = ''
        width = 0
      }
      part += char
      width += size
    }
    if (part.trim()) pages.push(part.trim())
  }
  return pages
}

function SpeechBubble({ line, start, duration, group, host }: {
  line: MeetingMessage; start: number; duration: number; group: boolean; host: boolean
}) {
  const { intlLocale } = useLanguage()
  const choice = responseChoice(line)
  const pages = useMemo(() => choice ? [choice] : speechPages(line.text, group ? 7 : host ? 14 : 16, intlLocale),
    [line.text, choice, host, group, intlLocale])
  const [page, setPage] = useState(0)
  useEffect(() => {
    if (pages.length < 2) return
    let timer: number
    const step = () => {
      const span = duration / pages.length
      const elapsed = Math.max(0, Date.now() - start)
      const index = Math.min(pages.length - 1, Math.floor(elapsed / span))
      setPage(index)
      if (index + 1 < pages.length) timer = window.setTimeout(step, Math.ceil((index + 1) * span - elapsed))
    }
    step()
    return () => clearTimeout(timer)
  }, [start, duration, pages])
  if (!pages.length) return null
  return <div className="round-bubble" data-group={group} title={choice || line.text}>
    <span dir="auto" key={page}>{pages[page] ?? pages[0]}</span>
  </div>
}

export function Backdrop({ closed, daylight, background }: { closed: boolean; daylight: number; background?: Background }) {
  const day = useRef<HTMLCanvasElement>(null)
  const night = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const logo = background ? undefined : new Image()
    const paint = () => {
      if (day.current) paintRoundTable(day.current, true, closed, background, logo)
      if (night.current) paintRoundTable(night.current, false, closed, background, logo)
    }
    if (logo) {
      logo.src = brandLogo
      if (!logo.complete) logo.onload = paint
    }
    paint()
    return () => { if (logo) logo.onload = null }
  }, [closed, background])
  return <>
    <canvas className="round-art" ref={night} aria-hidden width={1800} height={1020} />
    <canvas className="round-art" ref={day} aria-hidden width={1800} height={1020} style={{ opacity: daylight }} />
  </>
}

interface StageProps {
  meeting: Meeting
  room?: RoomSlot
  summary: MeetingSummary | Meeting
  participants: MeetingPerson[]
  names: Map<string, string>
  selectedId?: string
  select: (id?: string) => void
  speech: (message: MeetingMessage) => ReactNode
  busy: boolean
  remove?: (id: string) => void
}

export function MeetingStage({ meeting, room, summary, participants, names, selectedId, select, speech, busy, remove }: StageProps) {
  const { light } = useCampusEnvironment()
  const { t, locale, intlLocale } = useLanguage()
  const number = useMemo(() => new Intl.NumberFormat(intlLocale).format, [intlLocale])
  const details = stageDetails(meeting)
  const [overview, setOverview] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const world = useRef<HTMLDivElement>(null)
  const captions = useRef<HTMLDivElement>(null)
  const groups = useMemo(() => groupTurns(meeting.messages), [meeting.messages])
  const last = groups.length - 1
  const pinned = selectedId ? groups.findIndex(group => group[0].id === selectedId) : -1
  const index = pinned < 0 ? last : pinned
  const group = groups[index] ?? []
  const message = group.at(-1)
  const live = pinned < 0 && !playing
  const tail = meeting.messages.at(-1)
  const scene = live ? summary.scene ?? meeting.scene : message?.scene
  const host = summary.hostId ?? meeting.hostId
  const spoken = useMemo(() => group.filter(item => item.text || responseChoice(item)), [group])
  const length = useMemo(() => Math.max(0, ...spoken.map(item => (responseChoice(item) || item.text).length)), [spoken])
  const duration = speechDuration(length)
  const start = useMemo(() => live ? Date.parse(message?.at ?? '') : Date.now(), [message?.id, message?.at, live, playing])
  const [tickCount, tick] = useState(0)
  const { seats, focus, focusId, expiry, board, aside, waiting } = useMemo(() => {
    const seatMap = stageSeats(details.background, summary.participantIds, host) ?? meetingTableSeats(summary.participantIds, host)
    const participantsById = new Map(participants.map(person => [person.botId, person]))
    const now = Date.now()
    const speaking = now < start + duration
    const lines = new Map(group.map(item => [item.senderId, item]))
    const extra = stageActivity(meeting, summary, live, lines, start, duration, now)
    const waitingNow = !!extra.focus
    const presentation: MeetingActivitySource = {
      status: live ? summary.status : 'paused', scene, archived: summary.archived,
      activeSpeakerIds: live ? summary.activeSpeakerIds : [], queuedSpeakerIds: live ? summary.queuedSpeakerIds : [],
      ...extra.presentation,
      speech: speaking && spoken.length ? { ids: spoken.map(l => l.senderId), length, at: new Date(start).toISOString() } : undefined
    }
    const focusId = extra.focus ?? scene?.focusId ?? (speaking || !live ? message?.senderId : undefined)
    const resolvedFocus = !overview && (waitingNow || group.length < 2) && seatMap.find(seat => seat.id === focusId)
    const resolvedExpiry = Math.min(speaking ? start + duration : Infinity, extra.expiry)
    const resolvedBoard = scene?.projection || scene?.whiteboard
    const resolvedAside = seatMap.some(s => scene?.people?.[s.id]?.eyes === 'closed' && !isObserver(scene, s.id))
    const resolvedSeats = seatMap.flatMap(seat => {
      const person = participantsById.get(seat.id)
      if (!person) return []
      const line = lines.get(seat.id)
      const body = scene?.people?.[seat.id] ?? line?.body
      const { activity, peer } = extra.participant(seat.id, meetingActivity(presentation, seat.id, now))
      const target = seatMap.find(other => other.id === (peer || (waitingNow && seat.id === host ? extra.focus : body?.lookAt || focusId)))
      const gaze = target && target.id !== seat.id ? Math.sign(target.x - seat.x) : Math.sign(450 - seat.x)
      return [{
        ...seat, person, line, gaze, activity, body: { ...body, pose: body?.pose ?? 'sit' }
      }]
    })
    return {
      seats: resolvedSeats,
      focus: resolvedFocus,
      focusId,
      expiry: resolvedExpiry,
      board: resolvedBoard,
      aside: resolvedAside,
      waiting: waitingNow
    }
  }, [details.background, summary, host, participants, group, meeting, live, start, duration, scene, spoken, length, message?.senderId, overview, tickCount])
  useEffect(() => {
    if (!Number.isFinite(expiry)) return
    const timer = window.setTimeout(() => tick(value => value + 1), Math.max(0, expiry - Date.now()) + 1)
    return () => clearTimeout(timer)
  }, [expiry])
  // One clock for all avatars, unaffected by HUD updates and environment transitions.
  const paint = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    paint.current = () => {
      const now = performance.now() / 1000
      world.current?.querySelectorAll<HTMLCanvasElement>('.round-person:not(.round-foreground)').forEach((node, i) => {
        const { person, facing, gaze, body, seat, activity } = seats[i]
        const ctx = node.getContext('2d')
        if (!ctx) return
        ctx.clearRect(0, 0, node.width, node.height)
        const surface = node.parentElement?.querySelector<HTMLCanvasElement>('.round-foreground')
        const front = surface?.getContext('2d')
        const deferred: ((target?: CanvasRenderingContext2D) => void)[] = []
        const [w, h, ax, ay] = bodyCanvas(bodyArt(person.avatar))
        const scale = Math.min(1, 40 / w, 42 / h)
        const x = 22 + (ax - w / 2) * scale * (facing.mirror ? -1 : 1)
        ctx.save()
        ctx.scale(node.width / 44, node.height / 48)
        drawMeetingPerson(ctx, x, 46 - (h - ay) * scale, person.avatar, now, body, facing, gaze,
          scale, seat * .57, activity, front ? deferred : undefined)
        ctx.restore()
        if (front) {
          front.clearRect(0, 0, front.canvas.width, front.canvas.height)
          deferred.forEach(paint => paint(front))
        }
      })
    }
    paint.current()
  }, [seats])
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = window.setInterval(() => { if (!document.hidden) paint.current() }, 140)
    return () => window.clearInterval(timer)
  }, [])
  const next = groups[index + 1]?.[0].id
  useEffect(() => {
    if (!playing) return
    const caption = captions.current
    const overflow = caption ? caption.scrollHeight - caption.clientHeight : 0
    const start = performance.now()
    const scroll = caption && overflow > 2 ? window.setInterval(() => {
      caption.scrollTop = overflow * Math.min(1, Math.max(0,(performance.now() - start - 1350) / (duration - 2450)))
    }, 55) : undefined
    const timer = window.setTimeout(() => {
      if (!next) setPlaying(false)
      else select(index + 1 === last ? undefined : next)
    }, duration)
    return () => { window.clearTimeout(timer); window.clearInterval(scroll) }
  }, [playing, next, last, index, select, duration])
  const seek = (step: number) => {
    setPlaying(false)
    select(step < last ? groups[step]?.[0].id : undefined)
  }

  const count = seats.length
  const layout = stageLayout(count)
  const zoom = focus && focus.seat && layout.allowZoom ? 1.095 : 1
  const lighting = scene?.lighting ?? room?.lighting ?? details.lighting
  const closed = (scene?.curtains ?? room?.curtains) === 'closed'
  const dx = focus ? Math.max(-.185, Math.min(.185, (focus.x - 450) / 1020)) : 0
  const dy = focus ? Math.max(-.12, Math.min(.12, (focus.y - 330) / 510)) : 0
  const camera = {
    transform: 'translate(' + dx * (1 - zoom) * 100 + '%, ' + dy * (1 - zoom) * 100 + '%) scale(' + zoom + ')',
    ...layout.style, '--room-fade': 1 - (lighting ?? 1)
  } as CSSProperties
  return <section className="meeting-stage" aria-label={details.name ?? t('meetings.live')}>
    <div className="round-view" {...layout.viewProps}>
      <div className="round-world" ref={world} style={camera}>
        <Backdrop daylight={lighting ?? light.daylight} closed={closed} background={details.background} />
        <div className="round-shade" aria-hidden />
        {board && <button className="round-board" type="button" onClick={() => setExpanded(true)}
          data-projection={!!scene?.projection} aria-label={details.board ?? t('meetings.board')}><span dir="auto">{board}</span></button>}
        {seats.map(({ id, x, y, seat, line, person, body, activity, facing, gaze }) => {
          const overlay = seatOverlay(details.background, body, line, facing, gaze, count)
          const art = bodyArt(person.avatar)
          const [w, h] = bodyCanvas(art)
          const resolution = Math.min(6, Math.ceil(Math.max(w / 40, h / 42)))
          const masked = layout.maskTable && y < 328
          const usage = meeting.speakerContexts?.[id]?.usage ?? null
          const observer = isObserver(scene, id)
          const active = activity === 'thinking'
          const directed = focusId === id && (waiting || group.length < 2)
          const highlighted = aside && body.eyes === 'open' && !observer
          const status = observer ? t('meetings.observer') : activity ? activityLabel[activity] :
            live && summary.status === 'active' && summary.queuedSpeakerIds.includes(id) ? t('meetings.queued') : ''
          const bubble = line && (activity === 'speaking' || ((!activity || activity === 'listening') &&
            (responseChoice(line) || (!live && line.text))))
          const title = [seat ? t('meetings.seat', { n: number(seat) }) : t('meetings.host'), isolate(person.name), isolate(person.title), status,
            describeMovement(body, names), contextUsageLabel(usage)].filter(Boolean).join(' · ')
          return <div key={id} className="round-seat" data-host={!seat} data-speaker={directed || activity === 'speaking'}
            data-activity={activity}
            data-bubble-side={layout.maskTable && facing.view === 'side' ? (facing.mirror ? 'left' : 'right') : undefined}
            data-lit={highlighted} data-fade={!!focus && !!focus.seat && !directed}
            data-observer={!!observer} data-dark={body.eyes === 'closed'} data-active={active}
            style={{ left: x / 9 + '%', top: y / 5.1 + '%',
              '--bubble-nudge': layout.bubbleNudge(x, y) + 'cqw' } as CSSProperties}
            title={title}>
            <canvas aria-label={title} className="round-person" width={44 * resolution} height={48 * resolution}
              style={masked ? {
                maskImage: `radial-gradient(ellipse 35.67cqw 23.73cqh at calc(50% + ${(450 - x) / 9}cqw) calc(100% - 4px + ${(286 - y) / 5.1}cqh), transparent 99.7%, black 100%)`
              } : undefined} />
            {masked && hasForeground(art) && <canvas aria-hidden className="round-person round-foreground"
              width={44 * resolution} height={48 * resolution} />}
            {overlay.node}
            <div className="round-name">
              {seat > 0 && <b>{number(seat)}</b>}
              <span dir="auto">{person.name}</span>
              {observer && <small>{t('meetings.observer')}</small>}
              {remove && !summary.archived && !details.locked && <button type="button" className="ghost" aria-label={t('meetings.remove', { name: isolate(person.name) })}
                title={t('meetings.remove', { name: isolate(person.name) })} disabled={busy || participants.length <= 1} onClick={() => remove(id)}>
                <X size={13} />
              </button>}
            </div>
            {!overlay.replacesBubble && (line && bubble ? <SpeechBubble key={line.id} line={line} start={start} duration={duration}
              group={group.length > 1} host={!seat} /> : activity && activity !== 'listening' &&
              <div className="round-signal"><PersonSignal activity={activity} /></div>)}
          </div>
        })}
      </div>
      {expanded && board && <section className="round-content" aria-label={details.content ?? t('meetings.board')} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setExpanded(false) }
      }}>
        <button className="close" type="button" autoFocus aria-label={t('common.close')} onClick={() => setExpanded(false)}><X size={16}/></button>
        {scene?.projection && <><b><Presentation size={16} />{t('meetings.projected')}</b><AgentText text={scene.projection} /></>}
        {scene?.whiteboard && <><b><SquarePen size={16} />{t('meetings.whiteboard')}</b><AgentText text={scene.whiteboard} /></>}
      </section>}
    </div>
    <div className="round-footer">
      <div ref={captions} className="round-caption meeting-speech" data-group={group.length > 1} aria-live="polite" key={group[0]?.id} tabIndex={0}>
        {live && tail?.senderRole === 'system' && <div role="status" className="stage-notice">{displayMeetingNotice(locale, tail)}</div>}
        {group.length ? group.map(item => <article key={item.id} data-boss={item.senderRole === 'boss'}>
          {speech(item)}
        </article>) : meeting.agenda ? <AgentText text={meeting.agenda} /> : !tail && t('meetings.first')}
      </div>
      <div className="meeting-playback">
        <button type="button" className="ghost" aria-pressed={overview} onClick={() => setOverview(!overview)}>
          {overview ? <Focus size={15} /> : <Scan size={15} />}{overview ? t('meetings.follow') : t('meetings.overview')}
        </button>
        {last > 0 && <div className="turn-controls">
          {!live && <button type="button" className="small ghost" onClick={() => seek(last)}><SkipForward size={15} />{t('meetings.latest')}</button>}
          <button type="button" className="ghost" aria-label={t('meetings.previous')} disabled={index <= 0}
            onClick={() => seek(index - 1)}><ChevronLeft size={16} /></button>
          <span dir="ltr">{number(index + 1)} / {number(last + 1)}</span>
          <button type="button" className="ghost" aria-label={t('meetings.next')} disabled={index === last}
            onClick={() => seek(index + 1)}><ChevronRight size={16} /></button>
          <button type="button" className="ghost" aria-label={playing ? t('meetings.stopReplay') : details.replay ?? t('meetings.replay')} onClick={() => {
            if (!playing && live) select(groups[0][0].id)
            setPlaying(!playing)
          }}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        </div>}
      </div>
    </div>
  </section>
}
