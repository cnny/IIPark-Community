import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { AGENT_KINDS } from '@iipark/protocol'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import type { AgentAdapter } from '../src/main/agents/types.js'
import {
  buildSessionTitlePrompt,
  MAX_REPLY_CHARS,
  MAX_REQUEST_CHARS,
  SESSION_TITLE_SYSTEM_CONTEXT
} from '../src/main/agents/session-title.js'
import { collectChatRobots } from '../src/main/company/robot-trace.js'
import { createCompanyService } from '../src/main/company/service.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import type { AgentStreamEvent } from '../src/shared/types.js'
import { IIParkStore } from '../src/renderer/state/store.js'

const providers = [...AGENT_KINDS, 'acp-test'] as const
type Turn = Parameters<AgentAdapter['sendTurn']>[0]
function emit(p: Turn, event: object) {
  p.callbacks.onEvent({ sessionId: p.sessionId, messageId: p.messageId, ...event } as AgentStreamEvent)
}
function text(p: Turn, delta: string, blockId = 'a', commentary = false) {
  emit(p, { type: 'text_delta', delta, blockId, commentary })
}
function complete(p: Turn, answer?: string) {
  if (answer) text(p, answer)
  emit(p, { type: 'turn_completed' })
}

function mockAdapter(kind: AgentAdapter['kind']): Omit<AgentAdapter, 'sendTurn'> {
  const unexpected = async () => assert.fail('unexpected adapter call')
  return {
    kind, disposeAll: async () => {}, closeSession: async () => {}, abortTurn: async () => {},
    getCapabilities: unexpected, respondApproval: unexpected, respondAskQuestion: unexpected,
    getModelCatalog: async () => ({ agentType: kind, models: [], defaultModelId: null, fetchedAt: new Date().toISOString() })
  }
}

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'iipark-titles-'))
  const spaces = new SpaceManager(root)
  const turns: Turn[] = []
  const titles: Turn[] = []
  const events: AgentStreamEvent[] = []
  const settings = {
    ...DEFAULT_APP_SETTINGS,
    enabledAgents: { ...DEFAULT_APP_SETTINGS.enabledAgents, ...Object.fromEntries(providers.map(kind => [kind, true])) },
    customAcpAgents: { 'acp-test': { command: 'mock-adapter-only', args: [] } }
  }
  const options = {
    userDataPath: root, spaceManager: spaces, getMainWindow: () => null, getMcpEnv: () => null,
    getSyncedSkillsSummary: async () => assert.fail('unexpected sync'),
    getProject: () => null, getSettings: () => settings, getEmployeeChatContext: async () => ({ profile: 'employee' }),
    resolveManagedHomes: () => ({
      codexHomeDir: join(root, 'managed/.codex'), agyGeminiDir: join(root, 'managed/.gemini'), agyAppDataDirName: 'test'
    }),
    emitEvent: (event: AgentStreamEvent) => events.push(event)
  }
  const handlers = {
    respond: (_turn: Turn) => {},
    name: (turn: Turn) => complete(turn, '## 「发票去重与退款」')
  }
  async function open() {
    const engine = new LocalAgentEngine(options)
    for (const kind of providers) {
      engine.registerAdapter({
        ...mockAdapter(kind),
        async sendTurn(turn) {
          turn.callbacks.onExternalThreadId('mock-' + turn.sessionId)
          if (turn.systemContext === SESSION_TITLE_SYSTEM_CONTEXT) {
            titles.push(turn)
            handlers.name(turn)
          } else {
            turns.push(turn)
            handlers.respond(turn)
          }
        }
      })
    }
    await engine.init()
    return engine
  }
  let engine = await open()
  t.after(async () => {
    await engine.disposeAll()
    await rm(root, { recursive: true, force: true })
  })
  return {
    root, spaces, settings, handlers, turns, titles, events,
    get engine() { return engine },
    async restart() { await engine.disposeAll(); engine = await open() },
    async send(id: string, request = '怎么处理重复发票？') {
      const result = await engine.sendMessage(id, { text: request })
      assert.equal(result.ok, true, result.error)
      assert.equal(turns.at(-1)?.sessionId, id)
      return turns.at(-1)!
    }
  }
}

