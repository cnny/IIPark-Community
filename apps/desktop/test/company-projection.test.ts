import assert from 'node:assert/strict'
import test from 'node:test'
import type { CompanyStreamEvent } from '../src/shared/company.js'
import type { EmployeeSnapshot, EmployeeTask } from '../src/shared/employees.js'
import { CompanyRuntimeProjection, subagentRobotState } from '../src/main/company/projection.js'

const ACTIVE_BOTS = ['bot-1']

function baseTask(overrides: Partial<EmployeeTask> = {}): EmployeeTask {
  return {
    id: 'task-1',
    botId: 'bot-1',
    name: '小满',
    goal: '实现接见台宽屏布局',
    title: '接见台布局',
    mounts: [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
    sessionId: 'sess-1',
    state: 'running',
    summary: '正在修改组件',
    checks: ['✓ 搭好网格 [1]', '○ 补单测'],
    evidence: [],
    options: [],
    workers: [
      {
        id: 'w-1',
        title: '修改样式',
        instruction: '更新样式',
        dependsOn: [],
        readOnly: false,
        state: 'running',
        sessionId: 'sess-w-1'
      }
    ],
    history: [{ at: '2026-12-23T17:00:00.000Z', text: '执行中', state: 'running' }],
    rounds: 1,
    updatedAt: '2026-12-23T17:00:00.000Z',
    ...overrides
  }
}

function baseSnapshot(tasks: EmployeeTask[]): EmployeeSnapshot {
  return {
    spaceKey: 'personal',
    tasks
  }
}

test('projection decouples business tasks events from canvas presence, coalesces 100 deltas into 1 frame, and redacts secrets', async () => {
  const events: CompanyStreamEvent[] = []
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => clock,
    frameWindowMs: 25
  })

  try {
    // Initially presence is false: syncEmployees MUST emit both tasks and queue immediately, but 0 canvas frames!
    proj.syncEmployees(baseSnapshot([baseTask()]), ACTIVE_BOTS)
    await new Promise(r => setTimeout(r, 50))
    assert.equal(events.filter(e => e.type === 'frame').length, 0)
    assert.equal(events.filter(e => e.type === 'tasks').length, 1)
    assert.equal(events.filter(e => e.type === 'queue').length, 1)
    const seqWhileHidden = proj.currentSeq()

    // Agent events while hidden still track state but emit 0 frames and consume 0 seq
    for (let i = 0; i < 20; i++) {
      proj.onAgentEvent({
        type: 'text_delta',
        sessionId: 'sess-1',
        messageId: 'm-1',
        blockId: 'b-1',
        delta: `chunk-${i}`
      })
    }
    await new Promise(r => setTimeout(r, 50))
    assert.equal(proj.currentSeq(), seqWhileHidden)
    assert.equal(events.filter(e => e.type === 'frame').length, 0)

    // Turn presence on and fire 100 rapid text_delta / tool events -> coalesced into 1 frame
    proj.setPresence(true)
    events.length = 0
    clock += 100
    proj.onAgentEvent({
      type: 'tool_call_started',
      sessionId: 'sess-w-1',
      messageId: 'm-1',
      blockId: 't-1',
      name: 'run_command',
      title: 'npm test -- secret=sk-12345678901234567890123456789012'
    })
    for (let i = 0; i < 100; i++) {
      proj.onAgentEvent({
        type: 'text_delta',
        sessionId: 'sess-1',
        messageId: 'm-1',
        blockId: 'b-1',
        delta: `d${i}`
      })
    }
    await new Promise(r => setTimeout(r, 60))
    const frames = events.filter(e => e.type === 'frame')
    assert.equal(frames.length, 1)

    // Idle afterwards -> 0 additional frames
    await new Promise(r => setTimeout(r, 60))
    assert.equal(events.filter(e => e.type === 'frame').length, 1)

    // Live ring buffer redacted secrets
    const live = proj.getLiveEvents('task-1')
    assert.ok(live.length >= 1)
    assert.ok(!live[0]!.title.includes('sk-1234567890'))
  } finally {
    proj.dispose()
  }
})

