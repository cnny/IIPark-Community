import { ipcError } from '../state/useLocalizedError.js'
import { notebookConflict, renderFailure, type CommandFailure } from './peopleText.js'
import { useLanguage } from '../state/i18n.js'
import type { Translate } from '../../shared/i18n.js'
import { AgentText, MarkdownMode } from './AgentText.js'
import { DialogLayer } from './DialogLayer.js'
import { BookOpen, Brain, History, NotebookText, Pencil, RefreshCw, Save, ScrollText, Trash2, Undo2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useRef, useState } from 'react'
import { SECRETARY_ID, type NotebookDocument, type NoteTarget, type TopicMemoryDoc } from '../../shared/company.js'
import '../styles/library.css'
import { createTimeFormatter } from '../state/logic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'

const fileNames = { soul: 'SOUL.md', memory: 'MEMORY.md' } as const

const formatTime = createTimeFormatter({
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
})

export interface NoteByteStamp {
  soulBytes: number
  memoryBytes: number
  soulSha?: string
  memorySha?: string
}

export function readNoteByteStamp(
  botId: string,
  source?: {
    secretary?: { soulBytes: number; memoryBytes: number; soulSha?: string; memorySha?: string } | null
    roster?: ReadonlyArray<{ botId: string; soulBytes: number; memoryBytes: number; soulSha?: string; memorySha?: string }>
  } | null
): NoteByteStamp | null {
  if (!source) return null
  if (botId === SECRETARY_ID) {
    const sec = source.secretary
    return sec
      ? { soulBytes: sec.soulBytes, memoryBytes: sec.memoryBytes, soulSha: sec.soulSha, memorySha: sec.memorySha }
      : null
  }
  const entry = source.roster?.find((item) => item.botId === botId)
  return entry
    ? { soulBytes: entry.soulBytes, memoryBytes: entry.memoryBytes, soulSha: entry.soulSha, memorySha: entry.memorySha }
    : null
}

export function noteByteStampChanged(prev: NoteByteStamp | null, next: NoteByteStamp | null): boolean {
  if (!next) return false
  if (!prev) return true
  const soulChanged = prev.soulSha !== undefined && next.soulSha !== undefined
    ? prev.soulSha !== next.soulSha
    : prev.soulBytes !== next.soulBytes || prev.soulSha !== next.soulSha
  const memoryChanged = prev.memorySha !== undefined && next.memorySha !== undefined
    ? prev.memorySha !== next.memorySha
    : prev.memoryBytes !== next.memoryBytes || prev.memorySha !== next.memorySha
  return soulChanged || memoryChanged
}

export interface NotebookLoadDecision {
  apply: NoteTarget[]
  markRemoteChanged: NoteTarget[]
  clearRemoteChanged: NoteTarget[]
}

export function reconcileNotebookPair(
  pair: Record<NoteTarget, NotebookDocument>,
  currentDocs: Record<NoteTarget, NotebookDocument | null>,
  dirty: Record<NoteTarget, boolean>,
  target?: NoteTarget,
  respectDirty = false
): NotebookLoadDecision {
  const apply: NoteTarget[] = []
  const markRemoteChanged: NoteTarget[] = []
  const clearRemoteChanged: NoteTarget[] = []
  for (const key of ['soul', 'memory'] as const) {
    const incoming = pair[key]
    const forceApply = !respectDirty && (!target || key === target)
    if (forceApply) {
      apply.push(key)
      continue
    }
    const current = currentDocs[key]
    const changed = !current || current.sha !== incoming.sha || current.history.length !== incoming.history.length
    if (!changed) {
      clearRemoteChanged.push(key)
      continue
    }
    if (dirty[key]) {
      markRemoteChanged.push(key)
      continue
    }
    apply.push(key)
  }
  return { apply, markRemoteChanged, clearRemoteChanged }
}

