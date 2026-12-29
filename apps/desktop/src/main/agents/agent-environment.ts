import { uiError } from '../ui-error.js'
import { accessSync, chmodSync, constants, lstatSync, mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { AgentKind } from '../../shared/types.js'
import { KEY_PROVIDERS, usesProviderKey } from '../../shared/agents.js'

export function mergeSearchPaths(
  loginShellPath: string | null,
  extraPath: string | undefined,
  homeDir: string
): string {
  const delimiter = path.delimiter
  const commonBins = [
    path.join(homeDir, '.local', 'bin'),
    path.join(homeDir, '.npm-global', 'bin'),
    path.join(homeDir, '.volta', 'bin'),
    path.join(homeDir, '.fnm', 'current', 'bin'),
    path.join(homeDir, '.bun', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin'
  ]
  const rawCombined = [
    loginShellPath ?? '',
    commonBins.join(delimiter),
    ...(process.platform === 'win32'
      ? [path.join(process.env.SystemRoot || 'C:\\Windows', 'System32'), process.env.SystemRoot,
          path.join(process.env.ProgramFiles || 'C:\\Program Files', 'nodejs'), path.join(homeDir, 'AppData', 'Roaming', 'npm')]
      : ['/usr/bin', '/bin', '/usr/sbin', '/sbin']),
    // Always append user-configured extraPath AFTER trusted system directories so
    // custom PATH entries cannot shadow core OS or system toolchain executables.
    extraPath ?? ''
  ]
    .filter(Boolean)
    .join(delimiter)

  const seen = new Set<string>()
  const out: string[] = []
  for (const segment of rawCombined.split(delimiter)) {
    const dir = segment.trim()
    if (path.isAbsolute(dir) && !seen.has(dir)) {
      seen.add(dir)
      out.push(dir)
    }
  }
  return out.join(delimiter)
}

// Object spread preserves the binding, but JSON, process.env and spawn cannot
// manufacture it. A later settings overlay must never choose a different HOME.
const binding = Symbol('IIPark account')
type Environment = Record<string, string>
type LocalCodexLogin = () => { accessToken: string; chatgptAccountId: string; chatgptPlanType: null }
type Bound = { [binding]?: { provider: AgentKind; base: Environment; grants?: Environment; localCodex?: LocalCodexLogin; native?: Environment } }

function applyNative(env: Environment, native: Environment) {
  for (const [key, value] of Object.entries(native)) {
    if (value) env[key] = value
    else delete env[key]
  }
}

// Keep IIPark's private working directories separate from the CLI's native
// login paths. Reapply only the selected provider's binding at spawn time.
export function bindLocalAccount(env: Environment, native: Environment): Environment {
  const account = (env as Bound)[binding]!
  applyNative(env, native)
  return Object.assign(env, { [binding]: Object.freeze({ ...account, native: Object.freeze({ ...native }) }) })
}

export function isLocalAccount(env: NodeJS.ProcessEnv) {
  return !!(env as Bound)[binding]?.native
}

export function accountWorkingHome(env: NodeJS.ProcessEnv) {
  return (env as Bound)[binding]?.base.HOME
}

// The reader stays in the host. Neither the token nor its source goes into a child environment.
export function localCodexLogin(input: NodeJS.ProcessEnv) {
  return (input as Bound)[binding]?.localCodex
}

// The CLI's file credential store follows HOME / APPDATA / XDG_CONFIG_HOME,
// independently of CURSOR_CONFIG_DIR. These roots are pinned below.
export const CURSOR_AUTH_FILE = process.platform === 'darwin' ? '.cursor/auth.json'
  : process.platform === 'win32' ? 'AppData/Roaming/Cursor/auth.json' : '.config/cursor/auth.json'

export function cliAccountEnv(provider: AgentKind, home: string, network: NodeJS.ProcessEnv = {}, localCodex?: LocalCodexLogin): Environment {
  if (!path.isAbsolute(home) || path.resolve(home) === path.resolve(homedir()) || path.resolve(home) === path.parse(home).root) {
    throw uiError('probeEnvironment', new Error('缺少园区独立账号目录'))
  }
  home = path.resolve(home)
  const tmp = path.join(home, '.tmp')
  const env: Environment = {
    PATH: mergeSearchPaths(null, network.PATH, homedir()),
    HOME: home, USERPROFILE: home, TMPDIR: tmp, TMP: tmp, TEMP: tmp,
    XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local', 'share'),
    XDG_STATE_HOME: path.join(home, '.local', 'state'), XDG_CACHE_HOME: path.join(home, '.cache'),
    XDG_RUNTIME_DIR: path.join(home, '.run'),
    // Node otherwise adds the parent's coverage directory even with explicit env.
    NODE_V8_COVERAGE: ''
  }
  for (const key of ['LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'USER', 'LOGNAME', 'USERNAME']) {
    if (process.env[key]) env[key] = process.env[key]!
  }
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY']) {
    const lower = key.toLowerCase()
    const value = network[lower] ?? network[key] ?? process.env[lower] ?? process.env[key]
    if (value) env[key] = env[lower] = value
  }
  if (process.platform === 'win32') {
    for (const key of ['SystemRoot', 'WINDIR', 'PATHEXT', 'ComSpec']) {
      if (process.env[key]) env[key] = process.env[key]!
    }
    env.APPDATA = path.join(home, 'AppData', 'Roaming')
    env.LOCALAPPDATA = path.join(home, 'AppData', 'Local')
    env.HOMEDRIVE = path.parse(home).root.slice(0, -1)
    env.HOMEPATH = home.slice(env.HOMEDRIVE.length)
  }
  switch (provider) {
    case 'codex':
      env.CODEX_HOME = path.join(home, '.codex')
      break
    case 'antigravity':
      env.GEMINI_HOME = path.join(home, '.gemini')
      env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
      env.AGY_UNIFIED_LOGIN = 'false'
      env.AGY_CLI_DISABLE_AUTO_UPDATE = 'true'
      break
    case 'claude': env.CLAUDE_CONFIG_DIR = path.join(home, '.claude'); break
    case 'hermes':
      env.HERMES_HOME = path.join(home, '.hermes')
      env.HERMES_INFERENCE_PROVIDER = 'openai-codex'
      env.PYTHONUNBUFFERED = '1'
      break
    case 'workbuddy':
      env.CODEBUDDY_CONFIG_DIR = env.WORKBUDDY_CONFIG_DIR = path.join(home, '.codebuddy')
      break
    case 'qoder': env.QODER_CONFIG_DIR = path.join(home, '.qoder'); break
    case 'cursor':
      // The macOS default credential store is shared across CLI homes.
      env.AGENT_CLI_CREDENTIAL_STORE = 'file'
      env.CURSOR_CONFIG_DIR = env.CURSOR_DATA_DIR = path.join(home, '.cursor')
      break
    case 'opencode':
      // Orca managed-data-accounts/launch-environment.ts. Sessions and the
      // OpenCode 2 credential database both belong to the private XDG profile.
      env.OPENCODE_CONFIG_DIR = path.join(env.XDG_CONFIG_HOME, 'opencode')
      env.OPENCODE_AUTH_CONTENT = ''
      env.OPENCODE_DB = 'opencode.db'
      break
    case 'copilot': env.COPILOT_HOME = path.join(home, '.copilot'); break
    case 'kimi': env.KIMI_CODE_HOME = path.join(home, '.kimi-code'); break
    case 'kiro':
      env.KIRO_HOME = path.join(home, '.kiro')
      env.KIRO_DATA_DIR = path.join(home, '.kiro', 'data')
      env.KIRO_RUNTIME_DIR = path.join(home, '.kiro', 'run')
      break
  }
  // Mask inherited capabilities even in { ...parent, ...account }. Only
  // explicit grants added after account selection can survive sanitization.
  const masked = Object.fromEntries(mcpKeys.map(key => [key, '']))
  if (usesProviderKey(provider)) masked[KEY_PROVIDERS[provider].variable] = ''
  if (provider === 'workbuddy') masked.CODEBUDDY_INTERNET_ENVIRONMENT = ''
  return Object.assign(masked, env, { [binding]: Object.freeze({ provider, base: Object.freeze(env), localCodex }) })
}

// Never let a relative command select a file in the workspace. Resolve the
// executable before adding MCP helper directories to the child search path.
export function agentExecutable(command: string, input: NodeJS.ProcessEnv): string {
  const account = (input as Bound)[binding]
  if (!account) throw uiError('probeEnvironment', new Error('缺少园区代理账号环境'))
  if (path.isAbsolute(command)) return command
  if (!command || /[\\/]/.test(command)) throw uiError('loginExecutable', new Error('请指定代理程序的绝对路径或命令名'))
  for (const dir of account.base.PATH.split(path.delimiter)) {
    for (const suffix of process.platform === 'win32' ? ['', '.exe'] : ['']) {
      const file = path.join(dir, command + suffix)
      try {
        accessSync(file, constants.X_OK)
        if (statSync(file).isFile()) return file
      } catch { /* Continue searching the account PATH. */ }
    }
  }
  throw uiError('loginProgramMissing', new Error('未找到园区代理可执行文件'))
}

function privateDirectory(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const info = lstatSync(dir)
  if (!info.isDirectory()) throw uiError('loginAccountPath', new Error('园区账号目录不可使用链接'))
  if (realpathSync(dir) === realpathSync(homedir())) throw uiError('loginAccountPath', new Error('账号目录与本机目录冲突'))
  if (info.mode & 0o077) chmodSync(dir, 0o700)
}

const mcpKeys = [
  'IIPARK_MEMORY_TOKEN', 'IIPARK_SKILL_TOKEN', 'IIPARK_SUBAGENT_TOKEN', 'IIPARK_COMPUTER_SESSION_ID',
  'IIPARK_BROWSER_SOCKET',
  ...['MCP', 'BROWSER', 'COMPUTER', 'WORKBENCH'].flatMap(key => ['URL', 'TOKEN'].map(part => `IIPARK_${key}_${part}`))
]

// Rebuild at the last boundary. Only the account manager's provider-specific
// key and explicitly supported MCP capabilities may supplement the snapshot.
export function childEnvironment(input: NodeJS.ProcessEnv, expected?: AgentKind, session = false): Environment {
  const account = (input as Bound)[binding]
  if (!account || (expected && expected !== account.provider)) throw uiError('probeEnvironment', new Error('缺少园区代理账号环境'))
  const { provider, base } = account
  const env: Environment = { ...base }
  // A profile itself may be a normal directory below a replaced provider
  // directory. Reject that before mkdir/chmod can affect the link target.
  const providerDir = path.dirname(env.HOME)
  const root = path.dirname(providerDir)
  if (path.basename(root) === 'managed-accounts') {
    if (path.basename(providerDir) !== provider) throw uiError('loginAccountPath', new Error('园区代理账号目录不匹配'))
    for (const dir of [root, providerDir]) {
      const info = lstatSync(dir, { throwIfNoEntry: false })
      if (info && !info.isDirectory()) throw uiError('loginAccountPath', new Error('园区账号目录不可使用链接'))
    }
  }
  privateDirectory(env.HOME)
  // Check existing ancestors too, e.g. .local in .local/share. Missing
  // directories remain the CLI's responsibility.
  const checked = new Set<string>()
  for (const [key, value] of Object.entries(base)) {
    if (!/(_HOME|_DIR|^APPDATA|^LOCALAPPDATA)$/.test(key) || !value.startsWith(env.HOME + path.sep)) continue
    let current = env.HOME
    for (const segment of path.relative(env.HOME, value).split(path.sep)) {
      current = path.join(current, segment)
      if (checked.has(current)) continue
      const info = lstatSync(current, { throwIfNoEntry: false })
      if (!info) break
      if (!info.isDirectory()) throw uiError('loginAccountPath', new Error('园区配置目录不可使用链接'))
      checked.add(current)
    }
  }
  // The CLI itself opens these files, even when the desktop's direct
  // credential reader is not used. Do not follow old aliases into a local CLI.
  const directories = provider === 'codex'
    ? ['.codex/sessions', '.codex/archived_sessions', '.codex/generated_images', '.codex/log', '.codex/tmp']
    : provider === 'antigravity' ? ['.gemini/antigravity-cli', '.gemini/config', 'session-gemini'] : []
  for (const dir of directories) {
    const info = lstatSync(path.join(env.HOME, dir), { throwIfNoEntry: false })
    if (info && !info.isDirectory()) throw uiError('loginAccountPath', new Error('园区数据目录不可使用链接'))
  }
  const files: Partial<Record<AgentKind, string[]>> = {
    codex: ['.codex/auth.json', '.codex/config.toml', '.codex/history.jsonl', '.codex/session_index.jsonl'],
    antigravity: ['.gemini/antigravity-cli/antigravity-oauth-token', '.gemini/antigravity-cli/settings.json',
      '.gemini/antigravity-cli/antigravity-oauth-token-unified', '.gemini/antigravity-cli/antigravity-oauth-token-unified-session',
      '.gemini/antigravity-unified-session',
      '.gemini/config/mcp_config.json'],
    claude: ['.claude/.credentials.json', '.claude/settings.json', '.claude.json'],
    cursor: [CURSOR_AUTH_FILE],
    hermes: ['.hermes/auth.json'],
    kimi: ['.kimi-code/credentials/kimi-code.json'],
    opencode: ['.local/share/opencode/opencode.db']
  }
  for (const file of files[provider] ?? []) {
    const target = path.join(env.HOME, file)
    const parent = lstatSync(path.dirname(target), { throwIfNoEntry: false })
    if (parent && !parent.isDirectory()) throw uiError('loginAccountPath', new Error('园区账号目录不可使用链接'))
    const info = lstatSync(target, { throwIfNoEntry: false })
    if (info && (!info.isFile() || info.nlink !== 1)) throw uiError('loginFilePath', new Error('园区账号文件不可使用链接'))
  }
  privateDirectory(env.TMPDIR)
  privateDirectory(env.XDG_RUNTIME_DIR)
  const grants: Environment = {}
  // If a caller accidentally spreads the parent over an unsealed profile,
  // do not mistake inherited tokens for capabilities issued by the app.
  const trusted = account.grants ?? (input.HOME === (account.native?.HOME ?? base.HOME) &&
    input.USERPROFILE === (account.native?.USERPROFILE ?? base.USERPROFILE) ? input : {})
  if (usesProviderKey(provider) && !account.native) {
    const key = KEY_PROVIDERS[provider].variable
    if (trusted[key] && input[key]) grants[key] = env[key] = trusted[key]!
    if (provider === 'workbuddy' && trusted.CODEBUDDY_INTERNET_ENVIRONMENT === 'internal') {
      grants.CODEBUDDY_INTERNET_ENVIRONMENT = env.CODEBUDDY_INTERNET_ENVIRONMENT = 'internal'
    }
  }
  if (session) {
    for (const key of mcpKeys) if (trusted[key] && input[key]) grants[key] = env[key] = trusted[key]!
    if ((env.IIPARK_BROWSER_TOKEN || env.IIPARK_COMPUTER_TOKEN) && input.PATH?.endsWith(path.delimiter + base.PATH)) {
      const prefix = input.PATH.slice(0, -base.PATH.length - 1).split(path.delimiter)
      if (prefix.length <= 2 && prefix.every(dir => path.isAbsolute(dir))) env.PATH = input.PATH
    }
    if (provider === 'antigravity' && input.GEMINI_HOME !== base.GEMINI_HOME) {
      const overlay = input.GEMINI_HOME ?? ''
      const parent = path.join(env.HOME, 'session-gemini')
      if (path.dirname(overlay) !== parent || !/^[a-f0-9]{16}$/.test(path.basename(overlay)) ||
          realpathSync(overlay) !== path.join(realpathSync(env.HOME), 'session-gemini', path.basename(overlay))) {
        throw new Error('Antigravity 会话目录不属于当前账号')
      }
      env.GEMINI_HOME = overlay
    }
  }
  if (account.native) applyNative(env, account.native)
  const next = session ? Object.freeze({ ...account, grants: Object.freeze(grants) }) : account
  return Object.assign(env, { [binding]: next })
}
