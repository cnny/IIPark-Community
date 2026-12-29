import { useLanguage } from '../state/i18n.js'
import { ArrowLeft, ArrowUpRight, AtSign, ChevronRight, Code2, Eye, File, FileCode2, FileImage, FileText, Film, Folder, FolderOpen, GitPullRequest, History, Music, Search, X } from 'lucide-react'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { WorkspaceChangesResult, WorkspaceFileEntry } from '../../shared/types.js'
import type { WorkspacePreview, WorkspaceRoot } from '../../shared/workspace-panel.js'
import { ipcError, resultError, useLocalizedError } from '../state/useLocalizedError.js'
import { useIIParkState } from '../state/store.js'
import { AgentText } from './AgentText.js'
import { IIParkSelect } from './IIParkSelect.js'
import { defaultPreviewSource } from './previewLogic.js'
import type { FileDispatch } from './WorkspacePanel.js'
import { WorkspaceContext, useWorkspacePanel, type ComposerReference, type WorkspaceRequest } from './workspaceContext.js'

interface FileProps {
  root: WorkspaceRoot
  roots: WorkspaceRoot[]
  file?: WorkspaceRequest['file']
  status?: WorkspaceChangesResult
  revision: number
  choose: (path: string, id?: string, line?: number) => void
  showDiff: (path: string) => void
  showHistory: (path: string) => void
  cite?: (value: ComposerReference) => void
  dispatch?: FileDispatch
}

function FileIcon({ name }: { name: string }) {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const Icon = /^(png|jpe?g|webp|gif|bmp|svg)$/.test(ext) ? FileImage :
    /^(mp4|mov|webm|ogv)$/.test(ext) ? Film : /^(mp3|m4a|wav|flac|ogg)$/.test(ext) ? Music :
    /^(md|txt|pdf|docx?)$/.test(ext) ? FileText : name.includes('.') ? FileCode2 : File
  return <Icon size={15} className={Icon === FileCode2 ? 'ws-code-icon' : 'ws-file-icon'} />
}

function Entry({ path, folder, open, search, status, choose, showDiff, selected }: {
  path: string; folder?: boolean; open?: boolean; search?: boolean; selected: boolean
} & Pick<FileProps, 'status' | 'choose' | 'showDiff'>) {
  const { t } = useLanguage()
  const change = !folder && status?.changes.find(c => c.path === path && c.area !== 'branch')
  const reviewLabel = change ? [t('workspace.view'), t(change.conflict ? 'git.conflict' : change.kind === 'added' ? 'git.added' : 'git.modified'), path].join(' · ') : undefined
  const FolderIcon = open ? FolderOpen : Folder
  return <div className="ws-entry" data-current={selected || undefined}>
    <button type="button" title={path} aria-expanded={folder ? !!open : undefined} onClick={() => choose(path)}>
      {folder ? <><ChevronRight className={open ? 'ws-turned' : ''} size={13} /><FolderIcon size={15} className="ws-folder" /></>
        : <FileIcon name={path} />}
      <span>{search ? path : path.split('/').pop()}</span>
    </button>
    {change && <button type="button" className={'ws-marker ' + change.kind} onClick={() => showDiff(path)}
      title={reviewLabel} aria-label={reviewLabel}>{change.conflict ? '!' : change.kind === 'added' ? 'A' : 'M'}</button>}
  </div>
}

