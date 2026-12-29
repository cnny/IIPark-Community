import type { MockProfileEdit } from './mock.js'
import { assertCampusCapacity } from '../../shared/campusLayout.js'
import { COMPANY_PRESETS } from '../../shared/company.js'
import type {
  AvatarSpec, CompanyCommand, CompanyCommandResult, CompanyConfig,
  CompanyRuntimeSnapshot, CompanyStreamEvent, EditionCommand, Meeting
} from '../../shared/company.js'

export function mockMeetingFields(_meeting: Meeting): Record<string, never> { return {} }
export function mockCandidateAvatar(index: number): AvatarSpec {
  return structuredClone(COMPANY_PRESETS[index % COMPANY_PRESETS.length].avatar)
}
export function mockHireFields(): Record<string, never> { return {} }
export function mockHireResult(_cmd: Extract<CompanyCommand, { action: 'hire' }>): Record<string, never> { return {} }
export function applyMockPreferences(_config: CompanyConfig, _cmd: Extract<CompanyCommand, { action: 'set_ui' }>): void {}
export function checkMockSpace(
  rooms: CompanyRuntimeSnapshot['layout']['rooms'],
  _config: CompanyConfig,
  additional = 0
): void {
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
