import { ipcError } from '../state/useLocalizedError.js'
import { notebookConflict, renderFailure, type CommandFailure } from './peopleText.js'
import { useLanguage } from '../state/i18n.js'
import type { Translate } from '../../shared/i18n.js'
import { AgentText, MarkdownMode } from './AgentText.js'
import { DialogLayer } from './DialogLayer.js'
import { BookOpen, Brain, History, NotebookText, Pencil, RefreshCw, Save, ScrollText, Trash2, Undo2, X } from 'lucide-react'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useState } from 'react'
import { SECRETARY_ID, type NotebookDocument, type NoteTarget } from '../../shared/company.js'
import '../styles/library.css'
import { createTimeFormatter } from '../state/logic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'

const fileNames = { soul: 'SOUL.md', memory: 'MEMORY.md' } as const

const formatTime = createTimeFormatter({
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false
})

export interface NotebookModalProps {
  botId: string
  onClose: () => void
  onNotify: (msg: string | ((translate: Translate) => string)) => void
}

export function NotebookModal({ botId, onClose, onNotify }: NotebookModalProps) {
  const { t, locale } = useLanguage()
  const store = useIIParkStore()
  const hud = useIIParkState((s) => s.hud)

  const ownerName =
    botId === SECRETARY_ID
      ? hud?.secretary.name ?? '林汐'
      : hud?.roster.find((r) => r.botId === botId)?.name ?? botId

  const [tab, setTab] = useState<NoteTarget>('soul')
  const [editing, setEditing] = useState<Record<NoteTarget, boolean>>({ soul: false, memory: false })
  const editMode = editing[tab]
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<{ message: CommandFailure; target?: NoteTarget; conflict?: boolean } | null>(null)
  const error = failure?.target && failure.target !== tab ? null : failure
  const [docs, setDocs] = useState<Record<NoteTarget, NotebookDocument | null>>({ soul: null, memory: null })
  const [drafts, setDrafts] = useState({ soul: '', memory: '' })
  const activeDoc = docs[tab]
  const fileName = fileNames[tab]
  const label = tab === 'soul' ? t('people.soul') : t('people.memory')
  const soulDirty = docs.soul !== null && drafts.soul !== docs.soul.markdown
  const memoryDirty = docs.memory !== null && drafts.memory !== docs.memory.markdown
  const dirty = tab === 'soul' ? soulDirty : memoryDirty
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const requestClose = () => {
    if (saving) return
    if (soulDirty || memoryDirty) setConfirmDiscard(true)
    else onClose()
  }

  const applyDocument = useCallback((target: NoteTarget, doc: NotebookDocument) => {
    setDocs(prev => ({ ...prev, [target]: doc }))
    setDrafts(prev => ({ ...prev, [target]: doc.markdown }))
  }, [])

  const loadNotebook = useCallback(async (target?: NoteTarget) => {
    setLoading(true)
    setFailure(null)
    try {
      const res = await store.command({ action: 'soul', botId })
      if (!res.soul || !res.memory) throw new Error()
      if (target !== 'memory') applyDocument('soul', res.soul)
      if (target !== 'soul') applyDocument('memory', res.memory)
    } catch (err) {
      setFailure({ message: err instanceof Error && err.message ? ipcError(err) : tr => tr('people.readFailed') + ' · ' + tr('common.refresh'), target })
    } finally {
      setLoading(false)
    }
  }, [store, botId, applyDocument])

  useEffect(() => {
    void loadNotebook()
  }, [loadNotebook])

  const saveNotebook = async () => {
    if (!activeDoc) return
    setSaving(true)
    setFailure(null)
    try {
      const res = await store.command({
        action: tab === 'soul' ? 'edit_soul' : 'edit_memory',
        botId,
        markdown: drafts[tab],
        baseSha: activeDoc.sha
      })
      const doc = res[tab]
      if (!doc) throw new Error()
      applyDocument(tab, doc)
      setEditing(prev => ({ ...prev, [tab]: false }))
      onNotify(tr => [ownerName, fileName, tr('people.saved')].join(' · '))
    } catch (err) {
      const source = err instanceof Error || typeof err === 'string' ? ipcError(err) : ''
      setFailure({
        target: tab,
        message: source || (tr => fileName + ' · ' + tr('common.failed')),
        conflict: notebookConflict(err, source)
      })
    } finally {
      setSaving(false)
    }
  }

  const handleUndoPatch = async (patchId: string) => {
    setSaving(true)
    setFailure(null)
    try {
      const res = await store.command({ action: 'undo_note', botId, patchId, target: tab })
      const doc = res[tab]
      if (doc) applyDocument(tab, doc)
      onNotify(tr => fileName + ' · ' + tr('people.undone'))
    } catch (err) {
      setFailure({ target: tab, message: err instanceof Error ? ipcError(err) : tr => tr('people.undo') + ' · ' + tr('common.failed') })
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogLayer
      className="iipark-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) requestClose()
      }}
      onKeyDown={e => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229) return
        e.preventDefault()
        if (confirmDiscard) setConfirmDiscard(false)
        else requestClose()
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
            aria-pressed={tab === 'soul'}
            className={tab === 'soul' ? 'iipark-tab active' : 'iipark-tab'}
            onClick={() => setTab('soul')}
          >
            <ScrollText size={16} />{t('people.soul')} · SOUL.md
          </button>
          <button
            type="button"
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
        <DialogLayer className="iipark-backdrop" onClick={e => {
          if (e.target === e.currentTarget) setConfirmDiscard(false)
        }}>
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
