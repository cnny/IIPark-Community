import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { callOfficeTool } from '../src/main/agents/office-turn-tools.js'
import { AcpAgentAdapter } from '../src/main/agents/agy-adapter.js'
import type { AgentSendTurnParams } from '../src/main/agents/types.js'
import { IIParkStore } from '../src/renderer/state/store.js'
import type { CompanyStreamEvent } from '../src/shared/company.js'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { createCompanyService } from '../src/main/company/service.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import type { AgentModelSelection, CompanyCommand } from '../src/shared/company.js'
import type { AgentKind } from '../src/shared/types.js'

const campus: AgentModelSelection = { agentType: 'codex', modelId: 'campus', reasoningEffort: 'low', serviceTier: 'default' }
const picked: AgentModelSelection = { agentType: 'antigravity', modelId: 'custom', reasoningEffort: 'high', serviceTier: 'priority' }

async function fixture(t: TestContext, hooks?: {
  turn: (input: AgentSendTurnParams) => Promise<void>
  broadcast: (event: CompanyStreamEvent) => void
}) {
  const dir = await mkdtemp(join(tmpdir(), 'iipark-secretary-model-'))
  const spaces = new SpaceManager(dir)
  const defaults = { ...campus }
  const received: AgentModelSelection[] = []
  const unexpected = async () => assert.fail('unexpected external request')
  const engine = new LocalAgentEngine({
    userDataPath: dir, spaceManager: spaces, getMainWindow: () => null, getMcpEnv: () => null,
    getProject: () => null, getSyncedSkillsSummary: unexpected,
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, enabledAgents: { codex: true, antigravity: true } }),
    resolveManagedHomes: () => ({
      codexHomeDir: join(dir, 'managed/.codex'), agyGeminiDir: join(dir, 'managed/.gemini'), agyAppDataDirName: 'test'
    }),
    emitEvent: () => {}
  })
  // Run the real utility turn up to the adapter boundary. Never start a CLI or tool server.
  engine.setSubagentMcpServer({
    issueOfficeTurnConfig: () => null, revokeSessionToken: () => {}
  } as unknown as Parameters<typeof engine.setSubagentMcpServer>[0])
  for (const kind of ['codex', 'antigravity'] as const) {
    engine.registerAdapter({
      kind, disposeAll: async () => {}, closeSession: async () => {}, abortTurn: async () => {},
      getCapabilities: unexpected, getModelCatalog: unexpected,
      respondApproval: unexpected, respondAskQuestion: unexpected,
      async sendTurn(input) {
        const { sessionId, messageId, modelId, reasoningEffort, serviceTier, callbacks } = input
        received.push({ agentType: kind, modelId, reasoningEffort, serviceTier })
        callbacks.onExternalThreadId(sessionId)
        if (hooks) return hooks.turn(input)
        callbacks.onEvent({ type: 'text_delta', sessionId, messageId, blockId: 'reply', delta: 'ok' })
        callbacks.onEvent({ type: 'turn_completed', sessionId, messageId })
      }
    })
  }
  const turns = t.mock.method(engine, 'runFastUtilityTurn')
  const create = () => createCompanyService({
    root: spaces.getPaths('personal').rootDir, spaceKey: 'personal', engine,
    canUse: () => true, zh: () => true, broadcast: hooks?.broadcast ?? (() => {}), listProjects: () => [],
    sendToBot: async () => assert.fail('unexpected dispatch'), findTaskByIdempotencyKey: () => null,
    autoTitleEnabled: () => false, getDefaultSelection: () => defaults,
    isAgentEnabled: kind => kind === 'codex' || kind === 'antigravity'
  })
  let company = create()
  t.after(async () => {
    company.dispose()
    await engine.disposeAll()
    await rm(dir, { recursive: true, force: true })
  })
  const command = (input: CompanyCommand) => company.command({ spaceKey: 'personal', ...input })
  const open = async (availableAgents?: AgentKind[]) =>
    (await command({ action: 'secretary_open', availableAgents })).thread!
  const pick = (threadId: string, config: AgentModelSelection | null) =>
    command({ action: 'secretary_thread_config', threadId, config })
  async function send(threadId: string, expected: AgentModelSelection) {
    const before = received.length
    await command({ action: 'secretary_send', threadId, text: 'test' })
    await company.secretary.waitIdle()
    const [input] = turns.mock.calls.at(-1)!.arguments
    assert.deepEqual({
      agentType: input.preferredAgentType, modelId: input.modelId,
      reasoningEffort: input.review?.reasoningEffort, serviceTier: input.serviceTier
    }, expected)
    assert.deepEqual(received.slice(before), [expected])
    assert.equal((await company.secretary.getThread(threadId)).messages.at(-1)?.role, 'secretary')
  }
  return {
    command, open, pick, send, defaults, engine,
    get company() { return company },
    get store() { return company.store },
    restart() {
      company.dispose()
      company = create()
    }
  }
}