test('projection handles robot done->gone, cancelled->direct gone, subagent states & live tools, and the 24h completed window', async () => {
  const events: CompanyStreamEvent[] = []
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => clock,
    frameWindowMs: 20
  })

  try {
    proj.setPresence(true)
    const oldUnackedDelivered = baseTask({
      id: 'task-old-unacked',
      state: 'delivered',
      workers: [],
      summary: '48 小时前已完成交付但尚未确认',
      updatedAt: new Date(clock - 48 * 3600 * 1000).toISOString(),
      history: [{ at: new Date(clock - 48 * 3600 * 1000).toISOString(), text: '完成', state: 'delivered' }]
    })
    const activeTask = baseTask({
      id: 'task-1',
      workers: [
        { id: 'w-1', title: '执行 1', instruction: 'i1', dependsOn: [], readOnly: false, state: 'running', sessionId: 'sess-w-1' },
        { id: 'w-2', title: '执行 2', instruction: 'i2', dependsOn: [], readOnly: true, state: 'queued' }
      ],
      messages: [{ id: 'm-1', role: 'owner', text: '第一问', at: '2026-12-23T17:00:00.000Z' }],
      responding: false
    })
    const recentDelivered = baseTask({
      id: 'task-recent-deliv',
      state: 'delivered',
      workers: [],
      summary: '刚刚交付待验收',
      updatedAt: new Date(clock - 10_000).toISOString(),
      history: [{ at: new Date(clock - 10_000).toISOString(), text: '完成', state: 'delivered' }]
    })
    const finishing = { ...recentDelivered, state: 'reviewing' as const }
    proj.seedEmployees(baseSnapshot([{ ...oldUnackedDelivered, state: 'reviewing' }, finishing]), ACTIVE_BOTS)
    proj.syncEmployees(baseSnapshot([activeTask, oldUnackedDelivered, finishing]), ACTIVE_BOTS)
    await new Promise(r => setTimeout(r, 40))

    // Old results leave the active projection without a reception visit.
    assert.equal(proj.getTasks().some(t => t.taskId === 'task-old-unacked'), false)
    assert.equal(proj.getQueue().some(q => q.id === 'task-old-unacked'), false)
    assert.equal(proj.getRecentCompleted().some(t => t.taskId === 'task-old-unacked'), false)
    assert.equal(events.some(e => e.type === 'tasks' && e.goneTasks?.includes('task-old-unacked')), true)
    assert.equal(proj.getTasks().some(t => t.taskId === 'task-recent-deliv'), true)

    // Subagent attached via parentSessionId; duplicate of worker session ignored
    proj.onAgentEvent({
      type: 'subagent_updated',
      sessionId: 'sess-child-1',
      parentSessionId: 'sess-1',
      messageId: 'm-sub',
      agent: {
        id: 'sub-1',
        source: 'iipark',
        title: '独立排查',
        status: 'requires_action',
        agentType: 'codex',
        worktreeBranch: 'wt/sub-1',
        childSessionId: 'sess-child-1'
      }
    })
    proj.onAgentEvent({
      type: 'subagent_updated',
      sessionId: 'sess-w-1',
      parentSessionId: 'sess-1',
      messageId: 'm-dup',
      agent: {
        id: 'sub-dup',
        source: 'iipark',
        title: '重复 worker',
        status: 'running',
        childSessionId: 'sess-w-1'
      }
    })
    assert.equal(
      proj.getRobots().some(r => r.id === 's:sub-1' && r.state === 'asking' && r.branch === 'wt/sub-1' && r.workspaceMode === 'isolated'),
      true
    )
    assert.equal(proj.getRobots().some(r => r.id === 's:sub-dup'), false)

    // Tool call inside child subagent session updates s:sub-1 tool class and live buffer
    proj.onAgentEvent({
      type: 'tool_call_started',
      sessionId: 'sess-child-1',
      messageId: 'm-child',
      blockId: 'tc-child',
      name: 'grep_search',
      title: 'grep auth'
    })
    assert.equal(proj.getRobots().find(r => r.id === 's:sub-1')?.tool, 'read')

    // Subagent 'errored' -> failed, 'shutdown' -> gone
    proj.onAgentEvent({
      type: 'subagent_updated',
      sessionId: 'sess-child-2',
      parentSessionId: 'sess-1',
      messageId: 'm-sub-2',
      agent: {
        id: 'sub-err',
        source: 'native',
        title: '原生错误子代理',
        status: 'errored',
        agentType: 'codex'
      }
    })
    assert.equal(proj.getRobots().find(r => r.id === 's:sub-err')?.state, 'failed')

    // Worker w-1 completes -> emitted once as 'done', then removed via 'gone' on next frame;
    // Worker w-2 cancelled -> directly 'gone' without done/failed
    events.length = 0
    proj.syncEmployees(
      baseSnapshot([
        baseTask({
          id: 'task-1',
          workers: [
            { id: 'w-1', title: '执行 1', instruction: 'i1', dependsOn: [], readOnly: false, state: 'completed', sessionId: 'sess-w-1' },
            { id: 'w-2', title: '执行 2', instruction: 'i2', dependsOn: [], readOnly: true, state: 'cancelled' }
          ],
          messages: [
            { id: 'm-1', role: 'owner', text: '第一问', at: '2026-12-23T17:00:00.000Z' },
            { id: 'm-2', role: 'employee', text: '第一答', at: '2026-12-23T17:00:05.000Z' }
          ],
          responding: false
        }),
        oldUnackedDelivered,
        recentDelivered
      ]),
      ACTIVE_BOTS
    )
    await new Promise(r => setTimeout(r, 80))

    // A new delivery moves straight to recentCompleted and never joins the queue.
    assert.equal(proj.getTasks().some(t => t.taskId === 'task-old-unacked'), false)
    assert.equal(proj.getTasks().some(t => t.taskId === 'task-recent-deliv'), false)
    assert.equal(proj.getRecentCompleted().some(t => t.taskId === 'task-recent-deliv'), true)
    const tasksEvt = events.find((e): e is Extract<CompanyStreamEvent, { type: 'tasks' }> => e.type === 'tasks')
    assert.ok(tasksEvt)
    assert.equal(proj.getQueue().some(q => q.id === 'task-recent-deliv'), false)
    assert.ok(tasksEvt.goneTasks?.includes('task-recent-deliv'))
    assert.ok(tasksEvt.recentCompleted?.some(t => t.taskId === 'task-recent-deliv'))

    // task_chat emitted immediately on message change
    const chatEvt = events.find(e => e.type === 'task_chat')
    assert.ok(chatEvt && chatEvt.type === 'task_chat')
    assert.equal(chatEvt.messages.length, 2)

    // Capacity changed (workers 1 -> 0) -> emitted queue event
    assert.ok(events.some(e => e.type === 'queue' && e.capacity.workers.used === 0))

    // w-1 appeared as done on frame 1 and in gone on frame 2; w-2 appeared in gone directly
    const frames = events.filter((e): e is Extract<CompanyStreamEvent, { type: 'frame' }> => e.type === 'frame')
    assert.ok(frames.length >= 2)
    assert.ok(frames[0]!.robots?.some(r => r.id === 'w:w-1' && r.state === 'done'))
    assert.ok(frames[0]!.gone?.includes('w:w-2'))
    assert.ok(frames[1]!.gone?.includes('w:w-1'))

    // Rate-limit failure parses retryAt
    clock += 1000
    proj.onAgentEvent({
      type: 'turn_failed',
      sessionId: 'sess-1',
      error: '429 Too Many Requests, retry after 45s'
    })
    const actor = proj.getActors().find(a => a.botId === 'bot-1')
    assert.equal(actor?.activity, 'rate_limited')
    assert.equal(actor?.retryAt, clock + 45_000)

    // Verify strictly monotonic seq across all emitted events
    for (let i = 1; i < events.length; i++) {
      assert.ok(events[i]!.seq > events[i - 1]!.seq)
    }
  } finally {
    proj.dispose()
  }
})

