import { uiError } from '../ui-error.js'
import { profileDirectory } from '../edition.js'
import { execFile } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { resolveWorktreeOrigin, stableDirectory } from '../agents/project-mount-guard.js'

const execute = promisify(execFile)
const invalid = () => uiError('unsafeGit', new Error('Unsafe Git directory or configuration'))
export const legacyRoot = () => path.join(homedir(), profileDirectory, 'worktrees')

const MAX_VERIFIED_CONFIG_CACHE = 256

interface VerifiedConfigStat {
  mtimeNs: bigint
  ctimeNs: bigint
  size: bigint
  ino: bigint
  dev: bigint
}

const verifiedConfigCache = new Map<string, VerifiedConfigStat>()
const inFlightConfigInspections = new Map<string, Promise<void>>()

let cachedGitBinary: string | null = null
let cachedGhBinary: string | null = null
let sharedGitDirs: { home: string; tmp: string } | null = null
let exitCleanupRegistered = false

function tempBaseDir(): string {
  return process.platform === 'win32' ? tmpdir() : process.platform === 'darwin' ? '/private/tmp' : '/tmp'
}

function getSharedGitDirs(): { home: string; tmp: string } {
  if (sharedGitDirs && existsSync(sharedGitDirs.home) && existsSync(sharedGitDirs.tmp)) {
    return sharedGitDirs
  }
  const base = tempBaseDir()
  const home = mkdtempSync(path.join(base, 'prism-git-home-'))
  const tmp = mkdtempSync(path.join(base, 'prism-git-tmp-'))
  if (process.platform !== 'win32') {
    try {
      chmodSync(home, 0o500)
      chmodSync(tmp, 0o700)
    } catch {
      // Best-effort hardening.
    }
  }
  sharedGitDirs = { home, tmp }
  if (!exitCleanupRegistered) {
    exitCleanupRegistered = true
    process.once('exit', () => {
      if (!sharedGitDirs) return
      const { home: h, tmp: t } = sharedGitDirs
      sharedGitDirs = null
      if (process.platform !== 'win32') {
        try { chmodSync(h, 0o700) } catch { /* ignore */ }
      }
      try { rmSync(h, { recursive: true, force: true }) } catch { /* ignore */ }
      try { rmSync(t, { recursive: true, force: true }) } catch { /* ignore */ }
    })
  }
  return sharedGitDirs
}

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
  return mkdtemp(path.join(tempBaseDir(), 'prism-git-'))
}

// Block dangerous repository-local Git config keys while allowing safe repo format
// extensions (`worktreeConfig`, `objectFormat`, `refStorage`, `relativeWorktrees`) and
// keys unconditionally neutralized by `runGit()`'s `-c`/env overrides (`core.editor`,
// `core.pager`, `alias.*`, `difftool.*`, `mergetool.*`, `submodule.recurse`).
export const DANGEROUS_GIT_CONFIG_KEY_RE =
  /^(?:include(?:if)?\.|filter\.|diff\..*\.(?:command|textconv)$|diff\.external$|merge\..*\.driver$|core\.(?:worktree|alternaterefscommand|sshcommand|askpass|gitproxy)$|sequence\.editor$|log\.showsignature$|interactive\.difffilter$|remote\..*\.(?:uploadpack|receivepack|vcs|promisor|proxy)$|http\.|url\.|protocol\.|gpg\.|credential\.|submodule\..*\.update$|extensions\.(?!(?:worktreeconfig|objectformat|refstorage|relativeworktrees)$))/i

export function isDangerousGitConfigKey(key: string): boolean {
  return DANGEROUS_GIT_CONFIG_KEY_RE.test(key.trim())
}

interface Options {
  input?: string | Buffer
  index?: string
  literal?: boolean
  allowExitOne?: boolean
  gh?: boolean
  target?: string
}

