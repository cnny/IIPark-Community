import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { EmployeeTask } from '../src/shared/employees.js'
import {
  buildEscalationQueue,
  computeBlockKey,
  deliveryOrdinal,
  enteredStateSince,
  isUnacknowledgedDelivery
} from '../src/main/company/escalation.js'

function makeTask(overrides: Partial<EmployeeTask> & Pick<EmployeeTask, 'id' | 'state'>): EmployeeTask {
  return {
    id: overrides.id,
    botId: overrides.botId ?? 'bot-1',
    name: overrides.name ?? '小满',
    goal: overrides.goal ?? '完成任务',
    mounts: overrides.mounts ?? [{ projectId: 'proj-app', access: 'write', mountedBy: 'boss' }],
    sessionId: overrides.sessionId ?? `sess-${overrides.id}`,
    state: overrides.state,
    summary: overrides.summary ?? '任务摘要',
    checks: [],
    evidence: [],
    options: [],
    history: [],
    rounds: 1,
    updatedAt: overrides.updatedAt ?? '2026-12-23T12:00:00.000Z',
    ...overrides
  }
}

describe('company/escalation', () => {
  it('shows only actionable approvals and decisions, approvals first and FIFO by since', () => {
    const tasks: EmployeeTask[] = [
      makeTask({
        id: 't-deliv-2',
        state: 'delivered',
        updatedAt: '2026-12-23T10:05:00.000Z',
        delivery: { content: 'ok', files: [] }
      }),
      makeTask({
        id: 't-deliv-1',
        state: 'delivered',
        updatedAt: '2026-12-23T10:01:00.000Z',
        delivery: { content: 'ok', files: [] }
      }),
      makeTask({ id: 't-dec-2', state: 'decision', question: '是否更新？', updatedAt: '2026-12-23T10:03:00.000Z' }),
      makeTask({
        id: 't-dec-1',
        state: 'decision',
        question: '方案 A 还是 B？',
        updatedAt: '2026-12-23T10:02:00.000Z'
      }),
      makeTask({
        id: 't-int-1',
        state: 'interrupted',
        summary: 'Rate limit hit',
        updatedAt: '2026-12-23T10:03:00.000Z'
      }),
      makeTask({
        id: 't-appr-1',
        state: 'approval',
        prompt: { type: 'approval', id: 'blk', approvalId: 'approval', title: 'Run tests', summary: 'npm test', options: [], status: 'pending' },
        updatedAt: '2026-12-23T10:04:00.000Z'
      }),
      makeTask({ id: 't-missing-prompt', state: 'approval' }),
      makeTask({ id: 't-missing-question', state: 'decision' }),
      makeTask({ id: 't-running', state: 'running' }),
      makeTask({ id: 't-paused', state: 'paused' }),
      makeTask({ id: 't-stopped', state: 'stopped' }),
      makeTask({ id: 't-waiting', state: 'waiting' })
    ]

    const queue = buildEscalationQueue(tasks)
    assert.deepEqual(
      queue.map(q => [q.id, q.kind, q.tone]),
      [
        ['t-appr-1', 'approval', 'red'],
        ['t-dec-1', 'decision', 'gold'],
        ['t-dec-2', 'decision', 'gold']
      ]
    )
  })

  it('derives since from contiguous history[].state entries', () => {
    const taskWithHistory = makeTask({
      id: 't-hist',
      state: 'decision',
      updatedAt: '2026-12-23T12:30:00.000Z',
      history: [
        { at: '2026-12-23T10:00:00.000Z', text: 'queued', state: 'queued' },
        { at: '2026-12-23T10:05:00.000Z', text: 'decision 1', state: 'decision' },
        { at: '2026-12-23T10:10:00.000Z', text: 'running', state: 'running' },
        { at: '2026-12-23T11:00:00.000Z', text: 'entered decision again', state: 'decision' },
        { at: '2026-12-23T11:05:00.000Z', text: 'follow-up note' }
      ]
    })
    assert.equal(enteredStateSince(taskWithHistory), '2026-12-23T11:00:00.000Z')
  })

  it('merges equivalent approvals while preserving individual requests, merges exact questions and separates mount decisions', () => {
    const approvalPrompt = {
      type: 'approval' as const,
      id: 'blk-1',
      approvalId: 'appr-1',
      title: 'Run tests',
      summary: 'npm test',
      command: 'npm test',
      options: [],
      status: 'pending' as const
    }
    const tasks: EmployeeTask[] = [
      makeTask({ id: 'a-1', botId: 'bot-1', state: 'approval', prompt: approvalPrompt, updatedAt: '2026-12-23T10:00:00.000Z' }),
      makeTask({ id: 'a-2', botId: 'bot-2', state: 'approval', prompt: { ...approvalPrompt, id: 'blk-2', approvalId: 'appr-2', command: '  npm   test ' }, updatedAt: '2026-12-23T10:01:00.000Z' }),
      makeTask({ id: 'i-1', botId: 'bot-1', state: 'interrupted', summary: 'Task 12345678-1234-1234-1234-1234567890ab failed in /tmp/a/foo.ts after 30s', updatedAt: '2026-12-23T10:02:00.000Z' }),
      makeTask({ id: 'i-2', botId: 'bot-3', state: 'interrupted', summary: 'Task aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee failed in /var/b/bar.ts after 90s', updatedAt: '2026-12-23T10:03:00.000Z' }),
      makeTask({ id: 'd-1', botId: 'bot-1', state: 'decision', question: '是否保留旧接口？', updatedAt: '2026-12-23T10:04:00.000Z' }),
      makeTask({ id: 'd-2', botId: 'bot-2', state: 'decision', question: '是否保留旧接口？', updatedAt: '2026-12-23T10:05:00.000Z' }),
      makeTask({
        id: 'm-1',
        botId: 'bot-1',
        state: 'decision',
        question: '申请挂载 API',
        pendingMount: { projectId: 'proj-api', reason: '需要接口定义', requestedAccess: 'write', optionActions: ['write', 'read', 'keep'] },
        updatedAt: '2026-12-23T10:06:00.000Z'
      }),
      makeTask({
        id: 'm-2',
        botId: 'bot-2',
        state: 'decision',
        question: '申请挂载 API',
        pendingMount: { projectId: 'proj-api', reason: '需要接口定义', requestedAccess: 'write', optionActions: ['write', 'read', 'keep'] },
        updatedAt: '2026-12-23T10:07:00.000Z'
      }),
      makeTask({ id: 'g-1', botId: 'bot-1', state: 'delivered', summary: '完成交付', delivery: { content: 'done', files: [] }, updatedAt: '2026-12-23T10:08:00.000Z' }),
      makeTask({ id: 'g-2', botId: 'bot-2', state: 'delivered', summary: '完成交付', delivery: { content: 'done', files: [] }, updatedAt: '2026-12-23T10:09:00.000Z' })
    ]

    const queue = buildEscalationQueue(tasks)
    assert.equal(queue.length, 4)
    assert.deepEqual(queue[0]!.taskIds, ['a-1', 'a-2'])
    const requests = queue[0]!.requestIds!
    assert.notEqual(requests['a-1'], requests['a-2'])
    tasks[0]!.prompt = { ...approvalPrompt, approvalId: 'appr-next' }
    const nextRequests = buildEscalationQueue(tasks)[0]!.requestIds!
    assert.notEqual(nextRequests['a-1'], requests['a-1'])
    assert.equal(nextRequests['a-2'], requests['a-2'])
    assert.deepEqual(queue[1]!.taskIds, ['d-1', 'd-2'])
    assert.deepEqual(queue.slice(2).map(q => q.taskIds), [['m-1'], ['m-2']])
    assert.equal(queue[2]!.blockKey, undefined)
    assert.equal(queue[3]!.blockKey, undefined)
    assert.equal(computeBlockKey(tasks[8]!, 'delivered'), undefined)
  })

  it('acknowledges deliveries by ordinal, permits praise after rework and keeps results out of reception', () => {
    const oldDelivery = makeTask({
      id: 't-old',
      state: 'delivered',
      updatedAt: '2026-12-01T00:00:00.000Z',
      delivery: { content: 'v1', files: [] }
    })
    assert.equal(deliveryOrdinal(oldDelivery), 1)
    assert.equal(isUnacknowledgedDelivery(oldDelivery, {}), true)
    assert.equal(buildEscalationQueue([oldDelivery]).length, 0)

    assert.equal(isUnacknowledgedDelivery(oldDelivery, { 't-old': 1 }), false)

    const reworked: EmployeeTask = {
      ...oldDelivery,
      previousDeliveries: [{ at: '2026-12-01T00:00:00.000Z', goal: 'g', delivery: { content: 'v1', files: [] } }],
      delivery: { content: 'v2', files: [] }
    }
    assert.equal(deliveryOrdinal(reworked), 2)
    assert.equal(isUnacknowledgedDelivery(reworked, { 't-old': 1 }), true)
    assert.equal(isUnacknowledgedDelivery(reworked, { 't-old': 2 }), false)
    assert.equal(buildEscalationQueue([reworked]).length, 0)
  })
})
