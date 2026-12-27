import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { EmployeeSnapshot, EmployeeTask } from '../src/shared/employees.js'
import type { LocalSession } from '../src/shared/types.js'
import { collectTaskRobots } from '../src/main/company/robot-trace.js'
import { createCompanyService } from '../src/main/company/service.js'
import { buildTaskDetail } from '../src/main/company/task-detail.js'

function makeTask(overrides: Partial<EmployeeTask> = {}): EmployeeTask {
  return {
    id: 'task-1',
    botId: 'bot-1',
    name: '小满',
    goal: '完成多项目联调与回归测试',
    title: '多项目联调',
    mounts: [
      { projectId: 'proj-app', access: 'write', mountedBy: 'boss' },
      { projectId: 'proj-api', access: 'read', mountedBy: 'employee', reason: '核对接口返回结构' }
    ],
    sessionId: 'sess-main',
    state: 'running',
    summary: '正在验证接口返回',
    checks: ['✓ 修改客户端逻辑 [1]', '○ 补齐服务端只读核对'],
    evidence: ['[1] modified src/index.ts'],
    moves: [{ finding: '需要核对 API 字段', action: '只读挂载 proj-api' }],
    options: [],
    history: [
      { at: '2026-12-23T17:00:00.000Z', text: '排队中', state: 'queued' },
      { at: '2026-12-23T17:01:00.000Z', text: '执行中', state: 'running' }
    ],
    workers: [
      {
        id: 'w-main',
        title: '主会话排查',
        instruction: '先核对主会话上下文',
        dependsOn: [],
        readOnly: true,
        state: 'completed',
        sessionId: 'sess-main',
        turnId: 'm-1'
      },
      {
        id: 'w-1',
        title: '核对接口',
        instruction: '只读检查',
        dependsOn: [],
        readOnly: true,
        state: 'running',
        sessionId: 'sess-w-1',
        turnId: 'm-w1-1',
        report: 'x'.repeat(600)
      }
    ],
    messages: [{ id: 'msg-1', role: 'owner', text: '进度如何？', at: '2026-12-23T17:02:00.000Z' }],
    responding: false,
    rounds: 1,
    updatedAt: '2026-12-23T17:02:00.000Z',
    ...overrides
  }
}

