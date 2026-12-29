import { useLanguage, t } from '../state/i18n.js'
import { ArrowLeft, ArrowRight, ChevronDown, Globe2, LoaderCircle, Maximize2, Minimize2, MousePointer2, Plus, RefreshCw, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { BrowserAction, BrowserPage } from '../../shared/browser.js'
import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { normalizeBrowserUrl } from './previewLogic.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { useWorkspacePanel } from './workspaceContext.js'
import { DialogLayer } from './DialogLayer.js'
import '../styles/task-browser.css'

type Scope = { taskId: string; sessionId?: string }
type Selection = Scope & { id: string }
const BrowserContext = createContext<{
  pages: BrowserPage[]
  open: (selection: Selection) => void
  dock: (pageId?: string) => void
} | null>(null)

function inScope(page: BrowserPage, scope: Scope) {
  return page.taskId === scope.taskId && (!scope.sessionId || page.sessionId === scope.sessionId)
}

export function TaskBrowserButton(scope: Scope) {
  useLanguage()
  const browser = useContext(BrowserContext)
  const page = browser?.pages.find(p => inScope(p, scope))
  if (!browser || !page) return null
  return <button className="small ghost task-browser-open" type="button"
    onClick={() => browser.open({ ...scope, id: page.id })}>
    <Globe2 size={15} />{t('browser.view')}
  </button>
}

export function BossBrowserButton({ taskId, expanded, onChange }: {
  taskId: string; expanded: boolean; onChange: (open: boolean) => void
}) {
  const { intlLocale } = useLanguage()
  const browser = useContext(BrowserContext)
  const workspace = useWorkspacePanel()
  const available = useIIParkState(s => s.appInfo?.platform === 'darwin')
  const tabs = browser?.pages.filter(p => p.taskId === taskId) ?? []
  const held = tabs.some(p => p.owner)
  useLayoutEffect(() => {
    if (workspace?.active && expanded) onChange(false)
  }, [workspace?.active, expanded, onChange])
  if (!browser || !available) return null
  return <button type="button" className="small ghost ws-launch boss-web-toggle"
    aria-label={t('browser.name')} aria-expanded={expanded} title={expanded ? t('browser.collapse') : t('browser.open')}
    onClick={() => { workspace?.close(); onChange(!expanded) }}>
    <Globe2 size={16} /><span>{t('browser.name')}</span>{tabs.length > 0 && <b className={held ? 'gold' : ''}>{tabs.length.toLocaleString(intlLocale)}</b>}
  </button>
}

export function BossBrowser({ taskId, expanded, onClose }: { taskId: string; expanded: boolean; onClose: () => void }) {
  const { dir } = useLanguage()
  const { pages, dock } = useContext(BrowserContext)!
  const tabs = pages.filter(p => p.taskId === taskId)
  const [chosen, choose] = useState<string>()
  const [wide, setWide] = useState(false)
  const [draft, edit] = useState<string>()
  const [error, setError] = useLocalizedError()
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const page = chosen === '' ? undefined : tabs.find(p => p.id === chosen) ?? tabs.find(p => p.owner) ?? tabs[0]
  const api = window.iipark.browser
  useLayoutEffect(() => {
    if (!expanded) {
      setWide(false)
      return
    }
    dock(page?.id)
    return () => dock()
  }, [expanded, page?.id, dock])
  useLayoutEffect(() => {
    edit(undefined)
    setError('')
    if (!expanded) return
    if (!page) input.current?.focus()
    else input.current?.closest('aside')?.querySelector('[data-active=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [expanded, page?.id])

  if (!expanded) return null

  async function run(operation: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await operation() }
    catch (err) { setError(ipcError(err)) }
    finally { setBusy(false) }
  }
  function navigate() {
    const value = input.current?.value.trim()
    if (!value) return
    const url = normalizeBrowserUrl(value)
    if (!url) {
      setError(tr => tr('browser.address') + ' · HTTP / HTTPS')
      return
    }
    void run(async () => {
      if (page) {
        if (!page.owner) await api.action(page.id, 'take')
        await api.action(page.id, 'navigate', url)
      } else {
        choose(await api.open(taskId, url))
      }
      edit(undefined)
      input.current?.blur()
    })
  }
  const control = (action: BrowserAction) => {
    if (page) void run(() => api.action(page.id, action))
  }
  return <aside className={'ws-panel boss-browser' + (wide ? ' ws-wide' : '')} aria-label={t('browser.embedded')}>
    <div className="boss-web-tabs">
      <div className="boss-web-list">
        {tabs.map(tab => <div key={tab.id} className="boss-web-tab" data-active={page === tab}>
          <button type="button" title={tab.url} aria-pressed={page === tab} onClick={() => choose(tab.id)}>
            {tab.loading ? <LoaderCircle size={14} className="task-browser-spinner" /> : <Globe2 size={14} />}
            <bdi>{tab.title || address(tab)}</bdi>
            {tab.owner ? <small className="gold">{t('browser.held')}</small> : tab.sessionId !== taskId && <small>{t('browser.sub')}</small>}
          </button>
          <button type="button" aria-label={t('common.close') + ' · \u2068' + (tab.title || address(tab)) + '\u2069'}
            onClick={() => void run(() => api.action(tab.id, 'close'))}><X size={13} /></button>
        </div>)}
        {!page && <div className="boss-web-tab" data-active="true">{t('browser.tab')}</div>}
      </div>
      <button type="button" className="ghost" aria-label={t('browser.tab')} title={t('browser.tab')}
        onClick={() => { choose(''); input.current?.focus() }}><Plus size={17} /></button>
      <button type="button" className="ghost" aria-label={wide ? t('browser.split') : t('browser.expand')}
        onClick={() => setWide(!wide)}>{wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
      <button type="button" className="ghost" title={t('browser.collapse')} aria-label={t('browser.collapse')} onClick={onClose}><X size={17} /></button>
    </div>
    <form className="boss-web-navigation" onSubmit={e => { e.preventDefault(); navigate() }}>
      <button type="button" className="ghost" aria-label={t('browser.back')} disabled={busy || !page?.owner || !page.canGoBack}
        onClick={() => control('back')}>{dir === 'rtl' ? <ArrowRight size={16} /> : <ArrowLeft size={16} />}</button>
      <button type="button" className="ghost" aria-label={t('browser.forward')} disabled={busy || !page?.owner || !page.canGoForward}
        onClick={() => control('forward')}>{dir === 'rtl' ? <ArrowLeft size={16} /> : <ArrowRight size={16} />}</button>
      <button type="button" className="ghost" aria-label={t('common.refresh')} disabled={busy || !page?.owner}
        onClick={() => control('reload')}><RefreshCw size={14} /></button>
      <input ref={input} dir="ltr" aria-label={t('browser.address')} placeholder={t('browser.hint')} spellCheck={false}
        value={draft ?? (page?.url === 'about:blank' ? '' : page?.url ?? '')} onChange={e => edit(e.target.value)}
        onFocus={e => e.target.select()} onKeyDown={e => {
          if (e.key === 'Escape' && draft !== undefined) { e.preventDefault(); edit(undefined) }
        }} />
      {page && <button type="button" className={page.owner ? 'gold-btn small' : 'accent small'} disabled={busy}
        onClick={() => control(page.owner ? 'release' : 'take')}>
        <MousePointer2 size={14} />{page.owner ? t('browser.release') : t('browser.take')}
      </button>}
    </form>
    {(error || page?.error) && <div className="work-warning" role="alert" dir="auto">{error || page?.error}</div>}
    <div className="boss-web-viewport">
      {!page && <><Globe2 size={34} /><p>{t('browser.empty')}</p></>}
    </div>
  </aside>
}

// Electron recreates a guest on reparenting. Reconcile by ID in a single permanent
// host, even when the panel is collapsed, a different task opens or tabs reorder.
function GuestHost({ pages, current }: { pages: BrowserPage[]; current?: BrowserPage }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // A Chromium mouse press can move keyboard focus into an inert webview.
    // Restore only when the focus actually went to a non-interactive guest.
    let previous = document.activeElement
    const remember = () => {
      if (!host.current?.contains(document.activeElement)) previous = document.activeElement
    }
    const restore = () => {
      const guest = document.activeElement
      if (!(guest instanceof HTMLElement) || !guest.inert || !host.current?.contains(guest)) return
      if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true })
      } else guest.blur()
    }
    document.addEventListener('focusin', remember)
    window.addEventListener('blur', restore)
    return () => {
      document.removeEventListener('focusin', remember)
      window.removeEventListener('blur', restore)
    }
  }, [])
  useLayoutEffect(() => {
    const container = host.current!
    const guests = new Map(Array.from(container.children, el => [el.id, el as HTMLElement]))
    for (const page of pages) {
      const id = 'task-browser-' + page.id
      const guest = guests.get(id) ?? document.createElement('webview')
      guests.delete(id)
      const visible = current?.id === page.id
      const interactive = visible && page.owner
      if (!interactive && document.activeElement === guest) guest.blur()
      guest.inert = !interactive
      guest.tabIndex = interactive ? 0 : -1
      guest.style.opacity = visible ? '1' : '0'
      guest.style.pointerEvents = interactive ? 'auto' : 'none'
      if (!guest.parentNode) {
        guest.id = id
        guest.setAttribute('partition', page.partition)
        guest.setAttribute('webpreferences', 'contextIsolation=yes,sandbox=yes,nodeIntegration=no')
        guest.setAttribute('src', 'about:blank')
        container.appendChild(guest)
      }
    }
    for (const guest of guests.values()) guest.remove()
  }, [pages, current])
  return <div className="task-browser-guests" ref={host} />
}

