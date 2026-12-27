// Single invocation for scoped agy print sessions. The gateway owns validation and authorization.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export type IIParkMcpServerId =
  | 'iipark-memory'
  | 'iipark-skill'
  | 'iipark-board'
  | 'iipark';

export const ALLOWED_IIPARK_MCP_SERVERS: ReadonlySet<IIParkMcpServerId> = new Set([
  'iipark-memory',
  'iipark-skill',
  'iipark-board',
  'iipark',
]);

export const MEMORY_MCP_TOOLS: ReadonlySet<string> = new Set([
  'search_memory',
  'list_memory_summaries',
  'get_memories',
  'save_memory',
  'update_memory',
]);

export const SKILL_MCP_TOOLS: ReadonlySet<string> = new Set([
  'search_skill',
  'read_skill',
  'save_skill',
  'update_skill',
]);

export const BOARD_MCP_TOOLS: ReadonlySet<string> = new Set([
  'get_requirement_context',
  'post_requirement_note',
  'search_requirement_group',
  'list_requirements',
  'list_sprints',
  'list_requirement_templates',
  'list_team_members',
  'create_requirement',
  'update_requirement',
  'transition_requirement_stage',
  'submit_stage_handoff',
  'dispatch_stage_tasks',
  'create_sprint',
]);

export const ALLOWED_IIPARK_MCP_TOOLS: ReadonlySet<string> = new Set([
  ...MEMORY_MCP_TOOLS,
  ...SKILL_MCP_TOOLS,
  ...BOARD_MCP_TOOLS,
]);

export interface ParsedIIParkMcpToolRef {
  server: IIParkMcpServerId;
  toolName: string;
}

export interface ResolvedAgyMcpInvocation extends ParsedIIParkMcpToolRef {
  url: string;
  token: string;
}

export function normalizeIIParkMcpServer(raw: string): IIParkMcpServerId | null {
  const cleaned = raw.trim().toLowerCase().replace(/^mcp(?:__|_|[:/])/, '');
  switch (cleaned) {
    case 'iipark-memory':
    case 'iipark_memory':
    case 'iiparkmemory':
      return 'iipark-memory';
    case 'iipark-skill':
    case 'iipark_skill':
    case 'iiparkskill':
      return 'iipark-skill';
    case 'iipark-board':
    case 'iipark_board':
    case 'iiparkboard':
      return 'iipark-board';
    case 'iipark':
      return 'iipark';
    default:
      return null;
  }
}

function inferServerForTool(toolName: string): IIParkMcpServerId | null {
  if (MEMORY_MCP_TOOLS.has(toolName)) return 'iipark-memory';
  if (SKILL_MCP_TOOLS.has(toolName)) return 'iipark-skill';
  if (BOARD_MCP_TOOLS.has(toolName)) return 'iipark-board';
  return null;
}

function isToolAllowedOnServer(server: IIParkMcpServerId, toolName: string): boolean {
  switch (server) {
    case 'iipark-memory':
      return MEMORY_MCP_TOOLS.has(toolName);
    case 'iipark-skill':
      return SKILL_MCP_TOOLS.has(toolName);
    case 'iipark-board':
      return BOARD_MCP_TOOLS.has(toolName);
    case 'iipark':
      return ALLOWED_IIPARK_MCP_TOOLS.has(toolName);
  }
}

/**
 * Parses bare or server-qualified tool references (e.g. `search_memory`,
 * `iipark-memory/save_memory`, `mcp_iipark-memory_save_memory`,
 * `mcp__iipark_skill__save_skill`, `mcp_iipark-skill_read_skill`,
 * `iipark-board:get_requirement_context`, `iipark/read_skill`) against the
 * Option A capability MCP allowlist (`iipark-memory`, `iipark-skill`, `iipark-board`).
 */
