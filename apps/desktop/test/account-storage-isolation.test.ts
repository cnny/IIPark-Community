import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { AgentAccountManager } from '../src/main/agents/accounts.js'
import { cliAccountEnv } from '../src/main/agents/agent-environment.js'
import { readScopedLogin, removeClaudeProfileLogin } from '../src/main/agents/orca-accounts/claude-profile.js'
import { editOpenCodeLogin, verifyOpenCodeLogin } from '../src/main/agents/orca-accounts/opencode.js'
import type { AppSettings } from '../src/shared/types.js'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'account-storage-'))
  const isolatedHome = join(root, 'host-home')
  mkdirSync(isolatedHome, { recursive: true, mode: 0o700 })
  const prevHome = process.env.HOME
  const prevUserProfile = process.env.USERPROFILE
  const prevForceFile = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
  process.env.HOME = isolatedHome
  process.env.USERPROFILE = isolatedHome
  process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUserProfile
    if (prevForceFile === undefined) delete process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
    else process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = prevForceFile
    rmSync(root, { recursive: true, force: true })
  })
  const app = join(root, 'app')
  const outside = join(root, 'outside')
  mkdirSync(outside)
  const marker = join(outside, 'marker')
  writeFileSync(marker, 'untouched')
  const base = join(app, 'managed-accounts')
  const codex = join(base, 'codex')
  const index = join(codex, 'accounts.json')
  const settings = {
    agentBinaryOverrides: { codex: 'mock-login' },
    agentExtraEnv: { PATH: root, HTTPS_PROXY: 'http://proxy.invalid', HOME: outside, OPENAI_API_KEY: 'fake' }
  } as unknown as AppSettings
  function manager() {
    const m = new AgentAccountManager({ userDataPath: app, getSettings: () => settings })
    t.after(() => m.dispose())
    return m
  }
  const id = randomUUID()
  const profileId: string = randomUUID()
  const home = join(codex, profileId)
  const dir = join(home, '.codex')
  const account = { id, profileId, displayName: 'saved', email: 'a@example.invalid', planType: null, workspaceLabel: null,
    providerAccountId: null, providerUserId: null, authKind: 'oauth', createdAt: 1, updatedAt: 1, lastAuthenticatedAt: 1 }
  function seed(accounts = [account]) {
    mkdirSync(codex, { recursive: true })
    writeFileSync(index, JSON.stringify({ activeAccountId: id, accounts }))
  }
  function intact() {
    assert.equal(readFileSync(marker, 'utf8'), 'untouched')
    assert.deepEqual(readdirSync(outside), ['marker'])
  }
  return { root, app, outside, marker, base, codex, index, manager, id, home, dir, account, seed, intact }
}

