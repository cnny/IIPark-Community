import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createIIParkRuntime, registerIIParkIpc } from '../src/main/runtime.js'
import { AcpAgentAdapter, extractAgyMcpToolIdentity, friendlyAgyToolTitle, isOfficeTurnCall } from '../src/main/agents/agy-adapter.js'
import { formatSubagentMcpTitle } from '../src/main/agents/codex-adapter.js'
import { isolatedSession, prepareSessionOverlay, providerSession } from '../src/main/agents/edition-session.js'
import { directOwnerMessage } from '../src/main/agents/owner-feedback.js'
import { newItem, type WorkSnapshot } from '../src/main/agents/work-items.js'
import { CompanyRuntimeProjectionBase } from '../src/main/company/projection-base.js'
import { officeToolLabel } from '../src/main/ui-error.js'
import { registerWorkspacePanel } from '../src/main/workspace/panel.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { BOT_MCP_TOOL_NAMES } from '../src/shared/knowledge-extraction.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'
import type { CompanyStreamEvent } from '../src/shared/company.js'
import type { AgentStreamEvent, LocalSession, LocalSessionSummary, PersistedParentQuestion } from '../src/shared/types.js'
import type { WorkItemSession } from '../src/main/agents/engine.js'

async function makeTempRoot(prefix: string): Promise<string> {
  const base = tmpdir().split(sep).includes('managed-accounts') ? process.cwd() : tmpdir()
  return mkdtemp(join(base, prefix))
}

async function createRuntimeFixture(t: TestContext) {
  const dataDir = await makeTempRoot('iipark-align-')
  const sessionEvents: AgentStreamEvent[] = []
  const companyEvents: CompanyStreamEvent[] = []
  const app = await createIIParkRuntime({
    dataDir,
    appVersion: 'test',
    getMainWindow: () => null,
    broadcast: (channel, payload) => {
      if (channel === IIPARK_IPC.SESSIONS_EVENT) {
        sessionEvents.push(payload as AgentStreamEvent)
      } else if (channel === IIPARK_IPC.COMPANY_EVENT) {
        companyEvents.push(payload as CompanyStreamEvent)
      }
    },
    isWindowActive: () => false,
    startSubagentServer: false,
    startQuotaPolling: false
  })
  t.after(async () => {
    await app.dispose()
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  const ipc = new Map<string, (...args: unknown[]) => unknown>()
  registerIIParkIpc({ handle: (key, fn) => ipc.set(key, fn as (...args: unknown[]) => unknown) }, app, {} as never)
  return { app, dataDir, sessionEvents, companyEvents, ipc }
}

test('P0 #2: updateDelivery(accept) fires onWorkItem with acceptedAt and advances updatedAt', async t => {
  const { app } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const events: Array<{ session: WorkItemSession; item: WorkSnapshot; previous?: WorkSnapshot }> = []
  const prevObserver = engine.onWorkItem
  engine.onWorkItem = (session: WorkItemSession, item: WorkSnapshot, previous?: WorkSnapshot) => {
    events.push({ session, item, previous })
    return prevObserver?.(session, item, previous)
  }

  const { session } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Delivery test', titleSource: 'user' },
    { employeeChatBotId: 'emp-accept' }
  )
  const chat: LocalSession = engine.sessions.get(session.id)
  const oldTime = '2026-01-01T00:00:00.000Z'
  const item = {
    ...newItem('Ship report', 'Boss accepts summary'),
    status: 'done' as const,
    note: 'Report ready',
    updatedAt: oldTime,
    delivery: { count: 1, at: oldTime }
  }
  chat.workItems = [item]

  await app.agentEngine.updateDelivery(chat.id, item.id, item.version, 'accept')
  await new Promise(resolve => setImmediate(resolve))

  const updated = chat.workItems?.find(w => w.id === item.id)
  assert.ok(updated?.acceptedAt, 'acceptedAt should be set')
  assert.equal(updated.updatedAt, updated.acceptedAt, 'updatedAt should match acceptedAt on accept')
  assert.notEqual(updated.updatedAt, oldTime)
  assert.equal(events.length, 1, 'onWorkItem should fire on accept')
  assert.equal(events[0]!.item.acceptedAt, updated.acceptedAt)
  assert.equal(events[0]!.previous?.acceptedAt, undefined)
})

test('P0 #4: scheduleWorkWake survives CLI account switch via rescheduleAllWorkWakes', async t => {
  const { app } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  let activeAccount: string | null = 'acct-B'
  engine.accountId = () => activeAccount

  const { session } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Wait item test', titleSource: 'user' },
    { employeeChatBotId: 'emp-wait' }
  )
  const chat: LocalSession = engine.sessions.get(session.id)
  chat.externalThreadId = 'thread-acct-a'
  chat.threadAccountId = 'acct-A'

  const wakeAt = new Date(Date.now() + 35).toISOString()
  const item = {
    ...newItem('Wait on deploy', 'Deploy green'),
    status: 'waiting' as const,
    wakeAt
  }
  chat.workItems = [item]
  engine.scheduleWorkWake(chat)

  // Timer fires while acct-B is active; should NOT wake yet.
  await new Promise(resolve => setTimeout(resolve, 75))
  assert.equal(chat.workItems?.[0]?.status, 'waiting', 'item stays waiting while another account is active')

  // Switch back to acct-A and reschedule wakes (also triggered by onAgentAccountChanged).
  activeAccount = 'acct-A'
  await app.agentEngine.onAgentAccountChanged('codex')
  await new Promise(resolve => setTimeout(resolve, 60))

  const resumed = chat.workItems?.find(w => w.id === item.id)
  assert.equal(resumed?.status, 'in_progress', 'waiting item should resume after account switch back')
  assert.equal(resumed?.wakeAt, undefined)
  assert.ok(
    chat.queuedMessages.some(q => q.automated && q.text.includes('External wait ended.')),
    'automated wake mail should be queued'
  )
})

test('P2 #10: NO_REPLY detection uses closest preceding user message and tolerant token regex', async t => {
  const { app, sessionEvents } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const { session } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'NoReply test', titleSource: 'user' },
    { employeeChatBotId: 'emp-noreply' }
  )
  const chat: LocalSession = engine.sessions.get(session.id)
  const now = new Date().toISOString()

  // Case 1: Automated user message at index -3 (intervening system message at -2) + markdown-wrapped NO_REPLY
  const msg1Id = 'asst-1'
  chat.messages.push(
    { id: 'u-auto', role: 'user', automated: true, text: 'Automated ping', blocks: [], createdAt: now },
    { id: 'audit-note', role: 'system', automated: true, text: 'audit', blocks: [], createdAt: now },
    {
      id: msg1Id,
      role: 'assistant',
      text: '**NO_REPLY**.',
      blocks: [{ id: 'b-1', type: 'text', text: '**NO_REPLY**.' }],
      createdAt: now
    }
  )
  sessionEvents.length = 0
  engine.applyAndForwardEvent(chat, { type: 'turn_completed', sessionId: chat.id, messageId: msg1Id })
  const ev1 = sessionEvents.find(e => e.type === 'turn_completed' && e.messageId === msg1Id)
  assert.ok(ev1 && ev1.type === 'turn_completed' && ev1.silent === true, 'markdown NO_REPLY on automated turn should be silent')
  assert.equal(chat.messages.at(-1)!.blocks.length, 0, 'NO_REPLY text block should be stripped')

  // Case 2: Automated turn with substantive prose containing NO_REPLY must NOT be stripped
  const msg2Id = 'asst-2'
  chat.messages.push(
    { id: 'u-auto-2', role: 'user', automated: true, text: 'Automated ping 2', blocks: [], createdAt: now },
    {
      id: msg2Id,
      role: 'assistant',
      text: 'Checked status and found an issue; do not send NO_REPLY.',
      blocks: [{ id: 'b-2', type: 'text', text: 'Checked status and found an issue; do not send NO_REPLY.' }],
      createdAt: now
    }
  )
  sessionEvents.length = 0
  engine.applyAndForwardEvent(chat, { type: 'turn_completed', sessionId: chat.id, messageId: msg2Id })
  const ev2 = sessionEvents.find(e => e.type === 'turn_completed' && e.messageId === msg2Id)
  assert.ok(ev2 && ev2.type === 'turn_completed' && !ev2.silent, 'substantive prose must not be treated as NO_REPLY')
  assert.equal(chat.messages.at(-1)!.blocks.length, 1)

  // Case 3: Human (non-automated) user message with literal NO_REPLY must NOT be silent
  const msg3Id = 'asst-3'
  chat.messages.push(
    { id: 'u-human', role: 'user', text: 'What is the token?', blocks: [], createdAt: now },
    {
      id: msg3Id,
      role: 'assistant',
      text: 'NO_REPLY',
      blocks: [{ id: 'b-3', type: 'text', text: 'NO_REPLY' }],
      createdAt: now
    }
  )
  sessionEvents.length = 0
  engine.applyAndForwardEvent(chat, { type: 'turn_completed', sessionId: chat.id, messageId: msg3Id })
  const ev3 = sessionEvents.find(e => e.type === 'turn_completed' && e.messageId === msg3Id)
  assert.ok(ev3 && ev3.type === 'turn_completed' && !ev3.silent, 'human turns must never trigger NO_REPLY suppression')
})

