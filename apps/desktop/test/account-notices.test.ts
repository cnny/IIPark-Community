import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SUPPORTED_LOCALE_CODES as locales, agentName } from '@iipark/protocol'
import { AgentAccountManager } from '../src/main/agents/accounts.js'
import { cliAccountEnv } from '../src/main/agents/agent-environment.js'
import { AccountLogin, accountFailure } from '../src/main/agents/orca-accounts/login.js'
import { unsafeAccount } from '../src/main/agents/orca-accounts/private-path.js'
import { registerIIParkIpc, type IIParkRuntime } from '../src/main/runtime.js'
import { getMainLocale, setMainLocale } from '../src/main/i18n.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import type { AgentAccountsState, AgentAccountLoginStartResult, AgentAccountMutationResult, AgentProvider, AppSettings,
  ListAgentAccountsOptions, ProviderAccountsSnapshot } from '../src/shared/types.js'
import { mainNoticeText, captureMainMessage, displayMainMessage, uiError } from '../src/shared/main-display.js'
import { providersMessages } from '../src/shared/messages/providers.js'
import type { MainNotice } from '../src/shared/messages/main.js'
import { accountErrorText } from '../src/renderer/state/useLocalizedError.js'

async function fixture(t: TestContext) {
  const root = await fs.mkdtemp(fileURLToPath(new URL('./.account-notices-', import.meta.url)))
  const isolatedHome = join(root, 'home')
  await fs.mkdir(isolatedHome, { recursive: true, mode: 0o700 })
  const prevHome = process.env.HOME
  const prevUserProfile = process.env.USERPROFILE
  const prevForceFile = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
  process.env.HOME = isolatedHome
  process.env.USERPROFILE = isolatedHome
  process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
  const original = getMainLocale()
  setMainLocale('pt-BR')
  const program = join(root, 'simulation')
  const codex = join(root, 'managed-accounts', 'codex')
  const index = join(codex, 'accounts.json')
  const managers: AgentAccountManager[] = []
  t.after(async () => {
    setMainLocale(original)
    if (prevHome === undefined) delete process.env.HOME
    else process.env.HOME = prevHome
    if (prevUserProfile === undefined) delete process.env.USERPROFILE
    else process.env.USERPROFILE = prevUserProfile
    if (prevForceFile === undefined) delete process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
    else process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = prevForceFile
    await Promise.all(managers.map(m => m.dispose()))
    await fs.rm(root, { recursive: true, force: true })
  })
  const open = (binary = program) => {
    const manager = new AgentAccountManager({
      userDataPath: root, getSettings: () => ({} as AppSettings), now: () => 12345,
      resolveDetectedBinary: () => binary,
      fetchImpl: async () => assert.fail('Unexpected network request')
    })
    managers.push(manager)
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>()
    registerIIParkIpc({ handle(id, handler) {
      handlers.set(id, async input => structuredClone(await handler(null!, structuredClone(input))))
    } }, { accountManager: manager } as IIParkRuntime, {} as never)
    const list = (input?: ListAgentAccountsOptions) =>
      handlers.get(IIPARK_IPC.PROVIDERS_ACCOUNTS)!(input) as Promise<AgentAccountsState>
    const attempt = (provider: AgentProvider) =>
      handlers.get(IIPARK_IPC.PROVIDERS_ADD_ACCOUNT)!({ provider }) as Promise<AgentAccountLoginStartResult>
    const finish = (provider: AgentProvider, loginSessionId: string, code?: string) =>
      handlers.get(IIPARK_IPC.PROVIDERS_FINISH_LOGIN)!({ provider, loginSessionId, code }) as Promise<AgentAccountMutationResult>
    return { manager, list, attempt, finish }
  }
  return { open, program, codex, index }
}

function checkNotice(profile: ProviderAccountsSnapshot, key: MainNotice, value?: string) {
  const original = structuredClone(profile)
  assert.equal(profile.supported, false)
  assert.ok(profile.unsupportedReason && captureMainMessage(profile.unsupportedReasonNotice))
  if (profile.loadError) {
    assert.equal(profile.loadError, profile.unsupportedReason)
    assert.equal(profile.loadErrorNotice, profile.unsupportedReasonNotice)
  } else assert.ok(!Object.hasOwn(profile, 'loadErrorNotice'))
  for (const locale of [...locales, ...locales.slice().reverse()]) {
    setMainLocale(locale)
    assert.equal(accountErrorText(locale, profile), mainNoticeText(locale, key, value))
  }
  assert.deepEqual(profile, original)
}

