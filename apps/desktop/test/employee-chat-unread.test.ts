import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { productName } from '../src/main/edition.js'
import { createIIParkRuntime, registerIIParkIpc } from '../src/main/runtime.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import type { AgentStreamEvent, LocalSession, LocalSessionSummary } from '../src/shared/types.js'

// Feed synthetic app-server notifications through the adapter, engine, disk store and IPC.
// Never start a provider or open a real profile.
async function fixture(t: TestContext, agentType: 'codex' | 'antigravity' = 'codex') {
  // The runtime rejects data roots inside a provider-managed home.
  const base = tmpdir().split(sep).includes('managed-accounts') ? process.cwd() : tmpdir()
  const dataDir = await mkdtemp(join(base, 'iipark-unread-'))
  const receipts: unknown[] = []
  const app = await createIIParkRuntime({
    dataDir, appVersion: 'test', getMainWindow: () => null,
    broadcast: (channel, event) => {
      if (channel === IIPARK_IPC.SESSIONS_EVENT && (event as { type: string }).type === 'employee_reply_read') {
        receipts.push(event)
      }
    },
    isWindowActive: () => false, startSubagentServer: false, startQuotaPolling: false
  })
  t.after(async () => {
    await app.dispose()
    await rm(dataDir, { recursive: true, force: true })
  })
  const ipc = new Map()
  registerIIParkIpc({ handle: (key, fn) => ipc.set(key, fn) }, app, {} as never)
  const engine = app.agentEngine as any
  const adapter = engine.codexAdapter
  const { session } = await app.agentEngine.openSession({
    agentType, title: 'fixture', titleSource: 'user'
  }, { employeeChatBotId: 'fixture' })
  const chat: LocalSession = engine.sessions.get(session.id)
  const row = async (): Promise<LocalSessionSummary> =>
    (await ipc.get(IIPARK_IPC.SESSIONS_LIST)(null, 'personal')).find((s: LocalSessionSummary) => s.id === chat.id)
  const read = (id: string) => ipc.get(IIPARK_IPC.SESSIONS_READ_BOSS_REPLY)(null, chat.id, id)
  const count = async () => (await row()).unreadReplyCount
  function turn(planning = false) {
    const id = 'msg-' + chat.messages.length
    const turnId = 'turn-' + id
    const createdAt = '2026-12-27T15:48:33.945Z'
    chat.messages.push({ role: 'user', id: 'q-' + id, createdAt, text: 'fixture', blocks: [],
      nativeCommand: planning ? { name: 'plan', agentType: 'codex', kind: 'workflow' } : undefined },
      { role: 'assistant', id, createdAt, planning, blocks: [] })
    const emit = (event: object) => engine.applyAndForwardEvent(chat, { sessionId: chat.id, messageId: id, ...event })
    const rt = { sessionId: chat.id, threadId: 'thread', pendingApprovals: new Map(), pendingQuestions: new Map(),
      activeTurn: undefined }
    rt.activeTurn = adapter.createTurn(rt, rt.threadId, { messageId: id, callbacks: { onEvent: emit } }).activeTurn
    const send = (method: string, params: object) =>
      adapter.handleNotification(rt, { method, params: { threadId: rt.threadId, turnId, ...params } })
    send('turn/started', { turn: { id: turnId } })
    const finish = (status = 'completed') => send('turn/completed', { turn: { id: turnId, status } })
    const delta = (type = 'agentMessage') => send('item/' + type + '/delta', { itemId: id, delta: 'same' })
    const item = (type: string, phase?: string, text = 'same') =>
      send('item/completed', { item: { type, id, phase, text } })
    const tool = () => send('item/completed', {
      item: { type: 'commandExecution', id: 'tool', command: 'fixture', status: 'completed', aggregatedOutput: 'same' }
    })
    const media = (origin: 'tool' | 'message') => engine.receiveMedia(chat, id, 'asset', {
      type: 'resource_link', uri: 'file:///fixture.png'
    }, undefined, origin)
    return { id, send, emit, finish, delta, item, tool, media }
  }
  return { turn, chat, count, read, row, receipts, reads: app.conversationReads, engine, dataDir }
}

