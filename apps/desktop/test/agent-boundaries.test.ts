import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { agentExecutable, childEnvironment, cliAccountEnv } from '../src/main/agents/agent-environment.js'
import { CodexAppServerAdapter } from '../src/main/agents/codex-adapter.js'
import { AcpAgentConnection } from '../src/main/agents/orca-acp/acp-agent-connection.js'
import { QuotaManager, readCodexAuthCredentials } from '../src/main/agents/quota.js'
import type { AppSettings } from '../src/shared/types.js'

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'agent-boundaries-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

const id = '11111111-2222-4333-8444-555555555555'
function profile(root: string, name = id) {
  const home = join(root, 'managed-accounts', 'codex', name)
  const env = cliAccountEnv('codex', home, { HTTPS_PROXY: 'http://localhost:1234' })
  mkdirSync(env.CODEX_HOME, { recursive: true })
  writeFileSync(join(env.CODEX_HOME, 'auth.json'), '{"tokens":{"access_token":"fixture"}}')
  return env
}

test('account overlays mask ambient grants and reject conflicting ACP flags', t => {
  const root = fixture(t)
  const host = join(root, 'host')
  const base = cliAccountEnv('copilot', join(root, 'app'))
  const inherited = { COPILOT_GITHUB_TOKEN: 'local', IIPARK_BROWSER_TOKEN: 'local', HOME: host }
  const clean = childEnvironment({ ...inherited, ...base }, 'copilot', true)
  assert.equal(clean.COPILOT_GITHUB_TOKEN, undefined)
  assert.equal(clean.IIPARK_BROWSER_TOKEN, undefined)
  const app = childEnvironment({ ...base, COPILOT_GITHUB_TOKEN: 'app' }, 'copilot', true)
  assert.equal(childEnvironment({ ...app, ...inherited }, 'copilot', true).COPILOT_GITHUB_TOKEN, 'app')
  assert.throws(() => agentExecutable('../other', base))
  assert.throws(() => childEnvironment(base, 'codex'))
  const env = cliAccountEnv('antigravity', join(root, 'agy'))
  for (const args of [['--gemini_dir', host], ['--gemini-dir=' + host], ['--app-data-dir=other']]) {
    assert.throws(() => new AcpAgentConnection({
      command: process.execPath, args, env, cwd: root, onNotification() {}
    }), /Antigravity/)
  }
})

test('quota accepts only managed profiles and launch rejects redirected state', { skip: process.platform === 'win32' }, async t => {
  const root = fixture(t)
  const active = profile(root)
  const signedOut = profile(root, 'signed-out')
  const read = (codexHomeDir: string) => readCodexAuthCredentials({ codexHomeDir })
  assert.equal((await read(active.CODEX_HOME)).authType, 'chatgpt')
  assert.equal((await read(signedOut.CODEX_HOME)).missing, true)
  const host = join(root, 'host')
  mkdirSync(join(host, '.codex'), { recursive: true })
  writeFileSync(join(host, '.codex', 'auth.json'), '{}')
  assert.equal((await read(join(host, '.codex'))).missing, true)
  symlinkSync(host, join(active.CODEX_HOME, 'sessions'))
  assert.throws(() => childEnvironment(active))
  const alias = join(root, 'alias', 'managed-accounts')
  mkdirSync(alias, { recursive: true })
  symlinkSync(join(root, 'managed-accounts', 'codex'), join(alias, 'codex'))
  const linked = cliAccountEnv('codex', join(alias, 'codex', id))
  assert.throws(() => childEnvironment(linked))
  assert.equal((await read(linked.CODEX_HOME)).missing, true)
})

