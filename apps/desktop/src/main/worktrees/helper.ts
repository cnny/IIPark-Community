import { uiError } from '../ui-error.js'
import { profileDirectory } from '../edition.js'
import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { resolveWorktreeOrigin, stableDirectory } from '../agents/project-mount-guard.js'

const execute = promisify(execFile)
const invalid = () => uiError('unsafeGit', new Error('Unsafe Git directory or configuration'))
export const legacyRoot = () => path.join(homedir(), profileDirectory, 'worktrees')

export function directory(dir: string): string {
  const actual = stableDirectory(dir)
  if (!actual) throw invalid()
  return actual
}

// Check each existing ancestor before creating anything through it.
export function privateDirectory(dir: string): string {
  if (!lstatSync(dir, { throwIfNoEntry: false })) {
    privateDirectory(path.dirname(dir))
    try { mkdirSync(dir, { mode: 0o700 }) } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
  return directory(dir)
}

export function regular(file: string): boolean {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (!stat.isFile() || stat.nlink !== 1 || realpathSync.native(file) !== file) throw invalid()
  return true
}

// Inspect metadata before spawning Git, including the reverse registration
// and commondir pointer. A .git file alone cannot authorize a second directory.
export function repository(cwd: string) {
  let root = directory(cwd)
  while (!lstatSync(path.join(root, '.git'), { throwIfNoEntry: false })) {
    if (root === path.dirname(root)) return null
    root = path.dirname(root)
  }
  const marker = path.join(root, '.git')
  let gitDir = marker
  let common = marker
  if (!lstatSync(marker).isDirectory()) {
    if (!regular(marker)) throw invalid()
    const pointer = /^gitdir: (.+)$/.exec(readFileSync(marker, 'utf8').trim())
    if (!pointer) throw invalid()
    gitDir = directory(path.resolve(root, pointer[1]))
    common = path.dirname(path.dirname(gitDir))
    if (path.basename(common) !== '.git' || path.basename(path.dirname(gitDir)) !== 'worktrees' ||
        !regular(path.join(gitDir, 'gitdir')) || !regular(path.join(gitDir, 'commondir')) ||
        path.resolve(gitDir, readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim()) !== common ||
        !resolveWorktreeOrigin(root)) throw invalid()
  } else if (lstatSync(path.join(marker, 'commondir'), { throwIfNoEntry: false })) throw invalid()
  for (const name of ['objects', 'objects/info', 'refs', 'worktrees', 'info', 'logs']) {
    const folder = path.join(common, name)
    if (lstatSync(folder, { throwIfNoEntry: false })) directory(folder)
  }
  if (regular(path.join(common, 'objects/info/alternates'))) throw invalid()
  const configs = [path.join(common, 'config'), path.join(gitDir, 'config.worktree')].filter(regular)
  return { root, common, gitDir, configs }
}

export function verifiedTree(root: string, source: string, branch?: string | null): boolean {
  try {
    const repo = repository(root)
    const original = repository(source)
    if (!repo || !original || repo.root !== root || repo.gitDir === repo.common ||
        repo.common !== original.common || original.root === root) return false
    const head = path.join(repo.gitDir, 'HEAD')
    return !!branch && regular(head) && readFileSync(head, 'utf8').trim() === 'ref: refs/heads/' + branch
  } catch { return false }
}

export function personalLocation(trees: string, root: string, branch: string): boolean {
  const id = path.basename(root)
  return [trees, legacyRoot()].some(base => path.dirname(root) === path.join(base, 'sessions')) &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id) &&
    branch === 'iipark/session-' + id.slice(0, 12)
}

// Synchronous guard for session restoration. The caller supplies the live
// project's folder, never the source path from serialized session metadata.
export function verifiedLegacyTree(trees: string, root: string, folder: string, projectId: string,
  branch: string | null | undefined, personal = false): boolean {
  try {
    if (!projectId || !branch || path.dirname(path.dirname(root)) !== legacyRoot() ||
        !verifiedTree(root, folder, branch)) return false
    if (personal) return personalLocation(trees, root, branch)
    const file = path.join(path.dirname(trees), 'worktree-registry.json')
    if (!regular(file)) return false
    const entries = JSON.parse(readFileSync(file, 'utf8'))
    return Array.isArray(entries) && entries.some(entry => entry?.projectId === projectId &&
      entry.key === entry.requirementId + '::' + projectId && entry.projectFolderPath === folder &&
      entry.worktreePath === root && entry.branch === branch && branch === 'iipark/' + path.basename(root))
  } catch { return false }
}

