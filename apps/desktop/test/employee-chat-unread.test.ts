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
  const rt = { sessionId: chat.id, threadId: 'thread', pendingApprovals: new Map(), pendingQuestions: new Map(),
    activeTurn: undefined }
  function turn(planning = false, startNow = true) {
    const id = 'msg-' + chat.messages.length
    const turnId = 'turn-' + id
    const createdAt = '2026-12-27T15:48:33.945Z'
    chat.messages.push({ role: 'user', id: 'q-' + id, createdAt, text: 'fixture', blocks: [],
      nativeCommand: planning ? { name: 'plan', agentType: 'codex', kind: 'workflow' } : undefined },
      { role: 'assistant', id, createdAt, planning, blocks: [] })
    const emit = (event: object) => engine.applyAndForwardEvent(chat, { sessionId: chat.id, messageId: id, ...event })
    rt.activeTurn = adapter.createTurn(rt, rt.threadId, { messageId: id, callbacks: { onEvent: emit } }).activeTurn
    const send = (method: string, params: object) =>
      adapter.handleNotification(rt, { method, params: { threadId: rt.threadId, turnId, ...params } })
    const start = () => send('turn/started', { turn: { id: turnId } })
    if (startNow) start()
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
    return { id, turnId, start, send, emit, finish, delta, item, tool, media }
  }
  return { turn, chat, count, read, row, receipts, reads: app.conversationReads, engine, dataDir }
}

const acpText = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })

async function acpFixture(t: TestContext) {
  const f = await fixture(t, 'antigravity')
  const { chat, engine, dataDir } = f
  const adapter = engine.agyAdapter
  const sessionId = chat.id, acpSessionId = 'fixture'
  async function prompt(stopReason: string, updates?: object[]) {
    const messageId = 'msg-' + chat.messages.length, createdAt = new Date().toISOString()
    chat.messages.push({ role: 'user', id: 'q-' + messageId, text: 'fixture', blocks: [], createdAt },
      { role: 'assistant', id: messageId, blocks: [], createdAt })
    const events: AgentStreamEvent[] = []
    const onEvent = (event: AgentStreamEvent) => {
      events.push(event)
      engine.applyAndForwardEvent(chat, event)
    }
    // Only the transport is synthetic.
    const rt = {
      sessionId, acpSessionId, cwd: dataDir, onEvent, availableCommands: [],
      pendingApprovals: new Map(), pendingQuestions: new Map(), subagents: new Map(),
      subagentAliases: new Map(), abandonedForkIds: new Set(), handledAskQuestionToolIds: new Set(),
      client: { request: async (method: string) => {
        assert.equal(method, 'session/prompt')
        for (const update of updates ?? [acpText('same')]) {
          adapter.handleNotification(rt, { method: 'session/update', params: { sessionId: acpSessionId, update } })
        }
        return { stopReason }
      } }
    }
    await adapter.promptSession(rt, { sessionId, messageId, cwd: dataDir, text: 'fixture',
      preserveWarmSessionMode: true, callbacks: { onEvent } }, acpSessionId, false)
    if (!updates) assert.deepEqual(events.map(e => e.type), ['turn_started', 'text_delta', 'turn_completed'])
    const end = events.at(-1)
    assert.ok(end?.type === 'turn_completed' && !end.stopped)
    assert.equal(chat.status, 'idle')
    assert.ok(!chat.interrupted && !chat.lastError)
    return messageId
  }
  return { ...f, prompt }
}

