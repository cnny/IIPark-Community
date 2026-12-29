import { uiText, uiError, manualReason } from '../ui-error.js'
import type { MainNotice } from '../../shared/messages/main.js'
import type { BuiltinAgentKind } from '@iipark/protocol'
import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { AGENT_BINARIES } from '../../shared/agents.js'
import type { AgentKind, SetProviderEnabledResult } from '../../shared/types.js'

type Recipe = { npm: string } | { script: string } | { uv: string }

// Never interpret renderer settings, ACP commands or the UI's manual shell snippets.
const recipes: Record<BuiltinAgentKind, Recipe> = {
  codex: { npm: '@openai/codex' },
  claude: { npm: '@agentclientprotocol/claude-agent-acp' },
  workbuddy: { npm: '@tencent-ai/codebuddy-code' },
  qoder: { npm: '@qoder-ai/qodercli' },
  opencode: { npm: '@opencode/cli' },
  copilot: { npm: '@github/copilot' },
  // Avoid the interactive bootstrapper's system dependencies and shell setup.
  hermes: { uv: 'git+https://github.com/NousResearch/hermes-agent.git' },
  antigravity: { script: 'https://antigravity.google/cli/install.sh' },
  cursor: { script: 'https://cursor.com/install' },
  kimi: { script: 'https://code.kimi.com/kimi-code/install.sh' },
  kiro: { script: 'https://cli.kiro.dev/install' }
}

function builtin(kind: AgentKind): kind is BuiltinAgentKind {
  return Object.hasOwn(recipes, kind)
}

export type CliDependency = { missing: string; source: string }
type Plan = NonNullable<SetProviderEnabledResult['installPlan']> & { dependency?: CliDependency }

// Pin the official Node SHASUMS256.txt and Astral release asset digests.
// Only these archives may be extracted into the private installation.
const nodeVersion = 'v24.24.0'
const uvVersion = '0.14.0'
const archives: Record<string, { node: string; uv: string; uvTarget: string }> = {
  'darwin-arm64': {
    node: 'a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14',
    uv: '9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1', uvTarget: 'aarch64-apple-darwin'
  },
  'darwin-x64': {
    node: '584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272',
    uv: '07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45', uvTarget: 'x86_64-apple-darwin'
  },
  'linux-arm64': {
    node: 'b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8',
    uv: '8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef', uvTarget: 'aarch64-unknown-linux-gnu'
  },
  'linux-x64': {
    node: 'dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937',
    uv: '5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9', uvTarget: 'x86_64-unknown-linux-gnu'
  }
}

function dependencyArchive(recipe: Recipe) {
  const target = process.platform + '-' + process.arch
  const archive = archives[target]
  if (!archive) return
  if ('npm' in recipe) return {
    source: 'Node.js ' + nodeVersion + ' + npm (nodejs.org)',
    url: `https://nodejs.org/dist/${nodeVersion}/node-${nodeVersion}-${target}.tar.gz`,
    sha256: archive.node, bin: 'bin'
  }
  if ('uv' in recipe) return {
    source: 'uv ' + uvVersion + ' (github.com/astral-sh/uv)',
    url: `https://github.com/astral-sh/uv/releases/download/${uvVersion}/uv-${archive.uvTarget}.tar.gz`,
    sha256: archive.uv, bin: ''
  }
}

export function getCliInstallPlan(kind: AgentKind, dataDir: string): Plan {
  if (!builtin(kind)) return { source: 'ACP', target: '', ...manualReason('manualAcp') }
  const recipe = recipes[kind]
  const source = 'npm' in recipe ? 'npm ' + recipe.npm : 'uv' in recipe ? 'uv ' + recipe.uv : recipe.script
  const target = path.resolve(dataDir, 'managed-tools', kind)
  if (process.platform !== 'darwin' && process.platform !== 'linux') {
    return { source, target, ...manualReason(process.platform === 'win32' ? 'manualWindows' : 'manualPlatform', AGENT_BINARIES[kind]) }
  }
  try { fs.accessSync(sandboxTool, fs.constants.X_OK) } catch {
    return { source, target, ...manualReason('manualSandbox', sandboxTool) }
  }
  const missing = missingTools('npm' in recipe ? ['node', 'npm'] : 'uv' in recipe ? ['uv', 'git'] : ['/usr/bin/curl', '/bin/bash'])
  if (!missing.length) return { source, target }
  const archive = dependencyArchive(recipe)
  if (!archive || missing.includes('git')) return { source, target, ...manualReason('cliDeps', missing.join(', ')) }
  const required = missingTools(['/usr/bin/curl', '/usr/bin/tar'])
  if (required.length) return { source, target, ...manualReason('cliDeps', required.join(', ')) }
  return { source, target, dependency: { missing: missing.join(', '), source: archive.source } }
}