for (const limit of ['max_tokens', 'max_turn_requests']) {
  test(productName + ' ACP text cut short by ' + limit + ' preserves the previous unread count', async t => {
    const { chat, count, read, engine, dataDir } = await fixture(t, 'antigravity')
    const adapter = engine.agyAdapter
    const sessionId = chat.id, acpSessionId = 'fixture'
    async function prompt(stopReason: string) {
      const messageId = 'msg-' + chat.messages.length, createdAt = new Date().toISOString()
      chat.messages.push({ role: 'user', id: 'q-' + messageId, text: 'fixture', blocks: [], createdAt },
        { role: 'assistant', id: messageId, blocks: [], createdAt })
      const events: AgentStreamEvent[] = []
      const onEvent = (event: AgentStreamEvent) => {
        events.push(event)
        engine.applyAndForwardEvent(chat, event)
      }
      // Only the transport is synthetic. Each response has the same single text chunk.
      const rt = {
        sessionId, acpSessionId, cwd: dataDir, onEvent, availableCommands: [],
        pendingApprovals: new Map(), pendingQuestions: new Map(), subagents: new Map(),
        subagentAliases: new Map(), abandonedForkIds: new Set(),
        client: { request: async (method: string) => {
          assert.equal(method, 'session/prompt')
          adapter.handleNotification(rt, { method: 'session/update', params: { sessionId: acpSessionId,
            update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'same' } } } })
          return { stopReason }
        } }
      }
      await adapter.promptSession(rt, { sessionId, messageId, cwd: dataDir, text: 'fixture',
        preserveWarmSessionMode: true, callbacks: { onEvent } }, acpSessionId, false)
      assert.deepEqual(events.map(e => e.type), ['turn_started', 'text_delta', 'turn_completed'])
      const end = events.at(-1)
      assert.ok(end?.type === 'turn_completed' && !end.stopped)
      assert.equal(chat.status, 'idle')
      assert.ok(!chat.interrupted && !chat.lastError)
      return messageId
    }
    await prompt(limit)
    assert.equal(await count(), 0)
    const first = await prompt('end_turn')
    assert.equal(await count(), 1)
    await prompt(limit)
    assert.equal(await count(), 1)
    const last = await prompt('end_turn')
    await read(first)
    assert.equal(await count(), 2)
    await read(last)
    assert.equal(await count(), 0)
  })
}

test(productName + ' independent chat ignores process-only completions', async t => {
  const { turn, count } = await fixture(t)
  const cases: Record<string, (x: ReturnType<typeof turn>) => void> = {
    empty: () => {},
    thinking: x => x.emit({ type: 'thinking_delta', blockId: 't', delta: 'same' }),
    commentary: x => x.item('agentMessage', 'commentary'),
    latePhase: x => { x.delta(); x.item('agentMessage', 'commentary') },
    stream: x => x.delta(),
    tool: x => x.tool(),
    toolMedia: x => x.media('tool'),
    worker: x => x.emit({ type: 'text_delta', blockId: 'w', subagentId: 'worker', delta: 'same' }),
    checklist: x => x.send('turn/plan/updated', { plan: [{ step: 'same', status: 'inProgress' }] }),
    planStream: x => x.delta('plan'),
    intermediatePlan: x => { x.item('plan'); x.tool() },
    asyncMessage: x => x.send('item/completed', { item: { type: 'agentMessage', id: x.id, text: 'same', delivery: 'async' } }),
    previousTurn: x => x.send('item/completed', {
      turnId: 'old', item: { type: 'agentMessage', id: 'late', text: 'same', phase: 'final_answer' }
    }),
    whitespace: x => x.item('agentMessage', 'final_answer', ' ')
  }
  for (const [name, run] of Object.entries(cases)) {
    const x = turn(name === 'intermediatePlan' || name === 'planStream')
    run(x)
    assert.equal(await count(), 0, name + ' while streaming')
    x.finish()
    assert.equal(await count(), 0, name)
  }
})