for (const limit of ['max_tokens', 'max_turn_requests']) {
  test(productName + ' ACP text cut short by ' + limit + ' preserves the previous unread count', async t => {
    const { count, read, prompt } = await acpFixture(t)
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

test(productName + ' ACP thoughts split text and preserve the order of successive thinking blocks', async t => {
  const { prompt, chat, count, read } = await acpFixture(t)
  const thought = { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 't' } }
  const answer = await prompt('end_turn', [acpText('X'), thought, thought, acpText('Y')])
  const first = await count()
  const types = () => chat.messages.at(-1)!.blocks.map(b => b.type === 'text' ? b.text : b.type)
  const answered = types()
  await read(answer)
  await prompt('end_turn', [thought, acpText('X'), thought])
  assert.deepEqual([first, await count()], [1, 0])
  assert.deepEqual(answered, ['X', 'thinking', 'Y'])
  assert.deepEqual(types(), ['thinking', 'X', 'thinking'])
})

test(productName + ' ACP quiet tools interrupt progress without hiding subsequent answers or changing cards', async t => {
  const { prompt, chat, count, read } = await acpFixture(t)
  const counts: Record<string, number[]> = {}
  for (const name of ['Read', 'update_steps', 'TodoWrite', 'update_focus']) {
    const steps = [{ content: 'fixture', status: 'in_progress' }]
    const rawInput = name === 'TodoWrite' ? { todos: steps } : name === 'update_steps' ? { steps } : {}
    const call = { sessionUpdate: 'tool_call', toolCallId: 'tool', name, status: 'in_progress', rawInput }
    const done = { ...call, sessionUpdate: 'tool_call_update', status: 'completed' }
    const progress = await prompt('end_turn', [acpText('X'), call, done, acpText(' ')])
    const before = await count()
    await read(progress)
    const echo = { sessionUpdate: 'tool_call_update', toolCallId: 'tool', status: 'completed' }
    const answer = await prompt('end_turn', [acpText('X'), call, acpText('Y'), done, echo])
    counts[name] = [before, await count()]
    const message = chat.messages.at(-1)!
    assert.equal(message.blocks.some(b => b.type === 'tool_call'), name === 'Read', name)
    assert.deepEqual(message.blocks.filter(b => b.type === 'text').map(b => b.text), ['X', 'Y'])
    if (name === 'update_steps' || name === 'TodoWrite') assert.equal(message.planSteps?.[0]?.content, 'fixture')
    await read(answer)
  }
  assert.deepEqual(counts, { Read: [0, 1], update_steps: [0, 1], TodoWrite: [0, 1], update_focus: [0, 1] })
})

test(productName + ' independent chat ignores process-only completions', async t => {
  const { turn, chat, count } = await fixture(t)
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
    intermediateText: x => {
      x.item('agentMessage')
      x.send('item/completed', { item: { type: 'agentMessage', id: 'note', phase: 'commentary', text: 'same' } })
      x.tool()
    },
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
    assert.equal(chat.status, 'idle', name)
    assert.equal(await count(), 0, name)
  }
})

test(productName + ' a late review cannot create a reply in another turn', async t => {
  const { turn, count, read } = await fixture(t)
  const item = { type: 'exitedReviewMode', id: 'review', review: 'same' }
  const stale = turn()
  stale.send('item/completed', { turnId: 'old', item })
  stale.finish()
  assert.equal(await count(), 0)
  const current = turn()
  current.send('item/completed', { item })
  current.finish()
  assert.equal(await count(), 1)
  await read(current.id)
  assert.equal(await count(), 0)
  // On a warm thread a new request can be waiting for turn/started when the old review arrives.
  const pending = turn(false, false)
  pending.send('item/completed', { turnId: current.turnId, item })
  pending.start()
  pending.finish()
  assert.equal(await count(), 0, 'already read review before turn/started')
})

test(productName + ' old start and completion cannot claim a pending Codex turn', async t => {
  const { turn, count, read, chat } = await fixture(t)
  for (const late of ['finish', 'start'] as const) {
    const old = turn()
    old.finish()
    const next = turn(false, false)
    old[late]()
    next.start()
    next.item('agentMessage', 'final_answer')
    next.finish()
    assert.equal(await count(), 1, late)
    await read(next.id)
  }
  const plan = turn(true, false)
  plan.item('plan', 'final_answer')
  plan.start()
  plan.finish()
  assert.equal(chat.status, 'idle')
  assert.equal(await count(), 1, 'current plan delivered before turn/started')
})

test(productName + ' a duplicate completion does not close the next thinking block', async t => {
  const { turn, chat, count } = await fixture(t)
  const old = turn()
  old.finish()
  const next = turn()
  next.send('item/reasoning/summaryTextDelta', { itemId: 'thinking', delta: 'same' })
  old.finish()
  const block = chat.messages.at(-1)!.blocks.at(-1)
  assert.ok(block?.type === 'thinking' && !block.done)
  next.finish()
  assert.equal(await count(), 0)
})

test(productName + ' late notifications are isolated even if the previous turn ended before its start arrived', async t => {
  const { turn, count, read } = await fixture(t)
  const item = { type: 'exitedReviewMode', id: 'review', review: 'same' }
  for (const status of ['completed', 'interrupted', 'failed']) {
    for (const started of [true, false]) {
      const old = turn(false, started)
      old.finish(status)
      const pending = turn(false, false)
      old.send('item/completed', { item })
      pending.start()
      pending.finish()
      assert.equal(await count(), 0, status)
      const next = turn(false, false)
      old.finish(status)
      next.start()
      next.item('agentMessage', 'final_answer')
      next.finish()
      assert.equal(await count(), 1, status)
      await read(next.id)
    }
  }
})

test(productName + ' late progress cannot displace the current final answer or plan', async t => {
  const { turn, count, read, row } = await fixture(t)
  for (const type of ['agentMessage', 'plan']) {
    const current = turn(type === 'plan')
    current.item(type, 'final_answer', 'answer')
    current.send('item/agentMessage/delta', { turnId: 'old', itemId: 'late', delta: 'progress' })
    current.send('item/completed', {
      turnId: 'old', item: { type: 'agentMessage', id: 'late', text: 'progress', phase: 'commentary' }
    })
    current.finish()
    assert.equal(await count(), 1)
    assert.equal((await row()).lastMessagePreview, 'answer')
    await read(current.id)
  }
})

test(productName + ' an explicit final answer or plan survives a trailing tool in the same turn', async t => {
  const { turn, chat, count, read } = await fixture(t)
  for (const type of ['agentMessage', 'plan']) {
    const current = turn(type === 'plan')
    current.item(type, 'final_answer')
    current.tool()
    assert.equal(chat.messages.at(-1)?.blocks.at(-1)?.type, 'tool_call')
    assert.equal(await count(), 0)
    current.finish()
    assert.equal(await count(), 1, type)
    await read(current.id)
    assert.equal(await count(), 0)
  }
})

test(productName + ' a goal continuation cannot reuse a previous final answer', async t => {
  const { turn, chat, count } = await fixture(t)
  for (const started of [true, false]) {
    const goal = turn(false, started)
    goal.send('thread/goal/updated', { goal: { status: 'active' } })
    goal.item('agentMessage', 'final_answer')
    goal.finish()
    const turnId = 'continuation-' + goal.id
    goal.send('turn/started', { turn: { id: turnId } })
    goal.send('thread/goal/updated', { goal: { status: 'complete' } })
    goal.send('turn/completed', { turnId, turn: { id: turnId, status: 'completed' } })
    assert.equal(chat.status, 'idle')
    assert.equal(await count(), 0)
  }
})

test(productName + ' a goal continuation cannot inherit a review or late items from its previous turn', async t => {
  const { turn, chat, count } = await fixture(t)
  const goal = turn()
  goal.send('thread/goal/updated', { goal: { status: 'active' } })
  goal.send('item/completed', { item: { type: 'exitedReviewMode', id: 'review', review: 'same' } })
  goal.finish()
  goal.item('agentMessage', 'final_answer', 'late')
  assert.equal(chat.messages.at(-1)?.blocks.length, 1)
  goal.start()
  const turnId = 'continuation'
  goal.send('turn/started', { turn: { id: turnId } })
  goal.send('thread/goal/updated', { goal: { status: 'complete' } })
  goal.send('turn/completed', { turnId, turn: { id: turnId, status: 'completed' } })
  assert.equal(chat.status, 'idle')
  assert.equal(await count(), 0)
})

test(productName + ' a trailing tool preserves the automated mail protocol only on automated turns', async t => {
  const { turn, chat, count } = await fixture(t)
  for (const automated of [true, false]) {
    const current = turn()
    chat.messages.at(-2)!.automated = automated
    current.send('item/completed', { item: { type: 'agentMessage', id: 'note', phase: 'commentary', text: 'same' } })
    current.item('agentMessage', 'final_answer', 'NO_REPLY')
    current.tool()
    current.finish()
    assert.equal(await count(), automated ? 0 : 1)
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

test(productName + ' legacy counts survive focus and progress, and a receipt only clears its chat', async t => {
  const { engine, turn, chat, count, read, reads } = await fixture(t)
  const legacy = { unreadReplies: { [chat.id]: 2, other: 1 } }
  await reads.update('personal', { mergeLegacy: legacy })
  reads.clearCache()
  await engine.manageEmployeeChat('personal', 'fixture', chat.id, { action: 'focus' }, () => assert.fail())
  assert.equal(await count(), 2)
  const progress = turn()
  progress.item('agentMessage', 'commentary')
  progress.finish()
  assert.equal(await count(), 2)
  await read(progress.id)
  reads.clearCache()
  const snapshot = await reads.update('personal', { mergeLegacy: legacy })
  assert.deepEqual(snapshot.unreadReplies, { other: 1 })
})

test(productName + ' system notices after a reply neither consume nor block its receipt', async t => {
  const { turn, chat, count, read, receipts, reads } = await fixture(t)
  const compact = () => chat.messages.push({
    id: 'system-' + chat.messages.length, createdAt: new Date().toISOString(),
    role: 'system', text: 'fixture', blocks: []
  })
  const first = turn()
  first.item('agentMessage', 'final_answer')
  first.finish()
  compact()
  compact()
  assert.equal(await count(), 1)
  await read(first.id)
  reads.clearCache()
  assert.equal(await count(), 0)
  const second = turn(true)
  second.item('plan')
  second.finish()
  compact()
  await read(chat.messages.at(-1)!.id)
  await read(first.id)
  assert.equal(await count(), 1)
  await read(second.id)
  assert.equal(await count(), 0)
  assert.equal(receipts.length, 2)
})

test(productName + ' a reply arriving during an older receipt stays unread', async t => {
  const { turn, count, read, reads } = await fixture(t)
  const answer = () => {
    const reply = turn()
    reply.item('agentMessage', 'final_answer')
    reply.finish()
    return reply.id
  }
  // Interleave completion with the real IPC handler, including the gap between
  // resolving a session snapshot and queuing the clear. No timer or mocked store.
  for (let delay = 0; delay <= 6; delay++) {
    const first = answer()
    assert.equal(await count(), 1)
    const pending = read(first)
    for (let i = 0; i < delay; i++) await Promise.resolve()
    const second = answer()
    await pending
    await reads.flushAll()
    reads.clearCache()
    const remaining = await count()
    assert.ok(remaining === 1 || remaining === 2, 'unexpected count after ' + delay + ' microtasks: ' + remaining)
    await read(second)
  }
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
