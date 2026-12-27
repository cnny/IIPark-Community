import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { nextOption, placeMenu } from '../src/renderer/components/selectLogic.js'
import type {
  AgentModelSelection,
  BriefingCard,
  CompanyCommandResult,
  CompanyProjectEntry,
  EscalationItem,
  RosterEntry,
  SecretaryCard,
  TaskSummary
} from '../src/shared/company.js'
import type { LocalMessage, LocalSession, ModelOption } from '../src/shared/types.js'
import { defaultModelEffort, effortOptions } from '../src/shared/agents.js'
import {
  affectsStudioDetail,
  audienceEscape,
  createRequestTracker,
  directSendSucceeded,
  directTaskId,
  dispatchPlanAllDispatched,
  dispatchPlanItemLocked,
  dispatchRecovery,
  dispatchRows,
  draftFor,
  effectiveModel,
  formatReviewText,
  groupTurnChanges,
  latestCardMessageIds,
  linked,
  memoryVisible,
  nextMerged,
  opsGroups,
  parseDirect,
  parseUnifiedDiff,
  projectActivity,
  referenceKey,
  retryFirstMode,
  reviewProject,
  secretaryDefault,
  selectMounts,
  studioTasks,
  toggleMount,
  turnChangesForMessage
} from '../src/renderer/state/logic.js'

const makeTask = (overrides: Partial<TaskSummary> = {}): TaskSummary => ({
  taskId: 't1',
  botId: 'b1',
  sessionId: 's1',
  mounts: [],
  title: 'Test task',
  state: 'running',
  activity: 'typing',
  label: 'Running',
  robotCount: 1,
  since: 1000,
  updatedAt: '2026-12-24T00:00:00Z',
  ...overrides
})

const makeQueueItem = (overrides: Partial<EscalationItem> = {}): EscalationItem => ({
  id: 'q1',
  kind: 'decision',
  tone: 'gold',
  taskIds: ['t1'],
  botIds: ['b1'],
  count: 1,
  title: 'Need decision',
  summary: 'Choose an option',
  since: '2026-12-24T00:00:00Z',
  updatedAt: '2026-12-24T00:00:00Z',
  ...overrides
})