test('Item 2 & 3 bridge methods: pendingParentQuestion & releaseWorkerRuntime persist atomically without deleting transcript', async t => {
  const { app, dataDir } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const { session: parent } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Parent chat', titleSource: 'user' },
    { employeeChatBotId: 'emp-bridge' }
  )
  const { session: worker } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Worker 1', titleSource: 'user' },
    {}
  )
  const workerLive: LocalSession = engine.sessions.get(worker.id)
  workerLive.sessionRole = 'subagent'
  workerLive.subagentMeta = {
    subagentId: worker.id,
    parentSessionId: parent.id,
    parentMessageId: null,
    depth: 1,
    role: 'implementer',
    isolation: 'worktree'
  }
  workerLive.messages.push({
    id: 'w-m1',
    role: 'assistant',
    text: 'Preserved worker transcript',
    blocks: [{ id: 'wb-1', type: 'text', text: 'Preserved worker transcript' }],
    createdAt: new Date().toISOString()
  })

  const question: PersistedParentQuestion = {
    questionId: 'q-persist-1',
    subagentId: worker.id,
    parentSessionId: parent.id,
    question: 'Which branch?',
    options: ['main', 'staging'],
    createdAt: new Date().toISOString()
  }
  await app.agentEngine.setPendingParentQuestion(worker.id, question)
  const listed = await app.agentEngine.listPendingParentQuestions('personal')
  assert.equal(listed.length, 1)
  assert.equal(listed[0]!.questionId, 'q-persist-1')

  await app.agentEngine.updateSubagentResourceMeta(worker.id, {
    resourceState: 'reclaimable',
    autoReleaseAt: new Date(Date.now() + 120_000).toISOString()
  })

  let closedAdapterSession: string | null = null
  const origClose = engine.codexAdapter.closeSession.bind(engine.codexAdapter)
  engine.codexAdapter.closeSession = async (id: string) => {
    closedAdapterSession = id
    return origClose(id)
  }

  // P1-11 guard: releaseWorkerRuntime must safely no-op while pendingParentQuestion is still open
  await app.agentEngine.releaseWorkerRuntime(worker.id)
  assert.equal(closedAdapterSession, null, 'must not release worker while pendingParentQuestion is open')
  assert.equal(workerLive.subagentMeta?.resourceState, 'reclaimable')

  // Clear pendingParentQuestion -> releaseWorkerRuntime now closes adapter and marks released
  await app.agentEngine.setPendingParentQuestion(worker.id, null)
  await app.agentEngine.releaseWorkerRuntime(worker.id)
  assert.equal(closedAdapterSession, worker.id)
  assert.equal(workerLive.subagentMeta?.resourceState, 'released')
  assert.equal(workerLive.subagentMeta?.autoReleaseAt, undefined)

  // Verify JSON file & transcript remain on disk after release
  const diskPath = join(app.spaceManager.getPaths('personal').sessionsDir, `${worker.id}.json`)
  const persisted = JSON.parse(await readFile(diskPath, 'utf8')) as LocalSession
  assert.equal(persisted.subagentMeta?.resourceState, 'released')
  assert.equal(persisted.messages[0]?.text, 'Preserved worker transcript')
})

test('Item 3: closeEmployeeChat guards, blocks automated wakes, reopenEmployeeChat & auto-close sweep', async t => {
  const { app, sessionEvents } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  // 1. Home chat cannot be closed
  const { session: home } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Home', titleSource: 'user' },
    { employeeChatBotId: 'emp-close', employeeHomeChat: true }
  )
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(home.id), { ok: false, reason: 'home_chat' })

  // 2. Independent chat guards: pinned, busy, pending_prompt, open_work_items, active_workers, active_pr_watch
  const { session: chatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Task chat', titleSource: 'user' },
    { employeeChatBotId: 'emp-close' }
  )
  const chat: LocalSession = engine.sessions.get(chatMeta.id)

  chat.pinned = true
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'pinned' })
  chat.pinned = false

  chat.status = 'running'
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'busy' })
  chat.status = 'idle'

  const openWork = newItem('Pending work', 'Finish it')
  chat.workItems = [openWork]
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'open_work_items' })

  // Unarchived done delivery also blocks closing
  chat.workItems = [{ ...openWork, status: 'done', note: 'Done' }]
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'open_work_items' })

  // Archived done item passes work-item guard
  chat.workItems = [{
    ...openWork,
    status: 'done',
    note: 'Done',
    acceptedAt: new Date().toISOString(),
    archivedAt: new Date().toISOString()
  }]

  // Reclaimable child worker blocks closing
  const { session: childMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Worker', titleSource: 'user' },
    {}
  )
  const child: LocalSession = engine.sessions.get(childMeta.id)
  child.sessionRole = 'subagent'
  child.subagentMeta = {
    subagentId: child.id,
    parentSessionId: chat.id,
    parentMessageId: null,
    depth: 1,
    role: 'helper',
    isolation: 'worktree',
    resourceState: 'reclaimable'
  }
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'active_workers' })

  // Once worker is released, worker guard clears
  child.subagentMeta!.resourceState = 'released'

  // validateOwnership rejects starting a PR watch on an archived (non-open) item
  await assert.rejects(
    () =>
      app.prWatcher.startWatch('personal', {
        botId: 'emp-close',
        chatId: chat.id,
        itemId: openWork.id,
        prUrl: 'https://github.com/acme/repo/pull/42'
      }),
    /does not belong|not open/i
  )

  // Start PR watch while item is open, then mark archived directly to verify active_pr_watch close guard
  const savedArchived = chat.workItems
  chat.workItems = [openWork]
  await app.prWatcher.startWatch('personal', {
    botId: 'emp-close',
    chatId: chat.id,
    itemId: openWork.id,
    prUrl: 'https://github.com/acme/repo/pull/42'
  })
  chat.workItems = savedArchived
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'active_pr_watch' })
  await app.prWatcher.cancelWatchesForItem('personal', openWork.id)

  // Now eligible -> closes cleanly and emits session_updated
  sessionEvents.length = 0
  const closed = await app.agentEngine.closeEmployeeChat(chat.id)
  assert.equal(closed.ok, true)
  assert.ok(chat.closedAt)
  assert.ok(
    sessionEvents.some(e => e.type === 'session_updated' && e.sessionId === chat.id && e.closedAt === chat.closedAt),
    'should emit session_updated with closedAt'
  )

  // Already closed guard
  assert.deepEqual(await app.agentEngine.closeEmployeeChat(chat.id), { ok: false, reason: 'already_closed' })

  // Automated wakes are rejected into closed chats
  const wakeRes = await app.agentEngine.sendMessage(chat.id, { text: 'Automated check', automated: true })
  assert.deepEqual(wakeRes, { ok: false, error: 'chat_closed' })
  const queueRes = await app.agentEngine.enqueueMessage(chat.id, { text: 'Automated queue', automated: true })
  assert.equal(queueRes.ok, false)
  assert.equal(queueRes.error, 'chat_closed')

  // Summary exposes closedAt
  const summaries: LocalSessionSummary[] = await app.agentEngine.listSessions('personal')
  assert.equal(summaries.find(s => s.id === chat.id)?.closedAt, chat.closedAt)

  // Reopen clears closedAt and emits session_updated with closedAt: null
  sessionEvents.length = 0
  const reopened = await app.agentEngine.reopenEmployeeChat(chat.id)
  assert.deepEqual(reopened, { ok: true, reopened: true })
  assert.equal(chat.closedAt, undefined)
  assert.ok(
    sessionEvents.some(e => e.type === 'session_updated' && e.sessionId === chat.id && e.closedAt === null)
  )

  // Auto-close sweep respects chatAutoArchiveDays
  const fiveDaysAgo = new Date(Date.now() - 5 * 86_400_000).toISOString()
  chat.updatedAt = fiveDaysAgo
  child.updatedAt = fiveDaysAgo
  chat.workItems = [{ ...chat.workItems[0]!, updatedAt: fiveDaysAgo }]
  chat.employeeChatLastFocusedAt = Date.now() - 5 * 86_400_000

  const skipped = await app.agentEngine.sweepIdleEmployeeChats('personal', () => 7)
  assert.deepEqual(skipped, [], 'should not close before 7-day threshold')
  const swept = await app.agentEngine.sweepIdleEmployeeChats('personal', () => 3)
  assert.deepEqual(swept, [chat.id], 'should auto-close after 3-day idle threshold')
  assert.ok(chat.closedAt)

  // Direct owner message into a closed chat auto-reopens it before dispatching
  await app.agentEngine.sendMessage(chat.id, { text: 'Hey, reopening this task' }).catch(() => undefined)
  assert.equal(chat.closedAt, undefined, 'direct owner message should auto-reopen a soft-closed chat')

  // P2 #7: Non-automated enqueueMessage on a closed chat also auto-reopens it cleanly
  assert.equal((await app.agentEngine.closeEmployeeChat(chat.id)).ok, true)
  assert.ok(chat.closedAt)
  const enqRes = await app.agentEngine.enqueueMessage(chat.id, { text: 'Queued owner follow-up' })
  assert.equal(enqRes.ok, true)
  assert.equal(chat.closedAt, undefined, 'non-automated enqueueMessage should auto-reopen closed chat')
  chat.queuedMessages = []

  // P2 #9: sweepIdleEmployeeChats skips chats with unread employee replies
  await app.conversationReads.update('personal', { incrementUnreadReplies: { [chat.id]: 1 } })
  const skippedUnread = await app.agentEngine.sweepIdleEmployeeChats('personal', () => 3)
  assert.deepEqual(skippedUnread, [], 'sweep must skip chats with unread employee replies')
  await app.conversationReads.update('personal', { clearUnreadReplySessionIds: [chat.id] })
})

