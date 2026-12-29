import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
  buildWorkerGuidance,
  conversationGuide,
  INTERMEDIATE_WORKER_DELEGATION_NOTE,
  workerGuide
} from '../src/main/agents/orchestration.js'
import {
  DEFAULT_WORKER_AUTO_RELEASE_MS,
  SUBAGENT_PARENT_REPLY_TAG,
  SubagentMcpServer,
  type SubagentEngineBridge,
  type SubagentMcpServerOptions
} from '../src/main/agents/subagent-mcp-server.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import type { PersonalWorktrees } from '../src/main/worktrees/personal.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'
import { officeToolLabel, officeToolTitleParts } from '../src/main/ui-error.js'
import { getMainLocale, setMainLocale } from '../src/main/i18n.js'
import { BOT_MCP_TOOL_NAMES, isSubagentMcpToolName } from '../src/shared/knowledge-extraction.js'
import type {
  LocalSession,
  PersistedParentQuestion,
  Project,
  ProjectMount,
  SubagentResourceState
} from '../src/shared/types.js'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() >= deadline) break
    await sleep(5)
  }
}

function makeTempDir(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'iipark-subagent-async-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function initGitRepo(dir: string): void {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir, stdio: 'ignore' })
  writeFileSync(path.join(dir, 'README.md'), '# repo\n', 'utf8')
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' })
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' })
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

async function callTool(
  mcpUrl: string,
  token: string,
  name: string,
  args: Record<string, unknown> = {}
): Promise<{ isError: boolean; data: any }> {
  const res = await rpcCall(mcpUrl, token, 'tools/call', { name, arguments: args })
  assert.equal(res.status, 200)
  return {
    isError: Boolean(res.body?.result?.isError),
    data: JSON.parse(res.body.result.content[0].text)
  }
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
      {
        id: `${id}-a1`,
        role: 'assistant',
        createdAt: now,
        text: `completed trace for ${id}`,
        blocks: [{ type: 'text', id: `${id}-t1`, text: `completed trace for ${id}` }]
      }
    ],
    queuedMessages: [],
    ...overrides
  } as LocalSession
}

interface HarnessState {
  sessions: Map<string, LocalSession>
  createdRecords: Array<{
    input: Record<string, unknown>
    extra?: {
      primaryAccess?: ProjectMount['access']
      additionalDirectories?: string[]
      additionalProjects?: ProjectMount[]
    }
  }>
  sentMessages: Array<{ sessionId: string; text: string; automated?: boolean }>
  queuedMessages: Array<{ sessionId: string; text: string; automated?: boolean }>
  releasedWorkerIds: string[]
  releaseWorkerRuntimeCalls: Array<{ subagentId: string; force?: boolean }>
  promotedWorkerIds: string[]
  resourceMetaPatches: Array<{
    subagentId: string
    patch: { resourceState?: SubagentResourceState; autoReleaseAt?: string | null; keepOpen?: boolean }
  }>
  persistedQuestionWrites: Array<{ subagentId: string; question: PersistedParentQuestion | null }>
  approvalResponses: Array<{ sessionId: string; approvalId: string; decision: string }>
  officeCalls: Array<{ tool: string; sessionId: string; args?: Record<string, unknown> }>
  mirrorEvents: Array<{ childId: string; reason?: string; statusOverride?: string; messageOverride?: string | null }>
}

function createSharedState(): HarnessState {
  return {
    sessions: new Map(),
    createdRecords: [],
    sentMessages: [],
    queuedMessages: [],
    releasedWorkerIds: [],
    releaseWorkerRuntimeCalls: [],
    promotedWorkerIds: [],
    resourceMetaPatches: [],
    persistedQuestionWrites: [],
    approvalResponses: [],
    officeCalls: [],
    mirrorEvents: []
  }
}

function createServer(
  t: { after: (fn: () => void) => void },
  state: HarnessState,
  options?: {
    projects?: Project[]
    personalWorktrees?: PersonalWorktrees | null
    workerAutoReleaseMs?: number
    botClosureCoalesceMs?: number
    allowCoordinatorApproveOnce?: boolean
    sendMessageOverride?: SubagentEngineBridge['sendMessage']
    enqueueMessageOverride?: SubagentEngineBridge['enqueueMessage']
    releaseWorkerRuntimeOverride?: SubagentEngineBridge['releaseWorkerRuntime']
    setPendingParentQuestionOverride?: SubagentEngineBridge['setPendingParentQuestion']
    updateSubagentResourceMetaOverride?: SubagentEngineBridge['updateSubagentResourceMeta']
    supportsReadOnlyAdditionalDirectories?: SubagentEngineBridge['supportsReadOnlyAdditionalDirectories']
    onReadTopicMemory?: SubagentMcpServerOptions['onReadTopicMemory']
  }
) {
  const projects = options?.projects ?? []
  const engine: SubagentEngineBridge = {
    getSession: async (id) => state.sessions.get(id) ?? null,
    getEmployeeWorkerCatalogs: async () => [],
    resolveWorkItem: (_sessionId, itemId) => itemId,
    linkWorkItem: async () => {},
    employeeItem: async () => ({ ok: true }),
    employeeHistory: () => ({ ok: true, items: [] }),
    markWorkerReportDelivered: async (childId, _parentId, _reportedAt) => {
      const child = state.sessions.get(childId)
      if (child?.subagentReportDone) {
        child.subagentReportDone = { ...child.subagentReportDone, deliveredAt: new Date().toISOString() }
      }
    },
    listSubagentSessions: async (parentId) =>
      Array.from(state.sessions.values()).filter(
        (s) => s.sessionRole === 'subagent' && s.subagentMeta?.parentSessionId === parentId
      ),
    listBotSessionsSync: (spaceKey) =>
      Array.from(state.sessions.values()).filter((s) => {
        if (s.spaceKey !== spaceKey) return false
        if (s.employeeChatBotId) return true
        if (s.sessionRole === 'subagent' && s.subagentMeta?.parentSessionId) {
          return Boolean(state.sessions.get(s.subagentMeta.parentSessionId)?.employeeChatBotId)
        }
        return false
      }),
    createSession: async (input, personalWorktree, _peerTask, extra) => {
      state.createdRecords.push({ input: input as unknown as Record<string, unknown>, extra })
      const id = `child-${state.createdRecords.length}`
      const now = new Date().toISOString()
      const child: LocalSession = {
        id,
        spaceKey: input.spaceKey ?? 'personal',
        title: input.title ?? id,
        titleSource: input.titleSource ?? 'default',
        agentType: input.agentType ?? 'codex',
        modelId: input.modelId ?? 'gpt-5',
        reasoningEffort: input.reasoningEffort ?? null,
        serviceTier: input.serviceTier ?? 'default',
        permissionMode: input.permissionMode ?? 'full_auto',
        projectId: input.projectId ?? null,
        primaryAccess: extra?.primaryAccess,
        additionalDirectories: extra?.additionalDirectories,
        additionalProjects: extra?.additionalProjects,
        workspacePath: input.workspacePath ?? null,
        worktreePath: input.worktreePath ?? null,
        worktreeBranch: input.worktreeBranch ?? null,
        personalWorktree,
        sessionRole: 'subagent',
        subagentMeta: {
          parentSessionId: input.subagentMeta!.parentSessionId,
          parentMessageId: input.subagentMeta?.parentMessageId ?? null,
          subagentId: id,
          assignmentTitle: input.title,
          depth: input.subagentMeta!.depth,
          role: input.subagentMeta?.role ?? null,
          isolation: input.subagentMeta!.isolation,
          resourceState: input.subagentMeta?.resourceState,
          keepOpen: input.subagentMeta?.keepOpen
        },
        status: 'running',
        createdAt: now,
        updatedAt: now,
        messages: [],
        queuedMessages: []
      } as unknown as LocalSession
      state.sessions.set(id, child)
      return child
    },
    updateSession: async (id, patch) => {
      const existing = state.sessions.get(id)
      if (!existing) return null
      Object.assign(existing, patch)
      return existing
    },
    sendMessage: async (sessionId, input) => {
      if (options?.sendMessageOverride) {
        return options.sendMessageOverride(sessionId, input)
      }
      state.sentMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true }
    },
    enqueueMessage: async (sessionId, input) => {
      if (options?.enqueueMessageOverride) {
        return options.enqueueMessageOverride(sessionId, input)
      }
      state.queuedMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true, queuedMessages: [] }
    },
    abortTurn: async (sessionId) => {
      const sess = state.sessions.get(sessionId)
      if (sess) {
        sess.status = 'idle'
        sess.interrupted = true
      }
      return { ok: true }
    },
    respondApproval: async (sessionId, approvalId, decision) => {
      state.approvalResponses.push({ sessionId, approvalId, decision })
      return { ok: true }
    },
    promoteSubagentSession: async (childId) => {
      const child = state.sessions.get(childId)
      if (!child) return null
      state.promotedWorkerIds.push(childId)
      child.sessionRole = undefined
      child.subagentMeta = undefined
      return child
    },
    getModelCatalog: async () =>
      ({
        codex: {
          agentType: 'codex',
          defaultModelId: 'gpt-5',
          models: [{ id: 'gpt-5', displayName: 'GPT-5', isDefault: true, efforts: ['low', 'medium', 'high'] }],
          fetchedAt: new Date().toISOString()
        },
        claude: {
          agentType: 'claude',
          defaultModelId: 'claude-sonnet-4',
          models: [{ id: 'claude-sonnet-4', displayName: 'Claude Sonnet 4', isDefault: true, efforts: ['low', 'medium', 'high'] }],
          fetchedAt: new Date().toISOString()
        }
      }) as any,
    getActiveAssistantMessageId: () => 'assistant-msg-1',
    mirrorSubagentState: () => {},
    mirrorChildSessionToParent: (childId, reason, extra) => {
      state.mirrorEvents.push({
        childId,
        reason,
        statusOverride: extra?.statusOverride,
        ...(extra && 'messageOverride' in extra ? { messageOverride: extra.messageOverride } : {})
      })
    },
    ...(options?.supportsReadOnlyAdditionalDirectories
      ? { supportsReadOnlyAdditionalDirectories: options.supportsReadOnlyAdditionalDirectories }
      : {}),
    setPendingParentQuestion: async (subagentId, question) => {
      if (options?.setPendingParentQuestionOverride) {
        await options.setPendingParentQuestionOverride(subagentId, question)
      }
      state.persistedQuestionWrites.push({ subagentId, question })
      const child = state.sessions.get(subagentId)
      if (child?.subagentMeta) {
        child.subagentMeta = { ...child.subagentMeta, pendingParentQuestion: question }
      }
    },
    listPendingParentQuestions: async (spaceKey) => {
      const out: PersistedParentQuestion[] = []
      for (const s of state.sessions.values()) {
        if (s.spaceKey !== spaceKey) continue
        const q = s.subagentMeta?.pendingParentQuestion
        if (q && !q.answeredAt) out.push(q)
      }
      return out
    },
    releaseWorkerRuntime: async (subagentId, opts) => {
      state.releaseWorkerRuntimeCalls.push({ subagentId, force: opts?.force })
      if (options?.releaseWorkerRuntimeOverride) {
        const res = await options.releaseWorkerRuntimeOverride(subagentId, opts)
        if (res === false) return false
      }
      state.releasedWorkerIds.push(subagentId)
      const child = state.sessions.get(subagentId)
      if (child?.subagentMeta) {
        child.subagentMeta = {
          ...child.subagentMeta,
          resourceState: 'released',
          autoReleaseAt: undefined,
          ...(opts?.force ? { keepOpen: false } : {})
        }
      }
      return true
    },
    updateSubagentResourceMeta: async (subagentId, patch) => {
      if (options?.updateSubagentResourceMetaOverride) {
        await options.updateSubagentResourceMetaOverride(subagentId, patch)
      }
      state.resourceMetaPatches.push({ subagentId, patch })
      const child = state.sessions.get(subagentId)
      if (child?.subagentMeta) {
        child.subagentMeta = {
          ...child.subagentMeta,
          ...(patch.resourceState !== undefined ? { resourceState: patch.resourceState } : {}),
          ...(patch.autoReleaseAt !== undefined
            ? { autoReleaseAt: patch.autoReleaseAt ?? undefined }
            : {}),
          ...(patch.keepOpen !== undefined ? { keepOpen: patch.keepOpen } : {})
        }
      }
    },
    employeeWatchPr: async (sessionId, args) => {
      state.officeCalls.push({ tool: OFFICE_TOOLS.watchPr, sessionId, args })
      return { ok: true, watches: [], action: args.action }
    },
    employeeLookAround: async (sessionId, args) => {
      state.officeCalls.push({ tool: OFFICE_TOOLS.lookAround, sessionId, args })
      return { ok: true, enabled: true, action: args.action }
    },
    employeeColleagues: async (sessionId) => {
      state.officeCalls.push({ tool: OFFICE_TOOLS.colleagues, sessionId })
      return {
        ok: true,
        colleagues: [{ bot_id: 'bot-2', name: 'Alex', title: 'QA Lead', purpose: 'Testing & release' }]
      }
    }
  }

  const server = new SubagentMcpServer({
    engine,
    onReadTopicMemory: options?.onReadTopicMemory,
    personalWorktrees: options?.personalWorktrees ?? null,
    getSettings: () => ({
      ...DEFAULT_APP_SETTINGS,
      enabledAgents: { ...DEFAULT_APP_SETTINGS.enabledAgents, codex: true, claude: true },
      ...(options?.allowCoordinatorApproveOnce ? { subagentAllowCoordinatorApproveOnce: true } : {})
    }),
    listProjects: () => projects,
    botClosureCoalesceMs: options?.botClosureCoalesceMs ?? 20,
    workerAutoReleaseMs: options?.workerAutoReleaseMs ?? DEFAULT_WORKER_AUTO_RELEASE_MS
  })

  t.after(() => server.stop())
  return { server, engine }
}