const provider = 'codex' as const
test('first login, restart, deselect, select and reauthorize preserve profile, config and history', { timeout: 10000 }, async t => {
  const f = fixture(t)
  writeFileSync(join(f.root, 'mock-login'), `#!${process.execPath}
const fs = require('fs'), path = require('path'), env = process.env
if (env.OPENAI_API_KEY || env.HTTPS_PROXY !== 'http://proxy.invalid' || env.CODEX_HOME !== path.join(env.HOME,'.codex')) process.exit(2)
fs.writeFileSync(path.join(env.CODEX_HOME, 'auth.json'), JSON.stringify({email:'a@example.invalid',access_token:path.basename(env.HOME)}))
`, { mode: 0o700 })
  const first = f.manager()
  await first.init()
  assert.throws(() => first.getLaunchEnv(provider))
  assert.equal((await first.addAccount({ provider, mode: 'save-current' })).ok, false)
  const start = await first.addAccount({ provider })
  assert.ok(start.ok, start.error)
  async function completed(m: AgentAccountManager) {
    for (let i = 0; i < 150; i++) {
      const status = (await m.listAccounts()).providers.codex.pendingLogin
      if (!status) return
      assert.ifError(status.error)
      await delay(20)
    }
    assert.fail('mock login timed out')
  }
  await completed(first)
  const accountId = first.getActiveCodexAccountIdSync()!
  const dir = first.getActiveCodexCliHomeDirSync()
  const config = join(dir, 'config.toml')
  assert.match(readFileSync(config, 'utf8'), /"file"/)
  writeFileSync(config, 'model = "preserved"\n')
  writeFileSync(join(dir, 'history.jsonl'), 'preserved')
  await first.dispose()
  const m = f.manager()
  await m.init()
  assert.equal(m.getActiveCodexAccountIdSync(), accountId)
  assert.ok((await m.selectAccount({ provider, accountId: null })).ok)
  assert.ok((await m.selectAccount({ provider, accountId })).ok)
  const next = await m.reauthenticateAccount({ provider, accountId })
  assert.ok(next.ok, next.error)
  await completed(m)
  assert.equal(m.getLaunchEnv(provider).CODEX_HOME, dir)
  assert.equal(m.getActiveCodexAccountIdSync(), accountId)
  assert.equal(JSON.parse(readFileSync(join(dir, 'auth.json'), 'utf8')).access_token, next.loginSessionId)
  assert.equal(readFileSync(config, 'utf8'), 'model = "preserved"\n')
  assert.equal(readFileSync(join(dir, 'history.jsonl'), 'utf8'), 'preserved')
  assert.equal(existsSync(join(f.codex, next.loginSessionId!)), false)
  f.intact()
})

for (const kind of ['ancestor', 'root', 'provider', 'index', 'index-hard', 'traversal', 'duplicate', 'profile', 'config', 'auth', 'keyring']) {
  test('preserves and rejects ' + kind, async t => {
    const f = fixture(t)
    if (kind === 'ancestor') symlinkSync(f.outside, f.app)
    else if (kind === 'root') {
      mkdirSync(f.app)
      symlinkSync(f.outside, f.base)
    } else if (kind === 'provider') {
      mkdirSync(f.base, { recursive: true })
      symlinkSync(f.outside, f.codex)
    } else if (kind.startsWith('index')) {
      mkdirSync(f.codex, { recursive: true })
      if (kind === 'index') symlinkSync(f.marker, f.index)
      else linkSync(f.marker, f.index)
    } else if (kind === 'traversal') f.seed([{ ...f.account, profileId: '../../../outside' }])
    else if (kind === 'duplicate') f.seed([f.account, { ...f.account, id: randomUUID() }])
    else {
      f.seed()
      if (kind === 'profile') symlinkSync(f.outside, f.home)
      else {
        mkdirSync(f.dir, { recursive: true })
        if (kind === 'auth') linkSync(f.marker, join(f.dir, 'auth.json'))
        else {
          writeFileSync(join(f.dir, 'auth.json'), '{}')
          if (kind === 'config') symlinkSync(f.marker, join(f.dir, 'config.toml'))
          else writeFileSync(join(f.dir, 'config.toml'), 'cli_auth_credentials_store = "keyring"')
        }
      }
    }
    const m = f.manager()
    if (kind === 'ancestor' || kind === 'root') await assert.rejects(m.init(), /独立目录/)
    else {
      await m.init()
      assert.throws(() => m.getLaunchEnv(provider))
      for (const action of ['selectAccount', 'removeAccount', 'reauthenticateAccount'] as const) {
        const result = await m[action]({ provider, accountId: f.id })
        assert.equal(result.ok, false)
        assert.match(result.error!, /独立目录/)
      }
      if (kind === 'auth') assert.equal(existsSync(join(f.dir, 'config.toml')), false)
      if (kind === 'keyring') assert.match(readFileSync(join(f.dir, 'config.toml'), 'utf8'), /keyring/)
    }
    f.intact()
  })
}

test('rechecks replaced provider before launch and logout', async t => {
  const f = fixture(t)
  f.seed()
  mkdirSync(f.dir, { recursive: true })
  writeFileSync(join(f.dir, 'auth.json'), '{}')
  const m = f.manager()
  await m.init()
  assert.equal(m.getLaunchEnv(provider).HOME, f.home)
  renameSync(f.codex, f.codex + '-original')
  symlinkSync(f.outside, f.codex)
  assert.throws(() => m.getLaunchEnv(provider))
  assert.equal((await m.logoutAccount({ provider, accountId: f.id })).ok, false)
  f.intact()
})