function checkClear(profile: ProviderAccountsSnapshot) {
  assert.equal(profile.supported, true)
  assert.equal(profile.loadError, undefined)
  assert.equal(profile.unsupportedReason, null)
  assert.ok(!Object.hasOwn(profile, 'loadErrorNotice'))
  assert.ok(!Object.hasOwn(profile, 'unsupportedReasonNotice'))
  assert.equal(accountErrorText('ar', profile), null)
}

test('account file failures reach IPC and subscribers, keep the diagnostic, and clear on a clean restart', async t => {
  const { open, codex, index } = await fixture(t)
  const { manager, list } = open()
  const updates: AgentAccountsState[] = []
  t.after(manager.subscribe(state => { updates.push(structuredClone(state)) }))
  checkClear((await list()).providers.codex)
  await fs.writeFile(index, '{invalid', { mode: 0o600 })
  const state = await list({ provider: 'codex', refresh: true })
  const snapshot = state.providers.codex
  assert.equal(updates.length, 1)
  assert.deepEqual(updates[0].providers.codex, snapshot)
  assert.equal(snapshot.loadError, manager.getLoadError('codex'))
  assert.match(snapshot.loadError!, /原文件已保留/)
  assert.equal(snapshot.activeAccountId, null)
  assert.equal(manager.canRun('codex'), false)
  checkNotice(snapshot, 'accountRecords', agentName('codex'))
  checkClear(state.providers.antigravity)
  assert.equal(await fs.readFile(index, 'utf8'), '{invalid')
  await manager.dispose()
  const second = open()
  checkNotice((await second.list()).providers.codex, 'accountRecords', agentName('codex'))
  await fs.writeFile(join(codex, 'accounts.json'), JSON.stringify({ accounts: [], activeAccountId: null }))
  // A load fault intentionally remains latched in the current manager.
  checkNotice((await second.list({ refresh: true, provider: 'codex' })).providers.codex, 'accountRecords', agentName('codex'))
  await second.manager.dispose()
  checkClear((await open().list()).providers.codex)
})

test('an unusable synthetic profile reports an isolation notice, then refresh removes both reason and marker', async t => {
  const { open, codex, index } = await fixture(t)
  const id = '00000000-0000-4000-8000-000000000001'
  await fs.mkdir(codex, { recursive: true })
  await fs.writeFile(join(codex, id), 'not a profile directory')
  await fs.writeFile(index, JSON.stringify({ activeAccountId: null, accounts: [{
    id, profileId: id, displayName: null, email: null, planType: null, workspaceLabel: null,
    providerAccountId: null, providerUserId: null, authKind: 'unknown', createdAt: 1, updatedAt: 1, lastAuthenticatedAt: null
  }] }))
  const { list, manager } = open()
  const snapshot = (await list()).providers.codex
  assert.equal(snapshot.loadError, undefined)
  assert.equal(snapshot.unsupportedReason, unsafeAccount)
  assert.throws(() => manager.getLaunchEnv('codex'), { message: unsafeAccount })
  checkNotice(snapshot, 'accountOwnership')
  await fs.unlink(join(codex, id))
  checkClear((await list({ provider: 'codex', refresh: true })).providers.codex)
})

