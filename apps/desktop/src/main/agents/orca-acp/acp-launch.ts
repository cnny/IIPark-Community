// Orca 1.4.321 · src/main/acp/launch/acp-launch-registry.ts · MIT (ORCA-LICENSE)
// Orca 1.4.321, acp/launch/acp-launch-registry.ts and each provider's *-acp-launch-spec.ts.
// Only desktop ACP providers supported by IIPark are registered here. Custom arguments stay explicit.
import { childEnvironment } from '../agent-environment.js'
import type { BuiltinAgentKind } from '@iipark/protocol'

export const ACP_ARGS = {
  antigravity: ['acp'],
  claude: [], // IIPark uses the Claude Code ACP bridge
  hermes: ['acp'],
  // Do not let project settings replace the account endpoint or apiKeyHelper.
  workbuddy: ['--acp', '--setting-sources', 'user'],
  qoder: ['--acp'],
  cursor: ['--disable-auto-update', 'acp'],
  opencode: ['acp'], // OpenCode already creates a private server for ACP
  copilot: ['--acp'],
  kimi: ['acp'],
  kiro: ['acp', '--agent-engine', 'v3', '--auth-method', 'cli']
} satisfies Record<Exclude<BuiltinAgentKind, 'codex'>, string[]>

// Orca hostFolderAccountBinding.prepare. Take the home from the account selected by
// IIPark, never the host's login. Ancestor shells can contain unrelated provider secrets.
export async function acpProcessEnvironment(account: Record<string, string>): Promise<NodeJS.ProcessEnv> {
  return childEnvironment(account, undefined, true)
}
