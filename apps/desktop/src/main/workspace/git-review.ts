import { uiError, turnFailure } from '../ui-error.js'
import { directory, helperTemp, runGit } from '../worktrees/helper.js'
import { createHash } from 'node:crypto'
import { constants, existsSync } from 'node:fs'
import { lstat, open, realpath, rm } from 'node:fs/promises'
import path from 'node:path'
import type { GitCommitInput, GitCommitMessageInput, GitCommitResult, LocalSession, WorkspaceChangesResult } from '../../shared/types.js'
import type {
  ReviewAction, ReviewDiff, ReviewFile, ReviewFileInput, ReviewRemoteInput, ReviewRemoteResult, ReviewRepository
} from '../../shared/git-review.js'
import { getMainLocale } from '../i18n.js'

type GitWorkspace = Pick<LocalSession, 'workspacePath' | 'primaryAccess' | 'changedFiles'>

const local = (zh: string, en: string) => getMainLocale().startsWith('zh') ? zh : en
const stale = () => uiError('diffChanged', new Error(local('变更已更新，请刷新后重新确认。', 'Changes have moved. Refresh and review them again.')))

// All paths come from Git. Keep special characters literal, including leading ":" and wildcards.
function git(cwd: string, args: string[], options: {
  stdin?: string
  index?: string
  allowExitOne?: boolean
  gh?: boolean
} = {}): Promise<string> {
  return runGit(cwd, args, 45_000, { ...options, input: options.stdin, literal: true }).then(result => result.stdout)
}

function rootOf(session: GitWorkspace | null): string {
  if (!session?.workspacePath || !existsSync(path.join(session.workspacePath, '.git'))) throw stale()
  return directory(session.workspacePath)
}

async function getStatus(root: string): Promise<WorkspaceChangesResult> {
  const raw = await git(root, ['status', '--porcelain=v2', '--branch', '--no-renames', '-z', '-uall'])
  const changes: ReviewFile[] = []
  const repository: ReviewRepository = { head: null, bases: [], hasOrigin: false }
  let branch: string | null = null
  const updatedAt = new Date().toISOString()
  for (const line of raw.split('\0')) {
    if (line.startsWith('# branch.oid ')) {
      const oid = line.slice(13)
      repository.head = oid === '(initial)' ? null : oid
    } else if (line.startsWith('# branch.head ')) {
      const name = line.slice(14)
      branch = name === '(detached)' ? null : name
    } else if (line.startsWith('# branch.upstream ')) {
      repository.upstream = line.slice(18)
    } else if (line.startsWith('# branch.ab ')) {
      const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line)
      if (counts) {
        repository.ahead = Number(counts[1])
        repository.behind = Number(counts[2])
      }
    } else if (line.startsWith('? ')) {
      changes.push({ path: line.slice(2), kind: 'added', untracked: true, area: 'working', source: 'git', updatedAt })
    } else if (line.startsWith('u ')) {
      changes.push({ path: line.split(' ').slice(10).join(' '), kind: 'modified', conflict: true, area: 'working', source: 'git', updatedAt })
    } else if (line.startsWith('1 ')) {
      const [, xy, , , mode, , , oid, ...name] = line.split(' ')
      const item = { path: name.join(' '), source: 'git' as const, updatedAt }
      if (xy[0] !== '.') {
        changes.push({ ...item, area: 'staged', indexEntry: mode + ' ' + oid,
          kind: xy[0] === 'D' ? 'deleted' : xy[0] === 'A' ? 'added' : 'modified' })
      }
      if (xy[1] !== '.') {
        changes.push({ ...item, area: 'working',
          kind: xy[1] === 'D' ? 'deleted' : xy[1] === 'A' ? 'added' : 'modified' })
      }
    }
  }
  return { isGitRepo: true, changes, branch, repository }
}

