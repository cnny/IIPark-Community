import { t, useLanguage } from '../state/i18n.js'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Archive, BookOpen, Building2, Check, ChevronDown, FolderOpen, FolderPlus, FolderSearch,
  LibraryBig, Link2, Monitor, RefreshCw, Search, Copy, Trash2, X
} from 'lucide-react'
import type { RosterEntry } from '../../shared/company.js'
import { providerSource, skillDisplay, skillError, skillFailure } from './skillText.js'
import SkillInstalls from './SkillInstalls.js'
import { useLocalizedError } from '../state/useLocalizedError.js'
import type { SkillLibraryAction, SkillLibraryItem, SkillInstall } from '../../shared/skill-library.js'
import { useCampusEnvironment } from '../campus/environment.js'
import { drawLibrary, getRoomSurface, PixelAvatar } from '../campus/pixels.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'
import { DialogLayer } from './DialogLayer.js'
import '../styles/skill-library.css'

const sections = {
  all: { get name() { return t('campus.all') }, icon: LibraryBig },
  company: { get name() { return t('people.park') }, icon: Building2 },
  global: { get name() { return t('people.device') }, icon: Monitor },
  provider: { get name() { return t('people.agent') }, icon: BookOpen },
  builtin: { get name() { return t('people.builtin') }, icon: Archive }
}
const skillName = (item: SkillLibraryItem) => item.scope === 'builtin' ? item.id : item.name

