/**
 * Default isolated Antigravity (AGY) application data directory name used for
 * space-scoped agent execution.
 */
export const DEFAULT_AGY_APP_DATA_DIR = 'iipark-agy';

export const AGENT_KINDS = [
  'codex',
  'antigravity',
  'claude',
  'hermes',
  'workbuddy',
  'qoder',
  'cursor',
  'opencode',
  'copilot',
  'kimi',
  'kiro',
] as const;

export type BuiltinAgentKind = (typeof AGENT_KINDS)[number];
export type CustomAgentKind = `acp-${string}`;
export type AgentKind = BuiltinAgentKind | CustomAgentKind;

export const CUSTOM_AGENT_ID_REGEX = /acp-[\p{L}\p{N}][\p{L}\p{N}_.-]{0,39}/u;
const CUSTOM_AGENT_KIND_REGEX = new RegExp(`^${CUSTOM_AGENT_ID_REGEX.source}$`, 'u');

// Only a stable name travels with a session. Launch details stay in local settings.
export function isCustomAgentKind(value: unknown): value is CustomAgentKind {
  return typeof value === 'string' && CUSTOM_AGENT_KIND_REGEX.test(value);
}

export const AGENT_NAMES: Record<BuiltinAgentKind, string> = {
  codex: 'Codex',
  antigravity: 'Antigravity',
  claude: 'Claude Code',
  hermes: 'Hermes',
  workbuddy: 'WorkBuddy',
  qoder: 'Qoder',
  cursor: 'Cursor',
  opencode: 'OpenCode',
  copilot: 'GitHub Copilot',
  kimi: 'Kimi Code',
  kiro: 'Kiro',
};

export function agentName(kind: AgentKind): string {
  return isCustomAgentKind(kind) ? kind.slice(4) : AGENT_NAMES[kind];
}

export function isAgentKind(value: unknown): value is AgentKind {
  return typeof value === 'string' && (Object.hasOwn(AGENT_NAMES, value) || isCustomAgentKind(value));
}

export const REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
