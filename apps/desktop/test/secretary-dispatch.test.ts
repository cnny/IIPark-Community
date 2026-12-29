import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { SUPPORTED_LOCALE_CODES, redactSecretsInText } from '@iipark/protocol'
import { getMainLocale, setMainLocale } from '../src/main/i18n.js'
import { uiError, uiFailure } from '../src/main/ui-error.js'
import { displayMainMessage, mainNoticeText } from '../src/shared/main-display.js'
import type { IpcMain } from 'electron'
import type { FastUtilityTurnInput } from '../src/main/agents/engine.js'
import { callOfficeTool } from '../src/main/agents/office-turn-tools.js'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import { createMockCompanyService } from '../src/main/company/mock.js'
import { CompanyServiceBase, type CompanyDeps } from '../src/main/company/service-base.js'
import type { SecretaryDelegateItem } from '../src/main/company/secretary.js'
import type { CompanyCommand, CompanyCommandResult, CompanyQuery, CompanyStreamEvent, SecretaryThread } from '../src/shared/company.js'
import { IIParkStore } from '../src/renderer/state/store.js'
import type { IIParkDesktopApi } from '../src/shared/iipark-api.js'
import { IPC_CHANNELS } from '../src/shared/types.js'

const followUp = '太丑了！显示区域还小'
const at = '2026-12-27T18:00:00.000Z'
const mounts = ['IIPark', 'IIPark-Community'].map(projectId => ({ projectId, access: 'write' as const }))

function gate() {
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  return { wait, release }
}

// Keep the real command, thread store, proposal tool, event projection and queue.
// No provider, employee session, or edition-specific background service is started.
class TestCompany extends CompanyServiceBase {
  protected async editionCommand(): Promise<never> { throw new Error('Unexpected edition command') }
}

async function office(t: TestContext, isAgentEnabled?: CompanyDeps['isAgentEnabled']) {
  const root = await mkdtemp(join(tmpdir(), 'iipark-secretary-dispatch-'))
  const events: Extract<CompanyStreamEvent, { type: 'secretary' }>[] = []
  const deliveries: SecretaryDelegateItem[] = []
  const turns: FastUtilityTurnInput[] = []
  const hooks = {
    autoTitle: false,
    reply: async (_input: FastUtilityTurnInput) => {},
    find: (() => null) as CompanyDeps['findTaskByIdempotencyKey'],
    send: async (_item: SecretaryDelegateItem) => 'task-' + deliveries.length
  }
  const open = () => new TestCompany({
    root, spaceKey: 'personal', zh: () => true, canUse: () => true, now: () => Date.parse(at), isAgentEnabled,
    broadcast(event) { if (event.type === 'secretary') events.push(event) },
    autoTitleEnabled: () => hooks.autoTitle,
    listProjects: () => mounts.map(({ projectId }) => ({
      id: projectId, name: projectId, folderPath: null, color: '#123456', icon: 'folder',
      instructions: '', archived: false, pinned: false, createdAt: at, updatedAt: at
    })),
    engine: {
      getSession: async () => null, listSessions: async () => [], listBotSessionsSync: () => [],
      async runFastUtilityTurn(input) {
        turns.push(input)
        await hooks.reply(input)
        return { ok: true, text: '收到。', agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 1 }
      }
    },
    findTaskByIdempotencyKey: key => hooks.find(key),
    async sendToBot(item) {
      deliveries.push(item)
      return hooks.send(item)
    }
  })
  let company = open()
  t.after(async () => {
    company.dispose()
    await rm(root, { recursive: true, force: true })
  })
  let dispatch!: (query: CompanyQuery) => Promise<CompanyCommandResult>
  registerCompanyIpc({
    handle(channel, handler) {
      if (channel === IPC_CHANNELS.COMPANY_COMMAND) dispatch = query => handler(null!, query)
    }
  } as IpcMain, { companyFor: () => company, canUseActiveAgentSpace: key => key === 'personal' })
  const command = (input: CompanyCommand) => dispatch({ ...input, spaceKey: 'personal' })
  const botId = (await command({ action: 'hire', preset: 'frontend' })).botId!
  const threadId = (await command({ action: 'secretary_open', title: '分工面板' })).threadId!
  const read = async () => (await command({ action: 'secretary_thread', threadId })).thread!
  const send = (text: string) => command({ action: 'secretary_send', threadId, text })
  const confirm = (cardId: string) => command({ action: 'secretary_confirm', threadId, cardId })
  const propose = async (input: FastUtilityTurnInput, goals = ['扩大派发面板']) => {
    await callOfficeTool(input.review!.tools!, 'office_propose_dispatch', {
      items: goals.map(goal => ({ botId, goal, mounts, reason: '负责前端布局与交互' }))
    })
  }
  const idle = () => company.secretary.waitIdle()
  async function plan(goals?: string[]) {
    hooks.reply = input => propose(input, goals)
    await send('安排前端处理派发面板')
    await idle()
    hooks.reply = async () => {}
    const card = (await read()).cards.at(-1)!
    assert.equal(card?.action.kind, 'dispatch_plan')
    assert.equal(card.status, 'pending')
    return card
  }
  async function reopen() {
    await idle()
    company.dispose()
    company = open()
    return read()
  }
  return { command, botId, threadId, read, send, confirm, propose, plan, idle, reopen, hooks, turns, events,
    deliveries, get company() { return company }, get store() { return company.store } }
}