test('boss, home, delegated and ordinary chats title a complete first exchange once, across providers and restart', async t => {
  const f = await fixture(t)
  const ids: string[] = []
  for (const options of [
    { bossChat: true as const }, { employeeChatBotId: 'bot-a', employeeHomeChat: true },
    { employeeChatBotId: 'bot-a', employeeRequestKey: 'dispatch-1', employeeGoal: '核对发票' }, {}
  ]) {
    const { session } = await f.engine.openSession({ agentType: ids.length % 2 ? 'antigravity' : 'codex' }, options)
    const p = await f.send(session.id)
    emit(p, { type: 'session_title_updated', title: 'native guess' })
    emit(p, { type: 'thinking_delta', delta: 'internal reasoning', blockId: 'thinking' })
    text(p, 'progress', 'pre', true)
    text(p, '先核实')
    text(p, '重复单号。')
    text(p, '建议退款。', 'b')
    assert.equal((await f.engine.getSession(session.id))?.title, session.title)
    assert.equal(f.titles.length, ids.length)
    complete(p)
    complete(p)
    await f.engine.flushPendingAutoTitles()
    ids.push(session.id)
    assert.equal(f.titles.length, ids.length)
    const name = f.titles.at(-1)!
    assert.match(name.text, /怎么处理重复发票/)
    assert.match(name.text, /先核实重复单号。.*建议退款/)
    assert.doesNotMatch(name.text, /progress|internal reasoning/)
    assert.equal(name.externalThreadId, null)
    assert.equal(name.resetThread, true)
    assert.equal(name.subagentMcp, null)
    assert.equal(name.allowNativeMemories, false)
    assert.notEqual(name.sessionId, session.id)
    const saved = (await f.engine.getSession(session.id))!
    assert.equal(saved.title, '发票去重与退款')
    assert.equal(saved.messages.length, 2)
    assert.equal(saved.titleSource, 'ai')
    const changes = f.events.filter(e => e.sessionId === saved.id && e.type === 'session_title_updated')
    assert.equal(changes.length, 1)
    assert.equal(changes[0]?.employeeChatBotId, options.employeeChatBotId)
    assert.equal(changes[0]?.bossChat, options.bossChat)
  }
  await f.restart()
  for (const id of ids) {
    assert.equal((await f.engine.listSessions('personal')).find(s => s.id === id)?.title, '发票去重与退款')
    complete(await f.send(id, '完全不同的第二轮'), '新结果')
  }
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, ids.length)
})

test('a delayed first title cannot observe a second turn, overwrite a user rename or resurrect a deleted chat', async t => {
  const f = await fixture(t)
  for (const action of ['second', 'rename', 'delete']) {
    const { session: { id } } = await f.engine.openSession({ agentType: 'codex' }, { employeeChatBotId: 'bot-a' })
    const ready = Promise.withResolvers<Turn>()
    f.handlers.name = ready.resolve
    complete(await f.send(id), '第一轮回答')
    const title = await ready.promise
    if (action === 'second') complete(await f.send(id, '第二轮请求'), '第二轮回答')
    else {
      await f.engine.manageEmployeeChat('personal', 'bot-a', id, action === 'delete'
        ? { action: 'delete' } : { action: 'rename', title: '手动命名' }, async () => assert.fail())
    }
    complete(title, '总结结果')
    await f.engine.flushPendingAutoTitles()
    assert.match(title.text, /第一轮回答/)
    assert.doesNotMatch(title.text, /第二轮/)
    const live = await f.engine.getSession(id)
    if (action === 'delete') assert.equal(live, null)
    else {
      assert.equal(live?.title, action === 'rename' ? '手动命名' : '总结结果')
      assert.equal(live?.messages.length, action === 'second' ? 4 : 2)
    }
  }
  assert.equal(f.titles.length, 3)
})