async function remoteInfo(root: string) {
  const urls = (await git(root, ['remote', 'get-url', '--push', '--all', 'origin']).catch(() => '')).trim().split('\n')
  if (urls.length !== 1 || !urls[0]) return { hasOrigin: false }
  // Do not expose credentials from an HTTPS remote in the renderer or prompts.
  const url = urls[0]
  const parsed = url.includes('://') && URL.canParse(url) ? new URL(url) : null
  const ssh = parsed ? null : /^(?:[^@]+@)?([\w.-]+):([\w./-]+)$/.exec(url)
  const host = ssh?.[1] || parsed?.host
  const slug = (ssh?.[2] || parsed?.pathname || '').replace(/^\//, '').replace(/\.git$/, '')
  if (!host || !slug) return { hasOrigin: false }
  const github = host.toLowerCase() === 'github.com' && /^[\w.-]+\/[\w.-]+$/.test(slug) ? slug : undefined
  return { hasOrigin: true, github, pushTarget: host + '/' + slug }
}

const numstat = ['diff', '--numstat', '--no-renames', '--no-ext-diff', '--no-textconv', '-z']

function applyNumstat(files: ReviewFile[], rows: string[]) {
  const byPath = new Map(files.map(file => [file.path, file]))
  for (const row of rows) {
    // Git emits "-" for binary files. With -z, paths may themselves contain tabs or newlines.
    const match = /^(\d+)\t(\d+)\t(.*)$/s.exec(row)
    const file = match && byPath.get(match[3])
    if (file && !file.conflict) {
      file.additions = Number(match[1])
      file.deletions = Number(match[2])
    }
  }
}

// Untracked files are absent from git diff. Count small regular files without spawning Git per path.
async function countUntracked(root: string, file: ReviewFile) {
  const name = path.resolve(root, file.path)
  if (!name.startsWith(root + path.sep) || await realpath(path.dirname(name)) !== path.dirname(name)) return
  const handle = await open(name, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink !== 1 || info.size > 2 * 1024 * 1024) return
    let lines = 0, last = 10
    for await (const chunk of handle.createReadStream({ autoClose: false })) {
      if (chunk.includes(0)) return
      for (const byte of chunk) if (byte === 10) lines++
      last = chunk[chunk.length - 1]
    }
    file.additions = lines + Number(last !== 10)
    file.deletions = 0
  } finally {
    await handle.close()
  }
}

async function localStats(root: string, changes: ReviewFile[]) {
  const untracked = changes.filter(item => item.untracked && !item.path.endsWith('/'))
  const canonical = untracked.length ? await realpath(root) : root
  for (let i = 0; i < untracked.length; i += 12) {
    // A file may be removed or replaced while the list is being populated.
    await Promise.allSettled(untracked.slice(i, i + 12).map(file => countUntracked(canonical, file)))
  }
  await Promise.all(['working', 'staged'].map(async area => {
    const files = changes.filter(item => item.area === area && !item.untracked)
    if (!files.length) return
    const flags = area === 'staged' ? ['--cached'] : []
    applyNumstat(files, (await git(root, [...numstat, ...flags, '--'])).split('\0'))
  }))
}