test('Item 3 & 4: PR watch close guard, colleagues lookup, and cross-employee reassignment (mount non-escalation, live-worker block, toOwner silent handoff, Boss command)', async t => {
  const { app, dataDir } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  // Hire two employees in personal company
  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const empA = await company.people.hire({
    name: 'Alice',
    title: 'Backend Engineer',
    purpose: 'Owns API services'
  })
  const empB = await company.people.hire({
    name: 'Bob',
    title: 'Frontend Engineer',
    purpose: 'Owns UI components',
    inheritedPermissionMode: 'full_auto'
  })

  // Create a local project and mount it READ-ONLY on Alice's chat
  const projDir = await makeTempRoot('iipark-proj-')
  t.after(() => rm(projDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const project = await app.projectStore.create({
    spaceKey: 'personal',
    name: 'ReadOnlyRepo',
    folderPath: projDir
  })

  const { session: aliceChatMeta } = await app.agentEngine.openSession(
    {
      agentType: 'codex',
      title: 'Alice task',
      titleSource: 'user',
      projectId: project.id,
      workspacePath: projDir
    },
    { employeeChatBotId: empA.botId, primaryAccess: 'read' }
  )
  const aliceChat: LocalSession = engine.sessions.get(aliceChatMeta.id)
  aliceChat.status = 'running'

  // Colleagues lookup returns Bob and excludes Alice
  const colleaguesRes = (await app.agentEngine.employeeColleagues(aliceChat.id)) as {
    colleagues: Array<{ bot_id: string; name: string }>
  }
  assert.equal(colleaguesRes.colleagues.length, 1)
  assert.equal(colleaguesRes.colleagues[0]!.bot_id, empB.botId)

  // Add a planned item via employeeItem, then start PR watch and verify done is blocked without force
  const added = (await app.agentEngine.employeeItem(aliceChat.id, {
    action: 'add',
    title: 'Audit widget contrast',
    done_means: 'All contrast checks pass',
    status: 'planned'
  })) as { item_id: string; status: string }
  assert.equal(added.status, 'planned')

  // Out-of-workspace attachments are rejected (P1-2 containment)
  await assert.rejects(
    () =>
      app.agentEngine.employeeItem(aliceChat.id, {
        action: 'comment',
        item_id: added.item_id,
        note: 'Bad attachment outside workspace',
        attachments: [join(dataDir, 'outside-secret.txt')]
      }),
    /工作区|附件|workspace|attachment/i
  )

  // Real file inside mounted workspace is accepted
  const workspaceAttachment = join(projDir, 'screenshot.png')
  await writeFile(workspaceAttachment, 'png-bytes', 'utf8')
  await app.agentEngine.employeeItem(aliceChat.id, {
    action: 'comment',
    item_id: added.item_id,
    note: 'Found contrast gap in header',
    links: ['https://github.com/acme/ui/pull/7'],
    attachments: [workspaceAttachment]
  })

  await app.agentEngine.employeeWatchPr(aliceChat.id, {
    action: 'start',
    item_id: added.item_id,
    pr_url: 'https://github.com/acme/ui/pull/7'
  })

  // Snapshot reflects active PR watch
  const snap = await company.snapshot()
  assert.equal(snap.prWatches?.length, 1)
  assert.equal(snap.prWatches?.[0]?.itemId, added.item_id)

  // Active PR watch blocks closing via employeeItem('done') without force
  await assert.rejects(
    () =>
      app.agentEngine.employeeItem(aliceChat.id, {
        action: 'done',
        item_id: added.item_id,
        note: 'Trying to close with active PR watch'
      }),
    /PR|监控|watch/i
  )
  // Keep PR watch active across reassignment to verify watch transfers from Alice -> Bob!

  // Live worker blocks reassignment
  const { session: liveWorkerMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Live worker', titleSource: 'user' },
    {}
  )
  const liveWorker: LocalSession = engine.sessions.get(liveWorkerMeta.id)
  liveWorker.sessionRole = 'subagent'
  liveWorker.status = 'running'
  liveWorker.subagentMeta = {
    subagentId: liveWorker.id,
    parentSessionId: aliceChat.id,
    parentMessageId: null,
    depth: 1,
    role: 'dev',
    isolation: 'worktree'
  }
  const aliceItem = aliceChat.workItems!.find(i => i.id === added.item_id)!
  aliceItem.workerIds = [liveWorker.id]

  await assert.rejects(
    () =>
      app.agentEngine.reassignWorkItem({
        fromSessionId: aliceChat.id,
        itemId: added.item_id,
        toBotId: empB.botId,
        note: 'Handing over to UI owner',
        actor: 'bot'
      }),
    /机器人|worker/i
  )

  // Stop worker -> cross-employee reassignment succeeds via Boss CompanyCommand
  liveWorker.status = 'idle'
  aliceItem.workerIds = []
  aliceChat.status = 'idle'

  const cmdRes = await company.command({
    spaceKey: 'personal',
    action: 'reassign_work_item',
    fromSessionId: aliceChat.id,
    itemId: added.item_id,
    toBotId: empB.botId,
    note: 'Bob owns UI components'
  })
  assert.equal(cmdRes.ok, true)
  assert.ok(cmdRes.sessionId && cmdRes.sessionId !== aliceChat.id)

  // Source chat no longer holds item and records traceable audit message
  assert.equal(aliceChat.workItems?.some(i => i.id === added.item_id), false)
  assert.ok(
    aliceChat.messages.some(m => m.id.startsWith('audit-reassign-') && m.text?.includes(added.item_id)),
    'source chat should record reassignment audit message'
  )

  // Target chat belongs to Bob, preserves READ-ONLY mount (NEVER escalates read -> write!) and clamps permissionMode to 'ask'
  const bobChat: LocalSession = engine.sessions.get(cmdRes.sessionId)
  assert.equal(bobChat.employeeChatBotId, empB.botId)
  assert.equal(bobChat.projectId, project.id)
  assert.equal(bobChat.primaryAccess, 'read', 'read-only mount must NEVER escalate to write')
  assert.equal(bobChat.permissionMode, 'ask', 'read-only mount must clamp permissionMode to ask even when target bot defaults to full_auto')
  assert.equal(bobChat.additionalProjects?.length ?? 0, 0, 'must not mount extra projects')

  const movedItem = bobChat.workItems?.find(i => i.id === added.item_id)
  assert.ok(movedItem)
  assert.equal(movedItem.assignedTo, 'bot')
  assert.equal(movedItem.reassignedFrom?.botId, empA.botId)
  assert.equal(movedItem.reassignmentHistory?.length, 1)
  assert.equal(movedItem.links[0], 'https://github.com/acme/ui/pull/7')
  assert.equal(movedItem.attachments?.length, 1)
  assert.ok(
    bobChat.queuedMessages.some(q => q.automated && q.text.includes('[IIPark: Work item reassigned from Alice]')),
    'target employee should receive automated handoff wake'
  )

  // P1-6b: Active PR watch transferred from Alice/aliceChat -> Bob/bobChat cleanly
  const transferredWatches = app.prWatcher.listWatches('personal', { itemId: added.item_id })
  assert.equal(transferredWatches.length, 1)
  assert.equal(transferredWatches[0]!.botId, empB.botId)
  assert.equal(transferredWatches[0]!.chatId, bobChat.id)
  assert.equal(app.prWatcher.hasActiveWatchForChat('personal', aliceChat.id), false)

  // toOwner silent handoff keeps item in place with assignedTo='owner', cancels PR watch, and does NOT enqueue a bot wake
  const queueLenBefore = bobChat.queuedMessages.length
  const toOwnerRes = await app.agentEngine.reassignWorkItem({
    fromSessionId: bobChat.id,
    itemId: added.item_id,
    toOwner: true,
    note: 'Needs boss final decision',
    actor: 'bot'
  })
  assert.equal(toOwnerRes.toOwner, true)
  assert.equal(toOwnerRes.toSessionId, bobChat.id)
  assert.equal(app.prWatcher.hasActiveWatchForItem('personal', added.item_id), false, 'toOwner handoff should cancel active PR watches')
  const ownerItem = bobChat.workItems?.find(i => i.id === added.item_id)
  assert.equal(ownerItem?.assignedTo, 'owner')
  assert.equal(ownerItem?.reassignmentHistory?.length, 2)
  assert.equal(bobChat.queuedMessages.length, queueLenBefore, 'toOwner handoff must be silent (no bot wake)')

  // Mount-free source chat with strict permissionMode='ask' must NOT reuse a looser full_auto Home Chat on Bob
  const { session: bobHomeMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Bob Home', titleSource: 'user', permissionMode: 'full_auto' },
    { employeeChatBotId: empB.botId, employeeHomeChat: true }
  )
  const { session: strictSourceMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Strict Alice Chat', titleSource: 'user', permissionMode: 'ask' },
    { employeeChatBotId: empA.botId }
  )
  const strictSource: LocalSession = engine.sessions.get(strictSourceMeta.id)
  const strictItem = newItem('Review security note', 'Signed off')
  strictSource.workItems = [strictItem]

  const strictMove = await app.agentEngine.reassignWorkItem({
    fromSessionId: strictSource.id,
    itemId: strictItem.id,
    toBotId: empB.botId,
    note: 'Keep strict ask permission mode',
    actor: 'owner'
  })
  assert.notEqual(strictMove.toSessionId, bobHomeMeta.id, 'must NOT reuse looser full_auto Home Chat for an ask-mode item')
  const strictTarget: LocalSession = engine.sessions.get(strictMove.toSessionId)
  assert.equal(strictTarget.permissionMode, 'ask', 'target chat permissionMode must be clamped <= source permissionMode')

  // Look-around tool status/set works through engine.employeeLookAround
  bobChat.status = 'running'
  const laSet = (await app.agentEngine.employeeLookAround(bobChat.id, {
    action: 'set',
    enabled: true,
    interval: 'every-4h',
    weekdays_only: true
  })) as { ok: boolean; config: { enabled: boolean; interval: string } }
  assert.equal(laSet.ok, true)
  assert.equal(laSet.config.enabled, true)
  assert.equal(laSet.config.interval, 'every-4h')
  bobChat.status = 'idle'
})

test('Item 4: reassignWorkItem rolls back source atomically if target session save fails, and manageEmployeeChat IPC supports close/reopen', async t => {
  const { app, ipc } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const empA = await company.people.hire({ name: 'Carol', title: 'QA', purpose: 'Testing' })
  const empB = await company.people.hire({ name: 'Dave', title: 'Ops', purpose: 'Release' })

  // Test IPC manageEmployeeChat close / reopen
  const { session: idleChatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Idle IPC chat', titleSource: 'user' },
    { employeeChatBotId: empA.botId }
  )
  const idleChat: LocalSession = engine.sessions.get(idleChatMeta.id)
  const manageHandler = ipc.get(IIPARK_IPC.SESSIONS_MANAGE_EMPLOYEE_CHAT)!
  await manageHandler(null, 'personal', empA.botId, idleChat.id, { action: 'close' })
  assert.ok(idleChat.closedAt, 'IPC close should set closedAt')
  await manageHandler(null, 'personal', empA.botId, idleChat.id, { action: 'reopen' })
  assert.equal(idleChat.closedAt, undefined, 'IPC reopen should clear closedAt')

  // Test atomic rollback when target save fails during cross-employee reassignment
  const item = newItem('Release checklist', 'All green')
  idleChat.workItems = [item]
  const origSave = engine.saveSessionNow.bind(engine)
  let saveCalls = 0
  engine.saveSessionNow = async (session: LocalSession, strict?: boolean, meta?: unknown) => {
    saveCalls++
    if (session.employeeChatBotId === empB.botId && session.workItems?.some(i => i.id === item.id)) {
      throw new Error('simulated disk full on target save')
    }
    return origSave(session, strict, meta)
  }

  await assert.rejects(
    () =>
      app.agentEngine.reassignWorkItem({
        fromSessionId: idleChat.id,
        itemId: item.id,
        toBotId: empB.botId,
        note: 'Try handoff',
        actor: 'owner'
      }),
    /simulated disk full/
  )
  engine.saveSessionNow = origSave

  assert.ok(saveCalls >= 2)
  assert.ok(
    idleChat.workItems?.some(i => i.id === item.id),
    'source chat must still hold the original item after target save failure rollback'
  )
  assert.equal(
    idleChat.messages.some(m => m.id.startsWith('audit-reassign-')),
    false,
    'audit message must be rolled back on target save failure'
  )
})

test('Item 4: Secretary office_reassign_item enforces verbatim ownerQuote and delegates under centralized governance', async t => {
  const { app } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const empA = await company.people.hire({ name: 'Eve', title: 'Backend', purpose: 'APIs' })
  const empB = await company.people.hire({ name: 'Frank', title: 'Mobile', purpose: 'Apps' })

  const { session: eveChatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Eve item chat', titleSource: 'user' },
    { employeeChatBotId: empA.botId }
  )
  const eveChat: LocalSession = engine.sessions.get(eveChatMeta.id)
  const item = newItem('Fix mobile deep link', 'Deep link opens target screen')
  eveChat.workItems = [item]

  // Stub runFastUtilityTurn so Secretary invokes office_reassign_item twice:
  // 1) with an invalid ownerQuote (must reject)
  // 2) with a verbatim ownerQuote from the boss message (must succeed and reassign to Frank)
  let invalidQuoteRejected = false
  let reassignToolOutput = ''
  engine.runFastUtilityTurn = async (input: { namingOnly?: boolean; review?: { tools?: Array<{ name: string; run: (args: unknown) => Promise<string> | string }> } }) => {
    if (input.namingOnly) {
      return { ok: true, text: 'Reassign thread', agentType: 'codex', modelId: 'gpt-5', reasoningEffort: null, latencyMs: 1 }
    }
    const tool = input.review?.tools?.find(tl => tl.name === 'office_reassign_item')
    assert.ok(tool, 'Secretary should expose office_reassign_item when reassignWorkItem is wired')
    try {
      await tool.run({
        taskId: eveChat.id,
        workItemId: item.id,
        toBotId: empB.botId,
        ownerQuote: 'fabricated quote not in boss message'
      })
    } catch (err) {
      invalidQuoteRejected = /ownerQuote|verbatim/i.test(String(err))
    }
    reassignToolOutput = await tool.run({
      taskId: eveChat.id,
      workItemId: item.id,
      toBotId: empB.botId,
      note: 'Hand off deep link fix to mobile owner',
      ownerQuote: 'Please reassign the mobile deep link item to Frank'
    })
    return {
      ok: true,
      text: '已将该事项转交给 Frank。',
      agentType: 'codex',
      modelId: 'gpt-5',
      reasoningEffort: null,
      latencyMs: 5
    }
  }

  const opened = await company.command({ spaceKey: 'personal', action: 'secretary_open' })
  assert.ok(opened.threadId)
  await company.command({
    spaceKey: 'personal',
    action: 'secretary_send',
    threadId: opened.threadId,
    text: 'Please reassign the mobile deep link item to Frank right away.'
  })
  // Wait for background secretary turn to settle
  const deadline = Date.now() + 3000
  while (!reassignToolOutput && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }

  assert.equal(invalidQuoteRejected, true, 'office_reassign_item must reject non-verbatim ownerQuote')
  assert.ok(reassignToolOutput.includes(empB.botId), 'office_reassign_item should return reassignment receipt')
  assert.equal(eveChat.workItems?.some(i => i.id === item.id), false, 'source chat should no longer hold item')
  const frankSessions = app.agentEngine.listBotSessionsSync('personal').filter(s => s.employeeChatBotId === empB.botId)
  const moved = frankSessions.flatMap(s => s.workItems ?? []).find(i => i.id === item.id)
  assert.ok(moved, 'Frank should now own the reassigned item')
  assert.equal(moved.reassignmentHistory?.at(-1)?.actor, 'secretary')
})

test('Review P0/P1 fixes: PrWatcher fail-closed getAccountEnv, LookAround isolatedToolOnly + serviceTier=default + openChatWithAsk rollback, live COMPANY_EVENT broadcasts, Secretary office_learn remove/topic', async t => {
  const { app, companyEvents } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const emp = await company.people.hire({
    name: 'Grace',
    title: 'SRE',
    purpose: 'Reliability'
  })
  // Simulate an ACP employee configured with priority serviceTier and a pinned modelId
  const storedGrace = (company.people as any).state.employees.find((e: { botId: string }) => e.botId === emp.botId)
  storedGrace.config = {
    agentType: 'claude',
    modelId: 'claude-sonnet-4-5',
    reasoningEffort: null,
    serviceTier: 'priority',
    permissionMode: 'accept_edits'
  }

  // 1. P0-1: PrWatcher getAccountEnv fails closed when no account is signed in (never leaks host OS env)
  const { session: chatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'SRE chat', titleSource: 'user' },
    { employeeChatBotId: emp.botId }
  )
  const chat: LocalSession = engine.sessions.get(chatMeta.id)
  const item = newItem('Check PR 99', 'PR merged')
  chat.workItems = [item]

  const prWatcherDeps = (app.prWatcher as any).deps
  const origGetLaunchEnv = app.accountManager.getLaunchEnv.bind(app.accountManager)
  ;(app.accountManager as any).getLaunchEnv = () => {
    throw new Error('accountOwnership: isolated account home tampered')
  }
  try {
    assert.throws(
      () => prWatcherDeps.getAccountEnv('personal', emp.botId, chat.id),
      /accountOwnership/i,
      'getAccountEnv must fail closed when accountManager.getLaunchEnv throws (never fall back to process.env)'
    )
  } finally {
    ;(app.accountManager as any).getLaunchEnv = origGetLaunchEnv
  }

  // 2. P1-15: Live COMPANY_EVENT broadcasts for pr_watches, roster (lookAround), and suggestions
  companyEvents.length = 0
  await app.prWatcher.startWatch('personal', {
    botId: emp.botId,
    chatId: chat.id,
    itemId: item.id,
    prUrl: 'https://github.com/acme/ops/pull/99'
  })
  assert.ok(
    companyEvents.some(e => e.type === 'pr_watches' && e.prWatches.some(w => w.itemId === item.id)),
    'PrWatcher change should broadcast pr_watches event over COMPANY_EVENT'
  )

  companyEvents.length = 0
  chat.status = 'running'
  await app.agentEngine.employeeLookAround(chat.id, {
    action: 'set',
    enabled: true,
    interval: 'every-4h',
    weekdays_only: true
  })
  chat.status = 'idle'
  assert.ok(
    companyEvents.some(e => e.type === 'roster' && e.roster.some(r => r.botId === emp.botId && r.lookAround?.enabled)),
    'updateBotLookAround should broadcast roster event over COMPANY_EVENT'
  )

  // 3. P0-2 & P1-14: LookAroundRunner.runInspectionTurn passes isolatedToolOnly=true, serviceTier='default', omits modelId
  let capturedUtilityInput: any = null
  engine.runFastUtilityTurn = async (input: any) => {
    if (input.namingOnly) {
      return { ok: true, text: 'Title', agentType: 'claude', modelId: null, reasoningEffort: null, latencyMs: 1 }
    }
    capturedUtilityInput = input
    const suggestToolDef = input.review?.tools?.find((tl: { name: string }) => tl.name === OFFICE_TOOLS.suggest)
    assert.ok(suggestToolDef, 'LookAround turn must expose ONLY office_suggest')
    assert.equal(input.review?.tools?.length, 1)
    await suggestToolDef.run({
      title: 'Follow up on PR #99',
      why: 'PR has been open for 3 days',
      ask: 'Please check PR #99 and summarize blockers'
    })
    return { ok: true, text: 'NO_REPLY', agentType: 'claude', modelId: null, reasoningEffort: null, latencyMs: 1 }
  }
  companyEvents.length = 0
  const runRes = await app.lookAroundRunner.runNow('personal', emp.botId)
  assert.equal(runRes.ok, true)
  assert.equal(runRes.suggestionsCreated, 1)
  assert.equal(capturedUtilityInput.serviceTier, 'default', 'must force serviceTier=default for ACP safety')
  assert.equal(capturedUtilityInput.modelId, undefined, 'must omit pinned modelId so useFastModel works')
  assert.equal(capturedUtilityInput.review?.isolatedToolOnly, true, 'must set isolatedToolOnly=true')
  assert.equal(isolatedSession(providerSession(true)), true, 'edition-session isolatedSession must return true for isolated turns')
  assert.ok(
    companyEvents.some(e => e.type === 'suggestions' && e.suggestions.length === 1),
    'new suggestion should broadcast suggestions event over COMPANY_EVENT'
  )

  // 4. P1-14 & P2 #4: openChatWithAsk rolls back startSuggestion & deletes empty chat on sendMessage failure,
  //    and stamps employeeRequestKey='suggestion:...' so directOwnerMessage excludes AI-generated ask!
  const suggestion = app.lookAroundRunner.listSuggestions('personal', { botId: emp.botId })[0]!
  const origSend = engine.sendMessage.bind(engine)
  let openedSessionDuringFail: string | null = null
  engine.sendMessage = async (sid: string) => {
    openedSessionDuringFail = sid
    return { ok: false, error: 'simulated sign-in required' }
  }
  await assert.rejects(() => app.lookAroundRunner.startSuggestion('personal', suggestion.id), /simulated sign-in/)
  assert.equal(
    app.lookAroundRunner.listSuggestions('personal', { botId: emp.botId })[0]!.status,
    'open',
    'failed openChatWithAsk must leave suggestion open'
  )
  assert.equal(engine.sessions.get(openedSessionDuringFail!), undefined, 'failed openChatWithAsk must clean up empty session')

  // Succeeding openChatWithAsk stamps employeeRequestKey so Turn 1 cannot be quoted by directOwnerMessage
  engine.sendMessage = async (sid: string, msg: { text: string }) => {
    const s: LocalSession = engine.sessions.get(sid)
    s.messages.push({ id: 'u-sug', role: 'user', text: msg.text, blocks: [], createdAt: new Date().toISOString() })
    return { ok: true }
  }
  const started = await app.lookAroundRunner.startSuggestion('personal', suggestion.id)
  assert.ok(started.sessionId)
  const sugChat: LocalSession = engine.sessions.get(started.sessionId!)
  assert.equal(sugChat.employeeRequestKey, `suggestion:${suggestion.id}`)
  assert.equal(directOwnerMessage(sugChat), undefined, 'AI-generated suggestion ask must NOT qualify as directOwnerMessage')
  engine.sendMessage = origSend

  // 5. P1-13: Secretary office_learn forwards action='remove' and topic, and rejects topic on target='soul'
  let topicSoulRejected = false
  let topicMemoryCommitted = ''
  let removeResult = ''
  engine.runFastUtilityTurn = async (input: any) => {
    if (input.namingOnly) {
      return { ok: true, text: 'Deploy rules', agentType: 'codex', modelId: 'gpt-5', reasoningEffort: null, latencyMs: 1 }
    }
    const learnTool = input.review?.tools?.find((tl: { name: string }) => tl.name === OFFICE_TOOLS.learn)
    assert.ok(learnTool)
    try {
      await learnTool.run({
        target: 'soul',
        topic: 'deploy',
        lesson: 'Invalid soul topic',
        reason: 'remember deploy rule and forget old cadence'
      })
    } catch (err) {
      topicSoulRejected = /topic.*memory/i.test(String(err))
    }
    topicMemoryCommitted = await learnTool.run({
      target: 'memory',
      topic: 'deploy-rules',
      lesson: 'Always freeze deploys on Friday afternoon.',
      reason: 'remember deploy rule and forget old cadence'
    })
    removeResult = await learnTool.run({
      target: 'memory',
      action: 'remove',
      topic: 'deploy-rules',
      lesson: 'Always freeze deploys on Friday afternoon.',
      reason: 'remember deploy rule and forget old cadence'
    })
    return { ok: true, text: '已更新并移除该规则。', agentType: 'codex', modelId: 'gpt-5', reasoningEffort: null, latencyMs: 5 }
  }
  const secOpen = await company.command({ spaceKey: 'personal', action: 'secretary_open' })
  await company.command({
    spaceKey: 'personal',
    action: 'secretary_send',
    threadId: secOpen.threadId!,
    text: 'Please remember deploy rule and forget old cadence for deployments.'
  })
  const waitUntil = Date.now() + 3000
  while (!removeResult && Date.now() < waitUntil) {
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.equal(topicSoulRejected, true, 'Secretary office_learn must reject topic when target=soul')
  assert.ok(JSON.parse(topicMemoryCommitted).status === 'applied', 'topic memory upsert should succeed')
  assert.ok(JSON.parse(removeResult).status === 'applied', 'action=remove should forward and remove learned topic line')

  // 6. P2 #12 & agy-adapter title mapping for iipark-office subagent_release
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.suggest as never), false)
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.reassignItem as never), false)
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.watchPr), true)
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.lookAround), true)
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.colleagues), true)
  assert.equal(BOT_MCP_TOOL_NAMES.includes('subagent_release'), true)
  const id = extractAgyMcpToolIdentity('mcp_iipark-office_subagent_release')
  assert.equal(id?.serverName, 'iipark-office')
  assert.equal(id?.toolName, 'subagent_release')
  assert.ok(!friendlyAgyToolTitle('mcp_iipark-office_subagent_release', 'other').includes('mcp_iipark-office_'))
})