async function connectStore(t: TestContext, o: Awaited<ReturnType<typeof office>>) {
  const store = new IIParkStore('personal')
  const loaded = gate()
  const stop = store.subscribe(() => { if (store.ready) loaded.release() })
  // Drop the roster event to exercise the store's snapshot fallback as well.
  const disconnect = store.connect({
    providers: {},
    company: {
      onEvent: () => () => {},
      snapshot: () => o.company.snapshot(),
      command: (input: CompanyQuery) => o.command(input)
    }
  } as unknown as IIParkDesktopApi)
  t.after(disconnect)
  await loaded.wait
  stop()
  return store
}

test('dispatch uses the saved employee defaults and leaves the worker, access and archive settings intact', async t => {
  const o = await office(t)
  const worker = { agentType: 'codex', modelId: 'worker', reasoningEffort: null, serviceTier: 'default' } as const
  const chosen = { ...worker, modelId: 'chosen' }
  await o.command({ action: 'set_employee_defaults', botId: o.botId, config: null,
    inheritedPermissionMode: 'ask', workerConfig: worker, chatAutoArchiveDays: 7 })
  const card = await o.plan()
  const store = await connectStore(t, o)
  const employee = () => store.hud!.roster.find(r => r.botId === o.botId)!
  assert.equal(employee().inheritedPermissionMode, 'ask')
  const saving = store.saveEmployeeDefaults(employee(), chosen)
  assert.equal(store.savingEmployeeId, o.botId)
  await assert.rejects(store.saveEmployeeDefaults(employee(), null))
  await saving
  assert.equal(store.savingEmployeeId, null)
  const expected = { ...chosen, permissionMode: 'ask' }
  assert.deepEqual(employee().config, expected)
  assert.equal(o.deliveries.length, 0)
  // Stop at the delivery dependency, before any employee session or provider starts.
  o.hooks.send = async ({ botId }) => {
    assert.equal(botId, o.botId)
    assert.deepEqual(o.company.people.getEmployee(botId)!.config, expected)
    return 'saved-model-task'
  }
  assert.deepEqual((await o.confirm(card.id)).taskIds, ['saved-model-task'])
  const persisted = async () => (await o.company.snapshot()).roster.find(r => r.botId === o.botId)!
  await o.reopen()
  const after = await persisted()
  assert.deepEqual(after.config, expected)
  assert.deepEqual(after.workerConfig, worker)
  assert.equal(after.chatAutoArchiveDays, 7)
  await store.saveEmployeeDefaults(after, null)
  const inherited = await persisted()
  assert.equal(inherited.inheritedPermissionMode, 'ask')
  assert.equal(inherited.config, undefined)
})

test('a stale quick change preserves current access, archive days and a cleared or disabled worker', async t => {
  let enabled = true
  const o = await office(t, kind => kind !== 'antigravity' || enabled)
  const botId = o.botId
  const worker = { agentType: 'antigravity', modelId: 'helper', reasoningEffort: null, serviceTier: 'default' } as const
  const model = { ...worker, agentType: 'codex', modelId: 'stable' } as const
  const store = await connectStore(t, o)
  const employee = () => store.hud!.roster.find(r => r.botId === botId)!
  await store.saveEmployeeDefaults(employee(), model, { permission: 'full_auto', worker, days: 7 })
  const stale = employee()
  assert.equal(stale.config?.permissionMode, 'full_auto')
  assert.deepEqual(stale.workerConfig, worker)
  enabled = false
  const changed = { ...model, modelId: 'new' }
  await store.saveEmployeeDefaults(stale, changed)
  assert.deepEqual(employee().workerConfig, worker)
  assert.equal(employee().config?.modelId, 'new')
  await assert.rejects(store.saveEmployeeDefaults(employee(), worker))
  await assert.rejects(o.command({ action: 'set_employee_defaults', botId, model: stale.config! }))

  // A different window commits new settings while the first still holds the old roster.
  const update = o.command({ action: 'set_employee_defaults', botId, config: null,
    inheritedPermissionMode: 'ask', workerConfig: null, chatAutoArchiveDays: 17 })
  await Promise.all([update, store.saveEmployeeDefaults(stale, model)])
  assert.equal(employee().config?.permissionMode, 'ask')
  assert.equal(employee().workerConfig, undefined)
  const profile = () => o.company.people.getEmployee(botId)!
  assert.deepEqual(profile().config, { ...model, permissionMode: 'ask' })
  assert.equal(profile().workerConfig, undefined)
  assert.equal(profile().chatAutoArchiveDays, 17)
  await store.saveEmployeeDefaults(stale, null)
  assert.equal(employee().inheritedPermissionMode, 'ask')
  await o.reopen()
  assert.equal(profile().config, undefined)
  assert.equal(profile().inheritedPermissionMode, 'ask')
  assert.equal(profile().workerConfig, undefined)
})

