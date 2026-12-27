import type { Meeting } from '../../shared/company.js'

export type MeetingAudience = unknown
export interface EditionMeetingDeps {}
export type DecisionDetail = {}
export function decisionFields(_deps: EditionMeetingDeps, _meeting: Meeting) {
  return {}
}
export const speakerGuidance: string[] = []

export function speakerContext(_deps: EditionMeetingDeps, _id: string | undefined) {
  return {}
}

export function publicMeeting(meeting: Meeting, _view?: MeetingAudience) {
  return structuredClone(meeting)
}

export function projectedOnly(_meeting: Meeting): boolean {
  return false
}

export function discussionSummary(meeting: Meeting) {
  const last = meeting.messages.at(-1)
  return {
    state: meeting, last,
    extras: last?.text && last.senderRole !== 'system'
      ? { speech: { at: last.at, ids: [last.senderId], length: last.text.length } } : {}
  }
}
