import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { IpcMain } from 'electron'
import type { FastUtilityTurnInput } from '../src/main/agents/engine.js'
import { callOfficeTool } from '../src/main/agents/office-turn-tools.js'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import { createMockCompanyService } from '../src/main/company/mock.js'
import { CompanyServiceBase, type CompanyDeps } from '../src/main/company/service-base.js'
import type { SecretaryDelegateItem } from '../src/main/company/secretary.js'
import type { CompanyCommand, CompanyCommandResult, CompanyQuery, CompanyStreamEvent, SecretaryThread } from '../src/shared/company.js'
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

async function office(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'iipark-secretary-dispatch-'))
  const events: Extract<CompanyStreamEvent, { type: 'secretary' }>[] = []
  const deliveries: SecretaryDelegateItem[] = []
  const turns: FastUtilityTurnInput[] = []
  const hooks = {
    reply: async (_input: FastUtilityTurnInput) => {},
    find: (() => null) as CompanyDeps['findTaskByIdempotencyKey'],
    send: async (_item: SecretaryDelegateItem) => 'task-' + deliveries.length
  }
  const open = () => new TestCompany({
    root, spaceKey: 'personal', zh: () => true, canUse: () => true, now: () => Date.parse(at),
    broadcast(event) { if (event.type === 'secretary') events.push(event) },
    autoTitleEnabled: () => false,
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
    deliveries, get store() { return company.store } }
}

test('secretary_send commits the follow-up and dismissal together, then accepts only the new plan after reopen', async t => {
  const o = await office(t)
  const reviewer = (await o.command({ action: 'hire', preset: 'qa' })).botId!
  const old = await o.plan()
  assert.equal(old.action.kind, 'dispatch_plan')
  assert.deepEqual(old.action.items[0]!.mounts, mounts)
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