test('late quota failures cannot trigger a credential fallback on the next account', async t => {
  const root = fixture(t)
  let active = profile(join(root, 'a'))
  let reject!: (error: Error) => void
  let requests = 0
  const quota = new QuotaManager({
    getSettings: () => ({ enabledAgents: { codex: true } } as AppSettings),
    getActiveCodexHomeDir: () => active.CODEX_HOME, isWindowActive: () => false,
    readCodexRateLimits: () => new Promise((_, fail) => { reject = fail }),
    fetchImpl: async () => { requests++; throw new Error('offline') }
  })
  t.after(() => quota.dispose())
  const pending = quota.refresh({ provider: 'codex', force: true })
  active = profile(join(root, 'b'))
  quota.onAccountChanged('codex')
  reject(new Error('stale'))
  await pending
  assert.equal(requests, 0)
})

test('Codex startup, reuse, resume and history obey account, workspace and MCP scope',
  { skip: process.platform === 'win32', timeout: 15000 }, async t => {
    const root = fixture(t)
    const command = join(root, 'agent.cjs')
    const workspace = join(root, 'workspace')
    mkdirSync(workspace)
    writeFileSync(command, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path')
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const {id,method,params} = JSON.parse(line)
  if (id === undefined) return
  const env = process.env
  const entry = [method,process.pid,env.HOME,env.IIPARK_BROWSER_URL,process.cwd()]
  fs.appendFileSync(path.join(env.HOME,'events'), JSON.stringify(entry)+'\\n')
  const result = {thread:{id:params.threadId || 'fixture'}}
  console.log(JSON.stringify({id,jsonrpc:'2.0',result}))
})`, { mode: 0o700 })
    const first = profile(join(root, 'first'))
    let active = first
    const adapter = new CodexAppServerAdapter(() => ({
      agentBinaryOverrides: { codex: command }, agentExtraEnv: active
    } as AppSettings), undefined, () => ({
      codexHomeDir: active.CODEX_HOME, agyGeminiDir: join(root, 'agy'), agyAppDataDirName: 'antigravity-cli'
    }), { resolveCodexAccountKey: () => active.HOME })
    t.after(() => adapter.disposeAll())
    const params: Parameters<typeof adapter.sendTurn>[0] = {
      messageId: 'message', text: '', modelId: null, reasoningEffort: null, serviceTier: 'default',
      externalThreadId: null, sessionId: 'session', cwd: workspace, mcpEnv: null, permissionMode: 'ask',
      browserMcp: { token: 'fake', mcpUrl: 'http://localhost/mcp', baseUrl: 'http://localhost/a' },
      callbacks: { onExternalThreadId() {}, onEvent() {} }
    }
    // Stop at the thread RPC. No turn or provider request is submitted.
    const launch = async (externalThreadId?: string) => {
      const input = { ...params, externalThreadId: externalThreadId ?? null }
      const runtime = await adapter['ensureRuntime'](input)
      await adapter['ensureThread'](runtime, input)
      return runtime
    }
    const initial = await launch()
    assert.equal(await launch(), initial)
    assert.equal((await adapter.runForkedTurn({
      parentSessionId: 'session', cwd: workspace, prompt: '', mcpEnv: null
    })).ok, false)
    params.browserMcp!.baseUrl = 'http://localhost/b'
    assert.notEqual(await launch('fixture'), initial)
    assert.equal(await adapter.readSubagentTrace('session', 'child', { cwd: root }), null)
    active = profile(join(root, 'second'))
    assert.equal(await adapter.readSubagentTrace('session', 'child', { cwd: workspace }), null)
    assert.equal(await adapter.compactThread('session'), false)
    await launch()
    const events = (home: string) => readFileSync(join(home, 'events'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    const old = events(first.HOME)
    assert.deepEqual(old.map(row => row[0]), ['initialize', 'thread/start', 'initialize', 'thread/resume'])
    assert.notEqual(old[0][1], old[2][1])
    assert.equal(old[3][3], params.browserMcp!.baseUrl)
    assert.deepEqual(events(active.HOME).map(row => row[0]), ['initialize', 'thread/start'])
  })