test('Review P1-8, P1-9, P1-3: restart recovery preserves waiting_parent mirror, normalizes stale reclaimable workers, and deduplicates crash-split reassigned items', async t => {
  const { app } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const { session: parentMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Restart parent', titleSource: 'user' },
    { employeeChatBotId: 'emp-restart' }
  )
  const { session: otherMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Restart target', titleSource: 'user' },
    { employeeChatBotId: 'emp-restart-2' }
  )
  const { session: askingMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Asking worker', titleSource: 'user' },
    {}
  )
  const { session: staleMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Stale reclaimable worker', titleSource: 'user' },
    {}
  )

  const parent: LocalSession = engine.sessions.get(parentMeta.id)
  const other: LocalSession = engine.sessions.get(otherMeta.id)
  const asking: LocalSession = engine.sessions.get(askingMeta.id)
  const stale: LocalSession = engine.sessions.get(staleMeta.id)
  const now = new Date().toISOString()

  const openQ: PersistedParentQuestion = {
    questionId: 'q-restart-1',
    subagentId: asking.id,
    parentSessionId: parent.id,
    question: 'Approve migration?',
    options: ['Yes', 'No'],
    createdAt: now
  }
  asking.sessionRole = 'subagent'
  asking.status = 'running'
  asking.subagentMeta = {
    subagentId: asking.id,
    parentSessionId: parent.id,
    parentMessageId: 'pm-1',
    depth: 1,
    role: 'db',
    isolation: 'worktree',
    pendingParentQuestion: openQ
  }

  stale.sessionRole = 'subagent'
  stale.status = 'idle'
  stale.subagentMeta = {
    subagentId: stale.id,
    parentSessionId: parent.id,
    parentMessageId: 'pm-1',
    depth: 1,
    role: 'lint',
    isolation: 'worktree',
    resourceState: 'reclaimable',
    autoReleaseAt: now
  }

  parent.messages.push({
    id: 'pm-1',
    role: 'assistant',
    text: '',
    blocks: [],
    subagents: [
      {
        id: asking.id,
        source: 'iipark',
        childSessionId: asking.id,
        role: 'db',
        title: 'Asking worker',
        status: 'waiting_parent',
        pendingParentQuestion: {
          questionId: openQ.questionId,
          question: openQ.question,
          options: openQ.options,
          createdAt: openQ.createdAt
        }
      }
    ],
    createdAt: now
  })

  // Simulate crash between saving target (version 2) and saving source (version 1)
  const dupItemV1 = newItem('Crash-split item', 'Only v2 survives')
  const dupItemV2 = { ...dupItemV1, version: 2, updatedAt: new Date(Date.now() + 1000).toISOString() }
  parent.workItems = [dupItemV1]
  other.workItems = [dupItemV2]

  await engine.saveSessionNow(asking, true)
  await engine.saveSessionNow(stale, true)
  await engine.saveSessionNow(parent, true)
  await engine.saveSessionNow(other, true)

  // Simulate cold restart by clearing in-memory state and reloading personal space
  engine.sessions.clear()
  engine.loadedSpaces.clear()
  await engine.ensureSpaceLoaded('personal')

  const reloadedParent: LocalSession = engine.sessions.get(parent.id)
  const reloadedOther: LocalSession = engine.sessions.get(other.id)
  const reloadedAsking: LocalSession = engine.sessions.get(asking.id)
  const reloadedStale: LocalSession = engine.sessions.get(stale.id)

  // P1-8: asking worker is NOT marked resumeOnRestart; parent mirror retains waiting_parent + pendingParentQuestion
  assert.notEqual(reloadedAsking.resumeOnRestart, true)
  const mirrored = reloadedParent.messages[0]?.subagents?.find(s => s.childSessionId === asking.id)
  assert.equal(mirrored?.status, 'waiting_parent')
  assert.equal(mirrored?.pendingParentQuestion?.questionId, 'q-restart-1')

  // P1-9: dead-process reclaimable worker is normalized to released (unblocking closeEmployeeChat!)
  assert.equal(reloadedStale.subagentMeta?.resourceState, 'released')
  assert.equal(reloadedStale.subagentMeta?.autoReleaseAt, undefined)

  // P1-3: duplicate item deduplicated in favor of higher-version target copy
  assert.equal(reloadedParent.workItems?.some(i => i.id === dupItemV1.id), false)
  assert.equal(reloadedOther.workItems?.find(i => i.id === dupItemV1.id)?.version, 2)
})