export function NotebookTopicList({ topics }: { topics: ReadonlyArray<TopicMemoryDoc> }) {
  const { t, intlLocale } = useLanguage()
  if (topics.length === 0) return null
  return (
    <section className="notebook-history notebook-topics" aria-label={t('people.memory') + ' · memory/*.md'}>
      <h3>
        <BookOpen size={16} />
        {t('people.memory')} · <code>memory/</code>
        <small>({topics.length.toLocaleString(intlLocale)})</small>
      </h3>
      {topics.map((topic) => (
        <details className="notebook-topic" key={topic.slug}>
          <summary>
            <code>memory/{topic.slug}.md</code>
            {topic.title && topic.title !== topic.slug ? <span>{topic.title}</span> : null}
            <small>{topic.lineCount.toLocaleString(intlLocale)}</small>
            {topic.updatedAt ? <time>{formatTime(topic.updatedAt)}</time> : null}
          </summary>
          <article className="notebook-reading">
            {topic.content.trim()
              ? <AgentText markdown text={topic.content} />
              : <p className="iipark-empty">{t('people.empty')}</p>}
          </article>
        </details>
      ))}
    </section>
  )
}

export interface NotebookModalProps {
  botId: string
  onClose: () => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export function NotebookModal({ botId, onClose, onNotify }: NotebookModalProps) {
  const { t, locale } = useLanguage()
  const store = useIIParkStore()
  const ownerName = useIIParkState((s) =>
    botId === SECRETARY_ID
      ? s.hud?.secretary.name ?? t('app.secretary')
      : s.hud?.roster.find((r) => r.botId === botId)?.name ?? botId
  )
  const epoch = useIIParkState((s) => s.epoch)

  const [tab, setTab] = useState<NoteTarget>('soul')
  const [editing, setEditing] = useState<Record<NoteTarget, boolean>>({ soul: false, memory: false })
  const editMode = editing[tab]
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ message: CommandFailure; target?: NoteTarget; conflict?: boolean } | null>(null)
  const error = failure?.target && failure.target !== tab ? null : failure
  const [docs, setDocs] = useState<Record<NoteTarget, NotebookDocument | null>>({ soul: null, memory: null })
  const [topics, setTopics] = useState<TopicMemoryDoc[]>([])
  const [drafts, setDrafts] = useState({ soul: '', memory: '' })
  const [remoteChanged, setRemoteChanged] = useState<Record<NoteTarget, boolean>>({ soul: false, memory: false })
  const activeDoc = docs[tab]
  const fileName = fileNames[tab]
  const label = tab === 'soul' ? t('people.soul') : t('people.memory')
  const soulDirty = docs.soul !== null && drafts.soul !== docs.soul.markdown
  const memoryDirty = docs.memory !== null && drafts.memory !== docs.memory.markdown
  const dirty = tab === 'soul' ? soulDirty : memoryDirty
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const dirtyRef = useRef({ soul: soulDirty, memory: memoryDirty })
  dirtyRef.current = { soul: soulDirty, memory: memoryDirty }
  const savingTargetRef = useRef<NoteTarget | null>(null)
  const pendingSyncRef = useRef(false)
  const docsRef = useRef(docs)
  docsRef.current = docs
  const noteBytesRef = useRef<NoteByteStamp | null>(readNoteByteStamp(botId, store.hud))
  const prevEpochRef = useRef(epoch)
  const requestClose = () => {
    if (saving) return
    if (soulDirty || memoryDirty) setConfirmDiscard(true)
    else onClose()
  }

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const applyDocument = useCallback((target: NoteTarget, doc: NotebookDocument) => {
    docsRef.current = { ...docsRef.current, [target]: doc }
    dirtyRef.current = { ...dirtyRef.current, [target]: false }
    setDocs(prev => ({ ...prev, [target]: doc }))
    setDrafts(prev => ({ ...prev, [target]: doc.markdown }))
    setRemoteChanged(prev => prev[target] ? { ...prev, [target]: false } : prev)
  }, [])