type TreeProps = Pick<FileProps, 'root' | 'status' | 'showDiff' | 'choose' | 'revision'> & { dir: string; query?: string; selected?: string }
function Tree(props: TreeProps) {
  const { t } = useLanguage()
  const { root, dir, query, selected, revision } = props
  const [items, setItems] = useState<WorkspaceFileEntry[]>()
  const [error, setError] = useLocalizedError()
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  useEffect(() => {
    let live = true
    setItems(undefined)
    setError('')
    const timer = setTimeout(() => {
      const api = window.iipark.panel
      void (query ? api.search(root, query) : api.list(root, dir)).then(rows => {
        if (live) setItems(rows)
      }, err => { if (live) setError(ipcError(err)) })
    }, query ? 180 : 0)
    return () => { live = false; clearTimeout(timer) }
  }, [root.id, dir, query, revision])
  useEffect(() => {
    if (!selected || query) return
    const parent = items?.find(f => f.isDirectory && selected.startsWith(f.relPath + '/'))
    if (parent) setExpanded(prev => new Set(prev).add(parent.relPath))
  }, [selected, items, query])
  if (!items?.length) return <div className="ws-tree-message">{error || (!items ? t('common.loading') : query ? t('workspace.none') : t('workspace.emptyFolder'))}</div>
  return items.map(item => {
    const path = item.relPath
    const open = expanded.has(path)
    return <div key={path}>
      <Entry {...props} path={path} search={!!query} folder={item.isDirectory} open={open} selected={selected === path}
        choose={item.isDirectory ? () => setExpanded(prev => {
          const next = new Set(prev)
          if (open) next.delete(path)
          else next.add(path)
          return next
        }) : props.choose} />
      {item.isDirectory && open && <div className="ws-nested"><Tree {...props} dir={path} query={undefined} /></div>}
    </div>
  })
}

function Source({ content, line }: { content: string; line?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (ref.current && line) ref.current.scrollTop = Math.max(0, (line - 4) * 21)
  }, [line, content])
  const length = content.split('\n').length
  return <div className="ws-source" dir="ltr" ref={ref}>
    <pre aria-hidden="true">{Array.from({length}, (_, i) => i + 1).join('\n')}</pre>
    <pre>{line && line <= length && <i style={{ top: (line - 1) * 21 }} />}{content}</pre>
  </div>
}

const Document = memo(function Document({ preview, line, source }: { preview: WorkspacePreview; line?: number; source: boolean }) {
  const { t } = useLanguage()
  const [failed, setFailed] = useState(false)
  const panel = useWorkspacePanel()
  const { name, content, url, mimeType } = preview
  const markdownPanel = useMemo(() => {
    if (!panel) return null
    const baseDir = preview.path.slice(0, preview.path.lastIndexOf('/') + 1)
    return {
      ...panel,
      openFile: (path: string, targetLine?: number) => panel.open({
        tab: 'files', scope: panel.active?.scope,
        file: { path: path.startsWith('/') ? path : baseDir + path, line: targetLine }
      })
    }
  }, [panel, preview.path])
  if (failed) return <div className="ws-empty">{t('workspace.failed') + ' · ' + t('workspace.finder')}</div>
  if (url && mimeType?.startsWith('video/')) return <video controls playsInline preload="metadata" src={url} aria-label={name} onError={() => setFailed(true)} />
  if (url && mimeType?.startsWith('audio/')) return <audio controls preload="metadata" src={url} aria-label={name} onError={() => setFailed(true)} />
  if (preview.kind === 'image') return <img alt={name} src={preview.dataUrl || url} onError={() => setFailed(true)} />
  if (content === undefined) return <div className="ws-empty">{t('workspace.unsupported') + ' · ' + t('workspace.finder')}</div>
  if (!source && preview.document) return <iframe title={name} sandbox="allow-scripts" srcDoc={preview.document} referrerPolicy="no-referrer" />
  if (!source && preview.kind === 'markdown' && markdownPanel) return <div className="ws-markdown">
    <WorkspaceContext.Provider value={markdownPanel}>
      <AgentText text={content} markdown />
    </WorkspaceContext.Provider>
  </div>
  return <Source content={content} line={line} />
})

