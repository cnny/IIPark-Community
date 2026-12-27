import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { createCompanyService } from '../src/main/company/service.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import type { AgentModelSelection, CompanyCommand } from '../src/shared/company.js'
import type { AgentKind } from '../src/shared/types.js'

const campus: AgentModelSelection = { agentType: 'codex', modelId: 'campus', reasoningEffort: 'low', serviceTier: 'default' }
const picked: AgentModelSelection = { agentType: 'antigravity', modelId: 'custom', reasoningEffort: 'high', serviceTier: 'priority' }

async function fixture(t: TestContext) {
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
      async sendTurn({ sessionId, messageId, modelId, reasoningEffort, serviceTier, callbacks }) {
        received.push({ agentType: kind, modelId, reasoningEffort, serviceTier })
        callbacks.onExternalThreadId(sessionId)
        callbacks.onEvent({ type: 'text_delta', sessionId, messageId, blockId: 'reply', delta: 'ok' })
        callbacks.onEvent({ type: 'turn_completed', sessionId, messageId })
      }
    })
  }
  const turns = t.mock.method(engine, 'runFastUtilityTurn')
  const create = () => createCompanyService({
    root: spaces.getPaths('personal').rootDir, spaceKey: 'personal', engine,
    canUse: () => true, zh: () => true, broadcast: () => {}, listProjects: () => [],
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