  const reconcileAndApply = useCallback((
    pair: Record<NoteTarget, NotebookDocument>,
    target?: NoteTarget,
    respectDirty = false
  ) => {
    const { apply, markRemoteChanged, clearRemoteChanged } = reconcileNotebookPair(
      pair,
      docsRef.current,
      dirtyRef.current,
      target,
      respectDirty
    )
    for (const key of apply) applyDocument(key, pair[key])
    if (markRemoteChanged.length > 0 || clearRemoteChanged.length > 0) {
      setRemoteChanged(prev => {
        let updated = false
        const next = { ...prev }
        for (const key of markRemoteChanged) {
          if (!next[key]) {
            next[key] = true
            updated = true
          }
        }
        for (const key of clearRemoteChanged) {
          if (next[key]) {
            next[key] = false
            updated = true
          }
        }
        return updated ? next : prev
      })
    }
  }, [applyDocument])

  const loadNotebook = useCallback(async (
    target?: NoteTarget,
    opts?: { silent?: boolean; respectDirty?: boolean; surfaceError?: boolean }
  ) => {
    const reqId = ++loadSeqRef.current
    if (!opts?.silent) {
      setLoading(true)
      setFailure(null)
    }
    try {
      const res = await store.command({ action: 'soul', botId })
      if (!mountedRef.current || reqId !== loadSeqRef.current) return
      if (!res.soul || !res.memory) throw new Error()
      reconcileAndApply({ soul: res.soul, memory: res.memory }, target, Boolean(opts?.respectDirty))
      setTopics(Array.isArray(res.topics) ? res.topics : [])
      if (!opts?.silent) setFailure(null)
      else if (opts?.surfaceError) setFailure(prev => prev && !prev.target && !prev.conflict ? null : prev)
    } catch (err) {
      if (!mountedRef.current || reqId !== loadSeqRef.current) return
      if (!opts?.silent || opts?.surfaceError) {
        setFailure({
          message: err instanceof Error && err.message ? ipcError(err) : tr => tr('people.readFailed') + ' · ' + tr('common.refresh'),
          target: opts?.respectDirty ? undefined : target
        })
      }
    } finally {
      if (mountedRef.current && reqId === loadSeqRef.current) {
        setLoading(false)
      }
    }
  }, [store, botId, reconcileAndApply])

  const flushPendingSync = useCallback(() => {
    if (!pendingSyncRef.current || !mountedRef.current) return
    pendingSyncRef.current = false
    const latestStamp = readNoteByteStamp(botId, store.hud)
    if (latestStamp) noteBytesRef.current = latestStamp
    const bothLoaded = docsRef.current.soul !== null && docsRef.current.memory !== null
    void loadNotebook(undefined, { silent: bothLoaded, respectDirty: true })
  }, [botId, store, loadNotebook])

  useEffect(() => {
    setDocs({ soul: null, memory: null })
    setTopics([])
    setDrafts({ soul: '', memory: '' })
    docsRef.current = { soul: null, memory: null }
    dirtyRef.current = { soul: false, memory: false }
    pendingSyncRef.current = false
    noteBytesRef.current = readNoteByteStamp(botId, store.hud)
    setEditing({ soul: false, memory: false })
    setRemoteChanged({ soul: false, memory: false })
    setConfirmDiscard(false)
    void loadNotebook()
  }, [botId, store, loadNotebook])

  // Silently sync once a dirty draft with pending remote changes returns clean (after any save/undo settles).
  useEffect(() => {
    if (saving || savingTargetRef.current !== null) return
    const resolvedSoul = remoteChanged.soul && !soulDirty
    const resolvedMemory = remoteChanged.memory && !memoryDirty
    if (!resolvedSoul && !resolvedMemory) return
    const bothLoaded = docsRef.current.soul !== null && docsRef.current.memory !== null
    void loadNotebook(undefined, { silent: bothLoaded, respectDirty: true, surfaceError: true })
  }, [soulDirty, memoryDirty, remoteChanged.soul, remoteChanged.memory, saving, loadNotebook])