function LibraryModel({ count }: { count?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { light } = useCampusEnvironment()
  useLayoutEffect(() => {
    const ctx = canvas.current!.getContext('2d')!
    ctx.clearRect(0, 0, 208, 180)
    ctx.drawImage(getRoomSurface('library', light), 2, 14)
    ctx.save()
    ctx.translate(104, 112)
    drawLibrary(ctx, count ?? 0)
    ctx.restore()
  }, [count, light])
  return <canvas ref={canvas} width={208} height={180} aria-hidden="true" />
}

interface Props { roster: RosterEntry[]; onClose: () => void }

export default function SkillLibrary({ roster, onClose }: Props) {
  const { intlLocale } = useLanguage()
  const n = (value: number) => value.toLocaleString(intlLocale)
  const projectLabel = t('people.project') + ' · ' + t('campus.skills')
  const owners = t('campus.staff') + ' / ' + t('people.project')
  const store = useIIParkStore()
  const library = useIIParkState(s => s.library)
  const loadError = useIIParkState(s => s.libraryError)
  const projects = useIIParkState(s => s.projects).filter(p => !p.archived && p.folderPath)
  const [selection, setSelection] = useState('all')
  const [mode, setMode] = useState<'shelf' | 'updates'>('shelf')
  const [installs, setInstalls] = useState<SkillInstall[]>()
  const checkId = useRef(0)
  const [filter, setFilter] = useState('')
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState<string>()
  const [linking, setLinking] = useState(false)
  const [pending, setPending] = useState<SkillLibraryAction>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useLocalizedError()
  const employee = roster.find(e => selection === 'employee:' + e.botId)
  const project = projects.find(p => selection === 'project:' + p.id)
  const section = sections[selection as keyof typeof sections]
  const botId = employee?.botId
  const links = botId ? library?.links[botId] ?? [] : []
  const skills = library?.skills ?? []
  const title = employee?.name ?? project?.name ?? section?.name
  const sourceName = (item: SkillLibraryItem) => item.scope === 'employee'
    ? roster.find(e => e.botId === item.botId)?.name ?? t('people.exclusive')
    : item.scope === 'project' ? projects.find(p => p.id === item.projectId)?.name ?? projectLabel
    : item.provider == null ? sections[item.scope].name : providerSource(item.provider)
  const groups = new Map<string, SkillLibraryItem[]>()
  const counts = new Map<string, Set<string>>()
  for (const item of skills) {
    const scope = item.botId ? 'employee:' + item.botId : item.projectId ? 'project:' + item.projectId : item.scope
    const name = skillName(item)
    if (!counts.has(scope)) counts.set(scope, new Set())
    counts.get(scope)!.add(name)
    if (selection !== 'all' && scope !== selection) continue
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name)!.push(item)
  }
  const query = search.toLowerCase().trim()
  const matches = (value: string) => value.toLowerCase().includes(query)
  const visible = [...groups].filter(([name, items]) => matches(name) ||
    items.some(item => matches([skillDisplay(item).name, skillDisplay(item).description, sourceName(item)].join(' '))))
    .sort(([a], [b]) => a.localeCompare(b))
  const find = (value: string) => value.toLowerCase().includes(filter.toLowerCase().trim())
  const staff = roster.filter(e => find(e.name + ' ' + e.title))
  const folders = projects.filter(p => find(p.name))

  const checkUpdates = useCallback(async () => {
    const id = ++checkId.current
    try {
      const data = await window.iipark.skills.installs(store.spaceKey, { action: 'updates' })
      if (checkId.current === id) setInstalls(data.installs)
    } catch (err) {
      if (checkId.current === id) { setInstalls([]); setError(skillFailure(err)) }
    }
  }, [store])
  useEffect(() => { void checkUpdates(); return () => { ++checkId.current } }, [checkUpdates])
  const updates = installs?.filter(i => i.update).length ?? 0
  function select(id: string) {
    setMode('shelf')
    setSelection(id)
    setSearch('')
    setExpanded(undefined)
    setPending(undefined)
    setLinking(false)
    setError('')
  }
  async function run(action?: SkillLibraryAction) {
    setError('')
    setBusy(true)
    try {
      await store.refreshLibrary(action)
      if (!action || action.action === 'remove' || action.action === 'copyToPark' || action.action === 'import') void checkUpdates()
      setPending(undefined)
    } catch (err) {
      setError(skillFailure(err))
    } finally {
      setBusy(false)
    }
  }
  const toggleLinks = () => {
    setLinking(!linking)
    setSearch('')
    setPending(undefined)
    setError('')
  }
  const navProps = (id: string) => ({
    type: 'button' as const, 'aria-current': mode === 'shelf' && selection === id, onClick: () => select(id)
  })

  return <DialogLayer className="iipark-backdrop skill-library-layer"
    onClick={e => { if (e.target === e.currentTarget) onClose() }}
    onKeyDown={e => {
      if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
      if (pending) { e.preventDefault(); setPending(undefined) }
      else if (linking) { e.preventDefault(); toggleLinks() }
    }}>
    <section className="iipark-dialog skill-library" role="dialog" aria-modal="true" aria-label={t('app.library')}>
      <div className="shelf-index">
        <div className="skill-reserve" title={t('people.unique')}>
          <LibraryModel count={library?.count} />
          <div><h2>{t('app.library')}</h2><strong>{library?.count?.toLocaleString(intlLocale) ?? '—'}</strong> {t('campus.skills')}</div>
        </div>
        <nav aria-label={t('people.sources')}>
          {Object.entries(sections).map(([id, { icon: Icon, name }]) =>
            <button key={id} {...navProps(id)}><Icon size={16} /><span>{name}</span>
              <small>{id === 'all' ? library?.count?.toLocaleString(intlLocale) : n(counts.get(id)?.size ?? 0)}</small>
            </button>)}
        </nav>
        <label className="shelf-search"><Search size={14} />
          <input type="search" aria-label={t('people.find') + ' · ' + owners} placeholder={t('people.find') + ' · ' + owners} value={filter}
            onChange={e => setFilter(e.target.value)} /></label>
        <nav aria-label={owners} className="skill-owners">
          <h3>{t('people.exclusive')}</h3>
          {staff.map(e => <button key={e.botId} {...navProps('employee:' + e.botId)} title={e.name + ' · ' + e.title}>
            <PixelAvatar avatar={e.avatar} size={22} /><span>{e.name}</span><small>{n(counts.get('employee:' + e.botId)?.size ?? 0)}</small>
          </button>)}
          {!staff.length && <p>{roster.length ? t('campus.noMatches') : t('people.empty')}</p>}
          <h3>{projectLabel}</h3>
          {folders.map(p => <button key={p.id} {...navProps('project:' + p.id)} title={p.name}>
            <FolderOpen size={16} color={p.color} /><span>{p.name}</span><small>{n(counts.get('project:' + p.id)?.size ?? 0)}</small>
          </button>)}
          {!folders.length && <p>{projects.length ? t('campus.noMatches') : t('people.empty')}</p>}
        </nav>
      </div>
      <div className="shelf-content">
        <header>
          <h2>{mode === 'shelf' ? (title || t('common.removed')) : t('people.installs')}</h2>
          <button className="small" type="button" aria-pressed={mode === 'updates'} disabled={busy}
            onClick={() => { select(selection); if (mode !== 'updates') { setMode('updates'); void checkUpdates() } }}>
            {mode === 'updates' ? t('app.library') : t('people.installs')}{updates > 0 && mode !== 'updates' && <b>{n(updates)}</b>}
          </button>
          <button className="close" type="button" title={t('common.refresh')} aria-label={t('common.refresh')} disabled={busy} onClick={() => void run()}>
            <RefreshCw size={15} /></button>
          <button className="close" type="button" aria-label={t('common.close')} onClick={onClose}><X size={19} /></button>
        </header>
        {mode !== 'shelf' ? <>
          {error && <div role="alert" className="danger">{error}</div>}
          <SkillInstalls installs={installs} refresh={checkUpdates} />
        </> : <>
        <div className="shelf-actions">
          <label className="shelf-search"><Search size={15} />
            <input type="search" aria-label={linking ? t('people.find') + ' · ' + t('people.project') : t('main.searchSkill')} placeholder={linking ? t('people.find') + ' · ' + t('people.project') : t('main.searchSkill')}
              value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          {employee && <button type="button" className="small" aria-pressed={linking} onClick={toggleLinks}>
            {linking ? <Check size={14} /> : <Link2 size={14} />}{linking ? t('common.done') : t('people.link') + ' · ' + n(links.length)}
          </button>}
          {!linking && (employee || selection === 'company') && <button type="button" className="small"
            title={t('campus.open') + ' · ' + t('campus.skills') + ' · ' + t('people.folder')} aria-label={t('campus.open') + ' · ' + t('campus.skills') + ' · ' + t('people.folder')} disabled={busy} onClick={() => void run({ action: 'open', botId })}>
            <FolderOpen size={15} /></button>}
          {!linking && (employee || selection === 'company' || selection === 'all') &&
            <button className="small primary" type="button" disabled={busy} title={t('people.chooseFolder')}
              onClick={() => void run({ action: 'import', botId })}>
              <FolderPlus size={15} />{employee ? t('people.import') + ' · ' + t('people.exclusive') : t('people.import') + ' · ' + t('people.park')}</button>}
        </div>
        {(error || loadError) && <div role="alert" className="danger">{error || skillError(loadError)}</div>}
        <div className="shelf-list" key={selection + linking + query}>
          {linking && botId ? <>
            <p>{t('people.linkHelp')}</p>
            {projects.filter(p => matches(p.name)).map(p =>
              <label className="shelf-link" key={p.id}>
                <input type="checkbox" checked={links.includes(p.id)} disabled={busy}
                  onChange={e => void run({ action: 'link', botId, projectId: p.id, linked: e.target.checked })} />
                <span>{p.name}</span><small>{n(counts.get('project:' + p.id)?.size ?? 0)} {t('campus.skills')}</small>
              </label>)}
            {!projects.some(p => matches(p.name)) && <p>{projects.length ? t('campus.noMatches') : t('projects.new')}</p>}
          </> : <>
            {employee && <p>{t('people.exclusive')} · <bdi>{employee.name}</bdi>{links.length ? ' · ' + t('people.link') + ' · ' + projects.filter(p => links.includes(p.id)).map(p => p.name).join(' · ') : ''}</p>}
            {selection === 'company' && <p>{t('people.importHelp')}</p>}
            {selection === 'global' && <p><code dir="ltr">~/.agents/skills</code> · {t('people.deviceHelp')}</p>}
            {selection === 'provider' && <p>{t('people.agentHelp')}</p>}
            {project && <p><code dir="ltr">.agents/skills → .claude/skills</code> · {t('people.projectHelp')}</p>}
            {visible.map(([name, items]) => {
              const open = expanded === name
              const main = items.find(item => item.scope === 'builtin') ?? items[0]
              const display = skillDisplay(main)
              return <div key={name} className="shelf-row">
                <button type="button" className="shelf-summary" aria-expanded={open}
                  onClick={() => { setExpanded(open ? undefined : name); setPending(undefined); setError('') }}>
                  <BookOpen size={17} /><b>{display.name}</b>
                  <small>{items.length > 1 ? t('people.sources') + ' · ' + n(items.length) : sourceName(main)}</small>
                  <ChevronDown size={14} />
                  {!open && <span>{display.description}</span>}
                </button>
                {open && items.map(item => {
                  const disabled = item.projectId && library?.disabled[item.projectId]?.includes(item.name)
                  const managed = item.scope === 'employee' || item.scope === 'company'
                  const confirm = pending && 'id' in pending && pending.id === item.id
                  return <div key={item.id} className="shelf-detail">
                    <strong>{sourceName(item)}{disabled ? ' · ' + t('providers.disabled') : ''}{item.manualOnly ? ' · ' + t('people.manualOnly') : ''}</strong>
                    <p>{skillDisplay(item).description}</p>
                    <code dir="ltr">{item.path}</code>
                    {confirm ? <div className="shelf-confirm">
                      <span>{pending.action === 'copyToPark' ? t('people.copyAsk') : t('people.archiveAsk')}</span>
                      <button className="small" type="button" disabled={busy} onClick={() => setPending(undefined)}>{t('common.cancel')}</button>
                      <button className="small primary" type="button" disabled={busy} onClick={() => void run(pending)}>{t('people.confirm')} · {pending.action === 'copyToPark' ? t('people.copy') : t('common.remove')}</button>
                    </div> : item.scope !== 'builtin' && <div className="shelf-tools">
                      <button className="small" type="button" disabled={busy} onClick={() => void run({ action: 'reveal', id: item.id })}><FolderSearch size={14} />{t('people.reveal')}</button>
                      {item.projectId && <button className="small" type="button" disabled={busy}
                        onClick={() => void run({ action: 'toggle', projectId: item.projectId!, name: item.name, disabled: !disabled })}>
                        {disabled ? t('common.enable') : t('providers.disable')}</button>}
                      {item.scope === 'employee' && <button className="small" type="button" disabled={busy} onClick={() => setPending({ action: 'copyToPark', id: item.id })}><Copy size={14} />{t('people.copy')} · {t('people.park')}</button>}
                      {managed && <>
                        <button className="small" type="button" disabled={busy} onClick={() => void run({ action: 'import', botId: item.botId, replaceId: item.id })}><RefreshCw size={13} />{t('people.update')}</button>
                        <button className="small danger" type="button" disabled={busy} onClick={() => setPending({ action: 'remove', id: item.id })}><Trash2 size={14} />{t('common.remove')}</button>
                      </>}
                    </div>}
                  </div>
                })}
              </div>
            })}
            {!visible.length && !loadError && <p className="shelf-empty">
              {!library ? t('common.loading') : query ? t('campus.noMatches') : t('people.empty')}
            </p>}
          </>}
        </div>
        <div className="shelf-status">{linking ? t('people.link') + ' · ' + n(links.length) : n(visible.length) + ' · ' + t('campus.skills') + ' · ' + t('people.unique')}
          <span>{busy ? t('people.processing') : t('people.slash')}</span>
        </div>
        </>}
      </div>
    </section>
  </DialogLayer>
}