test('an immediate open waits for the manual pick, persists all fields and sends them on the first turn', async t => {
  const f = await fixture(t)
  const first = await f.open()
  await f.send(first.id, campus)
  const [, next, duplicate] = await Promise.all([f.pick(first.id, picked), f.open(), f.open()])
  assert.notEqual(first.id, next.id)
  assert.equal(duplicate.id, next.id)
  assert.deepEqual(next.config, picked)
  assert.deepEqual((await f.store.readSecretaryThread(next.id))?.config, picked)
  assert.equal(next.modelChoice, undefined)
  await f.send(next.id, picked)
  assert.deepEqual(f.defaults, campus)
})

test('history, replies, reload and archiving do not change the last pick, including explicit inheritance', async t => {
  const f = await fixture(t)
  const old = await f.open()
  await f.pick(old.id, campus)
  await f.send(old.id, campus)
  const active = await f.open()
  await f.pick(active.id, picked)
  await f.send(active.id, picked)
  assert.deepEqual((await f.command({ action: 'secretary_thread', threadId: old.id })).thread?.config, campus)
  await f.send(old.id, campus)
  f.restart()
  const next = await f.open()
  assert.deepEqual(next.config, picked)
  await f.send(next.id, picked)
  await f.pick(next.id, null)
  await f.command({ action: 'secretary_archive', threadId: next.id })
  f.restart()
  const following = await f.open()
  assert.equal(following.config, null)
  f.defaults.modelId = 'changed-after-open'
  await f.send(following.id, f.defaults)
  assert.equal((await f.store.readSecretaryThread(following.id))?.config, null)
  assert.deepEqual((await f.store.readSecretaryThread(active.id))?.config, picked)
  await f.command({ action: 'secretary_profile', config: campus })
  await f.send((await f.open()).id, campus)
})

test('New reuses the same blank ID, applies the last pick and clears stale overrides when following', async t => {
  const f = await fixture(t)
  const old = await f.open()
  await f.pick(old.id, campus)
  await f.send(old.id, campus)
  const current = await f.open()
  await f.send(current.id, campus)
  const blank = await f.open()
  await f.pick(current.id, picked)
  await f.command({ action: 'secretary_thread', threadId: old.id })
  await f.send(old.id, campus)
  const history = (await f.store.readSecretaryThread(old.id))!
  await f.store.writeSecretaryThread({ ...history, updatedAt: '2099-01-01T00:00:00.000Z' })
  f.restart()
  const reused = await f.open(['codex', 'antigravity'])
  assert.equal(reused.id, blank.id)
  assert.equal(reused.createdAt, blank.createdAt)
  assert.deepEqual((await f.store.readSecretaryThread(blank.id))?.config, picked)
  await f.send(reused.id, picked)

  const pinned = await f.open()
  assert.deepEqual(pinned.config, picked)
  await f.pick(current.id, null)
  f.restart()
  const following = await f.open()
  assert.equal(following.id, pinned.id)
  assert.equal((await f.store.readSecretaryThread(pinned.id))?.config, null)
  f.defaults.modelId = 'new-campus'
  await f.send(following.id, f.defaults)
  assert.deepEqual((await f.store.readSecretaryThread(reused.id))?.config, picked)
})