  // Keep open notebook synced with backend auto-learning, undo, and cross-window edits.
  useEffect(() => {
    return store.onEvent((event) => {
      if (event.type === 'soul') {
        if (event.event.botId !== botId || event.event.status === 'skipped') return
        const target = event.event.target
        if (event.event.status === 'undone' && target && savingTargetRef.current === target) return
        if (savingTargetRef.current !== null) {
          if (target && dirtyRef.current[target] && !event.event.topic) {
            setRemoteChanged(prev => prev[target] ? prev : { ...prev, [target]: true })
          } else {
            pendingSyncRef.current = true
          }
          return
        }
        if (target && dirtyRef.current[target] && !event.event.topic) {
          setRemoteChanged(prev => prev[target] ? prev : { ...prev, [target]: true })
          return
        }
        const bothLoaded = docsRef.current.soul !== null && docsRef.current.memory !== null
        void loadNotebook(undefined, { silent: bothLoaded, respectDirty: true })
        return
      }
      if (event.type === 'roster') {
        const nextStamp = readNoteByteStamp(botId, event)
        if (!nextStamp) return
        if (savingTargetRef.current !== null) {
          if (noteByteStampChanged(noteBytesRef.current, nextStamp)) {
            pendingSyncRef.current = true
          }
          return
        }
        const changed = noteByteStampChanged(noteBytesRef.current, nextStamp)
        noteBytesRef.current = nextStamp
        if (!changed) return
        const bothLoaded = docsRef.current.soul !== null && docsRef.current.memory !== null
        void loadNotebook(undefined, { silent: bothLoaded, respectDirty: true })
      }
    })
  }, [store, botId, loadNotebook])

  // Reconcile if a snapshot resync absorbed a soul/roster event while this modal was open.
  useEffect(() => {
    if (epoch === prevEpochRef.current) return
    prevEpochRef.current = epoch
    const nextStamp = readNoteByteStamp(botId, store.hud)
    if (savingTargetRef.current !== null) {
      pendingSyncRef.current = true
      return
    }
    if (nextStamp) noteBytesRef.current = nextStamp
    const bothLoaded = docsRef.current.soul !== null && docsRef.current.memory !== null
    void loadNotebook(undefined, { silent: bothLoaded, respectDirty: true })
  }, [epoch, botId, store, loadNotebook])

  const saveNotebook = async () => {
    if (!activeDoc) return
    const saveTab = tab
    savingTargetRef.current = saveTab
    setSaving(true)
    setFailure(null)
    try {
      const res = await store.command({
        action: saveTab === 'soul' ? 'edit_soul' : 'edit_memory',
        botId,
        markdown: drafts[saveTab],
        baseSha: activeDoc.sha
      })
      if (!mountedRef.current) return
      const doc = res[saveTab]
      if (!doc) throw new Error()
      ++loadSeqRef.current
      if (res.soul && res.memory) {
        reconcileAndApply({ soul: res.soul, memory: res.memory }, saveTab, false)
      } else {
        applyDocument(saveTab, doc)
      }
      if (Array.isArray(res.topics)) setTopics(res.topics)
      setEditing(prev => ({ ...prev, [saveTab]: false }))
      onNotify(tr => [ownerName, fileNames[saveTab], tr('people.saved')].join(' · '))
    } catch (err) {
      if (!mountedRef.current) return
      const source = err instanceof Error || typeof err === 'string' ? ipcError(err) : ''
      setFailure({
        target: saveTab,
        message: source || (tr => fileNames[saveTab] + ' · ' + tr('common.failed')),
        conflict: notebookConflict(err, source)
      })
    } finally {
      savingTargetRef.current = null
      if (mountedRef.current) setSaving(false)
      flushPendingSync()
    }
  }

