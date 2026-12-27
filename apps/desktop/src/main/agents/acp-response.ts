import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { redactSecretsInText } from '@iipark/protocol'
import type { ResponseResource, ThreadGoal } from '../../shared/types.js'
import { structured, uri as safeUri, visible } from './codex-response.js'

type RecordValue = Record<string, unknown>
function record(value: unknown): RecordValue | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : undefined
}
function string(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined
}
function display(value: unknown): string | undefined {
  const text = string(value)
  return text && redactSecretsInText(text)
}

export function nativeMediaLink(file: string, cwd: string, description?: string): RecordValue {
  const uri = URL.canParse(file) ? file : pathToFileURL(path.resolve(cwd, file)).href
  return { type: 'resource_link', uri, description }
}

// These agents publish the same ACP kind for very different operations.
// Use protocol fields only. In particular, Hermes doesn't send its tool name.
export function acpToolKind(agent: string, kind: string | undefined, name: string | undefined, input?: RecordValue) {
  if (name === 'generate_image') return 'image_generation'
  if (agent === 'cursor') {
    if (input?._toolName === 'generateImage') return 'image_generation'
    if (input?._toolName === 'generateVideo') return 'video_generation'
    if (input?._toolName === 'task') return 'subagent_collab'
    if (kind === 'search' && string(input?.searchTerm)) return 'webSearch'
    if (string(input?.providerIdentifier) && string(input?.toolName)) return 'mcp'
  }
  if ((agent === 'claude' || agent === 'workbuddy') && (name === 'Task' || name === 'Agent')) return 'subagent_collab'
  if (agent === 'workbuddy' && name === 'Bash') return 'execute'
  if (agent === 'opencode' && (name === 'subagent' || name === 'task')) return 'subagent_collab'
  if (((agent === 'claude' || agent === 'workbuddy') && name === 'WebSearch') ||
      (agent === 'opencode' && name === 'websearch')) return 'webSearch'
  if (agent === 'hermes' && kind === 'execute' && !string(input?.command)) return 'other'
  return kind
}

export function workBuddyMember(meta?: RecordValue) {
  const child = record(meta?.['codebuddy.ai/subagent'])
  return (child?.version === 1 ? string(child.sessionId) : undefined) ??
    (string(meta?.['codebuddy.ai/memberEvent']) ? 'member:' + meta?.['codebuddy.ai/memberEvent'] : undefined) ??
    string(meta?.['codebuddy.ai/parentToolCallId'])
}

export function workBuddyGoal(meta: RecordValue): ThreadGoal | null | undefined {
  const recap = record(meta['codebuddy.ai/goalRecap'])
  const active = record(meta['codebuddy.ai/goalStatus']) ?? record(recap?.active)
  if (active?.kind === 'cleared' || active?.kind === 'no-goal') return null
  const result = record(meta['codebuddy.ai/goalResult']) ?? (!active ? record(recap?.latest) : undefined)
  const value = result ?? active ?? record(meta['codebuddy.ai/goalProgress'])
  const objective = string(value?.condition)
  if (!value || !objective) return
  return {
    objective,
    status: result ? result.ok === true ? 'complete' : 'blocked' :
      value.kind === 'paused' || value.paused === true ? 'paused' : 'active',
    tokensUsed: typeof value.tokenDelta === 'number' ? value.tokenDelta : undefined,
    timeUsedSeconds: typeof value.durationMs === 'number' ? value.durationMs / 1000 : undefined
  }
}

export function workBuddyRoster(meta?: RecordValue) {
  const team = record(meta?.['codebuddy.ai/teamUpdate'])
  if (team?.type === 'member_status_change' && Array.isArray(team.members)) {
    return team.members.flatMap(value => {
      const member = record(value)
      const title = string(member?.name)
      const id = string(member?.sessionId) ?? string(member?.taskId)
      if (!title || !id) return []
      return [{ id, title, status: string(member?.status), description: string(member?.description),
        member: title, parent: undefined, root: undefined, call: undefined }]
    })
  }
  const child = record(meta?.['codebuddy.ai/subagent'])
  const id = string(child?.sessionId)
  if (child?.version !== 1 || !id || !string(child.status)) return []
  const member = string(record(child.teamMember)?.memberName)
  return [{
    id, member, title: string(child.agentNickname) ?? member ?? string(child.description),
    description: string(child.description), role: string(child.role), status: string(child.status),
    error: string(child.error), root: string(child.rootSessionId), parent: string(child.parentSessionId),
    call: string(child.parentToolCallId)
  }]
}

