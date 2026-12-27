import { z } from 'zod'
import {
  MAX_MEETING_PEOPLE, type RoomId, type SecretaryAction, type SecretaryCard, type SecretaryThread
} from '../../shared/company.js'

export function dismissSecretaryCard(thread: SecretaryThread, card: SecretaryCard, at: string): void {
  if (thread.recruitment?.cardId === card.id) delete thread.recruitment
  card.status = 'dismissed'
  card.settledAt = at
  thread.updatedAt = at
}

export function dismissPendingDispatchPlans(thread: SecretaryThread, at: string, before?: SecretaryCard): void {
  for (const card of thread.cards) {
    // Direct sends reserve their position before async delivery. Later proposals belong to a different turn.
    if (card === before) break
    // Approval persists receipts before the first delegate. In-flight and retryable plans still say "pending".
    if (card.action.kind === 'dispatch_plan' && card.status === 'pending' && !card.result) {
      dismissSecretaryCard(thread, card, at)
    }
  }
}

export const MAX_PROJECTS_PER_MEETING = 8

export const llmMeetingProposalSchema = z.object({
  topic: z.string().trim().min(1).max(120),
  agenda: z.string().trim().min(1).max(2000).optional(),
  allEmployees: z.boolean().optional(),
  participantIds: z.array(z.string().trim().min(1)).max(MAX_MEETING_PEOPLE).default([]),
  projectIds: z.array(z.string().trim().min(1)).max(MAX_PROJECTS_PER_MEETING).default([]),
  openingPrompt: z.string().trim().min(1).max(2000).optional(),
  reason: z.string().trim().min(1).max(300)
})

export type MeetingProposal = Extract<SecretaryAction, { kind: 'meeting_proposal' }>

export interface ProposalOptions {
  rejectedNotice?: string
  extraSeats?: number
  validParticipants?: (active: number, total: number) => boolean
  fields?: Omit<MeetingProposal, 'kind' | 'topic' | 'participantIds' | 'projectIds' | 'reason'>
}

export interface ProposalCreation {
  invalid?: string
  requireAll?: boolean
  create?: (members: string[]) => Promise<{ meetingId: string; roomId?: RoomId | null }>
}
