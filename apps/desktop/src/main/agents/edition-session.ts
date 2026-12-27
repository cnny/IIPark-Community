import type { PreparedAgySessionOverlay } from './agy-adapter.js'
import type { SubagentMcpConfig } from './types.js'

type Continuation = { signature: string; update: string }
type OverlayParams = SessionOptions & { baseGeminiDir: string; meetingImages?: boolean; subagentMcp?: SubagentMcpConfig | null }
type BuildEntry = (config: SubagentMcpConfig) => Record<string, unknown>

export interface SessionOptions {}
export type AgentProfileFile = never

export function providerSession(_isolated: boolean, _continuation?: Continuation): SessionOptions {
  return {}
}

export function isolatedSession(_options: SessionOptions): boolean {
  return false
}

export function threadContinuation(_options: SessionOptions): Continuation | undefined {
  return undefined
}

export function prepareSessionOverlay(
  _options: OverlayParams, _preferred: string, _server: string, _buildEntry: BuildEntry
): PreparedAgySessionOverlay | undefined {
  return undefined
}