test('interrupted, failed, empty, opted-out, historical and manually named chats are left alone', async t => {
  const f = await fixture(t)
  const opened = await f.engine.openSession({ agentType: 'codex' }, { bossChat: true })
  const id = opened.session.id
  const first = await f.send(id)
  text(first, 'incomplete')
  emit(first, { type: 'turn_completed', stopped: true })
  const failed = await f.send(id)
  text(failed, 'error')
  emit(failed, { type: 'turn_failed', error: 'test error' })
  complete(failed)
  const empty = await f.send(id)
  text(empty, 'still thinking', 'progress', true)
  complete(empty)
  await f.engine.flushPendingAutoTitles()
  assert.equal((await f.engine.getSession(id))?.title, opened.session.title)
  const manual = await f.engine.openSession({ title: '固定标题' }, {})
  complete(await f.send(manual.session.id), 'valid')
  assert.equal((await f.engine.getSession(manual.session.id))?.title, '固定标题')
  f.settings.autoTitleSessions = false
  complete(await f.send(id), 'valid')
  await f.engine.flushPendingAutoTitles()
  f.settings.autoTitleSessions = true
  await f.restart()
  complete(await f.send(id), 'late answer')
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 0)
})

test('failed naming retains a two-sided title on disk and never retries', async t => {
  const f = await fixture(t)
  const { session: { id } } = await f.engine.openSession({}, {})
  f.handlers.name = p => emit(p, { type: 'turn_failed', error: 'offline' })
  complete(await f.send(id), '核实后退款。')
  await f.engine.flushPendingAutoTitles()
  await f.restart()
  const live = await f.engine.getSession(id)
  assert.match(live!.title, /发票.*退款/)
  assert.equal(live?.lastError, null)
  complete(await f.send(id), 'changed')
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 1)
})

test('local worker title is mirrored without renaming the parent or its work item', async t => {
  const f = await fixture(t)
  const { session: parent } = await f.engine.openSession({}, { employeeChatBotId: 'bot-a', employeeGoal: '保留任务名' })
  const p = await f.send(parent.id)
  const child = await f.engine.createSession({
    sessionRole: 'subagent', title: '分工', titleSource: 'default',
    subagentMeta: { parentSessionId: parent.id, parentMessageId: p.messageId, subagentId: '', depth: 1, isolation: 'shared' }
  })
  complete(await f.send(child.id), '员工完成退款。')
  await f.engine.flushPendingAutoTitles()
  const updated = (await f.engine.getSession(parent.id))!
  assert.equal(updated.workItems?.[0]?.title, '保留任务名')
  assert.equal(updated.title, parent.title)
  const mirror = updated.messages.at(-1)?.subagents?.[0]
  assert.equal(mirror?.title, '分工')
  assert.equal(mirror?.sessionTitle, '发票去重与退款')
  const robot = collectChatRobots([updated, (await f.engine.getSession(child.id))!])[0]!
  assert.equal(robot.title, '分工')
  assert.equal(robot.sessionTitle, '发票去重与退款')
  assert.equal(f.titles.length, 1)
  assert.equal((await f.engine.getSession(child.id))?.titleSource, 'ai')
  emit(p, { type: 'turn_completed', stopped: true })
  await f.restart()
  const reopened = await f.engine.getSession(child.id)
  assert.equal(reopened?.title, '发票去重与退款')
  assert.equal(reopened?.subagentMeta?.assignmentTitle, '分工')
})

test('a legacy placeholder after a successful turn is not backfilled from a later request', async t => {
  const f = await fixture(t)
  const { session } = await f.engine.openSession({}, {})
  const file = join(f.spaces.getPaths('personal').sessionsDir, session.id + '.json')
  const value = JSON.parse(await readFile(file, 'utf8'))
  value.messages = ['user', 'assistant'].map(role => ({
    id: role, role, text: 'historical', blocks: [], createdAt: value.createdAt
  }))
  await writeFile(file, JSON.stringify(value))
  await f.restart()
  complete(await f.send(session.id), 'different answer')
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 0)
  assert.equal((await f.engine.getSession(session.id))?.title, session.title)
})