test('a confirmation during a failed model save is rejected without scheduling delivery', async t => {
  const o = await office(t)
  const card = await o.plan()
  const store = await connectStore(t, o)
  const blocked = gate(), release = gate()
  const write = t.mock.method(o.store, 'writePeople', async () => {
    blocked.release()
    await release.wait
    throw new Error('write failed')
  })
  const saving = store.saveEmployeeDefaults(store.hud!.roster.find(r => r.botId === o.botId)!, {
    agentType: 'codex', modelId: 'stable', reasoningEffort: null, serviceTier: 'default'
  })
  await blocked.wait
  const confirmation = store.command({ action: 'secretary_confirm', threadId: o.threadId, cardId: card.id })
  release.release()
  await Promise.all([assert.rejects(confirmation), assert.rejects(saving, /write failed/)])
  write.mock.restore()
  assert.equal(store.savingEmployeeId, null)
  await o.idle()
  assert.equal((await o.read()).cards.at(-1)?.status, 'pending')
  assert.deepEqual(o.deliveries, [])
})

test('secretary_send commits the follow-up and dismissal together, then accepts only the new plan after reopen', async t => {
  const o = await office(t)
  const reviewer = (await o.command({ action: 'hire', preset: 'qa' })).botId!
  const old = await o.plan()
  assert.equal(old.action.kind, 'dispatch_plan')
  // Hardened CMP-01 boundary: LLM-proposed mounts always default to read-only until boss edits/confirms.
  assert.deepEqual(old.action.items[0]!.mounts, mounts.map(m => ({ ...m, access: 'read' as const })))
  const reply = gate()
  o.hooks.reply = async input => { await reply.wait; await o.propose(input, ['扩大面板', '验证滚动']) }
  const sent = await o.send(followUp)
  const saved = (await o.store.readSecretaryThread(o.threadId))!
  assert.equal(saved.messages.at(-1)?.id, sent.messageId)
  assert.equal(saved.messages.at(-1)?.text, followUp)
  assert.equal(saved.cards[0]?.status, 'dismissed')
  assert.equal(saved.cards[0]?.settledAt, saved.messages.at(-1)?.at)
  assert.equal(o.events.find(e => e.message?.id === sent.messageId)?.thread.openCards, 0)
  await assert.rejects(o.confirm(old.id), /已处理/)
  reply.release()
  await o.idle()
  assert.deepEqual(JSON.parse(o.turns.at(-1)!.prompt).openCards, [])
  const thread = await o.reopen()
  assert.deepEqual(thread.cards.map(c => c.status), ['dismissed', 'pending'])
  const before = o.events.length
  await assert.rejects(o.command({
    action: 'secretary_confirm', threadId: o.threadId, cardId: old.id,
    edits: { items: [{ botId: o.botId, goal: '过期界面改写的任务', mounts }] }
  }), /已处理/)
  assert.equal(o.events.length, before)
  assert.equal(o.deliveries.length, 0)
  assert.deepEqual(await o.read(), thread)
  const current = thread.cards[1]!
  const result = await o.command({
    action: 'secretary_confirm', threadId: o.threadId, cardId: current.id,
    edits: { items: [{ botId: o.botId, goal: '调整正文高度', mounts: [{ projectId: 'IIPark', access: 'read' }] },
      { botId: reviewer, goal: '验证滚动', mounts }] }
  })
  assert.equal(result.card?.status, 'confirmed')
  assert.deepEqual(result.taskIds, ['task-1', 'task-2'])
  assert.equal(o.deliveries[0]!.goal, '调整正文高度')
  assert.equal(o.deliveries[0]!.mounts[0]!.access, 'read')
  assert.deepEqual(o.deliveries.map(item => item.botId), [o.botId, reviewer])
  o.hooks.reply = async () => {}
  await o.send('进展如何')
  const after = await o.reopen()
  assert.deepEqual(after.cards.map(c => c.status), ['dismissed', 'confirmed'])
  assert.deepEqual(after.cards[1], result.card)
  assert.deepEqual(after.linkedTaskIds, result.taskIds)
  assert.equal(o.deliveries.length, 2)
})

