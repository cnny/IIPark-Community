import { uiError } from '../../ui-error.js'
import { childEnvironment } from '../agent-environment.js'
// Host port of Orca 1.4.321 claude-accounts/runtime-auth/keychain.ts and
// sign-in/claude-reauth-credentials.ts. There is no system-service fallback.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { assertProfile, directoryExists, privateFile, readPrivate, unsafeAccount } from './private-path.js'
import { basename, dirname, join } from 'node:path'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

const security = promisify(execFile)
type KeychainCommand = (program: string, args: string[], options: {
  timeout: number; env: Environment; cwd: string
}) => Promise<{ stdout: string }>
const systemKeychain: KeychainCommand | null = process.platform === 'darwin' ? security : null
type Environment = Record<string, string>
type WritePrivateFile = (path: string, contents: string) => Promise<void>

function checkedEnvironment(env: Environment) {
  const home = env.HOME
  assertProfile(basename(home))
  if (basename(dirname(home)) !== 'claude' || basename(dirname(dirname(home))) !== 'managed-accounts' ||
      env.CLAUDE_CONFIG_DIR !== join(home, '.claude') || !directoryExists(env.CLAUDE_CONFIG_DIR)) {
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }
  for (const name of ['.credentials.json', '.claude.json']) privateFile(join(env.CLAUDE_CONFIG_DIR, name))
  const checked = childEnvironment(env, 'claude')
  if (checked.HOME !== home) throw uiError('accountOwnership', new Error(unsafeAccount))
  return checked
}

const CLAUDE_KEYCHAIN_SERVICE_RE = /^Claude Code-credentials-[a-f0-9]{8}$/
const CLAUDE_KEYCHAIN_ACCOUNT_RE = /^[a-zA-Z0-9._-]+$/

function keychainTarget(env: Environment) {
  const config = env.CLAUDE_CONFIG_DIR
  if (!config || config !== join(env.HOME!, '.claude')) throw uiError('claudeConfig', new Error('无法确认园区 Claude 配置目录。'))
  const suffix = createHash('sha256').update(config.normalize('NFC')).digest('hex').slice(0, 8)
  const user = env.USER || env.USERNAME || userInfo().username
  const account = CLAUDE_KEYCHAIN_ACCOUNT_RE.test(user) ? user : 'claude-code-user'
  const service = 'Claude Code-credentials-' + suffix
  if (!CLAUDE_KEYCHAIN_SERVICE_RE.test(service) || !CLAUDE_KEYCHAIN_ACCOUNT_RE.test(account)) {
    throw uiError('claudeConfig', new Error('无法确认园区 Claude 凭据标识。'))
  }
  return { account, service }
}

export async function removeClaudeProfileLogin(env: Environment, run = systemKeychain) {
  env = checkedEnvironment(env)
  const { account, service } = keychainTarget(env)
  await rm(join(env.CLAUDE_CONFIG_DIR!, '.credentials.json'), { force: true })
  if (!run) return
  try {
    await run('/usr/bin/security', ['delete-generic-password', '-s', service, '-a', account],
      { timeout: 15_000, env, cwd: env.HOME })
  } catch (error) {
    if ((error as { code?: number }).code !== 44) throw uiError('claudeRemove', new Error('无法移除该园区 Claude 账号的登录凭据。'))
  }
}

export async function readScopedLogin(env: Environment, run = systemKeychain) {
  env = checkedEnvironment(env)
  const { account, service } = keychainTarget(env)
  if (!run) return null
  try {
    const { stdout } = await run('/usr/bin/security', ['find-generic-password', '-s', service, '-a', account, '-w'],
      { timeout: 15_000, env, cwd: env.HOME })
    const raw = stdout.trim()
    return /^([0-9a-f]{2})+$/i.test(raw) ? Buffer.from(raw, 'hex').toString('utf8') : raw
  } catch (error) {
    if ((error as { code?: number }).code === 44) return null
    throw uiError('claudeRead', new Error('无法读取该园区 Claude 账号的登录凭据。'))
  }
}

async function jsonFile(file: string): Promise<Record<string, unknown> | null> {
  const raw = readPrivate(file)
  if (raw === null) return null
  try { return JSON.parse(raw) } catch { throw uiError('claudeReadConfig', new Error('无法读取 Claude 账号配置。')) }
}