function buildHardenedGitEnv(
  git: string,
  home: string,
  empty: string,
  repoRoot: string,
  options: { allowPushHttps?: boolean; literal?: boolean; index?: string; tmpDir?: string } = {}
): NodeJS.ProcessEnv {
  const windows = process.platform === 'win32'
  const scratch = options.tmpDir ?? home
  return {
    PATH: windows ? path.dirname(git) + ';C:\\Windows\\System32' : '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin',
    HOME: home, USERPROFILE: home, TMPDIR: scratch, TEMP: scratch, TMP: scratch, NODE_V8_COVERAGE: '',
    XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, XDG_DATA_HOME: home, GH_CONFIG_DIR: home,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: empty, GIT_ATTR_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1',
    GIT_ASKPASS: '', SSH_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never',
    GIT_SSH: '', GIT_SSH_COMMAND: '', GIT_PROXY_COMMAND: '',
    GIT_EDITOR: 'false', GIT_SEQUENCE_EDITOR: 'false', GIT_PAGER: 'cat',
    PAGER: 'cat', EDITOR: 'false', VISUAL: 'false',
    GIT_ALLOW_PROTOCOL: options.allowPushHttps ? 'https' : '',
    GIT_CEILING_DIRECTORIES: path.dirname(repoRoot),
    ...(options.literal ? { GIT_LITERAL_PATHSPECS: '1' } : {}),
    ...(options.index ? { GIT_INDEX_FILE: options.index } : {})
  }
}

function resolveGitBinary(): string {
  if (cachedGitBinary) return cachedGitBinary
  if (process.platform === 'win32') {
    cachedGitBinary = 'C:\\Program Files\\Git\\cmd\\git.exe'
  } else if (process.platform === 'darwin' && existsSync('/Library/Developer/CommandLineTools/usr/bin/git')) {
    cachedGitBinary = '/Library/Developer/CommandLineTools/usr/bin/git'
  } else {
    cachedGitBinary = '/usr/bin/git'
  }
  return cachedGitBinary
}

function resolveGhBinary(): string {
  if (cachedGhBinary) return cachedGhBinary
  cachedGhBinary = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'].find(file => existsSync(file)) ?? '/usr/bin/gh'
  return cachedGhBinary
}

function statConfigSignature(file: string): VerifiedConfigStat | null {
  try {
    const info = lstatSync(file, { bigint: true })
    if (!info.isFile() || info.nlink !== 1n) return null
    return {
      mtimeNs: info.mtimeNs,
      ctimeNs: info.ctimeNs,
      size: info.size,
      ino: info.ino,
      dev: info.dev
    }
  } catch {
    return null
  }
}

function matchesConfigStat(a: VerifiedConfigStat, b: VerifiedConfigStat): boolean {
  return a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs && a.size === b.size && a.ino === b.ino && a.dev === b.dev
}

function cacheVerifiedConfig(file: string, stat: VerifiedConfigStat): void {
  if (verifiedConfigCache.has(file)) {
    verifiedConfigCache.delete(file)
  } else if (verifiedConfigCache.size >= MAX_VERIFIED_CONFIG_CACHE) {
    const oldest = verifiedConfigCache.keys().next().value
    if (oldest !== undefined) verifiedConfigCache.delete(oldest)
  }
  verifiedConfigCache.set(file, stat)
}

async function inspectRepoConfigs(
  git: string,
  configs: readonly string[],
  home: string,
  env: NodeJS.ProcessEnv,
  timeout: number
): Promise<void> {
  // Parse only key names, outside the repository, without following includes.
  // Cache verified safe configs keyed by exact (path, mtimeNs, ctimeNs, size, ino, dev)
  // and coalesce concurrent inspections of the same stat snapshot.
  for (const file of configs) {
    const sig = statConfigSignature(file)
    if (!sig) throw invalid()
    const cached = verifiedConfigCache.get(file)
    if (cached && matchesConfigStat(cached, sig)) {
      continue
    }
    const flightKey = `${file}\0${sig.dev}:${sig.ino}:${sig.size}:${sig.mtimeNs}:${sig.ctimeNs}`
    let pending = inFlightConfigInspections.get(flightKey)
    if (!pending) {
      pending = (async () => {
        const inspect = ['config', '--file', file, '--no-includes', '--name-only', '-z', '--list']
        const keys = await execute(git, inspect, { cwd: home, env, timeout })
          .catch(() => { throw invalid() })
        if (keys.stdout.split('\0').some(key => key && isDangerousGitConfigKey(key))) {
          verifiedConfigCache.delete(file)
          throw invalid()
        }
        // Re-check stat after inspection so a mid-flight modification is never cached as clean.
        const after = statConfigSignature(file)
        if (after && matchesConfigStat(after, sig)) {
          cacheVerifiedConfig(file, sig)
        }
      })().finally(() => {
        if (inFlightConfigInspections.get(flightKey) === pending) {
          inFlightConfigInspections.delete(flightKey)
        }
      })
      inFlightConfigInspections.set(flightKey, pending)
    }
    await pending
  }
}

