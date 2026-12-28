// System account selection adapted from Orca 1.4.324's ACP account-home
// bindings and managed-data-accounts/launch-environment.ts (MIT, ORCA-LICENSE).
import { createHash, randomUUID } from 'node:crypto'
import { renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { KEY_PROVIDERS, usesProviderKey, type CliAccountProvider } from '../../../shared/agents.js'
import type { AgentAccountAuthKind } from '../../../shared/types.js'
import { asString, decodeJwtPayload, isRecord, normalizeEpochMs } from '../quota.js'
import { checkDatabase, directoryExists, privateFile, readPrivate } from './private-path.js'

export interface LocalLogin {
  identity: string
  requiresProbe?: boolean
  isCurrent?: () => boolean
  email?: string | null
  planType?: string | null
  workspaceLabel?: string | null
  authKind?: AgentAccountAuthKind
  env?: Record<string, string>
  prepare?: (env: Record<string, string>) => void
}

export function writeLocalLoginFile(file: string, contents: string) {
  directoryExists(path.dirname(file), true)
  if (readPrivate(file) === contents) return
  const tmp = file + '.' + randomUUID()
  writeFileSync(tmp, contents, { flag: 'wx', mode: 0o600 })
  try {
    privateFile(file)
    renameSync(tmp, file)
  } finally {
    if (privateFile(tmp)) unlinkSync(tmp)
  }
}

function parse(text: string | null) {
  if (!text) return
  try { return JSON.parse(text) } catch { return }
}

function json(file: string) {
  return parse(readPrivate(file))
}

function fingerprint(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

// Refreshing an access token must not move a conversation to a different account.
// Prefer the provider's account and user IDs over any rotating token value.
function oauthIdentity(access: unknown, refresh?: unknown, expires?: unknown, account?: unknown, slot?: unknown) {
  const token = asString(access)
  if (!token) return
  const claims = decodeJwtPayload(token)
  const renewal = asString(refresh)
  const expiry = Math.min(normalizeEpochMs(expires) ?? Infinity, normalizeEpochMs(claims?.exp) ?? Infinity)
  if (!renewal && expiry <= Date.now()) return
  const auth = claims?.['https://api.openai.com/auth']
  const workspace = asString(account) ?? (isRecord(auth) ? asString(auth.chatgpt_account_id) : null)
  const user = (isRecord(auth) ? asString(auth.chatgpt_user_id) : null) ??
    asString(claims?.user_id) ?? asString(claims?.sub)
  return JSON.stringify([workspace, user || workspace || asString(slot) || fingerprint(renewal || token)])
}

// Mirror Kimi Code's resolveKimiCodeOAuthKey. A profile can contain credentials
// for several endpoints. Never pick the first token in the directory.
function kimiLogin(root: string): LocalLogin | undefined {
  const env: Record<string, string> = { KIMI_CODE_HOME: root, KIMI_CODE_NO_AUTO_UPDATE: '1' }
  const base = asString(process.env.KIMI_CODE_BASE_URL)
  const host = asString(process.env.KIMI_CODE_OAUTH_HOST) ?? asString(process.env.KIMI_OAUTH_HOST)
  if (base) env.KIMI_CODE_BASE_URL = base
  if (host) env.KIMI_CODE_OAUTH_HOST = host
  const global = !base && !host && readPrivate(path.join(root, 'region'))?.trim() === 'global'
  const baseUrl = base?.replace(/\/+$/, '') || (global ? 'https://api.kimi.ai/coding/v1' : 'https://api.kimi.com/coding/v1')
  const oauthHost = host?.replace(/\/+$/, '') || (global ? 'https://auth.kimi.ai' : 'https://auth.kimi.com')
  const key = oauthHost === 'https://auth.kimi.com' && baseUrl === 'https://api.kimi.com/coding/v1'
    ? 'kimi-code' : 'kimi-code-env-' + fingerprint(JSON.stringify({ oauthHost, baseUrl })).slice(0, 16)
  const saved = json(path.join(root, 'credentials', key + '.json'))
  const user = oauthIdentity(saved?.access_token, saved?.refresh_token, saved?.expires_at)
  if (user) return { identity: JSON.stringify([root, key, user]), authKind: 'oauth', env }
}

function hermesCredentials(root: string, provider: string) {
  const store = json(path.join(root, 'auth.json'))
  const pool = isRecord(store?.credential_pool) ? store.credential_pool : {}
  const providers = isRecord(store?.providers) ? store.providers : {}
  const selected = provider || asString(store?.active_provider)
  const names = selected && selected !== 'auto' ? [selected] : [...new Set([...Object.keys(pool), ...Object.keys(providers)])]
  const identities = new Set<string>()
  for (const name of names) {
    const entries = Array.isArray(pool[name]) ? pool[name] : []
    for (const entry of [...entries, providers[name]]) {
      if (!isRecord(entry)) continue
      const tokens = isRecord(entry.tokens) ? entry.tokens : entry
      const access = asString(tokens.access_token)
      if (!access) continue
      const identity = entry.auth_type === 'api_key' ? fingerprint(access) :
        oauthIdentity(access, tokens.refresh_token, tokens.expires_at_ms ?? tokens.expires_at, tokens.account_id, entry.id)
      if (identity) identities.add(JSON.stringify([name, identity]))
    }
  }
  return [...identities].sort()
}

// OpenCode also keeps conversations in this DB. Read only its credential rows,
// without copying it or opening any tables holding conversation history.
function openCodeCredentials(root: string, db: string, content: string) {
  const file = path.resolve(root, db)
  let store: unknown
  if (content) {
    store = parse(content)
  } else if (checkDatabase(file)) {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')!
    const database = new DatabaseSync(file, { readOnly: true })
    try {
      if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credential'").get()) return []
      const rows = database.prepare('SELECT integration_id, value FROM credential').all()
      store = Object.fromEntries(rows.map(row => [row.integration_id, parse(asString(row.value))]))
    } finally { database.close() }
  } else {
    store = json(path.join(root, 'auth.json'))
  }
  const identities: string[] = []
  if (!isRecord(store)) return identities
  for (const [name, entry] of Object.entries(store)) {
    if (!name.trim() || !isRecord(entry)) continue
    const key = asString(entry.key)
    const token = asString(entry.token)
    let identity: string | undefined
    if (entry.type === 'oauth' && typeof entry.refresh === 'string' && typeof entry.expires === 'number') {
      identity = oauthIdentity(entry.access, entry.refresh, entry.expires, entry.accountId)
    } else if (entry.type === 'wellknown' && key && token) {
      identity = fingerprint(token)
    } else if ((entry.type === 'api' || entry.type === 'key') && key) {
      identity = fingerprint(key)
    }
    if (identity) identities.push(JSON.stringify([name, identity]))
  }
  return identities.sort()
}

function fromKey(name: string, value: string, authKind: AgentAccountAuthKind = 'api-key'): LocalLogin | undefined {
  const identity = authKind === 'oauth' ? oauthIdentity(value) : fingerprint(value)
  if (identity) return { identity, authKind, env: { [name]: value } }
}

// Only pass this CLI's own settings and credential variables. No shell sourcing,
// login command or copy of the user's profile. The CLI verifies the selected store.
export function readLocalExternal(provider: CliAccountProvider): LocalLogin | undefined {
  const home = homedir()
  const source = process.env
  const value = (key: string) => source[key]?.trim()
  const dir = (key: string, fallback: string) => value(key) || path.join(home, fallback)
  const native = { HOME: home, USERPROFILE: home }
  const candidate = (root: string, env: Record<string, string>, user?: string | null): LocalLogin | undefined => {
    if (!directoryExists(root)) return
    return { identity: JSON.stringify([root, user || null]), env, requiresProbe: true }
  }

  if (usesProviderKey(provider)) {
    const oauth = provider === 'workbuddy' && !!value('CODEBUDDY_AUTH_TOKEN')
    const variable = oauth ? 'CODEBUDDY_AUTH_TOKEN' : KEY_PROVIDERS[provider].variable
    const key = value(variable)
    if (key) {
      const login = fromKey(variable, key, oauth ? 'oauth' : 'api-key')
      if (login?.env && provider === 'workbuddy' && value('CODEBUDDY_INTERNET_ENVIRONMENT')) {
        login.env.CODEBUDDY_INTERNET_ENVIRONMENT = value('CODEBUDDY_INTERNET_ENVIRONMENT')!
      }
      return login
    }
  }

  switch (provider) {
    case 'claude': {
      if (value('ANTHROPIC_API_KEY')) return fromKey('ANTHROPIC_API_KEY', value('ANTHROPIC_API_KEY')!)
      if (value('CLAUDE_CODE_OAUTH_TOKEN')) return fromKey('CLAUDE_CODE_OAUTH_TOKEN', value('CLAUDE_CODE_OAUTH_TOKEN')!, 'oauth')
      const root = dir('CLAUDE_CONFIG_DIR', '.claude')
      const account = json(path.join(value('CLAUDE_CONFIG_DIR') ? root : home, '.claude.json'))?.oauthAccount
      // Setting CLAUDE_CONFIG_DIR even to the default changes Claude's macOS Keychain service.
      const login = candidate(root, { ...native, CLAUDE_CONFIG_DIR: value('CLAUDE_CONFIG_DIR') || '' },
        JSON.stringify([account?.organizationUuid, account?.accountUuid || account?.emailAddress]))
      return login && { ...login, email: asString(account?.emailAddress), authKind: 'oauth' }
    }
    case 'hermes': {
      let root = dir('HERMES_HOME', '.hermes')
      const name = !value('HERMES_HOME') && readPrivate(path.join(root, 'active_profile'))?.trim()
      if (name && name !== 'default') {
        if (!/^[a-zA-Z0-9_-]+$/.test(name)) return
        root = path.join(root, 'profiles', name)
      }
      const backend = value('HERMES_INFERENCE_PROVIDER') || ''
      const credentials = hermesCredentials(root, backend)
      if (!credentials.length) return
      return { identity: JSON.stringify([root, credentials]), env: { HERMES_HOME: root, HERMES_INFERENCE_PROVIDER: backend } }
    }
    case 'kimi': return kimiLogin(dir('KIMI_CODE_HOME', '.kimi-code'))
    case 'cursor': {
      if (value('CURSOR_API_KEY')) return fromKey('CURSOR_API_KEY', value('CURSOR_API_KEY')!)
      const config = dir('XDG_CONFIG_HOME', '.config')
      const appData = dir('APPDATA', 'AppData/Roaming')
      const authDir = process.platform === 'win32' ? path.join(appData, 'Cursor') :
        process.platform === 'darwin' ? path.join(home, '.cursor') : path.join(config, 'cursor')
      const root = value('CURSOR_CONFIG_DIR') || authDir
      const token = asString(json(path.join(authDir, 'auth.json'))?.accessToken)
      const user = token ? asString(decodeJwtPayload(token)?.sub) : null
      return candidate(directoryExists(authDir) ? authDir : root, {
        ...native, ...(process.platform === 'win32' ? { APPDATA: appData } : {}),
        XDG_CONFIG_HOME: config, CURSOR_CONFIG_DIR: root, CURSOR_DATA_DIR: value('CURSOR_DATA_DIR') || root,
        AGENT_CLI_CREDENTIAL_STORE: value('AGENT_CLI_CREDENTIAL_STORE') || ''
      }, user)
    }
    case 'opencode': {
      const data = dir('XDG_DATA_HOME', '.local/share')
      const config = dir('XDG_CONFIG_HOME', '.config')
      const root = path.join(data, 'opencode')
      const db = value('OPENCODE_DB') || 'opencode.db'
      const content = value('OPENCODE_AUTH_CONTENT') || ''
      const credentials = openCodeCredentials(root, db, content)
      if (!credentials.length) return
      return { identity: JSON.stringify([root, db, credentials]), env: {
        XDG_DATA_HOME: data, XDG_STATE_HOME: dir('XDG_STATE_HOME', '.local/state'),
        XDG_CONFIG_HOME: config, OPENCODE_CONFIG_DIR: value('OPENCODE_CONFIG_DIR') || path.join(config, 'opencode'),
        OPENCODE_DB: db, OPENCODE_AUTH_CONTENT: content } }
    }
    case 'copilot': {
      const root = dir('COPILOT_HOME', '.copilot')
      return candidate(root, { ...native, COPILOT_HOME: root, GH_CONFIG_DIR: dir('GH_CONFIG_DIR', '.config/gh') })
    }
    case 'qoder': {
      const root = dir('QODER_CONFIG_DIR', '.qoder')
      return candidate(root, { ...native, QODER_CONFIG_DIR: root })
    }
    case 'kiro': {
      const root = dir('KIRO_HOME', '.kiro')
      return candidate(root, { ...native, KIRO_HOME: root, KIRO_DATA_DIR: value('KIRO_DATA_DIR') || '',
        KIRO_RUNTIME_DIR: value('KIRO_RUNTIME_DIR') || '', XDG_DATA_HOME: dir('XDG_DATA_HOME', '.local/share') })
    }
  }
}
