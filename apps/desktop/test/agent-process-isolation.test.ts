import assert from 'node:assert/strict'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_KINDS } from '@iipark/protocol'
import { AgentAccountManager } from '../src/main/agents/accounts.js'
import { childEnvironment, cliAccountEnv } from '../src/main/agents/agent-environment.js'
import { CodexAppServerAdapter } from '../src/main/agents/codex-adapter.js'
import { readExternalQuota } from '../src/main/agents/external-quota.js'
import { AccountLogin } from '../src/main/agents/orca-accounts/login.js'
import { AcpAgentConnection } from '../src/main/agents/orca-acp/acp-agent-connection.js'
import { acpProcessEnvironment } from '../src/main/agents/orca-acp/acp-launch.js'
import { OrcaCodexConnection } from '../src/main/agents/orca-transport/codex-app-server-connection.js'
import { readCodexAuthCredentials } from '../src/main/agents/quota.js'
import { ProviderManager } from '../src/main/agents/providers.js'
import type { AppSettings } from '../src/shared/types.js'

test('managed CLI, ACP and app-server children and grandchildren stay in the selected profile', {
  skip: process.platform === 'win32', timeout: 30000
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'iipark-child-'))
  const host = join(root, 'host')
  const program = join(root, 'agent.cjs')
  const original = { ...process.env }
  t.after(() => {
    for (const key of Object.keys(overrides)) {
      if (original[key] === undefined) delete process.env[key]
      else process.env[key] = original[key]
    }
    rmSync(root, { recursive: true, force: true })
  })
  mkdirSync(join(host, '.codex'), { recursive: true })
  writeFileSync(join(host, '.codex', 'auth.json'), '{"source":"local"}')
  const poison = {
    HOME: host, USERPROFILE: host, TMPDIR: host, TEMP: host, TMP: host, XDG_CONFIG_HOME: host,
    XDG_DATA_HOME: host, XDG_STATE_HOME: host, XDG_RUNTIME_DIR: host, XDG_CACHE_HOME: host,
    CODEX_HOME: join(host, '.codex'), OPENAI_API_KEY: 'local', GEMINI_API_KEY: 'local',
    GEMINI_HOME: host, CLAUDE_CONFIG_DIR: host, NODE_OPTIONS: '--require=/missing',
    SHELL: program, PATH: host, GITHUB_TOKEN: 'local', GOOGLE_APPLICATION_CREDENTIALS: host,
    IIPARK_MCP_TOKEN: 'local', COPILOT_GITHUB_TOKEN: 'local', NODE_V8_COVERAGE: host
  }
  const overrides = { ...poison, HTTPS_PROXY: 'http://localhost:1234', https_proxy: 'http://localhost:1234',
    HTTP_PROXY: '', http_proxy: '', NO_PROXY: '', no_proxy: '', ALL_PROXY: '', all_proxy: '' }
  Object.assign(process.env, overrides)
  assert.equal(homedir(), host)
  assert.equal(tmpdir(), host)
  writeFileSync(program, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path'), env = process.env
const auth = path.join(env.CODEX_HOME || path.join(env.HOME, '.codex'), 'auth.json')
const source = fs.existsSync(auth) ? JSON.parse(fs.readFileSync(auth)).source : null
const snapshot = { env, source, cwd:process.cwd() }
if (process.argv.includes('child')) {
  fs.writeFileSync(path.join(env.TMPDIR,'grandchild'), 'ok')
  console.log(JSON.stringify(snapshot))
} else {
  const nested = JSON.parse(require('node:child_process').execFileSync(process.execPath,[__filename,'child']))
  const result = {snapshot,nested,args:process.argv.slice(2)}
  fs.writeFileSync(path.join(env.HOME,'seen.json'),JSON.stringify(result))
  if (process.argv.includes('--version')) console.log('1.2.3')
  else if (process.argv.includes('login')) console.log(source ? 'Logged in using ChatGPT' : 'Not logged in')
  else if (process.argv.includes('usage')) console.log('{}')
  else require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,params} = JSON.parse(line)
    result.params = params
    if (id !== undefined) console.log(JSON.stringify({jsonrpc:'2.0',id,result}))
  })
}`, { mode: 0o700 })
  const settings = { agentBinaryOverrides: Object.fromEntries(AGENT_KINDS.map(k => [k, program])),
    enabledAgents: {}, agentExtraEnv: {}, language: 'zh-CN' } as AppSettings
  const manager = new AgentAccountManager({ userDataPath: join(root,'app'), getSettings: () => settings })
  await manager.init()
  assert.throws(() => manager.getLaunchEnv('codex'))
  assert.throws(() => childEnvironment(poison))
  const signedOut = manager.getAgentEnv('codex')
  const id = '11111111-2222-4333-8444-555555555555'
  const accountRoot = join(root, 'existing', 'managed-accounts', 'codex')
  const existing = new AgentAccountManager({ userDataPath: join(root,'existing'), getSettings: () => settings })
  const profile = cliAccountEnv('codex', join(accountRoot, id))
  mkdirSync(profile.CODEX_HOME, { recursive: true })
  writeFileSync(join(profile.CODEX_HOME,'auth.json'), '{"source":"app"}')
  writeFileSync(join(accountRoot, 'accounts.json'), JSON.stringify({ activeAccountId: id, accounts: [{
    id, profileId: id, displayName: null, email: null, planType: null, workspaceLabel: null,
    providerAccountId: null, providerUserId: null, authKind: 'oauth', createdAt: 1, updatedAt: 1, lastAuthenticatedAt: 1
  }] }))
  await existing.init()
  const active = existing.getLaunchEnv('codex')
  assert.equal(active.HOME, profile.HOME)
  const read = (home: string) => JSON.parse(readFileSync(join(home,'seen.json'), 'utf8'))
  const check = (result: ReturnType<typeof read>, home: string, source: string | null = null) => {
    for (const item of [result.snapshot, result.nested]) {
      const env = item.env
      assert.equal(item.source, source)
      assert.equal(env.HOME, home)
      assert.equal(env.USERPROFILE, home)
      for (const key of ['TMPDIR','TEMP','TMP','XDG_CACHE_HOME','XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_STATE_HOME','XDG_RUNTIME_DIR']) {
        assert.ok(env[key].startsWith(home + '/'), key)
      }
      assert.equal(env.HTTPS_PROXY, 'http://localhost:1234')
      assert.equal(env.PATH.split(':').includes(host), false)
      assert.ok(!Object.values(env).includes('local'))
      for (const key of ['NODE_OPTIONS','OPENAI_API_KEY','GEMINI_API_KEY','GOOGLE_APPLICATION_CREDENTIALS','GITHUB_TOKEN']) {
        assert.equal(env[key], undefined)
      }
    }
  }
  let current = manager
  const providers = new ProviderManager({
    getSettings: () => settings, resolveAgentEnv: k => current.getAgentEnv(k), canRun: k => current.canRun(k),
    resolveCodexCliHomeDir: () => current.getActiveCodexCliHomeDirSync()
  })
  await providers.refresh({ agentType: 'codex' })
  check(read(signedOut.HOME), signedOut.HOME)
  current = existing
  const status = await providers.refresh({ agentType: 'codex', probeAuth: true })
  assert.equal(status.find(s => s.id === 'codex')?.authStatus, 'authenticated')
  check(read(active.HOME), active.HOME, 'app')
  assert.ok(read(active.HOME).args.includes('status'))
  const login = new AccountLogin('codex', program, signedOut, {
    accountId: null, loginSessionId: 'test', kind: 'add', startedAt: Date.now()
  }, {}, null, () => {})
  login.start()
  try {
    await new Promise<void>((resolve, reject) => {
      const poll = () => login.status.error ? reject(new Error(login.status.error)) :
        login.status.ready ? resolve() : setTimeout(poll, 10)
      poll()
    })
    check(read(signedOut.HOME), signedOut.HOME)
    assert.ok(read(signedOut.HOME).args.includes('--device-auth'))
  } finally { await login.cancel() }
  const activeIsolation = {
    codexHomeDir: active.CODEX_HOME, agyGeminiDir: existing.getAgentEnv('antigravity').GEMINI_HOME,
    agyAppDataDirName: 'antigravity-cli'
  }
  const adapter = new CodexAppServerAdapter(() => ({ ...settings, agentExtraEnv: active }), undefined,
    () => activeIsolation, { resolveCodexAccountKey: () => 'existing' })
  await adapter.readRateLimits()
  check(read(active.HOME), active.HOME, 'app')
  await assert.rejects(adapter.readRateLimits(undefined, { ...activeIsolation, codexHomeDir: signedOut.CODEX_HOME }))
  const client = new OrcaCodexConnection({
    command: program, args: [], env: {
      ...childEnvironment({ ...active, IIPARK_MCP_TOKEN: 'app' }, 'codex', true), ...poison
    },
    cwd: active.HOME, onNotification() {}
  })
  try {
    const result = await client.request<any>('thread/resume', {})
    check(result, active.HOME, 'app')
    assert.equal(result.nested.env.IIPARK_MCP_TOKEN, 'app')
  } finally { await client.dispose() }
  for (const kind of [...AGENT_KINDS, 'acp-private'] as const) {
    if (kind === 'codex') continue
    const base = cliAccountEnv(kind, join(root, kind))
    const env = await acpProcessEnvironment({ ...base, IIPARK_BROWSER_TOKEN: 'authorized',
      ...(kind === 'copilot' ? { COPILOT_GITHUB_TOKEN: 'app' } : {}) })
    if (kind === 'antigravity') {
      env.GEMINI_HOME = join(base.HOME,'session-gemini','0123456789abcdef')
      mkdirSync(env.GEMINI_HOME, { recursive: true })
    }
    const acp = new AcpAgentConnection({ command: program, args: [], cwd: host,
      env: { ...env, TEMP: host, HOME: host, NODE_OPTIONS: poison.NODE_OPTIONS,
        IIPARK_BROWSER_TOKEN: 'local', IIPARK_MCP_TOKEN: 'local', COPILOT_GITHUB_TOKEN: 'local' }, onNotification() {} })
    try {
      const result = await acp.request<any>('session/new', { cwd: host })
      assert.equal(result.params.cwd, base.TMPDIR)
      assert.equal(realpathSync(result.snapshot.cwd), realpathSync(base.TMPDIR))
      check(result, base.HOME)
      assert.equal(result.nested.env.IIPARK_BROWSER_TOKEN, 'authorized')
      assert.equal(result.snapshot.env.COPILOT_GITHUB_TOKEN, kind === 'copilot' ? 'app' : undefined)
      if (kind === 'antigravity') {
        assert.equal(result.nested.env.GEMINI_HOME, env.GEMINI_HOME)
        assert.equal(result.nested.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE, '1')
      }
    } finally { await acp.dispose() }
    if (kind === 'hermes') {
      await readExternalQuota(kind, program, base, async () => null)
      check(read(base.HOME), base.HOME)
    }
  }
  const agy = cliAccountEnv('antigravity', join(root, 'antigravity'))
  const usage = new ProviderManager({ getSettings: () => settings, resolveAgentEnv: () => agy, canRun: () => true })
  const isolation = { agyGeminiDir: agy.GEMINI_HOME, agyAppDataDirName: 'antigravity-cli' }
  assert.equal((await usage.probeAgyUsage({ isolation, allowPrintFallback: false })).ok, true)
  check(read(agy.HOME), agy.HOME)
  assert.ok(read(agy.HOME).args.includes(agy.GEMINI_HOME))
  assert.equal((await usage.probeAgyUsage({ isolation: { ...isolation, agyGeminiDir: host } })).ok, false)
  const alias = cliAccountEnv('codex', join(root, 'alias'))
  mkdirSync(alias.CODEX_HOME, { recursive: true })
  symlinkSync(join(host, '.codex', 'auth.json'), join(alias.CODEX_HOME, 'auth.json'))
  assert.throws(() => childEnvironment(alias))
  const linked = cliAccountEnv('codex', join(root, 'linked'))
  mkdirSync(linked.HOME)
  symlinkSync(host, linked.TMPDIR)
  assert.throws(() => childEnvironment(linked))
  symlinkSync(poison.CODEX_HOME, linked.CODEX_HOME)
  assert.equal((await readCodexAuthCredentials({ codexHomeDir: linked.CODEX_HOME })).missing, true)
  assert.equal(readFileSync(join(host,'.codex','auth.json'),'utf8'), '{"source":"local"}')
  const local = JSON.parse(execFileSync(process.execPath, [program,'child'], {
    env: { HOME: host, TMPDIR: host }, cwd: host, encoding: 'utf8'
  }))
  assert.equal(local.source, 'local')
  assert.equal(read(active.HOME).nested.source, 'app')
  assert.equal(readFileSync(join(active.CODEX_HOME,'auth.json'),'utf8'), '{"source":"app"}')
})
