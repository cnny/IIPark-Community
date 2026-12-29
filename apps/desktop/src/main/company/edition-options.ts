import type { SecretaryProfile } from '../../shared/company.js'

export type EditionEngineMethod = never
export type ProfileFieldsInput = Partial<
  Pick<SecretaryProfile, 'name' | 'title' | 'config' | 'avatar' | 'presetId' | 'persona'>
>
export function profileFields(_profile: ProfileFieldsInput): Record<string, never> { return {} }
export function meetingView(_input: { meetingId: string; view?: unknown }): undefined { return undefined }