test('draft, different thread, validation or write failure leave a plan actionable, manual dismissal still works', async t => {
  const o = await office(t)
  const old = await o.plan()
  const initial = await o.read()
  const draft = followUp
  const other = (await o.command({ action: 'secretary_open', title: '其他会话' })).threadId!
  await o.command({ action: 'secretary_send', threadId: other, text: draft })
  await o.idle()
  assert.deepEqual(await o.read(), initial)
  const before = [o.events.length, o.turns.length]
  await assert.rejects(o.send(' '), /内容长度/)
  await assert.rejects(o.send('x'.repeat(6001)), /内容长度/)
  await assert.rejects(o.command({ action: 'secretary_send', threadId: o.threadId, text: draft,
    direct: { botId: 'missing' } }), /在职员工/)
  const writing = gate(), fail = gate()
  const write = t.mock.method(o.store, 'writeSecretaryThread', async () => {
    writing.release()
    await fail.wait
    throw new Error('ENOSPC')
  })
  const rejected = o.send(draft)
  await writing.wait
  assert.deepEqual(await o.read(), initial)
  assert.deepEqual([o.events.length, o.turns.length], before)
  fail.release()
  await assert.rejects(rejected, /ENOSPC/)
  assert.equal(write.mock.callCount(), 1)
  write.mock.restore()
  assert.deepEqual([o.events.length, o.turns.length], before)
  assert.deepEqual(await o.read(), initial)
  assert.deepEqual(await o.reopen(), initial)
  const dismissed = await o.command({ action: 'secretary_dismiss', threadId: o.threadId, cardId: old.id })
  assert.equal(dismissed.card?.status, 'dismissed')
  assert.equal(dismissed.card?.settledAt, at)
  assert.deepEqual((await o.reopen()).cards[0], dismissed.card)
  await assert.rejects(o.confirm(old.id), /已处理/)
  assert.equal(o.deliveries.length, 0)
})

test('attachment-only follow-up retires all unreviewed plans even if the model fails, without touching other proposals', async t => {
  const o = await office(t)
  const first = await o.plan()
  // Old versions could persist multiple open plans, including ones whose messages have scrolled out of storage.
  const legacy = await o.read()
  legacy.cards.push({ ...first, id: 'another' }, {
    id: 'meeting', createdAt: at, status: 'pending', action: {
      kind: 'meeting_proposal', topic: '讨论布局', reason: '评审', participantIds: [o.botId], projectIds: []
    }
  })
  await o.store.writeSecretaryThread(legacy)
  await o.reopen()
  o.hooks.reply = async input => { await o.propose(input); throw new Error('Model disconnected') }
  const sent = await o.command({
    action: 'secretary_send', threadId: o.threadId, text: '',
    attachments: [{ id: 'clip', name: 'clip.png', kind: 'image', path: join(o.store.root, 'clip.png') }]
  })
  assert.ok(sent.messageId)
  const after = await o.reopen()
  assert.equal(after.messages.at(-1)?.role, 'system')
  assert.deepEqual(after.cards.map(c => c.status), ['dismissed', 'dismissed', 'pending'])
  assert.deepEqual(after.cards[2], legacy.cards[2])
  assert.equal(o.events.at(-1)?.thread.openCards, 1)
  for (const id of [first.id, 'another']) await assert.rejects(o.confirm(id), /已处理/)
  assert.equal(o.deliveries.length, 0)
})

for (const recovery of [false, true]) {
  test('a send wins against uncommitted confirmation during task lookup, recovered=' + recovery, async t => {
    const o = await office(t)
    const old = await o.plan()
    const lookup = gate(), resume = gate()
    o.hooks.find = async () => {
      lookup.release()
      await resume.wait
      return recovery ? { taskId: 'existing', goal: '既有任务', mounts, botId: o.botId } : null
    }
    const confirming = o.confirm(old.id)
    await lookup.wait
    await o.send(followUp)
    await o.idle()
    const saved = await o.read()
    resume.release()
    await assert.rejects(confirming, /已处理/)
    assert.equal(saved.cards[0]?.status, 'dismissed')
    assert.deepEqual(await o.reopen(), saved)
    assert.deepEqual(saved.linkedTaskIds, [])
    assert.equal(o.deliveries.length, 0)
  })
}

test('a late invalidation cannot replace a send already committing the dismissal', async t => {
  const o = await office(t)
  const old = await o.plan()
  await o.command({ action: 'retire', botId: o.botId })
  const writing = gate(), resume = gate()
  const save = o.store.writeSecretaryThread.bind(o.store)
  t.mock.method(o.store, 'writeSecretaryThread', async (thread: SecretaryThread) => {
    if (thread.messages.at(-1)?.text === followUp) {
      writing.release()
      await resume.wait
    }
    await save(thread)
  })
  const sending = o.send(followUp)
  await writing.wait
  const stale = assert.rejects(o.confirm(old.id), /已处理/)
  // Let validation of the retired employee reach the thread lock while the old snapshot is still visible.
  await new Promise<void>(resolve => setImmediate(resolve))
  resume.release()
  await Promise.all([sending, stale])
  assert.equal((await o.reopen()).cards[0]?.status, 'dismissed')
  assert.equal(o.deliveries.length, 0)
})

