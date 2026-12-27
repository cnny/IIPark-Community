import { redactSecretsInText } from '@iipark/protocol'
import { MIMEType } from 'node:util'
import type { LocalMessageBlock, ResponseResource } from '../../shared/types.js'
import { isProviderRecord as record } from './orca-transport/provider-json-record.js'

type ToolResult = Pick<Extract<LocalMessageBlock, { type: 'tool_call' }>, 'resources' | 'structuredOutput' | 'output'>
type MediaReceiver = (index: number, content: unknown) => boolean

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

export function visible(value: Record<string, unknown>): boolean {
  const audience = record(value.annotations) ? value.annotations.audience : undefined
  return audience == null || (Array.isArray(audience) && audience.includes('user'))
}

// Resource identifiers are data, not a request to fetch or run an MCP app.
export function uri(value: unknown): string | undefined {
  const candidate = text(value)
  if (!candidate || !/^(?:https?|file|ui):\/\//i.test(candidate)) return
  try {
    const url = new URL(candidate)
    if (!url.username && !url.password && redactSecretsInText(candidate) === candidate) return candidate
  } catch { /* Not a usable resource link. */ }
}

export function structured(value: unknown): string | undefined {
  if (value == null) return
  // _meta is for the MCP app itself. Do not persist credentials, opaque
  // encrypted outputs, or copies of inline media in tool-result JSON.
  const json = JSON.stringify(value, (key, item) => {
    if (key === '_meta' || key === 'encrypted_content' || key === 'blob') return undefined
    if (/^(?:authorization|proxy-authorization|password|api[_-]?key|(?:access|refresh|id)[_-]?token|token|client[_-]?secret|cookie|set-cookie|CODEBUDDY_API_KEY|QODER_PERSONAL_ACCESS_TOKEN|COPILOT_GITHUB_TOKEN|KIRO_API_KEY)$/i.test(key)) return undefined
    if (record(item) && (!visible(item) || item.type === 'encrypted_content')) return undefined
    if (record(item) && ['image', 'audio', 'video'].includes(String(item.type)) && typeof item.data === 'string') {
      return { type: item.type, mimeType: item.mimeType }
    }
    if (typeof item === 'string' && /^data:[^,]*;base64,/i.test(item)) return '[media]'
    return item
  }, 2)
  return json && redactSecretsInText(json)
}

export function codexMemoryResources(item: Record<string, unknown>): ResponseResource[] | undefined {
  const citation = item.memoryCitation
  if (!record(citation) || !Array.isArray(citation.entries)) return
  const resources: ResponseResource[] = []
  for (const entry of citation.entries) {
    if (!record(entry) || typeof entry.path !== 'string' || !entry.path) continue
    const line = Number.isInteger(entry.lineStart) && Number.isInteger(entry.lineEnd)
      ? ':' + entry.lineStart + (entry.lineEnd === entry.lineStart ? '' : '–' + entry.lineEnd) : ''
    resources.push({ kind: 'memory', title: entry.path + line, description: text(entry.note) })
  }
  return resources.length ? resources : undefined
}

export function codexSearchInput(item: Record<string, unknown>): string | undefined {
  const action = record(item.action) ? item.action : {}
  const queries = Array.isArray(action.queries) ? action.queries.map(text) : []
  return [...new Set([text(item.query), text(action.query), ...queries, uri(action.url), text(action.pattern)]
    .filter(Boolean))].join('\n') || undefined
}

export function codexSearchResult(item: Record<string, unknown>): ToolResult {
  const sources = new Map<string, ResponseResource>()
  const addSource = (value: unknown) => {
    if (!record(value) || !visible(value)) return
    const url = uri(value.url)
    if (!url || !/^https?:\/\//i.test(url)) return
    const previous = sources.get(url)
    sources.set(url, { kind: 'source', uri: url, title: text(value.title) ?? previous?.title ?? url,
      description: text(value.snippet) ?? text(value.description) ?? previous?.description })
  }
  if (record(item.action)) addSource(item.action)
  // ThreadItem.results is opaque JSON. Preserve other fields for inspection,
  // but only promote an explicit URL or a search metadata link to a source.
  if (Array.isArray(item.results)) {
    for (const result of item.results) {
      addSource(result)
      if (record(result) && visible(result) && Array.isArray(result.links)) result.links.forEach(addSource)
    }
  }
  return {
    resources: sources.size ? [...sources.values()] : undefined,
    structuredOutput: Array.isArray(item.results) && !item.results.length ? undefined : structured(item.results)
  }
}

function collectMedia(value: unknown, type: 'image' | 'audio', index: number,
  resources: ResponseResource[], receive?: MediaReceiver) {
  const url = text(value)
  if (!url) return
  const data = /^data:((image|audio)\/[a-z0-9.+-]+);base64,/i.exec(url)
  if (data && data[2] === type) {
    receive?.(index, { type, mimeType: data[1], data: url.slice(data[0].length) })
  } else {
    const link = uri(url)
    if (!link) return
    if (link.startsWith('file:///') && receive?.(index, { type: 'resource_link', uri: link })) return
    resources.push({ kind: 'resource', title: link, uri: link, mimeType: type + '/*' })
  }
}

// Responses API output and app-server dynamic calls use different field names.
// Encrypted items and file IDs are not displayable content.
export function codexFunctionResult(item: Record<string, unknown>, receive?: MediaReceiver): ToolResult {
  const body = item.type === 'dynamicToolCall' ? item.contentItems : item.output
  if (typeof body === 'string') return { output: body }
  if (!Array.isArray(body)) return {}
  const parts: string[] = []
  const resources: ResponseResource[] = []
  body.forEach((part, index) => {
    if (!record(part) || !visible(part)) return
    if ((part.type === 'inputText' || part.type === 'input_text') && typeof part.text === 'string') parts.push(part.text)
    if (part.type === 'inputImage' || part.type === 'input_image') {
      collectMedia(part.imageUrl ?? part.image_url, 'image', index, resources, receive)
    }
    if (part.type === 'inputAudio' || part.type === 'input_audio') {
      collectMedia(part.audioUrl ?? part.audio_url, 'audio', index, resources, receive)
    }
  })
  return { output: parts.join('\n\n') || undefined, resources: resources.length ? resources : undefined }
}

/** Only retained by the app-server runtime that produced the tool call. */
export interface CodexAppRoute {
  originCallId: string
  uri: string
  server: string
  environmentId?: string
  connectorId?: string
  target?: { connectorId: string; linkId: string | null }
}

function appRoute(item: Record<string, unknown>, resourceUri: string | undefined): CodexAppRoute | undefined {
  if (item.type !== 'mcpToolCall' || item.status !== 'completed' || item.error ||
      !resourceUri?.startsWith('ui://') || !new URL(resourceUri).hostname ||
      typeof item.id !== 'string' || !item.id || typeof item.server !== 'string' || !item.server) return
  const { appContext, environmentId } = item
  if (environmentId != null && (typeof environmentId !== 'string' || !environmentId)) return
  const route: CodexAppRoute = { originCallId: item.id, server: item.server, uri: resourceUri }
  if (environmentId) route.environmentId = environmentId
  if (appContext != null) {
    if (!record(appContext)) return
    const { connectorId, linkId } = appContext
    if (typeof connectorId !== 'string' || !connectorId ||
        (linkId != null && (typeof linkId !== 'string' || !linkId))) return
    route.connectorId = connectorId
    if (linkId !== undefined) route.target = { connectorId, linkId }
  }
  return route
}

// Match the original resource exactly. Never forward MCP response metadata or other resources.
export function codexAppHtml(response: unknown, route: CodexAppRoute): string | null {
  if (!record(response) || !Array.isArray(response.contents) ||
      (response.originCallId != null && response.originCallId !== route.originCallId)) return null
  const content = response.contents.find(part => record(part) && part.uri === route.uri)
  if (!record(content) || typeof content.mimeType !== 'string' || !visible(content)) return null
  const limit = 5 * 1024 * 1024
  try {
    const mime = new MIMEType(content.mimeType)
    if (mime.essence !== 'text/html' || mime.params.get('profile') !== 'mcp-app' ||
        (mime.params.has('charset') && mime.params.get('charset')?.toLowerCase() !== 'utf-8')) return null
    if (typeof content.text === 'string') {
      return content.text && Buffer.byteLength(content.text) <= limit ? content.text : null
    }
    if (typeof content.blob !== 'string' || !content.blob || content.blob.length > 4 * Math.ceil(limit / 3)) return null
    const bytes = Buffer.from(content.blob, 'base64')
    if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== content.blob) return null
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch { return null }
}

export function codexMcpResult(item: Record<string, unknown>, receive?: MediaReceiver,
  registerApp?: (route: CodexAppRoute) => void): ToolResult {
  const result = item.result
  const context = record(item.appContext) ? item.appContext : {}
  const app = record(item.mcpAppUi) ? item.mcpAppUi : {}
  const resourceUri = uri(app.resourceUri ?? item.mcpAppResourceUri ?? context.resourceUri)
  const resources: ResponseResource[] = []
  if (resourceUri || context.appName || context.actionName || context.connectorId) {
    const route = registerApp && appRoute(item, resourceUri)
    if (route) registerApp?.(route)
    resources.push({ kind: 'app', title: text(context.appName) ?? text(context.connectorId) ?? String(item.server ?? item.tool),
      ...(route ? { app: { callId: route.originCallId } } : {}),
      uri: resourceUri, description: text(context.actionName) ?? text(item.tool) })
  }
  const parts: string[] = []
  if (record(item.error) && text(item.error.message)) {
    const code = typeof item.error.code === 'number' || typeof item.error.code === 'string' ? '[' + item.error.code + '] ' : ''
    parts.push(code + text(item.error.message))
  } else if (typeof item.error === 'string') parts.push(item.error)
  else if (typeof result === 'string') parts.push(result)
  else if (record(result) && Array.isArray(result.content)) {
    result.content.forEach((entry, index) => {
      if (!record(entry) || !visible(entry)) return
      if (entry.type === 'text' && typeof entry.text === 'string') parts.push(entry.text)
      if (entry.type === 'resource' || entry.type === 'resource_link') {
        const res = entry.type === 'resource' ? entry.resource : entry
        if (!record(res) || !visible(res)) return
        const link = uri(res.uri)
        if (link?.startsWith('ui://') && link === resourceUri) return
        const mimeType = text(res.mimeType)
        const body = text(res.text)
        if (entry.type === 'resource_link' && link && receive?.(index, entry)) return
        if (typeof res.blob === 'string' && mimeType) {
          const type = mimeType.split('/')[0]
          if (type === 'image' || type === 'audio' || type === 'video') {
            if (receive?.(index, { type, data: res.blob, mimeType, description: res.description })) return
          }
        }
        resources.push({
          kind: 'resource', title: text(res.title) ?? text(res.name) ?? link ?? mimeType ?? 'MCP',
          description: text(res.description), uri: link, mimeType, text: body?.slice(0, 40_000)
        })
      }
      if (entry.type === 'image' || entry.type === 'audio' || entry.type === 'video') receive?.(index, entry)
    })
  }
  return {
    output: parts.join('\n\n') || undefined, resources: resources.length ? resources : undefined,
    structuredOutput: record(result) ? structured(result.structuredContent) : undefined
  }
}