test('hidden presence drops transient animation pulses immediately without accumulating unboundedly', async () => {
  const events: CompanyStreamEvent[] = []
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => clock,
    frameWindowMs: 20
  })
  try {
    proj.syncEmployees(baseSnapshot([baseTask()]), ACTIVE_BOTS)
    const seqBefore = proj.currentSeq()

    for (let i = 0; i < 500; i++) {
      proj.onAgentEvent({
        type: 'tool_call_completed',
        sessionId: 'sess-w-1',
        messageId: 'm-1',
        blockId: `b-${i}`,
        status: 'completed'
      })
      proj.onAgentEvent({
        type: 'file_changed',
        sessionId: 'sess-w-1',
        messageId: 'm-1',
        change: { id: `c-${i}`, kind: 'edit', path: `file-${i}.ts` }
      })
    }

    await new Promise(r => setTimeout(r, 40))
    assert.equal(proj.currentSeq(), seqBefore)
    assert.equal(events.filter(e => e.type === 'frame').length, 0)

    proj.setPresence(true)
    proj.flushFrame()
    const frames = events.filter((e): e is Extract<CompanyStreamEvent, { type: 'frame' }> => e.type === 'frame')
    assert.equal(frames.reduce((sum, f) => sum + (f.pulses?.length ?? 0), 0), 0)
  } finally {
    proj.dispose()
  }
})