test('11. Antigravity prepareSessionOverlay builds neutral iipark-tool-only profile for isolatedToolOnly turns', async (t) => {
  const root = await makeTempRoot('iipark-agy-overlay-')
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  const baseGeminiDir = join(root, '.gemini')
  await mkdir(join(baseGeminiDir, 'antigravity-cli'), { recursive: true })
  const preferred = join(root, 'session-gemini', '0123456789abcdef')

  const opts = providerSession(true, undefined, { toolOnly: true })
  assert.equal(isolatedSession(opts), true)
  const overlay = prepareSessionOverlay(
    {
      ...opts,
      baseGeminiDir,
      subagentMcp: {
        baseUrl: 'http://127.0.0.1:0',
        token: 'tok-test',
        sessionId: 'sess-la',
        currentDepth: 0,
        maxDepth: 0,
        officeTurnTools: [OFFICE_TOOLS.suggest]
      }
    },
    preferred,
    'iipark-turn',
    () => ({})
  )
  assert.ok(overlay, 'prepareSessionOverlay must return an isolated overlay for isolatedToolOnly')
  assert.equal(overlay.agentName, 'iipark-tool-only')
  assert.equal(overlay.skillsBaseDir, null)
  overlay.verify()

  const profilePath = join(overlay.overlayDir, 'config', 'agents', 'iipark-tool-only.md')
  const profile = await readFile(profilePath, 'utf8')
  assert.match(profile, /^---\n[\s\S]*name: iipark-tool-only/m)
  assert.match(profile, /^tools: \[\]$/m)
  assert.match(profile, /^excludeDefaultComponents: true$/m)
  assert.match(profile, /^inheritMcp: true$/m)
  assert.match(profile, /office_suggest/)
  assert.doesNotMatch(profile, /storyteller|iipark-life/i)

  overlay.cleanup()
  await assert.rejects(() => readFile(profilePath, 'utf8'))
})