async function office(t: TestContext) {
  const f = await fixture(t)
  const ui = new IIParkStore('personal')
  const create = () => createCompanyService({
    root: f.spaces.getPaths('personal').rootDir, spaceKey: 'personal', engine: f.engine,
    canUse: () => true, zh: () => true, listProjects: () => [],
    broadcast: e => { if (ui.ready) ui.accept(e) },
    sendToBot: async () => 'task-1', findTaskByIdempotencyKey: () => null,
    getDefaultSelection: () => ({ agentType: 'codex', modelId: null, reasoningEffort: null, serviceTier: 'default' })
  })
  let company = create()
  t.after(() => company.dispose())
  f.handlers.respond = p => complete(p, '查到两笔重复入账，已原路退款。')
  ui.restore(await company.snapshot())
  return {
    f, ui, get company() { return company },
    async reopen() {
      company.dispose()
      company = create()
      await company.ensureLoaded()
    }
  }
}

test('secretary uses only the admitted batch, updates the renderer and persists across reopen', async t => {
  const o = await office(t)
  const secretary = o.company.secretary
  const { threadId, thread } = await secretary.openThread()
  const ready = Promise.withResolvers<Turn>()
  o.f.handlers.respond = ready.resolve
  await secretary.sendMessage({ threadId, text: '发票金额为什么翻倍？' })
  const first = await ready.promise
  text(first, '找到两笔')
  assert.equal((await secretary.getThread(threadId)).title, thread.title)
  assert.equal(o.f.titles.length, 0)
  await secretary.sendMessage({ threadId, text: '另一个问题' })
  o.f.handlers.respond = p => complete(p, '另一个结果')
  complete(first, '重复入账，已原路退款。')
  await secretary.waitIdle()
  assert.equal(o.f.titles.length, 1)
  assert.match(o.f.titles[0]!.text, /发票金额为什么翻倍.*找到两笔重复入账，已原路退款/)
  assert.doesNotMatch(o.f.titles[0]!.text, /另一个/)
  assert.equal(o.ui.hud?.threads.find(s => s.id === threadId)?.title, '发票去重与退款')
  await o.reopen()
  assert.equal((await o.company.secretary.getThread(threadId)).title, '发票去重与退款')
  await o.company.secretary.sendMessage({ threadId, text: '第三轮' })
  const other = await o.company.secretary.openThread({ title: '新对话' })
  await o.company.secretary.waitIdle()
  await o.reopen()
  await o.company.secretary.sendMessage({ threadId: other.threadId, text: '手工指定默认字样' })
  await o.company.secretary.waitIdle()
  assert.equal(o.f.titles.length, 1)
  assert.equal((await o.company.secretary.getThread(other.threadId)).title, '新对话')
})

test('meeting opening reply keeps topic and updates the same room in storage and the renderer', async t => {
  const o = await office(t)
  const { SECRETARY_ID } = await import('../src/shared/company.js')
  const meeting = await o.company.meetings.create({
    topic: '财务周会', openingPrompt: '检查重复发票', participantIds: [SECRETARY_ID]
  })
  await o.company.meetings.waitIdle()
  assert.equal(o.f.titles.length, 1)
  assert.match(o.f.titles[0]!.text, /财务周会.*检查重复发票.*原路退款/)
  assert.equal(o.ui.hud?.meetings.find(m => m.id === meeting.id)?.title, '发票去重与退款')
  await o.reopen()
  const saved = await o.company.meetings.get(meeting.id)
  assert.equal(saved.topic, '财务周会')
  assert.equal(saved.title, '发票去重与退款')
  await o.company.meetings.send({ meetingId: meeting.id, text: '下周议程' })
  await o.company.meetings.waitIdle()
  assert.equal(o.f.titles.length, 1)
})

