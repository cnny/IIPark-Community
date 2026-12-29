import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { uiError, uiFailure } from '../src/main/ui-error.js'
import type { IpcMain } from 'electron'
import { AcpAgentAdapter } from '../src/main/agents/agy-adapter.js'
import { AcpAgentError, AcpRequestTimeoutError } from '../src/main/agents/orca-acp/acp-errors.js'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { callOfficeTool, type OfficeTurnTool } from '../src/main/agents/office-turn-tools.js'
import { ThreadResumeMissError, type AgentSendTurnParams } from '../src/main/agents/types.js'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import { SecretaryService, type SecretaryDeps } from '../src/main/company/secretary.js'
import { CompanyServiceBase } from '../src/main/company/service-base.js'
import { linkedTaskContext } from '../src/main/company/task-detail.js'
import { parseDirect, createRequestTracker } from '../src/renderer/state/logic.js'
import type { CompanyCommand, CompanyQuery, CompanyCommandResult, SecretaryThread } from '../src/shared/company.js'
import { displaySecretaryNotice } from '../src/shared/main-display.js'
import { IPC_CHANNELS, type LocalSession } from '../src/shared/types.js'

const at = '2026-12-26T00:00:00Z'
const roster = ['阿舟', '小栀'].map((name, i) => ({ botId: 'bot-' + i, name, title: '开发', retired: false }))
const chat = {
  id: 'work', employeeChatBotId: 'bot-0', createdAt: at, updatedAt: at, status: 'running', title: '在办事项',
  messages: [{ role: 'user', text: '原任务', blocks: [], createdAt: at }], queuedMessages: []
} as unknown as LocalSession
const choice = '两件事一起派：阿舟查「秘书不可用」，小栀做切换渐变'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function finish(p: AgentSendTurnParams, text = '收到') {
  const ids = { sessionId: p.sessionId, messageId: p.messageId }
  p.callbacks.onExternalThreadId(p.externalThreadId ?? p.messageId)
  if (text) p.callbacks.onEvent({ type: 'text_delta', ...ids, blockId: 'answer', delta: text })
  p.callbacks.onEvent({ type: 'turn_completed', ...ids })
}

// Use the actual Antigravity send/resume/error path, substituting only the process and transport.
async function rejectResume(p: AgentSendTurnParams, error: Error, supportsResume = false) {
  const acp: AcpAgentAdapter = Object.assign(Object.create(AcpAgentAdapter.prototype), {
    kind: 'antigravity', currentEnvFingerprint: () => 'mock', runtimes: new Map(),
    ensureRuntime: async () => ({
      envFingerprint: 'mock', supportsResume, employeeLocalOnly: true,
      client: { request: async (method: string, args: { sessionId: string }) => {
        assert.equal(method, supportsResume ? 'session/resume' : 'session/load')
        assert.equal(args.sessionId, p.externalThreadId)
        throw error
      } }
    })
  })
  await acp.sendTurn(p)
  assert.fail('expected ACP resume to reject')
}