test('P0-1: Bot default worktree spawn preserves additionalProjects & additionalDirectories (and falls back cleanly without worktrees)', async (t) => {
  const tmp = makeTempDir(t)
  const repoA = path.join(tmp, 'repo-a')
  const repoB = path.join(tmp, 'repo-b')
  const repoC = path.join(tmp, 'repo-c')
  const extraDir = path.join(tmp, 'extra-shared')
  initGitRepo(repoA)
  initGitRepo(repoB)
  initGitRepo(repoC)
  mkdirSync(extraDir, { recursive: true })

  let worktreeCount = 0
  const fakeWorktrees = {
    create: async (sourcePath: string) => {
      worktreeCount += 1
      const wtDir = path.join(tmp, `wt-${worktreeCount}`)
      mkdirSync(wtDir, { recursive: true })
      return {
        root: wtDir,
        workspacePath: wtDir,
        sourcePath,
        branch: `iipark/wt-${worktreeCount}`,
        baseRef: 'HEAD'
      }
    },
    compare: async () => ({ paths: [], dirty: [], excluded: [], revision: '1' }),
    finish: async () => {}
  } as unknown as PersonalWorktrees

  const projects: Project[] = [
    { id: 'proj-a', spaceKey: 'personal', name: 'Repo A', folderPath: repoA, archived: false } as Project,
    { id: 'proj-b', spaceKey: 'personal', name: 'Repo B', folderPath: repoB, archived: false } as Project,
    { id: 'proj-c', spaceKey: 'personal', name: 'Repo C', folderPath: repoC, archived: false } as Project
  ]

  const state = createSharedState()
  const { server } = createServer(t, state, { projects, personalWorktrees: fakeWorktrees })
  const botChat = makeBotSession('bot-chat-mounts', {
    status: 'running',
    projectId: 'proj-a',
    primaryAccess: 'write',
    workspacePath: repoA,
    additionalDirectories: [extraDir, repoA],
    additionalProjects: [
      { projectId: 'proj-a', workspacePath: repoA, worktreePath: null, worktreeBranch: null, access: 'write' },
      { projectId: 'proj-b', workspacePath: repoB, worktreePath: null, worktreeBranch: null, access: 'write' },
      { projectId: 'proj-c', workspacePath: repoC, worktreePath: null, worktreeBranch: null, access: 'read' }
    ]
  })
  state.sessions.set(botChat.id, botChat)

  const info = await server.start()
  const cfg = server.issueSessionConfig({
    sessionId: botChat.id,
    rootSessionId: botChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })
  assert.ok(cfg)

  // Default Bot spawn on writable Git repo -> 'worktree' AND inherits non-overlapping additionalProjects/additionalDirectories
  const res1 = await callTool(info.mcpUrl, cfg.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-1',
    title: 'Implement feature',
    prompt: 'Implement feature in repoA with context from repoB/repoC.'
  })
  assert.equal(res1.isError, false, JSON.stringify(res1.data))
  assert.equal(res1.data.workspace, 'worktree')
  assert.equal(worktreeCount, 1)

  const rec1 = state.createdRecords[0]!
  assert.deepEqual(
    rec1.extra?.additionalProjects?.map((m) => ({ projectId: m.projectId, access: m.access })),
    [
      { projectId: 'proj-b', access: 'write' },
      { projectId: 'proj-c', access: 'read' }
    ],
    'worktree default spawn must preserve non-overlapping additionalProjects and their exact access levels'
  )
  assert.deepEqual(
    rec1.extra?.additionalDirectories,
    [extraDir],
    'worktree default spawn must preserve non-overlapping additionalDirectories'
  )

  // Explicit cross-repo target (project_id: 'proj-b') still defaults to 'worktree' without leaking unrelated mounts
  const res2 = await callTool(info.mcpUrl, cfg.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-2',
    title: 'Fix repoB',
    prompt: 'Fix bug in repoB.',
    project_id: 'proj-b'
  })
  assert.equal(res2.isError, false, JSON.stringify(res2.data))
  assert.equal(res2.data.workspace, 'worktree')
  assert.equal(worktreeCount, 2)
  assert.equal(state.createdRecords[1]!.extra?.additionalProjects, undefined)

  // Fallback when personalWorktrees is unavailable -> resolves to 'existing' AND still preserves additionalProjects/Directories!
  const stateNoWt = createSharedState()
  const { server: serverNoWt } = createServer(t, stateNoWt, { projects, personalWorktrees: null })
  stateNoWt.sessions.set(botChat.id, structuredClone(botChat))
  const infoNoWt = await serverNoWt.start()
  const cfgNoWt = serverNoWt.issueSessionConfig({
    sessionId: botChat.id,
    rootSessionId: botChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!

  const resFallback = await callTool(infoNoWt.mcpUrl, cfgNoWt.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-3',
    title: 'Fallback spawn',
    prompt: 'Work without worktree support.'
  })
  assert.equal(resFallback.isError, false, JSON.stringify(resFallback.data))
  assert.equal(resFallback.data.workspace, 'existing')
  assert.deepEqual(
    stateNoWt.createdRecords[0]!.extra?.additionalProjects?.map((m) => m.projectId),
    ['proj-b', 'proj-c'],
    'fallback existing spawn must still inherit additionalProjects'
  )
  assert.deepEqual(stateNoWt.createdRecords[0]!.extra?.additionalDirectories, [extraDir])

  // Read-only primary mount omitting workspace stays 'shared' (never attempts writable worktree)
  const roBotChat = makeBotSession('bot-ro', {
    status: 'running',
    projectId: 'proj-c',
    primaryAccess: 'read',
    workspacePath: repoC,
    additionalProjects: [{ projectId: 'proj-b', workspacePath: repoB, worktreePath: null, worktreeBranch: null, access: 'read' }]
  })
  state.sessions.set(roBotChat.id, roBotChat)
  const roCfg = server.issueSessionConfig({
    sessionId: roBotChat.id,
    rootSessionId: roBotChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const resRo = await callTool(info.mcpUrl, roCfg.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-4',
    title: 'Read-only audit',
    prompt: 'Audit repoC.'
  })
  assert.equal(resRo.isError, false, JSON.stringify(resRo.data))
  assert.equal(resRo.data.workspace, 'shared')
  assert.equal(worktreeCount, 2)
  assert.deepEqual(
    state.createdRecords[2]!.extra?.additionalProjects?.map((m) => ({ projectId: m.projectId, access: m.access })),
    [{ projectId: 'proj-b', access: 'read' }]
  )
})

