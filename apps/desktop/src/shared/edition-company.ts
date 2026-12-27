import type { EmployeeWorkPatch } from './company.js'

// Edition-specific data is composed at compile time, without changing shared wire fields.
export const propRules = { trophy: {}, catbed: {} }
export type EditionEvent = never
export type EditionCommand = EmployeeWorkPatch & { action: 'update_employee'; botId: string }

export interface EditionFields {
  Recruitment: {}
  Confirmation: {}
  CompanyConfig: {}
  AvatarSpec: {}
  EmployeeProfile: {}
  RosterEntry: {}
  MeetingBody: {}
  MeetingScene: {}
  MeetingMessage: {}
  Meeting: {}
  MeetingSummary: {}
  CompanyRuntimeSnapshot: {}
  CompanyCommandResult: {}
  UI: {}
  Proposal: {}
  Hire: {}
  Secretary: {}
  Preferences: {}
  MeetingQuery: {}
}
