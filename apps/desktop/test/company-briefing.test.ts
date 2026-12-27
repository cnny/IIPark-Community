import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { EmployeeTask } from '../src/shared/employees.js'
import { buildEscalationQueue } from '../src/main/company/escalation.js'
import {
  buildBriefingCard,
  buildBriefingDecision,
  buildTurnDiffSources,
  effectiveMountOptionActions,
  sliceTaskChatMessages,
  type SessionMeta
} from '../src/main/company/briefing.js'

function makeTask(overrides: Partial<EmployeeTask> & Pick<EmployeeTask, 'id' | 'state'>): EmployeeTask {
  return {
    id: overrides.id,
    botId: overrides.botId ?? 'bot-mina',
    name: overrides.name ?? '小满',
    goal: overrides.goal ?? '完成目标',
    mounts: overrides.mounts ?? [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
    sessionId: overrides.sessionId ?? `sess-${overrides.id}`,
    state: overrides.state,
    summary: overrides.summary ?? '摘要',
    checks: [],
    evidence: [],
    options: [],
    history: [],
    rounds: 1,
    updatedAt: overrides.updatedAt ?? '2026-12-24T00:00:00.000Z',
    ...overrides
  }
}

describe('company/briefing', () => {
  it('builds a complete delivered BriefingCard with untruncated markdown, single authoritative mounts, and priorTurnIds diff grouping', () => {
    const longMarkdown = '# 完整交付\n' + '核心内容分段说明。'.repeat(400)
    const task = makeTask({
      id: 't-deliv',
      state: 'delivered',
      title: '深色模式图标适配',
      mounts: [
        { projectId: 'proj-app', access: 'write', mountedBy: 'boss' },
        { projectId: 'proj-design', access: 'read', mountedBy: 'employee', reason: '对照令牌' }
      ],
      previousDeliveries: [
        { at: '2026-12-23T17:00:00.000Z', goal: 'g', delivery: { content: 'v1', files: [] } },
        { at: '2026-12-23T17:30:00.000Z', goal: 'g', delivery: { content: 'v2', files: [] } }
      ],
      delivery: {
        content: longMarkdown,
        files: [{ root: '/ws/app', relativePath: 'src/icon.tsx', size: 2048 }]
      },
      recommendation: { action: '同步检查设置页图标', reason: '剩余 6 个旧图标', mode: 'project' },
      limitation: '第三方图标未改动',
      checks: ['✓ 18 个图标已切换变量 [1]', '○ 第三方插件图标（范围外）'],
      evidence: ['[1] modified src/icon.tsx'],
      moves: [{ finding: '发现硬编码色值', action: '替换为语义令牌' }],
      workers: [
        {
          id: 'w-1',
          title: '主修改',
          instruction: 'edit',
          dependsOn: [],
          readOnly: false,
          state: 'completed',
          sessionId: 'sess-t-deliv',
          priorTurnIds: ['turn-1'],
          turnId: 'turn-2',
          report: '已完成主修改'
        },
        {
          id: 'w-2',
          title: '跨项目验证',
          instruction: 'verify',
          dependsOn: ['w-1'],
          readOnly: true,
          state: 'completed',
          sessionId: 'sess-worker-2',
          turnId: 'turn-w2-1',
          report: '单测全绿'
        },
        {
          id: 'w-cancelled',
          title: '已取消旧分支',
          instruction: 'old',
          dependsOn: [],
          readOnly: false,
          state: 'cancelled',
          sessionId: 'sess-old',
          turnId: 'turn-old-1'
        }
      ],
      messages: [
        { id: 'c-1', role: 'owner', text: '对比度达标了吗？', at: '2026-12-23T17:58:00.000Z' },
        { id: 'c-2', role: 'employee', text: '实测 4.9:1，达到 AA 级。', at: '2026-12-23T17:58:05.000Z' }
      ],
      responding: false
    })

    const sessions = new Map<string, SessionMeta>([
      ['sess-t-deliv', { id: 'sess-t-deliv', workspacePath: '/ws/app', projectId: 'proj-app' }],
      ['sess-worker-2', { id: 'sess-worker-2', workspacePath: '/ws/design', projectId: 'proj-design' }]
    ])

    const card = buildBriefingCard({ seq: 42, task, sessions })
    assert.equal(card.seq, 42)
    assert.equal(card.kind, 'delivered')
    assert.equal(card.tone, 'green')
    assert.equal(card.mounts.length, 2)
    assert.equal(card.mounts[1]?.access, 'read')
    assert.equal(card.delivery?.ordinal, 3)
    assert.equal(card.delivery?.previousCount, 2)
    assert.equal(card.delivery?.markdown, longMarkdown)
    assert.deepEqual(card.diff, {
      sessionId: 'sess-t-deliv',
      messageIds: ['turn-1', 'turn-2'],
      workDir: '/ws/app',
      projectId: 'proj-app',
      additionalSessions: [
        {
          sessionId: 'sess-worker-2',
          messageIds: ['turn-w2-1'],
          workDir: '/ws/design',
          projectId: 'proj-design'
        }
      ]
    })
    assert.equal(card.messages.length, 2)
    assert.equal(card.messages[0]?.id, 'c-1')
  })

  it('never fabricates fake choice options when fewer than 2 options exist and preserves groupDraft only with groupName', () => {
    const singleOptionTask = makeTask({
      id: 't-single',
      state: 'decision',
      question: '需要补充替代方案',
      options: [{ label: '方案 A', impact: '仅给出一个方案' }]
    })
    const singleDec = buildBriefingDecision(singleOptionTask, { zh: true })
    assert.equal(singleDec.kind, 'choice')
    assert.equal(singleDec.options.length, 1)
    assert.equal(singleDec.options[0]?.label, '方案 A')

    const withGroup = buildBriefingDecision(
      makeTask({
        id: 't-grp',
        state: 'decision',
        question: '确认时间戳单位',
        groupName: 'REQ-42',
        groupDraft: '请问 refundedAt 是秒级还是毫秒级？',
        options: [
          { label: '发群确认', impact: '避免猜错' },
          { label: '双向兼容', impact: '先推进开发' }
        ]
      })
    )
    assert.equal(withGroup.kind, 'choice')
    if (withGroup.kind === 'choice') {
      assert.equal(withGroup.groupName, 'REQ-42')
      assert.equal(withGroup.groupDraft, '请问 refundedAt 是秒级还是毫秒级？')
    }
  })

  it('maps mount decisions cleanly via shared effectiveMountOptionActions, strips write under plan cap, and never recommends write', () => {
    assert.deepEqual(effectiveMountOptionActions({ optionActions: ['write', 'read', 'keep'] }, false), ['write', 'read', 'keep'])
    assert.deepEqual(effectiveMountOptionActions({ optionActions: ['write', 'read', 'keep'] }, true), ['read', 'keep'])

    const askDec = buildBriefingDecision(
      makeTask({
        id: 't-mount-ask',
        state: 'decision',
        pendingMount: { projectId: 'proj-api', reason: '同步更新结构', requestedAccess: 'write', optionActions: ['write', 'read', 'keep'] }
      }),
      { zh: true, projectName: id => (id === 'proj-api' ? 'API' : undefined) }
    )
    assert.equal(askDec.kind, 'mount')
    if (askDec.kind === 'mount') {
      assert.equal(askDec.allowCustom, false)
      assert.deepEqual(askDec.options.map(o => o.action), ['write', 'read', 'keep'])
      assert.equal(askDec.options[0]?.recommended, false)
      assert.equal(askDec.options[1]?.recommended, true)
    }

    const sessionPlanCard = buildBriefingCard({
      seq: 17,
      task: makeTask({
        id: 't-sess-plan',
        state: 'decision',
        sessionId: 'sess-plan-only',
        pendingMount: { projectId: 'proj-api', reason: '查阅', requestedAccess: 'write', optionActions: ['write', 'read', 'keep'] }
      }),
      sessions: new Map<string, SessionMeta>([
        ['sess-plan-only', { id: 'sess-plan-only', workspacePath: '/ws/app', projectId: 'proj-app', permissionMode: 'plan' }]
      ])
    })
    assert.equal(sessionPlanCard.decision?.kind, 'mount')
    if (sessionPlanCard.decision?.kind === 'mount') {
      assert.deepEqual(sessionPlanCard.decision.options.map(o => o.action), ['read', 'keep'])
    }
  })

  it('enforces scoped session checks: throws when primary session fails lookup, filters foreign diff/worker/approval sessions, and emits canonical approval.prompt', () => {
    const prompt = {
      type: 'approval' as const,
      id: 'blk-appr-001',
      approvalId: 'appr-real-001',
      title: '运行数据库迁移校验',
      summary: '本地测试库执行迁移验证',
      command: 'npm run migrate:test',
      options: [
        { optionId: 'allow_once', label: '允许一次', kind: 'allow_once' as const },
        { optionId: 'reject_once', label: '拒绝', kind: 'reject_once' as const }
      ],
      status: 'pending' as const
    }
    const task1 = makeTask({
      id: 't-appr-1',
      state: 'approval',
      sessionId: 'sess-primary-ok',
      prompt,
      promptSessionId: 'sess-worker-ok',
      workers: [
        { id: 'w-1', title: '迁移验证', instruction: 'run', dependsOn: [], readOnly: false, state: 'approval', sessionId: 'sess-worker-ok', turnId: 't-1' },
        { id: 'w-foreign', title: '跨空间', instruction: 'bad', dependsOn: [], readOnly: true, state: 'completed', sessionId: 'sess-foreign', turnId: 't-bad' }
      ]
    })
    const scopedSessions = (id: string): SessionMeta | undefined => {
      if (id === 'sess-primary-ok') return { id, workspacePath: '/ws/app', projectId: 'proj-app' }
      if (id === 'sess-worker-ok') return { id, workspacePath: '/ws/app', projectId: 'proj-app' }
      return undefined
    }

    const queue = buildEscalationQueue([task1])
    const card = buildBriefingCard({ seq: 9, task: task1, queue, sessions: scopedSessions })
    assert.equal(card.approval?.promptId, 'appr-real-001')
    assert.equal(card.approval?.sessionId, 'sess-worker-ok')
    assert.equal(card.approval?.prompt.id, 'blk-appr-001')
    assert.equal(card.diff?.additionalSessions, undefined)
    assert.equal(card.workers.find(w => w.id === 'w-foreign')?.sessionId, undefined)

    // Primary session rejected -> MUST throw
    assert.throws(
      () => buildBriefingCard({ seq: 10, task: task1, sessions: new Map() }),
      /空间|scope/i
    )

    // Foreign approval promptSessionId -> omitted cleanly
    const foreignApprCard = buildBriefingCard({
      seq: 11,
      task: makeTask({ ...task1, promptSessionId: 'sess-foreign' }),
      sessions: scopedSessions
    })
    assert.equal(foreignApprCard.approval?.sessionId, undefined)

    // sliceTaskChatMessages preserves exact IDs and window size
    const msgs = Array.from({ length: 35 }, (_, i) => ({
      id: `msg-${i}`,
      role: (i % 2 === 0 ? 'owner' : 'employee') as 'owner' | 'employee',
      text: `m-${i}`,
      at: `2026-12-24T00:${String(i).padStart(2, '0')}:00.000Z`
    }))
    const sliced = sliceTaskChatMessages(msgs, 30)
    assert.equal(sliced.length, 30)
    assert.equal(sliced[0]?.id, 'msg-5')
    assert.equal(buildTurnDiffSources(makeTask({ id: 't-empty', state: 'interrupted', workers: [] })), undefined)
  })
})
