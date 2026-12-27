import { SECRETARY_ID, type ActorState, type TaskSummary } from '../../shared/company.js'
import type { PublicStop, buildPublicWalks } from './publicWalk.js'
import type { Greeting } from './pixels.js'

// Running jobs can be delegated to robots while the employee's own pose is idle.
// A newly hired employee can also appear on the roster before its first frame.
export function isIdleEmployee(botId: string, actor: ActorState | undefined,
  tasks: readonly TaskSummary[] | undefined, hasRobots: boolean) {
  return botId !== SECRETARY_ID && (actor?.activity ?? 'idle') === 'idle' &&
    !actor?.taskCount && !actor?.robotCount && !tasks?.length && !hasRobots
}

interface Outing {
  readyAt: number
  stop?: PublicStop
  leaveAt?: number
  lastLeg?: boolean
  greeted?: boolean
  joining?: { id: string; until: number; initiated?: boolean }
}

export interface Stroller {
  z?: number
  botId: string
  x: number
  y: number
}

interface StrollTurn extends Greeting {
  speaker: string
  line: string
  seconds: number
}

export interface StrollDirector {
  inForeground?(): boolean
  available?(): boolean
  lookingFor?(walker: string): string | undefined
  chooseCompanion?(walker: string, candidates: readonly string[]): string | undefined
  begin(pair: [string, string], place?: string): {
    turns: StrollTurn[] | Promise<StrollTurn[] | undefined>
    finish?: (completed: boolean) => void
  } | undefined
}

interface Exchange {
  director: StrollDirector
  pair: [string, string]
  started: number
  requested: number
  turns?: StrollTurn[]
  index: number
  finish?: (completed: boolean) => void
}

// All times advance with the campus clock. There are no timers to outlive a
// visit, and work can take over the existing walk on the very next frame.
export class IdleStrolls {
  private readonly outings = new Map<string, Outing>()
  private stops: PublicStop[] = []
  private time = 0
  private nextDeparture = 0
  private candidate?: string
  private lastLandmark?: string
  private lastPair?: [string, string]
  private encounter?: Exchange

  reset() {
    this.outings.clear()
    this.nextDeparture = 0
    this.candidate = undefined
    this.lastLandmark = undefined
    this.lastPair = undefined
    this.cancel()
  }

  begin(dt: number, park: ReturnType<typeof buildPublicWalks>, ids: Iterable<string>,
    lookingFor?: StrollDirector['lookingFor']) {
    const { stops } = park
    this.time += dt
    const active = new Set(ids)
    // Give the longest-waiting employee the next turn regardless of desk order.
    this.candidate = undefined
    let earliest = this.time
    let invited: string | undefined
    for (const [id, outing] of this.outings) {
      if (!active.has(id)) {
        this.outings.delete(id)
        continue
      }
      if (!outing.stop && outing.readyAt <= earliest) {
        earliest = outing.readyAt
        this.candidate = id
      } else if (stops !== this.stops && outing.stop) {
        const old = outing.stop
        // A spot picked beside a peer need not be one of the regular stops.
        const current = stops.find(p => p.x === old.x && p.y === old.y && p.landmarkId === old.landmarkId) ??
          (!old.landmarkId && park.pick(old.x, old.y))
        if (current) outing.stop = current
        else this.outings.delete(id)
      }
      if (outing.joining && this.time < outing.joining.until) invited = outing.joining.id
    }
    const companion = invited && this.outings.get(invited)
    if (companion && !companion.stop && companion.readyAt <= this.time) this.candidate = invited
    // Give a walker who wants to see someone a chance to initiate, within
    // one departure interval. Never interrupt a walk or create an extra one.
    if (!invited && !this.encounter && lookingFor && this.time >= this.nextDeparture && this.candidate) {
      let best = Infinity
      for (const [id, outing] of this.outings) {
        if (outing.stop || outing.readyAt > this.time || outing.readyAt > earliest + 7 || outing.readyAt >= best) continue
        const wanted = lookingFor(id)
        const peer = wanted && this.outings.get(wanted)
        if (!peer || (peer.stop ? peer.greeted : peer.readyAt > this.time + 7)) continue
        this.candidate = id
        best = outing.readyAt
      }
    }
    this.stops = stops
  }

