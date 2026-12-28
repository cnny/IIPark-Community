import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { IpcMain } from 'electron'
import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { CodexAppServerAdapter } from '../src/main/agents/codex-adapter.js'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import { CompanyServiceBase } from '../src/main/company/service-base.js'
import { buildTaskDetail, linkedTaskContext } from '../src/main/company/task-detail.js'
import { readRobotTrace } from '../src/main/company/robot-trace.js'
import { getMainLocale, setMainLocale, tMain } from '../src/main/i18n.js'
import { turnFailure, uiFailure } from '../src/main/ui-error.js'
import { sessionErrorText } from '../src/renderer/state/useLocalizedError.js'
import type { RobotTraceResult, TaskDetail } from '../src/shared/company.js'
import { displayMainMessage, mainNoticeText } from '../src/shared/main-display.js'
import { IPC_CHANNELS, type AgentStreamEvent, type LocalSession } from '../src/shared/types.js'

// Run the actual adapter event handlers, session reducer, company projection and IPC handlers.
// No provider, filesystem, GUI or background engine is started.
function fixture() {
  const chat = {
    id: 'chat', employeeChatBotId: 'bot', spaceKey: 'personal', agentType: 'codex',
    title: 'Title', status: 'idle', queuedMessages: [], messages: [
      { id: 'goal', role: 'user', text: 'goal', blocks: [] },
      { id: 'reply', role: 'assistant', text: '', blocks: [] }
    ]
  } as unknown as LocalSession
  const child = {
    id: 'child', spaceKey: 'personal', agentType: 'codex', sessionRole: 'subagent',
    subagentMeta: { parentSessionId: chat.id, parentMessageId: 'reply', subagentId: 'worker' },
    title: 'worker', status: 'idle', queuedMessages: [], messages: []
  } as unknown as LocalSession
  const sessions = new Map([[chat.id, chat], [child.id, child]])
  const noop = () => {}
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    sessions, adapters: new Map(), canUseSpace: () => true, init: async () => {}, workspaceOptions: {}, autoCompactions: new Map(),
    sessionRoots: () => [], validateReferences: noop, accountId: () => null, signedOut: () => false,
    getEmployeeChatContext: async () => ({}), canControlChat: () => true,
    turnControllers: new Map(), dispatchingQueue: new Map(), pausedQueues: new Set(),
    nonClosableTurnSessionIds: new Set(), notifyTurnSettled: noop, mirrorChildSessionToParent: noop,
    endWorkbenchTurn: noop, saveSessionNow: async () => {}, scheduleSave: noop, emitEvent: noop
  })
  const company: CompanyServiceBase = Object.assign(Object.create(CompanyServiceBase.prototype), {
    deps: { spaceKey: 'personal', engine }, ensureLoaded: async () => {},
    projection: { getLiveEvents: () => [] }, people: { getEmployee: noop }
  })
  const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>()
  registerCompanyIpc({
    handle(channel, handler) { handlers.set(channel, handler) }
  } as IpcMain, { companyFor: () => company, canUseActiveAgentSpace: key => key === 'personal' })
  const detail = async (): Promise<TaskDetail> =>
    structuredClone(await handlers.get(IPC_CHANNELS.COMPANY_TASK_DETAIL)!(null!, 'personal', chat.id))
  const trace = async (id = 'native'): Promise<RobotTraceResult> =>
    structuredClone(await handlers.get(IPC_CHANNELS.COMPANY_ROBOT_TRACE)!(null!, 'personal', chat.id, 's:' + id))
  const adapter: CodexAppServerAdapter = Object.assign(Object.create(CodexAppServerAdapter.prototype), {
    reconcileSubagentsAfterParentTurn: async () => {}
  })
  const onEvent = (event: AgentStreamEvent) => engine['applyAndForwardEvent'](chat, event)
  const runtime = {
    sessionId: chat.id, threadId: 'root', onEvent,
    subagentThreads: new Map([['native', { id: 'native', messageId: 'reply' }]]),
    pendingQuestions: new Map(), pendingApprovals: new Map()
  }
  function notify(threadId: 'root' | 'native', error?: unknown, method = 'turn/completed') {
    if (threadId === 'root') Object.assign(runtime, { activeTurn: {
      threadId, messageId: 'reply', callbacks: { onEvent }, resolveTurn: noop
    } })
    adapter['handleNotification'](runtime as never, {
      method, params: { threadId, turn: { id: 'turn', status: 'failed', error } }
    } as never)
  }
  return { chat, child, engine, notify, detail, trace, onEvent }
}

