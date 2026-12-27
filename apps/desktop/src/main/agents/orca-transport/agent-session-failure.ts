// Orca 1.4.321 · src/shared/agent-session/failures/agent-session-failure.ts · MIT (ORCA-LICENSE)
import { sliceAtCodeUnitLimit } from './surrogate-safe-text-slice.js'
export type ProviderDiagnosticAudience = 'person' | 'log'

export type ProviderDiagnostic = {
  text: string
  audience: ProviderDiagnosticAudience
}

/** Bound stderr dumps to the lease exit-reason cap so diagnostics always fit the record. */
export const MAX_PROVIDER_DIAGNOSTIC_CHARS = 512

export function providerDiagnostic(
  text: string,
  audience: ProviderDiagnosticAudience
): ProviderDiagnostic | undefined {
  const bounded = sliceAtCodeUnitLimit(text.trim(), MAX_PROVIDER_DIAGNOSTIC_CHARS).trim()
  return bounded ? { text: bounded, audience } : undefined
}

