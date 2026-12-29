import type { Meeting, MeetingBody, MeetingMessage, MeetingSummary, PersonActivity } from '../../shared/company.js'
import type { MeetingFacing, MeetingSeat } from '../campus/meetingSeats.js'

export type Background = undefined

export function stageDetails(_meeting: Meeting) {
  return { background: undefined, lighting: undefined, name: undefined, board: undefined, content: undefined, replay: undefined, locked: false }
}

export function describeAction(_body: MeetingBody): string | undefined { return undefined }
export function continuesTurn(_previous: MeetingMessage, _line: MeetingMessage) { return false }

export function stageSeats(_background: Background, _ids: string[], _host?: string): MeetingSeat[] | undefined {
  return undefined
}

export function stageLayout(_count: number) {
  return {
    viewProps: {}, style: { '--seat-scale': 1 }, allowZoom: true, maskTable: true,
    bubbleNudge: (_x: number, _y: number) => 0
  }
}

export function stageActivity(_meeting: Meeting, _summary: Meeting | MeetingSummary, _live: boolean,
  _lines: Map<string, MeetingMessage>, _start: number, _duration: number, _now: number) {
  return {
    focus: undefined,
    presentation: {},
    expiry: Infinity,
    participant: (_id: string, activity?: PersonActivity) => ({ activity, peer: undefined })
  }
}

export function seatOverlay(_background: Background, _body: MeetingBody, _line: MeetingMessage | undefined,
  _facing: MeetingFacing, _gaze: number, _count: number) {
  return { node: null, replacesBubble: false }
}
