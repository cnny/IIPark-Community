import { profileVariable, selectProfile } from './edition.js'
import { readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { checkStagingTree, directoryExists, privateFile } from './agents/orca-accounts/private-path.js'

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

function comparable(dir: string) {
  const absolute = path.resolve(dir)
  return process.platform === 'linux' ? absolute : absolute.toLowerCase()
}

function within(root: string, file: string) {
  const rel = path.relative(comparable(root), comparable(file))
  return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep))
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
      privateFile(path.join(root, 'settings.json'))
      for (const name of ['managed-accounts', 'workspaces', 'logs']) directoryExists(path.join(root, name))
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
export function prepareElectronProfile(root: string) {
  prepareDataRoot(root)
  for (const name of ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
    'Local Storage', 'Session Storage', 'IndexedDB', 'Service Worker', 'Network', 'logs', 'Crashpad']) {
    const dir = path.join(root, name)
    if (directoryExists(dir)) checkStagingTree(dir)
  }
  for (const name of ['Preferences', 'Local State', 'Cookies', 'Cookies-journal', 'Network Persistent State']) {
    privateFile(path.join(root, name))
  }
  const logs = path.join(root, 'logs')
  directoryExists(logs, true)
  return logs
}