test('isolation probes return only app-owned notices and discard stale markers on an external failure', async t => {
  const { open, program } = await fixture(t)
  const { list, attempt } = open()
  // Never execute a binary or enter login. Feed the real probe isolated process events.
  let outcome: 'start' | 'exit' | 'help' | 'version' | 'options' = 'start'
  const spawn = t.mock.method(childProcess, 'spawn', (file: string, args: string[]) => {
    assert.equal(file, program)
    assert.ok(args.includes('--help') || args.includes('--version'))
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { on() {}, end() {} }
    })
    queueMicrotask(() => {
      if (outcome === 'start') return child.emit('error', new Error('test'))
      if (args.includes('--version')) child.stdout.emit('data', Buffer.from(outcome === 'version' ? '1.0.0' : '1.5.16'))
      child.emit('close', outcome === 'exit' ? 1 : 0)
    })
    return child
  })
  syncBuiltinESMExports()
  t.after(() => { spawn.mock.restore(); syncBuiltinESMExports() })
  await fs.writeFile(program, 'non-native test fixture', { mode: 0o700 })
  const agy = 'antigravity' as const
  const initial = await attempt(agy)
  assert.equal(initial.ok, false)
  assert.equal(initial.error, initial.state.providers[agy].unsupportedReason)
  assert.equal(initial.mainNotice, initial.state.providers[agy].unsupportedReasonNotice)
  checkNotice(initial.state.providers[agy], 'agyDirect')
  assert.equal(spawn.mock.callCount(), 0)
  const header = process.platform === 'darwin' ? 'cffaedfe' : process.platform === 'win32' ? '4d5a0000' : '7f454c46'
  await fs.writeFile(program, Buffer.from(header, 'hex'))
  for (const [mode, provider, key] of [
    ['start', 'opencode', 'accountLaunch'], ['exit', 'opencode', 'accountUpgrade'],
    ['help', 'opencode', 'openCodeStandalone'], ['version', agy, 'agyVersion'], ['options', agy, 'agyVerify']
  ] as const) {
    outcome = mode
    const result = await attempt(provider)
    assert.equal(result.ok, false)
    assert.equal(result.state.providers[provider].pendingLogin, null)
    assert.equal(result.error, result.state.providers[provider].unsupportedReason)
    assert.equal(result.mainNotice, result.state.providers[provider].unsupportedReasonNotice)
    checkNotice(result.state.providers[provider], key)
    checkNotice((await list()).providers[provider], key)
  }
  const originalOpen = fs.open
  let diagnostic = initial.error!
  const openFile = t.mock.method(fs, 'open', async (...args: Parameters<typeof originalOpen>) => {
    if (args[0] === program) throw new Error(diagnostic)
    return originalOpen(...args)
  })
  syncBuiltinESMExports()
  t.after(() => { openFile.mock.restore(); syncBuiltinESMExports() })
  for (const raw of [initial.error!, 'external · 王 $& {{value}}\nعربي', initial.state.providers[agy].unsupportedReasonNotice!]) {
    diagnostic = raw
    const result = await attempt(agy)
    assert.equal(result.error, raw)
    assert.ok(!Object.hasOwn(result, 'mainNotice'))
    const profile = result.state.providers[agy]
    assert.equal(profile.unsupportedReason, raw)
    assert.ok(!Object.hasOwn(profile, 'unsupportedReasonNotice'))
    for (const locale of locales) assert.equal(accountErrorText(locale, profile), raw)
  }
  checkClear((await list({ refresh: true, provider: agy })).providers[agy])
  checkNotice((await list()).providers.opencode, 'openCodeStandalone')
})

function checkResult(result: { error?: string; mainNotice?: string }, key: MainNotice, value?: string) {
  assert.ok(result.error && result.mainNotice)
  for (const locale of [...locales, 'en', 'zh-CN'] as const) {
    assert.equal(displayMainMessage(locale, result.mainNotice), mainNoticeText(locale, key, value))
  }
}

test('login process events retain only tagged diagnostics, without starting a CLI', async t => {
  const { program } = await fixture(t)
  const stream = () => Object.assign(new EventEmitter(), { setEncoding() {} })
  const child = () => Object.assign(new EventEmitter(), { stdin: stream(), stdout: stream(), stderr: stream() })
  let proc = child()
  const spawn = t.mock.method(childProcess, 'spawn', (_: unknown, args: string[]) => {
    if (args[0] === 'acp') throw new Error('mock spawn error')
    return proc
  })
  syncBuiltinESMExports()
  t.after(() => { spawn.mock.restore(); syncBuiltinESMExports() })
  for (const key of ['loginExpired', 'loginDuplicate', 'accountLaunch', 'loginIsolation', 'loginFailed'] as const) {
    proc = child()
    const provider = key === 'loginIsolation' ? 'antigravity' : 'cursor'
    const login = new AccountLogin(provider, program, cliAccountEnv(provider, program),
      { loginSessionId: 'mock', accountId: null, kind: 'add', startedAt: 1 }, {}, null, () => {})
    login.start()
    try {
      if (key === 'loginExpired') (login['timer'] as unknown as { _onTimeout(): void })._onTimeout()
      if (key === 'loginDuplicate') {
        proc.stdout.emit('data', 'https://cursor.com/mock1 ')
        proc.stderr.emit('data', 'https://cursor.com/mock2 ')
      }
      if (key === 'accountLaunch') proc.emit('error', new Error('external'))
      if (key === 'loginIsolation') proc.stderr.emit('data', 'unknown command "login"')
      proc.emit('close', 1)
      checkResult(login.status, key, key === 'loginFailed' ? agentName(provider) : undefined)
      const { error, mainNotice } = login.status
      assert.deepEqual(accountFailure(login.pendingError), { error, mainNotice })
      login.recordFailure(new Error(error))
      assert.equal(login.status.error, error)
      assert.ok(!Object.hasOwn(login.status, 'mainNotice'))
      assert.deepEqual(accountFailure(login.pendingError), { error })
    } finally {
      proc.emit('close', 1)
      await login.cancel()
    }
  }
})

