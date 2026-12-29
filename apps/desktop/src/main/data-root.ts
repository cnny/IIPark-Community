import { profileVariable, selectProfile } from './edition.js'
import { lstatSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { directoryExists } from './agents/orca-accounts/private-path.js'

const unsafe = `无法确认园区数据目录归属，已停止启动。请核对原目录、链接及备份，使用 ${profileVariable} 指定独立目录。`
const toolSegment = /^\.(codex|gemini|antigravity|claude|cursor|hermes|kimi|kimi-code|kiro|copilot|qoder|codebuddy|opencode)$/i
const toolHomes = [
  'CODEX_HOME', 'GEMINI_HOME', 'GEMINI_CLI_HOME', 'ANTIGRAVITY_HOME', 'AGY_HOME',
  'CLAUDE_CONFIG_DIR', 'CURSOR_CONFIG_DIR', 'CURSOR_DATA_DIR', 'HERMES_HOME', 'KIMI_CODE_HOME',
  'KIRO_HOME', 'COPILOT_HOME', 'QODER_CONFIG_DIR', 'CODEBUDDY_CONFIG_DIR', 'WORKBUDDY_CONFIG_DIR',
  'OPENCODE_CONFIG_DIR'
]
const toolFiles = /^(auth\.json|config\.toml|history\.jsonl|session_index\.jsonl|antigravity-cli|antigravity-oauth-token|oauth_creds\.json|opencode\.db|\.credentials\.json)$/i
const appFiles = new Set(['settings.json', 'projects.json', 'workspaces', 'managed-accounts', 'sessions',
  'attachments', 'scratch', 'personal', 'company', 'skills', 'logs'])

const ELECTRON_PROFILE_DIRS = [
  'Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
  'Local Storage', 'Session Storage', 'IndexedDB', 'Service Worker', 'Network', 'logs', 'Crashpad'
] as const

const ELECTRON_PROFILE_FILES = [
  'Preferences', 'Local State', 'Cookies', 'Cookies-journal', 'Network Persistent State'
] as const

// Cap direct file lstat checks per top-level Electron profile directory so a
// pathological directory with thousands of log/cache files cannot stall startup.
const MAX_DIRECT_FILE_LSTAT_CHECKS = 128

function comparable(dir: string) {
  const absolute = path.resolve(dir)
  return process.platform === 'linux' ? absolute : absolute.toLowerCase()
}

function within(root: string, file: string) {
  const rel = path.relative(comparable(root), comparable(file))
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
}

/**
 * Verifies a direct child file under an already-verified root directory using a
 * single `lstatSync` call (avoiding repeated full-ancestor walks).
 */
function assertDirectPrivateFile(file: string): void {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1)) {
    throw new Error(unsafe)
  }
}

/**
 * Verifies a direct child directory under an already-verified root directory
 * using a single `lstatSync` call (optionally creating it with mode 0o700).
 */
function assertDirectDirectory(dir: string, create = false): boolean {
  let info = lstatSync(dir, { throwIfNoEntry: false })
  if (!info) {
    if (!create) return false
    try {
      mkdirSync(dir, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    info = lstatSync(dir)
  }
  if (!info.isDirectory()) throw new Error(unsafe)
  return true
}

/**
 * Shallowly validates an existing top-level Chromium profile directory (depth 1):
 * rejects any symlinked immediate child (e.g. `Cache/data` or `Code Cache/js`)
 * and verifies direct regular files without recursively walking tens of thousands
 * of nested Chromium cache blobs.
 */
function checkElectronProfileDirShallow(dir: string): void {
  const entries = readdirSync(dir, { withFileTypes: true })
  let directFileChecks = 0
  for (const entry of entries) {
    if (entry.isSymbolicLink()) throw new Error(unsafe)
    if (entry.isDirectory()) continue
    if (entry.isFile()) {
      if (directFileChecks < MAX_DIRECT_FILE_LSTAT_CHECKS) {
        directFileChecks += 1
        assertDirectPrivateFile(path.join(dir, entry.name))
      }
      continue
    }
    // Unknown dirent type (e.g. DT_UNKNOWN on some filesystems) or special file.
    const info = lstatSync(path.join(dir, entry.name))
    if (info.isDirectory()) continue
    if (!info.isFile() || info.nlink !== 1) throw new Error(unsafe)
  }
}

// Do not canonicalize through a link, even when checking an explicitly selected profile.
export function prepareDataRoot(root: string, home = homedir(), env: NodeJS.ProcessEnv = process.env) {
  try {
    if (!path.isAbsolute(root) || path.resolve(root) !== root || within(root, home) ||
        root === path.parse(root).root || root.split(path.sep).some(part => toolSegment.test(part) ||
          /^(managed-accounts|antigravity-cli)$/i.test(part)) ||
        /[\\/](?:\.config|\.cache|\.local[\\/](?:share|state))[\\/]opencode(?:[\\/]|$)/i.test(root) ||
        toolHomes.some(key => {
          const dir = env[key]?.trim()
          return dir && (within(dir, root) || within(root, dir))
        })) throw new Error(unsafe)

    if (directoryExists(root)) {
      const entries = readdirSync(root).filter(name => name !== '.DS_Store')
      if (entries.some(name => toolFiles.test(name) || toolSegment.test(name)) ||
          (entries.length && !entries.some(name => appFiles.has(name)))) throw new Error(unsafe)
      assertDirectPrivateFile(path.join(root, 'settings.json'))
      for (const name of ['managed-accounts', 'workspaces', 'logs']) {
        assertDirectDirectory(path.join(root, name), false)
      }
    } else {
      directoryExists(root, true)
    }
    return root
  } catch {
    throw new Error(unsafe)
  }
}

export function resolveDataRoot(home = homedir(), env: NodeJS.ProcessEnv = process.env) {
  return prepareDataRoot(selectProfile(home, env, within, unsafe), home, env)
}

// Electron can open these before whenReady, independently of the runtime stores.
export function prepareElectronProfile(root: string, options?: { rootPrepared?: boolean }) {
  if (!options?.rootPrepared) {
    prepareDataRoot(root)
  }
  try {
    for (const name of ELECTRON_PROFILE_DIRS) {
      const dir = path.join(root, name)
      if (assertDirectDirectory(dir, false)) {
        checkElectronProfileDirShallow(dir)
      }
    }
    for (const name of ELECTRON_PROFILE_FILES) {
      assertDirectPrivateFile(path.join(root, name))
    }
    const logs = path.join(root, 'logs')
    assertDirectDirectory(logs, true)
    return logs
  } catch {
    throw new Error(unsafe)
  }
}
