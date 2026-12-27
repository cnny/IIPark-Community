import { BOSS_ID, type MeetingSummary, type PersonActivity } from '../../shared/company.js'
import { isObserver, participantResponse, requestsBoss, type ActivityFields } from './edition-activity.js'

export type MeetingActivitySource = Pick<MeetingSummary, 'status' | 'archived' | 'activeSpeakerIds' |
  'queuedSpeakerIds' | 'scene' | 'speech'> & ActivityFields

// Time belongs to the published utterance. Starting another model call doesn't restart it.
export function speechDuration(length: number) {
  return Math.max(3000, Math.min(22000, length * 118))
}

export function responseActivity(m: MeetingActivitySource, id: string): PersonActivity | undefined {
  if (m.archived || m.status !== 'active') return
  const thinking = id !== BOSS_ID && m.activeSpeakerIds.includes(id)
  return participantResponse(m, id, thinking ? 'thinking' : undefined)
}

export function meetingActivity(m: MeetingActivitySource, id: string, now: number): PersonActivity | undefined {
  const response = responseActivity(m, id)
  if (response && response !== 'thinking') return response
  const speech = m.speech
  const talking = speech && now < Date.parse(speech.at) + speechDuration(speech.length)
  if (talking && speech.ids.includes(id)) return 'speaking'
  if (response) return response
  const body = m.scene?.people?.[id]
  if (body?.eyes === 'closed' || isObserver(m.scene, id)) return
  if (body?.pose === 'raise') return 'request'
  if (body?.pose === 'write') return 'writing'
  if (talking || requestsBoss(m)) return 'listening'
}