test('unavailable picks and failed writes do not replace the preference when reusing a blank', async t => {
  const f = await fixture(t)
  const original = await f.open()
  await f.pick(original.id, picked)
  const fallback = await f.open(['codex'])
  assert.equal(original.id, fallback.id)
  assert.equal(fallback.config, null)
  assert.equal((await f.open([])).id, fallback.id)
  f.restart()
  await f.send(fallback.id, campus)
  const failure = t.mock.method(f.store, 'writeSecretaryThread', async () => { throw new Error('test write failure') })
  await assert.rejects(f.pick(fallback.id, null), /test write failure/)
  failure.mock.restore()
  const recovered = await f.open()
  assert.notEqual(recovered.id, original.id)
  assert.deepEqual(recovered.config, picked)
  await f.send(recovered.id, picked)
  const catalog = t.mock.method(f.engine, 'getCachedModelCatalogSync', () => ({
    agentType: 'antigravity', models: [{ id: 'replacement', displayName: 'Replacement', efforts: [] }]
  }))
  const removed = await f.open()
  assert.equal(removed.config, null)
  catalog.mock.restore()
  const restored = await f.open()
  assert.equal(restored.id, removed.id)
  assert.deepEqual(restored.config, picked)
  assert.deepEqual((await f.store.readSecretaryThread(removed.id))?.config, picked)
})

test('secretary streams scoped public summaries and redacted tools, then reads the same reply after restart', { timeout: 8000 }, async t => {
  const store = new IIParkStore('personal')
  const events: CompanyStreamEvent[] = []
  const first = Promise.withResolvers<void>()
  const second = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const sample = 'ghp_' + 'z'.repeat(38)
  const inputs: AgentSendTurnParams[] = []
  const f = await fixture(t, {
    broadcast(event) {
      events.push(event)
      store.accept(event)
      if (event.type === 'secretary' && event.progress) {
        if (event.progress.activity?.length === 1) first.resolve()
        else second.resolve()
      }
    },
    async turn(input) {
      inputs.push(input)
      const { sessionId, messageId, callbacks: { onEvent } } = input
      const ids = { sessionId, messageId, blockId: 'one' }
      if (inputs.length === 1) {
        onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: '检查' })
        onEvent({ type: 'thinking_delta', ...ids, delta: 'HIDDEN' })
        onEvent({ type: 'thinking_delta', ...ids, subagentId: 'child', summary: true, delta: 'HIDDEN' })
        onEvent({ type: 'thinking_delta', ...ids, messageId: 'late', summary: true, delta: 'HIDDEN' })
        onEvent({ type: 'tool_call_started', ...ids, sessionId: 'other', name: 'HIDDEN', title: 'HIDDEN' })
        await first.promise
        onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: '依赖' })
        onEvent({ type: 'thinking_completed', ...ids })
        onEvent({ type: 'text_delta', ...ids, commentary: true, delta: '读取配置' })
        const start = { type: 'tool_call_started', ...ids, name: 'read', title: 'read', input: sample } as const
        onEvent(start)
        onEvent(start)
        onEvent({ type: 'tool_call_delta', ...ids, delta: 'partial ' + sample })
        await finish.promise
        onEvent({ type: 'tool_call_completed', ...ids, status: 'completed', output: 'done ' + sample, durationMs: 12 })
        onEvent({ type: 'tool_call_delta', ...ids, delta: 'HIDDEN' })
      }
      onEvent({ type: 'text_delta', ...ids, delta: '答复' })
      onEvent({ type: 'turn_completed', sessionId, messageId })
      onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: 'HIDDEN' })
    }
  })
  const { id } = await f.open()
  store.restore(await f.company.snapshot())
  const send = () => f.command({ action: 'secretary_send', threadId: id, text: 'test' })
  await send()
  await first.promise
  const live = store.secretaryProgress.get(id)!
  assert.equal(inputs[0]?.requestReasoningSummary, true)
  assert.equal(inputs[0]?.suppressCommentaryText, false)
  assert.deepEqual(live.activity, [{ type: 'thinking', id: 'thinking:one', text: '检查', summary: true, done: false }])
  const summary = store.hud!.threads[0]
  await second.promise
  assert.equal(store.hud!.threads[0], summary)
  assert.equal(store.secretaryReplies.size, 0)
  const progress = store.secretaryProgress.get(id)!
  assert.equal(progress.id, live.id)
  assert.equal(progress.activity?.length, 3)
  assert.match(JSON.stringify(progress), /partial/)
  assert.equal((await f.store.readSecretaryThread(id))?.messages.length, 1)
  const resync = new IIParkStore('personal')
  resync.restore(await f.company.snapshot())
  assert.deepEqual(resync.secretaryProgress.get(id), progress)
  finish.resolve()
  await f.company.secretary.waitIdle()
  assert.equal(store.secretaryProgress.size, 0)
  assert.equal(store.secretaryReplies.get(id)?.id, live.id)
  const committed = (await f.store.readSecretaryThread(id))!.messages.at(-1)!
  assert.equal(committed.id, live.id)
  assert.equal(committed.text, '答复')
  assert.equal(committed.response, undefined)
  assert.deepEqual(committed.activity?.map(b => b.type === 'tool_call' ? b.status : b.text), ['检查依赖', '读取配置', 'completed'])
  assert.match(JSON.stringify(committed.activity), /done \[REDACTED/)
  assert.ok(!JSON.stringify([events, committed]).includes(sample))
  assert.doesNotMatch(JSON.stringify([events, committed]), /HIDDEN|partial done/)
  f.restart()
  const read = async () => (await f.command({ action: 'secretary_thread', threadId: id })).thread!.messages
  assert.deepEqual((await read()).filter(m => m.id === live.id), [committed])
  await send()
  await f.company.secretary.waitIdle()
  assert.equal((await read()).at(-1)?.activity, undefined)
  assert.doesNotMatch(inputs.at(-1)!.text, /检查依赖|读取配置|REDACTED/)
})