function fixture(t: TestContext, overrides: Partial<SecretaryDeps> = {}) {
  const threads = new Map<string, SecretaryThread>()
  const grants = new Map<string, OfficeTurnTool[]>()
  const calls: AgentSendTurnParams[] = []
  const events: Parameters<SecretaryDeps['onEvent']>[0][] = []
  const adapter = {
    async sendTurn(p: AgentSendTurnParams) {
      calls.push(p)
      await f.reply(p, (name, args) => callOfficeTool(grants.get(p.messageId)!, name, args))
    },
    closeSession: async () => {}, abortTurn: async () => {}
  }
  // Exercise the real utility queue and callback handling without starting any provider or MCP server.
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    init: async () => {}, getSettings: () => ({ defaultAgentType: 'antigravity', defaultModelByAgent: {} }),
    adapters: new Map([['antigravity', adapter]]), utilityQueues: new Map(), utilityIdleTimers: new Map(),
    employeeAgentError: () => null, canUseSpace: () => true, accountId: () => f.account, requireActive() {},
    spaceManager: { ensureSpaceDirs: async () => ({ scratchDir: process.cwd() }) },
    validateReferences() {}, resolveSpaceIsolation: () => ({}), touchUtilityIdleEviction() {},
    subagentMcpServer: {
      issueOfficeTurnConfig(id: string, tools: OfficeTurnTool[]) {
        grants.set(id, tools)
        return { token: id, currentDepth: 0, maxDepth: 0, officeTurnTools: tools.map(tool => tool.name) }
      },
      revokeSessionToken(id: string) { grants.delete(id) }
    }
  })
  const service = new SecretaryService({
    spaceKey: 'personal', zh: () => true, autoTitleEnabled: () => false,
    threadStore: {
      listSecretaryThreads: async () => structuredClone([...threads.values()]),
      readSecretaryThread: async id => structuredClone(threads.get(id) ?? null),
      writeSecretaryThread: async thread => { threads.set(thread.id, structuredClone(thread)) }
    },
    getTasks: () => [], getQueue: () => [], listProjects: () => [], listRoster: () => roster,
    getCapacity: () => ({ jobs: { used: 1, max: 2 }, workers: { used: 1, max: 2 } }),
    botSessions: () => [chat], readLinkedTasks: ids => linkedTaskContext([chat], ids),
    getSecretaryProfile: () => ({ name: 'Linxi', config: {
      agentType: 'antigravity', modelId: 'gemini-neon', serviceTier: 'default', reasoningEffort: 'medium'
    } } as ReturnType<SecretaryDeps['getSecretaryProfile']>),
    onEvent: e => events.push(e), saveSecretaryProfile: () => assert.fail(), hire: async () => assert.fail(),
    delegate: async () => assert.fail('unexpected dispatch'),
    runFastUtilityTurn: input => engine.runFastUtilityTurn(input), ...overrides
  })
  t.after(() => { service.dispose(); assert.equal(grants.size, 0) })
  const company = Object.assign(Object.create(CompanyServiceBase.prototype), { secretary: service, ensureLoaded: async () => {} })
  let dispatch!: (query: CompanyQuery) => Promise<CompanyCommandResult>
  registerCompanyIpc({
    handle(channel, handler) {
      if (channel === IPC_CHANNELS.COMPANY_COMMAND) dispatch = query => handler(null!, query)
    }
  } as IpcMain, { companyFor: () => company, canUseActiveAgentSpace: key => key === 'personal' })
  const command = (input: CompanyCommand) => dispatch({ spaceKey: 'personal', ...input })
  const tracker = createRequestTracker()
  const f = {
    calls, threads, events, service, account: 'fixture-account',
    async reply(p: AgentSendTurnParams, _tool: (name: string, args: unknown) => unknown) { finish(p) },
    async open(title: string) { return (await command({ action: 'secretary_open', title })).threadId! },
    openLinked(title: string, linkedTaskIds: string[]) {
      const id = 'linked-' + (threads.size + 1)
      threads.set(id, { id, title, createdAt: at, updatedAt: at, messages: [], cards: [], linkedTaskIds: [...linkedTaskIds] })
      return id
    },
    async send(threadId: string, input: string) {
      const parsed = parseDirect(input, roster, [])
      assert.equal(parsed.kind, 'chat')
      return tracker.send(threadId, 'chat', requestId =>
        command({ action: 'secretary_send', threadId, text: parsed.text, requestId }))
    },
    async read(threadId: string) {
      await service.waitIdle()
      return (await command({ action: 'secretary_thread', threadId })).thread!
    }
  }
  return f
}

