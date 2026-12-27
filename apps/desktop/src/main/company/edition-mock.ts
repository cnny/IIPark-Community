import type { MockProfileEdit } from './mock.js'
import { assertCampusCapacity } from '../../shared/campusLayout.js'
import { COMPANY_PRESETS } from '../../shared/company.js'
import type {
  CompanyCommandResult, CompanyRuntimeSnapshot, CompanyStreamEvent, EditionCommand
} from '../../shared/company.js'

export function mockMeetingFields(_meeting: unknown) { return {} }
export function mockCandidateAvatar(index: number) {
  return structuredClone(COMPANY_PRESETS[index % COMPANY_PRESETS.length].avatar)
}
export function mockHireFields() { return {} }
export function mockHireResult(_cmd: unknown) { return {} }
export function applyMockPreferences(_config: unknown, _cmd: unknown) {}
export function checkMockSpace(rooms: CompanyRuntimeSnapshot['layout']['rooms'], _config: unknown, additional = 0) {
  assertCampusCapacity(rooms, additional)
}

export function createMockCommands(
  spaceKey: string, getState: () => CompanyRuntimeSnapshot | null,
  emitMock: (event: CompanyStreamEvent) => void, nextSeq: (snapshot: CompanyRuntimeSnapshot) => number,
  editMockProfile: MockProfileEdit
) {
  return async (cmd: EditionCommand, snap: CompanyRuntimeSnapshot): Promise<CompanyCommandResult> => {
    if (cmd.action === 'update_employee') return editMockProfile(snap, cmd)
    throw new Error('Unsupported company command.')
  }
}