async function branchChanges(root: string, status: WorkspaceChangesResult, base?: string) {
  const repo = status.repository!
  const refs = await git(root, ['for-each-ref', '--format=%(refname:short)%09%(symref:short)', 'refs/heads', 'refs/remotes'])
  const names = refs.trimEnd().split('\n').map(line => line.split('\t'))
  repo.bases = names.map(([name]) => name).filter(name => name && name !== status.branch && !name.startsWith('-'))
  // No base requests local changes only. An empty base asks the Git panel to auto-select.
  if (base === undefined || !repo.head) return
  if (!base) {
    const originHead = names.find(([name]) => name === 'origin' || name === 'origin/HEAD')?.[1]
    base = [originHead, 'origin/main', 'origin/master', 'main', 'master', repo.upstream]
      .find(name => name && repo.bases.includes(name))
    if (!base || !(await git(root, ['merge-base', base, 'HEAD'], { allowExitOne: true }))) return
  }
  if (!repo.bases.includes(base)) return
  repo.base = base
  // --raw and --numstat describe the same diff. Without renames each raw record has one path.
  const rows = (await git(root, [...numstat, '--raw', base + '...HEAD', '--'])).split('\0')
  const updatedAt = new Date().toISOString()
  const files: ReviewFile[] = []
  let i = 0
  while (rows[i].startsWith(':')) {
    const kind = rows[i++].slice(-1)
    files.push({
      path: rows[i++], area: 'branch', source: 'git', updatedAt,
      kind: kind === 'D' ? 'deleted' : kind === 'A' ? 'added' : 'modified'
    })
  }
  applyNumstat(files, rows.slice(i))
  status.changes.push(...files)
}

export async function getSessionWorkspaceChanges(session: GitWorkspace | null, base?: string): Promise<WorkspaceChangesResult> {
  if (!session?.workspacePath || !existsSync(path.join(session.workspacePath, '.git'))) {
    return { isGitRepo: false, branch: null, changes: (session?.changedFiles ?? []).map(file => ({ ...file, area: 'working' })) }
  }
  const root = rootOf(session)
  const [status, remote] = await Promise.all([
    getStatus(root),
    remoteInfo(root)
  ])
  Object.assign(status.repository!, remote)
  await Promise.all([
    branchChanges(root, status, base),
    base !== undefined && localStats(root, status.changes)
  ])
  return status
}