export function workBuddyResult(meta?: RecordValue) {
  const details = record(record(meta?.['codebuddy.ai'])?.toolMetaData)
  const progress = record(details?.mcpProgress)
  const ui = record(details?.mcpUi)
  const uri = safeUri(ui?.toolResourceUri)
  const result = record(ui?.toolResult)
  return {
    progress: typeof progress?.progress === 'number'
      ? [progress.progress + (typeof progress.total === 'number' ? ' / ' + progress.total : ''), string(progress.message)].filter(Boolean).join(' · ')
      : undefined,
    app: !ui || !visible(ui) || !uri?.startsWith('ui://') ? undefined : {
      title: display(ui.toolName) ?? display(ui.serverName) ?? uri, uri, kind: 'app' as const,
      text: display(ui.html), mimeType: string(ui.mimeType) ?? 'text/html'
    },
    result: ui && visible(ui) && result && visible(result) ? result : undefined,
    exitCode: record(meta?.['codebuddy.ai/rawResponse'])?.exitCode
  }
}

export function kiroMcpTitle(meta?: RecordValue) {
  const mcp = record(record(meta?.kiro)?.mcpTool)
  const identity = mcp?.version === 1 ? record(mcp.identity) : undefined
  const server = string(identity?.serverName)
  const tool = string(identity?.toolName)
  return server && tool ? `${server} · ${tool}` : undefined
}

export function hermesSources(output?: RecordValue): ResponseResource[] {
  const web = record(output?.data)?.web
  if (output?.success !== true || !Array.isArray(web)) return []
  return web.flatMap(entry => {
    const result = record(entry)
    const uri = safeUri(result?.url)
    if (!uri || !result || !visible(result)) return []
    return [{ title: display(result.title) ?? uri, uri, kind: 'source', description: display(result.description) }]
  })
}

/** ACP ContentBlock, including the MCP embedded-resource envelope. Binary
 * material goes to the attachment owner only. Never persist base64 on text. */
export function acpContent(value: unknown, receive?: (content: RecordValue) => boolean): {
  text?: string; resource?: ResponseResource; media?: boolean
} {
  if (typeof value === 'string') return { text: value }
  const block = record(value)
  if (!block || !visible(block)) return {}
  if (block.type === 'content') return acpContent(block.content, receive)
  if (block.type === 'terminal') {
    const id = string(block.terminalId)
    return id ? { resource: { title: id, kind: 'resource' } } : {}
  }
  if (block.type !== 'resource' && block.type !== 'resource_link') {
    if (block.type === 'image' || block.type === 'audio' || block.type === 'video') {
      if (receive?.(block)) return { media: true }
      return { resource: { title: string(block.mimeType) ?? block.type, kind: 'resource' } }
    }
    return { text: typeof block.text === 'string' ? block.text : undefined }
  }
  const resource = block.type === 'resource' ? record(block.resource) : block
  if (!resource || !visible(resource)) return {}
  const uri = safeUri(resource.uri)
  const mimeType = string(resource.mimeType)
  const blobType = mimeType?.split('/')[0]
  if (string(resource.blob) && (blobType === 'image' || blobType === 'audio' || blobType === 'video') &&
      receive?.({ type: blobType, data: resource.blob, mimeType })) return { media: true }
  if (block.type === 'resource_link' && uri?.startsWith('file:///') && receive?.(block)) return { media: true }
  const title = display(resource.title) ?? display(resource.name) ?? uri ?? mimeType
  if (!title) return {}
  return {
    resource: {
      title, uri, mimeType, kind: 'resource',
      description: display(resource.description), text: display(resource.text)
    }
  }
}

// Tool results can consist solely of structuredContent, e.g. MCP, or a raw
// object containing provider-specific diagnostics. Keep content blocks separate.
export function acpStructuredOutput(output: unknown, hasText: boolean): string | undefined {
  const raw = record(output)
  if (!raw || !visible(raw)) return
  const result = raw.structuredContent ?? (hasText ? undefined :
    Object.fromEntries(Object.entries(raw).filter(([k]) => k !== 'content' && k !== '_meta' && k !== 'metadata')))
  if (result == null || typeof result !== 'object' || !Object.keys(result).length) return
  return structured(result)
}

/** Hermes ACP returns delegate_task as a single JSON result, with child
 * entries correlated by task_index, not by the human-readable tool title. */
export function hermesDelegations(input?: RecordValue, output?: RecordValue) {
  const tasks = Array.isArray(input?.tasks) ? input.tasks : [input]
  if (!Array.isArray(output?.results) || typeof output.total_duration_seconds !== 'number') return []
  return output.results.flatMap(value => {
    const result = record(value)
    const index = result?.task_index
    if (!result || typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0) return []
    const task = record(tasks[index])
    const title = string(task?.goal)
    const status = string(result.status)
    if (!title || !status) return []
    return [{
      index, title, status: status === 'interrupted' ? 'cancelled' : status,
      role: string(task?.role) ?? string(input?.role), model: string(result.model),
      message: string(result.summary), error: string(result.error),
      calls: Array.isArray(result.tool_trace) ? result.tool_trace.flatMap(entry => {
        const trace = record(entry)
        const name = string(trace?.tool)
        if (!name || !trace || (trace.status !== 'ok' && trace.status !== 'error')) return []
        return [{ name, failed: trace.status === 'error' }]
      }) : []
    }]
  })
}