export function helperTemp() {
  const root = process.platform === 'win32' ? tmpdir() : process.platform === 'darwin' ? '/private/tmp' : '/tmp'
  return mkdtemp(path.join(root, 'prism-git-'))
}

interface Options {
  input?: string | Buffer
  index?: string
  literal?: boolean
  allowExitOne?: boolean
  gh?: boolean
  setup?: string
  target?: string
}

export async function runGit(cwd: string, args: string[], timeout = 20_000, options: Options = {}) {
  cwd = directory(cwd)
  const repo = repository(cwd)
  if (!repo) throw invalid()
  const home = await helperTemp()
  try {
    const windows = process.platform === 'win32'
    const git = windows ? 'C:\\Program Files\\Git\\cmd\\git.exe' :
      process.platform === 'darwin' && existsSync('/Library/Developer/CommandLineTools/usr/bin/git')
        ? '/Library/Developer/CommandLineTools/usr/bin/git' : '/usr/bin/git'
    const empty = windows ? 'NUL' : '/dev/null'
    const env: NodeJS.ProcessEnv = {
      PATH: windows ? path.dirname(git) + ';C:\\Windows\\System32' : '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',
      HOME: home, USERPROFILE: home, TMPDIR: home, TEMP: home, TMP: home, NODE_V8_COVERAGE: '',
      XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home, GH_CONFIG_DIR: home,
      GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: empty, GIT_ATTR_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1',
      GIT_ALLOW_PROTOCOL: args[0] === 'push' ? 'https' : '',
      GIT_CEILING_DIRECTORIES: path.dirname(repo.root),
      ...(options.literal ? { GIT_LITERAL_PATHSPECS: '1' } : {}),
      ...(options.index ? { GIT_INDEX_FILE: options.index } : {})
    }
    // Parse only key names, outside the repository, without following includes.
    for (const file of repo.configs) {
      const inspect = ['config', '--file', file, '--no-includes', '--name-only', '-z', '--list']
      const keys = await execute(git, inspect, { cwd: home, env, timeout })
        .catch(() => { throw invalid() })
      if (keys.stdout.split('\0').some(key =>
        /^(include(if)?\.|filter\.|diff\..*\.(command|textconv)$|core\.(worktree|alternaterefscommand|sshcommand)|diff\.external|log\.showsignature|interactive\.difffilter|remote\..*\.(uploadpack|receivepack|vcs|promisor)|http\.|url\.|gpg\.|credential\.|extensions\.partialclone)/i.test(key))) throw invalid()
    }
    const defaults = ['core.hooksPath=' + empty, 'core.fsmonitor=false', 'core.excludesFile=' + empty,
      'core.attributesFile=' + empty, 'credential.helper=', 'commit.gpgSign=false', 'submodule.recurse=false',
      'diff.ignoreSubmodules=all', 'gc.auto=0', 'maintenance.auto=false', 'core.untrackedCache=false']
    let command = git
    let argv = [...defaults.flatMap(value => ['-c', value]), ...args]
    if (options.target) directory(options.target)
    if (options.index) directory(path.dirname(options.index))
    if (options.setup) {
      if (process.platform !== 'darwin') throw uiError('treeMac', new Error('Worktree setup commands are only supported on macOS'))
      command = '/bin/sh'
      argv = ['-c', options.setup]
    } else if (options.gh) {
      command = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'].find(file => existsSync(file)) ?? '/usr/bin/gh'
      argv = args
    }
    const child = execute(command, argv, { cwd, env, timeout, maxBuffer: 32 * 1024 * 1024 })
    child.child.stdin?.on('error', () => {})
    child.child.stdin?.end(options.input)
    return await child.catch(err => {
      if (options.allowExitOne && err.code === 1) return { stdout: String(err.stdout), stderr: '' }
      const detail = err.stderr?.trim()
      if (!detail) throw uiError('gitFailed', new Error('Git helper failed'))
      throw new Error(detail.replace(/(https?:\/\/)[^\s/]+@/gi, '$1'))
    })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
