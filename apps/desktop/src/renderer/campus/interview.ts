import { COMPANY_PRESETS, type AvatarSpec, type SecretaryThreadSummary } from '../../shared/company.js'
import { sample, type interviewRoute, type TravelStep } from './audienceWalk.js'
import { drawPerson, easeSmooth, oval } from './pixels.js'

interface Guest {
  threadId: string
  cardId?: string
  avatar: AvatarSpec
  distance: number
  greeting: number
  leaving: boolean
  reported: boolean
}

// Waiting-room guests are scenery. Only the secretary's actual proposal can
// wait at the desk or trigger a conversation with the owner.
export class Interview {
  private guest?: Guest
  private preset = Math.floor(Math.random() * COMPANY_PRESETS.length)

  advance(thread: SecretaryThreadSummary | undefined, watching: boolean,
    route: ReturnType<typeof interviewRoute>, dt: number, reduced: boolean,
    characters?: { travel(id: string, avatar: AvatarSpec, dt: number): TravelStep }) {
    const job = thread?.recruitment
    if (!thread || !job || job.stage === 'failed') {
      this.guest = undefined
      return
    }
    const candidate = job.stage === 'ready' ? job.avatar : undefined
    const cardId = candidate ? job.cardId ?? thread.id : undefined
    // Use the last stretch of the actual aisle, even if the office was moved or mirrored.
    const entrance = Math.max(0, route.length - 172)
    const fresh = !this.guest || this.guest.threadId !== thread.id
    if (fresh || (reduced && this.guest?.cardId !== cardId) ||
      (this.guest?.leaving && this.guest.distance <= entrance)) {
      this.guest = {
        threadId: thread.id, cardId,
        avatar: candidate ?? COMPANY_PRESETS[this.preset++ % COMPANY_PRESETS.length].avatar,
        distance: reduced || (fresh && candidate) ? route.length : entrance,
        greeting: 0, leaving: false, reported: false
      }
    }
    const guest = this.guest!
    if (!watching) guest.reported = false
    if (guest.cardId !== cardId || (!guest.cardId && guest.greeting > 1.65 && !reduced)) guest.leaving = true
    const id = 'interview:' + (guest.cardId ?? thread.id)
    const speed = guest.leaving ? 145 : 113
    const goal = guest.leaving ? entrance : route.length
    const remaining = goal - guest.distance
    if (remaining) {
      const timing = characters?.travel(id, guest.avatar, dt) ?? dt
      const step = typeof timing === 'number' ? timing : timing(Math.abs(remaining) / speed)
      guest.distance += Math.sign(remaining) * Math.min(Math.abs(remaining), speed * step)
    }
    const arrived = !guest.leaving && guest.distance >= route.length
    if (arrived) guest.greeting += dt
    const report = arrived && !!cardId && watching && !guest.reported && (reduced || guest.greeting >= 0.65)
    if (report) guest.reported = true
    const door = route.officeDoor!
    return {
      ...sample(route.points, guest.distance, guest.leaving ? -1 : 1),
      interview: true, id, avatar: guest.avatar, arrived, greeting: reduced ? 2 : guest.greeting,
      notify: report ? thread.id : undefined,
      opacity: easeSmooth((guest.distance - entrance) / 23),
      atOffice: guest.distance >= door.approach,
      officeDoor: easeSmooth(1 - Math.abs(guest.distance - door.distance) / 32),
      behindDesk: false, inStudio: false, onSofa: false
    }
  }
}

export type InterviewGuest = NonNullable<ReturnType<Interview['advance']>>

export function drawInterview(ctx: CanvasRenderingContext2D, person: InterviewGuest, time: number, side: number) {
  const { x, y, avatar, greeting, arrived, dir } = person
  ctx.save()
  ctx.globalAlpha *= person.opacity
  oval(ctx, Math.round(x), Math.round(y), 9, 3, '#06112888')
  drawPerson(ctx, x, y, avatar, time,
    !arrived ? 'walk' : greeting < .45 ? 'wave' : 'idle',
    arrived && greeting < .45 ? 'smile' : '', arrived ? -side : dir, .91, 0, false,
    !arrived ? undefined : greeting < 1.1 ? 'speaking' : 'listening',
    arrived ? 'side' : undefined)
  ctx.restore()
}