test('buildTaskDetail + collectTaskRobots aggregates checks, unified robots across primary & worker sessions, messages, and controls', async () => {
  const sessions = new Map<string, LocalSession>([
    [
      'sess-main',
      {
        id: 'sess-main',
        spaceKey: 'personal',
        employeeTaskId: 'task-1',
        messages: [
          {
            id: 'm-1',
            role: 'assistant',
            createdAt: '2026-12-23T17:01:30.000Z',
            employeeMode: true,
            blocks: [],
            subagents: [
              {
                id: 'sub-1',
                source: 'iipark',
                title: '子代理排查',
                status: 'running',
                agentType: 'codex',
                worktreeBranch: 'wt/sub-1',
                childSessionId: 'sess-sub-1'
              },
              {
                // Duplicate of worker session must be skipped
                id: 'sub-dup-worker',
                source: 'iipark',
                title: '重复 worker',
                status: 'running',
                childSessionId: 'sess-w-1'
              }
            ]
          },
          {
            // Post-takeover human turn MUST be excluded
            id: 'm-takeover-human',
            role: 'assistant',
            createdAt: '2026-12-23T17:05:00.000Z',
            blocks: [],
            subagents: [
              {
                id: 'sub-post-takeover',
                source: 'iipark',
                title: '接管后人工子代理不应混入',
                status: 'running',
                childSessionId: 'sess-human-sub'
              }
            ]
          }
        ]
      } as unknown as LocalSession
    ],
    [
      'sess-w-1',
      {
        id: 'sess-w-1',
        spaceKey: 'personal',
        employeeTaskId: 'task-1',
        worktreeBranch: 'feat/w1',
        messages: [
          {
            id: 'm-w1-1',
            role: 'assistant',
            createdAt: '2026-12-23T17:01:45.000Z',
            employeeMode: true,
            blocks: [],
            subagents: [
              {
                id: 'nat-from-worker',
                source: 'native',
                title: 'Worker #2 原生子代理',
                status: 'completed',
                agentType: 'codex'
              }
            ]
          }
        ]
      } as unknown as LocalSession
    ]
  ])

  const task = makeTask()
  const robots = await collectTaskRobots({
    task,
    getScopedSession: async id => sessions.get(id) ?? null
  })

  const live = Array.from({ length: 25 }, (_, i) => ({
    at: 1000 + i,
    kind: 'read' as const,
    title: `read file #${i}`,
    status: 'completed' as const
  }))

  const detail = buildTaskDetail({ task, robots, live })
  assert.deepEqual(detail.summary.mounts.map(m => m.projectId), ['proj-app', 'proj-api'])
  assert.equal(detail.checks.length, 2)
  assert.equal(detail.checks[0]!.met, true)
  assert.equal(detail.checks[1]!.met, false)
  assert.equal(detail.live.length, 20)

  // Unified robots includes workers + primary IIPark subagent + worker-session native subagent (no duplicates, no post-takeover)
  assert.deepEqual(
    detail.robots.map(r => r.robotId),
    ['w:w-main', 'w:w-1', 's:sub-1', 's:nat-from-worker']
  )
  assert.equal(detail.robots[1]!.source, 'worker')
  assert.equal(detail.robots[1]!.report?.length, 400)
  assert.equal(detail.robots[1]!.branch, 'feat/w1')
  assert.equal(detail.robots[2]!.source, 'subagent')
  assert.equal(detail.robots[2]!.branch, 'wt/sub-1')
  assert.equal(detail.robots[3]!.source, 'native')
  assert.equal(detail.messages.length, 1)
  assert.equal(detail.messages[0]!.id, 'msg-1')

  // Controls match LocalEmployees.control() guards
  assert.deepEqual(detail.controls, {
    message: true,
    instruct: false,
    pause: true,
    resume: false,
    stop: true,
    takeover: true
  })

  const paused = buildTaskDetail({ task: makeTask({ state: 'paused' }) })
  assert.deepEqual(paused.controls, {
    message: true,
    instruct: true,
    pause: false,
    resume: true,
    stop: true,
    takeover: true
  })

  const delivered = buildTaskDetail({ task: makeTask({ state: 'delivered', responding: true }) })
  assert.deepEqual(delivered.controls, {
    message: false,
    instruct: false,
    pause: false,
    resume: false,
    stop: false,
    takeover: false
  })
})

