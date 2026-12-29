import type { AgentKind } from '../../shared/types.js'
import type { FastUtilityTurnInput } from './engine.js'

export class AgentEdition {}

export interface EditionReview {}

export function utilityPolicy(_agent: AgentKind, _review: FastUtilityTurnInput['review']): {
  limitMs?: number; renewOnTool?: boolean; isolatedDir?: string; update?: string; useFastModel?: boolean
} {
  return {}
}