function CiteButton({ body, root, preview, inRoot, cite }: {
  body: RefObject<HTMLDivElement | null>
  root: WorkspaceRoot
  preview: WorkspacePreview
  inRoot: boolean
  cite: (value: ComposerReference) => void
}) {
  const { t } = useLanguage()
  const [selection, setSelection] = useState('')
  useEffect(() => {
    const read = () => {
      const range = window.getSelection()
      const next = range && body.current?.contains(range.anchorNode) && body.current.contains(range.focusNode)
        ? range.toString().trim() : ''
      setSelection(prev => (prev === next ? prev : next))
    }
    document.addEventListener('selectionchange', read)
    return () => document.removeEventListener('selectionchange', read)
  }, [body])
  return <button type="button" className="small accent" onMouseDown={e => e.preventDefault()}
    onClick={() => {
      const text = selection ? '「' + selection + '」' : undefined
      cite(root.canMention && inRoot ? { path: preview.path, text } : { text: [preview.path, text].filter(Boolean).join('\n') })
    }}>
    <AtSign size={14} />{selection ? t('workspace.selection') : t('workspace.cite')}
  </button>
}

function Dispatch({ path, project, send }: { path: string; project: string; send: FileDispatch }) {
  const { t } = useLanguage()
  const members = useIIParkState(s => s.hud?.roster)
  return <IIParkSelect aria-label={t('workspace.dispatch')} value="" placeholder={t('workspace.dispatch')}
    options={[{ value: 'secretary', label: t('workspace.arrange') }, ...(members ?? []).filter(m => !m.retired)
      .map(m => ({ value: m.botId, label: [m.name, m.title].filter(Boolean).join(' · ') }))]}
    onChange={id => send(path, project, id === 'secretary' ? undefined : id)} />
}

export { defaultPreviewSource } from './previewLogic.js'

