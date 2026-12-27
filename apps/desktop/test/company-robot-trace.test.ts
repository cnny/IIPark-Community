import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { EmployeeTask } from '../src/shared/employees.js'
import type { LocalMessageBlock, LocalSession } from '../src/shared/types.js'
import { collectTaskRobots, readRobotTrace } from '../src/main/company/robot-trace.js'

function makeSession(overrides: Partial<LocalSession> & Pick<LocalSession, 'id'>): LocalSession {
  return {
    id: overrides.id,
    spaceKey: 'personal',
    projectId: 'proj-app',
    workspacePath: '/ws/app',
    worktreePath: null,
    worktreeBranch: null,
    agentType: 'codex',
    modelId: 'gpt-6.3',
    reasoningEffort: 'medium',
    serviceTier: 'default',
    permissionMode: 'ask',
    title: 'session',
    status: 'idle',
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    messages: [],
    queuedMessages: [],
    ...overrides
  } as LocalSession
}

describe('company/robot-trace', () => {
  it('collects workers and subagents across ALL worker sessions (not just primary) and routes worker / IIPark child / native traces accurately', async () => {
    const task: EmployeeTask = {
      id: 'task-multi',
      botId: 'bot-1',
      name: '小满',
      goal: '跨模块修复',
      mounts: [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
      sessionId: 'sess-primary',
      state: 'running',
      summary: '执行中',
      checks: [],
      evidence: [],
      options: [],
      history: [],
      rounds: 1,
      updatedAt: '2026-12-24T00:05:00.000Z',
      workers: [
        {
          id: 'w-1',
          title: '主修改',
          instruction: 'edit',
          dependsOn: [],
          readOnly: false,
          state: 'completed',
          sessionId: 'sess-primary',
          turnId: 'turn-w1',
          report: '已完成主修改'
        },
        {
          id: 'w-2',
          title: '独立复核',
          instruction: 'review',
          dependsOn: ['w-1'],
          readOnly: true,
          state: 'running',
          sessionId: 'sess-worker-2',
          turnId: 'turn-w2',
          report: '复核进行中'
        }
      ]
    }

    const sessions = new Map<string, LocalSession>([
      [
        'sess-primary',
        makeSession({
          id: 'sess-primary',
          worktreeBranch: 'feat/main',
          messages: [
            {
              id: 'turn-w1',
              role: 'assistant',
              createdAt: '2026-12-24T00:01:00.000Z',
              text: 'done',
              blocks: [{ type: 'text', id: 'b-w1', text: '主修改输出内容' }],
              subagents: [
                {
                  id: 'sub-iipark-1',
                  source: 'iipark',
                  title: 'IIPark 托管子代理',
                  status: 'completed',
                  agentType: 'codex',
                  childSessionId: 'sess-child-iipark'
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ],
      [
        'sess-worker-2',
        makeSession({
          id: 'sess-worker-2',
          worktreeBranch: 'feat/review',
          messages: [
            {
              id: 'turn-w2',
              role: 'assistant',
              createdAt: '2026-12-24T00:02:00.000Z',
              text: 'reviewing',
              blocks: [{ type: 'text', id: 'b-w2', text: '复核输出内容' }],
              subagents: [
                {
                  id: 'sub-native-on-w2',
                  source: 'native',
                  title: 'Worker2 原生子代理',
                  status: 'running',
                  agentType: 'codex',
                  blocks: [{ type: 'text', id: 'b-inline', text: 'inline fallback' }]
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ],
      [
        'sess-child-iipark',
        makeSession({
          id: 'sess-child-iipark',
          messages: [
            {
              id: 'child-m1',
              role: 'assistant',
              createdAt: '2026-12-24T00:01:30.000Z',
              text: 'child result',
              blocks: [{ type: 'text', id: 'b-child-1', text: 'IIPark 子会话真实日志' }]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ]
    ])

    const getScopedSession = async (id: string) => sessions.get(id) ?? null
    const traceCalls: { parentSessionId: string; subagentId: string }[] = []
    const readSubagentTrace = async (parentSessionId: string, subagentId: string): Promise<LocalMessageBlock[] | null> => {
      traceCalls.push({ parentSessionId, subagentId })
      if (parentSessionId === 'sess-worker-2' && subagentId === 'sub-native-on-w2') {
        return [{ type: 'text', id: 'b-hydrated', text: '原生磁盘水合轨迹' }]
      }
      return null
    }

    // 1. collectTaskRobots discovers BOTH workers AND subagents across primary + worker 2!
    const robots = await collectTaskRobots({ task, getScopedSession })
    assert.deepEqual(
      robots.map(r => `${r.robotId}:${r.source}:${r.state}`),
      [
        'w:w-1:worker:done',
        'w:w-2:worker:running',
        's:sub-iipark-1:subagent:done',
        's:sub-native-on-w2:native:running'
      ]
    )

    // 2. Worker trace reads scoped worker turn blocks + full report
    const w1Trace = await readRobotTrace({ task, robotId: 'w:w-1', getScopedSession, readSubagentTrace })
    assert.equal(w1Trace.source, 'worker')
    assert.equal(w1Trace.report, '已完成主修改')
    assert.equal(w1Trace.blocks.length, 1)
    assert.equal((w1Trace.blocks[0] as { text: string }).text, '主修改输出内容')

    // 3. IIPark managed subagent reads directly from childSessionId (NEVER calls readSubagentTrace!)
    const iiparkTrace = await readRobotTrace({ task, robotId: 's:sub-iipark-1', getScopedSession, readSubagentTrace })
    assert.equal(iiparkTrace.source, 'subagent')
    assert.equal(iiparkTrace.sessionId, 'sess-child-iipark')
    assert.equal(iiparkTrace.blocks.length, 1)
    assert.equal((iiparkTrace.blocks[0] as { text: string }).text, 'IIPark 子会话真实日志')
    assert.equal(traceCalls.length, 0)

    // 4. Native subagent on worker-2 calls readSubagentTrace with TRUE parentSessionId ('sess-worker-2', NOT 'sess-primary')!
    const nativeTrace = await readRobotTrace({ task, robotId: 's:sub-native-on-w2', getScopedSession, readSubagentTrace })
    assert.equal(nativeTrace.source, 'native')
    assert.equal(nativeTrace.sessionId, 'sess-worker-2')
    assert.deepEqual(traceCalls, [{ parentSessionId: 'sess-worker-2', subagentId: 'sub-native-on-w2' }])
    assert.equal((nativeTrace.blocks[0] as { text: string }).text, '原生磁盘水合轨迹')
  })

  it('P1-6 + P2-2: returns empty blocks for queued workers without stealing primary history/branch, isolates unowned turns, and maps interrupted subagents to failed', async () => {
    const task: EmployeeTask = {
      id: 'task-queued-worker',
      botId: 'bot-1',
      name: '小满',
      goal: '排队执行验证',
      mounts: [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
      sessionId: 'sess-primary',
      state: 'running',
      summary: '执行中',
      checks: [],
      evidence: [],
      options: [],
      history: [],
      rounds: 1,
      updatedAt: '2026-12-24T00:05:00.000Z',
      workers: [
        {
          id: 'w-queued-nosess',
          title: '未绑定会话排队工',
          instruction: 'wait',
          dependsOn: [],
          readOnly: true,
          state: 'queued'
        },
        {
          id: 'w-queued-bound',
          title: '已绑定主会话排队工',
          instruction: 'wait',
          dependsOn: [],
          readOnly: true,
          state: 'queued',
          sessionId: 'sess-primary'
        },
        {
          id: 'w-interrupted-sub',
          title: '已运行工',
          instruction: 'run',
          dependsOn: [],
          readOnly: false,
          state: 'running',
          sessionId: 'sess-w-run',
          turnId: 'turn-run-1'
        }
      ]
    }

    const sessions = new Map<string, LocalSession>([
      [
        'sess-primary',
        makeSession({
          id: 'sess-primary',
          employeeTaskId: 'task-queued-worker',
          worktreeBranch: 'feat/primary-branch',
          messages: [
            {
              id: 'hist-turn-old',
              role: 'assistant',
              employeeMode: true,
              createdAt: '2026-12-24T00:00:30.000Z',
              text: 'old assistant reply',
              blocks: [{ type: 'text', id: 'b-old', text: '主会话历史助手回复（绝不应泄露给排队 worker）' }],
              subagents: [
                {
                  id: 'sub-old-leak',
                  source: 'native',
                  title: '历史子代理',
                  status: 'completed'
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ],
      [
        'sess-w-run',
        makeSession({
          id: 'sess-w-run',
          employeeTaskId: 'task-queued-worker',
          messages: [
            {
              id: 'turn-run-1',
              role: 'assistant',
              employeeMode: true,
              createdAt: '2026-12-24T00:01:00.000Z',
              text: 'running',
              blocks: [{ type: 'text', id: 'b-run', text: '真实运行轮次' }],
              subagents: [
                {
                  id: 'sub-interrupted',
                  source: 'native',
                  title: '中断子代理',
                  status: 'interrupted',
                  agentType: 'codex'
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ]
    ])

    const getScopedSession = async (id: string) => sessions.get(id) ?? null

    // Queued worker with no sessionId -> empty blocks, NO stolen primary sessionId/branch/error!
    const traceNoSess = await readRobotTrace({ task, robotId: 'w:w-queued-nosess', getScopedSession })
    assert.deepEqual(traceNoSess.blocks, [])
    assert.equal(traceNoSess.sessionId, undefined)
    assert.equal(traceNoSess.branch, undefined)
    assert.equal(traceNoSess.error, undefined)

    // Queued worker bound to sess-primary with NO turnIds -> empty blocks (NEVER dumps hist-turn-old)!
    const traceBound = await readRobotTrace({ task, robotId: 'w:w-queued-bound', getScopedSession })
    assert.deepEqual(traceBound.blocks, [])

    // collectTaskRobots: no primary sessionId/branch stolen for w-queued-nosess, no sub-old-leak, interrupted -> failed!
    const robots = await collectTaskRobots({ task, getScopedSession })
    const queuedEntry = robots.find(r => r.robotId === 'w:w-queued-nosess')!
    assert.equal(queuedEntry.sessionId, undefined)
    assert.equal(queuedEntry.branch, undefined)
    assert.equal(robots.some(r => r.robotId === 's:sub-old-leak'), false)
    const interruptedEntry = robots.find(r => r.robotId === 's:sub-interrupted')!
    assert.equal(interruptedEntry.state, 'failed')
  })

  it('P1-6 Round 2: never falls back to scanning employeeMode turns when the only primary-bound worker was cancelled, and shares the exact allowed set between list and trace', async () => {
    const task: EmployeeTask = {
      id: 'task-cancelled-prior',
      botId: 'bot-1',
      name: '小满',
      goal: '取消轮次隔离验证',
      mounts: [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
      sessionId: 'sess-primary',
      state: 'running',
      summary: '等待下一名 worker 执行',
      checks: [],
      evidence: [],
      options: [],
      history: [],
      rounds: 2,
      updatedAt: '2026-12-24T00:08:00.000Z',
      workers: [
        {
          id: 'w-cancelled',
          title: '已取消轮次',
          instruction: 'old',
          dependsOn: [],
          readOnly: true,
          state: 'cancelled',
          sessionId: 'sess-primary',
          turnId: 'turn-cancelled'
        },
        {
          id: 'w-queued-next',
          title: '新排队工',
          instruction: 'new',
          dependsOn: [],
          readOnly: true,
          state: 'queued'
        },
        {
          id: 'w-active',
          title: '当前运行工',
          instruction: 'active',
          dependsOn: [],
          readOnly: false,
          state: 'running',
          sessionId: 'sess-w-active',
          turnId: 'turn-active'
        }
      ]
    }

    const sessions = new Map<string, LocalSession>([
      [
        'sess-primary',
        makeSession({
          id: 'sess-primary',
          employeeTaskId: 'task-cancelled-prior',
          messages: [
            {
              id: 'turn-cancelled',
              role: 'assistant',
              employeeMode: true,
              createdAt: '2026-12-24T00:01:00.000Z',
              text: 'cancelled turn',
              blocks: [{ type: 'text', id: 'b-c', text: '已取消轮次正文' }],
              subagents: [
                {
                  id: 'prior',
                  source: 'native',
                  title: '取消轮次旧子代理',
                  status: 'completed',
                  blocks: [{ type: 'text', id: 'b-prior', text: '绝不可泄露的取消轮次子代理正文' }]
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ],
      [
        'sess-w-active',
        makeSession({
          id: 'sess-w-active',
          employeeTaskId: 'task-cancelled-prior',
          messages: [
            {
              id: 'turn-active',
              role: 'assistant',
              employeeMode: true,
              createdAt: '2026-12-24T00:02:00.000Z',
              text: 'active turn',
              blocks: [{ type: 'text', id: 'b-a', text: '活跃轮次正文' }],
              subagents: [
                {
                  id: 'sub-cancelled-status',
                  source: 'native',
                  title: '已取消子代理',
                  status: 'cancelled',
                  blocks: [{ type: 'text', id: 'b-sub-c', text: '不应被详情读取' }]
                },
                {
                  id: 'sub-live',
                  source: 'native',
                  title: '正常活跃子代理',
                  status: 'running',
                  blocks: [{ type: 'text', id: 'b-sub-live', text: '正常子代理输出' }]
                }
              ]
            } as unknown as LocalSession['messages'][number]
          ]
        })
      ]
    ])

    const getScopedSession = async (id: string) => sessions.get(id) ?? null

    // List MUST exclude w-cancelled, s:prior, and s:sub-cancelled-status!
    const robots = await collectTaskRobots({ task, getScopedSession })
    assert.deepEqual(
      robots.map(r => r.robotId),
      ['w:w-queued-next', 'w:w-active', 's:sub-live']
    )

    // Trace MUST share the exact same allowed set: s:prior, w:w-cancelled, and s:sub-cancelled-status all return not found / empty!
    const priorTrace = await readRobotTrace({ task, robotId: 's:prior', getScopedSession })
    assert.deepEqual(priorTrace.blocks, [])
    assert.match(priorTrace.error ?? '', /not found/i)

    const cancelledWorkerTrace = await readRobotTrace({ task, robotId: 'w:w-cancelled', getScopedSession })
    assert.deepEqual(cancelledWorkerTrace.blocks, [])
    assert.match(cancelledWorkerTrace.error ?? '', /not found/i)

    const cancelledSubTrace = await readRobotTrace({ task, robotId: 's:sub-cancelled-status', getScopedSession })
    assert.deepEqual(cancelledSubTrace.blocks, [])
    assert.match(cancelledSubTrace.error ?? '', /not found/i)

    const liveSubTrace = await readRobotTrace({ task, robotId: 's:sub-live', getScopedSession })
    assert.equal(liveSubTrace.blocks.length, 1)
    assert.equal((liveSubTrace.blocks[0] as { text: string }).text, '正常子代理输出')
  })

  it('queued worker without worker.config falls back to task.config.agentType in both list and trace', async () => {
    const task: EmployeeTask = {
      id: 'task-queued-agent-fallback',
      botId: 'bot-1',
      name: '阿澄',
      goal: '排队工位代理兜底',
      mounts: [],
      sessionId: 'sess-primary',
      config: {
        agentType: 'codex',
        modelId: 'gpt-6.3-astra',
        reasoningEffort: 'low',
        serviceTier: 'default',
        permissionMode: 'full_auto'
      },
      state: 'running',
      summary: '排队中',
      checks: [],
      evidence: [],
      options: [],
      history: [],
      rounds: 1,
      updatedAt: '2026-12-24T00:05:00.000Z',
      workers: [
        {
          id: 'w-q-fallback',
          title: '待执行工位',
          instruction: 'wait',
          dependsOn: [],
          readOnly: true,
          state: 'queued'
        }
      ]
    }
    const getScopedSession = async () => null
    const robots = await collectTaskRobots({ task, getScopedSession })
    assert.equal(robots[0]?.agentType, 'codex')
    const trace = await readRobotTrace({ task, robotId: 'w:w-q-fallback', getScopedSession })
    assert.equal(trace.agentType, 'codex')
  })
})