test('a missed native resume rebuilds only the selected conversation, including a quick choice', async t => {
  const f = fixture(t)
  const a = await f.open('01')
  const b = await f.open('02')
  await f.send(a, '仅在01中')
  await f.read(a)
  f.reply = async (p, tool) => {
    await tool('office_offer_questions', { questions: [choice, '只查问题', '只做切换'] })
    finish(p, '怎么安排？')
  }
  await f.send(b, '先给我选项')
  const previous = await f.read(b)
  f.reply = async (p, tool) => {
    if (p.externalThreadId) {
      return rejectResume(p, new AcpAgentError(-32002, 'missing', { sessionId: p.externalThreadId }))
    }
    const item = { botId: 'bot-1', goal: '新任务', reason: '前端' }
    await tool('office_propose_dispatch', { items: [item, item] })
    finish(p, '原任务进行中，新任务待确认')
  }
  await f.send(b, previous.messages.at(-1)!.questions![0]!)
  const result = await f.read(b)
  assert.equal(result.messages.at(-1)?.text, '原任务进行中，新任务待确认')
  assert.deepEqual(result.messages.map(m => m.role), ['boss', 'secretary', 'boss', 'secretary'])
  assert.equal(f.calls.length, 4)
  const [resume, fresh] = f.calls.slice(-2)
  assert.equal(resume!.externalThreadId, previous.context!.externalThreadId)
  assert.equal(fresh!.externalThreadId, null)
  assert.ok(fresh!.resetThread && fresh!.systemContext)
  assert.equal(fresh!.sessionId, resume!.sessionId)
  assert.equal(fresh!.modelId, 'gemini-neon')
  assert.equal(result.context!.externalThreadId, fresh!.messageId)
  const prompt = JSON.parse(fresh!.text)
  assert.equal(prompt.newMessage, choice)
  assert.deepEqual(prompt.recentMessages.map((m: { text: string }) => m.text), ['先给我选项', '怎么安排？'])
  assert.deepEqual(prompt.recentMessages[1].questions, previous.messages.at(-1)!.questions)
  assert.equal(prompt.recentWork.tasks[0].state, 'running')
  assert.equal(result.cards.length, 1)
  assert.equal(result.cards[0]?.status, 'pending')
  assert.ok(result.cards[0]?.action.kind === 'dispatch_plan' && result.cards[0].action.items.length === 1)
  assert.equal((await f.read(a)).messages.length, 2)
  f.reply = async p => finish(p, '继续处理')
  await f.send(b, '继续')
  assert.equal((await f.read(b)).messages.at(-1)?.text, '继续处理')
  assert.equal(f.calls.at(-1)!.externalThreadId, fresh!.messageId)
  assert.equal(f.calls.length, 5)
})

test('an incomplete receipt in another thread cannot break recentWork or office_history', async t => {
  const f = fixture(t)
  f.threads.set('old', {
    id: 'old', title: '旧对话', updatedAt: at, createdAt: at, linkedTaskIds: ['work'],
    messages: [{ id: 'm', role: 'secretary', at, text: '历史记录', cardId: 'c' }],
    cards: [{ id: 'c', status: 'confirmed', action: { kind: 'meeting_proposal' }, result: { meetingId: 'meeting' } }]
  } as unknown as SecretaryThread)
  const id = await f.open('新对话')
  f.reply = async (p, tool) => {
    const old = JSON.parse(String(await tool('office_history', { threadId: 'old' })))
    assert.deepEqual(old.taskIds, ['work'])
    finish(p, '原任务仍在运行')
  }
  await f.send(id, '之前的任务进展呢？')
  const saved = await f.read(id)
  assert.equal(saved.messages.at(-1)?.text, '原任务仍在运行')
  assert.deepEqual(saved.linkedTaskIds, [])
  assert.equal(JSON.parse(f.calls[0]!.text).recentWork.tasks[0].threadId, undefined)
})

for (const delivery of ['queued', 'delivered'] as const) test('feedback without final prose keeps its receipt: ' + delivery, async t => {
  let deliveries = 0
  const f = fixture(t, { correctTask: async () => { deliveries++; return { employee: delivery } } })
  const unlinkedId = await f.open('未关联')
  f.reply = async (p, tool) => {
    await assert.rejects(Promise.resolve().then(() => tool('office_correct_task', { taskId: 'work', correction: '补上验收条件' })))
    await assert.rejects(Promise.resolve().then(() => tool('office_correct_task', {
      taskId: 'work', correction: '补上验收条件', ownerQuote: '提醒他补上验收条件'
    })))
    finish(p, '请先确认关联任务')
  }
  await f.send(unlinkedId, '提醒他补上验收条件')
  await f.read(unlinkedId)
  assert.equal(deliveries, 0)

  // Open a fresh fixture with pre-linked thread to verify authorized quote + deduplication
  const linked = fixture(t, { correctTask: async () => { deliveries++; return { employee: delivery } } })
  const linkedId = linked.openLinked('跟进', ['work'])
  linked.reply = async (p, tool) => {
    await assert.rejects(Promise.resolve().then(() => tool('office_correct_task', {
      taskId: 'work', correction: '补上验收条件', ownerQuote: '提'
    })))
    const correct = () => tool('office_correct_task', {
      taskId: 'work', correction: '补上验收条件', ownerQuote: '提醒他补上验收条件'
    })
    await Promise.all([correct(), correct()])
    finish(p, '')
  }
  await linked.send(linkedId, '提醒他补上验收条件')
  const saved = await linked.read(linkedId)
  assert.equal(saved.messages.at(-1)?.role, 'secretary')
  assert.equal(saved.messages.at(-1)!.text, delivery === 'queued' ? '给阿舟的反馈已排队。' : '反馈已发给阿舟。')
  assert.deepEqual(saved.linkedTaskIds, ['work'])
  assert.deepEqual(linked.threads.get(linkedId), saved)
  assert.equal(saved.context?.lastMessageId, saved.messages.at(-1)?.id)
  assert.deepEqual(saved.cards, [])
  assert.equal(deliveries, 1)
  linked.reply = async p => finish(p, '任务进行中')
  await linked.send(linkedId, '现在怎么样了？')
  await linked.read(linkedId)
  assert.equal(JSON.parse(linked.calls[0]!.text).linkedTasks[0].state, 'running')
  assert.ok(JSON.parse(linked.calls.at(-1)!.text).unchanged.includes('linkedTasks'))
  assert.equal(deliveries, 1)
})

