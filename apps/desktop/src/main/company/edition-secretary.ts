import type { ProposalCreation, ProposalOptions, MeetingProposal } from './secretary-proposal.js'
import type { CardConfirmation, MeetingToolInput, SecretaryReply } from './secretary.js'
import type { OfficeTurnTool } from '../agents/office-turn-tools.js'
import type { AvatarSpec, CompanyQuery, EditionFields, Recruitment, SecretaryCardAction } from '../../shared/company.js'
import type { InterviewInput, InterviewPlan } from './recruitment.js'
import { uiError } from '../ui-error.js'

export interface EditionSecretaryDeps {}
export interface ProposalExtras {}

export function interviewInput(input: Extract<CompanyQuery, { action: 'recruit_next' }>): InterviewInput {
  if (Object.keys(input).some(key => !['action', 'spaceKey', 'threadId', 'cardId'].includes(key))) {
    throw uiError('companyAction', new Error('Unsupported company command.'))
  }
  return { fields: {} }
}

export function interviewPlan(current: Recruitment, _previous: SecretaryCardAction | undefined, _options: { zh: boolean; mock?: boolean }): InterviewPlan {
  return { request: current.request }
}

export function confirmedAvatar(avatar: AvatarSpec, _edits?: EditionFields['Confirmation']) {
  return avatar
}

export const secretaryGuide = {
  additionalRole: '',
  personalContext: '',
  approvalException: '',
  meetings: []
}

export function readSecretaryContext(_deps: EditionSecretaryDeps, _query: string) { return {} }
export function secretaryCatalog(_deps: EditionSecretaryDeps) { return {} }

export function appendSecretaryTools(
  _deps: EditionSecretaryDeps, _catalog: ReturnType<typeof secretaryCatalog>, _tools: OfficeTurnTool[],
  _prepare: (action: MeetingToolInput) => string
) {}

export function safeProposalFields(_action: MeetingToolInput, _isSecretFree: (text: string) => boolean) {
  return true
}

export function proposalOptions(
  _deps: EditionSecretaryDeps, _action: MeetingToolInput, _request: string, _requested: Set<string>, _zh: boolean
): ProposalOptions { return {} }

export function proposalCreation(
  _deps: EditionSecretaryDeps, _proposal: MeetingProposal, _cardId: string, _zh: boolean
): ProposalCreation { return {} }

export class SecretaryEdition {
  release(_threadId?: string) {}
  afterReply(_deps: EditionSecretaryDeps, _reply: SecretaryReply): CardConfirmation | undefined { return undefined }
}
