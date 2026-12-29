import { useLanguage } from '../state/i18n.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, ChevronRight, Eye, FileText, X } from 'lucide-react'
import { RESPONSE_MEDIA_TYPES } from '../../shared/attachments.js'
import type { LocalAttachment, LocalMessageBlock, VisualizationPreview } from '../../shared/types.js'
import { buildPreviewDocument, createMcpPreviewHandshake } from './previewLogic.js'
export { buildPreviewDocument, createMcpPreviewHandshake, sanitizeEmbeddedCss } from './previewLogic.js'

export function mediaMime(path: string) {
  const file = path.split(/[?#]/, 1)[0]!
  const ext = file.slice(file.lastIndexOf('.')).toLowerCase()
  return ext === '.svg' ? undefined : RESPONSE_MEDIA_TYPES[ext]
}

interface MediaProps {
  sessionId?: string; path: string; label?: string; mimeType?: string; remote?: boolean
}

export function MediaPreview(props: MediaProps) {
  // A new source must not inherit a cached failure or permission to load a
  // remote URL. Translated labels can change without closing the dialog.
  return <MediaContent key={JSON.stringify([props.sessionId, props.path, !!props.remote])} {...props} />
}

function MediaContent({ sessionId, path, label, mimeType, remote = false }: MediaProps) {
  const { t } = useLanguage()
  const [failure, setFailure] = useLocalizedError()
  const [loaded, setLoaded] = useState<LocalAttachment | null>()
  const [requested, setRequested] = useState(false)
  const [failed, setFailed] = useState(false)
  const popup = useRef<HTMLDialogElement>(null)
  const title = label || path.split('/').pop() || t('chat.media')
  const kind = (loaded?.mimeType || mimeType || mediaMime(path))?.split('/')[0]
  const automatic = !remote && kind === 'image'
  const enabled = automatic || requested
  useEffect(() => {
    if (!enabled || remote || !sessionId) return
    let active = true
    setFailure(null)
    void window.iipark.sessions.previewImage(sessionId, path).then(
      item => { if (active) setLoaded(item) }, err => {
        if (active) { setLoaded(null); setFailure(ipcError(err)) }
      })
    return () => { active = false }
  }, [enabled, remote, sessionId, path, setFailure])

  if (!remote && !sessionId) return <code dir="ltr">{path}</code>
  const url = remote && /^https:\/\//i.test(path) ? path : loaded?.previewDataUrl
  if (failed || (enabled && !url && (remote || loaded !== undefined))) {
    return <span className="response-unavailable">{failure || t('chat.previewFailed')} · <code dir="ltr">{path}</code></span>
  }
  if (!enabled) return <button type="button" className="small response-load" onClick={() => setRequested(true)}>
    {remote ? <ArrowUpRight size={14} /> : <Eye size={14} />}
    {remote ? t('chat.loadExternal') : t('chat.loadMedia')} · {kind === 'image' ? t('chat.image') : kind === 'audio' ? t('chat.audio') : t('chat.video')} · <bdi>{title}</bdi>
  </button>
  if (!url) return <small>{t('common.loading')}</small>
  const error = () => setFailed(true)
  return <span className="response-media">
    {kind === 'audio' ? <audio aria-label={title} src={url} controls preload="metadata" onError={error} /> :
      kind === 'video' ? <video aria-label={title} src={url} controls preload="metadata" playsInline onError={error} /> :
      <>
        <button type="button" aria-label={t('campus.zoomIn') + ' · ' + t('chat.image') + ' · \u2068' + title + '\u2069'} onClick={() => popup.current?.showModal()}>
          <img src={url} alt={title} referrerPolicy="no-referrer" onError={error} />
        </button>
        <dialog className="chat-image-preview" ref={popup} onClick={() => popup.current?.close()}
          onKeyDown={e => { if (e.key === 'Escape') e.stopPropagation() }}>
          <img src={url} alt={title} referrerPolicy="no-referrer" />
          <button type="button" aria-label={t('common.close') + ' · ' + t('chat.image')}><X size={18} /></button>
        </dialog>
      </>}
  </span>
}

type Tool = Extract<LocalMessageBlock, { type: 'tool_call' }>

export function HtmlFrame({ html, title, css, tool }: { html: string; title: string; css?: string; tool?: Tool }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const toolRef = useRef<Tool | undefined>(tool)
  toolRef.current = tool
  const bridgeRef = useRef<ReturnType<typeof createMcpPreviewHandshake> | null>(null)
  const srcDoc = useMemo(() => buildPreviewDocument(html, css), [html, css])
  const toolId = tool?.id

  // Read-only MCP Apps handshake. Key on stable tool identity + iframe document
  // rather than transient `tool` object references so streaming updates never reset
  // the handshake and drop `ui/notifications/tool-result`.
  useLayoutEffect(() => {
    if (!toolId) {
      bridgeRef.current = null
      return
    }
    const bridge = createMcpPreviewHandshake({
      getTarget: () => frame.current?.contentWindow,
      getTool: () => toolRef.current,
      setHeight: height => {
        if (frame.current) frame.current.style.height = height + 'px'
      }
    })
    bridgeRef.current = bridge
    window.addEventListener('message', bridge.receive)
    return () => {
      window.removeEventListener('message', bridge.receive)
      bridge.reset()
      if (bridgeRef.current === bridge) bridgeRef.current = null
    }
  }, [toolId, srcDoc])

  useEffect(() => {
    bridgeRef.current?.pushToolResult()
  }, [toolId, tool?.output, tool?.structuredOutput, tool?.status])

  return <iframe ref={frame} title={title} className="response-frame" sandbox="allow-scripts" referrerPolicy="no-referrer"
    srcDoc={srcDoc} />
}

export function ToolApp({ sessionId, tool, title, content }: { sessionId: string; tool: Tool; title: string; content?: string }) {
  const { t } = useLanguage()
  const [failure, setFailure] = useLocalizedError()
  const [open, setOpen] = useState(false)
  const [html, setHtml] = useState<string | null>()
  useEffect(() => {
    setHtml(undefined)
    if (!open || content) return
    let active = true
    setFailure(null)
    void window.iipark.sessions.previewToolApp(sessionId, tool.id).then(
      result => { if (active) setHtml(result) }, err => {
        if (active) { setHtml(null); setFailure(ipcError(err)) }
      })
    return () => { active = false }
  }, [open, sessionId, tool.id, content, setFailure])
  const document = content || html
  return <details className="response-visual" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} /><bdi>{title}</bdi> · {t('workspace.preview')}</summary>
    {open && (document ? <HtmlFrame html={document} title={title} tool={tool} /> :
      <small>{html === null ? failure || t('chat.toolUnavailable') : t('common.loading')}</small>)}
  </details>
}

export function Visualization({ sessionId, path, title }: { sessionId: string; path: string; title: string }) {
  const { t } = useLanguage()
  const [failure, setFailure] = useLocalizedError()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<VisualizationPreview | null>()
  useEffect(() => {
    setPreview(undefined)
    if (!open) return
    let active = true
    setFailure(null)
    void window.iipark.sessions.previewVisualization(sessionId, path).then(
      result => { if (active) setPreview(result) }, err => {
        if (active) { setPreview(null); setFailure(ipcError(err)) }
      })
    return () => { active = false }
  }, [open, path, sessionId, setFailure])
  return <details className="response-visual" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={14} /><FileText size={15} />{title}</summary>
    {open && (preview ? <HtmlFrame {...preview} title={title} /> : preview === null
      ? <small>{failure || t('chat.previewFailed')} · <bdi dir="ltr">{path}</bdi></small> : <small>{t('common.loading')}</small>)}
  </details>
}

let mermaidInitialized = false
const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict' as const,
  suppressErrorRendering: true,
  theme: 'base' as const,
  htmlLabels: false,
  themeVariables: {
    darkMode: true,
    background: '#101d2e',
    primaryColor: '#1b354d',
    primaryBorderColor: '#559d9c',
    primaryTextColor: '#dfebf7',
    lineColor: '#8cbbdb',
    edgeLabelBackground: '#15263a',
    fontFamily: 'system-ui, sans-serif'
  }
}

export function MermaidDiagram({ code }: { code: string }) {
  const { t } = useLanguage()
  const id = useId().replace(/[^a-z0-9]/gi, '')
  const [src, setSrc] = useState<string | null>()
  useEffect(() => {
    let active = true
    const timer = setTimeout(async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        if (!active) return
        if (!mermaidInitialized) {
          mermaid.initialize(MERMAID_CONFIG)
          mermaidInitialized = true
        }
        const { svg } = await mermaid.render('iiparkChart' + id, code.trim())
        if (active) setSrc('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
      } catch { if (active) setSrc(null) }
    }, 240)
    return () => { active = false; clearTimeout(timer) }
  }, [code, id])
  return <div className="response-diagram">{src ? <img src={src} alt={t('chat.diagram')} /> :
    src === null ? <><small>{t('chat.drawFailed')}</small><pre dir="ltr">{code}</pre></> : t('chat.drawing')}</div>
}