  const handleUndoPatch = async (patchId: string) => {
    const undoTab = tab
    savingTargetRef.current = undoTab
    setSaving(true)
    setFailure(null)
    try {
      const res = await store.command({ action: 'undo_note', botId, patchId, target: undoTab })
      if (!mountedRef.current) return
      if (res.soul && res.memory) {
        ++loadSeqRef.current
        reconcileAndApply({ soul: res.soul, memory: res.memory }, undoTab, false)
      } else {
        const doc = res[undoTab]
        if (doc) {
          ++loadSeqRef.current
          applyDocument(undoTab, doc)
        }
      }
      if (Array.isArray(res.topics)) setTopics(res.topics)
      onNotify(tr => fileNames[undoTab] + ' · ' + tr('people.undone'))
    } catch (err) {
      if (!mountedRef.current) return
      setFailure({ target: undoTab, message: err instanceof Error ? ipcError(err) : tr => tr('people.undo') + ' · ' + tr('common.failed') })
    } finally {
      savingTargetRef.current = null
      if (mountedRef.current) setSaving(false)
      flushPendingSync()
    }
  }

  return (
    <DialogLayer
      className="iipark-backdrop"
      onEscape={requestClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose()
      }}
    >
      <section
        className="iipark-dialog is-wide notebook"
        role="dialog"
        aria-modal="true"
        aria-label={ownerName + ' · SOUL.md · MEMORY.md'}
      >
        <div className="iipark-dialog-head">
          <div>
            <NotebookText size={17} className="gold" />
            <h2><bdi>{ownerName}</bdi> · {t('people.notes')}</h2>
          </div>
          <div>
            <button
              type="button"
              className="small"
              disabled={loading || saving || soulDirty || memoryDirty}
              title={soulDirty || memoryDirty ? t('people.saveFirst') : t('common.refresh')}
              onClick={() => void loadNotebook()}
            >
              <RefreshCw size={15} />
              {t('common.refresh')}
            </button>
            <button type="button" className="close" aria-label={t('common.close')} disabled={saving} onClick={requestClose}>
              <X size={16} aria-hidden />
            </button>
          </div>
        </div>

        <div className="iipark-tabs">
          <button
            type="button"
            disabled={saving}
            aria-pressed={tab === 'soul'}
            className={tab === 'soul' ? 'iipark-tab active' : 'iipark-tab'}
            onClick={() => setTab('soul')}
          >
            <ScrollText size={16} />{t('people.soul')} · SOUL.md
          </button>
          <button
            type="button"
            disabled={saving}
            aria-pressed={tab === 'memory'}
            className={tab === 'memory' ? 'iipark-tab active' : 'iipark-tab'}
            onClick={() => setTab('memory')}
          >
            <Brain size={16} />{t('people.memory')} · MEMORY.md
          </button>
          <MarkdownMode editing={editMode} disabled={loading || saving || !activeDoc}
            onChange={value => setEditing(prev => ({ ...prev, [tab]: value }))} />
        </div>

        <div className="iipark-dialog-body notebook-body" key={tab} inert={saving}>
          {remoteChanged[tab] && !error?.conflict && (
            <div
              className="inline-error"
              role="status"
              aria-live="polite"
              style={{ borderColor: '#8f6c40', background: '#2f271d', color: 'var(--gold)' }}
            >
              <span>{fileName} · {t('people.updated')} · {t('people.unsaved')}</span>
              <button
                type="button"
                className="small"
                disabled={loading || saving}
                onClick={() => void loadNotebook(tab)}
              >
                <RefreshCw size={15} />{t('common.refresh')}
              </button>
            </div>
          )}

