import type { MeetingScene, PersonActivity } from '../../shared/company.js'

export type ActivityFields = {}
export function requestsBoss(_meeting: ActivityFields) { return false }
export function isObserver(_scene: MeetingScene | undefined, _id: string) { return false }
export function participantResponse(_meeting: ActivityFields, _id: string, activity?: PersonActivity) {
  return activity
}