test('late events for a different message or session do not end the current turn', async t => {
  const f = fixture(t)
  const id = await f.open('当前')
  f.reply = async p => {
    p.callbacks.onEvent({ type: 'text_delta', sessionId: 'other', messageId: p.messageId, blockId: 'old', delta: '迟到' })
    p.callbacks.onEvent({ type: 'turn_failed', sessionId: p.sessionId, messageId: 'other', error: '旧错误' })
    finish(p)
  }
  await f.send(id, '你好')
  assert.equal((await f.read(id)).messages.at(-1)?.text, '收到')
})

test('no replay on real errors, empty output, disabled providers, or a turn that started', async t => {
  let enabled = true
  const f = fixture(t, { isAgentEnabled: () => enabled })
  const id = await f.open('异常')
  await f.send(id, '第一轮')
  await f.read(id)
  for (const reply of [
    async () => { throw new Error('failure') },
    async (p: AgentSendTurnParams) => finish(p, ''),
    async (p: AgentSendTurnParams) => {
      p.callbacks.onEvent({ type: 'turn_started', sessionId: p.sessionId, messageId: p.messageId, turnId: 'turn' })
      throw new ThreadResumeMissError(p.externalThreadId!, undefined, true)
    }
  ]) {
    f.reply = reply
    const count = f.calls.length
    await f.send(id, '继续')
    const msg = (await f.read(id)).messages.at(-1)!
    assert.equal(f.calls.length, count + 1)
    assert.equal(msg.role, 'system')
    assert.match(displaySecretaryNotice('zh-CN', msg), /^未能完成回复 · Linxi\n(代理 · 失败 · 重试|未收到回复内容，请重试。)$/)
  }
  enabled = false
  await f.send(id, '引擎已禁用')
  assert.match((await f.read(id)).messages.at(-1)!.text, /所选代理当前不可用/)
  assert.equal(f.calls.length, 4)
})

test('A → B → A keeps queued messages in their own batch and ignores late duplicate callbacks', async t => {
  const f = fixture(t)
  const a = await f.open('01')
  const b = await f.open('02')
  const first = deferred<AgentSendTurnParams>()
  const second = deferred<AgentSendTurnParams>()
  const next = deferred<AgentSendTurnParams>()
  const pending = [first, second, next]
  f.reply = async p => { pending.shift()!.resolve(p) }
  await f.send(a, 'A1')
  const a1 = await first.promise
  await f.send(b, 'B1')
  const b1 = await second.promise
  await f.send(a, 'A2')
  await f.send(a, 'A3')
  assert.equal(f.calls.length, 2)
  assert.notEqual(a1.sessionId, b1.sessionId)
  finish(b1, 'B回复')
  finish(a1, 'A回复')
  const a2 = await next.promise
  assert.equal(a2.sessionId, a1.sessionId)
  assert.equal(a2.externalThreadId, a1.messageId)
  assert.equal(JSON.parse(a2.text).newMessage, 'A2\nA3')
  assert.deepEqual(JSON.parse(a2.text).recentMessages, [])
  finish(a1, '过期重复事件')
  finish(a2, '第二次回复')
  assert.deepEqual((await f.read(a)).messages.map(m => m.text), ['A1', 'A2', 'A3', 'A回复', '第二次回复'])
  assert.deepEqual((await f.read(b)).messages.map(m => m.text), ['B1', 'B回复'])
  for (const id of [a, b]) {
    const events = f.events.filter(e => e.thread.id === id)
    assert.equal(events.at(-1)?.thread.pending, false)
    assert.deepEqual(events.flatMap(e => e.message?.id ?? []), f.threads.get(id)!.messages.map(m => m.id))
  }
})