test('P0-3: Cross-chat Bot worker ownership symmetry across status, read, wait, reply, approvals, keep_open, release, and stop (with strict cross-bot & non-bot isolation)', async (t) => {
  const state = createSharedState()
  const { server } = createServer(t, state, { allowCoordinatorApproveOnce: true })

  const chatA = makeBotSession('bot1-chat-a', { status: 'running', employeeChatBotId: 'bot-1' })
  const chatB = makeBotSession('bot1-chat-b', { status: 'running', employeeChatBotId: 'bot-1' })
  const otherBotChat = makeBotSession('bot2-chat', { status: 'running', employeeChatBotId: 'bot-2' })
  const otherSpaceChat = makeBotSession('bot1-ent-chat', {
    status: 'running',
    spaceKey: 'enterprise',
    employeeChatBotId: 'bot-1'
  })
  const nonBotA = makeBotSession('plain-a', { status: 'running', employeeChatBotId: undefined })
  const nonBotB = makeBotSession('plain-b', { status: 'running', employeeChatBotId: undefined })

  const workerFromA = makeChildSession('w-from-a', chatA.id, {
    status: 'waiting_approval',
    messages: [
      { id: 'u1', role: 'user', createdAt: '2026-12-29T00:00:00Z', text: 'run test', blocks: [] },
      {
        id: 'a1',
        role: 'assistant',
        createdAt: '2026-12-29T00:00:01Z',
        text: 'Need approval',
        blocks: [
          {
            type: 'approval',
            id: 'blk-appr-1',
            approvalId: 'appr-1',
            title: 'Run npm test',
            summary: 'Run unit tests',
            command: 'npm test',
            status: 'pending',
            options: [{ optionId: 'allow_once', label: 'Allow once', kind: 'allow_once' }]
          }
        ]
      }
    ]
  })
  const nonBotChild = makeChildSession('plain-child', nonBotA.id, { status: 'idle' })

  for (const s of [chatA, chatB, otherBotChat, otherSpaceChat, nonBotA, nonBotB, workerFromA, nonBotChild]) {
    state.sessions.set(s.id, s)
  }

  const info = await server.start()
  const cfgChatB = server.issueSessionConfig({
    sessionId: chatB.id,
    rootSessionId: chatB.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const cfgOtherBot = server.issueSessionConfig({
    sessionId: otherBotChat.id,
    rootSessionId: otherBotChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const cfgOtherSpace = server.issueSessionConfig({
    sessionId: otherSpaceChat.id,
    rootSessionId: otherSpaceChat.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const cfgNonBotB = server.issueSessionConfig({
    sessionId: nonBotB.id,
    rootSessionId: nonBotB.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const cfgWorker = server.issueSessionConfig({
    sessionId: workerFromA.id,
    rootSessionId: chatA.id,
    depth: 1,
    maxDepth: 2,
    ancestorIds: [chatA.id]
  })!

  // Chat B of bot-1 can inspect status and read transcript of worker owned by Chat A
  const statusRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_status', { subagent_id: workerFromA.id })
  assert.equal(statusRes.isError, false, JSON.stringify(statusRes.data))
  assert.equal(statusRes.data.subagent_id, workerFromA.id)
  assert.equal(statusRes.data.status, 'waiting_approval')

  const readRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_read', { subagent_id: workerFromA.id })
  assert.equal(readRes.isError, false, JSON.stringify(readRes.data))
  assert.equal(readRes.data.subagent_id, workerFromA.id)
  assert.ok(readRes.data.entries.length > 0)

  // Chat B can approve-once / deny approval on worker from Chat A
  const approveRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_approve_once', {
    subagent_id: workerFromA.id,
    approval_id: 'appr-1'
  })
  assert.equal(approveRes.isError, false, JSON.stringify(approveRes.data))
  assert.equal(state.approvalResponses.length, 1)
  assert.equal(state.approvalResponses[0]!.decision, 'allow_once')

  // Clear approval block and ask a parent question from workerFromA; Chat B answers via subagent_reply!
  workerFromA.messages[1]!.blocks = [{ type: 'text', id: 't2', text: 'Proceeding' }]
  workerFromA.status = 'running'
  const askRes = await callTool(info.mcpUrl, cfgWorker.token, 'subagent_ask_parent', {
    question: 'Should we bump minor version?'
  })
  assert.equal(askRes.isError, false)
  const qId = askRes.data.question_id as string

  // Cross-bot cannot answer Chat A's worker question
  const crossBotReply = await callTool(info.mcpUrl, cfgOtherBot.token, 'subagent_reply', {
    question_id: qId,
    answer: 'Hijack'
  })
  assert.equal(crossBotReply.isError, true)
  assert.equal(crossBotReply.data.code, 'forbidden')

  // Same Bot (Chat B) CAN answer Chat A's worker question!
  const chatBReply = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_reply', {
    question_id: qId,
    answer: 'Yes, bump minor.'
  })
  assert.equal(chatBReply.isError, false, JSON.stringify(chatBReply.data))
  assert.equal(chatBReply.data.delivered, true)

  // Cross-chat subagent_wait wakes cleanly when workerFromA settles
  const waitPromise = callTool(info.mcpUrl, cfgChatB.token, 'subagent_wait', {
    subagent_ids: [workerFromA.id],
    mode: 'all',
    timeout_ms: 5_000
  })
  await sleep(15)
  workerFromA.status = 'idle'
  workerFromA.subagentReportDone = {
    outcome: 'succeeded',
    summary: 'All tests pass',
    filesModified: [],
    reportedAt: '2026-12-29T00:05:00Z'
  }
  server.notifyChildLifecycle(chatA.id, workerFromA.id, 'turn_completed')
  const waitRes = await waitPromise
  assert.equal(waitRes.isError, false)
  assert.equal(waitRes.data.reason, 'all_settled')

  // Chat B can call keep_open, release, and stop on workerFromA
  const keepRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_keep_open', { subagent_id: workerFromA.id })
  assert.equal(keepRes.isError, false)
  assert.equal(keepRes.data.resource_state, 'retained')

  const relRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_release', { subagent_id: workerFromA.id })
  assert.equal(relRes.isError, false)
  assert.equal(relRes.data.resource_state, 'released')

  const stopRes = await callTool(info.mcpUrl, cfgChatB.token, 'subagent_stop', { subagent_id: workerFromA.id })
  assert.equal(stopRes.isError, false)

  // Strict negative checks: different bot, different space, and non-bot root sessions are DENIED
  for (const [label, token, targetId] of [
    ['different bot', cfgOtherBot.token, workerFromA.id],
    ['different space', cfgOtherSpace.token, workerFromA.id],
    ['non-bot sibling root', cfgNonBotB.token, nonBotChild.id]
  ] as const) {
    const deniedStatus = await callTool(info.mcpUrl, token, 'subagent_status', { subagent_id: targetId })
    assert.equal(deniedStatus.isError, true, `${label} must not access status`)
    assert.equal(deniedStatus.data.code, 'not_found')

    const deniedRead = await callTool(info.mcpUrl, token, 'subagent_read', { subagent_id: targetId })
    assert.equal(deniedRead.isError, true, `${label} must not access read`)
    assert.equal(deniedRead.data.code, 'not_found')
  }
})

test('Item 2: Non-blocking persistent subagent_ask_parent survives worker turn end, app restart, and wakes worker asynchronously via subagent_reply', async (t) => {
  const state = createSharedState()
  const { server: server1 } = createServer(t, state, { workerAutoReleaseMs: 50 })

  const parent = makeBotSession('bot-ask', { status: 'idle' })
  const worker = makeChildSession('w-ask', parent.id, { status: 'running' })
  state.sessions.set(parent.id, parent)
  state.sessions.set(worker.id, worker)

  const info1 = await server1.start()
  const workerCfg1 = server1.issueSessionConfig({
    sessionId: worker.id,
    rootSessionId: parent.id,
    depth: 1,
    maxDepth: 2,
    ancestorIds: [parent.id]
  })!
  const parentCfg1 = server1.issueSessionConfig({
    sessionId: parent.id,
    rootSessionId: parent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!

  await server1.notifyParentTurnCompleted(parent.id, [worker], true)

  // 1. Worker asks parent in default async mode -> returns immediately!
  const askRes = await callTool(info1.mcpUrl, workerCfg1.token, 'subagent_ask_parent', {
    question: 'Should we keep backwards-compat REST v1?',
    options: ['Keep v1', 'Remove v1']
  })
  assert.equal(askRes.isError, false, JSON.stringify(askRes.data))
  assert.equal(askRes.data.ok, true)
  assert.equal(askRes.data.status, 'pending')
  assert.equal(askRes.data.mode, 'async')
  assert.match(askRes.data.message, /End your turn now/i)
  const questionId = askRes.data.question_id as string
  assert.ok(questionId)

  // Persisted to subagentMeta.pendingParentQuestion
  assert.equal(worker.subagentMeta?.pendingParentQuestion?.questionId, questionId)
  await waitFor(() => state.sentMessages.some((m) => m.sessionId === parent.id))

  // Parent was woken with the question
  const wakes = state.sentMessages.filter((m) => m.sessionId === parent.id)
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.text, new RegExp(`question_id=${questionId}`))

  // 2. Worker ends its turn WITHOUT calling subagent_report_done -> NOT marked errored, NOT auto-released!
  worker.status = 'idle'
  server1.notifyChildLifecycle(parent.id, worker.id, 'turn_completed')
  await sleep(80) // > workerAutoReleaseMs (50ms)

  assert.equal(state.releasedWorkerIds.length, 0, 'worker waiting on parent question must NOT auto-release')
  assert.equal(
    state.sentMessages.filter((m) => m.sessionId === parent.id).length,
    1,
    'ending turn with open pendingParentQuestion must NOT trigger an errored settlement wake'
  )
  assert.equal(worker.subagentMeta?.pendingParentQuestion?.questionId, questionId)

  // subagent_status & subagent_list report waiting_parent + pending_question
  const runningParent = state.sessions.get(parent.id)!
  runningParent.status = 'running'
  const statusBeforeRestart = await callTool(info1.mcpUrl, parentCfg1.token, 'subagent_status', {
    subagent_id: worker.id
  })
  assert.equal(statusBeforeRestart.data.status, 'waiting_parent')
  assert.equal(statusBeforeRestart.data.pending_question?.question_id, questionId)
  assert.equal(statusBeforeRestart.data.pending_parent_question?.question_id, questionId)

  // 3. Simulate full app restart: stop server1, spin up brand-new server2 with only persisted session state!
  await server1.stop()
  assert.equal(
    worker.subagentMeta?.pendingParentQuestion?.questionId,
    questionId,
    'server.stop() must NOT erase persisted pendingParentQuestion'
  )

  const { server: server2 } = createServer(t, state, { workerAutoReleaseMs: 50 })
  const info2 = await server2.start()
  const parentCfg2 = server2.issueSessionConfig({
    sessionId: parent.id,
    rootSessionId: parent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!

  // After restart, subagent_list and subagent_status hydrate persisted pending_question automatically
  const listAfterRestart = await callTool(info2.mcpUrl, parentCfg2.token, 'subagent_list', {})
  assert.equal(listAfterRestart.isError, false)
  const listedWorker = listAfterRestart.data.subagents.find((s: any) => s.subagent_id === worker.id)
  assert.ok(listedWorker)
  assert.equal(listedWorker.status, 'waiting_parent')
  assert.equal(listedWorker.pending_question?.question_id, questionId)

  // Parent answers after restart via subagent_reply -> clears persistence & wakes worker asynchronously!
  const replyRes = await callTool(info2.mcpUrl, parentCfg2.token, 'subagent_reply', {
    question_id: questionId,
    answer: 'Keep v1 for one more quarter.'
  })
  assert.equal(replyRes.isError, false, JSON.stringify(replyRes.data))
  assert.equal(replyRes.data.ok, true)
  assert.equal(replyRes.data.delivered, true)
  assert.equal(replyRes.data.mode, 'async')
  assert.equal(replyRes.data.delivery, 'sent')

  assert.equal(worker.subagentMeta?.pendingParentQuestion, null, 'persisted pending question must be cleared on reply')
  const workerWakes = state.sentMessages.filter((m) => m.sessionId === worker.id)
  assert.equal(workerWakes.length, 1)
  assert.equal(workerWakes[0]!.automated, true)
  assert.match(
    workerWakes[0]!.text,
    new RegExp(`<${SUBAGENT_PARENT_REPLY_TAG} question_id="${questionId}">\\nKeep v1 for one more quarter\\.\\n</${SUBAGENT_PARENT_REPLY_TAG}>`)
  )

  // Duplicate reply fails cleanly (strict first-answer-wins)
  const dupReply = await callTool(info2.mcpUrl, parentCfg2.token, 'subagent_reply', {
    question_id: questionId,
    answer: 'Duplicate'
  })
  assert.equal(dupReply.isError, true)
  assert.equal(dupReply.data.code, 'question_not_found')
})

test('Item 2: subagent_reply falls back to enqueueMessage when worker is still busy, and wait=true retains legacy blocking mode', async (t) => {
  // (A) Busy worker enqueue fallback
  const stateBusy = createSharedState()
  const { server: busyServer } = createServer(t, stateBusy, {
    sendMessageOverride: async (sessionId, input) => {
      if (sessionId === 'w-busy') return { ok: false, error: 'session busy' }
      stateBusy.sentMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true }
    }
  })
  const pBusy = makeBotSession('bot-busy', { status: 'running' })
  const wBusy = makeChildSession('w-busy', pBusy.id, { status: 'running' })
  stateBusy.sessions.set(pBusy.id, pBusy)
  stateBusy.sessions.set(wBusy.id, wBusy)
  const infoBusy = await busyServer.start()
  const pBusyCfg = busyServer.issueSessionConfig({ sessionId: pBusy.id, rootSessionId: pBusy.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const wBusyCfg = busyServer.issueSessionConfig({ sessionId: wBusy.id, rootSessionId: pBusy.id, depth: 1, maxDepth: 2, ancestorIds: [pBusy.id] })!

  const askBusy = await callTool(infoBusy.mcpUrl, wBusyCfg.token, 'subagent_ask_parent', { question: 'Busy check?' })
  const replyBusy = await callTool(infoBusy.mcpUrl, pBusyCfg.token, 'subagent_reply', {
    question_id: askBusy.data.question_id,
    answer: 'Queued answer'
  })
  assert.equal(replyBusy.isError, false)
  assert.equal(replyBusy.data.delivery, 'queued')
  assert.equal(stateBusy.queuedMessages.length, 1)
  assert.match(stateBusy.queuedMessages[0]!.text, /Queued answer/)

  // (B) Legacy blocking mode (wait: true) resolves directly without extra sendMessage
  const stateBlock = createSharedState()
  const { server: blockServer } = createServer(t, stateBlock)
  const pBlock = makeBotSession('bot-block', { status: 'running' })
  const wBlock = makeChildSession('w-block', pBlock.id, { status: 'running' })
  stateBlock.sessions.set(pBlock.id, pBlock)
  stateBlock.sessions.set(wBlock.id, wBlock)
  const infoBlock = await blockServer.start()
  const pBlockCfg = blockServer.issueSessionConfig({ sessionId: pBlock.id, rootSessionId: pBlock.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const wBlockCfg = blockServer.issueSessionConfig({ sessionId: wBlock.id, rootSessionId: pBlock.id, depth: 1, maxDepth: 2, ancestorIds: [pBlock.id] })!

  const blockingPromise = callTool(infoBlock.mcpUrl, wBlockCfg.token, 'subagent_ask_parent', {
    question: 'Sync answer please',
    wait: true,
    timeout_ms: 5_000
  })
  await waitFor(() => Boolean(wBlock.subagentMeta?.pendingParentQuestion?.questionId))
  const qId = wBlock.subagentMeta?.pendingParentQuestion?.questionId
  assert.ok(qId)
  const blockReply = await callTool(infoBlock.mcpUrl, pBlockCfg.token, 'subagent_reply', {
    question_id: qId,
    answer: 'Direct sync answer'
  })
  assert.equal(blockReply.isError, false)
  assert.equal(blockReply.data.mode, 'blocking')
  const blockingResult = await blockingPromise
  assert.equal(blockingResult.isError, false)
  assert.equal(blockingResult.data.answered, true)
  assert.equal(blockingResult.data.answer, 'Direct sync answer')
  assert.equal(
    stateBlock.sentMessages.filter((m) => m.sessionId === wBlock.id).length,
    0,
    'blocking wait:true reply must resolve in-flight call directly without double-waking worker'
  )
})

test('Item 3: Worker auto-release, subagent_read preservation, subagent_send cancel/reopen, subagent_keep_open, and subagent_release', async (t) => {
  assert.equal(DEFAULT_WORKER_AUTO_RELEASE_MS, 120_000)
  assert.equal(isSubagentMcpToolName('subagent_release'), true)
  assert.ok(BOT_MCP_TOOL_NAMES.includes('subagent_release'))

  const state = createSharedState()
  const { server } = createServer(t, state, { workerAutoReleaseMs: 300 })

  const botParent = makeBotSession('bot-rel', { status: 'running' })
  const w1 = makeChildSession('w-rel-1', botParent.id, { status: 'running' })
  const w2 = makeChildSession('w-rel-2', botParent.id, { status: 'running' })
  const w3 = makeChildSession('w-rel-3', botParent.id, { status: 'running' })
  for (const s of [botParent, w1, w2, w3]) state.sessions.set(s.id, s)

  const info = await server.start()
  const botCfg = server.issueSessionConfig({
    sessionId: botParent.id,
    rootSessionId: botParent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!

  // 1. w1 settles cleanly -> becomes reclaimable with auto_release_at, then auto-releases after 120ms!
  w1.status = 'idle'
  w1.subagentReportDone = {
    outcome: 'succeeded',
    summary: 'w1 completed',
    filesModified: [],
    reportedAt: '2026-12-29T00:00:10Z'
  }
  server.notifyChildLifecycle(botParent.id, w1.id, 'turn_completed')
  await waitFor(() => w1.subagentMeta?.resourceState === 'reclaimable')

  const w1Reclaimable = await callTool(info.mcpUrl, botCfg.token, 'subagent_status', { subagent_id: w1.id })
  assert.equal(w1Reclaimable.data.resource_state, 'reclaimable')
  assert.ok(typeof w1Reclaimable.data.auto_release_at === 'string' && w1Reclaimable.data.auto_release_at.length > 0)

  await waitFor(() => state.releasedWorkerIds.includes(w1.id))
  assert.deepEqual(state.releasedWorkerIds, [w1.id])
  const w1Released = await callTool(info.mcpUrl, botCfg.token, 'subagent_status', { subagent_id: w1.id })
  assert.equal(w1Released.data.resource_state, 'released')
  assert.equal(w1Released.data.auto_release_at, null)

  // Transcript stays readable via subagent_read after auto-release!
  const readAfterRelease = await callTool(info.mcpUrl, botCfg.token, 'subagent_read', { subagent_id: w1.id })
  assert.equal(readAfterRelease.isError, false)
  assert.ok(readAfterRelease.data.entries.some((e: any) => String(e.text ?? '').includes('completed trace for w-rel-1')))

  // subagent_send reopens released w1 and resets resource_state to 'active'
  const sendReopen = await callTool(info.mcpUrl, botCfg.token, 'subagent_send', {
    subagent_id: w1.id,
    message: 'Follow-up after release'
  })
  assert.equal(sendReopen.isError, false, JSON.stringify(sendReopen.data))
  assert.equal(sendReopen.data.resource_state, 'active')
  const w1Reopened = await callTool(info.mcpUrl, botCfg.token, 'subagent_status', { subagent_id: w1.id })
  assert.equal(w1Reopened.data.resource_state, 'active')
  assert.equal(w1Reopened.data.auto_release_at, null)

  // 2. w2 settles, then subagent_send arrives BEFORE 120ms timer -> cancels auto-release!
  w2.status = 'idle'
  w2.subagentReportDone = {
    outcome: 'succeeded',
    summary: 'w2 completed',
    filesModified: [],
    reportedAt: '2026-12-29T00:00:20Z'
  }
  server.notifyChildLifecycle(botParent.id, w2.id, 'turn_completed')
  await waitFor(() => w2.subagentMeta?.resourceState === 'reclaimable')
  w2.status = 'running' // simulate sendMessage resuming w2
  const sendCancel = await callTool(info.mcpUrl, botCfg.token, 'subagent_send', {
    subagent_id: w2.id,
    message: 'Quick follow-up before release'
  })
  assert.equal(sendCancel.isError, false)
  await sleep(380)
  assert.equal(state.releasedWorkerIds.includes(w2.id), false, 'subagent_send must cancel pending auto-release')

  // subagent_release refuses while w2 is actively running!
  const refuseRelease = await callTool(info.mcpUrl, botCfg.token, 'subagent_release', { subagent_id: w2.id })
  assert.equal(refuseRelease.isError, true)
  assert.equal(refuseRelease.data.code, 'worker_active')

  // 3. w3 calls subagent_keep_open -> retained in place (no promotion!), prevents auto-release;
  //    then subagent_release releases immediately, clears keepOpen, and is idempotent!
  w3.status = 'idle'
  w3.subagentReportDone = {
    outcome: 'succeeded',
    summary: 'w3 done',
    filesModified: [],
    reportedAt: '2026-12-29T00:00:30Z'
  }
  server.notifyChildLifecycle(botParent.id, w3.id, 'turn_completed')
  await waitFor(() => w3.subagentMeta?.resourceState === 'reclaimable')

  const keepRes = await callTool(info.mcpUrl, botCfg.token, 'subagent_keep_open', { subagent_id: w3.id })
  assert.equal(keepRes.isError, false)
  assert.equal(keepRes.data.keep_open, true)
  assert.equal(keepRes.data.resource_state, 'retained')
  assert.equal(keepRes.data.auto_release_at, null)
  assert.equal(state.promotedWorkerIds.length, 0, 'Bot subagent_keep_open must retain in place without detaching')

  await sleep(380)
  assert.equal(state.releasedWorkerIds.includes(w3.id), false, 'keep_open must prevent auto-release')

  const explicitRel = await callTool(info.mcpUrl, botCfg.token, 'subagent_release', { subagent_id: w3.id })
  assert.equal(explicitRel.isError, false)
  assert.equal(explicitRel.data.released, true)
  assert.equal(explicitRel.data.keep_open, false)
  assert.equal(explicitRel.data.resource_state, 'released')
  assert.equal(state.releasedWorkerIds.filter((id) => id === w3.id).length, 1)

  // Second call to subagent_release is idempotent
  const idempotentRel = await callTool(info.mcpUrl, botCfg.token, 'subagent_release', { subagent_id: w3.id })
  assert.equal(idempotentRel.isError, false)
  assert.equal(idempotentRel.data.released, true)
  assert.equal(idempotentRel.data.already_released, true)
  assert.equal(state.releasedWorkerIds.filter((id) => id === w3.id).length, 1)

  // 4. Non-bot root session keeps standalone promoteSubagentSession behavior on subagent_keep_open
  const plainParent = makeBotSession('plain-parent', { status: 'running', employeeChatBotId: undefined })
  const plainChild = makeChildSession('plain-c1', plainParent.id, { status: 'idle' })
  state.sessions.set(plainParent.id, plainParent)
  state.sessions.set(plainChild.id, plainChild)
  const plainCfg = server.issueSessionConfig({
    sessionId: plainParent.id,
    rootSessionId: plainParent.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!
  const nonBotKeep = await callTool(info.mcpUrl, plainCfg.token, 'subagent_keep_open', { subagent_id: plainChild.id })
  assert.equal(nonBotKeep.isError, false)
  assert.equal(nonBotKeep.data.promoted, true)
  assert.deepEqual(state.promotedWorkerIds, [plainChild.id])
})

test('Tool surface (KV-cache static) + office_watch_pr/office_look_around/office_colleagues/office_read_topic routing + SKILL.md / orchestration.ts alignment', async (t) => {
  const state = createSharedState()
  const readTopicCalls: Array<{ spaceKey: string; botId: string; topic: string; allowedProjectIds: string[] }> = []
  const { server } = createServer(t, state, {
    onReadTopicMemory: async (spaceKey, botId, topic, allowedProjectIds) => {
      readTopicCalls.push({ spaceKey, botId, topic, allowedProjectIds })
      return topic === 'deploy-guide' ? '# Deploy Guide\nLine 1\nLine 2\nLine 3 full details' : ''
    }
  })
  const bot = makeBotSession('bot-tools-surface', { status: 'running', projectId: null })
  state.sessions.set(bot.id, bot)

  const info = await server.start()
  const cfg = server.issueSessionConfig({
    sessionId: bot.id,
    rootSessionId: bot.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!

  const list1 = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  bot.projectId = 'proj-a'
  const list2 = await rpcCall(info.mcpUrl, cfg.token, 'tools/list')
  assert.deepEqual(list1.body.result.tools, list2.body.result.tools, 'Bot tools/list must remain 100% static for KV-cache stability')

  const names = new Set((list1.body.result.tools as Array<{ name: string }>).map((tool) => tool.name))
  for (const required of [
    OFFICE_TOOLS.watchPr,
    OFFICE_TOOLS.lookAround,
    OFFICE_TOOLS.colleagues,
    OFFICE_TOOLS.readTopic,
    'subagent_release',
    'subagent_keep_open'
  ]) {
    assert.ok(names.has(required), `missing static Bot tool: ${required}`)
  }
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.readTopic), true)

  // Verify office_read_topic routes with authoritative caller mounted project IDs and rejects invalid slugs
  const topicRes = await callTool(info.mcpUrl, cfg.token, OFFICE_TOOLS.readTopic, { topic: 'deploy-guide' })
  assert.equal(topicRes.isError, false, JSON.stringify(topicRes.data))
  assert.equal(topicRes.data.exists, true)
  assert.match(String(topicRes.data.content), /Line 3 full details/)
  assert.deepEqual(readTopicCalls, [
    { spaceKey: 'personal', botId: 'bot-1', topic: 'deploy-guide', allowedProjectIds: ['proj-a'] }
  ])
  const badTopicRes = await callTool(info.mcpUrl, cfg.token, OFFICE_TOOLS.readTopic, { topic: '../secrets' })
  assert.equal(badTopicRes.isError, true)

  // Verify routing to SubagentEngineBridge
  const wpRes = await callTool(info.mcpUrl, cfg.token, OFFICE_TOOLS.watchPr, { action: 'list' })
  assert.equal(wpRes.isError, false)
  assert.equal(wpRes.data.action, 'list')

  const laRes = await callTool(info.mcpUrl, cfg.token, OFFICE_TOOLS.lookAround, { action: 'status' })
  assert.equal(laRes.isError, false)
  assert.equal(laRes.data.action, 'status')

  const colRes = await callTool(info.mcpUrl, cfg.token, OFFICE_TOOLS.colleagues, {})
  assert.equal(colRes.isError, false)
  assert.equal(colRes.data.colleagues[0].bot_id, 'bot-2')
  assert.equal(state.officeCalls.length, 3)

  // Verify SKILL.md & orchestration.ts alignment
  for (const token of [
    'office_colleagues',
    'office_watch_pr',
    'office_look_around',
    'subagent_keep_open',
    'subagent_release',
    'subagent_approve_once',
    'subagent_deny_approval',
    'action="remove"',
    'memory/<topic>.md',
    'action="reassign"',
    'planned',
    'attachments'
  ]) {
    assert.ok(conversationGuide.includes(token), `conversationGuide missing "${token}"`)
  }
  assert.match(workerGuide, /subagent_ask_parent/i)
  assert.match(workerGuide, /returns immediately/i)
  assert.equal(buildWorkerGuidance({ canSpawnSubagents: false }), workerGuide)
  assert.ok(buildWorkerGuidance({ canSpawnSubagents: true }).includes(INTERMEDIATE_WORKER_DELEGATION_NOTE))

  // P2 #12: BOT_MCP_TOOL_NAMES excludes turn-only office_suggest & office_reassign_item
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.suggest), false)
  assert.equal(BOT_MCP_TOOL_NAMES.includes(OFFICE_TOOLS.reassignItem), false)

  // P2 #13: BOT_PARENT_MCP_TOOLS subagent_spawn.keep_open advertises Bot in-place retention
  const spawnDef = (list1.body.result.tools as Array<{ name: string; inputSchema: any }>).find(
    (tool) => tool.name === 'subagent_spawn'
  )
  assert.ok(spawnDef)
  assert.match(spawnDef.inputSchema.properties.keep_open.description, /retain the worker in place/i)
  assert.doesNotMatch(spawnDef.inputSchema.properties.keep_open.description, /standalone visible session/i)
})

test('P1-1: Cross-chat Bot access enforces permissionMode, mount superset, and standalone chat eligibility across reply/approve/stop/release/keep_open/read', async (t) => {
  const state = createSharedState()
  const { server } = createServer(t, state, { allowCoordinatorApproveOnce: true })

  const highChat = makeBotSession('bot1-high', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    primaryAccess: 'write',
    additionalProjects: [
      { projectId: 'proj-secret', workspacePath: '/ws/secret', worktreePath: null, worktreeBranch: null, access: 'write' }
    ]
  })
  const lowAskChat = makeBotSession('bot1-low-ask', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'ask',
    projectId: 'proj-a',
    primaryAccess: 'write',
    additionalProjects: [
      { projectId: 'proj-secret', workspacePath: '/ws/secret', worktreePath: null, worktreeBranch: null, access: 'write' }
    ]
  })
  const roChat = makeBotSession('bot1-ro', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    primaryAccess: 'read',
    additionalProjects: [
      { projectId: 'proj-secret', workspacePath: '/ws/secret', worktreePath: null, worktreeBranch: null, access: 'read' }
    ]
  })
  const unmountedChat = makeBotSession('bot1-unmounted', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    primaryAccess: 'write',
    additionalProjects: []
  })
  const groupBotChat = makeBotSession('bot1-group', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    groupSessionId: 'grp-1',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    primaryAccess: 'write',
    additionalProjects: [
      { projectId: 'proj-secret', workspacePath: '/ws/secret', worktreePath: null, worktreeBranch: null, access: 'write' }
    ]
  })

  const privWorker = makeChildSession('w-priv', highChat.id, {
    status: 'waiting_approval',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    primaryAccess: 'write',
    additionalProjects: [
      { projectId: 'proj-secret', workspacePath: '/ws/secret', worktreePath: null, worktreeBranch: null, access: 'write' }
    ],
    messages: [
      { id: 'u1', role: 'user', createdAt: '2026-12-29T00:00:00Z', text: 'secret work', blocks: [] },
      {
        id: 'a1',
        role: 'assistant',
        createdAt: '2026-12-29T00:00:01Z',
        text: 'sensitive secret output',
        blocks: [
          {
            type: 'approval',
            id: 'blk-appr-priv',
            approvalId: 'appr-priv',
            title: 'Run deploy',
            summary: 'Run deploy script',
            command: 'npm run deploy',
            status: 'pending',
            options: [{ optionId: 'allow_once', label: 'Allow once', kind: 'allow_once' }]
          }
        ]
      }
    ]
  })

  for (const s of [highChat, lowAskChat, roChat, unmountedChat, groupBotChat, privWorker]) {
    state.sessions.set(s.id, s)
  }

  const info = await server.start()
  const cfgLowAsk = server.issueSessionConfig({ sessionId: lowAskChat.id, rootSessionId: lowAskChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgRo = server.issueSessionConfig({ sessionId: roChat.id, rootSessionId: roChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgUnmounted = server.issueSessionConfig({ sessionId: unmountedChat.id, rootSessionId: unmountedChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgGroup = server.issueSessionConfig({ sessionId: groupBotChat.id, rootSessionId: groupBotChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgWorker = server.issueSessionConfig({ sessionId: privWorker.id, rootSessionId: highChat.id, depth: 1, maxDepth: 2, ancestorIds: [highChat.id] })!

  const askRes = await callTool(info.mcpUrl, cfgWorker.token, 'subagent_ask_parent', { question: 'Deploy now?' })
  assert.equal(askRes.isError, false)
  const qId = askRes.data.question_id as string

  // Lower permissionMode ('ask') and read-only mount chats CANNOT mutate (reply, approve, stop, keep_open, release)
  for (const [label, token] of [
    ['lower permissionMode', cfgLowAsk.token],
    ['read-only mount', cfgRo.token],
    ['missing proj-secret mount', cfgUnmounted.token]
  ] as const) {
    const rep = await callTool(info.mcpUrl, token, 'subagent_reply', { question_id: qId, answer: 'Injected' })
    assert.equal(rep.isError, true, `${label} must not reply`)
    assert.equal(rep.data.code, 'forbidden')

    const app = await callTool(info.mcpUrl, token, 'subagent_approve_once', { subagent_id: privWorker.id, approval_id: 'appr-priv' })
    assert.equal(app.isError, true, `${label} must not approve_once`)
    assert.equal(app.data.code, 'forbidden')

    const stp = await callTool(info.mcpUrl, token, 'subagent_stop', { subagent_id: privWorker.id })
    assert.equal(stp.isError, true, `${label} must not stop`)
    assert.equal(stp.data.code, 'forbidden')

    const keep = await callTool(info.mcpUrl, token, 'subagent_keep_open', { subagent_id: privWorker.id })
    assert.equal(keep.isError, true, `${label} must not keep_open`)
    assert.equal(keep.data.code, 'forbidden')

    const rel = await callTool(info.mcpUrl, token, 'subagent_release', { subagent_id: privWorker.id })
    assert.equal(rel.isError, true, `${label} must not release`)
    assert.equal(rel.data.code, 'forbidden')
  }

  // Unmounted chat CANNOT read transcripts, status, or wait on worker holding proj-secret; mounted read-only chat CAN
  const deniedRead = await callTool(info.mcpUrl, cfgUnmounted.token, 'subagent_read', { subagent_id: privWorker.id })
  assert.equal(deniedRead.isError, true)
  assert.equal(deniedRead.data.code, 'forbidden')

  const deniedStatus = await callTool(info.mcpUrl, cfgUnmounted.token, 'subagent_status', { subagent_id: privWorker.id })
  assert.equal(deniedStatus.isError, true)
  assert.equal(deniedStatus.data.code, 'forbidden')

  const deniedWait = await callTool(info.mcpUrl, cfgUnmounted.token, 'subagent_wait', {
    subagent_ids: [privWorker.id],
    timeout_ms: 5000
  })
  assert.equal(deniedWait.isError, true)
  assert.equal(deniedWait.data.code, 'forbidden')

  const allowedRead = await callTool(info.mcpUrl, cfgRo.token, 'subagent_read', { subagent_id: privWorker.id })
  assert.equal(allowedRead.isError, false, JSON.stringify(allowedRead.data))

  const allowedStatus = await callTool(info.mcpUrl, cfgRo.token, 'subagent_status', { subagent_id: privWorker.id })
  assert.equal(allowedStatus.isError, false, JSON.stringify(allowedStatus.data))

  const allowedWait = await callTool(info.mcpUrl, cfgRo.token, 'subagent_wait', {
    subagent_ids: [privWorker.id],
    timeout_ms: 5000
  })
  assert.equal(allowedWait.isError, false, JSON.stringify(allowedWait.data))

  // Group chat is NOT an eligible standalone Bot chat for cross-chat ownership or replySubagentQuestion
  const groupStatus = await callTool(info.mcpUrl, cfgGroup.token, 'subagent_status', { subagent_id: privWorker.id })
  assert.equal(groupStatus.isError, true)
  assert.equal(groupStatus.data.code, 'not_found')

  const groupReplyUi = await server.replySubagentQuestion(groupBotChat.id, qId, 'Group hijack')
  assert.equal(groupReplyUi.ok, false)
})

test('P1-7: subagent_reply TOCTOU guard defers concurrent Turn-1 turn_completed and re-mirrors waiting_parent on delivery rollback', async (t) => {
  // (A) Concurrent turn_completed during sendMessage must NOT emit spurious errored closure wake
  const state = createSharedState()
  let triggerTurnCompleteDuringSend: (() => void) | null = null
  const { server } = createServer(t, state, {
    botClosureCoalesceMs: 10,
    sendMessageOverride: async (sessionId, input) => {
      if (sessionId === 'w-toctou') {
        triggerTurnCompleteDuringSend?.()
        await sleep(25)
      }
      state.sentMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true }
    }
  })

  const parent = makeBotSession('bot-toctou', { status: 'idle' })
  const worker = makeChildSession('w-toctou', parent.id, { status: 'running' })
  state.sessions.set(parent.id, parent)
  state.sessions.set(worker.id, worker)

  const info = await server.start()
  const pCfg = server.issueSessionConfig({ sessionId: parent.id, rootSessionId: parent.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const wCfg = server.issueSessionConfig({ sessionId: worker.id, rootSessionId: parent.id, depth: 1, maxDepth: 2, ancestorIds: [parent.id] })!
  await server.notifyParentTurnCompleted(parent.id, [worker], true)

  const ask = await callTool(info.mcpUrl, wCfg.token, 'subagent_ask_parent', { question: 'Option X or Y?' })
  assert.equal(ask.isError, false)
  const qId = ask.data.question_id as string
  await waitFor(() => state.sentMessages.some((m) => m.sessionId === parent.id))
  assert.equal(state.sentMessages.filter((m) => m.sessionId === parent.id).length, 1)

  // Fire Turn-1 turn_completed right in the middle of reply delivery!
  triggerTurnCompleteDuringSend = () => {
    worker.status = 'idle'
    server.notifyChildLifecycle(parent.id, worker.id, 'turn_completed')
  }
  parent.status = 'running'
  const rep = await callTool(info.mcpUrl, pCfg.token, 'subagent_reply', { question_id: qId, answer: 'Use X' })
  assert.equal(rep.isError, false)
  parent.status = 'idle'
  await sleep(40)

  // Parent must NOT receive any spurious "Worker stopped without a completion report" wake!
  const parentMsgs = state.sentMessages.filter((m) => m.sessionId === parent.id)
  assert.equal(parentMsgs.length, 1, 'deferred Turn-1 turn_completed must not trigger spurious errored closure wake')
  assert.equal(worker.subagentMeta?.pendingParentQuestion, null)

  // (B) Rollback on both sendMessage & enqueueMessage failure preserves question AND re-mirrors waiting_parent
  const stateFail = createSharedState()
  const { server: failServer } = createServer(t, stateFail, {
    sendMessageOverride: async (sessionId, input) => {
      if (sessionId === 'w-fail') return { ok: false, error: 'send failed' }
      stateFail.sentMessages.push({ sessionId, text: input.text, automated: input.automated })
      return { ok: true }
    },
    enqueueMessageOverride: async () => ({ ok: false, queuedMessages: [], error: 'queue full' })
  })
  const pFail = makeBotSession('bot-fail', { status: 'running' })
  const wFail = makeChildSession('w-fail', pFail.id, { status: 'idle' })
  stateFail.sessions.set(pFail.id, pFail)
  stateFail.sessions.set(wFail.id, wFail)
  const infoFail = await failServer.start()
  const pFailCfg = failServer.issueSessionConfig({ sessionId: pFail.id, rootSessionId: pFail.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const wFailCfg = failServer.issueSessionConfig({ sessionId: wFail.id, rootSessionId: pFail.id, depth: 1, maxDepth: 2, ancestorIds: [pFail.id] })!

  const askFail = await callTool(infoFail.mcpUrl, wFailCfg.token, 'subagent_ask_parent', { question: 'Retry me?' })
  const failQId = askFail.data.question_id as string
  stateFail.mirrorEvents.length = 0

  const repFail = await callTool(infoFail.mcpUrl, pFailCfg.token, 'subagent_reply', {
    question_id: failQId,
    answer: 'Answer'
  })
  assert.equal(repFail.isError, true)
  assert.equal(wFail.subagentMeta?.pendingParentQuestion?.questionId, failQId)
  assert.ok(
    stateFail.mirrorEvents.some((e) => e.childId === wFail.id && e.statusOverride === 'waiting_parent'),
    'rollback must re-mirror waiting_parent to parent'
  )
})

test('P1-8 & P1-9: Restart hydration re-mirrors pending question, getChildStateOverlay reads persisted question, stop & restart reconcile stale reclaimable/stopped workers', async (t) => {
  const state = createSharedState()
  const parent = makeBotSession('bot-restart', { status: 'idle' })
  const askingChild = makeChildSession('w-persisted-ask', parent.id, {
    status: 'idle',
    subagentMeta: {
      parentSessionId: parent.id,
      parentMessageId: 'm1',
      subagentId: 'w-persisted-ask',
      depth: 1,
      isolation: 'shared',
      pendingParentQuestion: {
        questionId: 'q-restart-1',
        subagentId: 'w-persisted-ask',
        parentSessionId: parent.id,
        question: 'Continue migration?',
        options: ['Yes', 'No'],
        createdAt: '2026-12-29T00:00:00Z'
      }
    }
  })
  const staleReclaimable = makeChildSession('w-stale-reclaim', parent.id, {
    status: 'idle',
    subagentMeta: {
      parentSessionId: parent.id,
      parentMessageId: 'm1',
      subagentId: 'w-stale-reclaim',
      depth: 1,
      isolation: 'shared',
      resourceState: 'reclaimable',
      autoReleaseAt: '2026-12-29T00:02:00Z'
    },
    subagentReportDone: {
      outcome: 'succeeded',
      summary: 'done before crash',
      filesModified: [],
      reportedAt: '2026-12-29T00:00:00Z',
      deliveredAt: '2026-12-29T00:00:01Z'
    }
  })
  const runningToStop = makeChildSession('w-to-stop', parent.id, {
    status: 'running',
    subagentMeta: {
      parentSessionId: parent.id,
      parentMessageId: 'm1',
      subagentId: 'w-to-stop',
      depth: 1,
      isolation: 'shared',
      resourceState: 'active'
    }
  })
  for (const s of [parent, askingChild, staleReclaimable, runningToStop]) state.sessions.set(s.id, s)

  const { server } = createServer(t, state)
  const info = await server.start()

  // Before restoreBotWorkers, getChildStateOverlay(id) ALREADY falls back to persisted pendingParentQuestion!
  const overlayBeforeRestore = server.getChildStateOverlay(askingChild.id)
  assert.equal(overlayBeforeRestore.pendingParentQuestion?.question_id, 'q-restart-1')

  // restoreBotWorkers re-mirrors waiting_parent AND reconciles stale reclaimable -> released
  server.restoreBotWorkers(parent.id, [askingChild, staleReclaimable])
  assert.ok(
    state.mirrorEvents.some((e) => e.childId === askingChild.id && e.statusOverride === 'waiting_parent'),
    'restoreBotWorkers must re-mirror hydrated pendingParentQuestion to parent'
  )
  await waitFor(() => staleReclaimable.subagentMeta?.resourceState === 'released')
  assert.equal(
    staleReclaimable.subagentMeta?.resourceState,
    'released',
    'restoreBotWorkers must reconcile dead-process reclaimable worker to released'
  )

  // subagent_stop releases idle stopped worker runtime so it does NOT stay active forever
  parent.status = 'running'
  const pCfg = server.issueSessionConfig({ sessionId: parent.id, rootSessionId: parent.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const stopRes = await callTool(info.mcpUrl, pCfg.token, 'subagent_stop', { subagent_id: runningToStop.id })
  assert.equal(stopRes.isError, false)
  assert.equal(runningToStop.subagentMeta?.resourceState, 'released')
  assert.ok(state.releasedWorkerIds.includes(runningToStop.id))
})

test('P1-11: Resource epoch guard prevents executeAutoRelease/maybeArmWorkerAutoRelease from clobbering concurrent keep_open or leaking timers after stop()', async (t) => {
  const state = createSharedState()
  const releaseControl: { onStart: (() => void) | null; finish: (() => void) | null } = {
    onStart: null,
    finish: null
  }

  const { server } = createServer(t, state, {
    workerAutoReleaseMs: 30,
    releaseWorkerRuntimeOverride: async (subagentId) => {
      if (subagentId === 'w-epoch') {
        releaseControl.onStart?.()
        await new Promise<void>((resolve) => {
          releaseControl.finish = resolve
        })
      }
    }
  })

  const parent = makeBotSession('bot-epoch', { status: 'running' })
  const worker = makeChildSession('w-epoch', parent.id, {
    status: 'idle',
    subagentReportDone: {
      outcome: 'succeeded',
      summary: 'done',
      filesModified: [],
      reportedAt: '2026-12-29T00:00:00Z'
    }
  })
  state.sessions.set(parent.id, parent)
  state.sessions.set(worker.id, worker)

  const info = await server.start()
  const pCfg = server.issueSessionConfig({ sessionId: parent.id, rootSessionId: parent.id, depth: 0, maxDepth: 2, ancestorIds: [] })!

  let releaseStarted!: () => void
  const releaseStartedPromise = new Promise<void>((resolve) => {
    releaseStarted = resolve
  })
  releaseControl.onStart = releaseStarted

  server.notifyChildLifecycle(parent.id, worker.id, 'turn_completed')
  await releaseStartedPromise

  // Interleave subagent_keep_open while executeAutoRelease is awaiting releaseWorkerRuntime!
  const keepRes = await callTool(info.mcpUrl, pCfg.token, 'subagent_keep_open', { subagent_id: worker.id })
  assert.equal(keepRes.isError, false)
  assert.equal(keepRes.data.resource_state, 'retained')
  assert.equal(keepRes.data.keep_open, true)

  // Now let the stale releaseWorkerRuntime resolve — epoch guard MUST NOT clobber retained/keepOpen!
  releaseControl.finish?.()
  await sleep(25)

  const statusAfter = await callTool(info.mcpUrl, pCfg.token, 'subagent_status', { subagent_id: worker.id })
  assert.equal(statusAfter.data.resource_state, 'retained')
  assert.equal(statusAfter.data.keep_open, true)

  // (B) server.stop() during updateSubagentResourceMeta inside maybeArmWorkerAutoRelease must NOT leak a timer!
  const stateStop = createSharedState()
  const armControl: { onMetaWrite: (() => void) | null; finishMetaWrite: (() => void) | null } = {
    onMetaWrite: null,
    finishMetaWrite: null
  }
  const { server: stopServer } = createServer(t, stateStop, {
    workerAutoReleaseMs: 20,
    updateSubagentResourceMetaOverride: async (_id, patch) => {
      if (patch.resourceState === 'reclaimable') {
        armControl.onMetaWrite?.()
        await new Promise<void>((resolve) => {
          armControl.finishMetaWrite = resolve
        })
      }
    }
  })
  const pStop = makeBotSession('bot-stop-arm', { status: 'running' })
  const wStop = makeChildSession('w-stop-arm', pStop.id, {
    status: 'idle',
    subagentReportDone: {
      outcome: 'succeeded',
      summary: 'done',
      filesModified: [],
      reportedAt: '2026-12-29T00:00:00Z'
    }
  })
  stateStop.sessions.set(pStop.id, pStop)
  stateStop.sessions.set(wStop.id, wStop)
  await stopServer.start()

  let metaWriteStarted!: () => void
  const metaWritePromise = new Promise<void>((resolve) => {
    metaWriteStarted = resolve
  })
  armControl.onMetaWrite = metaWriteStarted
  stopServer.notifyChildLifecycle(pStop.id, wStop.id, 'turn_completed')
  await metaWritePromise

  await stopServer.stop()
  armControl.finishMetaWrite?.()
  await sleep(45)
  assert.equal(stateStop.releasedWorkerIds.length, 0, 'stopped server must never arm or fire auto-release timer')
})

test('P1-12: Mixed read/write mounts fail fast without worktree or circuit breaker on unsupported engine, and non-root Bot chats fall back to existing (plus symlink dedupe)', async (t) => {
  const tmp = makeTempDir(t)
  const repoA = path.join(tmp, 'repo-a')
  const repoB = path.join(tmp, 'repo-b')
  const subDir = path.join(repoA, 'packages', 'sub')
  const aliasRepoA = path.join(tmp, 'repo-a-link')
  initGitRepo(repoA)
  initGitRepo(repoB)
  mkdirSync(subDir, { recursive: true })
  symlinkSync(repoA, aliasRepoA)

  let worktreeCount = 0
  const fakeWorktrees = {
    create: async (sourcePath: string) => {
      worktreeCount += 1
      const wtDir = path.join(tmp, `wt-${worktreeCount}`)
      mkdirSync(wtDir, { recursive: true })
      return {
        root: wtDir,
        workspacePath: wtDir,
        sourcePath,
        branch: `iipark/wt-${worktreeCount}`,
        baseRef: 'HEAD'
      }
    },
    compare: async () => ({ paths: [], dirty: [], excluded: [], revision: '1' }),
    finish: async () => {}
  } as unknown as PersonalWorktrees

  const projects: Project[] = [
    { id: 'proj-a', spaceKey: 'personal', name: 'Repo A', folderPath: repoA, archived: false } as Project,
    { id: 'proj-b', spaceKey: 'personal', name: 'Repo B', folderPath: repoB, archived: false } as Project
  ]

  const state = createSharedState()
  const { server } = createServer(t, state, {
    projects,
    personalWorktrees: fakeWorktrees,
    supportsReadOnlyAdditionalDirectories: (engine) => engine === 'codex'
  })

  const botMixed = makeBotSession('bot-mixed', {
    status: 'running',
    projectId: 'proj-a',
    primaryAccess: 'write',
    workspacePath: repoA,
    additionalDirectories: [aliasRepoA],
    additionalProjects: [
      { projectId: 'proj-b', workspacePath: repoB, worktreePath: null, worktreeBranch: null, access: 'read' }
    ]
  })
  const botSubdir = makeBotSession('bot-subdir', {
    status: 'running',
    projectId: 'proj-a',
    primaryAccess: 'write',
    workspacePath: subDir
  })
  state.sessions.set(botMixed.id, botMixed)
  state.sessions.set(botSubdir.id, botSubdir)

  const info = await server.start()
  const cfgMixed = server.issueSessionConfig({ sessionId: botMixed.id, rootSessionId: botMixed.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgSubdir = server.issueSessionConfig({ sessionId: botSubdir.id, rootSessionId: botSubdir.id, depth: 0, maxDepth: 2, ancestorIds: [] })!

  // (a) Spawning claude worker with mixed write+read mounts fails fast (no worktree, no circuit breaker even after 4 attempts)
  for (let i = 0; i < 4; i++) {
    const failed = await callTool(info.mcpUrl, cfgMixed.token, 'subagent_spawn', {
      engine: 'claude',
      item_id: `item-mixed-${i}`,
      title: 'Claude mixed',
      prompt: 'Inspect repoA and repoB.'
    })
    assert.equal(failed.isError, true)
    assert.equal(failed.data.code, 'read_only_mount_isolation_unsupported')
  }
  assert.equal(worktreeCount, 0, 'failed pre-check must not create any worktrees')

  // Retrying claude with explicit project_id targets single repo -> succeeds immediately (breaker NOT tripped!)
  const singleTarget = await callTool(info.mcpUrl, cfgMixed.token, 'subagent_spawn', {
    engine: 'claude',
    item_id: 'item-single',
    title: 'Claude single repo',
    prompt: 'Work only in repoA.',
    project_id: 'proj-a'
  })
  assert.equal(singleTarget.isError, false, JSON.stringify(singleTarget.data))
  assert.equal(singleTarget.data.workspace, 'worktree')
  assert.equal(worktreeCount, 1)

  // Spawning codex worker with mixed write+read succeeds AND deduplicates symlinked aliasRepoA via normalizePhysicalPath
  const codexMixed = await callTool(info.mcpUrl, cfgMixed.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-codex-mixed',
    title: 'Codex mixed',
    prompt: 'Work across repoA and read-only repoB.'
  })
  assert.equal(codexMixed.isError, false, JSON.stringify(codexMixed.data))
  assert.equal(codexMixed.data.workspace, 'worktree')
  assert.equal(state.createdRecords[1]!.extra?.additionalDirectories, undefined, 'symlinked primary dir alias must be deduplicated')

  // (b) Non-root subdirectory Bot chat disables preferDefaultBotWorktree and falls back to 'existing'
  const subdirSpawn = await callTool(info.mcpUrl, cfgSubdir.token, 'subagent_spawn', {
    engine: 'codex',
    item_id: 'item-subdir',
    title: 'Subdir task',
    prompt: 'Edit inside subdirectory.'
  })
  assert.equal(subdirSpawn.isError, false, JSON.stringify(subdirSpawn.data))
  assert.equal(subdirSpawn.data.workspace, 'existing')
  assert.equal(worktreeCount, 2)
})

test('P2 #6, #10, #13: report_done & non-interrupt send clear open pendingParentQuestion, and depth-1 Bot worker keep_open retains depth-2 child in place', async (t) => {
  const state = createSharedState()
  const { server } = createServer(t, state)

  const botRoot = makeBotSession('bot-p2', { status: 'running' })
  const wReport = makeChildSession('w-p2-report', botRoot.id, { status: 'running' })
  const wQueue = makeChildSession('w-p2-queue', botRoot.id, { status: 'running' })
  const wGrand = makeChildSession('w-p2-grand', wReport.id, {
    status: 'idle',
    subagentMeta: {
      parentSessionId: wReport.id,
      parentMessageId: 'm-w1',
      subagentId: 'w-p2-grand',
      depth: 2,
      isolation: 'shared'
    }
  })
  for (const s of [botRoot, wReport, wQueue, wGrand]) state.sessions.set(s.id, s)

  const info = await server.start()
  const cfgRoot = server.issueSessionConfig({ sessionId: botRoot.id, rootSessionId: botRoot.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgWReport = server.issueSessionConfig({ sessionId: wReport.id, rootSessionId: botRoot.id, depth: 1, maxDepth: 2, ancestorIds: [botRoot.id] })!
  const cfgWQueue = server.issueSessionConfig({ sessionId: wQueue.id, rootSessionId: botRoot.id, depth: 1, maxDepth: 2, ancestorIds: [botRoot.id] })!

  // P2 #6: report_done cancels open pendingParentQuestion (no split-brain)
  const ask1 = await callTool(info.mcpUrl, cfgWReport.token, 'subagent_ask_parent', { question: 'Wait?' })
  assert.equal(ask1.isError, false)
  const done1 = await callTool(info.mcpUrl, cfgWReport.token, 'subagent_report_done', {
    outcome: 'succeeded',
    summary: 'Figured it out'
  })
  assert.equal(done1.isError, false)
  assert.equal(wReport.subagentMeta?.pendingParentQuestion, null)
  const status1 = await callTool(info.mcpUrl, cfgRoot.token, 'subagent_status', { subagent_id: wReport.id })
  assert.equal(status1.data.pending_question, null)

  // P2 #10: non-interrupt subagent_send into running asking worker clears pendingParentQuestion
  const ask2 = await callTool(info.mcpUrl, cfgWQueue.token, 'subagent_ask_parent', { question: 'Still asking?' })
  assert.equal(ask2.isError, false)
  const send2 = await callTool(info.mcpUrl, cfgRoot.token, 'subagent_send', {
    subagent_id: wQueue.id,
    message: 'New instructions while running'
  })
  assert.equal(send2.isError, false)
  assert.equal(send2.data.delivery, 'queued')
  assert.equal(wQueue.subagentMeta?.pendingParentQuestion, null)
  const status2 = await callTool(info.mcpUrl, cfgRoot.token, 'subagent_status', { subagent_id: wQueue.id })
  assert.equal(status2.data.pending_question, null)
  assert.equal(status2.data.status, 'running')

  // P2 #13: depth-1 Bot worker calling subagent_keep_open on depth-2 child retains in place (does NOT promote)
  const keepGrand = await callTool(info.mcpUrl, cfgWReport.token, 'subagent_keep_open', {
    subagent_id: wGrand.id
  })
  assert.equal(keepGrand.isError, false, JSON.stringify(keepGrand.data))
  assert.equal(keepGrand.data.resource_state, 'retained')
  assert.equal(keepGrand.data.keep_open, true)
  assert.equal(state.promotedWorkerIds.length, 0)
})

test('#127 fixes: force release on keep_open, fast Turn-2 completion on async subagent_reply, parallel ask_parent TOCTOU, and failed subagent_send rollback', async (t) => {
  // 1. #127-P1-1: explicit subagent_release & stop pass { force: true } while auto-release passes { force: false }
  const state1 = createSharedState()
  const { server: s1 } = createServer(t, state1, {
    workerAutoReleaseMs: 80,
    releaseWorkerRuntimeOverride: async (subagentId, opts) => {
      const child = state1.sessions.get(subagentId)
      if (!opts?.force && child?.subagentMeta?.keepOpen) return false
      return true
    }
  })
  const p1 = makeBotSession('bot-force-rel', { status: 'running' })
  const wKeep = makeChildSession('w-keep-rel', p1.id, { status: 'idle' })
  const wAuto = makeChildSession('w-auto-rel', p1.id, { status: 'idle' })
  for (const s of [p1, wKeep, wAuto]) state1.sessions.set(s.id, s)
  const info1 = await s1.start()
  const cfg1 = s1.issueSessionConfig({ sessionId: p1.id, rootSessionId: p1.id, depth: 0, maxDepth: 2, ancestorIds: [] })!

  const keepRes = await callTool(info1.mcpUrl, cfg1.token, 'subagent_keep_open', { subagent_id: wKeep.id })
  assert.equal(keepRes.isError, false)
  const relRes = await callTool(info1.mcpUrl, cfg1.token, 'subagent_release', { subagent_id: wKeep.id })
  assert.equal(relRes.isError, false, JSON.stringify(relRes.data))
  assert.equal(relRes.data.released, true)
  assert.deepEqual(
    state1.releaseWorkerRuntimeCalls.find((c) => c.subagentId === wKeep.id),
    { subagentId: wKeep.id, force: true }
  )

  wAuto.subagentReportDone = { outcome: 'succeeded', summary: 'auto', filesModified: [], reportedAt: '2026-12-29T00:00:05Z' }
  s1.notifyChildLifecycle(p1.id, wAuto.id, 'turn_completed')
  await waitFor(() => state1.releaseWorkerRuntimeCalls.some((c) => c.subagentId === wAuto.id))
  assert.deepEqual(
    state1.releaseWorkerRuntimeCalls.find((c) => c.subagentId === wAuto.id),
    { subagentId: wAuto.id, force: false }
  )

  // 2. #127-P1-3: fast Turn-2 completion during setPendingParentQuestion(null) disk await is NOT swallowed
  const state2 = createSharedState()
  let completeTurn2DuringPersist: (() => void) | null = null
  const { server: s2 } = createServer(t, state2, {
    botClosureCoalesceMs: 10,
    setPendingParentQuestionOverride: async (subagentId, question) => {
      if (subagentId === 'w-fast-t2' && question === null && completeTurn2DuringPersist) {
        const fn = completeTurn2DuringPersist
        completeTurn2DuringPersist = null
        fn()
        await sleep(15)
      }
    }
  })
  const p2 = makeBotSession('bot-fast-t2', { status: 'idle' })
  const w2 = makeChildSession('w-fast-t2', p2.id, { status: 'running' })
  state2.sessions.set(p2.id, p2)
  state2.sessions.set(w2.id, w2)
  const info2 = await s2.start()
  const cfgP2 = s2.issueSessionConfig({ sessionId: p2.id, rootSessionId: p2.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgW2 = s2.issueSessionConfig({ sessionId: w2.id, rootSessionId: p2.id, depth: 1, maxDepth: 2, ancestorIds: [p2.id] })!
  await s2.notifyParentTurnCompleted(p2.id, [w2], true)

  const ask2 = await callTool(info2.mcpUrl, cfgW2.token, 'subagent_ask_parent', { question: 'Proceed?' })
  assert.equal(ask2.isError, false)
  const q2Id = ask2.data.question_id as string
  w2.status = 'idle'
  s2.notifyChildLifecycle(p2.id, w2.id, 'turn_completed')
  await waitFor(() => state2.sentMessages.some((m) => m.sessionId === p2.id))

  completeTurn2DuringPersist = () => {
    w2.status = 'idle'
    w2.subagentReportDone = {
      outcome: 'succeeded',
      summary: 'Turn 2 finished immediately',
      filesModified: [],
      reportedAt: '2026-12-29T00:01:00Z'
    }
    s2.notifyChildLifecycle(p2.id, w2.id, 'turn_completed')
  }
  const rep2 = await s2.replySubagentQuestion(p2.id, q2Id, 'Yes')
  assert.equal(rep2.ok, true, JSON.stringify(rep2))
  await waitFor(() =>
    state2.sentMessages.some((m) => m.sessionId === p2.id && m.text.includes('Turn 2 finished immediately'))
  )
  const stickyNote = s2.formatStickyWorkerTurnNote(p2.id, 'personal')
  assert.ok(stickyNote && stickyNote.includes('status: completed'), `sticky worker must reflect completed, got: ${stickyNote}`)
  await waitFor(() => w2.subagentMeta?.resourceState === 'reclaimable')
  assert.equal(w2.subagentMeta?.resourceState, 'reclaimable')

  // 3. #127-P2-5: parallel subagent_ask_parent calls leave zero orphaned questions
  const state3 = createSharedState()
  const { server: s3 } = createServer(t, state3, {
    setPendingParentQuestionOverride: async () => {
      await sleep(25)
    }
  })
  const p3 = makeBotSession('bot-par-ask', { status: 'running' })
  const w3 = makeChildSession('w-par-ask', p3.id, { status: 'running' })
  state3.sessions.set(p3.id, p3)
  state3.sessions.set(w3.id, w3)
  const info3 = await s3.start()
  const cfgW3 = s3.issueSessionConfig({ sessionId: w3.id, rootSessionId: p3.id, depth: 1, maxDepth: 2, ancestorIds: [p3.id] })!
  const [parA, parB] = await Promise.all([
    callTool(info3.mcpUrl, cfgW3.token, 'subagent_ask_parent', { question: 'First Q?' }),
    callTool(info3.mcpUrl, cfgW3.token, 'subagent_ask_parent', { question: 'Second Q?' })
  ])
  const okCount = Number(!parA.isError) + Number(!parB.isError)
  const errRes = parA.isError ? parA : parB
  assert.equal(okCount, 1, 'exactly one parallel ask_parent may succeed')
  assert.equal(errRes.data.code, 'question_already_pending')
  assert.equal((s3 as any).pendingParentQuestionsById.size, 1, 'zero orphaned questions in pendingParentQuestionsById')

  // 4. #127-P2-6: failed subagent_send restores released resourceState AND preserves pendingParentQuestion
  const state4 = createSharedState()
  const { server: s4 } = createServer(t, state4, {
    sendMessageOverride: async () => ({ ok: false, error: 'provider signed out' })
  })
  const p4 = makeBotSession('bot-send-fail', { status: 'running' })
  const wRelFail = makeChildSession('w-rel-fail', p4.id, {
    status: 'idle',
    subagentMeta: {
      parentSessionId: p4.id,
      parentMessageId: 'm-1',
      subagentId: 'w-rel-fail',
      depth: 1,
      isolation: 'shared',
      resourceState: 'released'
    }
  })
  const wAskFail = makeChildSession('w-ask-fail', p4.id, { status: 'idle' })
  for (const s of [p4, wRelFail, wAskFail]) state4.sessions.set(s.id, s)
  const info4 = await s4.start()
  const cfgP4 = s4.issueSessionConfig({ sessionId: p4.id, rootSessionId: p4.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgWAsk4 = s4.issueSessionConfig({ sessionId: wAskFail.id, rootSessionId: p4.id, depth: 1, maxDepth: 2, ancestorIds: [p4.id] })!

  const failRelSend = await callTool(info4.mcpUrl, cfgP4.token, 'subagent_send', {
    subagent_id: wRelFail.id,
    message: 'Reopen failed'
  })
  assert.equal(failRelSend.isError, true)
  assert.equal(failRelSend.data.code, 'send_failed')
  assert.equal(wRelFail.subagentMeta?.resourceState, 'released', 'failed send must restore released state')

  const ask4 = await callTool(info4.mcpUrl, cfgWAsk4.token, 'subagent_ask_parent', { question: 'Need input' })
  assert.equal(ask4.isError, false)
  const q4Id = ask4.data.question_id as string
  const failAskSend = await callTool(info4.mcpUrl, cfgP4.token, 'subagent_send', {
    subagent_id: wAskFail.id,
    message: 'Supersede failed'
  })
  assert.equal(failAskSend.isError, true)
  assert.equal(wAskFail.subagentMeta?.pendingParentQuestion?.questionId, q4Id, 'failed send must preserve open pendingParentQuestion')
})

test('Round-2 P1-2: subagent_list annotates cross_chat_access (full/read_only/original_chat_only) and redacts sensitive fields when original_chat_only', async (t) => {
  const state = createSharedState()
  const { server } = createServer(t, state)

  const taskChat = makeBotSession('bot1-task-list', {
    status: 'running',
    title: 'Billing Task Chat',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: 'proj-secret',
    primaryAccess: 'write',
    workspacePath: '/ws/proj-secret',
    workItems: [
      {
        id: 'item-secret',
        title: 'Secret Billing Fix',
        doneMeans: 'Tests pass',
        status: 'in_progress',
        workerIds: ['w-secret-list'],
        links: [],
        questions: [],
        comments: [],
        createdAt: '2026-12-29T00:00:00Z',
        updatedAt: '2026-12-29T00:00:00Z',
        version: 1
      }
    ]
  })
  const fullPeerChat = makeBotSession('bot1-full-peer', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: 'proj-secret',
    primaryAccess: 'write',
    workspacePath: '/ws/proj-secret'
  })
  const roPeerChat = makeBotSession('bot1-ro-peer', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'ask',
    projectId: 'proj-secret',
    primaryAccess: 'read',
    workspacePath: '/ws/proj-secret'
  })
  const homeChat = makeBotSession('bot1-home-unmounted', {
    status: 'running',
    employeeChatBotId: 'bot-1',
    permissionMode: 'full_auto',
    projectId: null,
    workspacePath: null
  })
  const secretWorker = makeChildSession('w-secret-list', taskChat.id, {
    status: 'idle',
    title: 'Secret Worker Title',
    permissionMode: 'full_auto',
    projectId: 'proj-secret',
    primaryAccess: 'write',
    workspacePath: '/ws/proj-secret-wt',
    worktreeBranch: 'iipark/secret-branch',
    subagentMeta: {
      parentSessionId: taskChat.id,
      parentMessageId: 'm-1',
      subagentId: 'w-secret-list',
      assignmentTitle: 'Secret Worker Assignment',
      depth: 1,
      isolation: 'worktree',
      resourceState: 'active',
      pendingParentQuestion: {
        questionId: 'q-secret-1',
        subagentId: 'w-secret-list',
        parentSessionId: taskChat.id,
        question: 'Confidential question about API key rotation?',
        options: ['Rotate now', 'Defer'],
        createdAt: '2026-12-29T00:00:00Z'
      }
    }
  })

  for (const s of [taskChat, fullPeerChat, roPeerChat, homeChat, secretWorker]) {
    state.sessions.set(s.id, s)
  }

  const info = await server.start()
  const cfgFull = server.issueSessionConfig({ sessionId: fullPeerChat.id, rootSessionId: fullPeerChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgRo = server.issueSessionConfig({ sessionId: roPeerChat.id, rootSessionId: roPeerChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const cfgHome = server.issueSessionConfig({ sessionId: homeChat.id, rootSessionId: homeChat.id, depth: 0, maxDepth: 2, ancestorIds: [] })!

  // 1. Matching mounts + permissions -> cross_chat_access: 'full' with full summary
  const listFull = await callTool(info.mcpUrl, cfgFull.token, 'subagent_list', {})
  assert.equal(listFull.isError, false)
  const entryFull = listFull.data.subagents.find((s: any) => s.subagent_id === secretWorker.id)
  assert.ok(entryFull)
  assert.equal(entryFull.cross_chat_access, 'full')
  assert.equal(entryFull.project_id, 'proj-secret')
  assert.equal(entryFull.pending_question?.question_id, 'q-secret-1')

  // 2. Narrower permission / read-only mount -> cross_chat_access: 'read_only'
  const listRo = await callTool(info.mcpUrl, cfgRo.token, 'subagent_list', {})
  assert.equal(listRo.isError, false)
  const entryRo = listRo.data.subagents.find((s: any) => s.subagent_id === secretWorker.id)
  assert.ok(entryRo)
  assert.equal(entryRo.cross_chat_access, 'read_only')
  assert.ok(typeof entryRo.access_note === 'string' && entryRo.access_note.length > 0)
  assert.equal(entryRo.project_id, 'proj-secret')

  // 3. Unmounted Home Chat -> cross_chat_access: 'original_chat_only' AND sensitive cross-mount fields REDACTED!
  const listHome = await callTool(info.mcpUrl, cfgHome.token, 'subagent_list', {})
  assert.equal(listHome.isError, false)
  const entryHome = listHome.data.subagents.find((s: any) => s.subagent_id === secretWorker.id)
  assert.ok(entryHome)
  assert.equal(entryHome.subagent_id, secretWorker.id)
  assert.equal(entryHome.chat_id, taskChat.id)
  assert.equal(entryHome.chat_title, 'Billing Task Chat')
  assert.equal(entryHome.status, 'waiting_parent')
  assert.equal(entryHome.resource_state, 'active')
  assert.equal(entryHome.cross_chat_access, 'original_chat_only')
  assert.equal(entryHome.access_note, 'Inspect or continue this worker from its original chat.')
  for (const redactedField of [
    'workspace_path',
    'worktree_branch',
    'project_id',
    'pending_question',
    'pending_parent_question',
    'item_title',
    'title'
  ]) {
    assert.equal(redactedField in entryHome, false, `must redact ${redactedField} for original_chat_only entry`)
  }

  // Contract alignment in SKILL.md and BOT_PARENT_MCP_TOOLS
  assert.match(conversationGuide, /cross_chat_access/)
  assert.match(conversationGuide, /original_chat_only/)
  const toolsList = await rpcCall(info.mcpUrl, cfgHome.token, 'tools/list')
  const tools = toolsList.body.result.tools as Array<{ name: string; description: string }>
  const listToolDef = tools.find((x) => x.name === 'subagent_list')
  const sendToolDef = tools.find((x) => x.name === 'subagent_send')
  assert.match(listToolDef!.description, /original_chat_only/)
  assert.match(sendToolDef!.description, /original_chat_only/)
})

test('Round-2 P1-6: fast Turn-2 completion racing setPendingParentQuestion(null) preserves Turn-2 report mirror and cleanly arms auto-release', async (t) => {
  const state = createSharedState()
  const persistGate: { triggered: boolean; onClearStart: (() => void) | null; finishClear: (() => void) | null } = {
    triggered: false,
    onClearStart: null,
    finishClear: null
  }
  const { server } = createServer(t, state, {
    workerAutoReleaseMs: 80,
    botClosureCoalesceMs: 10,
    setPendingParentQuestionOverride: async (subagentId, question) => {
      if (subagentId === 'w-fast-t2' && question === null && !persistGate.triggered) {
        persistGate.triggered = true
        persistGate.onClearStart?.()
        await new Promise<void>((resolve) => {
          persistGate.finishClear = resolve
        })
      }
    }
  })

  const parent = makeBotSession('bot-fast-t2', { status: 'idle' })
  const worker = makeChildSession('w-fast-t2', parent.id, { status: 'running' })
  state.sessions.set(parent.id, parent)
  state.sessions.set(worker.id, worker)

  const info = await server.start()
  const pCfg = server.issueSessionConfig({ sessionId: parent.id, rootSessionId: parent.id, depth: 0, maxDepth: 2, ancestorIds: [] })!
  const wCfg = server.issueSessionConfig({ sessionId: worker.id, rootSessionId: parent.id, depth: 1, maxDepth: 2, ancestorIds: [parent.id] })!
  await server.notifyParentTurnCompleted(parent.id, [worker], true)

  const ask = await callTool(info.mcpUrl, wCfg.token, 'subagent_ask_parent', { question: 'Proceed with deploy?' })
  assert.equal(ask.isError, false)
  const qId = ask.data.question_id as string
  await waitFor(() => state.sentMessages.some((m) => m.sessionId === parent.id))

  let clearStarted!: () => void
  const clearStartedPromise = new Promise<void>((resolve) => {
    clearStarted = resolve
  })
  persistGate.onClearStart = clearStarted

  // Parent replies -> sendMessage starts Turn 2, then setPendingParentQuestion(null) pauses at persistGate
  parent.status = 'running'
  const replyPromise = callTool(info.mcpUrl, pCfg.token, 'subagent_reply', {
    question_id: qId,
    answer: 'Yes, deploy.'
  })
  await clearStartedPromise

  // Fast Turn 2 runs, reports completion (mirroring Turn-2 summary), and emits turn_completed BEFORE setPendingParentQuestion(null) finishes!
  server.notifyChildLifecycle(parent.id, worker.id, 'turn_preparing')
  const reportRes = await callTool(info.mcpUrl, wCfg.token, 'subagent_report_done', {
    outcome: 'succeeded',
    summary: 'Turn 2 deployed successfully'
  })
  assert.equal(reportRes.isError, false)
  worker.status = 'idle'
  worker.subagentReportDone = {
    outcome: 'succeeded',
    summary: 'Turn 2 deployed successfully',
    filesModified: [],
    reportedAt: '2026-12-29T00:05:00Z'
  }
  server.notifyChildLifecycle(parent.id, worker.id, 'turn_completed')

  // Clear mirror log right before allowing setPendingParentQuestion(null) to resolve
  state.mirrorEvents.length = 0
  parent.status = 'idle'
  persistGate.finishClear?.()

  const replyRes = await replyPromise
  assert.equal(replyRes.isError, false)

  // Verify resolvePendingParentQuestion did NOT emit { reason: 'parent_replied', messageOverride: null } (which would wipe Turn 2's report summary!)
  assert.equal(
    state.mirrorEvents.some((e) => e.reason === 'parent_replied' && e.messageOverride === null),
    false,
    'must not wipe Turn 2 report summary with messageOverride: null'
  )

  // Verify replayDeferredTurnCompletionIfTerminal cleanly settled parent AND armed + executed auto-release!
  await waitFor(() => state.releasedWorkerIds.includes(worker.id))
  assert.equal(worker.subagentMeta?.resourceState, 'released')
  assert.ok(
    state.sentMessages.some((m) => m.sessionId === parent.id && m.text.includes('Turn 2 deployed successfully')),
    'parent must receive Turn 2 settlement report after deferred replay'
  )
})

test('Round-2 P2-3: officeToolTitleParts and officeToolLabel provide clean localized headings for all OFFICE_TOOLS', (t) => {
  const prev = getMainLocale()
  t.after(() => setMainLocale(prev))

  for (const locale of ['en', 'zh-CN'] as const) {
    setMainLocale(locale)
    for (const toolName of Object.values(OFFICE_TOOLS)) {
      const parts = officeToolTitleParts(toolName)
      assert.ok(parts && parts.length > 0, `missing officeToolTitleParts for ${toolName}`)
      const label = officeToolLabel(toolName)
      assert.ok(label && label.trim().length > 0, `empty officeToolLabel for ${toolName} in ${locale}`)
      assert.ok(label.length <= 40, `officeToolLabel too long (${label}) for ${toolName} in ${locale}`)
      assert.ok(!/[.。]$/.test(label), `officeToolLabel must be a short heading, not an error sentence: ${label}`)
      assert.ok(!label.includes('main.'), `unresolved catalog key in ${label}`)
      assert.ok(!label.includes('office_'), `raw tool identifier leaked in ${label}`)
    }
  }
  assert.equal(officeToolTitleParts('unknown_tool'), undefined)
  assert.equal(officeToolLabel('unknown_tool'), undefined)
})