test('12. #127/#124 engine fixes: force release keepOpen, workerBusy pendingParentQuestion, crashed active worker restart normalization, and structured ToolCallBlock MCP metadata', async (t) => {
  const { app } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  const { session: parentMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Fix parent', titleSource: 'user' },
    { employeeChatBotId: 'emp-fix-127' }
  )
  const { session: workerMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Kept worker', titleSource: 'user' },
    {}
  )
  const { session: crashedMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Crashed active worker', titleSource: 'user' },
    {}
  )

  const parent: LocalSession = engine.sessions.get(parentMeta.id)
  const worker: LocalSession = engine.sessions.get(workerMeta.id)
  const crashed: LocalSession = engine.sessions.get(crashedMeta.id)
  const now = new Date().toISOString()

  worker.sessionRole = 'subagent'
  worker.status = 'idle'
  worker.subagentMeta = {
    subagentId: worker.id,
    parentSessionId: parent.id,
    parentMessageId: null,
    depth: 1,
    role: 'impl',
    isolation: 'worktree',
    keepOpen: true,
    resourceState: 'retained'
  }

  let closedSessions: string[] = []
  const origClose = engine.codexAdapter.closeSession.bind(engine.codexAdapter)
  engine.codexAdapter.closeSession = async (id: string) => {
    closedSessions.push(id)
    return origClose(id)
  }

  // #127-P1-1: default releaseWorkerRuntime skips keepOpen worker, force:true closes adapter & clears keepOpen
  const autoReleased = await app.agentEngine.releaseWorkerRuntime(worker.id)
  assert.equal(autoReleased, false)
  assert.deepEqual(closedSessions, [])
  assert.equal(worker.subagentMeta.keepOpen, true)
  assert.equal(worker.subagentMeta.resourceState, 'retained')

  const forceReleased = await app.agentEngine.releaseWorkerRuntime(worker.id, { force: true })
  assert.equal(forceReleased, true)
  assert.deepEqual(closedSessions, [worker.id])
  assert.equal(worker.subagentMeta.keepOpen, false)
  assert.equal(worker.subagentMeta.resourceState, 'released')

  // #127-P1-4: workerBusy() includes open async pendingParentQuestion -> blocks office_item done/cancel/waiting without force
  const item = newItem('Pending ask item', 'Worker answers and finishes')
  item.workerIds = [worker.id]
  parent.workItems = [item]
  parent.status = 'running'
  await app.agentEngine.setPendingParentQuestion(worker.id, {
    questionId: 'q-busy-1',
    subagentId: worker.id,
    parentSessionId: parent.id,
    question: 'Which env?',
    options: ['dev', 'prod'],
    createdAt: now
  })
  assert.equal(engine.workerBusy(worker.id), true)
  await assert.rejects(
    () => app.agentEngine.employeeItem(parent.id, { action: 'done', item_id: item.id, note: 'Premature close' }),
    /仍有机器人正在处理/
  )
  await assert.rejects(
    () => app.agentEngine.employeeItem(parent.id, { action: 'set', item_id: item.id, status: 'waiting', note: 'Wait' }),
    /仍有机器人正在处理/
  )
  await app.agentEngine.setPendingParentQuestion(worker.id, null)
  assert.equal(engine.workerBusy(worker.id), false)
  await app.agentEngine.employeeItem(parent.id, { action: 'done', item_id: item.id, note: 'Verified done' })
  // Archive done item & clear report notice so chat can close after restart test
  parent.workItems[0]!.archivedAt = now
  delete parent.workItems[0]!.noticeId
  parent.status = 'idle'

  // #127-P2-7: crashed/interrupted dead-process worker with resourceState='active' & !subagentStopped normalizes to 'released' on restart
  crashed.sessionRole = 'subagent'
  crashed.status = 'idle'
  crashed.interrupted = true
  crashed.subagentStopped = false
  crashed.subagentMeta = {
    subagentId: crashed.id,
    parentSessionId: parent.id,
    parentMessageId: null,
    depth: 1,
    role: 'impl',
    isolation: 'shared',
    resourceState: 'active'
  }
  await engine.saveSessionNow(parent, true)
  await engine.saveSessionNow(worker, true)
  await engine.saveSessionNow(crashed, true)

  engine.sessions.clear()
  engine.loadedSpaces.clear()
  await engine.ensureSpaceLoaded('personal')
  const reloadedCrashed: LocalSession = engine.sessions.get(crashed.id)
  assert.equal(reloadedCrashed.subagentMeta?.resourceState, 'released')
  const closeRes = await app.agentEngine.closeEmployeeChat(parent.id)
  assert.equal(closeRes.ok, true, JSON.stringify(closeRes))

  // #124-P2-5: structured mcpServer & toolName flow from tool_call_started / tool_call_completed onto ToolCallBlock
  const reloadedParent: LocalSession = engine.sessions.get(parent.id)
  reloadedParent.messages.push({
    id: 'msg-meta-1',
    role: 'assistant',
    text: '',
    blocks: [],
    createdAt: now
  })
  engine.applyAndForwardEvent(reloadedParent, {
    type: 'tool_call_started',
    sessionId: reloadedParent.id,
    messageId: 'msg-meta-1',
    blockId: 'tc-1',
    name: 'mcpToolCall',
    title: 'iipark_office.office_learn',
    kind: 'mcpToolCall',
    mcpServer: 'iipark_office',
    toolName: OFFICE_TOOLS.learn
  })
  engine.applyAndForwardEvent(reloadedParent, {
    type: 'tool_call_started',
    sessionId: reloadedParent.id,
    messageId: 'msg-meta-1',
    blockId: 'tc-2',
    name: 'call_mcp_tool',
    title: 'call_mcp_tool',
    kind: 'mcp'
  })
  engine.applyAndForwardEvent(reloadedParent, {
    type: 'tool_call_completed',
    sessionId: reloadedParent.id,
    messageId: 'msg-meta-1',
    blockId: 'tc-2',
    status: 'completed',
    kind: 'mcp',
    mcpServer: 'iipark-office',
    toolName: OFFICE_TOOLS.learn
  })
  const blocks = reloadedParent.messages.at(-1)!.blocks
  const tc1 = blocks.find((b) => b.type === 'tool_call' && b.id === 'tc-1') as Extract<LocalSession['messages'][number]['blocks'][number], { type: 'tool_call' }>
  const tc2 = blocks.find((b) => b.type === 'tool_call' && b.id === 'tc-2') as Extract<LocalSession['messages'][number]['blocks'][number], { type: 'tool_call' }>
  assert.equal(tc1.mcpServer, 'iipark_office')
  assert.equal(tc1.toolName, OFFICE_TOOLS.learn)
  assert.equal(tc2.mcpServer, 'iipark-office')
  assert.equal(tc2.toolName, OFFICE_TOOLS.learn)

  // #127-P3-9: AcpAgentAdapter fails closed (cancelled) when session/request_permission arrives without messageId
  const agyAdapter = engine.agyAdapter as any
  const noMsgResp = await agyAdapter.handleServerRequest(
    {
      sessionId: 'sess-no-msg',
      acpSessionId: 'acp-1',
      activeTurn: null,
      subagents: new Map(),
      subagentAliases: new Map(),
      abandonedForkIds: new Set(),
      pendingApprovals: new Map(),
      permissionMode: 'ask',
      hasSubagentMcp: false,
      hasComputerMcp: false,
      hasKnowledgeMcp: false,
      officeChat: false,
      onEvent: () => {}
    },
    {
      method: 'session/request_permission',
      params: {
        sessionId: 'acp-1',
        toolCall: { toolCallId: 'tc-orphan', name: 'bash', title: 'Run shell', rawInput: { command: 'ls' } },
        options: [{ optionId: 'allow_once', kind: 'allow_once', name: 'Allow' }]
      }
    }
  )
  assert.deepEqual(noMsgResp, { outcome: { outcome: 'cancelled' } })
})

