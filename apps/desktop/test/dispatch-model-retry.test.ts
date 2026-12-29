import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AgentAccountManager } from '../src/main/agents/accounts.js'
import { callOfficeTool } from '../src/main/agents/office-turn-tools.js'
import type { AgentSendTurnParams } from '../src/main/agents/types.js'
import { createIIParkRuntime } from '../src/main/runtime.js'
import type { CompanyCommand } from '../src/shared/company.js'
import type { DispatchMountSpec } from '../src/shared/employees.js'
import { projectMounts } from '../src/shared/requirement-projects.js'

test('retry only changes the model of unsent sessions and preserves read-only and mixed mounts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'iipark-dispatch-retry-'))
  // No local identity discovery, provider launches, or background polling.
  t.mock.method(AgentAccountManager.prototype, 'init', async () => {})
  const app = await createIIParkRuntime({
    dataDir: join(root, 'profile'), appVersion: 'test', getMainWindow: () => null, broadcast: () => {},
    isWindowActive: () => false, startSubagentServer: false, startQuotaPolling: false
  })
  t.after(async () => {
    await app.dispose()
    await rm(root, { recursive: true, force: true })
  })
  app.providerManager.effectiveSettings = () => ({
    ...app.settingsStore.getSync(), autoTitleSessions: false, defaultAgentType: 'codex',
    enabledAgents: { codex: true, antigravity: true }
  })
  app.accountManager.getActiveAccountIdSync = kind => kind === 'codex' ? 'test' : null
  const engine = app.agentEngine
  const turns: AgentSendTurnParams[] = []
  const unexpected = async () => assert.fail('unexpected provider call')
  for (const kind of ['codex', 'antigravity'] as const) {
    engine.registerAdapter({
      kind, closeSession: async () => {}, disposeAll: async () => {}, abortTurn: async () => {},
      getCapabilities: unexpected, getModelCatalog: unexpected, respondApproval: unexpected,
      respondAskQuestion: unexpected, supportsReadOnlyAdditionalDirectories: () => true,
      async sendTurn(input) {
        assert.equal(kind, 'codex')
        turns.push(input)
        const { sessionId, messageId, callbacks } = input
        callbacks.onEvent({ type: 'text_delta', sessionId, messageId, blockId: 'reply', delta: 'ok' })
        callbacks.onEvent({ type: 'turn_completed', sessionId, messageId })
      }
    })
  }
  const company = app.companyFor('personal')
  const command = (input: CompanyCommand) => company.command({ ...input, spaceKey: 'personal' })
  const old = { agentType: 'antigravity', modelId: 'alt', reasoningEffort: 'low', serviceTier: 'default' } as const
  const model = { agentType: 'codex', modelId: 'stable', reasoningEffort: 'high', serviceTier: 'priority' } as const
  const botId = (await command({ action: 'hire', preset: 'frontend', config: { ...old, permissionMode: 'full_auto' } })).botId!
  const projects: string[] = []
  for (const name of ['primary', 'secondary']) {
    const folderPath = join(root, name)
    await mkdir(folderPath)
    const project = await app.projectStore.create({ name, folderPath, spaceKey: 'personal' })
    projects.push(project.id)
  }
  const items = ['read', 'mixed'].map(goal => ({
    botId, goal, mounts: projects.map((projectId, index): DispatchMountSpec => ({
      projectId, access: goal === 'mixed' && index === 1 ? 'write' : 'read'
    }))
  }))
  engine.runFastUtilityTurn = async input => {
    await callOfficeTool(input.review!.tools!, 'office_propose_dispatch', {
      items: items.map(item => ({ ...item, reason: 'test' }))
    })
    return { ok: true, text: 'ok', agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 1 }
  }
  const threadId = (await command({ action: 'secretary_open', title: 'test' })).threadId!
  await command({ action: 'secretary_send', threadId, text: 'test' })
  await company.secretary.waitIdle()
  const cardId = (await company.secretary.getThread(threadId)).cards.at(-1)!.id
  const confirm = () => command({ action: 'secretary_confirm', threadId, cardId, edits: { items } })
  const sessions = () => engine.listBotSessionsSync('personal').filter(s => s.employeeChatBotId === botId)
  const switched = t.mock.method(engine, 'switchConfig')
  assert.deepEqual((await confirm()).failedIndexes, [0, 1])
  const reserved = sessions().map(s => s.id)
  assert.equal(reserved.length, 2)
  assert.ok(sessions().every(s => s.modelId === 'alt' && !s.messages.length))
  assert.deepEqual((await confirm()).failedIndexes, [0, 1])
  assert.equal(switched.mock.callCount(), 0)
  assert.equal(turns.length, 0)
  await command({ action: 'set_employee_defaults', botId, model })
  const retry = await confirm()
  assert.equal(retry.card?.status, 'confirmed', JSON.stringify(retry.errors))
  assert.deepEqual(retry.taskIds?.slice().sort(), reserved.sort())
  assert.deepEqual(switched.mock.calls.map(c => c.arguments[1]), [model, model])
  assert.equal(turns.length, 2)
  for (const [i, turn] of turns.entries()) {
    const session = sessions().find(s => s.id === turn.sessionId)!
    assert.equal(session.messages.filter(m => m.role === 'user').length, 1)
    assert.equal(session.permissionMode, 'full_auto')
    assert.deepEqual(projectMounts(session).map(({ projectId, access }) => ({ projectId, access })), items[i]!.mounts)
    assert.equal(turn.sandboxOverride, i ? 'workspace-write' : 'read-only')
    assert.ok(!turn.writableAdditionalDirectories?.includes(join(root, 'primary')))
    assert.equal(turn.modelId, model.modelId)
    assert.equal(turn.reasoningEffort, model.reasoningEffort)
    assert.equal(turn.serviceTier, model.serviceTier)
  }
  await command({ action: 'set_employee_defaults', botId, model: old })
  await assert.rejects(confirm())
  assert.ok(sessions().every(s => s.modelId === 'stable'))
  assert.equal(switched.mock.callCount(), 2)
  assert.equal(turns.length, 2)
})
