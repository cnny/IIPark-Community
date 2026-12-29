import { z } from 'zod';
import {
  AGENT_KINDS,
  CUSTOM_AGENT_ID_REGEX,
  REASONING_EFFORTS,
  isAgentKind,
  isCustomAgentKind,
  type AgentKind,
  type CustomAgentKind,
} from './agents.js';

export const ID_MAX_LENGTH = 128;
export const ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export const IdSchema = z
  .string()
  .min(1)
  .max(ID_MAX_LENGTH)
  .regex(
    ID_REGEX,
    'ID must start with an alphanumeric character and contain only A-Za-z0-9._:-',
  )
  .refine((value) => !value.includes('..'), {
    message: 'ID must not contain path traversal sequences ("..")',
  });

export const IsoDateTimeSchema = z
  .string()
  .max(64)
  .datetime({ offset: true });

export const HTTP_URL_MAX_LENGTH = 2048;
const URL_CONTROL_OR_WHITESPACE_RE = /[\x00-\x20\x7f]/;

/**
 * Strict HTTP(S) URL schema that rejects non-HTTP(S) schemes (e.g. javascript:, data:, file:),
 * whitespace/CR/LF/control characters (which WHATWG `new URL()` otherwise strips silently),
 * and embedded userinfo credentials.
 */
export const HttpUrlSchema = z
  .string()
  .min(1)
  .max(HTTP_URL_MAX_LENGTH)
  .refine((value) => !URL_CONTROL_OR_WHITESPACE_RE.test(value), {
    message: 'URL must not contain whitespace or control characters',
  })
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.hostname.length > 0 &&
          parsed.username === '' &&
          parsed.password === ''
        );
      } catch {
        return false;
      }
    },
    {
      message: 'URL must be a valid http:// or https:// URL without embedded credentials',
    },
  );

/**
 * String-aware boolean schema for HTTP query parameters.
 * Unlike `z.coerce.boolean()` (which turns `"false"` into `true`), this maps:
 * - booleans directly
 * - `'true' | '1' | 'yes'` (case-insensitive) -> `true`
 * - `'false' | '0' | 'no' | ''` (case-insensitive) -> `false`
 * - `1` -> `true`, `0` -> `false`
 * Any other value fails Zod boolean validation.
 */
export const QueryBooleanSchema = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
      return true;
    }
    if (
      normalized === 'false' ||
      normalized === '0' ||
      normalized === 'no' ||
      normalized === ''
    ) {
      return false;
    }
  }
  return value;
}, z.boolean());

const BuiltinAgentSchema = z.enum(AGENT_KINDS);

export const AgentKindSchema = z.union([BuiltinAgentSchema, z.custom<CustomAgentKind>(isCustomAgentKind)]);

export const ReasoningEffortSchema = z.enum(REASONING_EFFORTS);

export const REQUIREMENT_BOT_ID = 'iipark-requirement-bot';
export const REQUIREMENT_BOT_HANDLE = 'bot';

export const TeamRoleSchema = z.enum(['owner', 'admin', 'member', 'viewer']);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export const TEAM_ROLE_RANK: Record<TeamRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function hasMinimumRole(role: TeamRole, minimumRole: TeamRole): boolean {
  return TEAM_ROLE_RANK[role] >= TEAM_ROLE_RANK[minimumRole];
}

