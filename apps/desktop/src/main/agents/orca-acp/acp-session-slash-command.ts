// Orca 1.4.321 · src/main/acp/options/acp-session-slash-command.ts · MIT (ORCA-LICENSE)
// Orca acp/options/acp-session-slash-command.ts and acp/acp-dialects, adapted to
// IIPark's AgentNativeCommand. Only command IDs and structured provider metadata are used.
import type { AgentKind, AgentNativeCommand } from '../../../shared/types.js'

type AcpKind = Exclude<AgentKind, 'codex'>
type AvailableCommand = {
  name: string
  description: string
  input?: { hint: string }
  _meta?: { type?: unknown; kiro?: { type?: unknown } }
}

type AcpDialect = {
  withheldCommands?: readonly string[]
  skillDescription?: (command: AvailableCommand) => string | null
}

const dialects: Partial<Record<AcpKind, AcpDialect>> = {
  // These reset the provider conversation, change the shared login or bypass a permission decision.
  antigravity: { withheldCommands: ['logout'] },
  copilot: { withheldCommands: ['allow-all', 'permissions', 'autopilot'] },
  hermes: { withheldCommands: ['compress', 'reset'] },
  workbuddy: {
    withheldCommands: ['clear', 'new', 'fork', 'branch'],
    skillDescription: command => command._meta?.type === 'skill' ? command.description : null
  },
  kiro: {
    skillDescription: command => command._meta?.kiro?.type === 'skill' ? command.description : null
  },
  kimi: {
    skillDescription: ({ name, description }) => name.startsWith('skill:') ? description : null
  }
}

export function isAcpWithheldCommand(kind: AcpKind, name: string): boolean {
  return dialects[kind]?.withheldCommands?.includes(name.toLowerCase()) ?? false
}

export function acpSessionSlashCommand(
  command: AvailableCommand,
  agentType: AcpKind
): AgentNativeCommand {
  const skillDescription = dialects[agentType]?.skillDescription?.(command) ??
    (command._meta?.type === 'skill' ? command.description : null)
  return {
    agentType,
    name: command.name,
    kind: skillDescription === null ? 'workflow' : 'skill',
    description: skillDescription ?? command.description,
    ...(command.input?.hint ? { inputHint: command.input.hint } : {})
  }
}

// agy concatenates text blocks without a separator and scans context for command syntax.
const CONTEXT_COMMAND_SLASH = /(^|[\s\u0085])\/(?=[^\s\u0085/]+(?![^\s\u0085]))/g
export function escapeAgyContextCommands(text: string): string {
  return text.replace(CONTEXT_COMMAND_SLASH, '$1/\u200b')
}

// Orca shared/agent-session/requests/acp-command-text, applied before building the ACP blocks.
const COMMAND_SPACE = /[\p{White_Space}\u0085\u001C-\u001F\uFEFF]/u
const LEADING_SPACE = new RegExp(`^${COMMAND_SPACE.source}+`, 'u')

export function acpCommandName(raw: string): string | undefined {
  const text = raw.replace(LEADING_SPACE, '')
  return text.startsWith('/') ? text.slice(1).split(COMMAND_SPACE, 1)[0] : undefined
}