export async function runGit(cwd: string, args: string[], timeout = 20_000, options: Options = {}) {
  cwd = directory(cwd)
  const repo = repository(cwd)
  if (!repo) throw invalid()
  const isolatedTemp = options.gh ? await helperTemp() : null
  const dirs = isolatedTemp ? { home: isolatedTemp, tmp: isolatedTemp } : getSharedGitDirs()
  try {
    const windows = process.platform === 'win32'
    const git = resolveGitBinary()
    const empty = windows ? 'NUL' : '/dev/null'
    const env = buildHardenedGitEnv(git, dirs.home, empty, repo.root, {
      allowPushHttps: args[0] === 'push',
      literal: options.literal,
      index: options.index,
      tmpDir: dirs.tmp
    })
    await inspectRepoConfigs(git, repo.configs, dirs.home, env, timeout)
    // SECURITY INVARIANT: `core.fsmonitor=false` MUST remain strictly enabled
    // to block untrusted-repository RCE via fsmonitor helper execution.
    // `core.untrackedCache` is a pure in-index mtime cache with no command
    // execution, so we allow Git to honor existing index caches cleanly.
    const defaults = [
      'core.hooksPath=' + empty,
      'core.fsmonitor=false',
      'core.excludesFile=' + empty,
      'core.attributesFile=' + empty,
      'core.askPass=',
      'core.pager=cat',
      'core.editor=false',
      'core.gitProxy=',
      'core.sshCommand=false',
      'sequence.editor=false',
      'credential.helper=',
      'commit.gpgSign=false',
      'submodule.recurse=false',
      'diff.ignoreSubmodules=all',
      'gc.auto=0',
      'maintenance.auto=false'
    ]
    let command = git
    let argv = [...defaults.flatMap(value => ['-c', value]), ...args]
    if (options.target) directory(options.target)
    if (options.index) directory(path.dirname(options.index))
    if (options.gh) {
      command = resolveGhBinary()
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
    if (isolatedTemp) {
      await rm(isolatedTemp, { recursive: true, force: true })
    }
  }
}

/**
 * Runs a user-approved worktree setup command strictly outside `runGit()`.
 * Callers MUST verify explicit user trust keyed by `(projectId, sha256(setupCommand))`
 * before invoking this runner.
 */
export async function runWorktreeSetupCommand(
  cwd: string,
  setupCommand: string,
  timeout = 120_000
): Promise<{ stdout: string; stderr: string }> {
  if (process.platform !== 'darwin') {
    throw uiError('treeMac', new Error('Worktree setup commands are only supported on macOS'))
  }
  const trimmed = setupCommand.trim()
  if (!trimmed) throw new Error('Setup command is empty')
  cwd = directory(cwd)
  const repo = repository(cwd)
  if (!repo) throw invalid()
  const home = await helperTemp()
  try {
    const git = resolveGitBinary()
    const env = buildHardenedGitEnv(git, home, '/dev/null', repo.root)
    await inspectRepoConfigs(git, repo.configs, home, env, Math.min(timeout, 20_000))
    const child = execute('/bin/sh', ['-c', trimmed], { cwd, env, timeout, maxBuffer: 32 * 1024 * 1024 })
    child.child.stdin?.on('error', () => {})
    child.child.stdin?.end()
    return await child.catch(err => {
      const detail = err.stderr?.trim()
      if (!detail) throw uiError('gitFailed', new Error('Worktree setup command failed'))
      throw new Error(detail.replace(/(https?:\/\/)[^\s/]+@/gi, '$1'))
    })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
}
