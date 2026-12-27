import { assertCampusCapacity } from '../../shared/campusLayout.js'
import type { RoomSlot, SecretaryProfile } from '../../shared/company.js'

export interface EditionStorePort {}
export const storedProps = {}
export function validProfile(_entry: unknown) { return true }
export function validateRevisions(_entry: unknown, _isObject: unknown, _validLabel: unknown) {}
export function newProfileFields() { return {} }
export function rosterFields(_entry: unknown) { return {} }
export function applyProfileFields(_secretary: SecretaryProfile, _patch: unknown) {}
export function checkSpace(rooms: RoomSlot[], _store: EditionStorePort) { assertCampusCapacity(rooms) }
