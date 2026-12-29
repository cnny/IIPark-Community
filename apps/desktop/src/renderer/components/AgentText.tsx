import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { t, useLanguage } from '../state/i18n.js'
import { Children, createContext, createElement, isValidElement, memo, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react'
import type { Element, ElementContent, Root } from 'hast'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize'
import { ArrowUpRight, BookOpen, Check, ChevronRight, Clipboard, FileText, ImageIcon, Pencil } from 'lucide-react'
import { parseFileLink, type FileLinkTarget } from '../../shared/file-link.js'
import { parseUnifiedDiff } from '../state/logic.js'
import { HtmlFrame, MediaPreview, mediaMime, MermaidDiagram, Visualization } from './ResponsePreview.js'
import { createParagraphRenderer } from './previewLogic.js'
import { useWorkspacePanel } from './workspaceContext.js'
import '../styles/agent-text.css'

let katexCssPromise: Promise<unknown> | null = null
function ensureKatexCss() {
  if (!katexCssPromise) {
    katexCssPromise = import('./katexStyles.js').catch(() => {
      katexCssPromise = null
    })
  }
}

const HAS_MATH_RE = /\$\$[\s\S]+?\$\$|(?:^|[^\\$])\$[^$\n]+\$/
const HAS_HTML_TAG_RE = /<(?:\/[a-z]|!--|![a-z]|[a-z][a-z0-9-]*(?=[\s/>]))/i
const INLINE_MD_RE = /[*_`[\]<\\$~\r\n]/
const REFERENCE_DEF_RE = /^[ ]{0,3}\[[^\]]+\]:/m
const LIST_OR_QUOTE_LINE_RE = /^[ ]{0,3}(?:>|[-*+]\s|\d+[.)]\s)/
const HTML_BLOCK_OPEN_RE = /<(details|table|div|section|article|aside|pre|blockquote|ul|ol|dl|form|figure)\b[^>]*>/gi
const HTML_BLOCK_CLOSE_RE = /<\/(details|table|div|section|article|aside|pre|blockquote|ul|ol|dl|form|figure)\s*>/gi
const STREAM_SPLIT_MIN_CHARS = 600

export function hasMathSyntax(text: string): boolean {
  return text.includes('$') && HAS_MATH_RE.test(text)
}

export function hasHtmlTagSyntax(text: string): boolean {
  return text.includes('<') && HAS_HTML_TAG_RE.test(text)
}

/**
 * Splits long markdown into stable completed top-level blocks plus an active
 * trailing block so streaming responses only re-parse the trailing block.
 * Returns null when splitting could alter CommonMark/GFM semantics (e.g.
 * reference link/footnote definitions or short content).
 */
export function splitStableMarkdownBlocks(text: string, skipHtml = false): string[] | null {
  if (text.length < STREAM_SPLIT_MIN_CHARS) return null
  if (REFERENCE_DEF_RE.test(text)) return null

  const lines = text.split('\n')
  const blocks: string[] = []
  let startLine = 0
  let fenceChar = ''
  let fenceLen = 0
  let inMathBlock = false
  let htmlDepth = 0
  let inHtmlComment = false
  let lastNonEmptyLine = ''

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (fenceChar) {
      const closeMatch = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
        fenceChar = ''
        fenceLen = 0
      }
      if (trimmed) lastNonEmptyLine = line
      continue
    }

    if (inMathBlock) {
      if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) inMathBlock = false
      if (trimmed) lastNonEmptyLine = line
      continue
    }

    if (!skipHtml && inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false
      if (trimmed) lastNonEmptyLine = line
      continue
    }

    const openFence = /^[ ]{0,3}(`{3,}|~{3,})/.exec(line)
    if (openFence) {
      const marker = openFence[1]!
      if (marker[0] !== '`' || !line.slice(openFence[0].length).includes('`')) {
        fenceChar = marker[0]!
        fenceLen = marker.length
        lastNonEmptyLine = line
        continue
      }
    }

    if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) {
      inMathBlock = true
      lastNonEmptyLine = line
      continue
    }

    if (!skipHtml && line.includes('<')) {
      if (line.includes('<!--') && !line.includes('-->')) inHtmlComment = true
      HTML_BLOCK_OPEN_RE.lastIndex = 0
      while (HTML_BLOCK_OPEN_RE.exec(line)) htmlDepth++
      HTML_BLOCK_CLOSE_RE.lastIndex = 0
      while (HTML_BLOCK_CLOSE_RE.exec(line)) htmlDepth = Math.max(0, htmlDepth - 1)
    }

    if (trimmed === '' && htmlDepth === 0 && !inHtmlComment && i > startLine) {
      // Look ahead to the next non-blank line to avoid breaking loose lists or indented continuations.
      let nextIdx = i + 1
      while (nextIdx < lines.length && lines[nextIdx]!.trim() === '') nextIdx++
      if (nextIdx < lines.length) {
        const nextLine = lines[nextIdx]!
        const continuesStructure =
          /^(?: {2,}|\t)/.test(nextLine) ||
          (LIST_OR_QUOTE_LINE_RE.test(lastNonEmptyLine) && LIST_OR_QUOTE_LINE_RE.test(nextLine))
        if (!continuesStructure) {
          const slice = lines.slice(startLine, i).join('\n')
          if (slice.trim()) blocks.push(slice)
          startLine = nextIdx
          i = nextIdx - 1
          lastNonEmptyLine = ''
          continue
        }
      }
    }

    if (trimmed) lastNonEmptyLine = line
  }

  if (startLine < lines.length) {
    const tail = lines.slice(startLine).join('\n')
    if (tail.trim()) blocks.push(tail)
  }

  return blocks.length > 1 ? blocks : null
}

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

