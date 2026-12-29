import { useLanguage } from '../state/i18n.js'
import { ChevronRight, File, FolderOpen, GitBranch, GitPullRequest, History, Maximize2, Minimize2, RefreshCw, X } from 'lucide-react'
import { useCallback, useMemo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { WorkspaceChangesResult } from '../../shared/types.js'
import type { WorkspaceRoot, WorkspaceScope } from '../../shared/workspace-panel.js'
import { ipcError, subscribeWorkSession, useLocalizedError } from '../state/useLocalizedError.js'
import { IIParkSelect } from './IIParkSelect.js'
import { WorkspaceContext, useWorkspacePanel, type ComposerReference, type WorkspaceRequest, type WorkspaceTab } from './workspaceContext.js'
import { WorkspaceFiles } from './WorkspaceFiles.js'
import { GitReview } from './GitReview.js'
import '../styles/workspace-panel.css'

export type FileDispatch = (path: string, project: string, botId?: string) => void

/** The panel stays inside the originating dialog's focus trap and draft. */
export function WorkspaceHost({ scope, children, compose, dispatch }: {
  scope: WorkspaceScope; children: ReactNode; compose?: boolean; dispatch?: FileDispatch
}) {
  const [active, setActive] = useState<WorkspaceRequest>()
  const [view, setView] = useState<{ tab: WorkspaceTab; branch: string; count: number }>()
  const composer = useRef<((value: ComposerReference) => void) | null>(null)
  const close = useCallback(() => { setActive(undefined); setView(undefined) }, [])
  useLayoutEffect(close, [scope.sessionId, scope.projectId, scope.workItemId, scope.robotId])
  const target = active?.scope ?? scope
  const controls = useMemo(() => ({
    composer, active, view, open: setActive, close,
    openFile: (path: string, line?: number, sessionId?: string) => setActive({ tab: 'files', file: { path, line, sessionId } })
  }), [active, close, view])
  return <WorkspaceContext.Provider value={controls}>
    {children}
    {active && <Panel key={JSON.stringify(target)} request={active} scope={target} onView={dispatch ? setView : undefined}
      cite={compose ? value => composer.current?.(value) : undefined} dispatch={dispatch} close={close} />}
  </WorkspaceContext.Provider>
}

export function ItemScope({ sessionId, itemId, children }: { sessionId?: string; itemId?: string; children: ReactNode }) {
  const panel = useWorkspacePanel()
  const value = useMemo(() => {
    if (!panel || !sessionId || !itemId) return null
    return {
      ...panel,
      openFile: (path: string, line?: number, owner?: string) => panel.open({
        scope: { sessionId, workItemId: itemId }, tab: 'files', file: { path, line, sessionId: owner }
      })
    }
  }, [panel, sessionId, itemId])
  if (!value) return <>{children}</>
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>
}

export function WorkspaceButton({ scope, tab = 'files', label, compact = false }: {
  scope?: WorkspaceScope; tab?: WorkspaceTab; label?: string; compact?: boolean
}) {
  const { t } = useLanguage()
  const panel = useWorkspacePanel()
  if (!panel) return null
  const title = label || (tab === 'changes' ? t('workspace.view') : t('workspace.files') + ' · ' + t('workspace.changes'))
  const selected = !!panel.active && (scope?.projectId ? scope.projectId === panel.active.scope?.projectId && (panel.view?.tab ?? panel.active.tab) === tab
    : !scope)
  return <button type="button" className="small ghost ws-launch" title={title} aria-label={title} aria-expanded={selected}
    onClick={e => {
      e.stopPropagation()
      if (selected) panel.close()
      else panel.open({ scope, tab })
    }}>
    {tab === 'changes' ? <GitPullRequest size={15} /> : <FolderOpen size={16} />}
    {!compact && <span>{label || t('workspace.files')}</span>}
  </button>
}

const itemRootsCache = new Map<string, WorkspaceRoot[]>()
const MAX_ITEM_ROOTS_CACHE = 128

/** Only this item's execution references are relevant, even if multiple items share one chat. */
export function ItemFiles({ sessionId, workItemId, version }: { sessionId: string; workItemId: string; version: number }) {
  const { t, intlLocale } = useLanguage()
  const panel = useWorkspacePanel()
  const cacheKey = `${sessionId}:${workItemId}:${version}`
  const [roots, setRoots] = useState<WorkspaceRoot[]>(() => itemRootsCache.get(cacheKey) ?? [])
  const [visible, setVisible] = useState(() => itemRootsCache.has(cacheKey) || typeof IntersectionObserver === 'undefined')
  const anchorRef = useRef<HTMLDivElement>(null)
  const scope = useMemo(() => ({ sessionId, workItemId }), [sessionId, workItemId])

  useEffect(() => {
    if (visible) return
    const node = anchorRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '200px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const cached = itemRootsCache.get(cacheKey)
    if (cached) {
      setRoots(cached)
      return
    }
    let live = true
    if (window.iipark?.panel) void window.iipark.panel.roots({ sessionId, workItemId })
      .then(items => {
        if (itemRootsCache.size >= MAX_ITEM_ROOTS_CACHE) {
          const oldest = itemRootsCache.keys().next().value
          if (oldest !== undefined) itemRootsCache.delete(oldest)
        }
        itemRootsCache.set(cacheKey, items)
        if (live) setRoots(items)
      }, () => { if (live) setRoots([]) })
    return () => { live = false }
  }, [visible, cacheKey, sessionId, workItemId, version])
  if (!panel) return null
  if (!visible) return <div ref={anchorRef} className="ws-delivery-sentinel" aria-hidden="true" />
  if (!roots.some(root => root.related.length || root.isolated || root.outputs?.length)) return null
  const outputs = roots.flatMap(root => (root.outputs ?? []).map(path => ({ path, root })))
  const count = roots.reduce((sum, root) => sum + root.related.length, 0)
  return <div className="ws-delivery">
    {outputs.slice(0, 3).map(({ path, root }) => <button type="button" className="small ghost" key={root.id + path} title={path}
      onClick={() => panel.open({ scope, tab: 'files', file: { path: root.path + '/' + path, sessionId: root.sessionId } })}>
      <File size={14} /><span>{path.split('/').pop()}</span>
    </button>)}
    <WorkspaceButton scope={scope} label={outputs.length > 3 ? t('workspace.allRelated') : t('workspace.related')} />
    {roots.some(r => r.isolated || (r.git && r.related.length > 0)) && <button type="button" className="small ws-review" onClick={() => panel.open({ scope, tab: 'changes' })}>
      <GitPullRequest size={14} />{t('workspace.review')}{count > 0 && ' · ' + count.toLocaleString(intlLocale)}<ChevronRight size={13} />
    </button>}
  </div>
}

function defaultRoot(roots: WorkspaceRoot[], request: WorkspaceRequest) {
  const file = request.file
  const byOwner = file?.sessionId && roots.find(root => root.sessionId === file.sessionId)
  const path = file?.path.replace(/^\.\//, '')
  if (path) {
    const match = roots.filter(r => path.startsWith(r.path + '/')).sort((a, b) => b.path.length - a.path.length)[0]
      ?? roots.find(r => r.related.includes(path) || r.outputs?.includes(path))
    if (match) return match
    if (byOwner && (byOwner.sessionId !== byOwner.scope.sessionId || !byOwner.scope.workItemId)) return byOwner
  }
  return roots.find(root => root.isolated && root.related.length) || roots.find(root => root.related.length)
    || roots.find(root => root.isolated) || byOwner || roots[0]
}

function Panel({ scope, request, cite, dispatch, close, onView }: {
  onView?: (view: { tab: WorkspaceTab; branch: string; count: number }) => void
  scope: WorkspaceScope; request: WorkspaceRequest; cite?: (value: ComposerReference) => void; dispatch?: FileDispatch; close: () => void
}) {
  const { t, intlLocale } = useLanguage()
  const ref = useRef<HTMLElement>(null)
  const [roots, setRoots] = useState<WorkspaceRoot[]>()
  const [error, setError] = useLocalizedError()
  const [wide, setWide] = useState(false)
  const [revision, setRevision] = useState(0)
  const [current, setCurrent] = useState<string>()
  const [file, setFile] = useState(request.file)
  const [tab, setTab] = useState(request.tab)
  const [focus, setFocus] = useState<string>()
  const [seenGit, setSeenGit] = useState(false)
  const [status, setStatus] = useState<{ id: string; value: WorkspaceChangesResult }>()
  const [gitError, setGitError] = useLocalizedError()
  const [refreshing, setRefreshing] = useState(false)
  const [applied, setApplied] = useState(false)
  const reference = cite && ((value: ComposerReference) => {
    setWide(false)
    cite(value)
  })
  const root = roots?.find(r => r.id === current) ?? (roots && defaultRoot(roots, request))
  const git = status?.id === root?.id ? status?.value : undefined
  const refresh = () => setRevision(n => n + 1)

  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || ref.current?.closest('[inert]') ||
        document.querySelector('.iipark-options, dialog[open], .chat-commands, .chat-model-options')) return
      event.preventDefault()
      close()
    }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [close])
  useEffect(() => {
    let live = true
    setError('')
    window.iipark.panel.roots(scope).then(items => {
      if (live) setRoots(items)
    }, err => {
      if (live) { setRoots([]); setError(ipcError(err)) }
    })
    return () => { live = false }
  }, [scope.sessionId, scope.projectId, scope.workItemId, scope.robotId, revision])
  useEffect(() => {
    if (!scope.sessionId) return
    return subscribeWorkSession(event => {
      if (event.type === 'session_config_updated' && event.sessionId === scope.sessionId && event.permissionMode === 'full_auto') {
        setRevision(n => n + 1)
      }
    })
  }, [scope.sessionId])

  useLayoutEffect(() => {
    setCurrent(undefined)
    setFile(request.file)
    setTab(request.tab)
    setFocus(undefined)
    setApplied(false)
  }, [request])
  useEffect(() => {
    if (!root) return
    let live = true
    setRefreshing(true)
    setGitError('')
    void window.iipark.panel.changes(root, '').then(value => {
      if (live) setStatus({ id: root.id, value })
    }, err => { if (live) { setStatus(undefined); setGitError(ipcError(err)) } })
      .finally(() => { if (live) setRefreshing(false) })
    return () => { live = false }
  }, [root?.id, revision])
  useLayoutEffect(() => {
    if (tab !== 'files') setSeenGit(true)
  }, [tab])

  const switchRoot = (id: string) => {
    setCurrent(id)
    if (tab === 'history' && !roots?.find(r => r.id === id)?.git) setTab('files')
    setFile(undefined)
    setFocus(undefined)
    setApplied(false)
  }
  const entries: [WorkspaceTab, string, typeof File][] = [['files', t('workspace.files'), FolderOpen]]
  if (root?.git || git?.isGitRepo || root?.isolated || gitError || tab !== 'files') entries.push(['changes', t('workspace.changes'), GitPullRequest])
  if (root?.git || git?.isGitRepo) entries.push(['history', t('workspace.history'), History])
  const reviewable = git && (git.isGitRepo || root?.isolated && root.sourcePath)
  const count = new Set(git?.changes.filter(c => c.area !== 'branch').map(c => c.path)).size
  useLayoutEffect(() => {
    if (git?.isGitRepo) onView?.({ tab, branch: git.branch || 'HEAD', count })
  }, [onView, tab, git?.isGitRepo, git?.branch, count])
  return <aside ref={ref} className={'ws-panel' + (wide ? ' ws-wide' : '')} aria-label={t('workspace.files') + ' · Git'}>
    <div className="ws-head">
      <div className="ws-project" title={root?.path}>
        {root && roots && roots.length > 1 ? <IIParkSelect aria-label={t('projects.pick')} value={root.id}
          options={roots.map(r => ({ value: r.id, label: [r.nameKey ? t(r.nameKey) : r.name, r.isolated ? t('workspace.copy') : '', r.branch, r.readOnly ? t('workspace.readOnly') : ''].filter(Boolean).join(' · ') }))}
          onChange={switchRoot} /> : <strong>{root?.nameKey ? t(root.nameKey) : root?.name || t('workspace.files')}</strong>}
        {root && <small>{root.path}</small>}
      </div>
      <button type="button" className="ghost" title={t('workspace.refresh')} aria-label={t('workspace.refresh')} onClick={refresh} disabled={refreshing}><RefreshCw size={15} /></button>
      <button type="button" className="ghost" title={wide ? t('workspace.restore') : t('workspace.expand')} aria-label={wide ? t('workspace.restore') : t('workspace.expand')} onClick={() => setWide(v => !v)}>
        {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </button>
      <button type="button" className="ghost" title={t('common.close')} aria-label={t('common.close') + ' · ' + t('workspace.files') + ' · Git'} onClick={close}><X size={18} /></button>
    </div>
    {root && roots ? <>
      <nav className="ws-tabs" aria-label={t('app.projects')}>
        {entries.map(([id, label, Icon]) => <button key={id} type="button" aria-pressed={id === tab}
          onClick={() => { if (tab === 'files' && id !== 'files') refresh(); setTab(id); if (id !== 'files') setFocus(undefined) }}>
          <Icon size={15} />{label}{id === 'changes' && !!count && <span>{count.toLocaleString(intlLocale)}</span>}
        </button>)}
        {root.readOnly && <small>{t('workspace.readOnly')}</small>}
        {git?.isGitRepo && <small className="ws-branch" title={git.branch || t('workspace.detached')}><GitBranch size={13} /><span>{git.branch || 'HEAD'}</span></small>}
      </nav>
      {applied && <div className="ws-note" role="status">{t('workspace.applied')}
        {roots.find(r => r.path === root.sourcePath) && <button type="button" className="small" onClick={() => {
          switchRoot(roots.find(r => r.path === root.sourcePath)!.id)
          setTab('changes')
        }}>{t('workspace.sourceChanges')}</button>}
      </div>}
      {tab === 'files' && <WorkspaceFiles key={root.id} root={root} roots={roots} file={file} status={git} revision={revision}
        choose={(path, id, line) => { if (id && id !== root.id) switchRoot(id); setFile({ path, line }) }}
        showHistory={path => { setFocus(path); setTab('history') }}
        showDiff={path => { setFocus(path); setTab('changes') }} cite={reference} dispatch={dispatch} />}
      {tab !== 'files' && !reviewable && <div className="ws-empty">
        {gitError || (!git ? t('common.loading') : t('workspace.noGit'))}
        <button type="button" className="small" onClick={() => setTab('files')}>{t('workspace.browse')}</button>
      </div>}
      {git && reviewable && (tab !== 'files' || seenGit) && <div hidden={tab === 'files'} className="ws-git">
        <GitReview key={root.id} root={root} roots={roots} status={git} tab={tab === 'history' ? 'history' : 'changes'}
          focusPath={focus} clearFilter={() => setFocus(undefined)} refresh={refresh} openFile={path => { setFile({ path }); setTab('files') }}
          quote={reference && (text => reference({ text }))} onApplied={() => { setApplied(true); refresh() }} />
      </div>}
    </> : <div className="ws-empty">
      <FolderOpen size={28} />{error || (!roots ? t('common.loading') : t('workspace.empty'))}
      {error && <button className="small" type="button" onClick={refresh}>{t('common.retry')}</button>}
    </div>}
  </aside>
}