test('a committed confirmation survives a concurrent follow-up and retries only its failed item', async t => {
  const o = await office(t)
  const old = await o.plan(['调整样式', '复核小窗口'])
  const started = gate(), resume = gate()
  o.hooks.send = async item => {
    if (item.goal === '复核小窗口') throw new Error('Busy')
    started.release()
    await resume.wait
    return 'in-progress'
  }
  const confirming = o.confirm(old.id)
  await started.wait
  await o.send(followUp)
  const working = (await o.read()).cards[0]!
  assert.equal(working.status, 'pending')
  assert.equal(working.result?.items?.[0]?.status, 'pending')
  resume.release()
  const partial = await confirming
  assert.deepEqual(partial.taskIds, ['in-progress'])
  assert.deepEqual(partial.failedIndexes, [1])
  await o.send('补充一张截图')
  assert.deepEqual((await o.reopen()).cards[0], partial.card)
  o.hooks.send = async () => 'retry'
  assert.deepEqual((await o.confirm(old.id)).taskIds, ['in-progress', 'retry'])
  assert.deepEqual(o.deliveries.map(i => i.goal), ['调整样式', '复核小窗口', '复核小窗口'])
})

for (const retry of ['secretary_send', 'secretary_confirm']) {
  test('failed direct send keeps the plan, successful ' + retry + ' retry dismisses it exactly once', async t => {
    const o = await office(t)
    const old = await o.plan()
    const direct = () => o.command({
      action: 'secretary_send', threadId: o.threadId, text: '直接交办', requestId: 'direct-test', direct: { botId: o.botId }
    })
    o.hooks.send = async () => { throw new Error('Send failed') }
    const failed = await direct()
    assert.deepEqual(failed.failedIndexes, [0])
    assert.deepEqual((await o.reopen()).cards[0], old)
    o.hooks.send = async () => 'success'
    const sent = retry === 'secretary_send' ? await direct() : await o.confirm(failed.card!.id)
    assert.deepEqual(sent.taskIds, ['success'])
    assert.deepEqual((await o.reopen()).cards.map(c => c.status), ['dismissed', 'confirmed'])
    const fresh = await o.plan()
    assert.equal((await direct()).messageId, failed.messageId)
    assert.deepEqual((await o.read()).cards.at(-1), fresh)
    assert.equal(o.deliveries.length, 2)
  })
}

test('direct settlement leaves a proposal appended after its request intact, including at equal timestamps', async t => {
  const o = await office(t)
  const reply = gate(), started = gate(), finish = gate()
  o.hooks.reply = async input => { await reply.wait; await o.propose(input) }
  await o.send('准备评审建议')
  o.hooks.send = async () => { started.release(); await finish.wait; return 'direct-task' }
  const direct = o.command({ action: 'secretary_send', threadId: o.threadId, text: '交办', direct: { botId: o.botId } })
  await started.wait
  reply.release()
  await o.idle()
  finish.release()
  await direct
  const after = await o.reopen()
  assert.deepEqual(after.cards.map(c => c.status), ['confirmed', 'pending'])
  assert.equal(after.cards[1]?.action.kind, 'dispatch_plan')
})

test('failed receipt write leaves the direct request retryable and recovers the task without a second delivery', async t => {
  const o = await office(t)
  const old = await o.plan()
  const direct = () => o.command({
    action: 'secretary_send', threadId: o.threadId, text: '核对滚动', requestId: 'retry', direct: { botId: o.botId }
  })
  const write = o.store.writeSecretaryThread.bind(o.store)
  t.mock.method(o.store, 'writeSecretaryThread', async (thread: SecretaryThread) => {
    if (thread.cards.at(-1)?.status === 'confirmed') throw new Error('EIO')
    await write(thread)
  })
  await assert.rejects(direct(), /EIO/)
  assert.deepEqual((await o.read()).cards[0], old)
  const saved = await o.reopen()
  assert.deepEqual(saved.cards[0], old)
  assert.equal(saved.cards[1]?.status, 'pending')
  const item = o.deliveries[0]!
  o.hooks.find = key => key === item.idempotencyKey ? { ...item, taskId: 'task-1' } : null
  assert.deepEqual((await direct()).taskIds, ['task-1'])
  const recovered = await o.reopen()
  assert.deepEqual(recovered.cards.map(c => c.status), ['dismissed', 'confirmed'])
  assert.deepEqual(recovered.linkedTaskIds, ['task-1'])
  assert.equal(o.deliveries.length, 1)
})