test('IPC dispatch names the secretary receipt and the employee answer separately, once per ID', async t => {
  const { createIIParkRuntime, registerIIParkIpc } = await import('../src/main/runtime.js')
  const { IIPARK_IPC } = await import('../src/shared/iipark-api.js')
  const dir = await mkdtemp(join(tmpdir(), 'title-ipc-'))
  const changes: AgentStreamEvent[] = []
  const app = await createIIParkRuntime({
    dataDir: dir, appVersion: 'test', getMainWindow: () => null, isWindowActive: () => true,
    startSubagentServer: false, startQuotaPolling: false, broadcast(channel, event) {
      if (channel === IIPARK_IPC.SESSIONS_EVENT) changes.push(event as AgentStreamEvent)
    }
  })
  t.after(async () => { await app.dispose(); await rm(dir, { recursive: true, force: true }) })
  const ipc = new Map<string, (...args: any[]) => any>()
  registerIIParkIpc({ handle: (key, handler) => ipc.set(key, handler) }, app, {} as never)
  app.providerManager.effectiveSettings = () => ({
    ...app.settingsStore.getSync(), defaultAgentType: 'codex', enabledAgents: { codex: true, antigravity: false }
  })
  app.accountManager.getActiveAccountIdSync = kind => kind === 'codex' ? 'test' : null
  const prompts: string[] = []
  app.agentEngine.runFastUtilityTurn = async input => {
    assert.ok(input.namingOnly)
    prompts.push(input.prompt)
    const title = input.prompt.includes('原路退回') ? '退款到账' : '退款核查派单'
    return { ok: true, text: title, agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 1 }
  }
  const employeeTurns: Turn[] = []
  app.agentEngine.registerAdapter({
    ...mockAdapter('codex'),
    async sendTurn(p) {
      if (p.text.includes('模拟中断')) emit(p, { type: 'turn_completed', stopped: true })
      else employeeTurns.push(p)
    }
  })
  const command = (input: object) => ipc.get(IIPARK_IPC.COMPANY_COMMAND)!(null, { spaceKey: 'personal', ...input })
  const { botId } = await command({ action: 'hire', preset: 'frontend' })
  assert.ok(botId)
  const { threadId } = await command({ action: 'secretary_open' })
  const dispatch = { action: 'secretary_send', threadId, direct: { botId }, text: '核查退款', requestId: 'dispatch-test' }
  const result = await command(dispatch)
  assert.equal(result.taskIds?.length, 1, JSON.stringify(result))
  assert.equal(result.interruptedTaskIds?.length ?? 0, 0)
  await command(dispatch)
  assert.equal(employeeTurns.length, 1)
  complete(employeeTurns[0]!, '已原路退回')
  await app.agentEngine.flushPendingAutoTitles()
  await app.companyFor('personal').secretary.waitIdle()
  assert.equal(prompts.length, 2)
  const id = result.taskIds[0]
  const list = await ipc.get(IIPARK_IPC.SESSIONS_LIST)!(null, 'personal')
  assert.equal(list.find((s: { id: string }) => s.id === id)?.title, '退款到账')
  const employee = await ipc.get(IIPARK_IPC.SESSIONS_GET)!(null, id)
  assert.equal(employee.workItems[0].title, '核查退款')
  assert.equal(employee.messages.length, 2)
  assert.equal(changes.filter(e => e.type === 'session_title_updated' && e.sessionId === id).length, 1)
  assert.equal((await command({ action: 'secretary_thread', threadId })).thread.title, '退款核查派单')
  const interrupted = await command({ action: 'secretary_open' })
  const stopped = await command({ ...dispatch, threadId: interrupted.threadId, text: '模拟中断', requestId: 'dispatch-stop' })
  assert.equal(stopped.interruptedTaskIds?.length, 1)
  await app.agentEngine.flushPendingAutoTitles()
  await app.companyFor('personal').secretary.waitIdle()
  assert.equal(prompts.length, 2)
  assert.equal((await command({ action: 'secretary_thread', threadId: interrupted.threadId })).thread.title, interrupted.thread.title)

  const boss = await ipc.get(IIPARK_IPC.SESSIONS_OPEN_BOSS_CHAT)!(null, 'personal', 'codex')
  const send = () => ipc.get(IIPARK_IPC.SESSIONS_SEND)!(null, { sessionId: boss.id, text: '退款进度' })
  for (let i = 1; i <= 2; i++) {
    assert.ok((await send()).ok)
    complete(employeeTurns[i]!, '已原路退回')
  }
  await app.agentEngine.flushPendingAutoTitles()
  assert.equal(prompts.length, 3)
  assert.equal((await ipc.get(IIPARK_IPC.SESSIONS_GET)!(null, boss.id)).title, '退款到账')
})