test('mock Claude keychain uses per-profile service, never queries the default and refuses linked files', async t => {
  const f = fixture(t)
  const calls: string[] = []
  const backend = async (_program: string, args: string[]) => {
    assert.ok(args.includes('-a'))
    calls.push(args[args.indexOf('-s') + 1])
    throw Object.assign(new Error('missing'), { code: 44 })
  }
  for (let i = 0; i < 2; i++) {
    const env = cliAccountEnv('claude', join(f.base, 'claude', randomUUID()))
    mkdirSync(env.CLAUDE_CONFIG_DIR, { recursive: true })
    assert.equal(await readScopedLogin(env, backend), null)
    await removeClaudeProfileLogin(env, backend)
    linkSync(f.marker, join(env.CLAUDE_CONFIG_DIR, '.credentials.json'))
    await assert.rejects(removeClaudeProfileLogin(env, backend), /独立目录/)
  }
  assert.equal(calls.length, 4)
  assert.equal(new Set(calls).size, 2)
  for (const service of calls) assert.match(service, /^Claude Code-credentials-[a-f0-9]{8}$/)
  f.intact()
})

test('OpenCode rejects linked DB and sidecars before SQLite opens them', async t => {
  const f = fixture(t)
  const data = join(f.base, 'opencode', randomUUID(), '.local', 'share')
  const db = join(data, 'opencode', 'opencode.db')
  mkdirSync(join(data, 'opencode'), { recursive: true })
  linkSync(f.marker, db)
  await assert.rejects(verifyOpenCodeLogin(data), /独立目录/)
  renameSync(db, db + '-wal')
  writeFileSync(db, '')
  await assert.rejects(editOpenCodeLogin(db, 'mock'), /独立目录/)
  f.intact()
})

test('Antigravity selects private file storage and refuses a replaced token', async t => {
  const f = fixture(t)
  const provider = 'antigravity'
  const parent = join(f.base, provider)
  const home = join(parent, f.account.profileId)
  const dir = join(home, '.gemini', 'antigravity-cli')
  const token = join(dir, 'antigravity-oauth-token')
  mkdirSync(dir, { recursive: true })
  writeFileSync(token, 'fake')
  writeFileSync(join(parent, 'accounts.json'), JSON.stringify({ activeAccountId: f.id, accounts: [f.account] }))
  const m = f.manager()
  await m.init()
  const env = m.getLaunchEnv(provider)
  assert.equal(env.GEMINI_HOME, join(home, '.gemini'))
  assert.equal(env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1')
  assert.equal(env.AGY_UNIFIED_LOGIN, 'false')
  renameSync(token, token + '.original')
  linkSync(f.marker, token)
  assert.throws(() => m.getActiveAgyIsolationSync())
  assert.equal((await m.removeAccount({ provider, accountId: f.id })).ok, false)
  assert.equal(readFileSync(token + '.original', 'utf8'), 'fake')
  f.intact()
})

test('cancel preserves a replaced staging directory and external marker', async t => {
  const f = fixture(t)
  writeFileSync(join(f.root, 'mock-login'), `#!${process.execPath}\nsetInterval(() => {}, 1000)`, { mode: 0o700 })
  const m = f.manager()
  const start = await m.addAccount({ provider })
  assert.ok(start.ok, start.error)
  const stage = join(f.codex, start.loginSessionId!)
  renameSync(stage, stage + '.original')
  mkdirSync(stage)
  writeFileSync(join(stage, 'replacement'), 'keep')
  const result = await m.cancelLogin({ provider, loginSessionId: start.loginSessionId })
  assert.equal(result.ok, false)
  assert.match(result.error!, /独立目录/)
  assert.equal(readFileSync(join(stage, 'replacement'), 'utf8'), 'keep')
  f.intact()
})