class InstallError extends Error {}

function installError(key: MainNotice, detail?: string) {
  return uiError(key, new InstallError(uiText(key, detail)), detail)
}
const unsafe = () => installError('cliPath')

// Resolve the trusted application data parent (e.g. /var on macOS), never
// follow links at the data root itself or in the installer-owned hierarchy.
function directory(kind: BuiltinAgentKind, dataDir: string, create: boolean): string {
  if (!path.isAbsolute(dataDir) || !fs.lstatSync(path.resolve(dataDir)).isDirectory()) throw unsafe()
  let root = fs.realpathSync(dataDir)
  if (root === path.parse(root).root || root === os.homedir()) throw unsafe()
  for (const segment of ['managed-tools', kind]) {
    root = path.join(root, segment)
    if (create && !fs.existsSync(root)) fs.mkdirSync(root, { mode: 0o700 })
    const stat = fs.lstatSync(root)
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o022)) throw unsafe()
  }
  return root
}

function checkExecutable(root: string, file: string) {
  const resolved = fs.realpathSync(file)
  if (!resolved.startsWith(root + path.sep)) throw unsafe()
  const stat = fs.lstatSync(resolved)
  if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.() || (stat.mode & 0o022)) throw unsafe()
  fs.accessSync(resolved, fs.constants.X_OK)
}

// The same standalone installers run under a user's home or an isolated park home.
export function standaloneBinDirectories(kind: AgentKind, home: string): string[] {
  if (!builtin(kind) || 'npm' in recipes[kind]) return []
  const dirs = ['bin']
  if (kind === 'antigravity') dirs.push('.antigravity/bin', '.agy/bin')
  if (kind === 'kimi') dirs.push('.kimi-code/bin', '.kimi/bin')
  if (kind === 'kiro') dirs.push('.kiro/bin')
  return dirs.map(dir => path.join(home, dir))
}

function artifact(kind: BuiltinAgentKind, root: string, createLauncher = false): string | null {
  const stage = fs.lstatSync(root)
  if (!stage.isDirectory() || stage.uid !== process.getuid?.() || (stage.mode & 0o022) || fs.realpathSync(root) !== root) throw unsafe()
  const names = [AGENT_BINARIES[kind]]
  if (kind === 'qoder') names.push('qodercli')
  if (kind === 'cursor') names.push('agent')
  const bins = 'npm' in recipes[kind] ? ['prefix/bin'] : ['home/.local/bin', ...standaloneBinDirectories(kind, 'home')]
  for (const bin of bins) {
    for (const name of names) {
      const file = path.join(root, bin, name)
      if (!fs.existsSync(file)) continue
      // npm and official installers use symlinks; the resolved entry must
      // belong to this exact install, never another account or system CLI.
      checkExecutable(root, file)
      // Keep the private Node on PATH for the isolated probe, login and every
      // subsequent launch, without changing any account or system settings.
      const node = path.join(root, 'runtime/bin/node')
      if ('npm' in recipes[kind] && (createLauncher || fs.existsSync(path.join(root, 'runtime')))) {
        checkExecutable(root, node)
        const launcher = path.join(root, name)
        if (createLauncher) {
          fs.writeFileSync(launcher, `#!/bin/sh
root=\${0%/*}
export PATH="$root/runtime/bin:$PATH"
exec "$root/prefix/bin/${name}" "$@"
`, { mode: 0o700, flag: 'wx' })
        }
        checkExecutable(root, launcher)
        return launcher
      }
      return file
    }
  }
  return null
}