test('a stale completion cannot stop the next attempt, and process-only output is never summarized', async t => {
  const f = await fixture(t)
  const { session } = await f.engine.openSession({ agentType: 'codex' }, { bossChat: true })
  const stale = await f.send(session.id)
  text(stale, 'only streamed')
  emit(stale, { type: 'turn_completed', completedTextId: undefined })
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 0)
  const current = await f.send(session.id, '检查退款')
  complete(stale)
  text(current, 'process text', 'before')
  emit(current, { type: 'tool_call_started', blockId: 'tool', name: 'read', title: 'read' })
  text(current, '完成退款', 'final')
  text(current, 'late partial', 'partial')
  emit(current, { type: 'turn_completed', completedTextId: 'final' })
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 1)
  assert.match(f.titles[0]!.text, /检查退款.*完成退款/)
  assert.doesNotMatch(f.titles[0]!.text, /process text|only streamed|late partial/)
})

test('approval, commentary and partial output do not count as a completed exchange', async t => {
  const f = await fixture(t)
  const { session } = await f.engine.openSession({}, { employeeChatBotId: 'bot-a' })
  const turn = await f.send(session.id, '申请退票')
  emit(turn, { type: 'approval_requested', approval: {
    type: 'approval', id: 'a1', approvalId: 'permit', title: 'test', summary: 'private details',
    status: 'pending', options: []
  } })
  text(turn, '退票规则已查明。' + '长'.repeat(16500) + '最终结论是可以全额退还。')
  complete(turn)
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 0)
  assert.equal((await f.engine.getSession(session.id))?.status, 'waiting_approval')
  emit(turn, { type: 'approval_resolved', approvalId: 'permit', status: 'approved' })
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 1)
  assert.match(f.titles[0]!.text, /申请退票.*退票规则已查明.*可以全额退还/)
  assert.doesNotMatch(f.titles[0]!.text, /private details/)
})

test('a blank secretary thread from a previous version waits through failure and titles only the successful retry', async t => {
  const o = await office(t)
  const { thread } = await o.company.secretary.openThread()
  delete thread.awaitingFirstReply
  await o.company.store.writeSecretaryThread(thread)
  await o.reopen()
  o.f.handlers.respond = p => emit(p, { type: 'turn_failed', error: 'offline' })
  await o.company.secretary.sendMessage({ threadId: thread.id, text: '失败的请求' })
  await o.company.secretary.waitIdle()
  assert.equal((await o.company.secretary.getThread(thread.id)).title, thread.title)
  assert.equal(o.f.titles.length, 0)
  await o.reopen()
  o.f.handlers.respond = p => complete(p, '核对后已退款。')
  await o.company.secretary.sendMessage({ threadId: thread.id, text: '发票查询' })
  await o.company.secretary.waitIdle()
  assert.equal(o.f.titles.length, 1)
  assert.match(o.f.titles[0]!.text, /发票查询.*核对后已退款/)
  assert.doesNotMatch(o.f.titles[0]!.text, /失败的请求|offline/)
})

test('all built-in providers and a custom ACP provider use the same completion path', async t => {
  const f = await fixture(t)
  for (const agentType of providers) {
    const { session } = await f.engine.openSession({ agentType }, { bossChat: true })
    const count = f.titles.length
    complete(await f.send(session.id), '已查出重复入账，建议退款。')
    await f.engine.flushPendingAutoTitles()
    assert.equal(f.titles.length, count + 1, agentType)
    assert.equal((await f.engine.getSession(session.id))?.titleSource, 'ai', agentType)
  }
})

test('a delayed title cannot restore an archived secretary thread', async t => {
  const o = await office(t)
  const { threadId } = await o.company.secretary.openThread()
  const pending = Promise.withResolvers<Turn>()
  o.f.handlers.name = pending.resolve
  await o.company.secretary.sendMessage({ threadId, text: '退票进度' })
  const naming = await pending.promise
  await o.company.secretary.archiveThread(threadId)
  complete(naming, '迟到的标题')
  await o.company.secretary.waitIdle()
  assert.equal(o.ui.hud?.threads.some(item => item.id === threadId), false)
  const archived = await o.company.store.readSecretaryThread(threadId)
  assert.equal(archived?.archived, true)
  assert.notEqual(archived?.title, '迟到的标题')
})