test('Codex and queue notices agree with the legacy tMain rows in every language', () => {
  for (const locale of SUPPORTED_LOCALE_CODES) {
    assert.equal(mainNoticeText(locale, 'codexFailed'), tMain('adapter.error.codexFailed', undefined, locale))
    assert.equal(mainNoticeText(locale, 'busySend'), tMain('engine.busySend', undefined, locale))
    assert.equal(mainNoticeText(locale, 'emptyMessage'), tMain('engine.emptyMessage', undefined, locale))
    assert.equal(mainNoticeText(locale, 'sessionNotFound'), tMain('engine.sessionNotFound', undefined, locale))
  }
})

test('queue edits and enqueue validation preserve notices without mutating rejected drafts', async t => {
  const before = getMainLocale()
  t.after(() => { setMainLocale(before) })
  setMainLocale('es')
  const { chat, engine } = fixture()
  const events: Extract<AgentStreamEvent, { type: 'queue_updated' }>[] = []
  let saves = 0
  Object.assign(engine, {
    spaceManager: { getActiveSpaceKey: () => 'personal' },
    async saveSessionNow() { saves++ },
    emitEvent(event: AgentStreamEvent) {
      if (event.type === 'queue_updated') events.push(structuredClone(event))
    }
  })
  const item = { id: 'draft', text: 'Original · 原文', createdAt: '2026-01-01T00:00:00Z' }
  chat.queuedMessages = [{ ...item }]
  const missing = await engine.enqueueMessage('missing', { text: 'test' })
  assert.deepEqual(missing, { ok: false, queuedMessages: [], ...uiFailure('sessionNotFound') })
  assert.equal(await engine.editQueue(chat.id, 'missing', ' '), false)
  assert.equal(await engine.editQueue(chat.id, item.id, 1), false)
  engine['dispatchingQueue'].set(chat, { item: chat.queuedMessages[0]!, userMessage: chat.messages[0]! })
  assert.equal(await engine.editQueue(chat.id, item.id, ' '), false)
  engine['dispatchingQueue'].delete(chat)
  assert.equal(events.length, 0)
  const rejected = [
    [' ', 'emptyMessage'], ['/goal', 'goal'], ['/goal ' + 'x'.repeat(4001), 'goal'], ['/review', 'review']
  ] as const
  for (const [text, key] of rejected) {
    const extras = key === 'review' ? { mentions: [{ kind: 'file' as const, id: 'mock', label: 'example.txt' }] } : {}
    chat.queuedMessages = [{ ...item, ...extras }]
    const original = structuredClone(chat.queuedMessages)
    const invalid = await engine.enqueueMessage(chat.id, { text, ...extras })
    assert.deepEqual(invalid, { ok: false, queuedMessages: original, ...uiFailure(key) })
    assert.equal(await engine.editQueue(chat.id, item.id, text), false)
    const event = events.at(-1)!
    assert.deepEqual(event, { type: 'queue_updated', sessionId: chat.id, queuedMessages: original, ...uiFailure(key) })
    assert.deepEqual(chat.queuedMessages, original)
    const diagnostic = { lastError: event.error, lastErrorNotice: event.mainNotice }
    for (const locale of SUPPORTED_LOCALE_CODES) {
      assert.equal(sessionErrorText(locale, diagnostic), mainNoticeText(locale, key))
      assert.equal(sessionErrorText(locale, { lastError: event.mainNotice }), event.mainNotice)
    }
  }
  assert.equal(saves, 0)
  const replacement = uiFailure('goal').mainNotice
  assert.equal(await engine.editQueue(chat.id, item.id, replacement), true)
  assert.equal(saves, 1)
  const updated = events.at(-1)!
  assert.equal(updated.queuedMessages[0]!.text, replacement)
  assert.ok(!Object.hasOwn(updated, 'mainNotice') && !Object.hasOwn(updated, 'error'))
  assert.equal(events.length, rejected.length + 1)
})