test('archiving while resuming stops recovery and rejects subsequent sends', async t => {
  const f = fixture(t)
  const id = await f.open('归档')
  await f.send(id, '第一轮')
  await f.read(id)
  const started = deferred<void>()
  const release = deferred<void>()
  f.reply = async p => {
    started.resolve()
    await release.promise
    throw new ThreadResumeMissError(p.externalThreadId!, undefined, true)
  }
  await f.send(id, '下一轮')
  await started.promise
  await f.service.archiveThread(id)
  release.resolve()
  await f.service.waitIdle()
  await assert.rejects(f.send(id, '不可再发送'))
  assert.equal(f.calls.length, 2)
  assert.deepEqual(f.threads.get(id)!.messages.map(m => m.role), ['boss', 'secretary', 'boss'])
})

test('mixed old and new tasks preserve a single approved delivery and never replay side effects', async t => {
  let sent = 0
  let corrected = 0
  const f = fixture(t, {
    delegate: async () => { sent++; return { taskIds: ['new'] } },
    correctTask: async () => { corrected++; return { employee: 'delivered' } }
  })
  const id = f.openLinked('分工', ['work'])
  f.reply = async (p, tool) => {
    await tool('office_correct_task', { taskId: 'work', correction: '补充条件', ownerQuote: '跟进原任务' })
    await tool('office_propose_dispatch', { items: [{ botId: 'bot-1', goal: '新任务', reason: '前端' }] })
    finish(p, '')
  }
  await f.send(id, '跟进原任务，再准备新任务')
  const thread = await f.read(id)
  assert.deepEqual(thread.linkedTaskIds, ['work'])
  assert.match(thread.messages.at(-1)!.text, /发给阿舟/)
  assert.equal(sent, 0)
  const confirm = () => f.service.confirmCard(id, thread.cards[0]!.id)
  await Promise.all([confirm(), assert.rejects(confirm(), /请勿重复确认/)])
  assert.equal(sent, 1)
  assert.deepEqual((await f.read(id)).linkedTaskIds, ['work', 'new'])
  f.reply = async (p, tool) => {
    await tool('office_correct_task', { taskId: 'work', correction: '补充另一个条件', ownerQuote: '再补充' })
    throw new ThreadResumeMissError(p.externalThreadId!, undefined, true)
  }
  await f.send(id, '再补充')
  assert.equal((await f.read(id)).messages.at(-1)?.role, 'system')
  assert.equal(f.calls.length, 2)
  assert.equal(corrected, 2)
  assert.equal(sent, 1)
})

test('repeat submits of the same pending draft share one IPC call without clearing a newer draft', async () => {
  const tracker = createRequestTracker()
  const response = deferred<CompanyCommandResult>()
  const ids: string[] = []
  const submit = (id: string) => { ids.push(id); return response.promise }
  const first = tracker.send('one', 'chat', submit)
  const duplicate = tracker.send('one', 'chat', submit)
  tracker.selectThread('two')
  const current = tracker.send('two', 'chat', submit)
  response.resolve({ ok: true })
  assert.equal(ids.length, 2)
  assert.notEqual(ids[0], ids[1])
  assert.equal((await first).clearDraft, false)
  assert.equal((await duplicate).clearDraft, false)
  assert.equal((await current).clearDraft, true)
  await assert.rejects(tracker.send('two', 'chat', async () => { throw new Error('IPC') }))
  assert.equal((await tracker.send('two', 'chat', submit)).clearDraft, true)
  assert.equal(ids.length, 3)
})

