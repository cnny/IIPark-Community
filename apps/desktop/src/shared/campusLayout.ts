import { uiError } from './main-display.js'
import { CAMPUS_SIZE, GATE, project, type CampusCell } from './landmarkPaths.js'
import { MEETING_ROOM_ID, type RoomSlot, type RosterEntry } from './company.js'
export { CAMPUS_SIZE, plotCenter, type CampusCell } from './landmarkPaths.js'

// Mirror the gate across the campus axis. This anchor is outside the grid.
export const SERVICE_DECKS = { power: { u: GATE.v, v: GATE.u } }
export type ServiceDeck = keyof typeof SERVICE_DECKS
export const LIBRARY_ID = 'library'
export const LIBRARY_CELL: CampusCell = [2, 0]

export interface Placement {
  z?: number
  u: number
  v: number
  cells: CampusCell[]
  facing: 'left' | 'right'
}

export interface ServicePlot extends Placement {
  roomId: ServiceDeck
  kind: 'service'
  x: number
  y: number
}

export function servicePlot(roomId: ServiceDeck): ServicePlot {
  const { u, v } = SERVICE_DECKS[roomId]
  const [x, y] = project(u, v)
  return { roomId, kind: 'service', u: u / 74, v: v / 74, x, y, cells: [], facing: 'left' }
}

export interface CampusPlot extends Placement {
  roomId: string
  roomName?: string
  kind: 'boss' | 'meeting' | 'library' | 'studio'
  entry?: RosterEntry
  botId?: string
  pigmentIndex: number
}

// Keep each existing ring in place as new land is opened. The office's
// original cell is used last if the office has moved elsewhere.
export function campusBoard(size: number) {
  const cells: CampusCell[] = [[1, 0], [0, 1], [1, 1]]
  for (let k = 2; k < size; k++) {
    for (let i = 0; i < k; i++) cells.push([i, k], [k, i])
    cells.push([k, k])
  }
  cells.push([0, 0])
  return cells
}

export const board = campusBoard(CAMPUS_SIZE)

export function nextEmptyPlot(occupied: Set<string>) {
  return board.find(cell => !occupied.has(String(cell)))
}

export function assertCampusCapacity(rooms: RoomSlot[], additional = 0) {
  const extra = rooms.filter(room => room.kind === 'studio' && room.botId)
  if (2 + extra.length + additional > board.length) throw uiError('capacity', new Error('园区没有足够的空地。'))
}

export function orderedRooms(rooms: RoomSlot[], roster: RosterEntry[]) {
  const boss = rooms.find(r => r.kind === 'boss_office')
  const primary = rooms.find(r => r.kind === 'meeting_room' && r.id === MEETING_ROOM_ID)
  const order = new Map(rooms.map((r, index) => [r.id, { order: r.order, index }]))
  const fallback = { order: Number.POSITIVE_INFINITY, index: Number.POSITIVE_INFINITY }
  const studioRank = (entry: RosterEntry) => (entry.studioId ? order.get(entry.studioId) : undefined) ?? fallback
  const staff = roster.filter(r => !r.retired).sort((a, b) => {
    const rankA = studioRank(a)
    const rankB = studioRank(b)
    if (rankA.order !== rankB.order) return rankA.order - rankB.order
    return rankA.index - rankB.index
  })
  const plots: Omit<CampusPlot, keyof Placement>[] = [
    { roomId: boss?.id ?? 'boss', kind: 'boss', pigmentIndex: -1 },
    { roomId: MEETING_ROOM_ID, roomName: primary?.name, kind: 'meeting', pigmentIndex: -2 },
    { roomId: LIBRARY_ID, roomName: '图书馆', kind: 'library', pigmentIndex: -3 },
    ...staff.map((entry, i) => ({
      roomId: entry.studioId ?? 'studio-' + entry.botId, botId: entry.botId,
      entry, kind: 'studio' as const, pigmentIndex: i % 6
    }))
  ]
  return plots
}

export function campusPlots(rooms: RoomSlot[], roster: RosterEntry[]): CampusPlot[] {
  assertCampusCapacity(rooms)
  const plots = orderedRooms(rooms, roster)
  // Preserve the last studio on a full legacy board. The library is still available in Rooms.
  const hasSpace = plots.length <= board.length
  const cells = hasSpace ? board.filter(cell => String(cell) !== String(LIBRARY_CELL)) : board
  let next = 0
  return plots.filter(plot => hasSpace || plot.kind !== 'library').map(plot => {
    const cell: CampusCell = plot.kind === 'boss' ? [0, 0] : plot.kind === 'library' ? LIBRARY_CELL : cells[next++]
    return { ...plot, u: cell[0], v: cell[1], cells: [cell], facing: 'left' }
  })
}
