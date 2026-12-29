import { useLanguage } from '../state/i18n.js'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, FileText, GitBranch, GitCommitHorizontal, Quote, FilePenLine, Upload } from 'lucide-react'
import type { ReviewFile } from '../../shared/git-review.js'
import type { WorkspaceChangesResult } from '../../shared/types.js'
import type { WorkspaceRoot } from '../../shared/workspace-panel.js'
import { createTimeFormatter, parseUnifiedDiff } from '../state/logic.js'
import type { Translate } from '../../shared/i18n.js'
import { errorText, ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { IIParkSelect } from './IIParkSelect.js'
import { VirtualList } from './VirtualList.js'
import '../styles/agent-text.css'
import '../styles/git-review.css'

interface GitReviewProps {
  root: WorkspaceRoot
  roots: WorkspaceRoot[]
  status: WorkspaceChangesResult
  tab: 'changes' | 'history'
  focusPath?: string
  clearFilter: () => void
  refresh: () => void
  openFile: (path: string) => void
  quote?: (text: string) => void
  onApplied: () => void
}

const commitTime = createTimeFormatter({ year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const fileId = (item: ReviewFile) => item.area + ':' + item.path
const versionId = (item: ReviewFile) => item.indexEntry + ':' + item.path
const panel = () => window.iipark.panel

// The request's dependencies identify the visible revision. Never leave an earlier patch actionable while switching.
function GitRead<T>({ load, revision, children }: {
  load: () => Promise<T>
  revision: WorkspaceChangesResult
  children: (data: T) => ReactNode
}) {
  const { t } = useLanguage()
  const [state, setState] = useState<{ revision: WorkspaceChangesResult } & ({ value: T } | { error: ReturnType<typeof ipcError> })>()
  useEffect(() => {
    let current = true
    void load().then(value => { if (current) setState({ revision, value }) },
      err => { if (current) setState({ revision, error: ipcError(err) }) })
    return () => { current = false }
  }, [revision])
  if (state?.revision !== revision) return <p className="gr-note" role="status">{t('common.loading')}</p>
  if ('error' in state) return <p className="gr-error" role="alert">{errorText(state.error)}</p>
  return children(state.value)
}

function Patch({ patch, action, busy, act }: {
  patch: string; action?: string; busy?: boolean; act?: (hunk: number) => void
}) {
  const { t, dir } = useLanguage()
  const parsed = useMemo(() => {
    const sections = patch.split(/(?=^diff --git )/m)
    let hunk = -1
    return sections.map(section => {
      const rawLines = parseUnifiedDiff(section)
      const lines = rawLines.map(line => ({
        ...line,
        hunkIndex: line.type === 'hunk' ? ++hunk : undefined
      }))
      const header = section.startsWith('diff --git ') ? section.split('\n', 1)[0] : ''
      return { section, header, lines }
    })
  }, [patch])

  return <div className="gr-patch" dir="ltr">
    {parsed.map(({ section, header, lines }, i) => {
      const file = !action && header
      return <div key={i}>
        {file && <strong>{file.replace(/^diff --git a\/(.+) b\/\1$/, '$1')}</strong>}
        {lines.length > 0 ? (
          <VirtualList
            className="agent-diff"
            items={lines}
            itemHeight={22}
            threshold={120}
            overscan={16}
            maxHeight={lines.length > 120 ? 520 : undefined}
            getKey={(_, j) => String(j)}
            renderItem={({ raw, type, oldLine, newLine, hunkIndex }) => (
              <div data-line={type}>
                <span>{oldLine}</span><span>{newLine}</span><code>{raw}</code>
                {hunkIndex != null && act && <button type="button" className="small" disabled={busy}
                  dir={dir} onClick={() => act(hunkIndex)}>{action} · {t('git.hunk')}</button>}
              </div>
            )}
          />
        ) : (
          <div className="agent-diff"><pre>{section || t('git.noDiff')}</pre></div>
        )}
      </div>
    })}
  </div>
}

function History({ root, status, focusPath, clearFilter }: Pick<GitReviewProps, 'root' | 'status' | 'focusPath' | 'clearFilter'>) {
  const { t } = useLanguage()
  const [branch, setBranch] = useState('')
  const [expanded, setExpanded] = useState<string>()
  return <GitRead key={branch} revision={status} load={() => panel().history(root, branch || undefined, focusPath)}>
    {history => <>
      <div className="gr-row gr-controls">
        <GitBranch size={15} />
        <IIParkSelect aria-label={t('git.branch') + ' · ' + t('workspace.history')} value={branch}
          options={[{ value: '', label: status.branch || 'HEAD' },
            ...history.branches.filter(name => name !== status.branch).map(name => ({ value: name, label: name }))]}
          onChange={value => { setBranch(value); setExpanded(undefined) }} />
      </div>
      {focusPath && <div className="gr-row gr-controls">
        <span className="gr-name"><b title={focusPath}>{focusPath}</b></span>
        <button className="small ghost" type="button" onClick={clearFilter}><GitCommitHorizontal size={14} />{t('git.allCommits')}</button>
      </div>}
      <div className="gr-scroll">
        {!history.commits.length && <p className="gr-note">{t('git.noHistory')}</p>}
        {history.commits.map(commit => {
          const active = expanded === commit.hash
          return <div key={commit.hash} className="gr-commit">
            <button type="button" aria-expanded={active} onClick={() => setExpanded(active ? undefined : commit.hash)}>
              <GitCommitHorizontal size={16} />
              <span><bdi>{commit.title}</bdi>
                <small><code title={commit.hash}>{commit.hash.slice(0, 8)}</code> · <bdi>{commit.author}</bdi> · {commitTime(commit.date)}</small>
              </span>
              {active ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
            {active && <GitRead revision={status} load={() => panel().historyDiff(root, commit.hash, focusPath)}>
              {patch => <Patch patch={patch} />}
            </GitRead>}
          </div>
        })}
      </div>
    </>}
  </GitRead>
}

type Receipt = string | null | ((translate: Translate) => string)
type Run = (label: string, action: () => Promise<Receipt>, update?: boolean) => void

function Scheme({ root, peer, status, busy, run, onApplied }: Pick<GitReviewProps, 'root' | 'status' | 'onApplied'> & {
  peer?: WorkspaceRoot | 'source'; busy: boolean; run: Run
}) {
  const { t, intlLocale } = useLanguage()
  const [confirmation, setConfirmation] = useState<string>()
  return <GitRead revision={status} load={() => panel().compare(root, peer)}>
    {view => <div className="gr-scroll">
      <p className="gr-note">{peer ? <bdi dir="ltr">{peer === 'source' ? t('git.origin') : peer.branch || peer.name} → {t('git.copy')}</bdi>
        : t('git.since')} · {t('workspace.files')} · {view.paths.length.toLocaleString(intlLocale)}</p>
      {!!view.excluded.length && <p className="gr-error">{t('git.excluded')} {new Intl.ListFormat(intlLocale).format(view.excluded)}</p>}
      {!peer && !root.readOnly && view.diff && !view.excluded.length && <div className="gr-apply">
        {confirmation === view.revision
          ? <>
            <p>{t('git.noCommit')} · {t('workspace.files')} · {view.paths.length.toLocaleString(intlLocale)} → <bdi dir="ltr">{root.sourcePath}</bdi></p>
            <div className="gr-row">
              <button type="button" className="small" disabled={busy} onClick={() => setConfirmation(undefined)}>{t('common.cancel')}</button>
              <button type="button" className="small primary" disabled={busy} onClick={() => run('git.apply', async () => {
                await panel().apply(root, view.revision)
                onApplied()
                return ''
              }, false)}>{t('git.confirm')}</button>
            </div>
          </>
          : <button type="button" className="small accent" disabled={busy} onClick={() => setConfirmation(view.revision)}><GitBranch size={14} />{t('git.apply')}</button>}
      </div>}
      {view.diff ? <Patch patch={view.diff} /> : <p className="gr-note">{t('git.noDiff')}</p>}
    </div>}
  </GitRead>
}

interface ReviewActions {
  busy: boolean
  run: Run
  toggle: (item: ReviewFile) => void
  selected: Set<string>
  expand: (id?: string) => void
  expanded?: string
}

function FileDiff({ root, status, item, openFile, quote, busy, run, expand }: GitReviewProps & ReviewActions & { item: ReviewFile }) {
  const { t } = useLanguage()
  const patchBody = useRef<HTMLDivElement>(null)
  const [excerpt, setExcerpt] = useState('')
  const staged = item.area === 'staged'
  const action = staged ? t('git.unstage') : t('git.stage')
  const canChange = !root.readOnly && item.area !== 'branch' && !item.conflict
  const request = { area: item.area, path: item.path, base: status.repository?.base }
  return <GitRead revision={status} load={() => panel().diff(root, request)}>
    {diff => {
      const act = (hunk?: number) => run(staged ? 'git.unstage' : 'git.stage', async () => {
        await panel().action(root, { ...request, version: diff.version, hunk, action: staged ? 'unstage' : 'stage' })
        expand()
        return translate => staged
          ? translate('git.unstage') + ' · ' + translate('git.kept')
          : translate('git.staged') + ' · ' + translate('git.select')
      })
      const partial = canChange && item.kind === 'modified' && !/^(old mode|new mode) /m.test(diff.patch) &&
        (diff.patch.match(/^@@ /gm)?.length ?? 0) > 1
      return <div className="gr-open">
        <div className="gr-row gr-actions">
          {item.kind !== 'deleted' && <button type="button" className="small ghost" onClick={() => openFile(item.path)}>
            <FileText size={13} />{t('git.file')}
          </button>}
          {quote && <button type="button" className="small ghost" onClick={() => {
            quote([root.path + '/' + item.path, excerpt || diff.patch].join('\n'))
          }}><Quote size={13} />{excerpt ? t('workspace.selection') : t('git.quote')}</button>}
          {canChange && <button type="button" className="small accent" disabled={busy} onClick={() => act()}><FileText size={14} />{action} · {t('git.whole')}</button>}
        </div>
        <div ref={patchBody} onMouseUp={() => {
          const selection = window.getSelection()
          setExcerpt(selection && patchBody.current?.contains(selection.anchorNode) &&
            patchBody.current?.contains(selection.focusNode) ? selection.toString().trim() : '')
        }}>
          <Patch patch={diff.patch} action={action} busy={busy} act={partial ? act : undefined} />
        </div>
      </div>
    }}
  </GitRead>
}

function Changes(props: GitReviewProps & ReviewActions & { compareBranch?: boolean }) {
  const { t, intlLocale } = useLanguage()
  const { root, status, expanded, expand, busy, toggle, selected, compareBranch } = props
  const related = new Set(root.related)
  const changes = status.changes.filter(file => compareBranch ? file.area === 'branch' : file.area !== 'branch')
  const groups = !compareBranch && related.size ? [
    { title: root.scope.workItemId || root.scope.robotId ? 'workspace.taskFiles' : 'workspace.chatFiles', files: changes.filter(f => related.has(f.path)) },
    { title: 'git.other', files: changes.filter(f => !related.has(f.path)) }
  ] : [{ title: compareBranch ? 'git.committed' : 'git.local', files: changes }]
  const focused = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (expanded) focused.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])
  return <div className="gr-scroll">
    {!changes.length && <p className="gr-note">{compareBranch ? t('git.noDiff') : t('git.clean')}</p>}
    {groups.map(group => group.files.length > 0 && <div key={group.title} className="gr-group">
      <h4>{t(group.title)} <span>{new Set(group.files.map(item => item.path)).size.toLocaleString(intlLocale)}</span></h4>
      {groups.length > 1 && group === groups[0] && <p className="gr-note">{t('git.shared')}</p>}
      {group.files.map(item => {
        const id = fileId(item)
        const open = id === expanded
        const staged = item.area === 'staged'
        const kind = item.conflict ? t('git.conflict') : item.kind === 'added' ? t('git.added') : item.kind === 'deleted' ? t('git.deleted') : t('git.modified')
        const name = item.path.split('/').pop() || item.path
        const folder = item.path.slice(0, -name.length)
        return <div key={id}>
          <div className="gr-file" data-open={open} ref={open ? focused : undefined}>
            {staged && !root.readOnly && <input type="checkbox" aria-label={t('git.commit') + ' · ' + item.path} checked={selected.has(versionId(item))}
              disabled={busy || !item.indexEntry} onChange={() => toggle(item)} />}
            <button type="button" title={item.path} aria-expanded={open} onClick={() => expand(open ? undefined : id)}>
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              <span className="gr-name"><b dir="auto">{name}</b>{folder && <small>{folder}</small>}</span>
              {item.additions != null && <span className="gr-count" dir="ltr">+{item.additions.toLocaleString(intlLocale)} <i>−{item.deletions?.toLocaleString(intlLocale)}</i></span>}
              <span className={item.conflict ? 'gr-conflict' : staged ? 'gr-staged' : 'gr-kind'}>
                {kind}{!compareBranch && !item.conflict && ' · ' + t(staged ? 'git.staged' : 'git.unstaged')}
              </span>
            </button>
          </div>
          {open && <FileDiff {...props} item={item} />}
        </div>
      })}
    </div>)}
  </div>
}

export function GitReview(props: GitReviewProps) {
  const { t, intlLocale } = useLanguage()
  const { root, status, tab, roots, focusPath, refresh, onApplied } = props
  const { branch, repository: repo } = status
  const scheme = root.isolated && !!root.sourcePath
  const [mode, setMode] = useState(scheme && (!focusPath || !repo) ? 'scheme' : 'local')
  const [expanded, setExpanded] = useState<string>()
  const [selected, setSelected] = useState(new Set<string>())
  const [message, setMessage] = useState('')
  const [pushing, setPushing] = useState<WorkspaceChangesResult>()
  const [progress, setProgress] = useState('')
  const [notice, setNotice] = useLocalizedError()
  const [error, setError] = useLocalizedError()
  const busy = !!progress
  const local = status.changes.filter(item => item.area !== 'branch')
  const staged = local.filter(item => item.area === 'staged')
  const picked = staged.filter(item => item.indexEntry && selected.has(versionId(item)))
  const conflict = local.some(item => item.conflict)

  useEffect(() => {
    setSelected(new Set())
    setPushing(undefined)
  }, [branch, repo?.head])
  useEffect(() => {
    setSelected(old => {
      const keep = staged.map(versionId).filter(id => old.has(id))
      return keep.length === old.size ? old : new Set(keep)
    })
  }, [status])
  useEffect(() => {
    if (!focusPath || !status.isGitRepo) return
    const match = local.find(item => item.path === focusPath && item.area === 'working') ?? staged.find(item => item.path === focusPath)
    setMode('local')
    setExpanded(match && fileId(match))
  }, [focusPath])
  useEffect(() => {
    setPushing(undefined)
  }, [tab, mode])

  if (!status.isGitRepo && !scheme) return <p className="gr-note">{t('workspace.noGit')}</p>
  const peers = scheme ? roots.filter(other => other.id !== root.id && other.sourcePath === root.sourcePath && other.isolated) : []
  const peer = peers.find(item => mode === 'peer:' + item.id)
  const compare = mode.startsWith('branch:') ? mode.slice(7) : undefined
  const current = mode === 'local'
  const target = repo?.pushTarget
  const head = repo?.head ?? null
  const options = [
    ...(repo ? [{ value: 'local', label: t('git.local') }] : []),
    ...(scheme ? [{ value: 'scheme', label: t('git.copy') + ' · ' + t('workspace.changes') }, { value: 'source', label: t('git.compare') + ' · ' + t('git.origin') }] : []),
    ...peers.map(item => ({ value: 'peer:' + item.id, label: t('git.compare') + ' · ' + (item.branch || (item.nameKey ? t(item.nameKey) : item.name)) })),
    ...(repo && head ? repo.bases.map(base => ({ value: 'branch:' + base, label: t('git.compare') + ' · ' + t('git.branch') + ' · ' + base })) : [])
  ]
  const input = { head, branch, selected: picked.map(item => ({ path: item.path, indexEntry: item.indexEntry! })) }
  const run = async (label: string, action: () => Promise<Receipt>, update = true) => {
    if (busy) return
    setProgress(label)
    setError('')
    setNotice('')
    try {
      const receipt = await action()
      if (receipt === null) return
      setNotice(receipt)
      if (update) refresh()
    } catch (err) {
      setError(ipcError(err))
    } finally {
      setProgress('')
    }
  }
  const actions: ReviewActions = {
    busy, run, expanded, expand: setExpanded, selected, toggle: item => {
      const next = new Set(selected)
      const id = versionId(item)
      if (!next.delete(id)) next.add(id)
      setSelected(next)
      setNotice('')
    }
  }
  return <div className="git-review">
    {tab === 'changes' && (options.length > 1 || (target && branch && head && !root.readOnly)) && <div className="gr-row gr-controls">
      {options.length > 1 && <IIParkSelect aria-label={t('git.scope')} value={mode} options={options} disabled={busy}
        onChange={value => { setMode(value); setExpanded(undefined); setNotice(''); setError('') }} />}
      {current && repo?.upstream && <div className="gr-branch" title={repo.upstream}>
        {!!repo.ahead && <small>{t('git.ahead')} {repo.ahead.toLocaleString(intlLocale)}</small>}{!!repo.behind && <small>{t('git.behind')} {repo.behind.toLocaleString(intlLocale)}</small>}
      </div>}
      {!root.readOnly && current && target && branch && head &&
        <button type="button" className="small" disabled={busy} aria-expanded={pushing === status}
          onClick={() => setPushing(pushing === status ? undefined : status)}><Upload size={13} />{t('git.push')}</button>}
    </div>}
    {tab === 'changes' && current && pushing === status && target && branch && head && !root.readOnly && <div className="gr-apply">
      <p>{t('git.push')} · <bdi dir="ltr">{branch} → {target}/{branch}</bdi></p>
      <p>{t('git.pushHint', { value: '\u2066' + head.slice(0, 8) + '\u2069' })}</p>
      <div className="gr-row">
        <button type="button" className="small" disabled={busy} onClick={() => setPushing(undefined)}>{t('common.cancel')}</button>
        <button type="button" className="small accent" disabled={busy} onClick={() => run('git.push', async () => {
          await panel().remote(root, { branch, head, target, action: 'push' })
          setPushing(undefined)
          return translate => translate('git.pushed') + ' · \u2066origin/' + branch + '\u2069'
        })}>{t('git.confirmPush')}</button>
      </div>
    </div>}
    {(progress || notice) && <p className="gr-receipt" role="status">{progress ? t(progress) + '…' : notice}</p>}
    {error && <p className="gr-error" role="alert">{error}</p>}
    {tab === 'history' ? <History key={focusPath} root={root} status={status} focusPath={focusPath} clearFilter={props.clearFilter} /> :
      current ? <Changes {...props} {...actions} /> :
      compare ? <GitRead key={mode} revision={status} load={() => panel().changes(root, compare)}>
        {data => data.repository?.base === compare
          ? <Changes {...props} {...actions} compareBranch status={data} />
          : <p className="gr-note">{t('git.compare') + ' · ' + t('common.unavailable')}</p>}
      </GitRead> :
      scheme && (mode === 'scheme' || mode === 'source' || peer) &&
        <Scheme key={mode} root={root} peer={mode === 'source' ? 'source' : peer} status={status}
          busy={busy} run={run} onApplied={onApplied} />}
    {tab === 'changes' && current && !root.readOnly && local.length > 0 && <div className="gr-bottom">
      {conflict ? <p className="gr-error">{t('git.resolve')}</p> : !picked.length
        ? <p className="gr-note">{staged.length ? t('git.select') : t('git.hint')}</p>
        : <>
          <textarea aria-label={t('git.message')} placeholder={t('git.message') + '…'} rows={2} disabled={busy}
            value={message} onChange={event => setMessage(event.target.value)} />
          <div className="gr-row">
            <button type="button" className="small ghost" title={t('git.ai')} disabled={busy}
              onClick={() => run('git.generate', async () => {
                setMessage(await panel().message(root, input))
                return ''
              }, false)}><FilePenLine size={14} />{t('git.generate')}</button>
            <button type="button" className="small primary" disabled={busy || !message.trim()}
              onClick={() => run('git.commit', async () => {
                const result = await panel().commit(root, { ...input, message })
                if (!result.ok) {
                  setError(result.mainNotice
                    ? ipcError(result.mainNotice)
                    : result.error || (translate => translate('main.commitFailed')))
                  return null
                }
                setSelected(new Set())
                setExpanded(undefined)
                setMessage('')
                return translate => translate('git.saved') + (result.commitHash ? ' · ' + result.commitHash : '')
              })}>{t('git.commit')} · {picked.length.toLocaleString(intlLocale)}</button>
          </div>
        </>}
    </div>}
  </div>
}