for (const hook of ['afterReply', 'notification'] as const) {
  test('a failing ' + hook + ' after persistence cannot turn a saved reply into a failed turn', async t => {
    let notified = 0
    const warnings = t.mock.method(console, 'warn', () => {})
    const f = fixture(t, {
      onEvent(e) {
        if (e.message?.role !== 'secretary') return
        notified++
        if (hook === 'notification') throw new Error('private-event-detail')
      }
    })
    const after = t.mock.method(f.service['edition'], 'afterReply', () => {
      if (hook === 'afterReply') throw new Error('private-hook-detail')
      return undefined
    })
    const id = await f.open('提交成功')
    await f.send(id, '第一轮')
    const saved = await f.read(id)
    assert.deepEqual(saved.messages.map(m => m.role), ['boss', 'secretary'])
    assert.deepEqual(f.threads.get(id), saved)
    assert.equal(saved.context?.lastMessageId, saved.messages.at(-1)?.id)
    assert.equal(notified, 1)
    assert.equal(after.mock.callCount(), 1)
    assert.equal(warnings.mock.callCount(), 1)
    assert.doesNotMatch(JSON.stringify(warnings.mock.calls.map(c => c.arguments)), /private-/)
    await f.send(id, '第二轮')
    assert.equal((await f.read(id)).messages.at(-1)?.role, 'secretary')
    assert.equal(f.calls[1]?.externalThreadId, saved.context?.externalThreadId)
  })
}

test('ACP authentication, denial, cancellation, ambiguous errors and wrong session never trigger recovery', async t => {
  const f = fixture(t)
  const id = await f.open('访问检查')
  await f.send(id, '建立上下文')
  const previous = (await f.read(id)).context!
  for (const error of [
    new AcpAgentError(-32000, 'private-sign-in'),
    new AcpAgentError(403, 'private-forbidden'),
    new AcpAgentError(-32800, 'private-cancelled'),
    new AcpRequestTimeoutError('session/resume', 20_000),
    new AcpAgentError(-32002, 'private-other', { sessionId: 'wrong' }),
    new Error('private-unknown')
  ]) {
    const before = f.calls.length
    f.reply = async p => rejectResume(p, error, true)
    await f.send(id, '检查状态')
    const failed = await f.read(id)
    assert.equal(f.calls.length, before + 1, error.name + ' should not start a fresh turn')
    assert.equal(failed.messages.at(-1)?.role, 'system')
    const reason = error instanceof AcpRequestTimeoutError ? '请求超时，请重试。时限为 20000 ms'
      : error instanceof AcpAgentError && error.code === -32000 ? '设置 · 登录 · Antigravity'
      : error instanceof AcpAgentError && error.code === 403 ? '会话 · 无权访问' : undefined
    if (reason) {
      assert.equal(f.threads.get(id)!.messages.at(-1)?.text, 'Linxi暂时未能响应。\n' + reason)
      assert.equal(displaySecretaryNotice('zh-CN', failed.messages.at(-1)!), '未能完成回复 · Linxi\n' + reason)
    }
    assert.deepEqual(failed.context, previous)
    assert.doesNotMatch(JSON.stringify([failed, f.events]), /private-|session\/resume/)
  }
  f.reply = async p => finish(p, '已恢复')
  await f.send(id, '再次检查')
  const recovered = await f.read(id)
  assert.equal(recovered.messages.at(-1)?.text, '已恢复')
  assert.equal(f.calls.at(-1)?.externalThreadId, previous.externalThreadId)
  assert.equal(f.events.at(-1)?.thread.pending, false)
})

test('an account change during resume prevents a fresh attempt with the previous identity', async t => {
  const f = fixture(t)
  const id = await f.open('身份隔离')
  await f.send(id, '第一轮')
  const previous = (await f.read(id)).context
  f.reply = async p => {
    f.account = 'other-account'
    return rejectResume(p, new AcpAgentError(-32002, 'private-expired'), true)
  }
  await f.send(id, '第二轮')
  const thread = await f.read(id)
  assert.equal(thread.messages.at(-1)?.role, 'system')
  assert.deepEqual(thread.context, previous)
  assert.equal(f.calls.length, 2)
})