async function readPatch(root: string, file: ReviewFile, base?: string) {
  if (file.path.endsWith('/')) throw stale()
  const diff = ['diff', '--full-index', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--src-prefix=a/', '--dst-prefix=b/']
  if (file.area === 'staged') diff.push('--cached')
  if (file.area === 'branch') diff.push(base + '...HEAD')
  if (file.untracked) diff.push('--no-index')
  diff.push('--')
  if (file.untracked) {
    const info = await lstat(path.join(root, file.path))
    if (!info.isFile() || info.nlink !== 1 || await realpath(path.join(root, file.path)) !== path.join(root, file.path)) throw stale()
    diff.push('/dev/null')
  }
  return git(root, [...diff, file.path], { allowExitOne: file.untracked })
}

async function readChange(session: GitWorkspace | null, input: ReviewFileInput) {
  const root = rootOf(session)
  const state = await getStatus(root)
  if (input.area === 'branch' && input.base) await branchChanges(root, state, input.base)
  const file = state.changes.find(item => item.area === input.area && item.path === input.path)
  if (!file) throw stale()
  const patch = await readPatch(root, file, input.base)
  const version = createHash('sha256').update(JSON.stringify([root, state.branch, state.repository?.head, file.path, file.area, patch])).digest('hex')
  return { root, state, file, patch, version }
}

export async function getReviewDiff(session: GitWorkspace | null, input: ReviewFileInput): Promise<ReviewDiff> {
  const { patch, version } = await readChange(session, input)
  return { patch, version }
}

export async function applyReviewAction(session: GitWorkspace | null, input: ReviewAction) {
  if (session?.primaryAccess === 'read') throw uiError('readOnly', new Error('Read-only workspace'))
  const { root, state, file, patch, version } = await readChange(session, input)
  if (input.version !== version || file.conflict ||
      (input.action === 'unstage' ? file.area !== 'staged' : file.area !== 'working')) throw stale()
  if (input.hunk !== undefined) {
    // Rebuild the patch from Git's current output. Never apply a renderer-supplied patch.
    const [header, ...hunks] = patch.split(/(?=^@@ )/m)
    const hunk = hunks[input.hunk]
    if (file.kind !== 'modified' || !Number.isSafeInteger(input.hunk) || !hunk ||
        /^(old mode|new mode|new file mode|deleted file mode) /m.test(header)) throw stale()
    const args = ['apply', '--whitespace=nowarn']
    if (input.action !== 'discard') args.push('--cached')
    if (input.action !== 'stage') args.push('--reverse')
    await git(root, [...args, '-'], { stdin: header + hunk })
  } else if (input.action === 'stage') {
    await git(root, ['add', '--', file.path])
  } else if (input.action === 'unstage') {
    await git(root, state.repository?.head
      ? ['restore', '--staged', '--', file.path]
      : ['update-index', '--force-remove', '--', file.path])
  } else if (input.action === 'discard') {
    if (file.untracked) {
      const { shell } = await import('electron')
      await shell.trashItem(path.join(root, file.path))
    } else {
      await git(root, ['restore', '--worktree', '--', file.path])
    }
  } else throw stale()
}

function selectedFiles(current: WorkspaceChangesResult, input: GitCommitMessageInput) {
  if (current.repository?.head !== input.head || current.branch !== input.branch) throw stale()
  const staged = new Map(current.changes.filter(item => item.area === 'staged').map(item => [item.path, item]))
  if (!input.selected.length) {
    if (staged.size || !current.changes.length) throw stale()
    return current.changes
  }
  return input.selected.map(({ path: name, indexEntry }) => {
    const item = staged.get(name)
    if (!item?.indexEntry || item.indexEntry !== indexEntry) throw stale()
    return item
  })
}

export async function getCommitMessageChanges(session: GitWorkspace, input: GitCommitMessageInput) {
  const root = rootOf(session)
  const selection = async () => {
    const current = await getStatus(root)
    if (current.changes.some(file => file.conflict)) throw stale()
    return selectedFiles(current, input)
  }
  const files = await selection()
  return {
    files,
    readPatch: (file: ReviewFile) => readPatch(root, file),
    verify: async () => { await selection() }
  }
}

export async function commitSelection(session: GitWorkspace | null, input: GitCommitInput): Promise<GitCommitResult> {
  try {
    if (session?.primaryAccess === 'read') throw uiError('readOnly', new Error('Read-only workspace'))
    const root = rootOf(session)
    if (!input.message.trim() || !input.selected.length) throw stale()
    const [current, dir] = await Promise.all([getStatus(root), git(root, ['rev-parse', '--absolute-git-dir'])])
    const files = selectedFiles(current, input)
    if (current.changes.some(file => file.conflict) ||
      ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some(name => existsSync(path.join(dir.trim(), name)))) {
      throw uiError('git', new Error(local('请先完成当前 Git 合并或变基。', 'Finish the current Git operation before committing selected files.')))
    }
    // Commit the exact staged blobs. "git commit --only paths" would also take unstaged edits.
    // A separate Git index leaves the user's existing staged and unstaged work untouched.
    const temp = await helperTemp()
    try {
      const index = path.join(temp, 'index')
      await git(root, ['read-tree', input.head ?? '--empty'], { index })
      const entries = files.sort((a, b) => Number(b.kind === 'deleted') - Number(a.kind === 'deleted'))
        .map(file => file.indexEntry + '\t' + file.path + '\0').join('')
      await git(root, ['update-index', '-z', '--index-info'], { index, stdin: entries })
      const before = await getStatus(root)
      if (before.repository?.head !== input.head || before.branch !== input.branch) throw stale()
      await git(root, ['commit', '-m', input.message.trim()], { index })
      const commitHash = (await git(root, ['rev-parse', '--short', 'HEAD'])).trim()
      return { ok: true, commitHash }
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  } catch (error) {
    return { ok: false, ...turnFailure(error) }
  }
}

const UNSAFE_GIT_BRANCH_CHAR_RE = /[\u0000-\u001f\u007f\s~^:?*[\\]/

/**
 * Validates that a Git branch name is safe to pass to `git` and `gh` CLI commands,
 * rejecting leading `-` option injection (e.g. `--web`, `-R=attacker/repo`) as well
 * as control characters, whitespace, and malformed Git ref syntax.
 */
export function isSafeGitBranchRef(branch: unknown): branch is string {
  if (typeof branch !== 'string') return false
  if (branch.length === 0 || branch.length > 255) return false
  if (branch.startsWith('-') || branch === '@') return false
  if (branch.startsWith('/') || branch.endsWith('/') || branch.startsWith('.') || branch.endsWith('.')) return false
  if (UNSAFE_GIT_BRANCH_CHAR_RE.test(branch)) return false
  if (branch.includes('..') || branch.includes('//') || branch.includes('@{')) return false
  for (const segment of branch.split('/')) {
    if (!segment || segment.startsWith('.') || segment.endsWith('.lock')) return false
  }
  return true
}

export async function gitRemote(session: GitWorkspace | null, input: ReviewRemoteInput): Promise<ReviewRemoteResult> {
  if (!isSafeGitBranchRef(input.branch)) throw stale()
  const root = rootOf(session)
  const [status, remote] = await Promise.all([getStatus(root), remoteInfo(root)])
  if (!status.branch || !isSafeGitBranchRef(status.branch) || status.branch !== input.branch ||
    !status.repository?.head || status.repository.head !== input.head ||
    !remote.pushTarget || remote.pushTarget !== input.target) throw stale()
  if (input.action === 'push') {
    if (session?.primaryAccess === 'read') throw uiError('readOnly', new Error('Read-only workspace'))
    await git(root, ['push', 'origin', input.head + ':refs/heads/' + input.branch])
    return {}
  }
  if (input.action !== 'checks' || !remote.github || remote.github.startsWith('-')) throw stale()
  const data = JSON.parse(await git(root, [
    'pr', 'view', input.branch, '--repo', remote.github, '--json', 'url,state,reviewDecision,statusCheckRollup,latestReviews'
  ], { gh: true }))
  return {
    url: data.url,
    state: data.reviewDecision || data.state,
    checks: (data.statusCheckRollup ?? []).map((check: { name?: string; context?: string; conclusion?: string; status?: string; state?: string }) => ({
      name: check.name || check.context, state: check.conclusion || check.status || check.state
    })),
    reviews: (data.latestReviews ?? []).map((review: { body?: string }) => review.body).filter(Boolean)
  }
}

function historyPaths(file?: string) {
  if (file === undefined) return []
  if (typeof file !== 'string' || !file || path.isAbsolute(file) || file.split('/').includes('..')) throw stale()
  return [file]
}

export async function reviewHistory(session: GitWorkspace, branch?: string, file?: string) {
  const root = rootOf(session)
  const rows = await git(root, ['for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads', 'refs/remotes'])
  const refs = new Map(rows.split('\n').filter(Boolean).map(row => {
    const [name, hash] = row.split('\t')
    return [name, hash] as const
  }))
  const branches = [...refs.keys()]
  const oid = branch ? refs.get(branch) : (await getStatus(root)).repository?.head
  if (branch && !oid) throw stale()
  if (!oid) return { branches, commits: [] }
  const fields = (await git(root, ['log', '-z', '--format=%H%x00%s%x00%an%x00%aI', '-80', oid, '--', ...historyPaths(file)])).split('\0')
  const commits = []
  for (let i = 0; i + 3 < fields.length; i += 4) {
    commits.push({ hash: fields[i], title: fields[i + 1], author: fields[i + 2], date: fields[i + 3] })
  }
  return { branches, commits }
}

export async function reviewHistoryDiff(session: GitWorkspace, hash: string, file?: string) {
  if (typeof hash !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(hash)) throw stale()
  return git(rootOf(session), ['show', '--format=', '--no-color', '--no-ext-diff', '--no-textconv', '--diff-merges=first-parent', hash + '^{commit}', '--', ...historyPaths(file)])
}