test('adapter to IPC preserves native and chat fallback identity, never external lookalikes or history', async t => {
  const before = getMainLocale()
  t.after(() => { setMainLocale(before) })
  setMainLocale('zh-CN')
  const { chat, notify, detail, trace, engine, onEvent } = fixture()
  const expected = uiFailure('codexFailed')
  notify('native')
  notify('root')
  const first = await detail()
  const mirror = await trace()
  assert.equal(first.summary.state, 'interrupted')
  assert.equal(first.statusText, expected.error)
  assert.equal(first.statusNotice, expected.mainNotice)
  assert.equal(mirror.error, expected.error)
  assert.equal(mirror.errorNotice, expected.mainNotice)
  assert.doesNotMatch(JSON.stringify(chat), /IIPark_|errorNotice|lastErrorNotice/)
  assert.doesNotMatch(JSON.stringify(linkedTaskContext(engine.listBotSessionsSync('personal'), ['chat'])), /IIPark_/)
  assert.equal(buildTaskDetail([structuredClone(chat)], []).statusNotice, undefined)
  assert.equal((await readRobotTrace([structuredClone(chat)], 'native')).errorNotice, undefined)
  for (const locale of SUPPORTED_LOCALE_CODES) {
    setMainLocale(locale)
    assert.equal(displayMainMessage(locale, first.statusNotice), tMain('adapter.error.codexFailed'))
    assert.equal(displayMainMessage(locale, mirror.errorNotice), tMain('adapter.error.codexFailed'))
  }
  assert.deepEqual(await detail(), first)
  assert.deepEqual(await trace(), mirror)
  for (const raw of [expected.error, expected.mainNotice, 'external $& {{value}}']) {
    notify('root', raw)
    notify('native', { message: raw })
    assert.equal((await detail()).statusText, raw)
    assert.equal((await detail()).statusNotice, undefined)
    assert.equal((await trace()).error, raw)
    assert.equal((await trace()).errorNotice, undefined)
  }
  notify('native')
  assert.ok((await trace()).errorNotice)
  notify('native', undefined, 'turn/started')
  assert.equal((await trace()).error, undefined)
  assert.equal((await trace()).errorNotice, undefined)
  notify('root')
  onEvent({ type: 'turn_started', sessionId: chat.id, messageId: 'reply', turnId: 'again' })
  assert.equal((await detail()).statusNotice, undefined)
})

test('busy worker and interrupted dynamic errors keep provenance only when their own text is selected', async () => {
  const { chat, child, engine, detail, trace, onEvent } = fixture()
  const busy = await engine.sendMessage(child.id, { text: 'test' }, () => false)
  assert.deepEqual(busy, { ok: false, ...uiFailure('busySend') })
  await engine.markSubagentSpawnFailed(child.id, busy.error!, false, busy.mainNotice)
  assert.equal((await trace('worker')).errorNotice, busy.mainNotice)
  assert.equal((await trace('worker')).error, tMain('engine.busySend'))
  await engine.markSubagentSpawnFailed(child.id, busy.error!)
  assert.equal((await trace('worker')).errorNotice, undefined)
  const value = '链接 $& {{value}} · العربية'
  const failure = uiFailure('employeeUnavailable', value)
  const fail = (session: LocalSession, result: typeof failure) => engine['applyAndForwardEvent'](session, {
    type: 'turn_failed', sessionId: session.id, messageId: 'reply', ...result
  })
  fail(chat, failure)
  fail(child, failure)
  for (const locale of SUPPORTED_LOCALE_CODES) {
    const expected = mainNoticeText(locale, 'employeeUnavailable', value)
    assert.equal(displayMainMessage(locale, (await detail()).statusNotice!), expected)
    assert.equal(displayMainMessage(locale, (await trace('worker')).errorNotice!), expected)
  }
  chat.status = 'idle'
  chat.messages.at(-1)!.text = failure.error
  assert.equal((await detail()).statusText, failure.error)
  assert.equal((await detail()).statusNotice, undefined)
  child.lastError = null
  onEvent({ type: 'subagent_updated', sessionId: chat.id, messageId: 'reply', agent: {
    id: 'worker', childSessionId: child.id, source: 'iipark', error: failure.error
  } })
  assert.equal((await trace('worker')).error, failure.error)
  assert.equal((await trace('worker')).errorNotice, undefined)
  for (const text of ['x'.repeat(200), 'ghp_' + 'z'.repeat(38)]) {
    fail(chat, uiFailure('employeeUnavailable', text))
    const result = await detail()
    assert.ok(!result.statusText.includes(text))
    assert.equal(result.statusNotice, undefined)
  }
})

test('Codex compaction preserves a fallback but never tags the same provider text', async () => {
  const expected = uiFailure('codexFailed')
  for (const external of [undefined, expected.error, expected.mainNotice]) {
    const runtime = {
      sessionId: 'chat', threadId: 'root', pendingQuestions: new Map(), pendingApprovals: new Map(),
      client: { isAlive: true, async request() {
        // A compaction must receive turn/started before its completion belongs to the active turn.
        const active = adapter['runtimes'].get('chat')!.activeTurn!
        active.turnId = 'compact'
        adapter['handleNotification'](runtime as never, {
          method: 'turn/completed', params: {
            threadId: 'root', turn: { id: 'compact', status: 'failed', error: external }
          }
        } as never)
      } }
    }
    const adapter: CodexAppServerAdapter = Object.assign(Object.create(CodexAppServerAdapter.prototype), {
      runtimes: new Map([['chat', runtime]]), ownsRuntime: () => true,
      reconcileSubagentsAfterParentTurn: async () => {}
    })
    await assert.rejects(adapter.compactThread('chat'), err => {
      assert.deepEqual(turnFailure(err), external === undefined ? expected : { error: external })
      return true
    })
  }
})