test('CompanyService.taskDetail, robotTrace, and briefing enforce cross-space isolation and route all 3 robot trace sources', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'iipark-task-detail-space-'))
  try {
    const taskForeign = makeTask({
      id: 'task-foreign',
      sessionId: 'sess-moved',
      workers: [
        {
          id: 'w-f1',
          title: '跨空间分支',
          instruction: '检查',
          dependsOn: [],
          readOnly: true,
          state: 'completed',
          sessionId: 'sess-moved',
          turnId: 'm-ent-1'
        }
      ]
    })
    const taskLocal = makeTask({
      id: 'task-local',
      sessionId: 'sess-local',
      workers: [
        {
          id: 'w-l1',
          title: '本地执行',
          instruction: '执行检查',
          dependsOn: [],
          readOnly: true,
          state: 'completed',
          sessionId: 'sess-local-w1',
          turnId: 'm-w1',
          report: 'worker report ok'
        }
      ]
    })
    const empSnap: EmployeeSnapshot = {
      spaceKey: 'personal',
      tasks: [taskForeign, taskLocal]
    }

    const sessions = new Map<string, LocalSession>([
      [
        'sess-moved',
        {
          id: 'sess-moved',
          spaceKey: 'enterprise/team-secret',
          projectId: 'proj-enterprise-secret',
          workspacePath: '/enterprise/secret-repo',
          worktreeBranch: 'enterprise/secret-branch',
          employeeTaskId: 'task-foreign',
          messages: [
            {
              id: 'm-ent-1',
              role: 'assistant',
              createdAt: '2026-12-23T17:10:00.000Z',
              employeeMode: true,
              blocks: [{ type: 'text', id: 'b-secret', text: 'TOP SECRET' }],
              subagents: [
                {
                  id: 'sub-ent-leak',
                  source: 'iipark',
                  title: '企业空间涉密子代理',
                  status: 'running',
                  childSessionId: 'sess-ent-child'
                }
              ]
            }
          ]
        } as unknown as LocalSession
      ],
      [
        'sess-local',
        {
          id: 'sess-local',
          spaceKey: 'personal',
          employeeTaskId: 'task-local',
          messages: []
        } as unknown as LocalSession
      ],
      [
        'sess-local-w1',
        {
          id: 'sess-local-w1',
          spaceKey: 'personal',
          employeeTaskId: 'task-local',
          messages: [
            {
              id: 'm-w1',
              role: 'assistant',
              createdAt: '2026-12-23T17:10:00.000Z',
              employeeMode: true,
              blocks: [{ type: 'text', id: 'b-w1', text: 'Worker turn output' }],
              subagents: [
                {
                  id: 'sub-iipark',
                  source: 'iipark',
                  title: 'IIPark 子代理',
                  status: 'completed',
                  childSessionId: 'sess-iipark-child'
                },
                {
                  id: 'sub-native',
                  source: 'native',
                  title: '原生子代理',
                  status: 'completed',
                  agentType: 'codex'
                }
              ]
            }
          ]
        } as unknown as LocalSession
      ],
      [
        'sess-iipark-child',
        {
          id: 'sess-iipark-child',
          spaceKey: 'personal',
          messages: [
            {
              id: 'm-child-1',
              role: 'assistant',
              createdAt: '2026-12-23T17:11:00.000Z',
              blocks: [{ type: 'text', id: 'b-child', text: 'Child session trace output' }]
            }
          ]
        } as unknown as LocalSession
      ]
    ])

    const nativeTraceCalls: Array<{ parentSessionId: string; subagentId: string }> = []
    const service = createCompanyService({
      spaceKey: 'personal',
      root: dir,
      zh: () => true,
      canUse: () => true,
      broadcast: () => undefined,
      listProjects: () => [],
      employees: {
        view: () => structuredClone(empSnap),
        command: async () => structuredClone(empSnap)
      },
      engine: {
        getSession: async id => (sessions.has(id) ? structuredClone(sessions.get(id)!) : null),
        readSubagentTrace: async (parentSessionId, subagentId) => {
          nativeTraceCalls.push({ parentSessionId, subagentId })
          return [{ type: 'text', id: 'b-native', text: 'Hydrated native subagent trace' }]
        },
        runFastUtilityTurn: async () => ({
          ok: false,
          text: '',
          error: 'unused',
          agentType: 'codex',
          modelId: null,
          reasoningEffort: null,
          latencyMs: 0
        })
      }
    })

    // Foreign-space subagent is never leaked; foreign worker trace returns empty blocks + error; briefing rejects
    const foreignDetail = await service.taskDetail('task-foreign')
    assert.equal(foreignDetail.robots.some(r => r.robotId === 's:sub-ent-leak'), false)
    const foreignWorkerTrace = await service.robotTrace('task-foreign', 'w:w-f1')
    assert.equal(foreignWorkerTrace.blocks.length, 0)
    assert.ok(foreignWorkerTrace.error)
    await assert.rejects(() => service.briefing('task-foreign'), /跨空间|会话|session|space/i)

    // Local task robotTrace routes all 3 sources accurately!
    const wTrace = await service.robotTrace('task-local', 'w:w-l1')
    assert.equal(wTrace.source, 'worker')
    assert.equal(wTrace.blocks.length, 1)
    assert.equal(wTrace.report, 'worker report ok')

    const subTrace = await service.robotTrace('task-local', 's:sub-iipark')
    assert.equal(subTrace.source, 'subagent')
    assert.equal(subTrace.sessionId, 'sess-iipark-child')
    assert.equal(subTrace.blocks.length, 1)

    const natTrace = await service.robotTrace('task-local', 's:sub-native')
    assert.equal(natTrace.source, 'native')
    assert.equal(natTrace.blocks.length, 1)
    assert.deepEqual(nativeTraceCalls, [{ parentSessionId: 'sess-local-w1', subagentId: 'sub-native' }])

    service.dispose()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
