import { Children, createElement, type ReactNode } from 'react'
import type { Element } from 'hast'
import { parseFileLink } from '../../shared/file-link.js'
import type { LocalMessageBlock } from '../../shared/types.js'
import type { WorkspacePreview } from '../../shared/workspace-panel.js'

// Only isolated, self-contained previews. The document never shares the app's origin or preload.
export const PREVIEW_CSP_HEADER =
  '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer">'

export function defaultPreviewSource(
  preview: Pick<WorkspacePreview, 'document'> | undefined,
  line?: number
): boolean {
  // Never auto-execute untrusted workspace HTML on click; require explicit Preview toggle.
  return Boolean(line || preview?.document)
}

export function sanitizeEmbeddedCss(css: string): string {
  return css.replace(/<\/(style)/gi, '<\\/$1')
}

export function buildPreviewDocument(html: string, css?: string): string {
  return PREVIEW_CSP_HEADER + (css ? '<style>' + sanitizeEmbeddedCss(css) + '</style>' : '') + html
}

const LOOPBACK_HOST = /^(?:localhost|(?:[a-z0-9-]+\.)*localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i
const NON_HTTP_SCHEMES = new Set([
  'about', 'blob', 'chrome', 'data', 'devtools', 'file', 'ftp',
  'javascript', 'mailto', 'sms', 'tel', 'urn', 'vbscript'
])

export function normalizeBrowserUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value || value.startsWith('/')) return null

  let candidate: string
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) {
    if (!/^https?:\/\//i.test(value)) return null
    candidate = value
  } else {
    const hostPort = /^(\[[0-9a-f:.]+\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?):(\d{1,5})(?=[/?#]|$)/i.exec(value)
    if (hostPort) {
      const host = hostPort[1]!
      const port = Number(hostPort[2])
      if (port < 1 || port > 65535 || NON_HTTP_SCHEMES.has(host.toLowerCase())) return null
      candidate = (LOOPBACK_HOST.test(host) ? 'http://' : 'https://') + value
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
      return null
    } else {
      const bareHost = /^(\[[0-9a-f:.]+\]|[^/?#]+)/.exec(value)?.[1] ?? ''
      candidate = (LOOPBACK_HOST.test(bareHost) ? 'http://' : 'https://') + value
    }
  }

  try {
    const parsed = new URL(candidate)
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null
    return candidate
  } catch {
    return null
  }
}

export type PreviewToolBlock = Extract<LocalMessageBlock, { type: 'tool_call' }>
export type PreviewMessageTarget = { postMessage(message: unknown, targetOrigin: string): void }

function buildToolResultParams(tool: PreviewToolBlock) {
  let structuredContent
  try { if (tool.structuredOutput) structuredContent = JSON.parse(tool.structuredOutput) } catch { /* text only */ }
  return {
    content: tool.output ? [{ type: 'text', text: tool.output }] : [],
    structuredContent,
    isError: tool.status === 'failed'
  }
}

export function createMcpPreviewHandshake(options: {
  getTarget: () => PreviewMessageTarget | null | undefined
  getTool: () => PreviewToolBlock | undefined
  setHeight: (height: number) => void
}) {
  let phase: 'idle' | 'initializing' | 'ready' = 'idle'
  let lastResultSignature = ''

  const post = (target: PreviewMessageTarget, body: object) => {
    target.postMessage({ jsonrpc: '2.0', ...body }, '*')
  }

  const pushToolResult = (force = false) => {
    if (phase !== 'ready') return false
    const target = options.getTarget()
    const tool = options.getTool()
    if (!target || !tool) return false
    const signature = JSON.stringify([tool.output ?? '', tool.structuredOutput ?? '', tool.status])
    if (!force && signature === lastResultSignature) return false
    lastResultSignature = signature
    post(target, { method: 'ui/notifications/tool-result', params: buildToolResultParams(tool) })
    return true
  }

  const receive = (event: Pick<MessageEvent, 'source' | 'origin' | 'data'>) => {
    const target = options.getTarget()
    const data = event.data
    if (!target || event.source !== target || event.origin !== 'null' || data?.jsonrpc !== '2.0') return
    if (data.method === 'ui/initialize' && data.id != null) {
      phase = 'initializing'
      lastResultSignature = ''
      post(target, { id: data.id, result: {
        protocolVersion: '2026-01-26', hostInfo: { name: 'IIPark', version: '0.1.0' },
        hostCapabilities: {}, hostContext: { theme: 'dark', displayMode: 'inline', availableDisplayModes: ['inline'] }
      } })
    } else if (phase === 'initializing' && data.method === 'ui/notifications/initialized') {
      phase = 'ready'
      post(target, { method: 'ui/notifications/tool-input', params: {} })
      pushToolResult(true)
    } else if (data.method === 'ui/notifications/size-changed' && Number.isFinite(data.params?.height)) {
      const height = Math.min(640, Math.max(80, Math.ceil(data.params.height)))
      options.setHeight(height)
    } else if (typeof data.method === 'string' && data.id != null) {
      post(target, { id: data.id, error: { code: -32601, message: 'Read-only preview' } })
    }
  }

  return {
    get phase() { return phase },
    receive,
    pushToolResult,
    reset() {
      phase = 'idle'
      lastResultSignature = ''
    }
  }
}

function decodeLocalFile(raw?: string) {
  if (!raw) return
  try { return parseFileLink(decodeURIComponent(raw)) } catch { return undefined }
}

export function createParagraphRenderer(options: {
  panel: boolean
  sessionId?: string
  renderText?: (text: string) => ReactNode
  renderVisualization: (props: { sessionId: string; path: string; title: string }) => ReactNode
}) {
  const { panel, sessionId, renderText, renderVisualization } = options
  const decorate = renderText
    ? (children: ReactNode) => Children.map(children, c => typeof c === 'string' ? renderText(c) : c)
    : undefined

  return ({ children, node }: { children?: ReactNode; node?: Element }) => {
    if (sessionId) {
      if (typeof children === 'string' && children.startsWith('\uE200visualize\uE202') && children.endsWith('\uE201')) {
        try {
          const ref = JSON.parse(children.slice('\uE200visualize\uE202'.length, -1))
          if (typeof ref?.path === 'string' && /\.html?$/i.test(ref.path)) {
            return renderVisualization({
              sessionId,
              path: ref.path,
              title: typeof ref.title === 'string' ? ref.title : ref.path
            })
          }
        } catch { /* Keep incomplete or invalid protocol text readable. */ }
      }
      const element = node?.children.length === 1 && node.children[0]
      if (element && element.type === 'element' && element.tagName === 'a') {
        const path = decodeLocalFile(String(element.properties.href ?? ''))?.path
        if (!panel && path && /\.html?$/i.test(path)) {
          const title = element.children.map(n => n.type === 'text' ? n.value : '').join('') || path
          return renderVisualization({ sessionId, path, title })
        }
      }
    }
    return createElement('p', null, decorate ? decorate(children) : children)
  }
}