test('NO_REPLY, commentary and native guesses cannot consume or replace an employee title', async t => {
  const f = await fixture(t)
  const { session } = await f.engine.openSession({ agentType: 'codex' }, { employeeChatBotId: 'bot-a' })
  const silent = await f.engine.sendMessage(session.id, { automated: true, text: '内部通知' })
  assert.ok(silent.ok)
  const first = f.turns.at(-1)!
  text(first, '内部进展', 'progress', true)
  complete(first, 'NO_REPLY')
  emit(first, { type: 'session_title_updated', title: 'native after silence' })
  await f.engine.flushPendingAutoTitles()
  assert.equal(f.titles.length, 0)
  assert.equal((await f.engine.getSession(session.id))?.title, session.title)
  const current = await f.send(session.id, '如何退款')
  text(current, '未确认的过程描述', 'pending')
  text(current, '重复扣款原路退回。', 'answer')
  emit(current, { type: 'turn_completed', completedTextId: 'answer' })
  await f.engine.flushPendingAutoTitles()
  emit(current, { type: 'session_title_updated', title: 'native after success' })
  assert.equal(f.titles.length, 1)
  assert.match(f.titles[0]!.text, /如何退款.*重复扣款原路退回/)
  assert.doesNotMatch(f.titles[0]!.text, /未确认|内部|NO_REPLY|native/)
  assert.equal((await f.engine.getSession(session.id))?.title, '发票去重与退款')
})

test('restoreBotSessions resumes a prepared or streaming first turn with the original user request', async t => {
  const f = await fixture(t)
  for (const started of [false, true]) {
    const { session } = await f.engine.openSession({ agentType: 'codex' }, { bossChat: true })
    const original = await f.send(session.id, '退票首轮请求')
    const count = f.titles.length
    if (started) {
      emit(original, { type: 'turn_started', turnId: 'unfinished' })
      text(original, '重启前的片段')
    }
    await f.restart()
    assert.equal(f.titles.length, count)
    const server = {
      issueSessionConfig: () => null, resetCallerCircuitBreakers() {}, notifyParentTurnStarted() {},
      notifyParentTurnCompleted: async () => {}, revokeSessionToken() {}
    }
    f.engine.setSubagentMcpServer(server as unknown as Parameters<LocalAgentEngine['setSubagentMcpServer']>[0])
    await f.engine.restoreBotSessions(async () => true)
    const resumed = f.turns.at(-1)!
    assert.notEqual(resumed, original)
    assert.equal(resumed.sessionId, session.id)
    assert.equal(resumed.text.includes('The app restarted'), started)
    complete(resumed, '同意退票。')
    await f.engine.flushPendingAutoTitles()
    assert.equal(f.titles.length, count + 1)
    assert.match(f.titles.at(-1)!.text, /退票首轮请求.*同意退票/)
    assert.doesNotMatch(f.titles.at(-1)!.text, /The app restarted|重启前的片段/)
    f.engine.setSubagentMcpServer(null)
    await f.restart()
    assert.equal((await f.engine.getSession(session.id))?.titleSource, 'ai')
  }
})

test('meeting without openingPrompt uses its topic, agenda and first speaker only', async t => {
  const o = await office(t)
  const { SECRETARY_ID } = await import('../src/shared/company.js')
  const { callOfficeTool } = await import('../src/main/agents/office-turn-tools.js')
  const { botId } = await o.company.command({ action: 'hire', spaceKey: 'personal', preset: 'frontend' })
  assert.ok(botId)
  let speakers = 0
  o.f.handlers.respond = p => {
    if (++speakers === 1) {
      callOfficeTool(p.officeTurnTools!, 'meeting_invite', { participantIds: [botId] })
      complete(p, '首位发言人核实了重复发票。')
    } else complete(p, '后续发言人建议下周处理。')
  }
  const m = await o.company.meetings.create({
    topic: '对账', agenda: '查找差额来源', hostId: SECRETARY_ID, participantIds: [SECRETARY_ID, botId]
  })
  await o.company.meetings.waitIdle()
  assert.equal(speakers, 2)
  assert.equal(o.f.titles.length, 1)
  assert.match(o.f.titles[0]!.text, /对账.*查找差额来源.*首位发言人/)
  assert.doesNotMatch(o.f.titles[0]!.text, /后续发言人/)
  const saved = await o.company.meetings.get(m.id)
  assert.equal(saved.title, '发票去重与退款')
  assert.equal(saved.topic, '对账')
})