export function resolveManagedCli(kind: AgentKind, dataDir: string): string | null {
  if (!builtin(kind)) return null
  try {
    const base = directory(kind, dataDir, false)
    const marker = path.join(base, 'current')
    const stat = fs.lstatSync(marker)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 64 || stat.uid !== process.getuid?.() || (stat.mode & 0o022)) return null
    const id = fs.readFileSync(marker, 'utf8')
    if (!/^install-[a-zA-Z0-9]{6}$/.test(id)) return null
    const root = path.join(base, id)
    return artifact(kind, root)
  } catch {
    return null
  }
}

const toolPath = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'

function missingTools(required: string[]) {
  return required.filter(name => {
    const paths = path.isAbsolute(name) ? [name] : toolPath.split(':').map(dir => path.join(dir, name))
    return !paths.some(file => {
      try {
        fs.accessSync(file, fs.constants.X_OK)
        return true
      } catch { return false }
    })
  })
}

function environment(root: string, installing = true): Record<string, string> {
  const home = path.join(root, 'home')
  const tmp = path.join(root, 'tmp')
  const cache = path.join(root, 'cache')
  for (const dir of [home, tmp, cache, path.join(root, 'work')]) fs.mkdirSync(dir, { mode: 0o700 })
  const base = {
    HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    PATH: toolPath,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_CACHE_HOME: cache,
    XDG_DATA_HOME: path.join(home, '.local/share'), XDG_STATE_HOME: path.join(home, '.local/state'),
    NODE_V8_COVERAGE: '', SHELL: '/bin/bash', CI: '1', NO_COLOR: '1', LANG: 'en_US.UTF-8'
  }
  if (!installing) return base
  return {
    ...base,
    npm_config_cache: path.join(cache, 'npm'), npm_config_userconfig: path.join(home, '.npmrc'),
    npm_config_globalconfig: path.join(home, 'global.npmrc'), npm_config_prefix: path.join(root, 'prefix'),
    UV_CACHE_DIR: path.join(cache, 'uv'), UV_TOOL_BIN_DIR: path.join(home, '.local/bin'),
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0'
  }
}

const sandboxTool = process.platform === 'darwin' ? '/usr/bin/sandbox-exec' : '/usr/bin/bwrap'

// Only the private stage is writable. During verification even the installed
// files are read-only, and the temporary profile cannot reach the network.
function isolated(root: string, writable: string, cwd: string, command: string[]) {
  const installing = root === writable
  if (process.platform === 'darwin') {
    const policy = `(version 1)
(deny default)
(allow signal (target self))
(allow process-exec process-fork sysctl-read file-read-metadata)
${installing ? '(allow network-outbound (remote tcp) (remote udp) (literal "/private/var/run/mDNSResponder"))' : ''}
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.trustd.agent") (global-name "com.apple.trustd")
  (global-name "com.apple.SystemConfiguration.configd") (global-name "com.apple.bsd.dirhelper"))
(allow file-read* (literal "/") (subpath "/usr") (subpath "/bin") (subpath "/sbin")
  (subpath "/System") (subpath "/Library") (subpath "/opt/homebrew")
  (subpath "/private/etc") (subpath "/private/var/db/timezone") (subpath "/dev")
  (subpath (param "STAGE")))
(allow file-write* (literal "/dev/null") (subpath (param "WRITE")))`
    return ['-D', 'STAGE=' + root, '-D', 'WRITE=' + writable, '-p', policy, ...command]
  }
  const system = ['/usr', '/bin', '/sbin', '/lib', '/lib64', '/etc/ssl', '/etc/pki', '/etc/resolv.conf',
    '/etc/hosts', '/etc/nsswitch.conf', '/etc/passwd', '/etc/group', '/etc/ld.so.cache']
  return ['--die-with-parent', '--unshare-all', ...(installing ? ['--share-net'] : []), '--new-session',
    ...system.flatMap(dir => ['--ro-bind-try', dir, dir]), '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp',
    ...(installing ? [] : ['--ro-bind', root, root]), '--bind', writable, writable, '--chdir', cwd, '--', ...command]
}