function FilePreview({ root, roots, file, revision, choose, status, showDiff, showHistory, cite, dispatch, back }: FileProps & { back: () => void }) {
  const { t, intlLocale } = useLanguage()
  const path = file!.path
  const line = file!.line
  const [sourceOverride, setSourceOverride] = useState<boolean | undefined>(undefined)
  const [preview, setPreview] = useState<WorkspacePreview>()
  const [matches, setMatches] = useState<{ id: string; path: string }[]>([])
  const [error, setError] = useLocalizedError()
  const body = useRef<HTMLDivElement>(null)
  const source = sourceOverride ?? defaultPreviewSource(preview, line)
  useEffect(() => {
    const api = window.iipark.panel
    let live = true
    let url: string | undefined
    setSourceOverride(undefined)
    async function load() {
      const result = await api.preview(root, path)
      if (!live) { if (result.url) void api.release(result.url); return }
      url = result.url
      if (result.ok) { setPreview(result); return }
      // A short file name in a message can have several matches. Let the owner pick.
      if (!path.startsWith('/') && !path.includes('..')) {
        const name = path.split('/').pop()!
        const paths = (await Promise.all(roots.map(async r => (await api.search(r, name))
          .filter(f => !f.isDirectory && (f.relPath === path || f.relPath.endsWith('/' + path)))
          .map(f => ({ id: r.id, path: f.relPath }))))).flat()
        if (!live) return
        if (paths.length === 1) { choose(paths[0]!.path, paths[0]!.id, line); return }
        if (paths.length) { setMatches(paths); return }
      }
      setError(resultError(result.error, result.mainNotice) || (translate => translate('main.fileMissing')))
    }
    void load().catch(err => { if (live) setError(ipcError(err)) })
    return () => { live = false; if (url) void api.release(url) }
  }, [root.id, path, revision])
  const rel = path.startsWith(root.path + '/') ? path.slice(root.path.length + 1) : path.replace(/^\.\//, '')
  const inRoot = !preview || preview.path.startsWith(root.path + '/')
  const change = status?.changes.some(c => c.path === rel && c.area !== 'branch')
  const canRender = preview?.document || preview?.kind === 'markdown'
  return <section className="ws-preview">
    <div className="ws-preview-head">
      <button type="button" className="ghost ws-back" onClick={back} aria-label={t('workspace.back')} title={t('workspace.back')}><ArrowLeft size={16} /></button>
      <span dir="ltr" title={path}>{rel}{line ? ':' + line : ''}</span>
      {change && <button type="button" className="ghost" onClick={() => showDiff(rel)} title={t('workspace.view')}><GitPullRequest size={14} />{t('workspace.diff')}</button>}
      {status?.isGitRepo && inRoot && <button type="button" className="ghost" onClick={() => showHistory(rel)}
        title={t('workspace.files') + ' · ' + t('workspace.history')} aria-label={t('workspace.files') + ' · ' + t('workspace.history')}><History size={15} /></button>}
      {canRender && <button type="button" className="ghost" onClick={() => setSourceOverride(!source)}>
        {source ? <><Eye size={14} />{t('workspace.preview')}</> : <><Code2 size={15} />{t('workspace.source')}</>}
      </button>}
      {preview && <button type="button" className="ghost" title={t('workspace.finder')} aria-label={t('workspace.finder')}
        onClick={() => void window.iipark.workspace.revealInFinder(preview.path).catch(err => setError(ipcError(err)))}>
        <ArrowUpRight size={16} /></button>}
    </div>
    {preview?.truncated && <div className="ws-note">{t('workspace.truncated')}</div>}
    {error && <div role="alert" className="ws-note">{error}</div>}
    <div className="ws-body" ref={body}>
      {preview ? <Document preview={preview} source={source} line={line} /> :
        matches.length ? <div className="ws-empty">{t('main.fileSelect')}
          {matches.map(m => {
            const parent = roots.find(r => r.id === m.id)
            return <button type="button" key={m.id + m.path} onClick={() => choose(m.path, m.id, line)}>{roots.length > 1 && parent && <><bdi>{parent.nameKey ? t(parent.nameKey) : parent.name}</bdi> / </>}<bdi dir="ltr">{m.path}</bdi></button>
          })}
        </div> : !error && <div className="ws-empty">{t('common.loading')}</div>}
    </div>
    {preview && <div className="ws-preview-foot">
      <small>{preview.size >= 1048576
        ? (preview.size / 1048576).toLocaleString(intlLocale, { style: 'unit', unit: 'megabyte', minimumFractionDigits: 1, maximumFractionDigits: 1 })
        : Math.ceil(preview.size / 1024).toLocaleString(intlLocale, { style: 'unit', unit: 'kilobyte' })}</small>
      {dispatch && <Dispatch path={preview.path} project={root.name} send={dispatch} />}
      {cite && <CiteButton body={body} root={root} preview={preview} inRoot={inRoot} cite={cite} />}
    </div>}
  </section>
}

export function WorkspaceFiles(props: FileProps) {
  const { t, intlLocale } = useLanguage()
  const { root, file, status, choose, revision, showDiff } = props
  const [query, setQuery] = useState('')
  const [list, setList] = useState(false)
  useLayoutEffect(() => setList(false), [file])
  const path = file?.path
  const selected = path?.startsWith(root.path + '/') ? path.slice(root.path.length + 1) : path
  return <div className={'ws-files' + (file && !list ? ' has-preview' : '')}>
    <div className="ws-browser">
      <div className="ws-search"><Search size={15} /><input type="search" placeholder={t('workspace.search')} aria-label={t('workspace.search')} value={query} onChange={e => setQuery(e.target.value)} />
        {query && <button className="ghost" aria-label={t('projects.clear') + ' · ' + t('workspace.search')} title={t('projects.clear') + ' · ' + t('workspace.search')} onClick={() => setQuery('')}><X size={14} /></button>}
      </div>
      <div className="ws-tree">
        {!query && root.related.length > 0 && <>
          <h4>{root.scope.workItemId || root.scope.robotId ? t('workspace.taskFiles') : t('workspace.chatFiles')} · {root.related.length.toLocaleString(intlLocale)}</h4>
          {root.related.map(path => <Entry key={path} path={path} selected={selected === path} search status={status} showDiff={showDiff} choose={choose} />)}
          <h4>{t('workspace.all')}</h4>
        </>}
        <Tree {...props} query={query.trim()} dir="" selected={selected} />
      </div>
    </div>
    {file && !list && <FilePreview key={JSON.stringify([file.path, file.line, revision])} {...props} back={() => setList(true)} />}
  </div>
}
