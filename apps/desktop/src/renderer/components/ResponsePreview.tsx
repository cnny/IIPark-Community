import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Eye, FileText, X } from 'lucide-react'
import { RESPONSE_MEDIA_TYPES } from '../../shared/attachments.js'
import type { LocalAttachment, LocalMessageBlock, VisualizationPreview } from '../../shared/types.js'

export function mediaMime(path: string) {
  const file = path.split(/[?#]/, 1)[0]!
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
  return ext === '.svg' ? undefined : RESPONSE_MEDIA_TYPES[ext]
}

export function MediaPreview({ sessionId, path, label, mimeType, remote = false }: {
  sessionId?: string; path: string; label?: string; mimeType?: string; remote?: boolean
}) {
  const [loaded, setLoaded] = useState<LocalAttachment | null>()
  const [requested, setRequested] = useState(false)
  const [failed, setFailed] = useState(false)
  const popup = useRef<HTMLDialogElement>(null)
  const title = label || path.split('/').pop() || '媒体'
  const kind = (loaded?.mimeType || mimeType || mediaMime(path))?.split('/')[0]
  const automatic = !remote && kind === 'image'
  const enabled = automatic || requested
  useEffect(() => {
    if (!enabled || remote || !sessionId) return
    let active = true
    void window.iipark.sessions.previewImage(sessionId, path).then(
      item => { if (active) setLoaded(item) }, () => { if (active) setLoaded(null) })
    return () => { active = false }
  }, [enabled, remote, sessionId, path])

  if (!remote && !sessionId) return <code>{path}</code>
  const url = remote && /^https:\/\//i.test(path) ? path : loaded?.previewDataUrl
  if (failed || loaded === null) return <span className="response-unavailable">无法预览 · <code>{path}</code></span>
  if (!enabled) return <button type="button" className="small response-load" onClick={() => setRequested(true)}>
    {remote ? <ArrowUpRight size={14} /> : <Eye size={14} />}
    {remote ? '加载外部' : '载入'}{kind === 'image' ? '图片' : kind === 'audio' ? '音频' : '视频'} · {title}
  </button>
  if (!url) return <small>正在载入预览…</small>
  const error = () => setFailed(true)
  return <span className="response-media">
    {kind === 'audio' ? <audio aria-label={title} src={url} controls preload="metadata" onError={error} /> :
      kind === 'video' ? <video aria-label={title} src={url} controls preload="metadata" playsInline onError={error} /> :
      <>
        <button type="button" aria-label={'放大图片 · ' + title} onClick={() => popup.current?.showModal()}>
          <img src={url} alt={title} referrerPolicy="no-referrer" onError={error} />
        </button>
        <dialog className="chat-image-preview" ref={popup} onClick={() => popup.current?.close()}
          onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }}>
          <img src={url} alt={title} referrerPolicy="no-referrer" />
          <button type="button" aria-label="关闭图片"><X size={18} /></button>
        </dialog>
      </>}
  </span>
}

// Only isolated, self-contained previews. The document never shares the app's origin or preload.
const header = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data: blob:; font-src data:; media-src data: blob:; base-uri \'none\'; form-action \'none\'"><meta name="referrer" content="no-referrer">'