function run(root: string, env: Record<string, string>, label: string, command: string[], timeout = 300_000) {
  const writable = path.dirname(env.HOME)
  const cwd = path.join(writable, 'work')
  const args = isolated(root, writable, cwd, command)
  return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
    const child = childProcess.spawn(sandboxTool, args, {
      env, cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let diagnostic = ''
    let overflow = false
    child.stdout?.on('data', chunk => {
      if (writable === root) return
      stdout += String(chunk)
      if (stdout.length > 65536) { overflow = true; stdout = '' }
    })
    child.stderr?.on('data', chunk => {
      diagnostic += String(chunk)
      if (diagnostic.length > 65536) { overflow = true; diagnostic = diagnostic.slice(-8192) }
    })
    const stopGroup = () => {
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL') } catch { /* group already gone */ }
      }
    }
    // Drain buffered output before accepting success. If a detached descendant
    // retains a pipe, fail closed instead of validating partial output.
    let exited = false
    let expired = false
    const expire = () => {
      expired = true
      if (!exited) {
        stopGroup()
        child.kill('SIGKILL')
      }
      child.stdout?.destroy()
      child.stderr?.destroy()
      reject(installError('installTimeout', label))
    }
    let timer = setTimeout(expire, timeout)
    child.once('exit', () => {
      exited = true
      if (expired) return
      stopGroup()
      clearTimeout(timer)
      timer = setTimeout(expire, 1000)
    })
    child.once('error', () => {
      clearTimeout(timer)
      stopGroup()
      reject(installError('isolateFailed', sandboxTool))
    })
    child.once('close', code => {
      clearTimeout(timer)
      if (expired) return reject(installError('networkTimeout', label))
      if (code === 0 && overflow && writable !== root) return reject(installError('cliOverflow', label))
      if (code === 0) return resolve({ stdout, stderr: diagnostic })
      // Only return fixed categories. Even stderr from a version check may contain secrets.
      const reason = /E404|404 Not Found|returned error: 404/i.test(diagnostic) ? 'packageMissing' :
        /EBADENGINE|unsupported engine/i.test(diagnostic) ? 'nodeVersion' :
        code === 127 || /not found|ENOENT|No such file/i.test(diagnostic) ? 'depsMissing' :
        /EACCES|EPERM|permission denied|operation not permitted/i.test(diagnostic) ? 'cliPermission' :
        /ENOSPC/i.test(diagnostic) ? 'disk' :
        /ENOTFOUND|ECONN|ETIMEDOUT|certificate|curl:/i.test(diagnostic) ? 'cert' :
        'compatibility'
      reject(installError(reason, (code ?? '—') + ' · ' + label))
    })
  })
}

function download(root: string, env: Record<string, string>, url: string, file: string, label: string, timeout: number) {
  return run(root, env, label, ['/usr/bin/curl', '-q', '--fail', '--silent', '--show-error',
    '--location', '--proto', '=https', '--proto-redir', '=https', '--output', file, url], timeout)
}

async function installDependency(root: string, env: Record<string, string>, archive: NonNullable<ReturnType<typeof dependencyArchive>>) {
  const file = path.join(root, 'runtime.tar.gz')
  await download(root, env, archive.url, file, archive.source, 300_000)
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  if (hash.digest('hex') !== archive.sha256) throw installError('cliIntegrity', archive.source)
  const runtime = path.join(root, 'runtime')
  fs.mkdirSync(runtime, { mode: 0o700 })
  await run(root, env, archive.source, ['/usr/bin/tar', '-xzf', file, '--strip-components=1', '-C', runtime])
  await fs.promises.unlink(file)
  env.PATH = path.join(runtime, archive.bin) + path.delimiter + env.PATH
}