          {error && (
            <div className="inline-error" role="alert">
              <span>{renderFailure(error.message, t, locale)}</span>
              {(error.conflict || !activeDoc) && (
                <button
                  type="button"
                  className="small"
                  onClick={() => void loadNotebook(activeDoc ? tab : undefined)}
                >
                  <RefreshCw size={15} />{error.conflict ? t('people.discard') + ' · ' + t('app.reload') : t('common.retry')}
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="iipark-empty">{t('common.loading')}</div>
          ) : !activeDoc ? null : !editMode ? (
            <article className="notebook-reading" aria-label={label + ' · ' + t('people.preview')}>
              {/* Show MEMORY.md placeholders like memory/<topic>.md as literal text. */}
              {drafts[tab].trim() ? <AgentText markdown skipHtml={tab === 'soul'} text={drafts[tab]} /> :
                <p className="iipark-empty">{t('people.empty')} · {t('people.edit')}</p>}
            </article>
          ) : (
            <textarea
              className="notebook-editor"
              aria-label={fileName}
              value={drafts[tab]}
              onChange={(e) => {
                const text = e.target.value
                setDrafts(prev => ({ ...prev, [tab]: text }))
              }}
              placeholder={label + ' · Markdown…'} dir="auto"
              spellCheck={false}
            />
          )}

          {/* Read-only Topic Memory Files (MEMORY.md tab) */}
          {tab === 'memory' && !loading && <NotebookTopicList topics={topics} />}

          {/* History & Patch Undo */}
          {activeDoc && activeDoc.history.length > 0 && (
            <section className="notebook-history">
              <h3><History size={16} />{t('people.history')}</h3>
              {activeDoc.history.slice(0, 6).map((h) => (
                <div className="notebook-revision" key={`${h.patchId}-${h.at}`}>
                  {h.source === 'learner'
                    ? <span className="gold"><BookOpen size={15} />{t('people.auto')}</span>
                    : <span><Pencil size={15} />{t('people.manual')}</span>}
                  <time>{formatTime(h.at)}</time>
                  <code title={h.patchId}>{h.patchId}</code>
                  <button type="button" className="small ghost" disabled={saving || dirty}
                    title={dirty ? t('people.saveFirst') : t('people.notebookUndo')}
                    onClick={() => void handleUndoPatch(h.patchId)}>
                    <Undo2 size={15} />{t('people.notebookUndo')}
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>

        <div className="iipark-dialog-foot">
          {(soulDirty || memoryDirty) && (
            <small className="gold" style={{ marginInlineEnd: 'auto' }}>
              {[soulDirty && 'SOUL.md', memoryDirty && 'MEMORY.md'].filter(Boolean).join(' · ')} · {t('people.unsaved')}
            </small>
          )}
          <button type="button" disabled={saving} onClick={requestClose}>
            {t('common.close')}
          </button>
          {(editMode || dirty) && (
            <button
              type="button"
              className="primary"
              disabled={saving || !dirty}
              onClick={() => void saveNotebook()}
            >
              <Save size={16} />
              {saving ? t('common.saving') : t('common.save') + ' ' + fileName}
            </button>
          )}
        </div>
      </section>
      {confirmDiscard && createPortal(
        <DialogLayer
          className="iipark-backdrop"
          onEscape={() => setConfirmDiscard(false)}
          onClick={e => {
            if (e.target === e.currentTarget) setConfirmDiscard(false)
          }}
        >
          <section className="iipark-dialog" role="alertdialog" aria-modal="true" aria-label={t('people.discard')} style={{ maxWidth: 420 }}>
            <div className="iipark-dialog-head"><h2>{t('people.discardAsk')}</h2></div>
            <p style={{ padding: '4px 20px 18px' }}>
              {t('people.unsaved')} · {[soulDirty && t('people.soul'), memoryDirty && t('people.memory')].filter(Boolean).join(' · ')}
            </p>
            <div className="iipark-dialog-foot">
              <button type="button" autoFocus onClick={() => setConfirmDiscard(false)}><Pencil size={15} />{t('people.continueEdit')}</button>
              <button type="button" className="danger-btn" onClick={onClose}><Trash2 size={15} />{t('people.discard')}</button>
            </div>
          </section>
        </DialogLayer>, document.getElementById('root')!
      )}
    </DialogLayer>
  )
}
