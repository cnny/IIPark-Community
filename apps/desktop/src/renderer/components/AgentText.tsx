import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import { Children, memo, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Element, ElementContent, Root } from 'hast'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import 'katex/dist/katex.min.css'
import { ArrowUpRight, BookOpen, Check, ChevronRight, Clipboard, FileText, ImageIcon, Pencil } from 'lucide-react'
import { parseFileLink, type FileLinkTarget } from '../../shared/file-link.js'
import { parseUnifiedDiff } from '../state/logic.js'
import { HtmlFrame, MediaPreview, mediaMime, MermaidDiagram, Visualization } from './ResponsePreview.js'
import { useWorkspacePanel } from './workspaceContext.js'
import '../styles/agent-text.css'

function CopyText({ text, title, iconOnly }: { text: string; title?: string; iconOnly?: boolean }) {
  const { t } = useLanguage()
  const [result, setResult] = useState<'copied' | 'failed' | ''>('')
  const label = result === 'copied' ? t('chat.copied') : result ? t('chat.copyFailed') : title || t('people.copy')
  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(''), 1600)
    return () => clearTimeout(timer)
  }, [result])
  return <button type="button" className="agent-copy" aria-label={label} title={label}
    onClick={async () => {
      try {
        await navigator.clipboard.writeText(text)
        setResult('copied')
      } catch { setResult('failed') }
    }}>
    {result === 'copied' ? <Check size={13} /> : <Clipboard size={13} />}{(result || !iconOnly) && label}
  </button>
}

export function jsonData(text: string): object | null {
  const source = text.trim()
  if (!(source.startsWith('{') && source.endsWith('}')) && !(source.startsWith('[') && source.endsWith(']'))) return null
  try { return JSON.parse(source) as object } catch { return null }
}

function DataFields({ data }: { data: object }) {
  const { t, intlLocale } = useLanguage()
  const entries = Object.entries(data)
  if (!entries.length) return <small>{Array.isArray(data) ? t('chat.emptyList') : t('chat.emptyObject')}</small>
  return <dl className="agent-data">
    {entries.map(([key, value]) => <div key={key}>
      <dt>{Array.isArray(data) ? (Number(key) + 1).toLocaleString(intlLocale) : <bdi>{key}</bdi>}</dt>
      <dd>{value !== null && typeof value === 'object' ? <DataBranch data={value} /> :
        <span dir="auto" className={typeof value === 'string' ? '' : 'agent-literal'}>{value === '' ? '""' : String(value)}</span>}</dd>
    </div>)}
  </dl>
}

function DataCount({ data }: { data: object }) {
  const { t, intlLocale } = useLanguage()
  return <>{Array.isArray(data) ? t('chat.items') : t('chat.fields')} · {Object.keys(data).length.toLocaleString(intlLocale)}</>
}

function DataBranch({ data }: { data: object }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={e => setOpen(e.currentTarget.open)}>
    <summary><ChevronRight size={13} /><DataCount data={data} /></summary>
    {open && <DataFields data={data} />}
  </details>
}