async function install(kind: BuiltinAgentKind, dataDir: string, dependency?: CliDependency) {
  const recipe = recipes[kind]
  const base = directory(kind, dataDir, true)
  // Keep stable absolute paths for venv shebangs and installer-created links.
  // Only the atomic current marker publishes a completed attempt.
  const root = fs.mkdtempSync(path.join(base, 'install-'))
  try {
    const env = environment(root)
    if (dependency) {
      const archive = dependencyArchive(recipe)
      if (!archive || archive.source !== dependency.source) throw installError('confirmInstall')
      await installDependency(root, env, archive)
    }
    if ('npm' in recipe) {
      await run(root, env, 'npm · ' + recipe.npm, ['npm', 'install', '--global', '--prefix', env.npm_config_prefix,
        '--registry=https://registry.npmjs.org/', '--no-audit', '--no-fund', recipe.npm])
    } else if ('uv' in recipe) {
      await run(root, env, 'uv · Hermes (uv + git)', ['uv', 'tool', 'install', '--python', '3.11', recipe.uv])
    } else {
      const script = path.join(root, 'installer.sh')
      await download(root, env, recipe.script, script, 'curl', 90_000)
      await run(root, env, 'bash', ['/bin/bash', '--noprofile', '--norc', script])
    }
    const file = artifact(kind, root, Boolean(dependency && 'npm' in recipe))
    if (!file) throw installError('installMissing', AGENT_BINARIES[kind])
    // A launcher relying on the installer's HOME or npm/uv variables will
    // fail after switching accounts. Never use a real account for this check.
    const probe = fs.mkdtempSync(path.join(root, 'probe-'))
    const probeEnv = environment(probe, false)
    const hermes = kind === 'hermes'
    const { stdout, stderr } = await run(root, probeEnv, hermes ? 'Hermes --help' : 'CLI --version',
      [file, hermes ? '--help' : '--version'], 30_000)
    if (hermes) {
      const output = `${stdout}\n${stderr}`
      if (!/\bhermes\b/i.test(output) || !/\b(?:usage|options|commands)\b/i.test(output) ||
          /^\s*(?:error|fatal|traceback)\b/im.test(output)) throw installError('invalidHelp')
    } else {
      const { parseVersionString } = await import('./providers.js')
      if (!parseVersionString(stdout.trim() || stderr)) throw installError('invalidVersion')
    }
    await fs.promises.rm(probe, { recursive: true, force: true })
    if (directory(kind, dataDir, false) !== base || artifact(kind, root) !== file) throw unsafe()
    const marker = path.join(root, '.ready')
    fs.writeFileSync(marker, path.basename(root), { flag: 'wx', mode: 0o600 })
    const current = path.join(base, 'current')
    const existing = fs.lstatSync(current, { throwIfNoEntry: false })
    if (existing && (!existing.isFile() || existing.nlink !== 1 || existing.uid !== process.getuid?.() ||
      existing.size !== 14 || (existing.mode & 0o022) || !/^install-[a-zA-Z0-9]{6}$/.test(fs.readFileSync(current, 'utf8')))) throw unsafe()
    fs.renameSync(marker, current)
    // Best-effort prune of superseded install-* staging directories after atomic publish.
    if (fs.realpathSync(base) === base) {
      const keepName = path.basename(root)
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (!/^install-[a-zA-Z0-9]{6}$/.test(entry.name) || entry.name === keepName) continue
        const staleDir = path.join(base, entry.name)
        const info = fs.lstatSync(staleDir, { throwIfNoEntry: false })
        if (info?.isDirectory()) {
          await fs.promises.rm(staleDir, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    }
  } catch (error) {
    if (fs.realpathSync(base) === base) await fs.promises.rm(root, { recursive: true, force: true })
    throw error
  }
}

const pending = new Map<string, Promise<void>>()

export async function installManagedCli(
  kind: AgentKind, dataDir: string, options?: { retryInvalid?: boolean; approvedDependency?: string }
): Promise<void> {
  const plan = getCliInstallPlan(kind, dataDir)
  if (!builtin(kind) || plan.manualReason) throw new InstallError(plan.manualReason)
  if (plan.dependency?.source !== options?.approvedDependency) throw installError('confirmInstall')
  const current = pending.get(plan.target)
  if (current) return current
  // Only the main process can signal a failed formal probe. Stage a fresh
  // copy without touching the previous release or any external executable.
  if (options?.retryInvalid !== true && resolveManagedCli(kind, dataDir)) return
  const task = install(kind, dataDir, plan.dependency).catch(error => {
    if (error instanceof InstallError) throw error
    throw installError('cliAccess')
  }).finally(() => pending.delete(plan.target))
  pending.set(plan.target, task)
  return task
}