type Tool = Extract<LocalMessageBlock, { type: 'tool_call' }>
export function HtmlFrame({ html, title, css, tool }: { html: string; title: string; css?: string; tool?: Tool }) {
  const frame = useRef<HTMLIFrameElement>(null)
  // Read-only MCP Apps handshake. Only the originating frame receives the public result.
  useLayoutEffect(() => {
    if (!tool) return
    let initialized = false
    const receive = (event: MessageEvent) => {
      const target = frame.current?.contentWindow
      const data = event.data
      if (!target || event.source !== target || event.origin !== 'null' || data?.jsonrpc !== '2.0') return
      const send = (body: object) => target.postMessage({ jsonrpc: '2.0', ...body }, '*')
      if (data.method === 'ui/initialize' && data.id != null) {
        initialized = true
        send({ id: data.id, result: {
          protocolVersion: '2026-01-26', hostInfo: { name: 'IIPark', version: '0.1.0' },
          hostCapabilities: {}, hostContext: { theme: 'dark', displayMode: 'inline', availableDisplayModes: ['inline'] }
        } })
      } else if (initialized && data.method === 'ui/notifications/initialized') {
        initialized = false
        send({ method: 'ui/notifications/tool-input', params: {} })
        let structuredContent
        try { if (tool.structuredOutput) structuredContent = JSON.parse(tool.structuredOutput) } catch { /* text only */ }
        send({ method: 'ui/notifications/tool-result', params: {
          content: tool.output ? [{ type: 'text', text: tool.output }] : [],
          structuredContent, isError: tool.status === 'failed'
        } })
      } else if (data.method === 'ui/notifications/size-changed' && Number.isFinite(data.params?.height)) {
        const height = Math.min(640, Math.max(80, Math.ceil(data.params.height)))
        frame.current!.style.height = height + 'px'
      } else if (typeof data.method === 'string' && data.id != null) {
        send({ id: data.id, error: { code: -32601, message: 'Read-only preview' } })
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [tool])
  return <iframe ref={frame} title={title} className="response-frame" sandbox="allow-scripts" referrerPolicy="no-referrer"
    srcDoc={header + (css ? '<style>' + css + '</style>' : '') + html} />
}

export function ToolApp({ sessionId, tool, title, content }: { sessionId: string; tool: Tool; title: string; content?: string }) {
  const [open, setOpen] = useState(false)
  const [html, setHtml] = useState<string | null>()
  useEffect(() => {
    if (!open || content) {
      setHtml(undefined)
      return
    }
    let active = true
    void window.iipark.sessions.previewToolApp(sessionId, tool.id).then(
      result => { if (active) setHtml(result) }, () => { if (active) setHtml(null) })
    return () => { active = false }
  }, [open, sessionId, tool.id, content])
  const document = content || html
  return <details className="response-visual" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} />{title} · 预览</summary>
    {open && (document ? <HtmlFrame html={document} title={title} tool={tool} /> :
      <small>{html === null ? '当前会话无法读取应用，仍可查看工具返回的内容。' : '读取中…'}</small>)}
  </details>
}

export function Visualization({ sessionId, path, title }: { sessionId: string; path: string; title: string }) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<VisualizationPreview | null>()
  useEffect(() => {
    if (!open) {
      setPreview(undefined)
      return
    }
    let active = true
    void window.iipark.sessions.previewVisualization(sessionId, path).then(
      result => { if (active) setPreview(result) }, () => { if (active) setPreview(null) })
    return () => { active = false }
  }, [open, path, sessionId])
  return <details className="response-visual" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} /><FileText size={15} />{title}</summary>
    {open && (preview ? <HtmlFrame {...preview} title={title} /> : preview === null
      ? <small>无法在当前项目预览 · {path}</small> : <small>读取中…</small>)}
  </details>
}

export function MermaidDiagram({ code }: { code: string }) {
  const id = useId().replace(/[^a-z0-9]/gi, '')
  const [src, setSrc] = useState<string | null>()
  useEffect(() => {
    let active = true
    const timer = setTimeout(async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        if (!active) return
        mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
          theme: 'base', htmlLabels: false,
          themeVariables: { darkMode: true, background: '#101d2e', primaryColor: '#1b354d',
            primaryBorderColor: '#559d9c', primaryTextColor: '#dfebf7', lineColor: '#8cbbdb',
            edgeLabelBackground: '#15263a', fontFamily: 'system-ui, sans-serif' } })
        const { svg } = await mermaid.render('iiparkChart' + id, code.trim())
        if (active) setSrc('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
      } catch { if (active) setSrc(null) }
    }, 240)
    return () => { active = false; clearTimeout(timer) }
  }, [code, id])
  return <div className="response-diagram">{src ? <img src={src} alt="Mermaid 图表" /> :
    src === null ? <><small>暂时无法绘制，以下是原文</small><pre>{code}</pre></> : '正在绘制图表…'}</div>
}