test('a confirmed stale ID is retired even when the one fresh attempt fails', async t => {
  const f = fixture(t)
  const id = await f.open('续接')
  await f.send(id, '第一轮')
  const old = (await f.read(id)).context!
  f.reply = async p => {
    if (p.externalThreadId) return rejectResume(p, new AcpAgentError(-32002, 'private-missing'), true)
    throw new Error('private-fresh-failure')
  }
  await f.send(id, '第二轮')
  const failed = await f.read(id)
  assert.equal(f.calls.length, 3)
  assert.equal(failed.messages.at(-1)?.role, 'system')
  assert.equal(failed.context, undefined)
  assert.equal(f.threads.get(id)?.context, undefined)
  f.reply = async p => finish(p, '第三轮成功')
  await f.send(id, '第三轮')
  const saved = await f.read(id)
  assert.equal(f.calls.length, 4)
  assert.equal(f.calls.at(-1)?.externalThreadId, null)
  assert.notEqual(saved.context?.externalThreadId, old.externalThreadId)
  assert.equal(saved.messages.at(-1)?.text, '第三轮成功')
  assert.doesNotMatch(JSON.stringify([saved, f.events]), /private-/)
})

test('an account change while retiring a missing thread is a visible failure, not a cancellation', async t => {
  const f = fixture(t)
  const id = await f.open('身份隔离')
  await f.send(id, '第一轮')
  await f.read(id)
  f.reply = async p => {
    const store = f.service['deps'].threadStore!
    const write = store.writeSecretaryThread.bind(store)
    t.mock.method(store, 'writeSecretaryThread', async (thread: SecretaryThread) => {
      await write(thread)
      if (!thread.context) f.account = 'another-account'
    }, { times: 1 })
    return rejectResume(p, new AcpAgentError(-32002, 'private-missing'), true)
  }
  await f.send(id, '第二轮')
  const msg = (await f.read(id)).messages.at(-1)!
  assert.equal(msg.role, 'system')
  assert.match(displaySecretaryNotice('zh-CN', msg), /已变化/)
  assert.doesNotMatch(msg.text, /取消|已有任务|private-/)
  assert.equal(f.calls.length, 2)
})

test('English failures round-trip through the JSON thread store and render in Chinese', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'secretary-notices-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const f = fixture(t, { root, threadStore: undefined, zh: () => false, botSessions: () => [] })
  const id = await f.open('Chat')
  f.reply = async p => {
    const { mainNotice } = uiFailure('signIn', 'private-provider')
    p.callbacks.onEvent({ type: 'turn_failed', sessionId: p.sessionId, messageId: p.messageId,
      error: 'private-unmatched', mainNotice })
  }
  await f.send(id, 'Hello')
  await f.read(id)
  const raw = await readFile(path.join(root, 'company', 'secretary', 'threads', id + '.json'), 'utf8')
  assert.doesNotMatch(raw, /private-|original employee|已有任务|原员工会话/)
  const saved = JSON.parse(raw) as SecretaryThread
  assert.deepEqual(saved.messages.map(m => m.role), ['boss', 'system'])
  const msg = saved.messages.at(-1)!
  assert.equal(msg.text, 'Linxi could not finish replying.\nAgent · Failed · Retry')
  assert.equal(displaySecretaryNotice('zh-CN', msg), '未能完成回复 · Linxi\n代理 · 失败 · 重试')
  f.reply = async p => finish(p, 'OK')
  await f.send(id, 'Continue')
  assert.equal((await f.read(id)).messages.at(-1)?.text, 'OK')
})