test('preview commands also reject old card IDs and keep the replacement actionable', async () => {
  const mock = createMockCompanyService('personal', join(import.meta.dirname, 'fixtures'))
  const { threadId } = await mock.command({ action: 'secretary_open', title: '预览', spaceKey: 'personal' })
  assert.ok(threadId)
  const send = (text: string) => mock.command({ action: 'secretary_send', threadId, spaceKey: 'personal', text })
  const confirm = (cardId: string) => mock.command({ action: 'secretary_confirm', threadId, spaceKey: 'personal', cardId })
  const first = await send('请拟定方案')
  await assert.rejects(send(' '))
  const next = await send(followUp)
  await assert.rejects(confirm(first.card!.id), /settled/)
  assert.equal((await confirm(next.card!.id)).card?.status, 'confirmed')
  const { thread } = await mock.command({ action: 'secretary_thread', threadId, spaceKey: 'personal' })
  assert.deepEqual(thread?.cards.map(c => c.status), ['dismissed', 'confirmed'])
})

const detail = '员工 $& {{value}} · العربية\n<name>'
const tagged = () => uiError('employeeUnavailable', new Error('diagnostic'), detail)

function assertReceipt(result: CompanyCommandResult, expected: { error: string; mainNotice?: string }) {
  assert.deepEqual(result.errors, [expected.error])
  assert.deepEqual(result.errorNotices, expected.mainNotice ? [expected.mainNotice] : undefined)
  assert.deepEqual(result.card?.result?.errors, result.errors)
  assert.deepEqual(result.card?.result?.errorNotices, result.errorNotices)
  const item = result.card?.result?.items?.[0]
  assert.equal(item?.status, 'failed')
  assert.equal(item?.error, expected.error)
  assert.equal(item?.mainNotice, expected.mainNotice)
}

test('secretary direct failure preserves its own snapshot over IPC, reopen, language changes and retries', async t => {
  const o = await office(t)
  const original = getMainLocale()
  t.after(() => { setMainLocale(original) })
  setMainLocale('zh-CN')
  const expected = uiFailure('employeeUnavailable', detail)
  const direct = () => o.command({
    action: 'secretary_send', threadId: o.threadId, text: expected.error, requestId: 'receipt', direct: { botId: o.botId }
  })
  o.hooks.send = async () => { throw tagged() }
  const first = await direct()
  assertReceipt(first, expected)
  const event = o.events.find(e => e.message?.dispatchFailure)!
  const name = (await o.company.snapshot()).roster.find(r => r.botId === o.botId)!.name
  assert.deepEqual(event.message?.dispatchFailure, { targetName: name, ...expected })
  assert.deepEqual(event.card, first.card)
  const saved = await o.reopen()
  const message = saved.messages.at(-1)!
  assert.equal(saved.messages[0]?.text, '@' + name + ' ' + expected.error)
  assert.equal(saved.messages[0]?.dispatchFailure, undefined)
  assert.equal(message.text, '老板，交办给 ' + name + ' 失败：' + expected.error)
  assert.deepEqual(message.dispatchFailure, event.message?.dispatchFailure)
  for (const locale of SUPPORTED_LOCALE_CODES) {
    setMainLocale(locale)
    for (const marker of [first.errorNotices![0]!, saved.cards[0]!.result!.items![0]!.mainNotice!, message.dispatchFailure!.mainNotice!]) {
      assert.equal(displayMainMessage(locale, marker), mainNoticeText(locale, 'employeeUnavailable', detail))
    }
  }
  await o.send('follow-up')
  await o.idle()
  const prompt = o.turns.at(-1)!.prompt
  assert.doesNotMatch(prompt, /errorNotices|mainNotice|dispatchFailure|IIPark_employeeUnavailable/)
  assert.equal(JSON.parse(prompt).openCards[0].result.items[0].error, expected.error)
  o.hooks.send = async () => { throw new Error(expected.mainNotice) }
  const external = await direct()
  assertReceipt(external, { error: expected.mainNotice })
  const messages = (await o.read()).messages
  assert.deepEqual(messages.at(-1)?.dispatchFailure, { targetName: name, error: expected.mainNotice })
  assert.deepEqual(messages.find(m => m.id === message.id), message)
  o.hooks.send = async () => 'done'
  const success = await o.confirm(first.card!.id)
  assert.equal(success.errorNotices, undefined)
  assert.equal(success.card?.result?.errorNotices, undefined)
  assert.equal(success.card?.result?.items?.[0]?.mainNotice, undefined)
  assert.equal(success.card?.result?.items?.[0]?.error, undefined)
  assert.equal(success.card?.status, 'confirmed')
})