test('confirmCard retry and changing recruitment candidates name each secretary thread only once', async t => {
  const o = await office(t)
  const { SecretaryService } = await import('../src/main/company/secretary.js')
  let attempts = 0
  let candidates = 0
  const secretary = new SecretaryService({
    spaceKey: 'personal', root: o.f.root, getTasks: () => [], getQueue: () => [], listProjects: () => [],
    listRoster: () => [{ botId: 'bot-a', name: '小李', title: '财务', retired: false }],
    getCapacity: () => ({ jobs: { used: 0, max: null }, workers: { used: 0, max: null } }),
    getSecretaryProfile: () => o.company.people.getSecretaryProfile(),
    saveSecretaryProfile: () => assert.fail(), hire: async () => assert.fail(), onEvent: () => {},
    delegate: async () => ++attempts === 1 ? { taskIds: [], failedIndexes: [0] } : { taskIds: ['task-id'] },
    generateSessionTitle: o.f.engine.generateSessionTitle.bind(o.f.engine),
    designCandidate: async input => input.avatar,
    runFastUtilityTurn: async () => ({
      ok: true, agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 1,
      text: JSON.stringify({
        name: ++candidates === 1 ? '小王' : '小张', title: '会计', purpose: '核查交易',
        persona: { age: 30, gender: 'female', personality: '每天与同事核对票据' },
        reason: '熟悉账务', introduction: '擅长财务复核', soulSeed: [{ text: '及时对账' }]
      })
    })
  })
  t.after(() => secretary.dispose())
  const { threadId } = await secretary.openThread()
  const failed = await secretary.sendMessage({ threadId, direct: { botId: 'bot-a' }, text: '复核票据' })
  assert.equal(failed.card?.status, 'pending')
  assert.equal(o.f.titles.length, 0)
  await secretary.confirmCard(threadId, failed.card!.id)
  await secretary.waitIdle()
  assert.equal(o.f.titles.length, 1)
  assert.match(o.f.titles[0]!.text, /复核票据.*小李/)
  assert.equal((await secretary.getThread(threadId)).title, '发票去重与退款')
  const interview = await secretary.recruit('招聘会计')
  await secretary.waitIdle()
  const first = await secretary.getThread(interview)
  assert.equal(first.recruitment?.stage, 'ready', first.messages.at(-1)?.text)
  assert.equal(o.f.titles.length, 2)
  assert.match(o.f.titles[1]!.text, /招聘会计.*小王.*核查交易/)
  await secretary.nextCandidate(interview, first.recruitment?.cardId)
  await secretary.waitIdle()
  const second = await secretary.getThread(interview)
  assert.match(second.messages.at(-1)!.text, /小张/)
  assert.equal(second.title, first.title)
  assert.equal(o.f.titles.length, 2)
})

test('buildSessionTitlePrompt excerpt strictly stays <= maxChars and never splits UTF-16 surrogate pairs', () => {
  const assertNoLoneSurrogates = (value: string) => {
    for (let i = 0; i < value.length; i++) {
      const code = value.charCodeAt(i)
      if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(i + 1)
        assert.ok(next >= 0xdc00 && next <= 0xdfff, `lone high surrogate at ${i}`)
        i++
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        assert.fail(`lone low surrogate at ${i}`)
      }
    }
  }

  // Put astral characters (2 UTF-16 code units each) right across odd/even head and tail boundaries.
  const astralRequest = 'A' + '🚀'.repeat(1_500) + 'Z'
  const astralReply = '𠀀'.repeat(1_500) + 'B'
  const prompt = buildSessionTitlePrompt(astralRequest, astralReply)
  const payload = JSON.parse(prompt.split('\n')[1]!) as { request: string; reply: string }

  assert.ok(payload.request.length <= MAX_REQUEST_CHARS)
  assert.ok(payload.reply.length <= MAX_REPLY_CHARS)
  assert.ok(payload.request.includes('\n…\n'))
  assert.ok(payload.reply.includes('\n…\n'))
  assertNoLoneSurrogates(payload.request)
  assertNoLoneSurrogates(payload.reply)
})