describe('IIPark renderer pure logic (state/logic.ts)', () => {
  it('links tasks to projects and computes active projectActivity members', () => {
    const tRun = makeTask({
      taskId: 't1',
      botId: 'b1',
      state: 'running',
      mounts: [{ projectId: 'p1', access: 'write', mountedBy: 'boss' }]
    })
    const tDeliveredPending = makeTask({
      taskId: 't2',
      botId: 'b2',
      state: 'delivered',
      mounts: [{ projectId: 'p1', access: 'read', mountedBy: 'secretary' }]
    })
    const tDeliveredAck = makeTask({
      taskId: 't3',
      botId: 'b3',
      state: 'delivered',
      mounts: [{ projectId: 'p1', access: 'read', mountedBy: 'boss' }]
    })
    const tStopped = makeTask({
      taskId: 't4',
      botId: 'b4',
      state: 'stopped',
      mounts: [{ projectId: 'p1', access: 'write', mountedBy: 'boss' }]
    })

    assert.equal(linked(tRun, 'p1'), true)
    assert.equal(linked(tRun, 'p2'), false)

    const activity = projectActivity(
      [tRun, tDeliveredPending, tDeliveredAck, tStopped],
      'p1',
      [makeQueueItem({ taskIds: ['t2'], botIds: ['b2'] })]
    )
    assert.deepEqual(
      activity.tasks.map((t) => t.taskId),
      ['t1', 't2']
    )
    assert.deepEqual(activity.members, ['b1', 'b2'])
  })

  it('selects, deduplicates, preserves access and toggles project mounts', () => {
    const initial = [{ projectId: 'p1', access: 'write' as const }]
    const selected = selectMounts(initial, ['p1', 'p2', 'p1'])
    assert.deepEqual(selected, [
      { projectId: 'p1', access: 'write' },
      { projectId: 'p2', access: 'read' }
    ])
    const toggled = toggleMount(selected, 'p2')
    assert.deepEqual(toggled, [
      { projectId: 'p1', access: 'write' },
      { projectId: 'p2', access: 'write' }
    ])
    assert.deepEqual(toggleMount(toggled, 'p1'), [
      { projectId: 'p1', access: 'read' },
      { projectId: 'p2', access: 'write' }
    ])
  })

  it('distinguishes retryFirstMode between recover (crash) and retry (failed dispatch)', () => {
    const baseHire: SecretaryCard = {
      id: 'c1',
      status: 'pending',
      createdAt: '2026-12-24T00:00:00Z',
      action: {
        kind: 'hire_proposal',
        name: '南星',
        title: 'Rust 工程师',
        purpose: '性能分析',
        soulSeed: [],
        avatar: {
          v: 1,
          skin: 0,
          hair: { style: 'fringe', color: 'teal' },
          outfit: { style: 'shirt', color: 'navy' },
          accessory: null,
          hat: null
        },
        config: null,
        reason: '缺口',
        then: { goal: '补齐火焰图', mounts: [{ projectId: 'p1', access: 'write' }] }
      }
    }

    // Not hired yet -> null
    assert.equal(retryFirstMode(baseHire), null)

    // Hired, crashed before failedIndexes or taskIds recorded -> read-only 'recover'
    assert.equal(
      retryFirstMode({ ...baseHire, result: { botId: 'b9', taskIds: [] } }),
      'recover'
    )

    // Hired, first task dispatch explicitly failed -> editable 'retry'
    assert.equal(
      retryFirstMode({ ...baseHire, result: { botId: 'b9', taskIds: [], failedIndexes: [0] } }),
      'retry'
    )

    // Already has taskId -> null
    assert.equal(
      retryFirstMode({ ...baseHire, result: { botId: 'b9', taskIds: ['t9'] } }),
      null
    )
  })

  it('locks dispatched dispatch_plan items and detects all-dispatched sync recovery', () => {
    const card: SecretaryCard = {
      id: 'c2',
      status: 'pending',
      createdAt: '2026-12-24T00:00:00Z',
      action: {
        kind: 'dispatch_plan',
        items: [
          { botId: 'b1', goal: '实现后端', mounts: [{ projectId: 'p1', access: 'write' }], reason: '擅长后端' },
          { botId: 'b2', goal: '回归测试', mounts: [{ projectId: 'p1', access: 'read' }], reason: '擅长测试' }
        ]
      },
      result: {
        taskIds: ['t1'],
        failedIndexes: [1],
        items: [
          { itemKey: 'c2:0', taskId: 't1', status: 'dispatched' },
          { itemKey: 'c2:1', status: 'failed', error: '并发已满' }
        ]
      }
    }

    assert.equal(dispatchPlanItemLocked(card, 0), true)
    assert.equal(dispatchPlanItemLocked(card, 1), false)
    assert.equal(dispatchPlanAllDispatched(card), false)
    assert.equal(dispatchRecovery(card), null)

    const rows = dispatchRows(card, [
      { botId: 'b1', goal: '试图改已锁定的任务', mounts: [], reason: '' },
      { botId: 'b2', goal: '修改后的回归测试', mounts: [], reason: '' }
    ])
    assert.equal(rows[0].locked, true)
    assert.equal(rows[0].item.goal, '实现后端') // locked preserves original
    assert.equal(rows[1].locked, false)
    assert.equal(rows[1].item.goal, '修改后的回归测试')
    assert.equal(rows[1].error, '并发已满')

    // All items dispatched while card status still pending -> syncDispatch recovery
    const allDone: SecretaryCard = {
      ...card,
      result: {
        taskIds: ['t1', 't2'],
        items: [
          { itemKey: 'c2:0', taskId: 't1', status: 'dispatched' },
          { itemKey: 'c2:1', taskId: 't2', status: 'dispatched' }
        ]
      }
    }
    assert.equal(dispatchPlanAllDispatched(allDone), true)
    assert.equal(dispatchRecovery(allDone), 'syncDispatch')
  })

  it('evaluates directSendSucceeded & directTaskId strictly', () => {
    const okRes: CompanyCommandResult = { ok: true, taskIds: ['t-direct'] }
    assert.equal(directTaskId(okRes), 't-direct')
    assert.equal(directSendSucceeded(okRes), true)

    const pendingDirect: CompanyCommandResult = {
      ok: true,
      card: {
        id: 'cd1',
        status: 'pending',
        createdAt: '2026-12-24T00:00:00Z',
        action: { kind: 'direct', botId: 'b1', goal: '修 bug', mounts: [] },
        result: { taskIds: [], failedIndexes: [0] }
      }
    }
    assert.equal(directTaskId(pendingDirect), undefined)
    assert.equal(directSendSucceeded(pendingDirect), false)
    assert.equal(dispatchRecovery(pendingDirect.card!), 'retryDispatch')
  })

  it('preserves requestId across failed direct retries and resets on success, edit, thread switch, or card completion', async () => {
    let seq = 0
    const tracker = createRequestTracker(() => `req-${++seq}`)
    const seenIds: string[] = []

    const failedResult: CompanyCommandResult = {
      ok: true,
      failedIndexes: [0],
      card: {
        id: 'card-direct-1',
        status: 'pending',
        createdAt: '2026-12-24T00:00:00Z',
        action: { kind: 'direct', botId: 'b1', goal: '修登录', mounts: [] },
        result: { taskIds: [], failedIndexes: [0] }
      }
    }

    // Attempt 1 fails -> keeps req-1 & does NOT clear draft
    const r1 = await tracker.send('th-1', 'direct', async (reqId) => {
      seenIds.push(reqId)
      return failedResult
    })
    assert.equal(r1.clearDraft, false)
    assert.equal(tracker.currentRequestId('th-1'), 'req-1')

    // Attempt 2 retries -> reuses exact same req-1
    const r2 = await tracker.send('th-1', 'direct', async (reqId) => {
      seenIds.push(reqId)
      return { ok: true, taskIds: ['task-99'] }
    })
    assert.equal(r2.clearDraft, true)
    assert.equal(r2.taskId, 'task-99')
    assert.deepEqual(seenIds, ['req-1', 'req-1'])
    assert.equal(tracker.currentRequestId('th-1'), undefined)

    // Failure followed by completeCard clears pending requestId
    await tracker.send('th-1', 'direct', async (reqId) => {
      seenIds.push(reqId)
      return failedResult
    })
    assert.equal(tracker.currentRequestId('th-1'), 'req-2')
    assert.equal(tracker.completeCard('th-1', 'other-card'), false)
    assert.equal(tracker.completeCard('th-1', 'card-direct-1'), true)
    assert.equal(tracker.currentRequestId('th-1'), undefined)

    // Failure followed by edit reset generates a fresh requestId
    await tracker.send('th-1', 'direct', async (reqId) => {
      seenIds.push(reqId)
      return failedResult
    })
    assert.equal(tracker.currentRequestId('th-1'), 'req-3')
    tracker.reset()
    assert.equal(tracker.currentRequestId('th-1'), undefined)

    // Thread switch drops previous thread's pending requestId
    await tracker.send('th-1', 'direct', async (reqId) => {
      seenIds.push(reqId)
      return failedResult
    })
    tracker.selectThread('th-2')
    assert.equal(tracker.currentRequestId('th-1'), undefined)
  })

  it('renders each card only at its latest message via latestCardMessageIds', () => {
    const latest = latestCardMessageIds([
      { id: 'm1', cardId: 'c1' },
      { id: 'm2' },
      { id: 'm3', cardId: 'c2' },
      { id: 'm4', cardId: 'c1' }
    ])
    assert.equal(latest.get('c1'), 'm4')
    assert.equal(latest.get('c2'), 'm3')
  })

  it('parses @employee and multi #project direct commands with longest-match and disambiguation', () => {
    const employees: Pick<RosterEntry, 'botId' | 'name' | 'retired'>[] = [
      { botId: 'b1', name: '小满', retired: false },
      { botId: 'b2', name: '小满 Pro', retired: false },
      { botId: 'b3', name: '阿舟', retired: false },
      { botId: 'b4', name: '阿舟', retired: false },
      { botId: 'b5', name: '旧人', retired: true }
    ]
    const projects: Pick<CompanyProjectEntry, 'id' | 'name'>[] = [
      { id: 'p1', name: 'IIPark' },
      { id: 'p2', name: 'IIPark Web' }
    ]

    assert.deepEqual(parseDirect('普通对话', employees, projects), {
      kind: 'chat',
      text: '普通对话'
    })

    // Longest employee + longest project match + multi-project
    assert.deepEqual(
      parseDirect('@小满 Pro #IIPark Web #IIPark 优化图标', employees, projects),
      {
        kind: 'direct',
        botId: 'b2',
        mounts: [
          { projectId: 'p2', access: 'read' },
          { projectId: 'p1', access: 'read' }
        ],
        text: '优化图标'
      }
    )

    // Ambiguous duplicate name prompts choice unless disambiguated by selectedBotId
    const ambiguous = parseDirect('@阿舟 修接口', employees, projects)
    assert.equal(ambiguous.kind, 'choose')
    if (ambiguous.kind === 'choose') {
      assert.deepEqual(
        ambiguous.people.map((p) => p.botId),
        ['b3', 'b4']
      )
    }
    const disambiguated = parseDirect('@阿舟 修接口', employees, projects, 'b4')
    assert.equal(disambiguated.kind, 'direct')
    if (disambiguated.kind === 'direct') assert.equal(disambiguated.botId, 'b4')

    // Retired employee cannot be targeted
    const retiredRes = parseDirect('@旧人 测试', employees, projects)
    assert.equal(retiredRes.kind, 'choose')

    // Unknown #project fails closed
    assert.deepEqual(parseDirect('@小满 #不存在 修一下', employees, projects), {
      kind: 'invalidProject'
    })
  })

  it('refreshes the studio for relevant work and skips unrelated campus updates', () => {
    const base = { spaceKey: 'personal', seq: 2 }
    const frame = { ...base, type: 'frame', at: 1000 } as const
    const pulse = { kind: 'file', n: 1 } as const
    assert.equal(affectsStudioDetail(frame, 't1', 'b1'), false)
    assert.equal(affectsStudioDetail({ ...frame, pulses: [{ ...pulse, botId: 'b2' }] }, 't1', 'b1'), false)
    assert.equal(affectsStudioDetail({ ...frame, pulses: [{ ...pulse, botId: 'b1' }] }, 't1', 'b1'), true)
    const delta = { ...base, type: 'tasks' as const, tasks: [makeTask()] }
    assert.equal(affectsStudioDetail(delta, 't1', 'b1'), true)
    assert.equal(affectsStudioDetail(delta, 't2', 'b1'), false)
  })

  it('filters studioTasks, groups opsGroups, resolves effectiveModel and filters memoryVisible', () => {
    const tRun = makeTask({ taskId: 't1', botId: 'b1', state: 'running' })
    const tDelQueued = makeTask({ taskId: 't2', botId: 'b1', state: 'delivered' })
    const tDelDone = makeTask({ taskId: 't3', botId: 'b1', state: 'delivered' })
    const tStopped = makeTask({ taskId: 't4', botId: 'b1', state: 'stopped' })
    const queue = [makeQueueItem({ taskIds: ['t2'], botIds: ['b1'], kind: 'delivered', tone: 'green' })]

    const inStudio = studioTasks([tDelQueued, tRun, tDelDone, tStopped], 'b1', queue)
    assert.deepEqual(
      inStudio.map((t) => t.taskId),
      ['t1', 't2']
    )

    const groups = opsGroups([tRun, tDelQueued], [tDelDone, tStopped], queue)
    assert.deepEqual(
      groups.map((g) => [g.key, g.rows.map((r) => r.taskId)]),
      [
        ['waiting', ['t2']],
        ['work', ['t1']],
        ['recentDelivery', ['t3']],
        ['stopped', ['t4']]
      ]
    )

    const appSel: AgentModelSelection = {
      agentType: 'codex',
      modelId: 'gpt-5',
      reasoningEffort: 'medium',
      serviceTier: 'default'
    }
    const profileSel: AgentModelSelection = {
      agentType: 'claude',
      modelId: 'claude-sonnet',
      reasoningEffort: 'high',
      serviceTier: 'default'
    }
    const threadSel: AgentModelSelection = {
      agentType: 'antigravity',
      modelId: 'gemini-3',
      reasoningEffort: 'low',
      serviceTier: 'priority'
    }

    assert.equal(effectiveModel(null, null, appSel).source, 'app')
    assert.equal(effectiveModel(null, profileSel, appSel).source, 'profile')
    assert.equal(effectiveModel(threadSel, profileSel, appSel).source, 'thread')
    assert.equal(effectiveModel(threadSel, profileSel, appSel).config.agentType, 'antigravity')

    assert.equal(memoryVisible({ projectId: 'p1' }, ''), true)
    assert.equal(memoryVisible({ projectId: 'p1' }, '*'), false)
    assert.equal(memoryVisible({}, '*'), true)
    assert.equal(memoryVisible({ projectId: 'p1' }, 'p1'), true)
    assert.equal(memoryVisible({ projectId: 'p2' }, 'p1'), false)
  })

  it('groups multi-root turn changes by longest prefix without misattributing shared basenames', () => {
    const assistantMsg: LocalMessage = {
      id: 'm1',
      role: 'assistant',
      createdAt: '2026-12-24T00:00:00Z',
      blocks: [
        {
          type: 'file_change',
          id: 'fc1',
          path: '/repo/sub/src/app.ts',
          kind: 'modified',
          diff: '+sub'
        },
        {
          type: 'file_change',
          id: 'fc2',
          path: '/repo/README.md',
          kind: 'modified',
          diff: '+root'
        },
        {
          type: 'file_change',
          id: 'fc3',
          path: '/repo/index.ts',
          kind: 'modified',
          diff: '+root-idx'
        },
        {
          type: 'file_change',
          id: 'fc4',
          path: '/repo/sub/index.ts',
          kind: 'modified',
          diff: '+sub-idx'
        }
      ],
      turnDiff: [
        'diff --git a/src/app.ts b/src/app.ts',
        '--- a/src/app.ts',
        '+++ b/src/app.ts',
        '@@ -1 +1 @@',
        '-old',
        '+new',
        'diff --git a/index.ts b/index.ts',
        '--- a/index.ts',
        '+++ b/index.ts',
        '@@ -1 +1 @@',
        '-ambig',
        '+ambig2'
      ].join('\n')
    }

    // Root 0 is `/repo`, Root 1 is nested `/repo/sub` -> longest prefix must win!
    const perRoot = turnChangesForMessage(assistantMsg, ['/repo', '/repo/sub'])
    assert.deepEqual(
      perRoot[0].map((f) => f.path).sort(),
      ['README.md', 'index.ts']
    )
    assert.deepEqual(
      perRoot[1].map((f) => f.path).sort(),
      ['index.ts', 'src/app.ts']
    )
    // Unique relative path `src/app.ts` in turnDiff enriches root 1
    assert.match(perRoot[1].find((f) => f.path === 'src/app.ts')?.diff ?? '', /\+new/)
    // Ambiguous shared `index.ts` retains original per-root block diffs without clobbering
    assert.equal(perRoot[0].find((f) => f.path === 'index.ts')?.diff, '+root-idx')
    assert.equal(perRoot[1].find((f) => f.path === 'index.ts')?.diff, '+sub-idx')

    const session = {
      id: 's1',
      projectId: 'p-root',
      workspacePath: '/repo',
      additionalProjects: [
        { projectId: 'p-sub', workspacePath: '/repo/sub', worktreePath: null, worktreeBranch: null }
      ],
      messages: [assistantMsg]
    } as unknown as LocalSession

    const grouped = groupTurnChanges({ sessionId: 's1', messageIds: ['m1'] }, session)
    assert.equal(grouped.length, 2)
    assert.equal(grouped[0].projectId, 'p-root')
    assert.equal(grouped[1].projectId, 'p-sub')
  })

  it('formats review references, audience drafts, escape order and merged navigation', () => {
    const ref = {
      sessionId: 's1',
      messageId: 'm1',
      projectId: 'p1',
      root: '/work/iipark',
      path: 'src/a.ts',
      line: 12,
      side: '-',
      text: 'const x = 1'
    }
    assert.ok(referenceKey(ref).includes('src/a.ts'))
    assert.equal(reviewProject(ref, [{ id: 'p1', name: 'IIPark' }]), '#IIPark')
    assert.match(formatReviewText('请改成 const', [ref], [{ id: 'p1', name: 'IIPark' }]), /#IIPark · src\/a\.ts:12 \(−\)/)

    assert.equal(audienceEscape(true, true, true), 'edit')
    assert.equal(audienceEscape(false, true, true), 'fullscreen')
    assert.equal(audienceEscape(false, false, true), 'compact')
    assert.equal(audienceEscape(false, false, false), 'close')

    assert.equal(nextMerged(['t1', 't2', 't3'], 't1', new Set(['t2'])), 't3')
    assert.equal(nextMerged(['t1', 't2'], 't1', new Set(['t1', 't2'])), undefined)

    const drafts = new Map()
    const cardV1: Pick<BriefingCard, 'taskId' | 'updatedAt' | 'approval'> = {
      taskId: 't1',
      updatedAt: '2026-12-24T00:00:00Z'
    }
    const d1 = draftFor(drafts, cardV1)
    drafts.set('t1', { ...d1, chat: '问一句', choice: 0, answer: 'yes' })
    // Version change clears choice & answer while keeping chat text
    const d2 = draftFor(drafts, { taskId: 't1', updatedAt: '2026-12-24T00:05:00Z' })
    assert.equal(d2.chat, '问一句')
    assert.equal(d2.choice, undefined)
    assert.equal(d2.answer, '')
  })

  it('shows the enabled fallback agent and only advertises supported fast tiers', () => {
    const settings = {
      enabledAgents: { codex: false, antigravity: true, claude: true },
      defaultAgentType: 'codex',
      defaultModelByAgent: { claude: 'm' },
      defaultEffortByAgent: { claude: 'high' },
      defaultServiceTier: 'priority'
    } as const
    const catalog = {
      claude: {
        agentType: 'claude' as const, defaultModelId: 'm', fetchedAt: '',
        models: [{ id: 'm', displayName: 'Test', efforts: [], supportsFastTier: true }]
      }
    }
    assert.deepEqual(secretaryDefault(settings, catalog), {
      agentType: 'claude', modelId: 'm', reasoningEffort: 'high', serviceTier: 'priority'
    })
    catalog.claude.models[0].supportsFastTier = false
    assert.equal(secretaryDefault(settings, catalog).serviceTier, 'default')
    assert.equal(secretaryDefault(settings, {}).serviceTier, 'default')
  })

  it('guards effortOptions and defaultModelEffort against missing efforts arrays', () => {
    const malformed = { id: 'm1', displayName: 'Model 1' } as unknown as ModelOption
    assert.deepEqual(effortOptions(malformed), [])
    assert.deepEqual(effortOptions(null), [])
    assert.deepEqual(effortOptions({ ...malformed, supportsDefaultEffort: true }), [null])
    assert.equal(defaultModelEffort(malformed), null)
    assert.equal(defaultModelEffort(undefined), null)
  })
})

describe('IIParkSelect navigation and portal geometry', () => {
  const options = [
    { label: 'Default', value: '' },
    { label: 'Locked', value: '1', disabled: true },
    { label: 'Available', value: '2' }
  ]
  const viewport = { width: 960, height: 620 }

  it('cycles past disabled options, including the empty inheritance value', () => {
    assert.equal(nextOption(options, 0, 1), 2)
    assert.equal(nextOption(options, 2, -1), 0)
    assert.equal(nextOption(options, 2, 1), 0)
    assert.equal(nextOption(options, 0, -1), 2)
  })

  it('handles Home, End and menus with no enabled option', () => {
    assert.equal(nextOption(options, -1, 1), 0)
    assert.equal(nextOption(options, options.length, -1), 2)
    assert.equal(nextOption([], -1, 1), -1)
    assert.equal(nextOption([options[1]], 0, -1), -1)
  })

  it('opens above a bottom composer and clamps the right edge', () => {
    const result = placeMenu({ left: 828, top: 515, bottom: 546, width: 120 }, viewport, {
      width: 350, height: 670
    })
    assert.equal(result.up, true)
    assert.equal(result.top + result.maxHeight, 509)
    assert.equal(result.left + result.width, 950)
    assert.equal(result.maxHeight, 308)
  })

  it('uses natural height below when possible and keeps wide triggers aligned', () => {
    const result = placeMenu({ left: 22, top: 381, bottom: 415, width: 465 }, viewport, {
      width: 180, height: 94
    })
    assert.deepEqual(result, { up: false, width: 465, left: 22, top: 421, maxHeight: 94 })
  })

  it('constrains long menus on either side of the trigger after resizing', () => {
    for (const width of [320, 960, 1440]) {
      for (const top of [4, 65, 125, 235]) {
        const trigger = { left: width - 80, top, bottom: top + 30, width: 68 }
        const menu = placeMenu(trigger, { width, height: 270 }, { width: 900, height: 890 })
        assert.ok(menu.left >= 10 && menu.left + menu.width <= width - 10)
        assert.ok(menu.top >= 10 && menu.top + menu.maxHeight <= 260)
        assert.ok(menu.up ? menu.top + menu.maxHeight < top : menu.top > trigger.bottom)
      }
    }
  })
})

describe('Audience line comments', () => {
  it('keeps deletion and addition coordinates across hunks, including header-like code', () => {
    const diff = [
      '--- a/notes.txt', '+++ b/notes.txt', '@@ -7,2 +9,2 @@', ' unchanged',
      '--- old', '+++ new', '@@ -83 +100 @@', '-x', '+y'
    ].join('\r\n')
    assert.deepEqual(parseUnifiedDiff(diff).filter(l => l.type !== 'hunk')
      .map(l => [l.oldLine, l.newLine, l.text]), [
        [7, 9, 'unchanged'], [8, undefined, '-- old'], [undefined, 10, '++ new'],
        [83, undefined, 'x'], [undefined, 100, 'y']
      ])
  })

  it('starts headerless snippets at line one, and distinguishes sides and roots', () => {
    const [removed, added] = parseUnifiedDiff('-before\n+after')
    assert.equal(removed.oldLine, 1)
    assert.equal(added.newLine, 1)
    const ref = { sessionId: 's', messageId: 'm', root: '/a', path: 'x', line: 1, side: '-', text: '' }
    assert.notEqual(referenceKey(ref), referenceKey({ ...ref, side: '+' }))
    assert.notEqual(referenceKey(ref), referenceKey({ ...ref, root: '/b' }))
  })
})