test('13. Round-2 fixes: non-core ACP isolatedToolOnly fail-closed, enqueueMessage validation/serialization, reassignWorkItem post-commit wake', async (t) => {
  const { app, dataDir } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any

  // 1. P1-1: Non-core ACP provider (e.g. cursor) fails closed on isolatedSession(params)
  const cursorAdapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'cursor' })
  await assert.rejects(
    () =>
      cursorAdapter.sendTurn({
        sessionId: 'sess-cursor-iso',
        messageId: 'msg-iso',
        cwd: dataDir,
        text: 'look around',
        permissionMode: 'plan',
        sandboxOverride: 'read-only',
        requirePlanMode: true,
        declineAllApprovals: true,
        employeeLocalOnly: true,
        allowNativeMemories: false,
        ...providerSession(true, undefined, { toolOnly: true }),
        callbacks: {
          onExternalThreadId: () => {},
          onEvent: () => {},
          onDone: () => {},
          onError: () => {}
        }
      }),
    /isolate|隔离|isolation/i
  )

  // LookAroundRunner.runNow also fails closed when employee is pinned to an unsupported ACP provider (cursor)
  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const emp = await company.people.hire({
    name: 'CursorBot',
    title: 'Reviewer',
    purpose: 'Check PRs'
  })
  const storedEmp = (company.people as any).state.employees.find((e: { botId: string }) => e.botId === emp.botId)
  storedEmp.config = {
    agentType: 'cursor',
    modelId: 'cursor-default',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'accept_edits'
  }
  let utilityCalled = false
  const origUtility = engine.runFastUtilityTurn.bind(engine)
  engine.runFastUtilityTurn = async (input: any) => {
    if (input.namingOnly) return { ok: true, text: 't', agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 1 }
    utilityCalled = true
    return { ok: true, text: 'NO_REPLY', agentType: 'cursor', modelId: null, reasoningEffort: null, latencyMs: 1 }
  }
  const cursorRun = await app.lookAroundRunner.runNow('personal', emp.botId)
  assert.equal(cursorRun.ok, false)
  assert.match(cursorRun.error ?? '', /isolated provider/i)
  assert.equal(utilityCalled, false, 'LookAroundRunner must not invoke runFastUtilityTurn for unsupported ACP providers')
  engine.runFastUtilityTurn = origUtility

  // 2. P1-4: enqueueMessage validates BEFORE reopening a closed chat and serializes with closeEmployeeChat
  const { session: empChat } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Closed Task Chat', titleSource: 'user' },
    { employeeChatBotId: emp.botId }
  )
  const closedRes = await app.agentEngine.closeEmployeeChat(empChat.id)
  assert.equal(closedRes.ok, true)
  assert.ok(engine.sessions.get(empChat.id).closedAt)

  // Invalid empty text fails without reopening closed chat
  const emptyEnqueue = await app.agentEngine.enqueueMessage(empChat.id, { text: '   ' })
  assert.equal(emptyEnqueue.ok, false)
  assert.ok(engine.sessions.get(empChat.id).closedAt, 'invalid enqueueMessage must NOT reopen closed chat')

  // Automated wake fails with chat_closed without mutating queuedMessages
  const autoEnqueue = await app.agentEngine.enqueueMessage(empChat.id, { text: 'Wake!', automated: true })
  assert.equal(autoEnqueue.ok, false)
  assert.equal(autoEnqueue.error, 'chat_closed')
  assert.equal(engine.sessions.get(empChat.id).queuedMessages.length, 0)
  assert.ok(engine.sessions.get(empChat.id).closedAt)

  // Valid owner enqueueMessage reopens atomically and queues
  const origDrain = engine.drainNextQueuedMessage.bind(engine)
  engine.drainNextQueuedMessage = async () => {}
  const okEnqueue = await app.agentEngine.enqueueMessage(empChat.id, { text: 'Reopen via queue' })
  assert.equal(okEnqueue.ok, true)
  assert.equal(engine.sessions.get(empChat.id).closedAt, undefined)
  assert.equal(engine.sessions.get(empChat.id).queuedMessages.length, 1)
  engine.drainNextQueuedMessage = origDrain

  // 3. P1-5: reassignWorkItem never pushes queuedWake onto targetChat before source persists
  const empA = await company.people.hire({ name: 'SenderBot', title: 'Dev A', purpose: 'Code' })
  const empB = await company.people.hire({ name: 'TargetBot', title: 'Dev B', purpose: 'Review' })
  const { session: srcChatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Source Task', titleSource: 'user' },
    { employeeChatBotId: empA.botId }
  )
  const { session: dstChatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Target Home', titleSource: 'user' },
    { employeeChatBotId: empB.botId, employeeHomeChat: true }
  )
  const srcChat: LocalSession = engine.sessions.get(srcChatMeta.id)
  const dstChat: LocalSession = engine.sessions.get(dstChatMeta.id)
  const item = newItem('Post-commit wake item', 'Must not wake before source commits')
  srcChat.workItems = [item]
  await engine.saveSessionNow(srcChat, true)

  let sawTargetQueueDuringSourceSave = false
  const origSave = engine.saveSessionNow.bind(engine)
  engine.saveSessionNow = async (s: LocalSession, force?: boolean) => {
    if (s.id === srcChat.id) {
      sawTargetQueueDuringSourceSave = dstChat.queuedMessages.length > 0
      throw new Error('simulated source save failure')
    }
    return origSave(s, force)
  }
  await assert.rejects(
    () =>
      app.agentEngine.reassignWorkItem({
        fromSessionId: srcChat.id,
        itemId: item.id,
        toBotId: empB.botId,
        note: 'Handing off',
        actor: 'boss'
      }),
    /simulated source save failure/
  )
  engine.saveSessionNow = origSave
  assert.equal(sawTargetQueueDuringSourceSave, false, 'targetChat must NOT have queuedWake while source is saving')
  assert.equal(dstChat.queuedMessages.length, 0, 'targetChat.queuedMessages must remain empty on source failure')
  assert.equal(dstChat.workItems?.some(i => i.id === item.id), false, 'targetChat.workItems must roll back cleanly')
  assert.equal(srcChat.workItems?.some(i => i.id === item.id), true, 'source.workItems must retain original item')
})

