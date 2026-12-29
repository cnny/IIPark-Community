import { uiError } from '../ui-error.js'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rm } from 'node:fs/promises'
import { systemPath } from '../agents/project-mount-guard.js'
import { directory, helperTemp, personalLocation, privateDirectory, verifiedTree } from './helper.js'
import path from 'node:path'
import { scanForSecrets } from '@iipark/protocol'
import type {
  PersonalWorktree,
  PersonalWorktreeOptions,
  PersonalWorktreePreview
} from '../../shared/types.js'
import { getMainLocale } from '../i18n.js'
import { runGit } from './manager.js'

const baseRef = 'refs/worktree/iipark-base'
const diffFlags = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color']
const protectedDir = /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.kube)(?:\/|$)/i
const safeEnvTemplateFile = /(?:^|\/)\.env\.(?:example|sample|template|dist)$/i
const protectedFile =
  /(?:^|\/)(?:\.env(?:\..*)?|\.envrc|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.docker\/config\.json|id_(?:rsa|dsa|ed25519|ecdsa)|credentials(?:\.json)?|service-account[^/]*\.json|[^/]+\.(?:pem|p8|p12|pfx|key|jwk|keystore|jks))$/i

export function protectedWorktreePath(file: string): boolean {
  const normalized = file.replace(/\\/g, '/')
  if (protectedDir.test(normalized)) return true
  if (safeEnvTemplateFile.test(normalized)) return false
  return protectedFile.test(normalized)
}

function message(zh: string, en: string): string {
  return getMainLocale().startsWith('zh') ? zh : en
}

async function git(cwd: string, ...args: string[]): Promise<string> {
  return (await runGit(cwd, args)).stdout.trimEnd()
}

async function paths(cwd: string, ...args: string[]): Promise<string[]> {
  return (await runGit(cwd, args)).stdout.split('\0').filter(Boolean)
}

async function rootOf(cwd: string): Promise<string> {
  return realpath(await git(cwd, 'rev-parse', '--show-toplevel'))
}

async function commonDir(cwd: string): Promise<string> {
  return realpath(path.resolve(cwd, await git(cwd, 'rev-parse', '--git-common-dir')))
}

