import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  DEFAULT_BOT_CLOSURE_COALESCE_MS,
  DEFAULT_BOT_MAX_CLOSURE_WAKES_PER_TURN,
  DEFAULT_WAIT_TIMEOUT_MS,
  MAX_WAIT_TIMEOUT_MS,
  SubagentMcpServer,
  type SubagentEngineBridge
} from '../src/main/agents/subagent-mcp-server.js'
import type { PersonalWorktrees } from '../src/main/worktrees/personal.js'
import { ownerFeedbackTools, readOwnerFeedback } from '../src/main/agents/owner-feedback.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import type { LocalSession, Project } from '../src/shared/types.js'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function makeTempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'iipark-subagent-lifecycle-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function rpcCall(
  mcpUrl: string,
  token: string,
  method: string,
  params?: Record<string, unknown>
): Promise<{ status: number; body: any }> {
  const url = new URL(mcpUrl)
  const payload = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method,
    ...(params ? { params } : {})
  })
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        method: 'POST',
        headers: {
          Host: `${url.hostname}:${url.port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => (data += chunk))
        res.on('end', () => {
          resolve({ status: res.statusCode ?? 0, body: data ? JSON.parse(data) : null })
        })
      }
    )
    req.on('error', reject)
    req.end(payload)
  })
}

function makeBotSession(id: string, overrides: Partial<LocalSession> = {}): LocalSession {
  const now = new Date().toISOString()
  return {
    id,
    spaceKey: 'personal',
    title: id,
    titleSource: 'user',
    agentType: 'codex',
    modelId: 'gpt-5',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    workspacePath: '/ws/proj-a',
    worktreePath: null,
    worktreeBranch: null,
    employeeChatBotId: 'bot-1',
    status: 'idle',
    createdAt: now,
    updatedAt: now,
    messages: [],
    queuedMessages: [],
    ...overrides
  } as LocalSession
}

function makeChildSession(
  id: string,
  parentId: string,
  overrides: Partial<LocalSession> = {}
): LocalSession {
  const now = new Date().toISOString()
  return {
    id,
    spaceKey: 'personal',
    title: `Task ${id}`,
    titleSource: 'user',
    agentType: 'codex',
    modelId: 'gpt-5',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    workspacePath: '/ws/proj-a',
    worktreePath: null,
    worktreeBranch: null,
    status: 'running',
    sessionRole: 'subagent',
    subagentMeta: {
      parentSessionId: parentId,
      parentMessageId: 'm-parent',
      subagentId: id,
      assignmentTitle: `Task ${id}`,
      depth: 1,
      isolation: 'shared'
    },
    createdAt: now,
    updatedAt: now,
    messages: [
      { id: `${id}-u1`, role: 'user', createdAt: now, text: 'work', blocks: [] },
      { id: `${id}-a1`, role: 'assistant', createdAt: now, text: `done ${id}`, blocks: [] }
    ],
    queuedMessages: [],
    ...overrides
  } as LocalSession
}

function createMockHarness(
  t: { after: (fn: () => void) => void },
  options?: {
    botClosureCoalesceMs?: number
    botMaxClosureWakesPerTurn?: number
    closureRetryBackoffMs?: number
    maxClosureWakeRetries?: number
    workspaceDir?: string
    extraProjects?: Project[]
    personalWorktrees?: PersonalWorktrees | null
    sendMessageOverride?: SubagentEngineBridge['sendMessage']
    markWorkerReportDeliveredOverride?: SubagentEngineBridge['markWorkerReportDelivered']
  }
) {
  const sessions = new Map<string, LocalSession>()
  const createdInputs: Array<Record<string, unknown>> = []
  const sentMessages: Array<{ sessionId: string; text: string; automated?: boolean }> = []
  const deliveredReports: Array<{ childId: string; parentId: string; reportedAt: string }> = []
  const projects: Project[] = [
    ...(options?.workspaceDir
      ? [
          {
            id: 'proj-a',
            spaceKey: 'personal',
            name: 'Project A',
            folderPath: options.workspaceDir,
            archived: false
          } as Project
        ]
      : []),
    ...(options?.extraProjects ?? [])
  ]

  const engine: SubagentEngineBridge = {
    getSession: async (id) => sessions.get(id) ?? null,
    getEmployeeWorkerCatalogs: async () => [],
    resolveWorkItem: (_sessionId, itemId) => itemId,
    linkWorkItem: async () => {},
    employeeItem: async () => ({ ok: true }),
    employeeHistory: () => ({ ok: true, items: [] }),
    markWorkerReportDelivered: async (childId, parentId, reportedAt) => {
      if (options?.markWorkerReportDeliveredOverride) {
        await options.markWorkerReportDeliveredOverride(childId, parentId, reportedAt)
      }
      deliveredReports.push({ childId, parentId, reportedAt })
      const child = sessions.get(childId)
      if (child?.subagentReportDone) {
        child.subagentReportDone = { ...child.subagentReportDone, deliveredAt: new Date().toISOString() }
      }
    },
    listSubagentSessions: async (parentId) =>
      Array.from(sessions.values()).filter(
        (s) => s.sessionRole === 'subagent' && s.subagentMeta?.parentSessionId === parentId
      ),
    listBotSessionsSync: (spaceKey) =>
      Array.from(sessions.values()).filter((s) => {
        if (s.spaceKey !== spaceKey) return false
        if (s.employeeChatBotId) return true
        if (s.sessionRole === 'subagent' && s.subagentMeta?.parentSessionId) {
          return Boolean(sessions.get(s.subagentMeta.parentSessionId)?.employeeChatBotId)
        }
        return false
      }),
    createSession: async (input) => {
      createdInputs.push(input as unknown as Record<string, unknown>)
      const id = `child-${createdInputs.length}`
      const now = new Date().toISOString()
      const child = {
        ...input,
        id,
        status: 'running',
        createdAt: now,
        updatedAt: now,
        subagentMeta: input.subagentMeta
          ? {
              ...input.subagentMeta,
              assignmentTitle: input.subagentMeta.assignmentTitle || input.title,
              subagentId: input.subagentMeta.subagentId || id
            }
          : undefined,
        messages: [],
        queuedMessages: []
      } as unknown as LocalSession
      sessions.set(id, child)
      return child
    },
    updateSession: async (id, patch) => {
      const existing = sessions.get(id)
      if (!existing) return null
      Object.assign(existing, patch)
      return existing
    },
    sendMessage: async (sessionId, input) => {
      if (options?.sendMessageOverride) {
        const res = await options.sendMessageOverride(sessionId, input)
        if (res.ok) sentMessages.push({ sessionId, text: input.text, automated: input.automated })
        return res
      }
      sentMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true } as never
    },
    enqueueMessage: async () => ({ ok: true, queuedMessages: [] }),
    abortTurn: async () => ({ ok: true }),
    getModelCatalog: async () =>
      ({
        codex: {
          agentType: 'codex',
          models: [{ id: 'gpt-5', label: 'GPT-5', efforts: [] }],
          defaultModelId: 'gpt-5',
          fetchedAt: ''
        }
      }) as never,
    getActiveAssistantMessageId: () => 'm-parent',
    mirrorSubagentState: () => {},
    mirrorChildSessionToParent: () => {}
  }

  const server = new SubagentMcpServer({
    engine,
    onOwnerFeedback: async () => ({ ok: true }),
    getSettings: () => ({
      ...DEFAULT_APP_SETTINGS,
      enabledAgents: { ...DEFAULT_APP_SETTINGS.enabledAgents, codex: true }
    }),
    listProjects: () => projects,
    listProviders: async () => [{ id: 'codex', installed: true, authStatus: 'authenticated' } as never],
    getCachedProviders: () => [{ id: 'codex', installed: true, authStatus: 'authenticated' } as never],
    personalWorktrees: options?.personalWorktrees ?? null,
    botClosureCoalesceMs: options?.botClosureCoalesceMs,
    botMaxClosureWakesPerTurn: options?.botMaxClosureWakesPerTurn,
    closureRetryBackoffMs: options?.closureRetryBackoffMs,
    maxClosureWakeRetries: options?.maxClosureWakeRetries
  })

  t.after(() => server.stop())
  return { server, sessions, createdInputs, sentMessages, deliveredReports, projects }
}

test('subagent_spawn sets titleSource="user", updates tool descriptions, and raises wait timeout defaults', async (t) => {
  assert.equal(DEFAULT_WAIT_TIMEOUT_MS, 180_000)
  assert.equal(MAX_WAIT_TIMEOUT_MS, 300_000)
  assert.equal(DEFAULT_BOT_CLOSURE_COALESCE_MS, 2_000)
  assert.ok(DEFAULT_BOT_MAX_CLOSURE_WAKES_PER_TURN >= 8 && DEFAULT_BOT_MAX_CLOSURE_WAKES_PER_TURN <= 12)

  const wsDir = path.join(makeTempDir(t), 'repo-a')
  mkdirSync(wsDir, { recursive: true })
  const h = createMockHarness(t, { workspaceDir: wsDir })
  const parent = makeBotSession('parent-1', {
    status: 'running',
    employeeChatBotId: undefined,
    workspacePath: wsDir
  })
  h.sessions.set(parent.id, parent)

  const info = await h.server.start()
  const cfg = h.server.issueSessionConfig({
    sessionId: parent.id,
    rootSessionId: parent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  const listRes = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  assert.equal(listRes.status, 200)
  const tools = listRes.body.result.tools as Array<{ name: string; description: string; inputSchema: any }>
  const spawnTool = tools.find((tool) => tool.name === 'subagent_spawn')
  const waitTool = tools.find((tool) => tool.name === 'subagent_wait')
  assert.ok(spawnTool)
  assert.ok(waitTool)

  assert.match(spawnTool.description, /cold-starts/i)
  assert.match(spawnTool.description, /1 worker per repo\/task/i)
  assert.match(spawnTool.description, /subagent_send/i)
  assert.match(waitTool.description, /automatic completion wakes/i)
  assert.match(waitTool.description, /polling/i)
  assert.match(waitTool.inputSchema.properties.timeout_ms.description, /300000/)
  assert.match(waitTool.inputSchema.properties.timeout_ms.description, /180000/)

  const spawnRes = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      title: 'Fix login race condition',
      prompt: 'Inspect auth flow and patch race condition.',
      workspace: 'shared'
    }
  })
  assert.equal(spawnRes.status, 200)
  assert.equal(h.createdInputs.length, 1)
  assert.equal(h.createdInputs[0]!.title, 'Fix login race condition')
  assert.equal(h.createdInputs[0]!.titleSource, 'user')
})

test('tracker.bot coalesces sibling bursts within botClosureCoalesceMs into a single wake', async (t) => {
  const h = createMockHarness(t, { botClosureCoalesceMs: 35, botMaxClosureWakesPerTurn: 8 })
  const parent = makeBotSession('bot-parent', { status: 'idle' })
  const w1 = makeChildSession('w1', parent.id)
  const w2 = makeChildSession('w2', parent.id)
  const w3 = makeChildSession('w3', parent.id)
  h.sessions.set(parent.id, parent)
  h.sessions.set(w1.id, w1)
  h.sessions.set(w2.id, w2)
  h.sessions.set(w3.id, w3)

  await h.server.notifyParentTurnCompleted(parent.id, [w1, w2, w3], true)
  assert.equal(h.sentMessages.length, 0)

  // w1 finishes while w2 and w3 are still active -> buffered for burst window
  w1.status = 'idle'
  w1.subagentReportDone = { outcome: 'succeeded', summary: 'w1 done', filesModified: [], reportedAt: '2026-12-28T00:00:01Z' }
  h.server.notifyChildLifecycle(parent.id, w1.id, 'turn_completed')
  await sleep(10)
  assert.equal(h.sentMessages.length, 0, 'w1 alone should wait for burst coalesce window while siblings run')

  // w2 finishes within the burst window while w3 is still running -> joins same batch
  w2.status = 'idle'
  w2.subagentReportDone = { outcome: 'succeeded', summary: 'w2 done', filesModified: [], reportedAt: '2026-12-28T00:00:02Z' }
  h.server.notifyChildLifecycle(parent.id, w2.id, 'turn_completed')
  await sleep(5)
  assert.equal(h.sentMessages.length, 0, 'w1+w2 should still wait for window expiry while w3 is active')

  // After burst window expires, ONE single wake delivers BOTH w1 and w2
  await sleep(45)
  assert.equal(h.sentMessages.length, 1)
  assert.match(h.sentMessages[0]!.text, /subagent_id=w1/)
  assert.match(h.sentMessages[0]!.text, /subagent_id=w2/)
  assert.doesNotMatch(h.sentMessages[0]!.text, /subagent_id=w3/)

  // Later w3 finishes as the last remaining tracked worker -> flushes immediately in 1 wake
  w3.status = 'idle'
  w3.subagentReportDone = { outcome: 'succeeded', summary: 'w3 done', filesModified: [], reportedAt: '2026-12-28T00:00:03Z' }
  h.server.notifyChildLifecycle(parent.id, w3.id, 'turn_completed')
  await sleep(10)
  assert.equal(h.sentMessages.length, 2)
  assert.match(h.sentMessages[1]!.text, /subagent_id=w3/)
})

test('tracker.bot flushes immediately when all siblings finish within window, and batches completions while parent is busy', async (t) => {
  const h = createMockHarness(t, { botClosureCoalesceMs: 120, botMaxClosureWakesPerTurn: 8 })
  const parent = makeBotSession('bot-early', { status: 'idle' })
  const a1 = makeChildSession('a1', parent.id)
  const a2 = makeChildSession('a2', parent.id)
  h.sessions.set(parent.id, parent)
  h.sessions.set(a1.id, a1)
  h.sessions.set(a2.id, a2)

  await h.server.notifyParentTurnCompleted(parent.id, [a1, a2], true)

  a1.status = 'idle'
  a1.subagentReportDone = { outcome: 'succeeded', summary: 'a1 ok', filesModified: [], reportedAt: '2026-12-28T00:01:01Z' }
  h.server.notifyChildLifecycle(parent.id, a1.id, 'turn_completed')
  await sleep(10)
  assert.equal(h.sentMessages.length, 0)

  // Second and final sibling completes -> flushes promptly without waiting full 120ms
  a2.status = 'idle'
  a2.subagentReportDone = { outcome: 'succeeded', summary: 'a2 ok', filesModified: [], reportedAt: '2026-12-28T00:01:02Z' }
  h.server.notifyChildLifecycle(parent.id, a2.id, 'turn_completed')
  await sleep(15)
  assert.equal(h.sentMessages.length, 1)
  assert.match(h.sentMessages[0]!.text, /subagent_id=a1/)
  assert.match(h.sentMessages[0]!.text, /subagent_id=a2/)

  // Busy parent scenario: multiple children settle while parent is running -> one wake on parent idle
  const busyParent = makeBotSession('bot-busy', { status: 'running' })
  const b1 = makeChildSession('b1', busyParent.id)
  const b2 = makeChildSession('b2', busyParent.id)
  h.sessions.set(busyParent.id, busyParent)
  h.sessions.set(b1.id, b1)
  h.sessions.set(b2.id, b2)
  h.server.restoreBotWorkers(busyParent.id, [b1, b2])
  await sleep(10)

  b1.status = 'idle'
  b1.subagentReportDone = { outcome: 'succeeded', summary: 'b1 ok', filesModified: [], reportedAt: '2026-12-28T00:02:01Z' }
  b2.status = 'idle'
  b2.subagentReportDone = { outcome: 'succeeded', summary: 'b2 ok', filesModified: [], reportedAt: '2026-12-28T00:02:02Z' }
  h.server.notifyChildLifecycle(busyParent.id, b1.id, 'turn_completed')
  h.server.notifyChildLifecycle(busyParent.id, b2.id, 'turn_completed')
  await sleep(10)
  assert.equal(h.sentMessages.filter((m) => m.sessionId === busyParent.id).length, 0)

  busyParent.status = 'idle'
  await h.server.notifyParentTurnCompleted(busyParent.id, [b1, b2], true)
  const busyWakes = h.sentMessages.filter((m) => m.sessionId === busyParent.id)
  assert.equal(busyWakes.length, 1)
  assert.match(busyWakes[0]!.text, /subagent_id=b1/)
  assert.match(busyWakes[0]!.text, /subagent_id=b2/)
})

test('tracker.bot enforces botMaxClosureWakesPerTurn, resets on manual turn, and clears timers on stop()', async (t) => {
  const h = createMockHarness(t, { botClosureCoalesceMs: 30, botMaxClosureWakesPerTurn: 2 })
  const parent = makeBotSession('bot-cap', { status: 'idle' })
  h.sessions.set(parent.id, parent)

  const settleOne = async (idx: number) => {
    const child = makeChildSession(`c${idx}`, parent.id)
    h.sessions.set(child.id, child)
    await h.server.notifyParentTurnCompleted(parent.id, [child], true)
    child.status = 'idle'
    child.subagentReportDone = {
      outcome: 'succeeded',
      summary: `c${idx} done`,
      filesModified: [],
      reportedAt: `2026-12-28T00:03:0${idx}Z`
    }
    h.server.notifyChildLifecycle(parent.id, child.id, 'turn_completed')
    await sleep(15)
    return child
  }

  await settleOne(1)
  await settleOne(2)
  assert.equal(h.sentMessages.length, 2)

  // H7: Reaching the cap emits ONE final budget-exhausted escalation wake and marks report delivered (no deadlock)
  const c3 = await settleOne(3)
  assert.equal(h.sentMessages.length, 3)
  assert.match(h.sentMessages[2]!.text, /subagent_id=c3/)
  assert.match(h.sentMessages[2]!.text, /wake budget reached/i)
  assert.match(h.sentMessages[2]!.text, /needs_you/i)
  assert.ok(h.deliveredReports.some((r) => r.childId === c3.id), 'final escalation must mark report delivered')
  assert.equal(h.server.hasOpenWorker(c3), false, 'delivered report must not deadlock hasOpenWorker')

  // Further wakes in the same budget cycle are suppressed (escalation fires at most once)
  const c4 = await settleOne(4)
  assert.equal(h.sentMessages.length, 3)

  // Manual owner turn / resetClosureBudget resets BOTH wake counter and budget-exhausted flag
  h.server.notifyParentTurnStarted(parent.id, { resetClosureBudget: true })
  await h.server.notifyParentTurnCompleted(parent.id, [c4], true)
  assert.equal(h.sentMessages.length, 4)
  assert.match(h.sentMessages[3]!.text, /subagent_id=c4/)
  assert.doesNotMatch(h.sentMessages[3]!.text, /wake budget reached/i)

  // Pending coalesce timer is cancelled cleanly on stop() with no late wake
  const pStop = makeBotSession('bot-stop', { status: 'idle' })
  const s1 = makeChildSession('s1', pStop.id)
  const s2 = makeChildSession('s2', pStop.id)
  h.sessions.set(pStop.id, pStop)
  h.sessions.set(s1.id, s1)
  h.sessions.set(s2.id, s2)
  await h.server.notifyParentTurnCompleted(pStop.id, [s1, s2], true)

  s1.status = 'idle'
  s1.subagentReportDone = { outcome: 'succeeded', summary: 's1', filesModified: [], reportedAt: '2026-12-28T00:04:01Z' }
  h.server.notifyChildLifecycle(pStop.id, s1.id, 'turn_completed')
  await sleep(5)
  assert.equal(h.sentMessages.filter((m) => m.sessionId === pStop.id).length, 0)

  await h.server.stop()
  await sleep(50)
  assert.equal(h.sentMessages.filter((m) => m.sessionId === pStop.id).length, 0)
})

test('formatStickyWorkerTurnNote tracks primary active/reusable worker and clears on stop/promote/delete', async (t) => {
  const wsDir = path.join(makeTempDir(t), 'repo-sticky')
  mkdirSync(wsDir, { recursive: true })
  const h = createMockHarness(t, { workspaceDir: wsDir })
  const parent = makeBotSession('parent-sticky', {
    status: 'running',
    employeeChatBotId: undefined,
    workspacePath: wsDir
  })
  h.sessions.set(parent.id, parent)

  assert.equal(h.server.formatStickyWorkerTurnNote(parent.id), null)

  const info = await h.server.start()
  const cfg = h.server.issueSessionConfig({
    sessionId: parent.id,
    rootSessionId: parent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  const spawn1 = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      title: 'Implement auth refactor',
      prompt: 'Refactor auth module.',
      workspace: 'shared'
    }
  })
  assert.equal(spawn1.status, 200)
  const w1Id = JSON.parse(spawn1.body.result.content[0].text).subagent_id as string

  const noteRunning = h.server.formatStickyWorkerTurnNote(parent.id)
  assert.ok(noteRunning)
  assert.ok(!noteRunning.includes('\n'), 'sticky note must be single-line')
  assert.match(noteRunning, /Implement auth refactor/)
  assert.match(noteRunning, new RegExp(`subagent_id: ${w1Id}`))
  assert.match(noteRunning, /status: running/)
  assert.match(noteRunning, /subagent_send/)

  // Completed worker remains reusable as sticky primary worker
  const w1 = h.sessions.get(w1Id)!
  w1.status = 'idle'
  h.server.notifyChildLifecycle(parent.id, w1Id, 'turn_completed')
  const noteCompleted = h.server.formatStickyWorkerTurnNote(parent.id)
  assert.ok(noteCompleted)
  assert.match(noteCompleted, new RegExp(`subagent_id: ${w1Id}`))
  assert.match(noteCompleted, /status: completed/)

  // Active second worker takes precedence over completed first worker
  const spawn2 = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      title: 'Fix CSS layout',
      prompt: 'Fix navbar wrap.',
      workspace: 'shared'
    }
  })
  const w2Id = JSON.parse(spawn2.body.result.content[0].text).subagent_id as string
  const noteSecond = h.server.formatStickyWorkerTurnNote(parent.id)
  assert.ok(noteSecond)
  assert.match(noteSecond, new RegExp(`subagent_id: ${w2Id}`))
  assert.match(noteSecond, /status: running/)

  // Stopping w2 falls back to reusable completed w1
  const w2 = h.sessions.get(w2Id)!
  w2.status = 'idle'
  w2.subagentStopped = true
  h.server.notifyChildStopped(w2Id)
  const noteFallback = h.server.formatStickyWorkerTurnNote(parent.id)
  assert.ok(noteFallback)
  assert.match(noteFallback, new RegExp(`subagent_id: ${w1Id}`))
  assert.match(noteFallback, /status: completed/)

  // Promoting w1 removes it from sticky worker suggestions -> returns null
  w1.sessionRole = 'standard'
  h.server.notifyChildPromoted(parent.id, w1Id)
  assert.equal(h.server.formatStickyWorkerTurnNote(parent.id), null)

  // Resuming an older completed worker via subagent_send makes it the sticky primary again,
  // and revoking/clearing cleans it up completely
  const spawnA = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: { engine: 'codex', title: 'Worker Alpha', prompt: 'Alpha', workspace: 'shared' }
  })
  const wAId = JSON.parse(spawnA.body.result.content[0].text).subagent_id as string
  h.sessions.get(wAId)!.status = 'idle'
  h.server.notifyChildLifecycle(parent.id, wAId, 'turn_completed')

  const spawnB = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: { engine: 'codex', title: 'Worker Beta', prompt: 'Beta', workspace: 'shared' }
  })
  const wBId = JSON.parse(spawnB.body.result.content[0].text).subagent_id as string
  h.sessions.get(wBId)!.status = 'idle'
  h.server.notifyChildLifecycle(parent.id, wBId, 'turn_completed')
  assert.match(h.server.formatStickyWorkerTurnNote(parent.id)!, new RegExp(`subagent_id: ${wBId}`))

  h.sessions.get(wAId)!.status = 'idle'
  const sendRes = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_send',
    arguments: { subagent_id: wAId, message: 'Follow up on alpha' }
  })
  assert.equal(sendRes.status, 200)
  h.sessions.get(wAId)!.status = 'running'
  h.server.notifyChildLifecycle(parent.id, wAId, 'turn_started')
  assert.match(h.server.formatStickyWorkerTurnNote(parent.id)!, new RegExp(`subagent_id: ${wAId}`))

  h.sessions.delete(wAId)
  h.server.revokeSessionToken(wAId)
  assert.match(h.server.formatStickyWorkerTurnNote(parent.id)!, new RegExp(`subagent_id: ${wBId}`))
  h.sessions.delete(wBId)
  h.server.revokeSessionToken(parent.id)
  assert.equal(h.server.formatStickyWorkerTurnNote(parent.id), null)

  // Also discovers pre-existing bot worker via listBotSessionsSync without prior spawn in process
  const botParent = makeBotSession('bot-restored', { status: 'idle' })
  const restoredChild = makeChildSession('w-restored', botParent.id, {
    status: 'idle',
    worktreeBranch: 'feat/cache-opt',
    subagentReportDone: { outcome: 'succeeded', summary: 'ready', filesModified: [], reportedAt: '2026-12-28T00:05:00Z' }
  })
  h.sessions.set(botParent.id, botParent)
  h.sessions.set(restoredChild.id, restoredChild)

  const restoredNote = h.server.formatStickyWorkerTurnNote(botParent.id)
  assert.ok(restoredNote)
  assert.match(restoredNote, /subagent_id: w-restored/)
  assert.match(restoredNote, /branch feat\/cache-opt/)
  assert.match(restoredNote, /status: completed/)

  // Discovers pre-restart completed worker in a non-'personal' (enterprise) space when spaceKey is passed
  const freshHarness = createMockHarness(t)
  const entParent = makeBotSession('ent-bot-restored', { spaceKey: 'enterprise:org-42', status: 'idle' })
  const entChild = makeChildSession('w-ent-restored', entParent.id, {
    spaceKey: 'enterprise:org-42',
    status: 'idle',
    subagentReportDone: { outcome: 'succeeded', summary: 'enterprise ok', filesModified: [], reportedAt: '2026-12-28T00:06:00Z' }
  })
  freshHarness.sessions.set(entParent.id, entParent)
  freshHarness.sessions.set(entChild.id, entChild)

  assert.equal(freshHarness.server.formatStickyWorkerTurnNote(entParent.id), null)
  const entNote = freshHarness.server.formatStickyWorkerTurnNote(entParent.id, 'enterprise:org-42')
  assert.ok(entNote)
  assert.match(entNote, /subagent_id: w-ent-restored/)
  assert.match(entNote, /status: completed/)
  // Subsequent call without spaceKey uses the recorded parent spaceKey
  assert.equal(freshHarness.server.formatStickyWorkerTurnNote(entParent.id), entNote)
})

test('tracker.bot enforces botMaxClosureWakesPerTurn on ask_parent wakes as well', async (t) => {
  const h = createMockHarness(t, { botClosureCoalesceMs: 30, botMaxClosureWakesPerTurn: 1 })
  const parent = makeBotSession('bot-qcap', { status: 'idle' })
  const qChild = makeChildSession('q-child', parent.id, { status: 'running' })
  h.sessions.set(parent.id, parent)
  h.sessions.set(qChild.id, qChild)

  const info = await h.server.start()
  const childCfg = h.server.issueSessionConfig({
    sessionId: qChild.id,
    rootSessionId: parent.id,
    depth: 1,
    maxDepth: 2,
    ancestorIds: [parent.id]
  })
  assert.ok(childCfg)

  await h.server.notifyParentTurnCompleted(parent.id, [qChild], true)

  const parentWakes = () => h.sentMessages.filter((m) => m.sessionId === parent.id)
  const childReplies = () => h.sentMessages.filter((m) => m.sessionId === qChild.id)

  // First ask_parent wakes parent (uses wake 1 of 1) and returns immediately in async mode
  const ask1Res = await rpcCall(info.mcpUrl, childCfg.token, 'tools/call', {
    name: 'subagent_ask_parent',
    arguments: { question: 'Use option A or B?', timeout_ms: 5_000 }
  })
  assert.equal(ask1Res.status, 200)
  await sleep(25)
  assert.equal(parentWakes().length, 1)
  const q1Match = parentWakes()[0]!.text.match(/question_id=([^\s]+)/)
  assert.ok(q1Match)
  await h.server.replySubagentQuestion(parent.id, q1Match[1]!, 'Use A')
  assert.equal(childReplies().length, 1)
  assert.match(childReplies()[0]!.text, /<iipark_parent_reply/)

  // H7: Second ask_parent at cap emits ONE final budget-exhausted escalation wake
  const ask2Res = await rpcCall(info.mcpUrl, childCfg.token, 'tools/call', {
    name: 'subagent_ask_parent',
    arguments: { question: 'Second question?', timeout_ms: 5_000 }
  })
  assert.equal(ask2Res.status, 200)
  await sleep(25)
  assert.equal(parentWakes().length, 2)
  assert.match(parentWakes()[1]!.text, /wake budget reached/i)
  assert.match(parentWakes()[1]!.text, /needs_you/i)
  const q2Match = parentWakes()[1]!.text.match(/question_id=([^\s]+)/)
  assert.ok(q2Match)
  await h.server.replySubagentQuestion(parent.id, q2Match[1]!, 'Use B')
  assert.equal(childReplies().length, 2)

  // Third ask_parent in same budget cycle is suppressed (no further automated parent wakes)
  const ask3Res = await rpcCall(info.mcpUrl, childCfg.token, 'tools/call', {
    name: 'subagent_ask_parent',
    arguments: { question: 'Third question?', timeout_ms: 5_000 }
  })
  assert.equal(ask3Res.status, 200)
  await sleep(25)
  assert.equal(parentWakes().length, 2, 'third ask_parent wake should be suppressed after final escalation')

  // Explicit resetClosureBudget (e.g. owner questionReply / answerItem / returnOwnerDelivery) re-enables wakes
  h.server.resetClosureBudget(parent.id)
  h.server.notifyChildStopped(qChild.id)
})

test('ownerFeedbackTools keeps office_learn description cache-stable across mount changes while enforcing mount guard at call time', () => {
  const projects = [
    { id: 'proj-a', name: 'Alpha' },
    { id: 'proj-b', name: 'Beta' }
  ]
  const baseChat = makeBotSession('bot-learn', {
    status: 'running',
    projectId: null,
    additionalProjects: [],
    messages: [
      { id: 'u1', role: 'user', createdAt: '2026-12-28T00:00:00Z', text: '以后所有接口统一返回 JSON 格式', blocks: [] },
      { id: 'a1', role: 'assistant', createdAt: '2026-12-28T00:00:01Z', text: '', blocks: [] }
    ]
  })
  const mountedOne = { ...baseChat, projectId: 'proj-a' } as LocalSession
  const mountedTwo = {
    ...baseChat,
    projectId: 'proj-a',
    additionalProjects: [{ projectId: 'proj-b', access: 'write' as const }]
  } as LocalSession

  const learnDesc = (chat: LocalSession) =>
    ownerFeedbackTools(chat, projects).find((tool) => tool.name === OFFICE_TOOLS.learn)?.description

  const d0 = learnDesc(baseChat)
  const d1 = learnDesc(mountedOne)
  const d2 = learnDesc(mountedTwo)
  assert.ok(d0)
  assert.equal(d0, d1)
  assert.equal(d1, d2)
  assert.doesNotMatch(d2!, /Mounted projects/)

  // Runtime mount check in readOwnerFeedback still allows mounted project and rejects unmounted project
  const okLesson = readOwnerFeedback(mountedOne, OFFICE_TOOLS.learn, {
    target: 'memory',
    project_id: 'proj-a',
    lesson: '所有接口统一返回 JSON 格式',
    reason: '以后所有接口统一返回 JSON 格式'
  })
  assert.ok('lesson' in okLesson)
  assert.equal(okLesson.projectId, 'proj-a')

  assert.throws(() =>
    readOwnerFeedback(mountedOne, OFFICE_TOOLS.learn, {
      target: 'memory',
      project_id: 'proj-b',
      lesson: '跨项目写入',
      reason: '以后所有接口统一返回 JSON 格式'
    })
  )
})

test('MCP tools/list for bot parents keeps office_learn static across mount changes and includes single-worker & anti-spin guidance', async (t) => {
  const wsDir = path.join(makeTempDir(t), 'bot-repo')
  mkdirSync(wsDir, { recursive: true })
  const h = createMockHarness(t, { workspaceDir: wsDir })
  const botChat = makeBotSession('bot-tools', {
    status: 'running',
    projectId: null,
    workspacePath: wsDir
  })
  h.sessions.set(botChat.id, botChat)

  const info = await h.server.start()
  const cfg = h.server.issueSessionConfig({
    sessionId: botChat.id,
    rootSessionId: botChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  const listBefore = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  assert.equal(listBefore.status, 200)
  const toolsBefore = listBefore.body.result.tools as Array<{ name: string; description: string }>

  // Mount proj-a dynamically on the same bot chat and re-fetch tools/list
  botChat.projectId = 'proj-a'
  const listAfter = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  assert.equal(listAfter.status, 200)
  const toolsAfter = listAfter.body.result.tools as Array<{ name: string; description: string }>

  const learnBefore = toolsBefore.find((tool) => tool.name === OFFICE_TOOLS.learn)
  const learnAfter = toolsAfter.find((tool) => tool.name === OFFICE_TOOLS.learn)
  assert.ok(learnBefore && learnAfter)
  assert.equal(learnBefore.description, learnAfter.description)
  assert.doesNotMatch(learnAfter.description, /Mounted projects/)

  const botSpawn = toolsAfter.find((tool) => tool.name === 'subagent_spawn')
  const botWait = toolsAfter.find((tool) => tool.name === 'subagent_wait')
  assert.ok(botSpawn && botWait)
  assert.match(botSpawn.description, /subagent_send/i)
  assert.match(botWait.description, /automatic completion wakes/i)
})

test('H6: zero dropped bot wakes across withReadOnlyFreeze, in-flight lock/disk I/O, non-closable turns, and sendMessage failures', async (t) => {
  // (A) Settlement arriving during withReadOnlyFreeze drains immediately on unfreeze
  const hFreeze = createMockHarness(t, { botClosureCoalesceMs: 25 })
  const pFreeze = makeBotSession('bot-freeze', { status: 'idle' })
  const wf1 = makeChildSession('wf1', pFreeze.id)
  hFreeze.sessions.set(pFreeze.id, pFreeze)
  hFreeze.sessions.set(wf1.id, wf1)
  await hFreeze.server.notifyParentTurnCompleted(pFreeze.id, [wf1], true)

  await hFreeze.server.withReadOnlyFreeze(pFreeze.id, async () => {
    wf1.status = 'idle'
    wf1.subagentReportDone = { outcome: 'succeeded', summary: 'wf1 ok', filesModified: [], reportedAt: '2026-12-29T00:00:01Z' }
    hFreeze.server.notifyChildLifecycle(pFreeze.id, wf1.id, 'turn_completed')
    await sleep(40)
    assert.equal(hFreeze.sentMessages.length, 0, 'must not wake while parent is frozen')
  })
  await sleep(25)
  assert.equal(hFreeze.sentMessages.length, 1, 'must drain pending closure re-eval when freeze reaches 0')
  assert.match(hFreeze.sentMessages[0]!.text, /subagent_id=wf1/)

  // (B) Sibling W2 finishing while W1 wake is in-flight / persisting markWorkerReportDelivered is NEVER dropped
  let releaseW1Send!: () => void
  let releaseW1Disk!: () => void
  let sendCalls = 0
  const hLock = createMockHarness(t, {
    botClosureCoalesceMs: 0,
    sendMessageOverride: async (_sessionId, _input) => {
      sendCalls += 1
      if (sendCalls === 1) {
        await new Promise<void>((resolve) => { releaseW1Send = resolve })
      }
      return { ok: true } as never
    },
    markWorkerReportDeliveredOverride: async (childId) => {
      if (childId === 'wl1') {
        await new Promise<void>((resolve) => { releaseW1Disk = resolve })
      }
    }
  })
  const pLock = makeBotSession('bot-lock', { status: 'idle' })
  const wl1 = makeChildSession('wl1', pLock.id)
  const wl2 = makeChildSession('wl2', pLock.id)
  hLock.sessions.set(pLock.id, pLock)
  hLock.sessions.set(wl1.id, wl1)
  hLock.sessions.set(wl2.id, wl2)
  await hLock.server.notifyParentTurnCompleted(pLock.id, [wl1, wl2], true)

  wl1.status = 'idle'
  wl1.subagentReportDone = { outcome: 'succeeded', summary: 'wl1 ok', filesModified: [], reportedAt: '2026-12-29T00:01:01Z' }
  hLock.server.notifyChildLifecycle(pLock.id, wl1.id, 'turn_completed')
  await sleep(10)
  assert.equal(sendCalls, 1)

  // W2 finishes while W1 sendMessage holds closureWakeInFlightParents
  wl2.status = 'idle'
  wl2.subagentReportDone = { outcome: 'succeeded', summary: 'wl2 ok', filesModified: [], reportedAt: '2026-12-29T00:01:02Z' }
  hLock.server.notifyChildLifecycle(pLock.id, wl2.id, 'turn_completed')
  await sleep(10)

  // Release W1 sendMessage while markWorkerReportDelivered is still blocked on disk I/O
  releaseW1Send()
  await sleep(25)
  assert.equal(hLock.sentMessages.length, 2, 'W2 must wake via closureReevalPendingParents even before W1 disk write completes')
  assert.match(hLock.sentMessages[0]!.text, /subagent_id=wl1/)
  assert.match(hLock.sentMessages[1]!.text, /subagent_id=wl2/)
  releaseW1Disk()
  await sleep(10)

  // (C) notifyNonClosableTurnCompleted re-evaluates buffered bot settlements after non-closable turn
  const hNonClosable = createMockHarness(t, { botClosureCoalesceMs: 40 })
  const pNc = makeBotSession('bot-nc', { status: 'idle' })
  const wn1 = makeChildSession('wn1', pNc.id)
  const wn2 = makeChildSession('wn2', pNc.id)
  hNonClosable.sessions.set(pNc.id, pNc)
  hNonClosable.sessions.set(wn1.id, wn1)
  hNonClosable.sessions.set(wn2.id, wn2)
  await hNonClosable.server.notifyParentTurnCompleted(pNc.id, [wn1, wn2], true)

  // wn1 settles -> buffered on coalesce timer; then a non-closable turn starts (clearing timer) and completes
  wn1.status = 'idle'
  wn1.subagentReportDone = { outcome: 'succeeded', summary: 'wn1 ok', filesModified: [], reportedAt: '2026-12-29T00:02:01Z' }
  hNonClosable.server.notifyChildLifecycle(pNc.id, wn1.id, 'turn_completed')
  await sleep(5)
  pNc.status = 'running'
  hNonClosable.server.notifyParentTurnStarted(pNc.id)
  wn2.status = 'idle'
  wn2.subagentReportDone = { outcome: 'succeeded', summary: 'wn2 ok', filesModified: [], reportedAt: '2026-12-29T00:02:02Z' }
  pNc.status = 'idle'
  hNonClosable.server.notifyNonClosableTurnCompleted(pNc.id)
  await sleep(25)
  assert.equal(hNonClosable.sentMessages.length, 1)
  assert.match(hNonClosable.sentMessages[0]!.text, /subagent_id=wn1/)
  assert.match(hNonClosable.sentMessages[0]!.text, /subagent_id=wn2/)

  // (D) sendMessage failure schedules bounded retry and stops after maxClosureWakeRetries
  let failAttempts = 0
  const hRetry = createMockHarness(t, {
    botClosureCoalesceMs: 0,
    closureRetryBackoffMs: 20,
    maxClosureWakeRetries: 3,
    sendMessageOverride: async () => {
      failAttempts += 1
      if (failAttempts === 1) return { ok: false, error: 'transient' } as never
      if (failAttempts === 2) throw new Error('transient boom')
      return { ok: true } as never
    }
  })
  const pRetry = makeBotSession('bot-retry', { status: 'idle' })
  const wr1 = makeChildSession('wr1', pRetry.id)
  hRetry.sessions.set(pRetry.id, pRetry)
  hRetry.sessions.set(wr1.id, wr1)
  await hRetry.server.notifyParentTurnCompleted(pRetry.id, [wr1], true)
  wr1.status = 'idle'
  wr1.subagentReportDone = { outcome: 'succeeded', summary: 'wr1 ok', filesModified: [], reportedAt: '2026-12-29T00:03:01Z' }
  hRetry.server.notifyChildLifecycle(pRetry.id, wr1.id, 'turn_completed')
  await sleep(90)
  assert.equal(failAttempts, 3, 'initial attempt + 2 retries should succeed on 3rd try')
  assert.equal(hRetry.sentMessages.length, 1)
  assert.match(hRetry.sentMessages[0]!.text, /subagent_id=wr1/)

  let permanentAttempts = 0
  const hCapRetry = createMockHarness(t, {
    botClosureCoalesceMs: 0,
    closureRetryBackoffMs: 15,
    maxClosureWakeRetries: 2,
    sendMessageOverride: async () => {
      permanentAttempts += 1
      return { ok: false, error: 'always fails' } as never
    }
  })
  const pFail = makeBotSession('bot-perm-fail', { status: 'idle' })
  const wfFail = makeChildSession('wf-fail', pFail.id)
  hCapRetry.sessions.set(pFail.id, pFail)
  hCapRetry.sessions.set(wfFail.id, wfFail)
  await hCapRetry.server.notifyParentTurnCompleted(pFail.id, [wfFail], true)
  wfFail.status = 'idle'
  wfFail.subagentReportDone = { outcome: 'succeeded', summary: 'ok', filesModified: [], reportedAt: '2026-12-29T00:03:02Z' }
  hCapRetry.server.notifyChildLifecycle(pFail.id, wfFail.id, 'turn_completed')
  await sleep(100)
  assert.equal(permanentAttempts, 3, '1 initial attempt + maxClosureWakeRetries(2) = 3 total attempts')
})

test('M11: settled bot child flushes immediately when remaining siblings are blocked (waiting_parent / waiting_approval / waiting_question)', async (t) => {
  const h = createMockHarness(t, { botClosureCoalesceMs: 250 })
  const parent = makeBotSession('bot-blocked-sib', { status: 'idle' })
  const wDone = makeChildSession('w-done', parent.id, { status: 'running' })
  const wApproval = makeChildSession('w-appr', parent.id, { status: 'waiting_approval' })
  h.sessions.set(parent.id, parent)
  h.sessions.set(wDone.id, wDone)
  h.sessions.set(wApproval.id, wApproval)
  await h.server.notifyParentTurnCompleted(parent.id, [wDone, wApproval], true)

  wDone.status = 'idle'
  wDone.subagentReportDone = { outcome: 'succeeded', summary: 'done fast', filesModified: [], reportedAt: '2026-12-29T00:04:01Z' }
  h.server.notifyChildLifecycle(parent.id, wDone.id, 'turn_completed')

  // Must flush well before the 250ms coalesce window because wApproval is NOT actively running
  await sleep(30)
  assert.equal(h.sentMessages.length, 1)
  assert.match(h.sentMessages[0]!.text, /subagent_id=w-done/)
  assert.doesNotMatch(h.sentMessages[0]!.text, /subagent_id=w-appr/)
})

test('H2: subagent_spawn accepts needs_browser and propagates needsBrowser onto created child session', async (t) => {
  const wsDir = path.join(makeTempDir(t), 'repo-browser')
  mkdirSync(wsDir, { recursive: true })
  const h = createMockHarness(t, { workspaceDir: wsDir })
  const parent = makeBotSession('parent-browser', {
    status: 'running',
    employeeChatBotId: undefined,
    workspacePath: wsDir
  })
  h.sessions.set(parent.id, parent)

  const info = await h.server.start()
  const cfg = h.server.issueSessionConfig({
    sessionId: parent.id,
    rootSessionId: parent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  const listRes = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  const spawnTool = (listRes.body.result.tools as Array<{ name: string; inputSchema: any }>).find(
    (tool) => tool.name === 'subagent_spawn'
  )
  assert.equal(spawnTool?.inputSchema.properties.needs_browser?.type, 'boolean')

  const withBrowser = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      title: 'Check login UI',
      prompt: 'Open localhost and verify login form.',
      workspace: 'shared',
      needs_browser: true
    }
  })
  assert.equal(withBrowser.status, 200)
  assert.equal(h.createdInputs[0]!.needsBrowser, true)

  const withoutBrowser = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      title: 'Fix backend parser',
      prompt: 'Fix parser unit tests.',
      workspace: 'shared'
    }
  })
  assert.equal(withoutBrowser.status, 200)
  assert.equal(h.createdInputs[1]!.needsBrowser, undefined)
})

test('M1: formatStickyWorkerTurnNote removes 0-message errored workers, checks worktree existsSync, skips closed office_items, and lists multi-repo workers', async (t) => {
  const tmp = makeTempDir(t)
  const existingWt = path.join(tmp, 'wt-live')
  const missingWt = path.join(tmp, 'wt-deleted')
  mkdirSync(existingWt, { recursive: true })

  const h = createMockHarness(t)
  const parent = makeBotSession('bot-m1', {
    status: 'idle',
    workItems: [
      {
        id: 'item-cancelled',
        title: 'Cancelled task',
        doneMeans: 'done',
        status: 'cancelled',
        workerIds: ['w-cancelled-item'],
        links: [],
        questions: [],
        comments: [],
        createdAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-29T00:00:00Z',
        version: 1
      },
      {
        id: 'item-accepted',
        title: 'Accepted task',
        doneMeans: 'done',
        status: 'done',
        acceptedAt: '2026-12-29T00:00:05Z',
        workerIds: ['w-accepted-item'],
        links: [],
        questions: [],
        comments: [],
        createdAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-29T00:00:05Z',
        version: 2
      },
      {
        id: 'item-open',
        title: 'Open task',
        doneMeans: 'done',
        status: 'in_progress',
        workerIds: ['w-repo-a'],
        links: [],
        questions: [],
        comments: [],
        createdAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-29T00:00:10Z',
        version: 1
      }
    ]
  })
  h.sessions.set(parent.id, parent)

  // 0-message errored worker previously cached in stickyWorkersByParent must be DELETED, not retained
  const startupErr = makeChildSession('w-startup-err', parent.id, {
    status: 'running',
    messages: []
  })
  h.sessions.set(startupErr.id, startupErr)
  await h.server.notifyParentTurnCompleted(parent.id, [startupErr], true)
  assert.match(h.server.formatStickyWorkerTurnNote(parent.id)!, /subagent_id: w-startup-err/)

  startupErr.status = 'error'
  startupErr.lastError = 'spawn failed'
  assert.equal(h.server.formatStickyWorkerTurnNote(parent.id), null, '0-message errored worker must be deleted from candidates')

  // Worker with missing worktree path is skipped
  const deadWtWorker = makeChildSession('w-dead-wt', parent.id, {
    status: 'idle',
    worktreePath: missingWt,
    workspacePath: missingWt,
    subagentReportDone: { outcome: 'succeeded', summary: 'done', filesModified: [], reportedAt: '2026-12-29T00:00:01Z' }
  })
  // Workers linked to cancelled / done+accepted office_items are skipped
  const cancelledItemWorker = makeChildSession('w-cancelled-item', parent.id, {
    status: 'idle',
    subagentReportDone: { outcome: 'succeeded', summary: 'done', filesModified: [], reportedAt: '2026-12-29T00:00:02Z' }
  })
  const acceptedItemWorker = makeChildSession('w-accepted-item', parent.id, {
    status: 'idle',
    subagentReportDone: { outcome: 'succeeded', summary: 'done', filesModified: [], reportedAt: '2026-12-29T00:00:03Z' }
  })
  h.sessions.set(deadWtWorker.id, deadWtWorker)
  h.sessions.set(cancelledItemWorker.id, cancelledItemWorker)
  h.sessions.set(acceptedItemWorker.id, acceptedItemWorker)
  assert.equal(h.server.formatStickyWorkerTurnNote(parent.id), null)

  // Multiple valid workers across distinct repos -> shows distinct workers + (+N other ...) + subagent_list hint
  const wA = makeChildSession('w-repo-a', parent.id, {
    status: 'idle',
    workspacePath: existingWt,
    worktreePath: existingWt,
    worktreeBranch: 'feat/a',
    updatedAt: '2026-12-29T00:00:40Z'
  })
  const wB = makeChildSession('w-repo-b', parent.id, {
    status: 'idle',
    workspacePath: '/ws/repo-b',
    updatedAt: '2026-12-29T00:00:30Z'
  })
  const wC = makeChildSession('w-repo-c', parent.id, {
    status: 'idle',
    workspacePath: '/ws/repo-c',
    updatedAt: '2026-12-29T00:00:20Z'
  })
  const wD = makeChildSession('w-repo-d', parent.id, {
    status: 'idle',
    workspacePath: '/ws/repo-d',
    updatedAt: '2026-12-29T00:00:10Z'
  })
  for (const w of [wA, wB, wC, wD]) h.sessions.set(w.id, w)

  const multiNote = h.server.formatStickyWorkerTurnNote(parent.id)
  assert.ok(multiNote)
  assert.ok(!multiNote.includes('\n'), 'multi-worker sticky note must remain single-line')
  assert.match(multiNote, /subagent_id: w-repo-a/)
  assert.match(multiNote, /subagent_id: w-repo-b/)
  assert.match(multiNote, /subagent_id: w-repo-c/)
  assert.match(multiNote, /\+1 other active\/reusable worker; check subagent_list before spawning or routing/)
})

test('P0-1: bot subagent_spawn defaults to isolated worktree on writable Git repos and falls back to existing only when worktrees/commits are unavailable', async (t) => {
  const tmp = makeTempDir(t)
  const repoA = path.join(tmp, 'repo-a')
  const repoB = path.join(tmp, 'repo-b')
  const nonGitDir = path.join(tmp, 'plain-dir')
  mkdirSync(nonGitDir, { recursive: true })
  for (const dir of [repoA, repoB]) {
    mkdirSync(dir, { recursive: true })
    execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' })
    writeFileSync(path.join(dir, 'README.md'), '# test\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
  }

  let createdWorktrees = 0
  const fakePersonalWorktrees = {
    create: async (sourcePath: string) => {
      createdWorktrees += 1
      const wtDir = path.join(tmp, `wt-${createdWorktrees}`)
      mkdirSync(wtDir, { recursive: true })
      return {
        root: wtDir,
        workspacePath: wtDir,
        sourcePath,
        branch: `iipark/wt-${createdWorktrees}`,
        baseRef: 'HEAD'
      }
    },
    compare: async () => ({ paths: [], dirty: [], excluded: [], revision: '1' }),
    finish: async () => {}
  } as unknown as PersonalWorktrees

  const h = createMockHarness(t, {
    workspaceDir: repoA,
    extraProjects: [
      { id: 'proj-b', spaceKey: 'personal', name: 'Project B', folderPath: repoB, archived: false } as Project,
      { id: 'proj-plain', spaceKey: 'personal', name: 'Plain Folder', folderPath: nonGitDir, archived: false } as Project
    ],
    personalWorktrees: fakePersonalWorktrees
  })
  const botParent = makeBotSession('bot-iso', {
    status: 'running',
    projectId: 'proj-a',
    workspacePath: repoA,
    additionalProjects: [
      { projectId: 'proj-b', workspacePath: repoB, worktreePath: null, worktreeBranch: null, access: 'write' },
      { projectId: 'proj-plain', workspacePath: nonGitDir, worktreePath: null, worktreeBranch: null, access: 'write' }
    ]
  })
  h.sessions.set(botParent.id, botParent)

  const info = await h.server.start()
  const cfg = h.server.issueSessionConfig({
    sessionId: botParent.id,
    rootSessionId: botParent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  // 1st worker omitting workspace on writable Git repoA -> defaults to isolated 'worktree'
  const spawn1 = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      item_id: 'item-1',
      title: 'First repoA task',
      prompt: 'Edit repoA.'
    }
  })
  assert.equal(spawn1.status, 200)
  const data1 = JSON.parse(spawn1.body.result.content[0].text)
  assert.equal(data1.ok, true)
  assert.equal(data1.workspace, 'worktree')
  assert.equal(createdWorktrees, 1)

  // 2nd worker on DIFFERENT writable Git repo (proj-b) omitting workspace -> also defaults to isolated 'worktree'
  const spawnOtherRepo = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      item_id: 'item-2',
      title: 'RepoB task',
      prompt: 'Edit repoB.',
      project_id: 'proj-b'
    }
  })
  assert.equal(spawnOtherRepo.status, 200)
  const dataOther = JSON.parse(spawnOtherRepo.body.result.content[0].text)
  assert.equal(dataOther.ok, true)
  assert.equal(dataOther.workspace, 'worktree')
  assert.equal(createdWorktrees, 2)

  // Worker omitting workspace on a non-Git folder falls back gracefully to 'existing'
  const spawnPlain = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      item_id: 'item-3',
      title: 'Plain folder task',
      prompt: 'Edit plain folder.',
      project_id: 'proj-plain'
    }
  })
  assert.equal(spawnPlain.status, 200)
  const dataPlain = JSON.parse(spawnPlain.body.result.content[0].text)
  assert.equal(dataPlain.ok, true)
  assert.equal(dataPlain.workspace, 'existing')
  assert.equal(createdWorktrees, 2)

  // Explicit workspace='existing' on a Git repo still targets the specified checkout directly
  const childOther = h.sessions.get(dataOther.subagent_id)!
  childOther.status = 'idle'
  const spawnExplicitExisting = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: 'subagent_spawn',
    arguments: {
      engine: 'codex',
      item_id: 'item-4',
      title: 'Explicit existing on repoB',
      prompt: 'Direct edit on repoB.',
      project_id: 'proj-b',
      workspace: 'existing'
    }
  })
  assert.equal(spawnExplicitExisting.status, 200)
  const dataExplicitExisting = JSON.parse(spawnExplicitExisting.body.result.content[0].text)
  assert.equal(dataExplicitExisting.ok, true)
  assert.equal(dataExplicitExisting.workspace, 'existing')
  assert.equal(createdWorktrees, 2)
})

test('H5: readOwnerFeedback resolves unambiguous mounted project names to UUID and includes valid mounted projects on rejection', async (t) => {
  const uuidA = '51ed309b-1111-4222-8333-444444444444'
  const uuidB = '89ab1234-5555-4666-8777-888888888888'
  const uuidUnmounted = 'deadbeef-0000-4000-8000-000000000000'
  const projects = [
    { id: uuidA, name: '园区客户端' },
    { id: uuidB, name: 'Billing Service' },
    { id: uuidUnmounted, name: 'Secret Unmounted' }
  ]
  const chat = makeBotSession('bot-learn-uuid', {
    status: 'running',
    projectId: uuidA,
    additionalProjects: [{ projectId: uuidB, workspacePath: null, worktreePath: null, worktreeBranch: null, access: 'write' }],
    messages: [
      { id: 'u1', role: 'user', createdAt: '2026-12-29T00:00:00Z', text: '以后所有接口统一返回标准 JSON 包装', blocks: [] },
      { id: 'a1', role: 'assistant', createdAt: '2026-12-29T00:00:01Z', text: '', blocks: [] }
    ]
  })

  // Resolves unique mounted CJK name -> UUID
  const byNameZh = readOwnerFeedback(
    chat,
    OFFICE_TOOLS.learn,
    {
      target: 'memory',
      project_id: '园区客户端',
      lesson: '所有接口统一返回标准 JSON 包装',
      reason: '以后所有接口统一返回标准 JSON 包装'
    },
    projects
  )
  assert.ok('lesson' in byNameZh)
  assert.equal(byNameZh.projectId, uuidA)

  // Resolves unique mounted name case-insensitively -> UUID
  const byNameCi = readOwnerFeedback(
    chat,
    OFFICE_TOOLS.learn,
    {
      target: 'memory',
      project_id: 'billing service',
      lesson: '所有接口统一返回标准 JSON 包装',
      reason: '以后所有接口统一返回标准 JSON 包装'
    },
    projects
  )
  assert.ok('lesson' in byNameCi)
  assert.equal(byNameCi.projectId, uuidB)

  // Rejects unmounted project name and includes valid mounted [{ id, name }] in error message (without leaking unmounted projects)
  assert.throws(
    () =>
      readOwnerFeedback(
        chat,
        OFFICE_TOOLS.learn,
        {
          target: 'memory',
          project_id: 'Secret Unmounted',
          lesson: '试图写入未挂载项目',
          reason: '以后所有接口统一返回标准 JSON 包装'
        },
        projects
      ),
    (err: unknown) => {
      assert.ok(err instanceof Error)
      assert.ok(err.message.includes(uuidA))
      assert.ok(err.message.includes('园区客户端'))
      assert.ok(err.message.includes(uuidB))
      assert.ok(err.message.includes('Billing Service'))
      assert.ok(!err.message.includes(uuidUnmounted))
      return true
    }
  )

  // End-to-end via SubagentMcpServer tools/call passes listProjects to readOwnerFeedback
  const wsDir = path.join(makeTempDir(t), 'proj-learn')
  mkdirSync(wsDir, { recursive: true })
  const recordedLessons: unknown[] = []
  const h = createMockHarness(t, {
    extraProjects: [
      { id: uuidA, spaceKey: 'personal', name: '园区客户端', folderPath: wsDir, archived: false } as Project
    ]
  })
  // Spy via fresh server sharing harness projects
  const mcpServer = new SubagentMcpServer({
    engine: (h.server as unknown as { engine: SubagentEngineBridge }).engine,
    onOwnerFeedback: async (_spaceKey, _botId, input) => {
      recordedLessons.push(input)
      return { ok: true }
    },
    getSettings: () => ({ ...DEFAULT_APP_SETTINGS, enabledAgents: { ...DEFAULT_APP_SETTINGS.enabledAgents, codex: true } }),
    listProjects: () => h.projects
  })
  t.after(() => mcpServer.stop())
  const mcpChat = makeBotSession('bot-learn-mcp', {
    status: 'running',
    projectId: uuidA,
    workspacePath: wsDir,
    messages: chat.messages
  })
  h.sessions.set(mcpChat.id, mcpChat)
  const info = await mcpServer.start()
  const cfg = mcpServer.issueSessionConfig({
    sessionId: mcpChat.id,
    rootSessionId: mcpChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)
  const callRes = await rpcCall(info.mcpUrl, cfg.token, 'tools/call', {
    name: OFFICE_TOOLS.learn,
    arguments: {
      target: 'memory',
      project_id: '园区客户端',
      lesson: '所有接口统一返回标准 JSON 包装',
      reason: '以后所有接口统一返回标准 JSON 包装'
    }
  })
  assert.equal(callRes.status, 200)
  assert.equal(recordedLessons.length, 1)
  assert.equal((recordedLessons[0] as { projectId?: string }).projectId, uuidA)
})
