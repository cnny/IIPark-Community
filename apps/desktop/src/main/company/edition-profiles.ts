import { assertCampusCapacity } from '../../shared/campusLayout.js'
import type { EmployeeProfile, RoomSlot, SecretaryProfile } from '../../shared/company.js'

export interface EditionStorePort {}
export type SecretaryProfilePatchInput = Partial<
  Pick<SecretaryProfile, 'name' | 'title' | 'config' | 'avatar' | 'presetId' | 'persona'>
>
export const storedProps: Record<string, never> = {}
export function validProfile(_entry: Record<string, unknown>): boolean { return true }
export function validateRevisions(
  _entry: Record<string, unknown>,
  _isObject: (v: unknown) => v is Record<string, unknown>,
  _validLabel: (s: unknown) => boolean
): void {}
export function newProfileFields(): Record<string, never> { return {} }
export function rosterFields(_entry: EmployeeProfile): Record<string, never> { return {} }
export function applyProfileFields(
  _secretary: SecretaryProfile,
  _patch: SecretaryProfilePatchInput
): void {}
export function checkSpace(rooms: RoomSlot[], _store: EditionStorePort): void { assertCampusCapacity(rooms) }
