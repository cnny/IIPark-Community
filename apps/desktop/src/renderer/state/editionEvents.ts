import type { CompanyStreamEvent, MeetingSummary } from '../../shared/company.js'
import type { IIParkHud } from './store.js'

export function pendingMeeting(_meetings?: MeetingSummary[]): MeetingSummary | undefined {
  return undefined
}

export function cloneEditionHud(hud: IIParkHud): IIParkHud {
  return { ...hud }
}

export function applyEditionEvent(_hud: IIParkHud, _event: CompanyStreamEvent) {}
