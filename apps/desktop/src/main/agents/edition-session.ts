import { createAgyOverlay } from './agy-session-storage.js'
import type { PreparedAgySessionOverlay } from './agy-adapter.js'
import type { SubagentMcpConfig } from './types.js'

type Continuation = { signature: string; update: string }
type OverlayParams = SessionOptions & { baseGeminiDir: string; meetingImages?: boolean; subagentMcp?: SubagentMcpConfig | null }
type BuildEntry = (config: SubagentMcpConfig) => Record<string, unknown>

export interface SessionOptions {
  isolatedToolOnly?: boolean
}
export type AgentProfileFile = 'config/agents/iipark-tool-only.md'

export function providerSession(
  isolated: boolean,
  _continuation?: Continuation,
  _opts?: { toolOnly?: boolean }
): SessionOptions {
  return isolated ? { isolatedToolOnly: true } : {}
}

export function isolatedSession(options: SessionOptions): boolean {
  return Boolean(options.isolatedToolOnly)
}

export function threadContinuation(_options: SessionOptions): Continuation | undefined {
  return undefined
}

export function prepareSessionOverlay(
  params: OverlayParams, preferred: string, OFFICE_TURN_SERVER: string, _buildEntry: BuildEntry
): PreparedAgySessionOverlay | undefined {
  if (!params.isolatedToolOnly) return undefined
  const { baseGeminiDir } = params
  const overlay = createAgyOverlay(baseGeminiDir, preferred, null)
  try {
    const officeTurnTools = params.subagentMcp?.officeTurnTools
    const hasTools = Boolean(officeTurnTools?.length)
    overlay.write('config/agents/iipark-tool-only.md', [
      '---',
      'name: iipark-tool-only',
      'description: IIPark isolated read-only tool turn',
      'tools: []',
      'excludeDefaultComponents: true',
      ...(hasTools ? ['inheritMcp: true'] : []),
      '---',
      hasTools
        ? `Use only the supplied context and the allowed ${OFFICE_TURN_SERVER} turn tools (${officeTurnTools!.join(', ')}). Do not invoke shell commands, filesystem tools, or any other native tools.`
        : 'Use only the supplied context and return a concise text answer. Do not invoke any tools.'
    ].join('\n'))
    return {
      agentName: 'iipark-tool-only',
      overlayDir: overlay.dir,
      skillsBaseDir: null,
      baseGeminiDir,
      verify: overlay.verify,
      verifyAsync: overlay.verifyAsync,
      cleanup: overlay.cleanup
    }
  } catch (error) {
    overlay.cleanup()
    throw error
  }
}