  plan(botId: string, available: boolean, atDesk: boolean, pause = 0,
    company?: { park: ReturnType<typeof buildPublicWalks>; idle: (id: string) => boolean;
      chooseCompanion?: StrollDirector['chooseCompanion'] }) {
    if (!available || !this.stops.length) {
      this.outings.delete(botId)
      return
    }
    const outing = this.outings.get(botId)
    if (!outing) {
      if (atDesk) {
        const delay = botId === SECRETARY_ID ? 45 + Math.random() * 45 : 2 + Math.random() * 2
        this.outings.set(botId, { readyAt: this.time + delay })
      }
      return
    }
    if (outing.stop) {
      if (outing.joining && (!company || outing.greeted || !company.idle(outing.joining.id) ||
          this.time >= outing.joining.until)) outing.joining = undefined
      if (pause && outing.leaveAt !== undefined) {
        outing.leaveAt = Math.max(outing.leaveAt + pause, this.time)
        return outing.stop
      }
      if (outing.joining) return outing.stop
      if (outing.leaveAt === undefined || this.time < outing.leaveAt) return outing.stop
      const next = !outing.lastLeg && this.choose(outing.stop)
      outing.leaveAt = undefined
      if (next) {
        outing.lastLeg = true
        outing.stop = next
        return next
      }
      outing.stop = undefined
      outing.readyAt = this.time + (botId === SECRETARY_ID ? 90 + Math.random() * 60 : 16 + Math.random() * 16)
      return
    }
    if (!atDesk || this.candidate !== botId || this.time < this.nextDeparture) return
    const stop = (company && !this.encounter && this.besidePeer(botId, company.park, company.idle, company.chooseCompanion)) || this.choose()
    if (!stop) {
      outing.readyAt = this.time + 2
      return
    }
    this.nextDeparture = this.time + 4 + Math.random() * 3
    // A secretary takes a short break at a single stop before returning to reception.
    outing.lastLeg = botId === SECRETARY_ID
    outing.greeted = false
    outing.stop = stop
    return stop
  }

  arrive(botId: string) {
    const outing = this.outings.get(botId)
    if (!outing?.stop || outing.leaveAt !== undefined) return false
    outing.leaveAt = this.time + 2.5 + Math.random() * 2.5
    return true
  }

  chatting(botId: string) {
    return this.encounter?.pair.includes(botId)
  }

  cancel(foregroundOnly = false) {
    const current = this.encounter
    if (foregroundOnly && !current?.director.inForeground) return
    this.encounter = undefined
    current?.finish?.(false)
  }

  // One exchange at a time. Recheck both people every frame so work takes precedence.
  meet(walkers: Stroller[], park: ReturnType<typeof buildPublicWalks>, director?: StrollDirector,
    landmarks?: { id: string; name: string }[]): { pair: [string, string]; turn?: StrollTurn; acting?: boolean } | undefined {
    const current = this.encounter
    if (current) {
      const [a, b] = current.pair.map(id => walkers.find(w => w.botId === id))
      if (!a || !b || current.director !== director || !park.withinReach(a, b)) {
        this.cancel()
        return
      }
      const elapsed = this.time - current.started
      if (!current.turns) {
        if (performance.now() - current.requested < 45_000) return { pair: current.pair }
        this.cancel()
        return
      }
      if (elapsed >= current.turns[current.index].seconds) {
        current.started = this.time
        current.index++
      }
      const turn = current.turns[current.index]
      if (turn) return { pair: current.pair, turn, acting: this.time - current.started < 0.85 }
      this.encounter = undefined
      current.finish?.(true)
      return
    }
    if (!director || director.available?.() === false) return
    for (let i = 0; i < walkers.length; i++) {
      const a = walkers[i]
      const first = this.outings.get(a.botId)
      if (!first?.stop || first.greeted) continue
      for (let j = i + 1; j < walkers.length; j++) {
        const b = walkers[j]
        const second = this.outings.get(b.botId)
        if (!second?.stop || second.greeted || Math.abs(a.x - b.x) < 22 || !park.withinReach(a, b)) continue
        if (director.chooseCompanion && ((first.joining && first.joining.id !== b.botId) ||
            (second.joining && second.joining.id !== a.botId))) continue
        first.greeted = second.greeted = true
        const pair: [string, string] = second.joining?.initiated && second.joining.id === a.botId
          ? [b.botId, a.botId] : [a.botId, b.botId]
        const placeId = second.stop.landmarkId && park.withinReach(b, second.stop) ? second.stop.landmarkId
          : first.stop.landmarkId && park.withinReach(a, first.stop) ? first.stop.landmarkId : undefined
        const place = placeId && landmarks?.find(l => 'landmark:' + l.id === placeId)?.name
        const script = director.begin(pair, place)
        if (!script) return
        const exchange: Exchange = { pair, director, index: 0, started: this.time, requested: performance.now(), finish: script.finish }
        this.encounter = exchange
        // Never await a writer on the canvas clock. A new walk cannot inherit a late script.
        const ready = (turns?: StrollTurn[]) => {
          if (this.encounter !== exchange) return
          if (!turns?.length || performance.now() - exchange.requested >= 45_000) return this.cancel()
          exchange.turns = turns
          exchange.started = this.time
        }
        if (Array.isArray(script.turns)) ready(script.turns)
        else void script.turns.then(ready, () => ready())
        return
      }
    }
  }

