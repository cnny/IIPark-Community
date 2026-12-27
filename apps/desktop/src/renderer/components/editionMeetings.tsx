import type { CompanyStreamEvent, Meeting, MeetingMessage, MeetingSummary } from '../../shared/company.js'
import type { IIParkStore } from '../state/store.js'
import type { MeetingPerson } from '../state/logic.js'

export type DetailView = never

export function readDetail(store: IIParkStore, id: string, _alternate: boolean, _view?: DetailView) {
  return store.meetingGet(id)
}

export function refreshDetail(_event: CompanyStreamEvent, _id: string, _alternate: boolean, _current?: Meeting) {
  return false
}

export function customControls(_meeting: Meeting | undefined) { return false }
export function canRemove(_ids: string[]) { return true }
export function responseChoice(_message: MeetingMessage): string | undefined { return undefined }
export function meetingAttention(_meeting: MeetingSummary): string | undefined { return undefined }
export function useAdditionalParticipant(_detail?: Meeting): MeetingPerson | undefined { return undefined }
export function activitySource(_detail: Meeting, summary: MeetingSummary | Meeting) { return summary }

interface ControlProps {
  detail: Meeting
  selectedTurn?: string
  names: Map<string, string>
  busy: boolean
  changeView: (next: DetailView) => void
}

export function DetailControls(_props: ControlProps) { return null }