test('secretary compact errors align across mixed outcomes, redaction, restart and replacement', async t => {
  const o = await office(t)
  const card = await o.plan(['raw', 'ok', 'app', 'sensitive'])
  const expected = uiFailure('employeeUnavailable', detail)
  const sensitive = 'ghp_' + 'z'.repeat(38)
  const redacted = redactSecretsInText(uiFailure('employeeUnavailable', sensitive).error)
  assert.ok(!redacted.includes(sensitive))
  o.hooks.send = async item => {
    if (item.goal === 'raw') throw new Error(expected.error)
    if (item.goal === 'app') throw tagged()
    if (item.goal === 'sensitive') throw uiError('employeeUnavailable', new Error('private'), sensitive)
    return 'ok'
  }
  const result = await o.confirm(card.id)
  assert.deepEqual(result.failedIndexes, [0, 2, 3])
  assert.deepEqual(result.errors, [expected.error, expected.error, redacted])
  assert.deepEqual(result.errorNotices, [null, expected.mainNotice, null])
  assert.ok(!JSON.stringify(result).includes(sensitive))
  const stored = (await o.reopen()).cards[0]!.result!
  assert.deepEqual(stored.errorNotices, result.errorNotices)
  assert.deepEqual(stored.items!.map(item => item.mainNotice), [undefined, undefined, expected.mainNotice, undefined])
  o.hooks.send = async () => { throw new Error('external') }
  const external = await o.confirm(card.id)
  assert.equal(external.errorNotices, undefined)
  assert.equal(external.card?.result?.errorNotices, undefined)
  assert.ok(external.card?.result?.items?.every(item => !item.mainNotice))
})

test('secretary delegate exceptions, missing errors and storage rethrows at all five delivery sites', async t => {
  const o = await office(t)
  const plan = await o.plan()
  const thread = await o.read()
  thread.cards.push({
    id: 'hire-first', status: 'pending', createdAt: at, action: {
      kind: 'hire_proposal', name: '员工', title: '工程师', purpose: '评审', soulSeed: [], config: null,
      avatar: { v: 1, skin: 0, hair: { style: 'fringe', color: 'teal' },
        outfit: { style: 'shirt', color: 'navy' }, accessory: null, hat: null },
      reason: '评审', then: { goal: '首单', mounts }
    }
  })
  await o.store.writeSecretaryThread(thread)
  await o.reopen()
  // Simulate exceptions thrown outside the per-employee catch in CompanyServiceBase.
  const deps = o.company.secretary['deps']
  deps.delegate = async () => { throw tagged() }
  const expected = uiFailure('employeeUnavailable', detail)
  assertReceipt(await o.confirm(plan.id), expected)
  const direct = await o.command({
    action: 'secretary_send', threadId: o.threadId, text: 'direct', direct: { botId: o.botId }
  })
  assertReceipt(direct, expected)
  assertReceipt(await o.confirm(direct.card!.id), expected)
  const initial = await o.confirm('hire-first')
  assertReceipt(initial, expected)
  const retry = await o.confirm('hire-first')
  assertReceipt(retry, expected)
  assert.equal(retry.botId, initial.botId)
  deps.delegate = async () => ({ taskIds: [], failedIndexes: [0] })
  assertReceipt(await o.confirm(plan.id), uiFailure('failedSend'))
  const storage = Object.assign(new Error('storage'), { name: 'TaskStorageError' })
  deps.delegate = async () => { throw storage }
  await assert.rejects(o.confirm(plan.id), err => err === storage)
})

test('secretary summaries identify only known placeholders across events, restart and first replies', async t => {
  const o = await office(t)
  const open = async (title?: string) => (await o.command({ action: 'secretary_open', title, config: null })).thread!
  const generated = await open()
  assert.equal(generated.titleKind, 'new')
  assert.equal(o.events.at(-1)?.thread.titleKind, 'new')
  const recruitment = await o.command({ action: 'recruit', request: 'request' })
  await o.idle()
  const interview = await o.company.secretary.getThread(recruitment.threadId!)
  assert.equal(interview.titleKind, 'interview')
  const custom = await open(generated.title)
  const explicit = await open(interview.title)
  const legacy = await open('New thread')
  delete legacy.awaitingFirstReply
  await o.store.writeSecretaryThread(legacy)
  const renamed = await open()
  await o.store.writeSecretaryThread({ ...renamed, title: 'custom title' })
  await o.reopen()
  const summaries = (await o.company.snapshot()).threads
  for (const thread of [generated, interview, custom, explicit, legacy]) {
    const summary = summaries.find(s => s.id === thread.id)!
    assert.equal(summary.title, thread.title)
    assert.equal(summary.titleKind, thread.titleKind)
  }
  assert.equal(summaries.find(s => s.id === renamed.id)?.titleKind, undefined)
  assert.equal(custom.titleKind, undefined)
  assert.equal(explicit.titleKind, undefined)
  await o.command({ action: 'secretary_send', threadId: generated.id, text: 'first request' })
  await o.idle()
  assert.equal((await o.company.secretary.getThread(generated.id)).titleKind, 'new')
  o.hooks.autoTitle = true
  const next = await open()
  await o.command({ action: 'secretary_send', threadId: next.id, text: 'second request' })
  await o.idle()
  await o.reopen()
  const replaced = await o.company.secretary.getThread(next.id)
  assert.match(replaced.title, /second request/)
  assert.equal(replaced.titleKind, undefined)
  assert.equal((await o.company.snapshot()).threads.find(s => s.id === next.id)?.titleKind, undefined)

  // A model can return the exact placeholder as its own answer. Its provenance still wins.
  o.company.secretary['deps'].generateSessionTitle = async () => ({ ok: true, title: generated.title })
  const refined = await open()
  await o.command({ action: 'secretary_send', threadId: refined.id, text: 'third request' })
  await o.idle()
  await o.reopen()
  const answer = await o.company.secretary.getThread(refined.id)
  assert.equal(answer.title, generated.title)
  assert.equal(answer.titleKind, undefined)
})