export async function reauthorizeClaude(staged: Environment, active: Environment, write: WritePrivateFile) {
  staged = checkedEnvironment(staged)
  active = checkedEnvironment(active)
  if (keychainTarget(staged).service === keychainTarget(active).service) throw uiError('accountOwnership', new Error(unsafeAccount))
  const stagedDir = staged.CLAUDE_CONFIG_DIR!
  const activeDir = active.CLAUDE_CONFIG_DIR!
  const incoming = await jsonFile(join(stagedDir, '.claude.json'))
  const existing = await jsonFile(join(activeDir, '.claude.json'))
  const fresh = await readScopedLogin(staged)
  if (fresh) {
    const previous = await readScopedLogin(active)
    let payload: string
    try {
      payload = JSON.stringify({ ...JSON.parse(previous || '{}'), ...JSON.parse(fresh) })
    } catch { throw uiError('claudeInvalid', new Error('Claude 登录未生成有效凭据。')) }
    const { service, account } = keychainTarget(active)
    const args = ['-l', 'JavaScript', '-e', WRITE_PASSWORD, '--', service, account, String(Buffer.byteLength(payload))]
    const completed = security('/usr/bin/osascript', args, { timeout: 15_000, env: active, cwd: active.HOME })
    completed.child.stdin?.on('error', () => {})
    completed.child.stdin?.end(payload)
    const result = await completed.catch(() => null)
    if (result?.stdout.trim() !== '0' || await readScopedLogin(active) !== payload) {
      throw uiError('claudeUpdate', new Error('无法更新该园区 Claude 账号的登录凭据。'))
    }
  } else {
    const credentials = await jsonFile(join(stagedDir, '.credentials.json'))
    if (!credentials) throw uiError('claudeStore', new Error('Claude 登录未保存独立凭据。'))
    const target = join(activeDir, '.credentials.json')
    const current = await jsonFile(target)
    await write(target, JSON.stringify({ ...current, ...credentials }))
  }
  if (incoming?.oauthAccount) {
    await write(join(activeDir, '.claude.json'), JSON.stringify({ ...existing, oauthAccount: incoming.oauthAccount }))
  }
}

// Orca macos-keychain/write-large-password.ts. Credentials travel on stdin only.
// Security boundary note (macOS): Claude Code CLI reads its per-config-dir OAuth
// entry via `/usr/bin/security` under service `Claude Code-credentials-<sha256(CLAUDE_CONFIG_DIR)[0..8]>`.
// Granting ACL access to `/usr/bin/security` is required for upstream Claude CLI compatibility;
// therefore macOS Keychain items for multiple Claude profiles are logically scoped by config-dir
// hash rather than isolated by OS process identity from arbitrary local `/usr/bin/security` invocations.
const WRITE_PASSWORD = `
ObjC.import('Security')
const ns = value => ObjC.castRefToObject(value)
function run([service, account, length]) {
  const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile
  const bytes = Number(data.length)
  if (!bytes || bytes !== Number(length)) throw Error('Incomplete password')
  const item = $.NSMutableDictionary.alloc.init
  item.setObjectForKey(ns($.kSecClassGenericPassword), ns($.kSecClass))
  item.setObjectForKey($(service), ns($.kSecAttrService))
  item.setObjectForKey($(account), ns($.kSecAttrAccount))
  const changes = $.NSDictionary.dictionaryWithObjectForKey(data, ns($.kSecValueData))
  const status = Number($.SecItemUpdate(item, changes))
  if (status !== -25300) return status
  const app = Ref(), access = Ref()
  if (Number($.SecTrustedApplicationCreateFromPath('/usr/bin/security', app)) !== 0 ||
      Number($.SecAccessCreate($(service), $.NSArray.arrayWithObject(ns(app[0])), access)) !== 0) {
    throw Error('Cannot set Keychain access')
  }
  item.setObjectForKey(ns(access[0]), ns($.kSecAttrAccess))
  item.setObjectForKey(data, ns($.kSecValueData))
  return $.SecItemAdd(item, null)
}
`