test('pending login and mutation results keep the same source through IPC, and clear on restart', async t => {
  const { program, open } = await fixture(t)
  await fs.writeFile(program, 'mock only', { mode: 0o700 })
  const { manager, attempt, list, finish } = open()
  t.mock.method(AccountLogin.prototype, 'start', () => {})
  checkResult(await attempt('workbuddy'), 'loginRegion')
  checkResult(await finish('codex', 'missing'), 'loginMissing')
  const { loginSessionId: id } = await attempt('codex')
  assert.ok(id)
  checkResult(await finish('codex', id), 'loginBrowser')
  checkResult(await finish('codex', id, 'invalid input'), 'loginCode')
  checkResult(await finish('codex', id, 'unused'), 'loginNoCode')
  const login = manager['pending'].get('codex')!
  login.status.ready = true
  manager['verify'] = async () => { throw uiError('loginIncomplete', new Error('diagnostic'), 'Codex') }
  const result = await finish('codex', id)
  assert.equal(result.error, 'diagnostic')
  checkResult(result, 'loginIncomplete', 'Codex')
  const pending = (await list()).providers.codex.pendingLogin!
  assert.equal(pending.error, result.error)
  assert.equal(pending.mainNotice, result.mainNotice)
  setMainLocale('ja')
  checkResult(await finish('codex', id), 'loginIncomplete', 'Codex')
  login.recordFailure(new Error(result.error))
  const raw = await finish('codex', id)
  assert.equal(raw.error, result.error)
  assert.equal(raw.mainNotice, undefined)
  assert.equal(raw.state.providers.codex.pendingLogin?.mainNotice, undefined)
  const restarted = (await attempt('codex')).state.providers.codex.pendingLogin!
  assert.ok(restarted && restarted.loginSessionId !== id)
  assert.equal(restarted.error, undefined)
  assert.equal(restarted.mainNotice, undefined)
})

test('WorkBuddy region metadata requires an explicit region and an actual fallback label', async t => {
  const { manager, list } = (await fixture(t)).open()
  await list()
  const store = manager['stores'].get('workbuddy')!
  for (const [loginProvider, displayName, email] of [
    ['internal', null, null], ['international', null, null], [undefined, null, null],
    ['internal', 'WorkBuddy · 中国版', null], ['international', null, 'custom@example.invalid']
  ] as const) {
    const id = '00000000-0000-4000-8000-00000000000' + store.accounts.length
    store.accounts.push({ loginProvider, displayName, email, id, profileId: id,
      planType: null, workspaceLabel: null, providerAccountId: null, providerUserId: null,
      authKind: 'unknown', createdAt: 1, updatedAt: 1, lastAuthenticatedAt: null })
  }
  const { accounts } = (await list()).providers.workbuddy
  assert.deepEqual(accounts.map(row => row.label), ['WorkBuddy · 中国版', 'WorkBuddy · 国际版',
    'WorkBuddy · 国际版', 'WorkBuddy · 中国版', 'custom@example.invalid'])
  for (const [i, key] of ['providers.china', 'providers.international'].entries()) {
    const marker = accounts[i]!.labelNotice
    assert.ok(marker)
    for (const locale of locales) {
      assert.equal(displayMainMessage(locale, marker), 'WorkBuddy · ' + providersMessages[key as keyof typeof providersMessages][locale])
    }
  }
  for (const account of accounts.slice(2)) assert.ok(!Object.hasOwn(account, 'labelNotice'))
})

test('resolution errors from the account environment keep their cause, including external file errors', async t => {
  const { open, program } = await fixture(t)
  const invalid = await open('./relative/program').attempt('codex')
  assert.equal(invalid.error, '请指定代理程序的绝对路径或命令名')
  checkResult(invalid, 'loginExecutable')
  const { manager, attempt } = open()
  const missing = await attempt('codex')
  assert.ok(missing.error?.includes(program))
  assert.equal(missing.mainNotice, undefined)
  assert.throws(() => manager.getLaunchEnv('codex'), error => {
    checkResult(accountFailure(error), 'signIn', agentName('codex'))
    return true
  })
  checkResult(accountFailure(undefined), 'accountFailed')
})
