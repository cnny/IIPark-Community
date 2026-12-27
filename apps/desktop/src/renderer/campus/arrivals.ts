import {
  BOSS_ID, SECRETARY_ID, type AvatarSpec, type CompanyRuntimeSnapshot, type RosterEntry
} from '../../shared/company.js'
import type { LandmarkPaths } from '../../shared/landmarkPaths.js'
import { arrivalRoute, CHECK_IN, OFFICE_DESK_STEPS, sample } from './audienceWalk.js'
import { at, bodyArt, drawPerson, easeSmooth, line, motionDelta, oval, receptionAvatar, rect } from './pixels.js'

const firstTapAt = 0.68

interface Arrival {
  id: string
  name: string
  avatar?: AvatarSpec
  route: ReturnType<typeof arrivalRoute>
  tapAt: number
  late: boolean
}

export function startArrivals(
  snapshot: CompanyRuntimeSnapshot,
  pods: { roomId: string; entry?: RosterEntry; u: number; v: number }[],
  paths?: LandmarkPaths
) {
  const studios = pods.filter(p => p.entry)
  const late = studios.length && Math.random() < 0.2
    ? studios.splice(Math.floor(Math.random() * studios.length), 1)[0] : undefined
  if (late) studios.push(late)

  const interval = Math.max(0.36, Math.min(0.82, 5.6 / (studios.length + 2)))
  const people = new Map<string, Arrival>()
  const add = (id: string, name: string, avatar: AvatarSpec | undefined, route: Arrival['route'], late = false) => {
    const tapAt = firstTapAt + people.size * interval + (late ? 1.65 : 0)
    people.set(id, { id, name, avatar, route, tapAt, late })
    return tapAt
  }
  const { config, secretary } = snapshot
  add(SECRETARY_ID, secretary.name, receptionAvatar(secretary.avatar), arrivalRoute('secretary', paths))
  let lastTap = add(BOSS_ID, config.bossName, config.bossAvatar, arrivalRoute('boss', paths))
  for (const studio of studios) {
    const { botId, name, avatar } = studio.entry!
    lastTap = add(botId, name, avatar, arrivalRoute(studio, paths), studio === late)
  }
  return { people, interval, lastTap, elapsed: 0 }
}

export type ArrivalSequence = ReturnType<typeof startArrivals>

export function advanceArrivals(sequence: ArrivalSequence, dt: number, t = sequence.elapsed + dt) {
  const { people, interval, lastTap } = sequence
  sequence.elapsed += dt
  const elapsed = sequence.elapsed
  const sinceLast = elapsed - lastTap
  const hold = interval * 0.39
  const walkers = []
  let stamp
  for (const person of people.values()) {
    const { route, tapAt, late } = person
    const age = elapsed - tapAt
    // Even in a large team allow one full arm's reach between badges.
    const speed = Math.max(104, 64 / interval) * (late ? 2.1 : 1)
    // Anchor each gait at the badge scan so movement never changes the queue's timing.
    const approach = age < 0 ? -motionDelta(person.avatar, t - age, -age, late) * speed : 0
    if (approach < -174) continue
    const fork = route[1].distance
    const length = route.at(-1)!.distance
    const travelTime = age > hold ? motionDelta(person.avatar, t, age - hold, late) : 0
    const afterFork = travelTime - fork / speed
    const distance = afterFork > 0
      ? fork + afterFork * Math.max(speed, (length - fork) / 2.8)
      : travelTime * speed
    if (distance >= length) {
      people.delete(person.id)
      continue
    }
    const position = approach < 0
      ? { x: CHECK_IN[0] + approach, y: CHECK_IN[1] + approach / 2, z: 0, dir: 1 }
      : sample(route, distance, 1)
    const tapping = age >= 0 && age < hold
    if (age >= 0 && age < Math.min(interval, 0.72)) stamp = { name: person.name, late, age }
    const studio = person.id !== BOSS_ID && person.id !== SECRETARY_ID
    const door = studio ? easeSmooth(1 - Math.abs(distance - route.at(-3)!.distance) / 32) : 0
    const officeDoor = studio ? undefined : route.at(-OFFICE_DESK_STEPS)
    walkers.push({
      ...position, person, tapping, door, age, approach,
      passingGate: approach < 0 && approach > -92,
      atOffice: !studio && distance >= route.at(-OFFICE_DESK_STEPS - 1)!.distance,
      officeDoor: officeDoor ? easeSmooth(1 - Math.abs(distance - officeDoor.distance) / 32) : 0,
      behindDesk: distance >= route.at(-2)!.distance,
      inStudio: studio && distance >= route.at(-4)!.distance
    })
  }
  return {
    walkers: walkers.sort((a, b) => a.y - b.y),
    stamp,
    // Pull back after the first scan. Only the temporary check-in display fades away.
    closeUp: 1 - easeSmooth((elapsed - firstTapAt - hold) / 0.9),
    gateOpen: easeSmooth((elapsed - firstTapAt) / hold) * (1 - easeSmooth((sinceLast - hold - 0.54) / 0.42)),
    checkInAlpha: 1 - easeSmooth((sinceLast - 1.92) / 0.46)
  }
}

export type ArrivalWalker = ReturnType<typeof advanceArrivals>['walkers'][number]

export function drawArrival(ctx: CanvasRenderingContext2D, walker: ArrivalWalker, t: number) {
  const { x, y, dir, tapping, person, approach, age } = walker
  const running = person.late && !tapping
  at(ctx, x, y, () => {
    ctx.globalAlpha *= easeSmooth((approach + 174) / 30)
    oval(ctx, 0, 0, 10, 3, '#06112888')
    if (running) {
      // A few kicked-up puffs, with sweat trailing the head as it turns.
      const puffs = person.avatar && bodyArt(person.avatar) ? 0 : 3
      for (let i = 0; i < puffs; i++) {
        const p = (t * 3.8 + i / 3) % 1
        const dx = -dir * (9 + 17 * p)
        oval(ctx, Math.round(dx), Math.round(-4 * p), Math.round(3 - p * 2), 1, '#ffefd78a')
        line(ctx, dx, -25 - p * 8, dx - dir * 3, -28 - p * 8, '#83eaff', 2)
      }
      if (approach < -23) {
        const top = -55 + Math.round(2 * Math.sin(t * 19))
        rect(ctx, -2, top, 5, 9, '#ff784f')
        rect(ctx, -1, top, 2, 8, '#ffef93')
        rect(ctx, -1, top + 11, 3, 3, '#ffef93')
      }
    }
    const boss = person.id === BOSS_ID
    drawPerson(ctx, 0, 0, person.avatar, t, tapping ? 'raise' : running ? 'run' : 'walk',
      tapping ? (person.late ? 'focus' : 'smile') : '', dir, boss ? 1 : 0.94, 0, boss)
    if (tapping) {
      const card = 11 + Math.round(5 * easeSmooth(age / 0.09))
      rect(ctx, card, -23, 8, 10, '#112843')
      rect(ctx, card + 1, -22, 6, 8, '#fff9d8')
      rect(ctx, card + 1, -22, 6, 2, '#46d8c0')
      rect(ctx, card + 2, -17, 4, 1, '#867765')
    }
  })
}