test('Antigravity ACP notifications expose tool progress while private thoughts and office actions stay filtered', { timeout: 5000 }, async t => {
  const events: CompanyStreamEvent[] = []
  const published = Promise.withResolvers<void>()
  const neon = { ...picked, modelId: 'gemini-neon' }
  const f = await fixture(t, {
    broadcast(event) {
      events.push(event)
      if (event.type === 'secretary' && event.progress) published.resolve()
    },
    async turn({ callbacks, sessionId, messageId, declineAllApprovals }) {
      const acp: AcpAgentAdapter = Object.assign(Object.create(AcpAgentAdapter.prototype), { kind: 'antigravity' })
      const activeTurn = { callbacks, messageId, turnId: 'turn', acpSessionId: 'root', declineAllApprovals,
        startedTools: new Map(), officeActions: { tools: ['office_propose_dispatch'], calls: new Set() } }
      const rt = { sessionId, activeTurn, acpSessionId: 'root', subagents: new Map(), abandonedForkIds: new Set(), subagentAliases: new Map() }
      const notify = (update: object) => acp['handleNotification'](rt as never, {
        method: 'session/update', params: { sessionId: 'root', update }
      } as never)
      notify({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'HIDDEN' } })
      notify({ sessionUpdate: 'tool_call', toolCallId: 'office', name: 'mcp__iipark_turn__office_propose_dispatch',
        rawInput: { goal: 'HIDDEN' }, status: 'in_progress' })
      notify({ sessionUpdate: 'tool_call_update', toolCallId: 'office', status: 'completed', rawOutput: 'HIDDEN' })
      notify({ sessionUpdate: 'tool_call', toolCallId: 'call', title: 'read', kind: 'read',
        rawInput: { path: 'mock.md' }, status: 'in_progress' })
      notify({ sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'in_progress', rawOutput: 'first' })
      await published.promise
      notify({ sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed', rawOutput: 'first second' })
      notify({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } })
      callbacks.onEvent({ type: 'turn_completed', sessionId, messageId })
    }
  })
  const { id } = await f.open()
  await f.pick(id, neon)
  await f.send(id, neon)
  const live = events.flatMap(e => e.type === 'secretary' && e.progress ? [e.progress] : [])
  assert.equal(live.length, 1)
  assert.equal(live[0]!.text, '')
  assert.equal(live[0]!.activity?.length, 1)
  const running = live[0]!.activity![0]!
  assert.ok(running.type === 'tool_call' && running.status === 'running' && running.output === 'first')
  const disk = await f.store.readSecretaryThread(id)
  assert.doesNotMatch(JSON.stringify([events, disk]), /HIDDEN|office_propose_dispatch/)
  f.restart()
  const reply = (await f.company.secretary.getThread(id)).messages.at(-1)!
  assert.equal(reply.id, live[0]!.id)
  assert.equal(reply.text, 'ok')
  assert.equal(reply.response, undefined)
  assert.equal(reply.activity?.length, 1)
  const tool = reply.activity![0]!
  assert.ok(tool.type === 'tool_call')
  assert.equal(tool.status, 'completed')
  assert.match(tool.input!, /mock.md/)
  assert.equal(tool.output, 'first second')
})