export function CodePanel({ code, language = '', label }: { code: string; language?: string; label?: string }) {
  const { t, intlLocale } = useLanguage()
  const html = language === 'html'
  const diagram = language === 'mermaid'
  const [showSource, setShowSource] = useState(html)
  const [expanded, setExpanded] = useState(false)
  const data = !language || language === 'json' ? jsonData(code) : null
  const diff = language === 'diff' || language === 'patch'
  const structured = !!data || diff || html || diagram
  const lines = code.split('\n')
  const long = lines.length > 14 || code.length > 1500
  const title = label || (diff ? t('chat.changes') : data ? t('chat.structured') : diagram ? t('chat.diagram') : language || t('chat.code'))
  return <div className="agent-code">
    <div className="agent-code-bar">
      <span>{title}</span>
      {structured && <button type="button" onClick={() => setShowSource(v => !v)}>
        {showSource ? diff ? t('git.compare') : data ? t('chat.fields') : t('workspace.preview') : t('chat.original')}
      </button>}
      <CopyText text={code} />
    </div>
    {!showSource && html ? <HtmlFrame html={code} title={'HTML · ' + t('workspace.preview')} /> :
      !showSource && diagram ? <MermaidDiagram code={code} /> :
      !showSource && data ? <DataFields data={data} /> :
      !showSource && diff ? <div className="agent-diff" dir="ltr">
        {parseUnifiedDiff(code).map((line, i) => <div key={i} data-line={line.type}>
          <span>{line.oldLine?.toLocaleString(intlLocale)}</span><span>{line.newLine?.toLocaleString(intlLocale)}</span><code>{line.raw}</code>
        </div>)}
      </div> : <pre dir="ltr"><code>{long && !expanded ? lines.slice(0, 12).join('\n').slice(0, 1400) : code}</code></pre>}
    {long && (!structured || showSource) && <button type="button" className="agent-expand"
      onClick={() => setExpanded(v => !v)}>{expanded ? t('work.collapse') : t('chat.showAll') + ' · ' + t('chat.lines') + ' · ' + lines.length.toLocaleString(intlLocale)}</button>}
  </div>
}

function localFile(raw?: string) {
  if (!raw) return
  try { return parseFileLink(decodeURIComponent(raw)) } catch { return undefined }
}

export function FileLink({ path, line, children, sessionId }: FileLinkTarget & { children: ReactNode; sessionId?: string }) {
  const { t, intlLocale } = useLanguage()
  const panel = useWorkspacePanel()
  if (!panel) return <>{children}</>
  return <button type="button" className="agent-open-file" title={t('chat.openPanel') + ' · \u2066' + path + (line ? ':' + line.toLocaleString(intlLocale) : '') + '\u2069'}
    onClick={event => {
      event.preventDefault()
      event.stopPropagation()
      panel.openFile(path, line, sessionId)
    }}>{children}</button>
}

export function Reference({ href, children, sessionId }: { href?: string; children?: ReactNode; sessionId?: string }) {
  const { t } = useLanguage()
  const [error, setError] = useLocalizedError()
  if (href && /^https?:\/\//i.test(href)) {
    return <><a href={href} title={href} onClick={e => {
      e.preventDefault()
      setError(null)
      void window.iipark.workspace.openExternal(href).then(result => {
        if (!result.ok) setError(tr => tr('main.open') + ' · ' + tr('common.failed'))
      }).catch(err => setError(ipcError(err)))
    }}>{children}<ArrowUpRight size={12} /></a>{error && <span className="danger" role="alert" dir="auto">{error}</span>}</>
  }
  const file = localFile(href)
  if (file) {
    return <span className="agent-file" title={file.path}>
      <FileLink {...file} sessionId={sessionId}><FileText size={13} />{children || file.path}</FileLink>
      <CopyText text={file.path} title={t('chat.copyPath')} iconOnly />
    </span>
  }
  return <span>{children}</span>
}

