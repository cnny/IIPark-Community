import { useLanguage } from '../state/i18n.js'
import { WorkspaceHost, WorkspaceButton, type FileDispatch } from './WorkspacePanel.js'
import { useWorkspacePanel } from './workspaceContext.js'
import { DialogLayer } from './DialogLayer.js'
import {
  Check, ExternalLink, FileText, Folder, FolderOpen, FolderPlus, Folders, GitBranch, LocateFixed,
  Pencil, PencilLine, Save, Trash2, Users, X
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { Project } from '../../shared/types.js'
import '../styles/library.css'
import { projectActivity } from '../state/logic.js'
import type { Translate } from '../../shared/i18n.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { useHudSlice, useIIParkState, useIIParkStore } from '../state/store.js'

const COLOR_SWATCHES = ['#2563EB', '#059669', '#D97706', '#7C3AED', '#0891B2', '#DB2777'] as const
const PROJECT_GIT_CACHE_TTL_MS = 15_000
const PROJECT_GIT_CONCURRENCY = 2
const projectGitCache = new Map<string, { at: number; value: { branch: string; count: number } | null }>()
const projectGitQueue: Array<() => void> = []
let projectGitInFlight = 0

function scheduleProjectGitProbe<T>(run: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const start = () => {
      projectGitInFlight++
      void run().then(resolve, reject).finally(() => {
        projectGitInFlight--
        const next = projectGitQueue.shift()
        if (next) next()
      })
    }
    if (projectGitInFlight < PROJECT_GIT_CONCURRENCY) start()
    else projectGitQueue.push(start)
  })
}

function ProjectFiles({ project }: { project: Project }) {
  const { t, intlLocale } = useLanguage()
  const panel = useWorkspacePanel()
  const view = panel?.active?.scope?.projectId === project.id ? panel.view : undefined
  const cacheKey = `${project.id}:${project.folderPath ?? ''}`
  const containerRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => {
    const cached = projectGitCache.get(cacheKey)
    return Boolean(cached && Date.now() - cached.at < PROJECT_GIT_CACHE_TTL_MS) || typeof IntersectionObserver === 'undefined'
  })
  const [git, setGit] = useState<{ branch: string; count: number } | undefined>(() => {
    const cached = projectGitCache.get(cacheKey)
    return cached && Date.now() - cached.at < PROJECT_GIT_CACHE_TTL_MS ? (cached.value ?? undefined) : undefined
  })

  useEffect(() => {
    if (visible) return
    const node = containerRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        setVisible(true)
        observer.disconnect()
      }
    }, { rootMargin: '120px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const cached = projectGitCache.get(cacheKey)
    if (cached && Date.now() - cached.at < PROJECT_GIT_CACHE_TTL_MS) {
      setGit(cached.value ?? undefined)
      return
    }
    let live = true
    setGit(undefined)
    const api = window.iipark.panel
    void scheduleProjectGitProbe(async () => {
      if (!live) return
      const [root] = await api.roots({ projectId: project.id })
      if (!live || !root?.git) {
        projectGitCache.set(cacheKey, { at: Date.now(), value: null })
        return
      }
      const status = await api.changes(root)
      const result = status.isGitRepo
        ? { branch: status.branch || 'HEAD', count: new Set(status.changes.map(file => file.path)).size }
        : null
      projectGitCache.set(cacheKey, { at: Date.now(), value: result })
      if (live && result) setGit(result)
    }).catch(() => { /* Opening the directory presents any access error in the panel. */ })
    return () => { live = false }
  }, [visible, cacheKey, project.id, project.folderPath])
  useEffect(() => {
    if (view && git) {
      const next = { branch: view.branch, count: view.count }
      projectGitCache.set(cacheKey, { at: Date.now(), value: next })
      setGit(next)
    }
  }, [view, cacheKey])
  return <div ref={containerRef} className="ws-project-actions">
    <WorkspaceButton scope={{ projectId: project.id }} label={t('workspace.browse')} />
    {git && <>
      <WorkspaceButton scope={{ projectId: project.id }} tab="changes" label={t('workspace.view') + (git.count ? ' · ' + git.count.toLocaleString(intlLocale) : '')} />
      <small className="ws-branch" title={git.branch}><GitBranch size={13} /><span>{git.branch}</span></small>
    </>}
  </div>
}