export const CodePanel = memo(function CodePanel({ code, language = '', label }: { code: string; language?: string; label?: string }) {
  const { t, intlLocale } = useLanguage()
  const html = language === 'html'
  const diagram = language === 'mermaid'
  const [showSource, setShowSource] = useState(html)
  const [expanded, setExpanded] = useState(false)
  const data = useMemo(() => (!language || language === 'json' ? jsonData(code) : null), [code, language])
  const diff = language === 'diff' || language === 'patch'
  const structured = !!data || diff || html || diagram
  const lines = useMemo(() => code.split('\n'), [code])
  const diffLines = useMemo(() => (!showSource && diff ? parseUnifiedDiff(code) : null), [code, diff, showSource])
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
      diffLines ? <div className="agent-diff" dir="ltr">
        {diffLines.map((line, i) => <div key={i} data-line={line.type}>
          <span>{line.oldLine?.toLocaleString(intlLocale)}</span><span>{line.newLine?.toLocaleString(intlLocale)}</span><code>{line.raw}</code>
        </div>)}
      </div> : <pre dir="ltr"><code>{long && !expanded ? lines.slice(0, 12).join('\n').slice(0, 1400) : code}</code></pre>}
    {long && (!structured || showSource) && <button type="button" className="agent-expand"
      onClick={() => setExpanded(v => !v)}>{expanded ? t('work.collapse') : t('chat.showAll') + ' · ' + t('chat.lines') + ' · ' + lines.length.toLocaleString(intlLocale)}</button>}
  </div>
})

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
    const openExternal = (e: MouseEvent<HTMLAnchorElement>) => {
      e.preventDefault()
      setError(null)
      void window.iipark.workspace.openExternal(href).then(result => {
        if (!result.ok) setError(tr => tr('main.open') + ' · ' + tr('common.failed'))
      }).catch(err => setError(ipcError(err)))
    }
    return <><a href={href} title={href} target="_blank" rel="noopener noreferrer" onClick={openExternal}
      onAuxClick={e => { if (e.button === 1) openExternal(e) }}>{children}<ArrowUpRight size={12} /></a>{error && <span className="danger" role="alert" dir="auto">{error}</span>}</>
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

const REMARK_GFM_ONLY = [remarkGfm]
const REMARK_GFM_MATH = [remarkGfm, remarkMath]
const REHYPE_SANITIZE_PLUGIN: [typeof rehypeSanitize, typeof safeHtml] = [rehypeSanitize, safeHtml]
const REHYPE_KATEX_PLUGIN: [typeof rehypeKatex, { trust: false; maxExpand: number; maxSize: number }] = [
  rehypeKatex,
  { trust: false, maxExpand: 1000, maxSize: 30 }
]
const REHYPE_PLUGINS_TABLE = Array.from({ length: 8 }, (_, mask) => [
  ...(mask & 4 ? [rehypeRaw, REHYPE_SANITIZE_PLUGIN] : []),
  ...(mask & 2 ? [fileMentions] : []),
  ...(mask & 1 ? [REHYPE_KATEX_PLUGIN] : [])
])

function agentUrlTransform(url: string) {
  return defaultUrlTransform(url) || (localFile(url) ? url : '')
}

type RenderTextFn = (text: string) => ReactNode
const RenderTextContext = createContext<RenderTextFn | undefined>(undefined)

function decorateNodes(children: ReactNode, renderText?: RenderTextFn): ReactNode {
  return renderText ? Children.map(children, c => (typeof c === 'string' ? renderText(c) : c)) : children
}

const CONTEXT_DECORATED_TAGS = ['p', 'li', 'strong', 'em', 'del', 'td', 'th', 'h1', 'h2', 'h3', 'h4'] as const
const contextDecoratedComponents: Partial<Components> = {}
for (const Tag of CONTEXT_DECORATED_TAGS) {
  const Component = ({ children }: { children?: ReactNode }) => {
    const renderText = useContext(RenderTextContext)
    return createElement(Tag, null, decorateNodes(children, renderText))
  }
  Object.assign(contextDecoratedComponents, { [Tag]: Component })
}

