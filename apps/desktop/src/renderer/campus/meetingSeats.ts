import { MEETING_ROOM_SEATS } from '../../shared/company.js'

export interface MeetingFacing {
  view: 'front' | 'frontSide' | 'side' | 'backSide' | 'back'
  mirror: boolean
}

export interface MeetingSeat {
  id: string
  /** The chair is separate from the numbered seats. */
  seat: number
  x: number
  y: number
  facing: MeetingFacing
}

// Resolve the inward direction on the floor before the campus projection
// flattens the ellipse. Draw the right-facing poses once and mirror on the left.
export function faceTable(x: number, y: number): MeetingFacing {
  const angle = Math.atan2(Math.abs(x - 450) / 350, (328 - y) / 144)
  const views = ['front', 'frontSide', 'side', 'backSide', 'back'] as const
  return { view: views[Math.round(angle * 4 / Math.PI)], mirror: x > 450 }
}

// The same six chairs in the meeting close-up and on the campus floor.
// Seat the host first, then fill opposite pairs without moving existing guests.
export const meetingChairs = [
  { x: 450, y: 174, campusX: 0, campusY: -15 },
  { x: 450, y: 462, campusX: 0, campusY: 27 },
  { x: 250, y: 204, campusX: -24, campusY: -12 },
  { x: 650, y: 440, campusX: 24, campusY: 24 },
  { x: 650, y: 204, campusX: 24, campusY: -12 },
  { x: 250, y: 440, campusX: -24, campusY: 24 }
].map(chair => ({ ...chair, facing: faceTable(chair.x, chair.y) }))

export function meetingTableSeats(ids: string[], hostId?: string) {
  const hasHost = !!hostId && ids.includes(hostId)
  const ordered = hasHost ? [hostId, ...ids.filter(id => id !== hostId)] : ids
  return ordered.slice(0, MEETING_ROOM_SEATS).map((id, i) => ({
    ...meetingChairs[i], id, seat: hasHost ? i : i + 1
  }))
}