// Link only Markdown prose and inline file names. Never rewrite a URL, a code block,
// a formula, an existing link's label or the content of a visualization payload.
function fileMentions() {
  const candidate = /(?<![\w\p{L}./@%:+-])(?:file:\/\/|[a-z]:[\\/])?[\w\p{L}.@%\\/-]+\.\w+(?:(?:#L|:)\d+(?:-L?\d+|:\d+)?)?(?![\w/@%]|\.\w)/giu
  const anchor = (text: string): Element => ({
    type: 'element', tagName: 'a', properties: { href: text, className: ['agent-file-mention'] },
    children: [{ type: 'text', value: text }]
  })
  function visit(parent: Root | Element) {
    for (const child of parent.children) {
      if (child.type !== 'element' || ['a', 'pre', 'button', 'script', 'style'].includes(child.tagName)) continue
      if (child.tagName === 'code' && child.properties.className) continue
      visit(child)
      if (!['p', 'li', 'strong', 'em', 'del', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'code'].includes(child.tagName)) continue
      child.children = child.children.flatMap<ElementContent>(node => {
        if (node.type !== 'text' || !node.value.includes('.') || node.value.includes('\uE200visualize')) return node
        if (child.tagName === 'code') return localFile(node.value) ? anchor(node.value) : node
        const parts: ElementContent[] = []
        let offset = 0
        for (const match of node.value.matchAll(candidate)) {
          // Chinese prose often has no space before an ASCII path.
          const value = match[0].replace(/^\p{Script=Han}+(?=[a-zA-Z_]|\.{1,2}\/|\/[a-zA-Z]+\/)/u, '')
          if (!localFile(value)) continue
          const start = match.index + match[0].length - value.length
          if (start > offset) parts.push({ type: 'text', value: node.value.slice(offset, start) })
          parts.push(anchor(value))
          offset = match.index + match[0].length
        }
        if (!offset) return node
        if (offset < node.value.length) parts.push({ type: 'text', value: node.value.slice(offset) })
        return parts
      })
    }
  }
  return visit
}

// Raw HTML in Markdown is inert. Interactive HTML can only run inside HtmlFrame.
const safeHtml = {
  ...defaultSchema,
  protocols: { ...defaultSchema.protocols, href: [...(defaultSchema.protocols?.href ?? []), 'file'] },
  tagNames: defaultSchema.tagNames?.filter(tag => tag !== 'picture' && tag !== 'source'),
  strip: ['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'template'],
  attributes: { ...defaultSchema.attributes, code: [['className', /^language-/, 'math-inline', 'math-display']] }
}
const blocks: Components = {
  pre: ({ node }) => {
    const child = node?.children[0]
    if (!child || child.type !== 'element') return null
    const classes = child.properties.className
    const language = Array.isArray(classes)
      ? String(classes.find(c => String(c).startsWith('language-')) || '').slice(9).toLowerCase() : ''
    const code = child.children.map(n => n.type === 'text' ? n.value : '').join('').replace(/\n$/, '')
    return <CodePanel code={code} language={language} />
  },
  table: ({ children }) => <div className="agent-table"><table>{children}</table></div>,
  a: Reference,
  img: ({ src, alt }) => <Reference href={src}><ImageIcon size={14} /> {alt || t('chat.image')}</Reference>
}

// Compact previews live inside buttons, so they must never create other interactive controls.
const inlineTags = ['strong', 'em', 'code', 'del', 'br', 'img', 'pre']
const previews: Components = {
  img: ({ alt }) => <span>{alt || t('chat.image')}</span>,
  pre: () => <code>{t('chat.codeBlock')}</code>
}

export function MarkdownMode({ editing, onChange, disabled }: {
  editing: boolean
  onChange: (editing: boolean) => void
  disabled?: boolean
}) {
  const { t } = useLanguage()
  return <div className="markdown-mode" role="group" aria-label={t('chat.markdown')}>
    <button type="button" aria-pressed={!editing} disabled={disabled} onClick={() => onChange(false)}>
      <BookOpen size={14} />{t('workspace.preview')}
    </button>
    <button type="button" aria-pressed={editing} disabled={disabled} onClick={() => onChange(true)}>
      <Pencil size={13} />{t('people.edit')}
    </button>
  </div>
}

function markdownComponents(panel: boolean, sessionId?: string, imagePaths?: string[], renderText?: (text: string) => ReactNode) {
  const components = { ...blocks }
  if (sessionId) {
    components.p = ({ children, node }) => {
      if (typeof children === 'string' && children.startsWith('\uE200visualize\uE202') && children.endsWith('\uE201')) {
        try {
          const ref = JSON.parse(children.slice('\uE200visualize\uE202'.length, -1))
          if (typeof ref?.path === 'string' && /\.html?$/i.test(ref.path)) {
            return <Visualization sessionId={sessionId} path={ref.path} title={typeof ref.title === 'string' ? ref.title : ref.path} />
          }
        } catch { /* Keep incomplete or invalid protocol text readable. */ }
      }
      const element = node?.children.length === 1 && node.children[0]
      if (element && element.type === 'element' && element.tagName === 'a') {
        const path = localFile(String(element.properties.href ?? ''))?.path
        if (!panel && path && /\.html?$/i.test(path)) {
          const title = element.children.map(n => n.type === 'text' ? n.value : '').join('') || path
          return <Visualization sessionId={sessionId} path={path} title={title} />
        }
      }
      return <p>{children}</p>
    }
  }
  if (panel || sessionId || imagePaths?.length) {
    const shown = (url?: string, path?: string) => imagePaths?.some(ref => ref === url || ref === path)
    components.a = ({ href, children, className }) => {
      const file = localFile(href)
      const path = file?.path
      if (shown(href, path)) return <>{children}</>
      if (file && className === 'agent-file-mention') return <FileLink {...file} sessionId={sessionId}>{children}</FileLink>
      const link = <Reference href={href} sessionId={sessionId}>{children}</Reference>
      // Generated media may be available through the originating session only.
      if (sessionId && path && mediaMime(path)) return <>
        {panel && link}
        <MediaPreview key={path} sessionId={sessionId} path={path} />
      </>
      return link
    }
    components.img = ({ src, alt }) => {
      const path = localFile(src)?.path
      if (shown(src, path)) return null
      if (sessionId && path && mediaMime(path)) return <>
        {panel && <Reference href={src} sessionId={sessionId}>{alt || path.split('/').pop()}</Reference>}
        <MediaPreview key={path} sessionId={sessionId} path={path} label={alt} />
      </>
      if (sessionId && src && /^https:\/\//i.test(src)) return <MediaPreview key={src} remote path={src} label={alt} mimeType="image/*" />
      return <Reference href={src} sessionId={sessionId}><ImageIcon size={14} /> {alt || t('chat.image')}</Reference>
    }
  }
  if (renderText) {
    const decorate = (children: ReactNode) => Children.map(children, c => typeof c === 'string' ? renderText(c) : c)
    for (const Tag of ['p', 'li', 'strong', 'em', 'del', 'td', 'th', 'h1', 'h2', 'h3', 'h4'] as const) {
      Object.assign(components, { [Tag]: ({ children }: { children?: ReactNode }) => <Tag>{decorate(children)}</Tag> })
    }
  }
  return components
}

export const AgentText = memo(function AgentText({ text, inline, renderText, markdown, skipHtml = markdown, sessionId, imagePaths }: {
  text: string
  sessionId?: string
  imagePaths?: string[]
  inline?: boolean
  markdown?: boolean
  skipHtml?: boolean
  renderText?: (text: string) => ReactNode
}) {
  useLanguage()
  const panel = !!useWorkspacePanel()
  // A fresh component type would reset open previews and selection on a locale change.
  const components = useMemo(() => markdownComponents(panel, sessionId, imagePaths, renderText),
    [panel, sessionId, imagePaths, renderText])
  if (!text) return null
  const data = markdown ? null : jsonData(text)
  if (data) return inline
    ? <span className="agent-inline"><DataCount data={data} /></span>
    : <CodePanel code={text} language="json" />
  if (inline) return <span className="agent-inline">
    <ReactMarkdown remarkPlugins={[remarkGfm]} allowedElements={inlineTags} unwrapDisallowed components={previews}>{text}</ReactMarkdown>
  </span>
  if (!skipHtml && /^\s*(?:<!doctype html\b|<html\b)/i.test(text)) return <CodePanel language="html" code={text} />
  return <div className="agent-text">
    <ReactMarkdown skipHtml={skipHtml} remarkPlugins={[remarkGfm, remarkMath]} components={components}
      urlTransform={url => defaultUrlTransform(url) || (localFile(url) ? url : '')}
      rehypePlugins={[
        ...(!skipHtml && text.includes('<') ? [rehypeRaw, [rehypeSanitize, safeHtml] as [typeof rehypeSanitize, typeof safeHtml]] : []),
        ...(panel ? [fileMentions] : []),
        [rehypeKatex, { trust: false, maxExpand: 1000, maxSize: 30 }]
      ]}>{text}</ReactMarkdown>
  </div>
})