test('seedEmployees initializes baseline silently without emitting events, while subsequent syncEmployees emits task_chat', () => {
  const events: CompanyStreamEvent[] = []
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => 1_766_510_400_000,
    frameWindowMs: 20
  })
  try {
    proj.seedEmployees(
      baseSnapshot([
        baseTask({
          id: 'task-chat-1',
          messages: [{ id: 'm-1', role: 'owner', text: '第一问', at: '2026-12-23T17:00:00.000Z' }],
          responding: false
        })
      ]),
      ACTIVE_BOTS
    )
    assert.equal(events.length, 0)
    assert.equal(proj.currentSeq(), 0)

    const updatedSnap = baseSnapshot([
      baseTask({
        id: 'task-chat-1',
        messages: [
          { id: 'm-1', role: 'owner', text: '第一问', at: '2026-12-23T17:00:00.000Z' },
          { id: 'm-2', role: 'employee', text: '新回复正常推送', at: '2026-12-23T17:00:05.000Z' }
        ],
        responding: false
      })
    ])
    proj.syncEmployees(updatedSnap, ACTIVE_BOTS)
    const chatEvents = events.filter((e): e is Extract<CompanyStreamEvent, { type: 'task_chat' }> => e.type === 'task_chat')
    assert.equal(chatEvents.length, 1)
    assert.equal(chatEvents[0]!.messages.length, 2)
    assert.equal(chatEvents[0]!.messages[1]!.text, '新回复正常推送')
  } finally {
    proj.dispose()
  }
})

test('P2-2: recentCompleted reuses stable since across repeated syncs (zero spurious tasks events) and interrupted maps to failed', () => {
  assert.equal(subagentRobotState('interrupted'), 'failed')
  assert.equal(subagentRobotState('shutdown'), 'gone')
  assert.equal(subagentRobotState('cancelled'), 'gone')

  const events: CompanyStreamEvent[] = []
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => clock,
    frameWindowMs: 20
  })
  try {
    const completed = baseTask({
      id: 'task-done-stable',
      state: 'stopped',
      summary: '已完成收尾',
      workers: [],
      updatedAt: '2026-12-23T17:10:00.000Z'
    })
    proj.syncEmployees(baseSnapshot([completed]), ACTIVE_BOTS)
    const firstSince = proj.getRecentCompleted().find(t => t.taskId === 'task-done-stable')?.since
    assert.equal(firstSince, Date.parse('2026-12-23T17:10:00.000Z'))

    events.length = 0
    clock += 15_000
    proj.syncEmployees(baseSnapshot([completed]), ACTIVE_BOTS)
    clock += 30_000
    proj.syncEmployees(baseSnapshot([completed]), ACTIVE_BOTS)

    assert.equal(events.filter(e => e.type === 'tasks').length, 0)
    assert.equal(proj.getRecentCompleted().find(t => t.taskId === 'task-done-stable')?.since, firstSince)
  } finally {
    proj.dispose()
  }
})

test('queued worker falls back to task.config.agentType and turn_completed does not bounce robotCount 1->0->1->0', () => {
  const events: CompanyStreamEvent[] = []
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    now: () => clock,
    frameWindowMs: 20
  })
  try {
    proj.setPresence(true)
    const taskQueued = baseTask({
      id: 'task-bounce',
      sessionId: 'sess-bounce',
      state: 'running',
      config: {
        agentType: 'codex',
        modelId: 'gpt-6.3-astra',
        reasoningEffort: 'low',
        serviceTier: 'default',
        permissionMode: 'full_auto'
      },
      workers: [
        {
          id: 'w-q1',
          title: '排队工位',
          instruction: 'run',
          dependsOn: [],
          readOnly: false,
          state: 'queued'
        }
      ]
    })
    proj.syncEmployees(baseSnapshot([taskQueued]), ACTIVE_BOTS)
    const queuedRobot = proj.getRobots().find(r => r.id === 'w:w-q1')
    assert.equal(queuedRobot?.agentType, 'codex')

    const taskRunning = baseTask({
      ...taskQueued,
      workers: [
        {
          id: 'w-q1',
          title: '运行工位',
          instruction: 'run',
          dependsOn: [],
          readOnly: false,
          state: 'running',
          sessionId: 'sess-bounce',
          turnId: 'turn-1'
        }
      ]
    })
    proj.syncEmployees(baseSnapshot([taskRunning]), ACTIVE_BOTS)
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-bounce')?.robotCount, 1)

    events.length = 0
    clock += 100
    proj.onAgentEvent({
      type: 'turn_completed',
      sessionId: 'sess-bounce',
      messageId: 'turn-1'
    })
    const taskEvents = events.filter((e): e is Extract<CompanyStreamEvent, { type: 'tasks' }> => e.type === 'tasks')
    const counts = taskEvents.map(e => e.tasks.find(t => t.taskId === 'task-bounce')?.robotCount)
    assert.ok(counts.every(c => c === 0), `Expected no 0->1 bounce on turn_completed, got ${JSON.stringify(counts)}`)
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-bounce')?.robotCount, 0)

    // Subsequent syncEmployees with completed worker keeps robotCount at 0 and clears settled tracking
    proj.syncEmployees(
      baseSnapshot([
        baseTask({
          ...taskRunning,
          state: 'queued',
          workers: [{ ...taskRunning.workers![0]!, state: 'completed' }]
        })
      ]),
      ACTIVE_BOTS
    )
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-bounce')?.robotCount, 0)

    // Reusing the same worker for a new turnId must appear live again
    proj.syncEmployees(
      baseSnapshot([
        baseTask({
          ...taskRunning,
          state: 'running',
          workers: [{ ...taskRunning.workers![0]!, state: 'running', turnId: 'turn-2' }]
        })
      ]),
      ACTIVE_BOTS
    )
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-bounce')?.robotCount, 1)
  } finally {
    proj.dispose()
  }
})