export function markdownComponents(
  panel: boolean,
  sessionId?: string,
  imagePaths?: string[],
  renderText?: RenderTextFn,
  useRenderTextContext = false
) {
  const components = { ...blocks }
  const decorate = renderText
    ? (children: ReactNode) => decorateNodes(children, renderText)
    : undefined
  if (sessionId) {
    const baseParagraph = createParagraphRenderer({
      panel,
      sessionId,
      renderText: useRenderTextContext ? undefined : renderText,
      renderVisualization: ({ sessionId: sid, path, title }) => <Visualization sessionId={sid} path={path} title={title} />
    })
    components.p = useRenderTextContext
      ? ({ children, node }: { children?: ReactNode; node?: Element }) => {
          const ctxRenderText = useContext(RenderTextContext)
          const rendered = baseParagraph({ children, node })
          if (ctxRenderText && isValidElement(rendered) && rendered.type === 'p') {
            return createElement('p', null, decorateNodes(children, ctxRenderText))
          }
          return rendered
        }
      : baseParagraph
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
  if (useRenderTextContext) {
    for (const Tag of CONTEXT_DECORATED_TAGS) {
      if (Tag === 'p' && sessionId) continue
      Object.assign(components, { [Tag]: contextDecoratedComponents[Tag] })
    }
  } else if (decorate) {
    for (const Tag of CONTEXT_DECORATED_TAGS) {
      if (Tag === 'p' && sessionId) continue
      Object.assign(components, { [Tag]: ({ children }: { children?: ReactNode }) => <Tag>{decorate(children)}</Tag> })
    }
  }
  return components
}

const MarkdownChunk = memo(function MarkdownChunk({
  text,
  skipHtml,
  panel,
  components
}: {
  text: string
  skipHtml?: boolean
  panel: boolean
  components: Components
}) {
  const math = hasMathSyntax(text)
  const rawHtml = !skipHtml && hasHtmlTagSyntax(text)
  useEffect(() => {
    if (math) ensureKatexCss()
  }, [math])
  const remarkPlugins = math ? REMARK_GFM_MATH : REMARK_GFM_ONLY
  const rehypePlugins = REHYPE_PLUGINS_TABLE[(rawHtml ? 4 : 0) | (panel ? 2 : 0) | (math ? 1 : 0)]!
  return (
    <ReactMarkdown
      skipHtml={skipHtml}
      remarkPlugins={remarkPlugins}
      rehypePlugins={rehypePlugins}
      components={components}
      urlTransform={agentUrlTransform}
    >
      {text}
    </ReactMarkdown>
  )
})

export const AgentText = memo(function AgentText({ text, inline, renderText, markdown, skipHtml = markdown, sessionId, imagePaths }: {
  text: string
  sessionId?: string
  imagePaths?: string[]
  inline?: boolean
  markdown?: boolean
  skipHtml?: boolean
  renderText?: RenderTextFn
}) {
  useLanguage()
  const panel = !!useWorkspacePanel()
  const hasRenderText = Boolean(renderText)
  const imagePathsKey = imagePaths?.length ? imagePaths.join('\0') : ''
  // Keep element component types referentially stable across locale and renderText updates
  // so React never unmounts DOM subtrees, open previews, or active text selections.
  const components = useMemo(
    () => markdownComponents(panel, sessionId, imagePaths, undefined, hasRenderText),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [panel, sessionId, imagePathsKey, hasRenderText]
  )
  const chunks = useMemo(
    () => (inline || !text ? null : splitStableMarkdownBlocks(text, skipHtml)),
    [inline, text, skipHtml]
  )
  if (!text) return null
  const data = markdown ? null : jsonData(text)
  if (data) return inline
    ? <span className="agent-inline"><DataCount data={data} /></span>
    : <CodePanel code={text} language="json" />
  if (inline) {
    if (!INLINE_MD_RE.test(text)) return <span className="agent-inline">{text}</span>
    return <span className="agent-inline">
      <ReactMarkdown remarkPlugins={REMARK_GFM_ONLY} allowedElements={inlineTags} unwrapDisallowed components={previews}>{text}</ReactMarkdown>
    </span>
  }
  if (!skipHtml && /^\s*(?:<!doctype html\b|<html\b)/i.test(text)) return <CodePanel language="html" code={text} />
  const body = chunks
    ? chunks.map((chunk, i) => <MarkdownChunk key={i} text={chunk} skipHtml={skipHtml} panel={panel} components={components} />)
    : <MarkdownChunk text={text} skipHtml={skipHtml} panel={panel} components={components} />
  return <div className="agent-text">
    {hasRenderText ? <RenderTextContext.Provider value={renderText}>{body}</RenderTextContext.Provider> : body}
  </div>
})
