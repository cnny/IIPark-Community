import { homedir } from 'node:os'
import path from 'node:path'
import { agyKeychainItemIdentity, parseAgyCredential, shouldForceFileKeyring } from '../agy-credentials.js'
import { uiError } from '../../ui-error.js'
import { writeLocalLoginFile, type LocalLogin } from './local-login.js'
import { privateFile, readPrivate } from './private-path.js'

const app = 'antigravity-cli'
const unifiedMarker = 'antigravity-unified-session'
const fileMarker = 'antigravity-oauth-token-unified-session'

function fileLogin(file: string) {
  const contents = readPrivate(file)
  if (!contents) return
  const grant = parseAgyCredential(contents)
  const email = grant.identity?.email ?? grant.hintEmail
  const identity = grant.identity?.subject ?? email?.toLowerCase()
  if (identity) return { grant, email, identity }
}

function usableLogin(file: string, now: number) {
  const login = fileLogin(file)
  if (login && (login.grant.refreshToken || (login.grant.accessTokenExpiresAt ?? Infinity) > now)) return login
}

function activeSlot(now: number) {
  const home = path.join(homedir(), '.gemini')
  const cli = path.join(home, app)
  const forceFile = shouldForceFileKeyring(process.env)
  const unified = ['', '1', 'true', 'on'].includes(process.env.AGY_UNIFIED_LOGIN?.trim().toLowerCase() ?? '') &&
    !!privateFile(forceFile ? path.join(cli, fileMarker) : path.join(home, unifiedMarker))
  const marker = privateFile(path.join(cli, 'cache', 'antigravity-keyring-unavailable'))
  const unavailable = marker && now - marker.mtimeMs >= -5000 && now - marker.mtimeMs < 3600000
  return { cli, unified, keyring: process.platform === 'darwin' && !forceFile && !unavailable }
}

export async function readLocalAgy(now: number): Promise<LocalLogin | undefined> {
  try {
    const { cli, unified, keyring } = activeSlot(now)
    // An old credential can still exist after agy switches to unified login.
    const sameSlot = () => {
      try {
        const current = activeSlot(Date.now())
        return cli === current.cli && unified === current.unified && keyring === current.keyring
      } catch { return false }
    }
    const loginMode = { AGY_UNIFIED_LOGIN: String(unified) }
    if (keyring) {
      const identity = await agyKeychainItemIdentity(unified)
      if (identity) return {
        identity, authKind: 'oauth', env: { ...loginMode, AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '' }, isCurrent: sameSlot,
        prepare(env) {
          if (!sameSlot()) throw uiError('accountChanged', new Error('账号已切换。'))
          if (unified) writeLocalLoginFile(path.join(env.GEMINI_HOME!, unifiedMarker), '')
        }
      }
    }

    // Like Orca's session slots, let agy renew a complete file login in the
    // isolated profile. Never replace a newer renewal with an older host copy.
    const tokenFile = unified ? 'antigravity-oauth-token-unified' : 'antigravity-oauth-token'
    const source = path.join(cli, tokenFile)
    const login = usableLogin(source, now)
    if (!login) return
    const { identity, email } = login
    const currentLogin = () => {
      try {
        if (!sameSlot()) return
        const current = usableLogin(source, Date.now())
        if (current?.identity === identity) return current
      } catch { return }
    }
    return {
      identity, email, authKind: 'oauth', env: loginMode,
      isCurrent: () => !!currentLogin(),
      prepare(env) {
        const current = currentLogin()
        if (!current) throw uiError('accountChanged', new Error('账号已切换。'))
        const dir = path.join(env.GEMINI_HOME!, app)
        const destination = path.join(dir, tokenFile)
        const copy = fileLogin(destination)
        if (!copy || copy.identity !== identity ||
            (copy.grant.accessTokenExpiresAt ?? 0) <= (current.grant.accessTokenExpiresAt ?? 0)) {
          writeLocalLoginFile(destination, current.grant.contents)
        }
        if (unified) writeLocalLoginFile(path.join(dir, fileMarker), '')
      }
    }
  } catch {
    return
  }
}
