import type { MeetingSummary } from './company.js'

export const avatarKeys: string[] = []
export function readAvatarFields(_input: Record<string, unknown>): { ok: true; fields: {} } | { ok: false; error: string } {
  return { ok: true as const, fields: {} }
}
export type PropOptions = {}
export function propRestriction(_kind: string, _spec: unknown, _options?: PropOptions): string | undefined {
  return undefined
}
export function attends(_meeting: MeetingSummary): boolean { return false }