test(productName + ' final_answer plan counts without a separate agent message', async t => {
  const { turn, chat, count, reads } = await fixture(t)
  await reads.update('personal', { incrementUnreadReplies: { [chat.id]: 2 } })
  // At the app-server boundary, model proposed_plan followed by task_complete
  // with last_agent_message=null as a completed plan and no agentMessage item.
  for (const completed of [false, true]) {
    const plan = turn(true)
    const id = 'plan-' + plan.id
    plan.send('item/plan/delta', { itemId: id, delta: 'same' })
    if (completed) plan.send('item/completed', { item: { type: 'plan', id, phase: 'final_answer', text: 'same' } })
    assert.equal(await count(), 2)
    plan.finish()
    assert.equal(chat.status, 'idle')
    assert.ok(!chat.interrupted && !chat.lastError)
    assert.deepEqual(chat.messages.at(-1)?.blocks, [
      { type: 'text', id, text: 'same', plan: true, commentary: false }
    ])
    assert.equal(await count(), completed ? 3 : 2)
  }
})

test(productName + ' completed plans and final answers count once and survive unrelated turns', async t => {
  const { turn, chat, count, read, row, receipts, reads } = await fixture(t)
  const plan = turn(true)
  plan.delta('plan')
  plan.item('plan')
  assert.equal(await count(), 0)
  plan.finish()
  assert.equal(await count(), 1)
  const progress = turn()
  progress.item('agentMessage', 'commentary', 'new preview')
  await read(plan.id)
  progress.finish()
  assert.equal(await count(), 1)
  assert.equal((await row()).lastMessagePreview, 'new preview')
  assert.notEqual((await row()).updatedAt, chat.messages.at(-1)?.createdAt)
  turn().finish('interrupted')
  assert.equal(await count(), 1)
  turn().finish('failed')
  assert.equal(await count(), 1)
  const answer = turn()
  answer.delta()
  answer.item('agentMessage', 'final_answer')
  answer.finish()
  assert.equal(await count(), 2)
  await read(plan.id)
  assert.equal(await count(), 2)
  assert.deepEqual(receipts, [])
  await read(answer.id)
  assert.equal(await count(), 0)
  assert.deepEqual(receipts, [{
    type: 'employee_reply_read', sessionId: chat.id, employeeChatBotId: 'fixture', spaceKey: 'personal'
  }])
  reads.clearCache()
  await reads.update('personal', { mergeLegacy: { unreadReplies: { [chat.id]: 2 } } })
  assert.equal(await count(), 0)
  const next = turn()
  next.item('agentMessage', undefined, 'unphased answer')
  next.finish()
  const empty = turn()
  empty.finish()
  reads.clearCache()
  assert.equal(await count(), 1)
  await read(empty.id)
  reads.clearCache()
  assert.equal(await count(), 0)
})

test(productName + ' silent, pending and failed turns preserve a previous media answer', async t => {
  const { turn, chat, count, read } = await fixture(t)
  const image = turn()
  image.media('message')
  image.finish()
  assert.equal(await count(), 1)
  const silent = turn()
  chat.messages.at(-2)!.automated = true
  silent.item('agentMessage', 'final_answer', 'NO_REPLY')
  silent.finish()
  assert.equal(await count(), 1)
  const failed = turn()
  failed.delta()
  failed.finish('failed')
  assert.equal(await count(), 1)
  const pending = turn()
  pending.emit({ type: 'approval_requested', approval: {
    type: 'approval', id: 'a', approvalId: 'a', status: 'pending'
  } })
  pending.finish()
  assert.equal(chat.status, 'waiting_approval')
  await read(pending.id)
  assert.equal(await count(), 1)
})
