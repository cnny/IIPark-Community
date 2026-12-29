import { AGENT_KINDS, REASONING_EFFORTS, isCustomAgentKind, type BuiltinAgentKind } from '@iipark/protocol/agents'
import type { AgentKind, AgentProvider, DedicatedProvider, EnabledAgents, ModelOption, ReasoningEffort } from './types.js'

export type ExternalAgent = Exclude<AgentKind, DedicatedProvider>
export type CliAccountProvider = Exclude<AgentProvider, DedicatedProvider>
export type LocalStatusProvider = 'claude' | 'copilot' | 'qoder' | 'cursor' | 'kiro'

// These CLIs offer explicit provider credentials without sharing an interactive
// terminal, system login, or a native credential store with the user's CLI.
export const KEY_PROVIDERS = {
  workbuddy: { variable: 'CODEBUDDY_API_KEY', docs: 'https://www.workbuddy.ai/docs/cli/iam' },
  qoder: { variable: 'QODER_PERSONAL_ACCESS_TOKEN', docs: 'https://docs.qoder.com/cli/authentication' },
  copilot: { variable: 'COPILOT_GITHUB_TOKEN', docs: 'https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/authenticate-copilot-cli' },
  kiro: { variable: 'KIRO_API_KEY', docs: 'https://kiro.dev/docs/cli/authentication/' }
} as const

export function usesProviderKey(kind: AgentKind): kind is keyof typeof KEY_PROVIDERS {
  return Object.hasOwn(KEY_PROVIDERS, kind)
}

export const AGENT_BINARIES: Record<BuiltinAgentKind, string> = {
  codex: 'codex',
  antigravity: 'agy',
  claude: 'claude-agent-acp',
  hermes: 'hermes',
  workbuddy: 'codebuddy',
  qoder: 'qoder',
  cursor: 'cursor-agent',
  opencode: 'opencode',
  copilot: 'copilot',
  kimi: 'kimi',
  kiro: 'kiro-cli'
}

// The executable is launched without a shell. Paths can contain spaces,
// but a PATH lookup accepts a single command name, never an argument list,
// UNC share, flag-like name, control characters, or dot traversal segments.
export function isCliBinaryReference(value: string): boolean {
  if (typeof value !== 'string') return false
  if (/[\u0000-\u001f\u007f]/.test(value)) return false
  const file = value.trim()
  if (!file || file.startsWith('-') || file === '.' || file === '..') return false
  // Reject UNC network paths (`\\server\share` or `//server/share`).
  if (/^(?:\\\\|\/\/)/.test(file)) return false
  return /^(?:\/(?!\/)|~[\\/]|[A-Za-z]:[\\/])/.test(file) || !/[\s\\/]/.test(file)
}

export function configuredAgents(enabled?: EnabledAgents): AgentKind[] {
  return [...AGENT_KINDS, ...Object.keys(enabled ?? {}).filter(isCustomAgentKind)]
}

export function agentEnabled(enabled: EnabledAgents | undefined, kind: AgentKind): boolean {
  return enabled?.[kind] ?? (!isCustomAgentKind(kind) && !usesProviderKey(kind) && !['opencode', 'kimi'].includes(kind))
}

export function hasManagedAccounts(kind: AgentKind): kind is AgentProvider {
  return AGENT_KINDS.some(id => id === kind)
}

// Codex and Antigravity own distinct adapter, quota and native credential paths.
export function isDedicatedProvider(kind: AgentKind): kind is DedicatedProvider {
  return kind === 'codex' || kind === 'antigravity'
}

// These CLIs expose a structured sign-in check without opening a login or a session.
export function hasLocalAccountStatus(kind: AgentKind): kind is LocalStatusProvider {
  return kind === 'claude' || kind === 'copilot' || kind === 'qoder' || kind === 'cursor' || kind === 'kiro'
}

export function agentRecord<T>(value: (kind: AgentKind) => T, enabled?: EnabledAgents): Record<AgentKind, T> {
  return Object.fromEntries(configuredAgents(enabled).map(kind => [kind, value(kind)])) as Record<AgentKind, T>
}

export const EFFORT_ORDER: readonly ReasoningEffort[] = REASONING_EFFORTS

/** Null is an unpinned choice. Resolve it against the actual model at dispatch. */
export function defaultModelEffort(model?: Pick<ModelOption, 'efforts'> | null): ReasoningEffort | null {
  return EFFORT_ORDER.find(value => model?.efforts?.includes(value)) ?? null
}

export function effortOptions(model?: ModelOption | null): (ReasoningEffort | null)[] {
  const list = Array.isArray(model?.efforts) ? model.efforts : []
  return list.length || model?.supportsDefaultEffort ? [null, ...list] : []
}