export function parseIIParkMcpToolRef(rawName: string | undefined): ParsedIIParkMcpToolRef | null {
  const trimmed = rawName?.trim();
  if (!trimmed) return null;

  const withoutMcpPrefix = trimmed.replace(/^mcp(?:__|_|[:/])/i, '');

  // Support `<server>__<tool>`, `<server>/<tool>`, `<server>:<tool>`, or `<server>.<tool>`
  const qualified = /^([a-z0-9_-]+)(?:__|\/|:|\.)([a-z0-9_]+)$/i.exec(withoutMcpPrefix);
  if (qualified) {
    const server = normalizeIIParkMcpServer(qualified[1]!);
    const toolName = qualified[2]!.toLowerCase();
    if (!server || !isToolAllowedOnServer(server, toolName)) {
      return null;
    }
    return { server, toolName };
  }

  // Support single-underscore AGY eager format: `mcp_iipark-memory_save_memory`, `mcp_iipark-skill_read_skill`
  const singleUnderscore =
    /^(iipark[-_]memory|iiparkmemory|iipark[-_]skill|iiparkskill|iipark[-_]board|iiparkboard|iipark)_([a-z0-9_]+)$/i.exec(
      withoutMcpPrefix,
    );
  if (singleUnderscore) {
    const server = normalizeIIParkMcpServer(singleUnderscore[1]!);
    const toolName = singleUnderscore[2]!.toLowerCase();
    if (!server || !isToolAllowedOnServer(server, toolName)) {
      return null;
    }
    return { server, toolName };
  }

  const bareTool = withoutMcpPrefix.toLowerCase();
  const inferredServer = inferServerForTool(bareTool);
  if (!inferredServer) {
    return null;
  }
  return { server: inferredServer, toolName: bareTool };
}

export function resolveAgyMcpInvocation(
  rawName: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedAgyMcpInvocation | null {
  const parsed = parseIIParkMcpToolRef(rawName);
  if (!parsed) return null;

  const canonicalCategory = inferServerForTool(parsed.toolName) ?? parsed.server;
  let url: string | undefined;
  let token: string | undefined;

  if (canonicalCategory === 'iipark-memory') {
    url = env.IIPARK_MEMORY_MCP_URL || env.IIPARK_MCP_URL;
    token = env.IIPARK_MEMORY_MCP_TOKEN || env.IIPARK_MCP_TOKEN;
  } else if (canonicalCategory === 'iipark-skill') {
    url = env.IIPARK_SKILL_MCP_URL || env.IIPARK_MCP_URL;
    token = env.IIPARK_SKILL_MCP_TOKEN || env.IIPARK_MCP_TOKEN;
  } else if (canonicalCategory === 'iipark-board') {
    url = env.IIPARK_BOARD_MCP_URL || env.IIPARK_MCP_URL;
    token = env.IIPARK_BOARD_MCP_TOKEN || env.IIPARK_MCP_TOKEN;
  } else {
    url = env.IIPARK_MCP_URL;
    token = env.IIPARK_MCP_TOKEN;
  }

  if (!url?.trim() || !token?.trim()) {
    return null;
  }

  return {
    ...parsed,
    url: url.trim(),
    token: token.trim(),
  };
}

async function call() {
  const [rawName, mode] = process.argv.slice(2);
  if (mode && mode !== '--schema') {
    throw new Error();
  }
  const invocation = resolveAgyMcpInvocation(rawName, process.env);
  if (!invocation) {
    throw new Error();
  }
  const { toolName: name, url, token } = invocation;
  const request = mode === '--schema'
    ? { method: 'tools/list' }
    : { method: 'tools/call', params: { name, arguments: z.record(z.unknown()).parse(JSON.parse(readFileSync(0, 'utf8'))) } };
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...request }),
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error();
  const { result } = z.object({
    result: z.object({
      tools: z.array(z.object({ name: z.string(), inputSchema: z.record(z.unknown()) })).optional(),
      content: z.array(z.object({ text: z.string() })).optional(),
      isError: z.boolean().optional(),
    }),
  }).parse(await response.json());
  const output = mode === '--schema'
    ? JSON.stringify(result.tools?.find(item => item.name === name)?.inputSchema)
    : result.content?.[0]?.text;
  if (typeof output !== 'string' || output.includes(token)) throw new Error();
  process.stdout.write(output + '\n');
  if (result.isError) process.exitCode = 1;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]!) === fileURLToPath(import.meta.url);

if (isMainModule) {
  call().catch(() => {
    // Do not print the failed request, raw upstream errors, environment or stdin.
    process.stderr.write('IIPark tool unavailable or invalid input.\n');
    process.exitCode = 1;
  });
}