export async function localBranches(cwd: string): Promise<string[]> {
  await git(cwd, 'rev-parse', '--verify', 'HEAD^{commit}')
  return (await git(cwd, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/')).split('\n').filter(Boolean)
}

// A temporary index represents working files including untracked text. It never
// stages the user's files or changes either checkout's real index.
async function workingTree(cwd: string, base: string) {
  const changed = await paths(cwd, 'diff', ...diffFlags, '--name-only', '-z', base, '--')
  const untracked = await paths(cwd, 'ls-files', '--others', '--exclude-standard', '-z')
  const excluded: string[] = []
  const entries: string[] = []
  const nullHash = '0'.repeat(base.length)

  for (const file of new Set([...changed, ...untracked])) {
    const absolute = path.resolve(cwd, file)
    if (!absolute.startsWith(cwd + path.sep) || protectedWorktreePath(file)) {
      excluded.push(file)
      continue
    }
    const info = await lstat(absolute).catch((err) => {
      if (err.code === 'ENOENT') return null
      throw err
    })
    if (!info) {
      entries.push(`0 ${nullHash}\t${file}\0`)
      continue
    }
    if (!info.isFile() || info.nlink !== 1 || info.size > 4 * 1024 * 1024 || (await realpath(absolute)) !== absolute) {
      excluded.push(file)
      continue
    }
    const content = await readFile(absolute)
    if (content.includes(0) || scanForSecrets(content.toString('utf8')).length > 0) {
      excluded.push(file)
      continue
    }
    const { stdout } = await runGit(cwd, ['hash-object', '-w', '--stdin'], 20_000, { input: content })
    entries.push(`${info.mode & 0o111 ? '100755' : '100644'} ${stdout.trim()}\t${file}\0`)
  }

  if (!entries.length) return { tree: base, excluded }
  const dir = await helperTemp()
  try {
    const index = path.join(dir, 'index')
    await runGit(cwd, ['read-tree', base], 20_000, { index })
    await runGit(cwd, ['update-index', '-z', '--index-info'], 20_000, { index, input: entries.join('') })
    const result = await runGit(cwd, ['write-tree'], 20_000, { index })
    return { tree: result.stdout.trim(), excluded }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function patchBetween(cwd: string, from: string, to: string): Promise<string> {
  return (await runGit(cwd, ['diff', ...diffFlags, '--binary', '--full-index', from, to, '--'])).stdout
}

async function applyPatch(cwd: string, patch: string): Promise<void> {
  const args = ['apply', '--whitespace=nowarn']
  await runGit(cwd, [...args, '--check'], 20_000, { input: patch })
  await runGit(cwd, args, 20_000, { input: patch })
}

export class PersonalWorktrees {
  private readonly directory: string

  constructor(worktreesRoot: string) {
    this.directory = systemPath(path.join(worktreesRoot, 'sessions'))
  }

  private async resolveBaseCommit(source: string, baseBranch?: string): Promise<string> {
    if (!baseBranch) {
      return git(source, 'rev-parse', '--verify', '--end-of-options', 'HEAD^{commit}')
    }
    const trimmed = baseBranch.trim()
    if (
      !trimmed ||
      trimmed.startsWith('-') ||
      trimmed.includes('..') ||
      /[\s\0~^:?*[\]\\]/.test(trimmed) ||
      trimmed.includes('@{')
    ) {
      throw uiError('branch', new Error(message('无效的基础分支名称。', `Invalid base branch "${baseBranch}".`)), baseBranch)
    }
    const candidates =
      trimmed.startsWith('refs/heads/') || trimmed.startsWith('refs/remotes/')
        ? [trimmed]
        : [`refs/heads/${trimmed}`, `refs/remotes/${trimmed}`]
    for (const ref of candidates) {
      try {
        return await git(source, 'rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)
      } catch {
        // Try next candidate ref
      }
    }
    throw uiError('noBranch', new Error(message(`找不到基础分支：${trimmed}`, `Base branch "${trimmed}" was not found.`)), trimmed)
  }

  private async startingSnapshot(source: string, options: PersonalWorktreeOptions) {
    const commit = await this.resolveBaseCommit(source, options.baseBranch)
    const initial = await git(source, 'rev-parse', `${commit}^{tree}`)
    const snapshot = options.copyChanges && !options.baseBranch
      ? await workingTree(source, initial)
      : { tree: initial, excluded: [] }
    return { commit, initial, snapshot }
  }

  async canReuse(item: PersonalWorktree, options: PersonalWorktreeOptions): Promise<boolean> {
    if (!item.startingPoint || item.startingPoint.baseBranch !== options.baseBranch ||
        Boolean(item.startingPoint.copyChanges) !== Boolean(options.copyChanges)) return false

    // An empty chat can still have a changed checkout, or its source branch may have moved.
    const source = await this.validate(item)
    if (item.sourceWorktreeBranch && await git(source, 'symbolic-ref', '--short', 'HEAD') !== item.sourceWorktreeBranch) return false
    const { commit, snapshot } = await this.startingSnapshot(source, options)
    if (snapshot.tree !== item.base || await git(item.root, 'rev-parse', 'HEAD') !== commit ||
        await git(item.root, 'rev-parse', '--verify', baseRef) !== item.base) return false
    const current = await workingTree(item.root, item.base)
    return current.tree === item.base && !current.excluded.length &&
      !(await git(item.root, 'diff', '--cached', '--name-only', 'HEAD', '--'))
  }

  async create(folder: string, options: PersonalWorktreeOptions, parent?: PersonalWorktree, sourceBranch?: string | null): Promise<PersonalWorktree> {
    if (parent) {
      await this.validate(parent)
      if (directory(folder) !== parent.workspacePath) throw uiError('tree', new Error('Invalid parent worktree'))
    }
    const source = await rootOf(folder)
    const sourceWorktreeBranch = parent ? parent.sourceWorktreeBranch : sourceBranch || undefined
    if (!parent && sourceWorktreeBranch && (await git(source, 'symbolic-ref', '--short', 'HEAD')) !== sourceWorktreeBranch) {
      throw uiError('branchChanged', new Error(message('来源工作树已切换分支。', 'The source worktree has switched branches.')))
    }
    const { commit, initial, snapshot } = await this.startingSnapshot(source, options)
    const patch = await patchBetween(source, initial, snapshot.tree)
    const id = randomUUID()
    const branch = `iipark/session-${id.slice(0, 12)}`
    const fixedDir = privateDirectory(this.directory)
    const root = path.join(fixedDir, id)
    const workspacePath = path.join(root, path.relative(source, await realpath(folder)))
    await mkdir(root, { mode: 0o700 })
    await runGit(source, ['worktree', 'add', '--no-track', '-b', branch, root, commit], 30_000, { target: root })
    try {
      if (!verifiedTree(root, source, branch)) throw uiError('tree', new Error('Invalid checkout'))
      if (patch) await applyPatch(root, patch)
      const target = directory(workspacePath)
      if (target !== root && !target.startsWith(root + path.sep)) {
        throw uiError('outsideTree', new Error(message('项目目录位于工作树外。', 'The project is outside its worktree.')))
      }
      // A sibling fork of a variant keeps its original baseline, so its edits
      // can also be reviewed against and applied to the original project.
      const base = parent && !options.baseBranch ? parent.base : snapshot.tree
      await git(root, 'update-ref', baseRef, base)
      const repoRoot = parent?.repoRoot ?? (parent ? await rootOf(parent.sourcePath).catch(() => source) : source)
      const gitCommonDir = parent?.gitCommonDir ?? (await commonDir(source))
      return { root, branch, workspacePath, sourcePath: parent?.sourcePath ?? folder, repoRoot, gitCommonDir, sourceWorktreeBranch,
        startingPoint: parent ? undefined : options, base, skipped: snapshot.excluded }
    } catch (err) {
      // The checkout has never been handed to an agent. Only remove our fresh checkout.
      await runGit(source, ['worktree', 'remove', '--force', root], 20_000, { target: root }).catch(() => undefined)
      await runGit(source, ['branch', '-D', branch]).catch(() => undefined)
      throw err
    }
  }

  private async validate(item: PersonalWorktree) {
    const root = item.root
    if (!personalLocation(path.dirname(this.directory), root, item.branch) ||
        !verifiedTree(root, item.sourcePath, item.branch)) throw uiError('tree', new Error('Invalid worktree origin'))
    const original = await rootOf(item.sourcePath)
    if ((item.repoRoot && item.repoRoot !== original) ||
        (item.gitCommonDir && item.gitCommonDir !== await commonDir(original)) ||
        directory(item.workspacePath) !== path.join(root, path.relative(original, directory(item.sourcePath))) ||
        (await git(root, 'symbolic-ref', '--short', 'HEAD')) !== item.branch) {
      throw uiError('treeChanged', new Error(message('工作树位置或分支已变化，操作已取消。', 'The worktree or branch changed. Action cancelled.')))
    }
    return original
  }

  async compare(item: PersonalWorktree, peer?: PersonalWorktree | 'source'): Promise<PersonalWorktreePreview> {
    const original = await this.validate(item)
    const cwd = item.root
    const baseline = await git(cwd, 'rev-parse', '--verify', baseRef)
    const current = await workingTree(cwd, baseline)
    let before = baseline
    if (peer) {
      if (peer !== 'source' && (await this.validate(peer)) !== original) {
        throw uiError('repo', new Error(message('只能比较同一仓库中的方案。', 'Only worktrees from the same repository can be compared.')))
      }
      const other = peer === 'source'
        ? await workingTree(original, await git(original, 'rev-parse', '--verify', 'HEAD^{tree}'))
        : await workingTree(peer.root, await git(peer.root, 'rev-parse', '--verify', baseRef))
      before = other.tree
      current.excluded.push(...other.excluded)
    }

    const [diff, files, status, ignored, staged, head] = await Promise.all([
      patchBetween(cwd, before, current.tree),
      paths(cwd, 'diff', ...diffFlags, '--name-only', '-z', before, current.tree),
      paths(cwd, 'status', '--porcelain=v1', '-z', '-uall', '--no-renames'),
      paths(cwd, 'ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'),
      paths(cwd, 'diff', '--cached', '--name-only', '-z', 'HEAD', '--'),
      git(cwd, 'rev-parse', 'HEAD')
    ])
    const revision = createHash('sha256')
      .update(JSON.stringify([before, current.tree, head, current.excluded, status, staged, ignored]))
      .digest('hex')
    return {
      revision,
      paths: files,
      diff,
      excluded: [...new Set(current.excluded)],
      dirty: status.map(line => line.slice(3)),
      removalBlocked: Boolean(ignored.length || staged.length || current.excluded.length),
      applied: before !== item.base
    }
  }

  async finish(item: PersonalWorktree, action: 'apply' | 'remove', revision: string): Promise<void> {
    const view = await this.compare(item)
    if (view.revision !== revision) {
      throw uiError('treeChanged', new Error(message('工作树已改变，请刷新后再确认。', 'The worktree changed. Refresh and review it again.')))
    }
    const original = await this.validate(item)
    if (action === 'apply' && view.diff && !view.excluded.length) {
      if (item.root !== item.workspacePath && view.paths.some(file =>
        !path.resolve(item.root, file).startsWith(item.workspacePath + path.sep))) {
        throw uiError('outside', new Error(message('副本还有项目目录外的改动。', 'Changes outside the project cannot be applied.')))
      }
      if (item.sourceWorktreeBranch && (await git(original, 'symbolic-ref', '--short', 'HEAD')) !== item.sourceWorktreeBranch) {
        throw uiError('branchChanged', new Error(message('来源工作树已切换分支，无法合入。', 'The source worktree has switched branches. Apply cancelled.')))
      }
      const from = await git(item.root, 'rev-parse', '--verify', baseRef)
      const next = await workingTree(item.root, from)
      if (next.excluded.length || (await patchBetween(item.root, from, next.tree)) !== view.diff) {
        throw uiError('treeChanged', new Error(message('工作树已改变，请刷新。', 'The worktree changed. Refresh the preview.')))
      }
      await applyPatch(original, view.diff)
      await git(item.root, 'update-ref', baseRef, next.tree, from)
    } else if (action === 'remove' && !view.removalBlocked) {
      await runGit(original, ['worktree', 'remove', ...(view.dirty.length ? ['--force'] : []), item.root], 20_000, { target: item.root })
      await runGit(original, ['branch', '-D', '--', item.branch]).catch(() => undefined)
    } else {
      throw uiError('staged', new Error(message('请先处理跳过的文件或暂存区。', 'Resolve excluded files or staged changes first.')))
    }
  }

  private async listRegisteredWorktrees(
    gitCwd: string
  ): Promise<Array<{ rawPath: string; resolvedPath: string; branch?: string }>> {
    const porcelain = await git(gitCwd, 'worktree', 'list', '--porcelain')
    const entries: Array<{ rawPath: string; resolvedPath: string; branch?: string }> = []
    let current: { rawPath: string; resolvedPath: string; branch?: string } | null = null
    const flush = () => {
      if (current) {
        entries.push(current)
        current = null
      }
    }
    for (const line of porcelain.split('\n')) {
      if (!line.trim()) {
        flush()
        continue
      }
      if (line.startsWith('worktree ')) {
        flush()
        const rawPath = path.resolve(line.slice('worktree '.length).trim())
        const parentReal = await realpath(path.dirname(rawPath)).catch(() => path.dirname(rawPath))
        const fallbackCanonical = path.join(parentReal, path.basename(rawPath))
        const resolvedPath = await realpath(rawPath).catch(() => fallbackCanonical)
        current = { rawPath, resolvedPath }
      } else if (current && line.startsWith('branch ')) {
        current.branch = line.slice('branch '.length).trim()
      }
    }
    flush()
    return entries
  }

  private async verifyDiscardTarget(
    candidateCwd: string,
    item: PersonalWorktree,
    expectedCanonicalRoot: string,
    rootExists: boolean
  ): Promise<{ gitCwd: string; gitCommonDir: string; registeredPath: string | null; alreadyCleared: boolean } | null> {
    const branchName = item.branch?.trim() ?? ''
    const expectedBase = item.base?.trim() ?? ''
    if (!branchName || !expectedBase) return null

    let candidateCommon: string
    try {
      candidateCommon = await commonDir(candidateCwd)
    } catch {
      return null
    }
    if (item.gitCommonDir?.trim()) {
      const expectedCommon = await realpath(item.gitCommonDir.trim()).catch(() =>
        path.resolve(item.gitCommonDir!.trim())
      )
      if (candidateCommon !== expectedCommon) {
        return null
      }
    }

    let entries: Array<{ rawPath: string; resolvedPath: string; branch?: string }>
    try {
      entries = await this.listRegisteredWorktrees(candidateCwd)
    } catch {
      return null
    }
    const matchedEntry = entries.find((entry) => entry.resolvedPath === expectedCanonicalRoot)

    if (rootExists || matchedEntry) {
      // Both the live real directory inside managed `sessions/` AND Git worktree registration
      // must exist, resolve to the exact same canonical path, and strictly match repository
      // identity, full named branch ref (rejecting detached HEAD), and per-worktree baseRef.
      if (!rootExists || !matchedEntry) return null
      const expectedBranchRef = `refs/heads/${branchName}`
      if (matchedEntry.branch !== expectedBranchRef) return null
      try {
        const regInfo = await lstat(matchedEntry.rawPath)
        if (regInfo.isSymbolicLink() || !regInfo.isDirectory()) return null
        if ((await realpath(matchedEntry.rawPath)) !== expectedCanonicalRoot) return null
        if ((await rootOf(expectedCanonicalRoot)) !== expectedCanonicalRoot) return null
        if ((await commonDir(expectedCanonicalRoot)) !== candidateCommon) return null
        if ((await git(expectedCanonicalRoot, 'symbolic-ref', 'HEAD')) !== expectedBranchRef) return null
        if ((await git(expectedCanonicalRoot, 'rev-parse', '--verify', baseRef)) !== expectedBase) return null
      } catch {
        return null
      }
      return {
        gitCwd: candidateCwd,
        gitCommonDir: candidateCommon,
        registeredPath: expectedCanonicalRoot,
        alreadyCleared: false
      }
    }

    // Both directory and worktree registration are absent.
    // Confirm this is still the original repository (never an empty replacement), and NEVER
    // delete a branch by name alone once directory + registration are gone.
    try {
      const objType = await git(candidateCwd, 'cat-file', '-t', expectedBase)
      if (objType.trim() !== 'tree') return null
      const existingBranch = await git(candidateCwd, 'branch', '--list', '--', branchName)
      if (existingBranch.trim()) return null
    } catch {
      return null
    }

    return {
      gitCwd: candidateCwd,
      gitCommonDir: candidateCommon,
      registeredPath: null,
      alreadyCleared: true
    }
  }

  private async resolveVerifiedDiscardTarget(
    item: PersonalWorktree,
    expectedCanonicalRoot: string,
    rootExists: boolean
  ): Promise<{ gitCwd: string; gitCommonDir: string; registeredPath: string | null; alreadyCleared: boolean } | null> {
    const candidateCwds: string[] = []
    const pushUnique = (cwd?: string | null) => {
      if (!cwd?.trim()) return
      const resolved = path.resolve(cwd.trim())
      if (!candidateCwds.includes(resolved)) candidateCwds.push(resolved)
    }
    pushUnique(item.repoRoot)
    const sourceRoot = await rootOf(item.sourcePath).catch(() => null)
    pushUnique(sourceRoot)
    if (rootExists) {
      const wtCommon = await commonDir(expectedCanonicalRoot).catch(() => null)
      if (wtCommon) {
        pushUnique(path.basename(wtCommon) === '.git' ? path.dirname(wtCommon) : wtCommon)
      }
    }
    if (item.gitCommonDir?.trim()) {
      const recordedCommon = path.resolve(item.gitCommonDir.trim())
      pushUnique(path.basename(recordedCommon) === '.git' ? path.dirname(recordedCommon) : recordedCommon)
    }

    for (const candidate of candidateCwds) {
      const verified = await this.verifyDiscardTarget(
        candidate,
        item,
        expectedCanonicalRoot,
        rootExists
      )
      if (verified) return verified
    }
    return null
  }

  /**
   * Removes a freshly allocated personal worktree that was aborted before publishing any session.
   * Strictly verifies that the target is a real directory (never a symlink) inside managed `sessions/`,
   * that Git's registered worktree path resolves to that exact canonical path, and that repository
   * identity (`gitCommonDir`), full named branch ref (rejecting detached HEAD), and per-worktree
   * `refs/worktree/iipark-base` all match before touching any directory or branch.
   * Never runs repository-wide `git worktree prune`, and never deletes a branch by name alone once
   * directory + registration are already absent.
   * Throws with retryable diagnostics if ownership cannot be verified or any post-condition fails.
   */
  async discardUnpublished(item: PersonalWorktree): Promise<void> {
    const ownershipError = (): Error => {
      const detail = `Unable to verify Git repository ownership for unpublished worktree (root=${item.root}, branch=${item.branch}, repoRoot=${item.repoRoot ?? ''}, gitCommonDir=${item.gitCommonDir ?? ''}, sourcePath=${item.sourcePath})`
      console.error('[iipark-worktrees]', detail)
      return new Error(detail)
    }

    const fixedDir = path.resolve(this.directory)
    const fixedRoot = path.resolve(item.root)
    const leafName = path.basename(fixedRoot)
    if (!leafName || leafName === '.' || leafName === '..' || path.dirname(fixedRoot) !== fixedDir) {
      throw ownershipError()
    }

    // Never recompute the managed boundary by following a redirected `sessions/` (or ancestor) symlink:
    // pin strictly to the creation-time canonical `fixedDir` and `fixedRoot`.
    const dirInfo = await lstat(fixedDir).catch((err: NodeJS.ErrnoException) =>
      err.code === 'ENOENT' ? null : err
    )
    if (dirInfo instanceof Error) {
      throw ownershipError()
    }
    if (dirInfo !== null) {
      if (dirInfo.isSymbolicLink() || !dirInfo.isDirectory()) {
        throw ownershipError()
      }
      const currentRealDir = await realpath(fixedDir).catch(() => null)
      if (currentRealDir !== fixedDir) {
        throw ownershipError()
      }
    }

    const rootInfo = await lstat(fixedRoot).catch((err: NodeJS.ErrnoException) =>
      err.code === 'ENOENT' ? null : err
    )
    if (rootInfo instanceof Error || (rootInfo !== null && (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()))) {
      throw ownershipError()
    }
    const rootExists = rootInfo !== null
    if (rootExists) {
      // The selected subdirectory can move before publication. Validate the
      // original Git root recorded at checkout, then verify its registration below.
      if (!personalLocation(path.dirname(this.directory), fixedRoot, item.branch) ||
          !verifiedTree(fixedRoot, item.repoRoot ?? item.sourcePath, item.branch)) throw ownershipError()
      const resolvedRoot = await realpath(fixedRoot).catch(() => null)
      if (resolvedRoot !== fixedRoot) {
        throw ownershipError()
      }
    }

    const verified = await this.resolveVerifiedDiscardTarget(item, fixedRoot, rootExists)
    if (!verified) {
      throw ownershipError()
    }

    if (verified.alreadyCleared) {
      return
    }

    const { gitCwd, gitCommonDir, registeredPath } = verified
    const errors: string[] = []
    let worktreeRemoved = false
    if (registeredPath) {
      try {
        await runGit(gitCwd, ['worktree', 'remove', '--force', registeredPath], 20_000, { target: registeredPath })
        worktreeRemoved = true
      } catch (err) {
        errors.push(`worktree remove: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    if (worktreeRemoved && item.branch?.trim()) {
      const existingBranch = await git(gitCwd, 'branch', '--list', '--', item.branch).catch((err) => {
        errors.push(`branch --list: ${err instanceof Error ? err.message : String(err)}`)
        return item.branch
      })
      if (existingBranch.trim()) {
        try {
          await runGit(gitCwd, ['branch', '-D', item.branch])
        } catch (err) {
          errors.push(`branch -D: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
    }

    // Verify all three invariants on the verified original repository:
    // directory removed, Git worktree registration removed, and temporary branch deleted.
    const remainingIssues: string[] = []
    const remainingInfo = await lstat(fixedRoot).catch((err: NodeJS.ErrnoException) =>
      err.code === 'ENOENT' ? null : err
    )
    if (remainingInfo !== null) {
      remainingIssues.push(`directory still exists: ${item.root}`)
    }
    try {
      const entries = await this.listRegisteredWorktrees(gitCwd)
      if (entries.some((entry) => entry.resolvedPath === fixedRoot || entry.rawPath === fixedRoot)) {
        remainingIssues.push(`worktree registration still listed: ${item.root}`)
      }
    } catch (err) {
      remainingIssues.push(`verify worktree list: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (item.branch?.trim()) {
      try {
        const remainingBranch = await git(gitCwd, 'branch', '--list', '--', item.branch)
        if (remainingBranch.trim()) {
          remainingIssues.push(`branch still exists: ${item.branch}`)
        }
      } catch (err) {
        remainingIssues.push(`verify branch list: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    if (remainingIssues.length > 0) {
      const summary = [
        `Incomplete cleanup for unpublished personal worktree (repoRoot=${gitCwd}, gitCommonDir=${gitCommonDir}, root=${item.root}, branch=${item.branch})`,
        `remaining=[${remainingIssues.join('; ')}]`,
        errors.length ? `errors=[${errors.join('; ')}]` : ''
      ]
        .filter(Boolean)
        .join(' ')
      console.error('[iipark-worktrees]', summary)
      throw new Error(summary)
    }
  }
}