test('secretary previews also distinguish explicit and generated copies of the same title', async () => {
  const mock = createMockCompanyService('personal', join(import.meta.dirname, 'fixtures'))
  const command = { action: 'secretary_open', spaceKey: 'personal', config: null } as const
  const placeholder = (await mock.command(command)).thread!
  const custom = (await mock.command({ ...command, title: placeholder.title })).thread!
  const summaries = (await mock.snapshot()).threads
  assert.equal(summaries.find(s => s.id === placeholder.id)?.titleKind, 'new')
  assert.equal(summaries.find(s => s.id === custom.id)?.titleKind, undefined)
})

test('public activity survives a proposal and never replaces the card, answer or next prompt', async t => {
  const o = await office(t)
  o.hooks.reply = async input => {
    input.review!.office!.onProgress!({ type: 'thinking_delta', blockId: 'summary', delta: '仅在过程展示' })
    await o.propose(input)
  }
  await o.send('拟一份分工')
  const thread = await o.reopen()
  const reply = thread.messages.at(-1)!
  assert.equal(reply.text, '收到。')
  assert.equal(reply.cardId, thread.cards[0]?.id)
  assert.equal(thread.cards[0]?.status, 'pending')
  assert.deepEqual(reply.activity?.map(block => block.type === 'thinking' && block.done), [true])
  assert.equal(o.deliveries.length, 0)
  o.hooks.reply = async () => {}
  await o.send('换个方案')
  await o.idle()
  assert.doesNotMatch(o.turns.at(-1)!.prompt, /仅在过程展示/)
})

test('a gap resync cannot acknowledge a newer secretary update than its snapshot contains', { timeout: 5000 }, async t => {
  const o = await office(t)
  const store = new IIParkStore('personal')
  let emit!: (event: CompanyStreamEvent) => void
  let reads = 0
  const disconnect = store.connect({
    providers: {},
    company: {
      onEvent(listener: typeof emit) { emit = listener; return () => {} },
      snapshot: () => { reads++; return o.company.snapshot() }
    }
  } as unknown as IIParkDesktopApi)
  t.after(disconnect)
  await new Promise(resolve => setImmediate(resolve))
  const before = store.seq
  const started = gate()
  const finish = gate()
  o.hooks.reply = async () => { started.release(); await finish.wait }
  await o.send('核对进度')
  await started.wait
  const officeTurn = o.turns.at(-1)!.review!.office!
  const secretary = o.company.secretary
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const publish = (delta: string) => {
    officeTurn.onProgress!({ type: 'thinking_delta', blockId: 'same', delta })
    t.mock.timers.tick(100)
    return o.events.at(-1)!
  }
  const first = publish('核对')
  // Drop the owner event. While the store is fetching the missing snapshot,
  // flush a second real throttled update just after its summary was captured.
  const summarize = secretary.summarizeThread.bind(secretary)
  t.mock.method(secretary, 'summarizeThread', (thread: SecretaryThread) => {
    const row = summarize(thread)
    queueMicrotask(() => emit(publish('清单')))
    return row
  }, { times: 1 })
  assert.ok(first.seq > before + 1)
  emit(first)
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.reset()
  const live = o.events.at(-1)!
  const pending = await o.company.snapshot()
  finish.release()
  await o.idle()
  assert.equal(reads, 2)
  assert.equal(store.seq, live.seq)
  assert.equal(store.secretaryReplies.size, 0)
  assert.deepEqual(store.secretaryProgress.get(o.threadId), live.progress)
  assert.match(JSON.stringify(live.progress), /核对清单/)
  const after = o.events.filter(e => e.seq > live.seq)
  after.forEach(emit)
  emit(first)
  store.restore(pending)
  assert.equal(store.secretaryProgress.size, 0)
  assert.equal(store.secretaryReplies.get(o.threadId)?.id, live.progress!.id)
  assert.equal(store.hud!.threads.find(s => s.id === o.threadId)?.pending, false)
  assert.equal((await o.reopen()).messages.filter(m => m.id === live.progress!.id).length, 1)
})