  // Pick a reachable public stop beside an idle colleague. Never reroute someone
  // already walking, or claim that two people met until their paths actually cross.
  private besidePeer(botId: string, park: ReturnType<typeof buildPublicWalks>, idle: (id: string) => boolean,
    chooseCompanion?: StrollDirector['chooseCompanion']) {
    if (chooseCompanion) {
      const outings = [...this.outings]
      const waiting = outings.find(([, other]) => other.joining)
      // A small park often has just one person outdoors at a time. An idle
      // colleague due to depart next can join without being pulled from work.
      if (waiting) {
        const [, host] = waiting
        if (host.joining!.id !== botId || !host.stop) return
        const stop = park.beside(host.stop, park.officeExit ?? host.stop)
        if (stop) host.joining!.until = this.time + 7
        else host.joining = undefined
        return stop
      }
      const candidates = outings.filter(([id, other]) => id !== botId && idle(id) &&
        (other.stop ? !other.greeted : other.readyAt <= this.time + 7))
      if (!candidates.length) return
      const selected = chooseCompanion(botId, candidates.map(([id]) => id))
      const peer = selected && candidates.find(([id]) => id === selected)?.[1]
      if (!selected || !peer) return
      const destination = peer.stop ?? this.choose()
      if (!destination) return
      const beside = park.beside(destination, park.officeExit ?? destination)
      if (!beside || outings.some(([, other]) => other !== peer && other.stop &&
        Math.hypot(beside.x - other.stop.x, beside.y - other.stop.y) < 48)) return
      const until = this.time + (peer.stop ? 7 : 14)
      this.outings.get(botId)!.joining = { id: selected, until, initiated: true }
      if (peer.stop) peer.joining = { id: botId, until }
      return peer.stop ? beside : destination
    }
    const peers = [...this.outings].filter(([id, outing]) =>
      id !== botId && outing.stop && !outing.greeted && idle(id))
    if (!peers.length) return
    const previous = this.lastPair
    this.lastPair = undefined
    const offset = Math.floor(Math.random() * peers.length)
    for (let i = 0; i < peers.length; i++) {
      const [id, peer] = peers[(offset + i) % peers.length]
      if (previous?.includes(botId) && previous.includes(id)) continue
      const stop = park.beside(peer.stop!, park.officeExit ?? peer.stop!)
      if (!stop || !park.withinReach(stop, peer.stop!)) continue
      if ([...this.outings.values()].some(other => other !== peer && other.stop &&
        Math.hypot(stop.x - other.stop.x, stop.y - other.stop.y) < 48)) continue
      this.lastPair = [botId, id]
      peer.joining = { id: botId, until: this.time + 7 }
      return stop
    }
  }

  private choose(from?: PublicStop) {
    const taken = [...this.outings.values()].flatMap(w => w.stop ?? [])
    const free = this.stops.filter(p =>
      (!from || Math.hypot(p.x - from.x, p.y - from.y) <= 340) &&
      !taken.some(q => (p.landmarkId && p.landmarkId === q.landmarkId) || Math.hypot(p.x - q.x, p.y - q.y) < 48))
    if (!free.length) return
    const sights = free.filter(p => p.landmarkId && p.landmarkId !== this.lastLandmark)
    const landmarks = sights.length ? sights : free.filter(p => p.landmarkId)
    const choices = landmarks.length ? landmarks : free
    const stop = choices[Math.floor(Math.random() * choices.length)]
    if (stop.landmarkId) this.lastLandmark = stop.landmarkId
    return stop
  }
}