test('14. Round-2 fixes: PrWatcher strict workerId/assignedTo, panel.ts attachments, adapter office_* titles, LookAround space-switch abort, projection emitEvents=false', async (t) => {
  const { app, dataDir } = await createRuntimeFixture(t)
  const engine = app.agentEngine as any
  const company = app.companyFor('personal')
  await company.ensureLoaded()
  const emp = await company.people.hire({
    name: 'WatchBot',
    title: 'Engineer',
    purpose: 'Own PRs'
  })
  const storedWatchBot = (company.people as any).state.employees.find((e: { botId: string }) => e.botId === emp.botId)
  storedWatchBot.config = {
    agentType: 'claude',
    modelId: 'claude-sonnet',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'accept_edits'
  }

  // 1. P2-2: PrWatcher.validateOwnership & employeeWatchPr reject cross-chat workerId and assignedTo='owner'
  const { session: chatAMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Chat A', titleSource: 'user' },
    { employeeChatBotId: emp.botId }
  )
  const { session: chatBMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Chat B', titleSource: 'user' },
    { employeeChatBotId: emp.botId }
  )
  const { session: workerInBMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Worker B', titleSource: 'user' },
    {}
  )
  const { session: workerInAMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Worker A', titleSource: 'user' },
    {}
  )
  const { session: depth2WorkerInAMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Depth-2 Worker A', titleSource: 'user' },
    {}
  )
  const chatA: LocalSession = engine.sessions.get(chatAMeta.id)
  const chatB: LocalSession = engine.sessions.get(chatBMeta.id)
  const workerInB: LocalSession = engine.sessions.get(workerInBMeta.id)
  const workerInA: LocalSession = engine.sessions.get(workerInAMeta.id)
  const depth2WorkerInA: LocalSession = engine.sessions.get(depth2WorkerInAMeta.id)
  workerInB.sessionRole = 'subagent'
  workerInB.subagentMeta = {
    parentSessionId: chatB.id,
    rootSessionId: chatB.id,
    role: 'implementer',
    depth: 1
  }
  workerInA.sessionRole = 'subagent'
  workerInA.subagentMeta = {
    parentSessionId: chatA.id,
    rootSessionId: chatA.id,
    role: 'implementer',
    depth: 1
  }
  depth2WorkerInA.sessionRole = 'subagent'
  depth2WorkerInA.subagentMeta = {
    parentSessionId: workerInA.id,
    rootSessionId: chatA.id,
    role: 'reviewer',
    depth: 2
  }
  const itemA = newItem('PR #42', 'Merge cleanly')
  chatA.workItems = [itemA]
  chatA.status = 'running'
  await engine.saveSessionNow(chatA, true)
  await engine.saveSessionNow(workerInA, true)
  await engine.saveSessionNow(workerInB, true)
  await engine.saveSessionNow(depth2WorkerInA, true)

  // Cross-chat workerId from Chat B MUST be rejected
  await assert.rejects(
    () =>
      app.agentEngine.employeeWatchPr(chatA.id, {
        action: 'start',
        pr_url: 'https://github.com/org/repo/pull/42',
        item_id: itemA.id,
        worker_id: workerInB.id
      }),
    /does not belong to this conversation/i
  )

  // Depth-2 worker rooted in Chat A is allowed
  const okWatch = (await app.agentEngine.employeeWatchPr(chatA.id, {
    action: 'start',
    pr_url: 'https://github.com/org/repo/pull/42',
    item_id: itemA.id,
    worker_id: depth2WorkerInA.id
  })) as { watch?: { id?: string } }
  assert.ok(okWatch.watch?.id, 'depth-2 worker rooted in chatA should be allowed')
  await app.agentEngine.employeeWatchPr(chatA.id, { action: 'cancel', watch_id: okWatch.watch!.id! })

  // Owner-assigned item MUST be rejected by BOTH employeeWatchPr and PrWatcher.validateOwnership
  itemA.assignedTo = 'owner'
  await engine.saveSessionNow(chatA, true)
  await assert.rejects(
    () =>
      app.agentEngine.employeeWatchPr(chatA.id, {
        action: 'start',
        pr_url: 'https://github.com/org/repo/pull/42',
        item_id: itemA.id
      }),
    /转交老板|assigned to the owner/i
  )
  await assert.rejects(
    () =>
      app.prWatcher.startWatch('personal', {
        botId: emp.botId,
        chatId: chatA.id,
        itemId: itemA.id,
        prUrl: 'https://github.com/org/repo/pull/42'
      }),
    /assigned to the owner/i
  )

  // 2. P2-1: WorkspacePanel surfaces item.attachments and comment.attachments while preserving containment
  const outsideDir = join(dataDir, 'outside-secret')
  await mkdir(outsideDir, { recursive: true })
  const outsideFile = join(outsideDir, 'secret.txt')
  await writeFile(outsideFile, 'secret\n', 'utf8')

  const { session: panelChatMeta } = await app.agentEngine.openSession(
    { agentType: 'codex', title: 'Attach Chat', titleSource: 'user' },
    { employeeChatBotId: emp.botId }
  )
  const panelChat: LocalSession = engine.sessions.get(panelChatMeta.id)
  await mkdir(panelChat.workspacePath, { recursive: true })
  const attachedFile = join(panelChat.workspacePath, 'report.md')
  const commentFile = join(panelChat.workspacePath, 'evidence.txt')
  await writeFile(attachedFile, '# Report\n', 'utf8')
  await writeFile(commentFile, 'evidence\n', 'utf8')
  const attachItem = newItem('Deliver report', 'Attach files')
  attachItem.attachments = [attachedFile, outsideFile]
  attachItem.comments.push({
    id: 'c-1',
    author: 'bot',
    text: 'Added evidence',
    createdAt: new Date().toISOString(),
    attachments: [commentFile]
  })
  panelChat.workItems = [attachItem]
  await engine.saveSessionNow(panelChat, true)

  const panelHandlers = new Map<string, (...args: unknown[]) => unknown>()
  registerWorkspacePanel(
    { handle: (ch, fn) => { panelHandlers.set(ch, fn as (...args: unknown[]) => unknown) } },
    app
  )
  const panelHandler = panelHandlers.get(IIPARK_IPC.WORKSPACE_PANEL)!
  const roots = (await panelHandler({}, 'roots', { sessionId: panelChat.id, workItemId: attachItem.id })) as Array<{
    related: string[]
    outputs?: string[]
  }>
  assert.equal(roots.length, 1)
  assert.ok(roots[0]!.related.includes('report.md'), 'item.attachments must appear in root.related')
  assert.ok(roots[0]!.related.includes('evidence.txt'), 'comment.attachments must appear in root.related')
  assert.ok(roots[0]!.outputs?.includes('report.md'), 'item.attachments must appear in root.outputs')
  assert.ok(roots[0]!.outputs?.includes('evidence.txt'), 'comment.attachments must appear in root.outputs')
  assert.equal(roots[0]!.related.some(f => f.includes('secret.txt')), false, 'outside attachments must remain blocked')

  // 3. P2-3: Codex & AGY localized office_* tool titles
  assert.equal(formatSubagentMcpTitle('iipark_office / office_watch_pr')?.title, officeToolLabel('office_watch_pr'))
  assert.equal(formatSubagentMcpTitle('office_reassign_item')?.title, officeToolLabel('office_reassign_item'))
  assert.ok(formatSubagentMcpTitle('iipark_office')?.title, 'bare iipark_office elicitation must have heading')
  assert.ok(formatSubagentMcpTitle('iipark_office / subagent_release')?.title, 'iipark_office subagent_release must have heading')
  assert.equal(friendlyAgyToolTitle('iipark-office:office_watch_pr', 'execute'), officeToolLabel('office_watch_pr'))
  assert.equal(friendlyAgyToolTitle('mcp__iipark-office__office_look_around', 'execute'), officeToolLabel('office_look_around'))
  assert.equal(friendlyAgyToolTitle('iipark-turn:office_suggest', 'execute'), officeToolLabel('office_suggest'))
  // Nit (#64): isOfficeTurnCall matches ':', '/', '.' separators alongside '__' / '_'
  assert.equal(isOfficeTurnCall(['office_suggest'], { name: 'iipark-turn:office_suggest' }), true)
  assert.equal(isOfficeTurnCall(['office_suggest'], { name: 'iipark-turn/office_suggest' }), true)
  assert.equal(isOfficeTurnCall(['office_suggest'], { name: 'iipark-turn.office_suggest' }), true)

  // 4. P2-4: projection-base setSuggestions(..., false) & setPrWatches(..., false) do not bump seq or emit events
  const projEvents: CompanyStreamEvent[] = []
  const proj = new CompanyRuntimeProjectionBase({ spaceKey: 'personal', emit: (e) => projEvents.push(e) })
  const seqBefore = proj.currentSeq()
  proj.setSuggestions(
    [
      {
        id: 'sug-1',
        botId: emp.botId,
        title: 'Silent hydration',
        why: 'Boot load',
        ask: 'Check status',
        status: 'open',
        createdAt: new Date().toISOString()
      }
    ],
    false
  )
  proj.setPrWatches(
    [
      {
        id: 'pw-1',
        botId: emp.botId,
        chatId: chatA.id,
        itemId: itemA.id,
        prUrl: 'https://github.com/org/repo/pull/42',
        repo: 'org/repo',
        number: 42,
        status: 'active',
        attempt: 0,
        maxAttempts: 5,
        createdAt: new Date().toISOString()
      }
    ],
    false
  )
  assert.equal(proj.currentSeq(), seqBefore, 'emitEvents=false must not bump projection seq')
  assert.equal(projEvents.length, 0, 'emitEvents=false must not emit stream events')
  assert.equal(proj.getSuggestions().length, 1)
  assert.equal(proj.getPrWatches().length, 1)

  // 5. Nit (#64): LookAround turn aborted on space switch does NOT increment consecutiveFailures
  let resolveTurnStarted!: () => void
  const turnStarted = new Promise<void>(r => { resolveTurnStarted = r })
  let observedSignalAborted = false
  engine.runFastUtilityTurn = async (input: any) => {
    if (input.namingOnly) return { ok: true, text: 't', agentType: 'claude', modelId: null, reasoningEffort: null, latencyMs: 1 }
    resolveTurnStarted()
    await new Promise<void>((resolve) => {
      if (input.review?.signal?.aborted) {
        observedSignalAborted = true
        resolve()
        return
      }
      input.review?.signal?.addEventListener('abort', () => {
        observedSignalAborted = true
        resolve()
      }, { once: true })
    })
    return { ok: false, text: '', agentType: 'claude', modelId: null, reasoningEffort: null, latencyMs: 1, error: 'Review cancelled' }
  }
  const runPromise = app.lookAroundRunner.runNow('personal', emp.botId)
  await turnStarted
  // Switch active space away from 'personal' to abort active LookAround controller
  await app.spaceManager.syncEnterpriseContext({
    authenticated: true,
    serverUrl: 'https://enterprise.example.test',
    teamId: 'team-1',
    teamName: 'TestCo',
    employeeId: 'emp-1',
    autoSwitchToEnterprise: true
  })
  const abortRes = await runPromise
  assert.equal(observedSignalAborted, true, 'space switch must abort active LookAround controller')
  assert.equal(abortRes.ok, false)
  assert.equal(abortRes.aborted, true)
  const afterBot = company.people.getEmployee(emp.botId)
  assert.equal(afterBot?.lookAround?.consecutiveFailures ?? 0, 0, 'aborted space switch must not increment consecutiveFailures')
})