function address(page: BrowserPage) {
  try {
    const url = new URL(page.url)
    return url.host || (url.protocol === 'file:' ? t('browser.local') : page.url)
  } catch {
    return page.url
  }
}

export function TaskBrowser({ children }: { children: ReactNode }) {
  const { dir, intlLocale } = useLanguage()
  const { spaceKey } = useIIParkStore()
  const [pages, setPages] = useState<BrowserPage[]>([])
  const [dockedId, dock] = useState<string>()
  const docked = pages.find(p => p.id === dockedId)
  const [selection, select] = useState<Selection>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useLocalizedError()

  useEffect(() => {
    const api = window.iipark?.browser
    if (!api) return
    let received = false
    const update = (snapshot: BrowserPage[]) => {
      received = true
      const next = snapshot.filter(p => p.spaceKey === spaceKey)
      setPages(next)
      select(last => {
        if (!last || next.some(p => p.id === last.id && inScope(p, last))) return last
        const replacement = next.find(p => inScope(p, last))
        return replacement && { ...last, id: replacement.id }
      })
    }
    const unsubscribe = api.onChange(update)
    void api.pages().then(snapshot => { if (!received) update(snapshot) }).catch(err => console.error(err))
    return () => { received = true; unsubscribe() }
  }, [spaceKey])

  const tabs = selection ? pages.filter(p => inScope(p, selection)) : []
  const page = tabs.find(p => p.id === selection?.id)
  const open = useCallback((next: Selection) => { setError(''); select(next) }, [setError])
  const contextValue = useMemo(() => ({ pages, open, dock }), [pages, open])

  async function run(action: BrowserAction) {
    if (!page || busy) return false
    setBusy(true)
    setError('')
    try {
      await window.iipark.browser.action(page.id, action)
      return true
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('browser.name') + ' · ' + translate('common.failed'))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function switchPage(next?: BrowserPage) {
    if (busy || !page || !selection || next?.id === page.id) return
    if (page.owner && !await run('release')) return
    setError('')
    select(next ? { ...selection, id: next.id } : undefined)
  }

  return <BrowserContext.Provider value={contextValue}>
    {children}
    {pages.length > 0 && <DialogLayer active={!!page} inert={!page && !docked}
      className={docked ? 'task-browser is-docked' : 'iipark-backdrop task-browser'}
      onKeyDown={e => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          void switchPage()
        }
        if (e.key !== 'Tab') e.stopPropagation()
      }}
      onClick={e => { if (e.target === e.currentTarget) void switchPage() }}>
      <section className="iipark-dialog task-browser-panel" role={docked ? undefined : 'dialog'} aria-modal={docked ? undefined : true} aria-label={t('browser.pages')}>
        <div className="task-browser-bar">
          {page && <>
            <button type="button" className="ghost icon-btn" aria-label={t('browser.back')} title={t('browser.back')}
              disabled={busy || !page.owner || !page.canGoBack} onClick={() => void run('back')}>{dir === 'rtl' ? <ArrowRight size={17} /> : <ArrowLeft size={17} />}</button>
            <button type="button" className="ghost icon-btn" aria-label={t('browser.forward')} title={t('browser.forward')}
              disabled={busy || !page.owner || !page.canGoForward} onClick={() => void run('forward')}>{dir === 'rtl' ? <ArrowLeft size={17} /> : <ArrowRight size={17} />}</button>
            <button type="button" className="ghost icon-btn" aria-label={t('common.refresh')} title={t('common.refresh')}
              disabled={busy || !page.owner} onClick={() => void run('reload')}><RefreshCw size={15} /></button>
            <div className="task-browser-address" title={page.url}>
              {page.loading ? <LoaderCircle className="task-browser-spinner" size={15} /> : <Globe2 size={15} />}
              <bdi dir="ltr">{address(page)}</bdi>
            </div>
            <button type="button" className={page.owner ? 'gold-btn small' : 'accent small'}
              disabled={busy} onClick={() => void run(page.owner ? 'release' : 'take')}>
              <MousePointer2 size={14} />{page.owner ? t('browser.return') : t('browser.take')}
            </button>
            <button className="close ghost" type="button" title={t('browser.collapse')} aria-label={t('browser.collapse')}
              onClick={() => void switchPage()}><ChevronDown size={19} /></button>
          </>}
        </div>
        <div className="task-browser-tabs" role="group" aria-label={t('browser.pages')}>
          {tabs.map((tab, index) => <button key={tab.id} type="button" className="small ghost"
            title={tab.url} aria-pressed={tab.id === page?.id} disabled={busy}
            onClick={() => void switchPage(tab)}>
            <span>{(index + 1).toLocaleString(intlLocale)}</span><bdi>{tab.title || address(tab)}</bdi>
          </button>)}
          {page && <button type="button" className="small ghost task-browser-close" title={t('browser.close')}
            aria-label={t('browser.close')} disabled={busy} onClick={() => void run('close')}><X size={14} />{t('browser.close')}</button>}
        </div>
        <GuestHost pages={pages} current={docked ?? page} />
        {page && (error || page.error) && <div className="task-browser-error" role="alert" dir="auto">{error || page.error}</div>}
      </section>
    </DialogLayer>}
  </BrowserContext.Provider>
}