export const PaginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const ApiErrorSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const AuditLogSchema = z.object({
  id: IdSchema,
  teamId: IdSchema,
  actorUserId: IdSchema.nullable().optional(),
  actorDisplayName: z.string().nullable().optional(),
  actorNodeId: IdSchema.nullable().optional(),
  action: z.string().min(1),
  resourceType: z.string().min(1),
  resourceId: z.string().nullable().optional(),
  metadata: z.record(z.unknown()).default({}),
  createdAt: IsoDateTimeSchema,
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

export const SKILL_SLUG_REGEX = /^[a-z0-9][a-z0-9-_]{1,99}$/;

export interface AgentMentionParseResult {
  mentioned: boolean;
  targetAgentKind: AgentKind | null;
  rawMentions: string[];
}

/**
 * Strips fenced code blocks (``` or ~~~) and inline backtick code spans in
 * strictly O(n) worst-case time (zero regex backtracking).
 */
export function stripMarkdownCodeForMentionScan(content: string): string {
  if (!content.includes('`') && !content.includes('~')) return content;

  // Pass 1: Strip fenced code blocks line-by-line in O(n)
  const lines = content.split('\n');
  const keptLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;

    let start = 0;
    while (start < line.length && (line[start] === ' ' || line[start] === '\t')) {
      start += 1;
    }

    const ch = line[start];
    if (!inFence) {
      if (ch === '`' || ch === '~') {
        let end = start;
        while (end < line.length && line[end] === ch) {
          end += 1;
        }
        const runLen = end - start;
        if (runLen >= 3) {
          // CommonMark: backtick fence info strings cannot contain backticks
          const info = line.slice(end);
          if (ch === '~' || !info.includes('`')) {
            inFence = true;
            fenceChar = ch;
            fenceLen = runLen;
            keptLines.push(' ');
            continue;
          }
        }
      }
      keptLines.push(rawLine);
    } else {
      if (ch === fenceChar) {
        let end = start;
        while (end < line.length && line[end] === fenceChar) {
          end += 1;
        }
        if (end - start >= fenceLen) {
          let trailingOk = true;
          for (let k = end; k < line.length; k += 1) {
            if (line[k] !== ' ' && line[k] !== '\t') {
              trailingOk = false;
              break;
            }
          }
          if (trailingOk) {
            inFence = false;
            fenceChar = '';
            fenceLen = 0;
            continue;
          }
        }
      }
    }
  }

  const afterFences = keptLines.join('\n');
  if (!afterFences.includes('`')) {
    return afterFences;
  }

  // Pass 2: Strip inline backtick code spans in strictly O(n) per paragraph
  // (preventing a stray unclosed backtick from spanning across blank lines `\n\n`).
  const paragraphs = afterFences.split(/(\r?\n[ \t]*\r?\n)/);
  for (let p = 0; p < paragraphs.length; p += 2) {
    const para = paragraphs[p]!;
    if (!para.includes('`')) continue;

    const runs: Array<{ start: number; end: number; len: number }> = [];
    let idx = 0;
    while (idx < para.length) {
      if (para[idx] === '`') {
        const start = idx;
        while (idx < para.length && para[idx] === '`') {
          idx += 1;
        }
        runs.push({ start, end: idx, len: idx - start });
      } else {
        idx += 1;
      }
    }

    if (runs.length < 2) continue;

    const lastSeenByLen = new Map<number, number>();
    const nextSameLen = new Int32Array(runs.length).fill(-1);
    for (let r = runs.length - 1; r >= 0; r -= 1) {
      const len = runs[r]!.len;
      const next = lastSeenByLen.get(len);
      if (next !== undefined) {
        nextSameLen[r] = next;
      }
      lastSeenByLen.set(len, r);
    }

    const out: string[] = [];
    let pos = 0;
    let r = 0;
    while (r < runs.length) {
      const run = runs[r]!;
      const closeIdx = nextSameLen[r]!;
      if (closeIdx !== -1) {
        out.push(para.slice(pos, run.start), ' ');
        pos = runs[closeIdx]!.end;
        r = closeIdx + 1;
      } else {
        out.push(para.slice(pos, run.end));
        pos = run.end;
        r += 1;
      }
    }
    if (pos < para.length) {
      out.push(para.slice(pos));
    }

    paragraphs[p] = out.join('');
  }

  return paragraphs.join('');
}

const AGENT_MENTION_REGEX = new RegExp(
  String.raw`(?:^|[\s(（【\[,，。!！?？:;；])@((?:${AGENT_KINDS.join('|')}|agy|agent)\b|${CUSTOM_AGENT_ID_REGEX.source}(?![\p{L}\p{N}_.-]))`, 'giu',
);

export function extractAgentMentions(content: string): AgentMentionParseResult {
  const scannable = stripMarkdownCodeForMentionScan(content);
  const rawMentions: string[] = [];
  let targetAgentKind: AgentKind | null = null;
  let match: RegExpExecArray | null;

  AGENT_MENTION_REGEX.lastIndex = 0;
  while ((match = AGENT_MENTION_REGEX.exec(scannable)) !== null) {
    const token = isCustomAgentKind(match[1]) ? match[1] : match[1].toLowerCase();
    rawMentions.push(`@${token}`);
    if (!targetAgentKind) {
      if (isAgentKind(token)) targetAgentKind = token;
      else if (token === 'agy') targetAgentKind = 'antigravity';
    }
  }

  return {
    mentioned: rawMentions.length > 0,
    targetAgentKind,
    rawMentions: Array.from(new Set(rawMentions)),
  };
}

export interface GroupMentionParseResult {
  botMentioned: boolean;
  agentMentioned: boolean;
  targetAgentKind: AgentKind | null;
  rawMentions: string[];
}

const BOT_LATIN_MENTION_REGEX =
  /(?:^|[\s(（【\[,，。!！?？:;；])@(bot|iipark-bot|iipark_bot|iipark-assistant|iipark)(?=$|[\s)）】\],，。!！?？:;；/]|[^\w.-])/gi;
const BOT_CJK_MENTION_REGEX =
  /(?:^|[\s(（【\[,，。!！?？:;；])@(iipark\s*助手|需求助手|助手)(?=$|[\s,，。！？!?：:;；、()（）[\]【】<>《》「」『』"'/\\|~+=])/gi;

export function extractGroupMentions(content: string): GroupMentionParseResult {
  const scannable = stripMarkdownCodeForMentionScan(content);
  const agentResult = extractAgentMentions(scannable);
  const rawMentions: string[] = [...agentResult.rawMentions];
  let botMentioned = false;
  let match: RegExpExecArray | null;

  BOT_LATIN_MENTION_REGEX.lastIndex = 0;
  while ((match = BOT_LATIN_MENTION_REGEX.exec(scannable)) !== null) {
    botMentioned = true;
    rawMentions.push(`@${match[1].toLowerCase()}`);
  }

  BOT_CJK_MENTION_REGEX.lastIndex = 0;
  while ((match = BOT_CJK_MENTION_REGEX.exec(scannable)) !== null) {
    botMentioned = true;
    rawMentions.push(`@${match[1].replace(/\s+/g, ' ').trim()}`);
  }

  return {
    botMentioned,
    agentMentioned: agentResult.mentioned,
    targetAgentKind: agentResult.targetAgentKind,
    rawMentions: Array.from(new Set(rawMentions)),
  };
}

export const CANONICAL_GIT_REMOTE_REGEX =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\/[\p{L}\p{N}._~%+/-]+$/u;

const LOCAL_GIT_REMOTE_PATH_RE = /^(?:\/|~|\.\.?[\\/]|[A-Za-z]:[\\/]|\\\\|file:\/\/|ext::)/i;
const NETWORK_GIT_SCHEME_RE = /^(?:https?|ssh|git):\/\//i;
// Matches SCP-like syntax with explicit user: `git@host:org/repo.git`, `git@host:/org/repo.git`, `git@host:2222:org/repo.git`
const SCP_USER_GIT_REMOTE_RE =
  /^[^@/\s:]+@([a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?):(?:(\d{1,5}):)?(\/?[^\s\\]+)$/;
// Matches schemeless `host:port/org/repo.git` (dotted host, e.g. `gitlab.corp.com:8443/org/repo.git`)
const HOST_PORT_GIT_REMOTE_RE =
  /^([a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?):(\d{1,5})\/([^\s\\]+)$/;
// Matches `host:org/repo.git` or `host:/org/repo.git` (dotted host, never Windows drive letters)
const SCP_HOST_GIT_REMOTE_RE =
  /^([a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?):(\/?[^\s\\]+)$/;

function isValidPortNumber(portStr: string): boolean {
  const port = Number.parseInt(portStr, 10);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function cleanGitRepoPath(rawPath: string): string {
  return rawPath
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '')
    .replace(/\/{2,}/g, '/')
    .toLowerCase();
}

function hasPathTraversalSegment(repoPath: string): boolean {
  return repoPath.split('/').some((seg) => seg === '' || seg === '.' || seg === '..');
}

/**
 * Normalizes a Git remote URL (SSH, HTTPS, SCP-like, with or without .git suffix)
 * into a canonical lowercase identifier such as `github.com/org/repo`.
 * Returns an empty string when input is empty, a local filesystem path, or unparseable.
 */
export function normalizeGitRemote(raw: string | null | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed) || LOCAL_GIT_REMOTE_PATH_RE.test(trimmed)) {
    return '';
  }

  // Handle standard URL syntax: https://..., http://..., ssh://git@..., git://...
  if (trimmed.includes('://')) {
    if (!NETWORK_GIT_SCHEME_RE.test(trimmed)) {
      return '';
    }
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      const repoPath = cleanGitRepoPath(parsed.pathname);
      return host && repoPath && !hasPathTraversalSegment(repoPath)
        ? `${host}/${repoPath}`
        : '';
    } catch {
      return '';
    }
  }

  // Handle SCP-like syntax with explicit user: git@github.com:org/repo.git, git@host:/org/repo.git, git@host:2222:org/repo.git
  const scpUserMatch = SCP_USER_GIT_REMOTE_RE.exec(trimmed);
  if (scpUserMatch) {
    const host = scpUserMatch[1]!.toLowerCase();
    const port = scpUserMatch[2];
    if (port && !isValidPortNumber(port)) return '';
    const repoPath = cleanGitRepoPath(scpUserMatch[3]!);
    return repoPath && !hasPathTraversalSegment(repoPath) ? `${host}/${repoPath}` : '';
  }

  // Handle schemeless host:port/org/repo.git (requires dotted host)
  const hostPortMatch = HOST_PORT_GIT_REMOTE_RE.exec(trimmed);
  if (hostPortMatch && hostPortMatch[1]!.includes('.') && isValidPortNumber(hostPortMatch[2]!)) {
    const host = hostPortMatch[1]!.toLowerCase();
    const repoPath = cleanGitRepoPath(hostPortMatch[3]!);
    return repoPath && !hasPathTraversalSegment(repoPath) ? `${host}/${repoPath}` : '';
  }

  // Handle SCP-like syntax without user (requires dotted host, never Windows drive letters)
  const scpHostMatch = SCP_HOST_GIT_REMOTE_RE.exec(trimmed);
  if (scpHostMatch && scpHostMatch[1]!.includes('.')) {
    const host = scpHostMatch[1]!.toLowerCase();
    const repoPath = cleanGitRepoPath(scpHostMatch[2]!);
    return repoPath && !hasPathTraversalSegment(repoPath) ? `${host}/${repoPath}` : '';
  }

  if (trimmed.includes(':')) {
    return '';
  }

  // Fallback for already-normalized canonical strings like `github.com/org/repo`
  const cleaned = cleanGitRepoPath(trimmed);
  return cleaned && !hasPathTraversalSegment(cleaned) ? cleaned : '';
}

export interface ParseNetworkGitRemoteOptions {
  /**
   * When true, also accepts an already-normalized canonical network identifier
   * whose host contains a dot (e.g. `github.com/org/repo`), while still rejecting
   * local paths (`/Users/...`, `~/...`, `C:\...`, `file://...`) and bare non-FQDN paths.
   * Defaults to `false` (requires explicit `https://`/`http://`/`ssh://`/`git://` or SCP syntax).
   */
  allowCanonical?: boolean;
}

/**
 * Validates that a Git remote is a network repository (never a local path or `file://` URL)
 * and returns its canonical lowercase identifier (`host/org/repo`), or `null` when invalid.
 */
export function parseNetworkGitRemote(
  raw: string | null | undefined,
  options?: ParseNetworkGitRemoteOptions,
): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed || trimmed.length > 500 || /\s/.test(trimmed)) return null;
  if (LOCAL_GIT_REMOTE_PATH_RE.test(trimmed)) return null;

  let hasNetworkSyntax =
    NETWORK_GIT_SCHEME_RE.test(trimmed) || SCP_USER_GIT_REMOTE_RE.test(trimmed);
  if (!hasNetworkSyntax) {
    const hp = HOST_PORT_GIT_REMOTE_RE.exec(trimmed);
    if (hp && hp[1]!.includes('.') && isValidPortNumber(hp[2]!)) {
      hasNetworkSyntax = true;
    } else {
      const sh = SCP_HOST_GIT_REMOTE_RE.exec(trimmed);
      if (sh && sh[1]!.includes('.')) {
        hasNetworkSyntax = true;
      }
    }
  }

  if (!hasNetworkSyntax) {
    if (!options?.allowCanonical) return null;
    if (trimmed.includes('://') || trimmed.includes(':')) return null;
  }

  const normalized = normalizeGitRemote(trimmed);
  if (!normalized || normalized.length > 500 || !CANONICAL_GIT_REMOTE_REGEX.test(normalized)) {
    return null;
  }

  const slashIdx = normalized.indexOf('/');
  const host = slashIdx >= 0 ? normalized.slice(0, slashIdx) : '';
  const repoPath = slashIdx >= 0 ? normalized.slice(slashIdx + 1) : '';
  if (!host || !repoPath || hasPathTraversalSegment(repoPath)) {
    return null;
  }
  if (!hasNetworkSyntax && !host.includes('.')) {
    return null;
  }

  return normalized;
}

export function isNetworkGitRemote(
  raw: string | null | undefined,
  options?: ParseNetworkGitRemoteOptions,
): boolean {
  return parseNetworkGitRemote(raw, options) !== null;
}