for (const hasOldWork of [false, true]) test('new failure notices are task-neutral, old work=' + hasOldWork, async t => {
  const f = fixture(t, { botSessions: () => hasOldWork ? [chat] : [] })
  const id = await f.open('普通对话')
  const cases = [
    ['empty', '未收到回复内容，请重试。', 'No reply content was received. Please try again.'],
    ['engine', '代理 · 失败 · 重试', 'Agent · Failed · Retry'],
    ['signIn', '设置 · 登录 · Antigravity', 'Settings · Sign in · Antigravity'],
    ['permission', '会话 · 执行权限 · 无效值', 'Conversation · Execution permissions · Invalid value'],
    ['timeout', '请求超时，请重试。时限为 120000 ms', 'The request timed out. Please try again. Time limit: 120000 ms'],
    ['unknown', '未能处理这条消息 · 重试', 'Could not process the message · Retry']
  ] as const
  for (const [kind, zh, en] of cases) {
    f.reply = async p => {
      if (kind === 'empty') return finish(p, ' ')
      if (kind === 'permission') {
        const notice = uiFailure('officePermission')
        p.callbacks.onEvent({ type: 'turn_failed', sessionId: p.sessionId, messageId: p.messageId, ...notice })
        return
      }
      if (kind === 'signIn') throw uiError('signIn', new Error('private-account'), 'private-provider')
      if (kind === 'timeout') throw uiError('utilityTimeout', new Error('private-timeout'), '120000 ms')
      throw new Error('private-engine')
    }
    if (kind === 'unknown') t.mock.method(f.service['deps'], 'getTasks', () => { throw new Error('private-project') }, { times: 1 })
    await f.send(id, '你好')
    const latest = (await f.read(id)).messages.at(-1)!
    const saved = JSON.parse(JSON.stringify(f.threads.get(id)!.messages.at(-1)))
    assert.equal(saved.role, 'system')
    assert.equal(saved.text, 'Linxi暂时未能响应。\n' + zh, kind)
    assert.equal(displaySecretaryNotice('zh-CN', saved), '未能完成回复 · Linxi\n' + zh)
    assert.equal(displaySecretaryNotice('en', latest), 'Could not finish replying · Linxi\n' + en)
    assert.doesNotMatch(JSON.stringify([f.events, saved]), /private-|已有任务|原员工会话|check the original employee|已取消/)
    f.reply = async p => finish(p, '可以继续')
    await f.send(id, '接着说')
    assert.equal((await f.read(id)).messages.at(-1)?.text, '可以继续')
  }
})

for (const delivery of ['queued', 'delivered'] as const) test('model failure retains the confirmed ' + delivery + ' feedback', async t => {
  let count = 0
  const f = fixture(t, { correctTask: async () => { count++; return { employee: delivery } } })
  const id = f.openLinked('补充要求', ['work'])
  f.reply = async (_p, tool) => {
    await tool('office_correct_task', { taskId: 'work', correction: '先看进度', ownerQuote: '给他补充说明' })
    throw new Error('private-post-delivery')
  }
  await f.send(id, '给他补充说明')
  const failed = await f.read(id)
  const msg = failed.messages.at(-1)!
  const receipt = delivery === 'queued' ? '给阿舟的反馈已排队。' : '反馈已发给阿舟。'
  assert.equal(msg.role, 'system')
  assert.equal(msg.text, receipt + '\nLinxi暂时未能响应。\n代理 · 失败')
  assert.equal(displaySecretaryNotice('zh-CN', msg), receipt + '\n未能完成回复 · Linxi\n代理 · 失败')
  assert.deepEqual(f.threads.get(id)!.linkedTaskIds, ['work'])
  assert.equal(failed.context, undefined)
  assert.doesNotMatch(JSON.stringify([failed, f.events]), /private-|已有任务|原员工会话/)
  f.reply = async p => finish(p, '进行中')
  await f.send(id, '现在呢')
  assert.equal((await f.read(id)).messages.at(-1)?.text, '进行中')
  assert.equal(JSON.parse(f.calls.at(-1)!.text).linkedTasks[0].taskId, 'work')
  assert.equal(count, 1)
  assert.equal(f.calls.length, 2)
})

test('a rejected utility call after feedback preserves delivery and never replays the tool', async t => {
  let count = 0
  const f = fixture(t, { correctTask: async () => { count++; return { employee: 'delivered' } } })
  const id = f.openLinked('反馈', ['work'])
  t.mock.method(f.service['deps'], 'runFastUtilityTurn', async (input: Parameters<SecretaryDeps['runFastUtilityTurn']>[0]) => {
    await callOfficeTool(input.review!.tools!, 'office_correct_task', {
      taskId: 'work', correction: '请核对', ownerQuote: '补充说明'
    })
    throw uiError('utilityTimeout', new Error('private-timeout'), 'private-value')
  }, { times: 1 })
  await f.send(id, '补充说明')
  const msg = (await f.read(id)).messages.at(-1)!
  assert.equal(msg.role, 'system')
  assert.equal(displaySecretaryNotice('zh-CN', msg), '反馈已发给阿舟。\n未能完成回复 · Linxi\n代理 · 超时')
  assert.deepEqual(f.threads.get(id)!.linkedTaskIds, ['work'])
  assert.doesNotMatch(JSON.stringify([f.threads.get(id), f.events]), /private-|已有任务|原员工会话|重试/)
  await f.send(id, '现在呢')
  assert.equal((await f.read(id)).messages.at(-1)?.text, '收到')
  assert.equal(count, 1)
})