test('a failed turn settles unfinished blocks without creating a successful reply or leaking into the next turn', async t => {
  const events: CompanyStreamEvent[] = []
  let fail = true
  const f = await fixture(t, {
    broadcast: event => events.push(event),
    async turn({ callbacks: { onEvent }, sessionId, messageId }) {
      const ids = { sessionId, messageId, blockId: 'same' }
      if (fail) {
        onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: '本轮摘要' })
        onEvent({ type: 'tool_call_started', ...ids, title: 'read', name: 'read', input: 'fixture' })
        onEvent({ type: 'turn_failed', sessionId, messageId, error: 'HIDDEN' })
      } else {
        onEvent({ type: 'text_delta', ...ids, delta: 'ok' })
        onEvent({ type: 'turn_completed', sessionId, messageId })
      }
    }
  })
  const { id } = await f.open()
  await f.command({ action: 'secretary_send', threadId: id, text: 'test' })
  await f.company.secretary.waitIdle()
  f.restart()
  const failed = (await f.company.secretary.getThread(id)).messages.at(-1)!
  assert.equal(failed.role, 'system')
  assert.deepEqual(failed.activity?.map(b => b.type === 'tool_call' ? b.status : b.type === 'thinking' && b.done),
    [true, 'cancelled'])
  assert.doesNotMatch(JSON.stringify([events, failed]), /HIDDEN/)
  fail = false
  await f.send(id, campus)
  assert.equal((await f.company.secretary.getThread(id)).messages.at(-1)?.activity, undefined)
})

test('activity alone remains an empty reply and room receipts replace model text and media only', async t => {
  let room = false
  const f = await fixture(t, {
    broadcast() {},
    async turn({ messageId, sessionId, callbacks, officeTurnTools, text }) {
      const ids = { sessionId, messageId, blockId: 'step' }
      callbacks.onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: '公开摘要' })
      if (room) {
        const roomId = JSON.parse(text).rooms[0].id
        await callOfficeTool(officeTurnTools!, 'office_set_room', { roomId, lighting: 0.35 })
        callbacks.onEvent({ type: 'text_delta', ...ids, delta: 'discarded answer',
          resources: [{ kind: 'source', title: 'discarded source' }] })
      }
      callbacks.onEvent({ type: 'turn_completed', sessionId, messageId })
    }
  })
  const { id } = await f.open()
  const send = async () => {
    await f.command({ action: 'secretary_send', threadId: id, text: 'test' })
    await f.company.secretary.waitIdle()
    return (await f.store.readSecretaryThread(id))!.messages.at(-1)!
  }
  const empty = await send()
  assert.equal(empty.role, 'system')
  assert.equal(empty.response, undefined)
  assert.match(empty.text, /暂时未能响应/)
  assert.equal(empty.activity?.length, 1)
  room = true
  const receipt = await send()
  assert.equal(receipt.role, 'secretary')
  assert.match(receipt.text, /35%/)
  assert.equal(receipt.response, undefined)
  assert.doesNotMatch(JSON.stringify(receipt), /discarded/)
  assert.deepEqual(receipt.activity, empty.activity)
})

test('office consumers without the secretary tool callback only receive public narration', async t => {
  const seen: string[] = []
  const f = await fixture(t, {
    broadcast() {},
    async turn({ sessionId, messageId, callbacks: { onEvent } }) {
      const ids = { sessionId, messageId, blockId: 'call' }
      onEvent({ type: 'tool_call_started', ...ids, title: 'read', name: 'read' })
      onEvent({ type: 'tool_call_delta', ...ids, delta: 'data' })
      onEvent({ type: 'tool_call_completed', ...ids, status: 'completed' })
      onEvent({ type: 'thinking_delta', ...ids, summary: true, delta: 'summary' })
      onEvent({ type: 'text_delta', ...ids, delta: 'answer' })
      onEvent({ type: 'turn_completed', sessionId, messageId })
    }
  })
  const result = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal', prompt: 'test', preferredAgentType: 'codex',
    review: { reasoningEffort: null, signal: new AbortController().signal,
      office: { sessionKey: 'studio-test', resumePrompt: '', onProgress: event => seen.push(event.type) } }
  })
  assert.equal(result.text, 'answer')
  assert.deepEqual(seen, ['thinking_delta', 'text_delta'])
})