test('turn_completed with waiting_approval preserves asking robot, and removed tasks prune settledWorkerTurns orphan keys', () => {
  const events: CompanyStreamEvent[] = []
  let alerts = 0
  let clock = 1_766_510_400_000
  const proj = new CompanyRuntimeProjection({
    spaceKey: 'personal',
    emit: e => events.push(e),
    onNewRequest: () => { alerts++ },
    now: () => clock,
    frameWindowMs: 20
  })
  try {
    proj.setPresence(true)
    const taskAsking = baseTask({
      id: 'task-ask-1',
      sessionId: 'sess-ask-1',
      state: 'approval',
      prompt: { type: 'approval', id: 'block', approvalId: 'first', title: 'Run tests', summary: 'npm test', options: [], status: 'pending' },
      workers: [
        {
          id: 'w-ask-1',
          title: '等待老板回答',
          instruction: 'ask question',
          dependsOn: [],
          readOnly: false,
          state: 'approval',
          sessionId: 'sess-ask-1',
          turnId: 'turn-ask-1'
        }
      ]
    })
    proj.syncEmployees(baseSnapshot([taskAsking]), ACTIVE_BOTS)
    assert.equal(proj.getRobots().find(r => r.id === 'w:w-ask-1')?.state, 'asking')
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-ask-1')?.robotCount, 1)

    // Async ask_question emits turn_completed with sessionStatus: 'waiting_approval' — must NOT hide asking robot
    clock += 100
    proj.onAgentEvent({
      type: 'turn_completed',
      sessionId: 'sess-ask-1',
      messageId: 'turn-ask-1',
      sessionStatus: 'waiting_approval'
    })
    assert.equal(proj.getRobots().find(r => r.id === 'w:w-ask-1')?.state, 'asking')
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-ask-1')?.robotCount, 1)

    // Subsequent sync with same approval worker still keeps asking robot visible
    proj.syncEmployees(baseSnapshot([taskAsking]), ACTIVE_BOTS)
    assert.equal(proj.getRobots().find(r => r.id === 'w:w-ask-1')?.state, 'asking')
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-ask-1')?.robotCount, 1)
    const firstRequest = proj.getQueue()[0]?.requestIds?.[taskAsking.id]
    assert.ok(firstRequest)
    assert.equal(alerts, 1)

    // A second approval may replace the first with no intervening empty queue.
    assert.equal(taskAsking.prompt?.type, 'approval')
    taskAsking.prompt = { ...taskAsking.prompt, approvalId: 'second' }
    proj.syncEmployees(baseSnapshot([taskAsking]), ACTIVE_BOTS)
    const secondRequest = proj.getQueue()[0]?.requestIds?.[taskAsking.id]
    assert.ok(secondRequest)
    assert.notEqual(secondRequest, firstRequest)
    assert.equal(alerts, 2)

    // Real turn_completed records settledWorkerTurns; removing the task from snapshot must prune orphan keys
    proj.onAgentEvent({
      type: 'turn_completed',
      sessionId: 'sess-ask-1',
      messageId: 'turn-ask-1'
    })
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-ask-1')?.robotCount, 0)
    proj.syncEmployees(baseSnapshot([]), ACTIVE_BOTS)
    // Re-adding a task with the same worker/turn after removal must not be suppressed by a leaked orphan key
    proj.syncEmployees(baseSnapshot([taskAsking]), ACTIVE_BOTS)
    assert.equal(proj.getRobots().find(r => r.id === 'w:w-ask-1')?.state, 'asking')
    assert.equal(proj.getTasks().find(t => t.taskId === 'task-ask-1')?.robotCount, 1)
  } finally {
    proj.dispose()
  }
})
