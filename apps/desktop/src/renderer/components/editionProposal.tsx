import type { ReactNode } from 'react'
import type { AvatarSpec, EditionFields, SecretaryCard } from '../../shared/company.js'
import type { IIParkHud } from '../state/store.js'

type Proposal = Extract<SecretaryCard['action'], { kind: 'meeting_proposal' }>

export interface SecretaryExtras {}

export function InterviewActions(_props: {
  secretary?: string; busy: boolean; draft: string; setDraft: (value: string) => void
  submit: (fields: EditionFields['Recruitment']) => void
}) {
  return null
}

export function preview(_extras: SecretaryExtras): AvatarSpec | undefined {
  return undefined
}

export function confirmation(_action: Proposal): string | undefined {
  return undefined
}

interface ProposalDetails {
  icon: ReactNode
  subtitle: ReactNode
  agenda: string
  chip: ReactNode
  facilitator: string
  progress: ReactNode
  confirm: string
  open: (id: string) => void
  label: string
}

export function proposalInfo(_action: Proposal, _id: string | undefined, _hud: IIParkHud | undefined,
  _extras: SecretaryExtras, _busy: boolean): ProposalDetails | undefined {
  return undefined
}