export interface ProjectLibraryDrawerProps {
  onDispatch: FileDispatch
  highlightProjectId?: string
  onHighlightProject: (projectId?: string) => void
  onClose: () => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export function ProjectLibraryDrawer({
  onDispatch,
  highlightProjectId,
  onHighlightProject,
  onClose,
  onNotify
}: ProjectLibraryDrawerProps) {
  const { t, intlLocale } = useLanguage()
  const store = useIIParkStore()
  const projects = useIIParkState((s) => s.projects)
  const hudTasks = useHudSlice('tasks')
  const hudQueue = useHudSlice('queue')
  const hudRoster = useHudSlice('roster')
  const secretaryName = useIIParkState((s) => s.hud?.secretary.name)

  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newDesc, setNewDesc] = useState('')
  const [newPath, setNewPath] = useState<string | null>(null)
  const [newColor, setNewColor] = useState<string>(COLOR_SWATCHES[0])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useLocalizedError()

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editName, setEditName] = useState('')
  const [editDesc, setEditDesc] = useState('')
  const [editPath, setEditPath] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  const activeProjects = projects.filter((p) => !p.archived)
  const tasks = hudTasks ?? []
  const queue = hudQueue ?? []
  const roster = hudRoster ?? []

  const handlePickFolder = async (target: 'new' | 'edit') => {
    setError(null)
    try {
      const picked = await window.iipark.projects.pickFolder()
      if (picked.canceled || !picked.path) return
      if (target === 'new') {
        setNewPath(picked.path)
        if (!newName.trim() && picked.name) setNewName(picked.name)
      } else {
        setEditPath(picked.path)
        if (!editName.trim() && picked.name) setEditName(picked.name)
      }
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('projects.pick') + ' · ' + translate('common.failed'))
    }
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = newName.trim()
    if (!name) {
      setError(translate => translate('main.projectName'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      await store.createProject({
        name,
        description: newDesc.trim() || undefined,
        folderPath: newPath,
        color: newColor,
        icon: newPath ? 'folder' : 'book'
      })
      setNewName('')
      setNewDesc('')
      setNewPath(null)
      setAdding(false)
      onNotify(translate => translate('common.added') + ' · \u2068' + name + '\u2069')
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('projects.new') + ' · ' + translate('common.failed'))
    } finally {
      setSaving(false)
    }
  }

  const startEdit = (p: Project) => {
    setAdding(false)
    setEditingId(p.id)
    setEditName(p.name)
    setEditDesc(p.description ?? '')
    setEditPath(p.folderPath)
    setConfirmDeleteId(null)
    setError(null)
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editingId) return
    const name = editName.trim()
    if (!name) {
      setError(translate => translate('main.projectName'))
      return
    }
    setSaving(true)
    setError(null)
    try {
      const updated = await store.updateProject(editingId, {
        name,
        description: editDesc.trim(),
        folderPath: editPath
      })
      if (!updated) return setError(translate => translate('main.projectChanged'))
      setEditingId(null)
      onNotify(translate => translate('people.updated') + ' · \u2068' + name + '\u2069')
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.save') + ' · ' + translate('common.failed'))
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (p: Project) => {
    setSaving(true)
    setError(null)
    try {
      const result = await store.deleteProject(p.id)
      if (!result.ok) return setError(translate => translate('projects.inUse'))
      if (highlightProjectId === p.id) onHighlightProject(undefined)
      setConfirmDeleteId(null)
      onNotify(translate => translate('common.removed') + ' · \u2068' + p.name + '\u2069')
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('projects.delete') + ' · ' + translate('common.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogLayer
      className="iipark-backdrop"
      style={{ justifyContent: 'flex-end', padding: 0 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
    <WorkspaceHost scope={{}} dispatch={onDispatch}>
      <section className="iipark-drawer project-library" role="dialog" aria-modal="true" aria-label={t('app.projects')}>
        <div className="iipark-dialog-head">
          <div>
            <Folders size={17} className="gold" />
            <h2>{t('app.projects')}</h2>
            <span className="num">{activeProjects.length.toLocaleString(intlLocale)}</span>
          </div>
          <div>
            <button
              type="button"
              className={adding ? 'small' : 'small primary'}
              onClick={() => {
                setAdding((v) => !v)
                setConfirmDeleteId(null)
                setError(null)
              }}
            >
              {adding ? <><X size={15} />{t('common.cancel')}</> : <><FolderPlus size={16} />{t('projects.new')}</>}
            </button>
            <button type="button" className="close" aria-label={t('common.close') + ' · ' + t('app.projects')} onClick={onClose}>
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        <div className="iipark-dialog-body">
          <p>
            {t('projects.hint')}
          </p>

          {error && (
            <div className="inline-error" role="alert">
              {error}
            </div>
          )}

          {adding && (
            <form
              onSubmit={(e) => void handleCreate(e)}
              className="iipark-project-card"
            >
              <div className="iipark-field">
                <label><Folder size={15} />{t('projects.folder') + ' · ' + t('providers.optional')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    dir={newPath ? 'ltr' : undefined}
                    value={newPath ?? ''}
                    readOnly
                    aria-label={t('projects.folder')}
                    title={newPath || t('projects.noFolder')}
                    placeholder={t('projects.noFolder')}
                    style={{ flex: 1, fontSize: 12 }}
                  />
                  <button
                    type="button"
                    className="small"
                    onClick={() => void handlePickFolder('new')}
                  >
                    <FolderOpen size={15} />
                    {t('projects.pick')}
                  </button>
                  {newPath && (
                    <button
                      type="button"
                      className="small ghost"
                      onClick={() => setNewPath(null)}
                    >
                      <X size={15} />{t('projects.clear')}
                    </button>
                  )}
                </div>
              </div>

              <div className="iipark-field">
                <label><PencilLine size={15} />{t('projects.name')}</label>
                <input
                  aria-label={t('projects.name')}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={t('projects.nameExample')}
                  maxLength={48}
                  required
                />
              </div>

              <div className="iipark-field">
                <label><FileText size={15} />{t('projects.summary')}</label>
                <textarea
                  aria-label={t('projects.summary') + ' · ' + (secretaryName ?? t('app.secretary'))}
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder={t('projects.sample')}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  {COLOR_SWATCHES.map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-label={t('projects.color') + ' ' + color}
                      onClick={() => setNewColor(color)}
                      style={{
                        width: 24,
                        height: 24,
                        padding: 0,
                        borderRadius: 5,
                        background: color,
                        border: newColor === color ? '2px solid var(--ink)' : '1px solid var(--border)'
                      }}
                      aria-pressed={newColor === color}
                    >{newColor === color && <Check size={15} />}</button>
                  ))}
                </div>
                <button type="submit" className="small primary" disabled={saving}>
                  <Check size={15} />
                  {saving ? t('common.saving') : t('projects.new')}
                </button>
              </div>
            </form>
          )}

          {highlightProjectId && (
            <div className="project-highlight">
              <LocateFixed size={16} />
              <span>
                {t('projects.highlight') + ' · '}
                <strong>
                  {activeProjects.find((p) => p.id === highlightProjectId)?.name ?? highlightProjectId}
                </strong>
              </span>
              <button
                type="button"
                className="small ghost"
                onClick={() => onHighlightProject(undefined)}
              >
                <X size={15} />{t('projects.unhighlight')}
              </button>
            </div>
          )}

          {activeProjects.length === 0 ? (
            <div className="iipark-empty">
              <p>{t('projects.empty', { value: secretaryName ?? t('app.secretary') })}</p>
            </div>
          ) : (
            <div>
              {activeProjects.map((p) => {
                const activity = projectActivity(tasks, p.id, queue)
                const isHighlighted = highlightProjectId === p.id
                const isEditing = editingId === p.id
                const memberNames = activity.members
                  .map((id) => roster.find((r) => r.botId === id)?.name)
                  .filter((name): name is string => !!name)

                if (isEditing) {
                  return (
                    <form
                      key={p.id}
                      onSubmit={(e) => void handleSaveEdit(e)}
                      className="iipark-project-card"
                    >
                      <div className="iipark-field">
                        <label><PencilLine size={15} />{t('projects.name')}</label>
                        <input
                          aria-label={t('projects.name')}
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          maxLength={48}
                          required
                        />
                      </div>
                      <div className="iipark-field">
                        <label><FileText size={15} />{t('projects.summary')}</label>
                        <textarea
                          aria-label={t('projects.summary')}
                          rows={2}
                          value={editDesc}
                          onChange={(e) => setEditDesc(e.target.value)}
                        />
                      </div>
                      <div className="iipark-field">
                        <label><Folder size={15} />{t('projects.folder')}</label>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <input
                            dir={editPath ? 'ltr' : undefined}
                            value={editPath ?? ''}
                            readOnly
                            aria-label={t('projects.folder')}
                            title={editPath || t('projects.docs')}
                            placeholder={t('projects.docs')}
                            style={{ flex: 1, fontSize: 12 }}
                          />
                          <button
                            type="button"
                            className="small"
                            onClick={() => void handlePickFolder('edit')}
                          >
                            <FolderOpen size={15} />{t('people.edit')}
                          </button>
                          {editPath && (
                            <button
                              type="button"
                              className="small ghost"
                              onClick={() => setEditPath(null)}
                            >
                              <X size={15} />{t('projects.clear')}
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        <button
                          type="button"
                          className="small"
                          onClick={() => setEditingId(null)}
                        >
                          {t('common.cancel')}
                        </button>
                        <button type="submit" className="small primary" disabled={saving}>
                          <Save size={15} />{t('common.save')}
                        </button>
                      </div>
                    </form>
                  )
                }

                return (
                  <div
                    key={p.id}
                    className={isHighlighted ? 'iipark-project-card active' : 'iipark-project-card'}
                    tabIndex={0}
                    aria-label={`${isHighlighted ? t('projects.unhighlight') : t('projects.highlight')} ${p.name}`}
                    onKeyDown={e => {
                      if (e.target !== e.currentTarget || !['Enter', ' '].includes(e.key)) return
                      e.preventDefault()
                      onHighlightProject(isHighlighted ? undefined : p.id)
                    }}
                    onClick={() => onHighlightProject(isHighlighted ? undefined : p.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    <div className="project-heading">
                      <div>
                        <span className="project-color" style={{ background: p.color || 'var(--teal)' }} />
                        <strong dir="auto">{p.name}</strong>
                      </div>
                      <div onClick={(e) => e.stopPropagation()}>
                        {p.folderPath && (
                          <button
                            type="button"
                            className="small ghost"
                            title={t('workspace.finder')}
                            aria-label={t('workspace.finder')}
                            onClick={() => void window.iipark.workspace.revealInFinder(p.folderPath!)
                              .catch(() => setError(translate => translate('workspace.finder') + ' · ' + translate('common.failed')))}
                          >
                            <ExternalLink size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="small ghost"
                          onClick={() => startEdit(p)}
                        >
                          <Pencil size={15} />{t('people.edit')}
                        </button>
                        {confirmDeleteId === p.id ? (
                          <>
                            <button
                              type="button"
                              className="small danger-btn"
                              disabled={saving}
                              onClick={() => void handleDelete(p)}
                            >
                              <Trash2 size={15} />{t('projects.confirm')}
                            </button>
                            <button
                              type="button"
                              className="small ghost"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              {t('common.cancel')}
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="small ghost"
                            aria-label={t('projects.delete') + ' ' + p.name}
                            onClick={() => setConfirmDeleteId(p.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                        )}
                      </div>
                    </div>

                    {p.description && <p dir="auto">{p.description}</p>}
                    <div className="project-path">
                      {p.folderPath ? <Folder size={15} /> : <FileText size={15} />}
                      <code title={p.folderPath ?? t('projects.docs')}><bdi>{p.folderPath ?? t('projects.docs')}</bdi></code>
                    </div>
                    <div className={activity.tasks.length ? 'project-status mint' : 'project-status muted'}>
                      <Users size={15} />
                      {activity.tasks.length > 0
                        ? <span>{t('projects.tasks')} · {activity.tasks.length.toLocaleString(intlLocale)} · {new Intl.ListFormat(intlLocale).format(memberNames) || t('projects.members') + ' · ' + activity.members.length.toLocaleString(intlLocale)}</span>
                        : t('projects.inactive')}
                    </div>
                    {p.folderPath && <ProjectFiles project={p} />}
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>
    </WorkspaceHost>
  </DialogLayer>
  )
}
