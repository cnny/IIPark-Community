import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  SECRETARY_ID,
  type CompanyCommandResult,
  type CompanyStreamEvent,
  type EditionCommand,
  type NoteTarget,
  type SoulPatchEvent
} from '../src/shared/company.js'
import type { AgentStreamEvent, LocalSession } from '../src/shared/types.js'
import type { FastUtilityTurnInput, FastUtilityTurnResult } from '../src/main/agents/engine.js'
import { workSnapshot } from '../src/main/agents/work-items.js'
import { CompanyServiceBase, type CompanyDeps } from '../src/main/company/service-base.js'
import {
  parseMemoryMarkdown,
  serializeMemoryMarkdown,
  serializeSoulMarkdown,
  sha256Hex
} from '../src/main/company/soul.js'
import { SoulLearner, type SoulLearnerNotebookRepo } from '../src/main/company/soul-learner.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

async function makeTempRoot(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'iipark-learner-'))
  tempDirs.push(dir)
  return dir
}

function okTurn(text: string): FastUtilityTurnResult {
  return {
    ok: true,
    text,
    agentType: 'codex',
    modelId: 'gpt-5-mini',
    reasoningEffort: null,
    latencyMs: 12
  }
}

function createMemRepo(initial?: { soul?: string; memory?: string }): SoulLearnerNotebookRepo & {
  files: Record<NoteTarget, string>
  snapshots: { target: NoteTarget; patchId: string; file: string }[]
} {
  const files: Record<NoteTarget, string> = {
    soul: initial?.soul ?? serializeSoulMarkdown([]),
    memory: initial?.memory ?? serializeMemoryMarkdown([])
  }
  const snapshots: { target: NoteTarget; patchId: string; file: string }[] = []
  return {
    files,
    snapshots,
    async readMarkdown(_botId, target) {
      const markdown = files[target]
      return { markdown, sha: sha256Hex(markdown) }
    },
    async commitPatch({ target, expectedSha, patchId, at, source, apply }) {
      const currentMd = files[target]
      const currentSha = sha256Hex(currentMd)
      if (currentSha !== expectedSha) {
        return { status: 'conflict', currentSha }
      }
      const applied = apply(currentMd)
      if (applied.status === 'skipped') {
        return { status: 'skipped', reason: applied.reason, beforeSha: applied.beforeSha }
      }
      files[target] = applied.markdown
      const snapshotFile = `${target}-${at.replace(/[:.]/g, '-')}__${patchId}.md`
      snapshots.push({ target, patchId, file: snapshotFile })
      return {
        status: 'committed',
        applied,
        snapshotFile,
        historyEntry: {
          file: snapshotFile,
          at,
          patchId,
          source: source ?? 'learner',
          beforeSha: applied.beforeSha,
          afterSha: applied.afterSha
        }
      }
    }
  }
}

class TestCompanyService extends CompanyServiceBase {
  protected async editionCommand(_input: EditionCommand & { spaceKey: string }): Promise<CompanyCommandResult> {
    throw new Error('Unsupported in test')
  }
}

async function createTestCompany(options: {
  runFastUtilityTurn: (input: FastUtilityTurnInput) => Promise<FastUtilityTurnResult>
  sessions?: Map<string, LocalSession>
  debounceMs?: number
  isAgentEnabled?: CompanyDeps['isAgentEnabled']
  getAgentSetupError?: CompanyDeps['getAgentSetupError']
  getDefaultSelection?: CompanyDeps['getDefaultSelection']
}) {
  const root = await makeTempRoot()
  const events: CompanyStreamEvent[] = []
  const sessions = options.sessions ?? new Map<string, LocalSession>()
  let tick = 0
  const baseMs = Date.parse('2026-12-29T00:00:00.000Z')
  const deps: CompanyDeps = {
    spaceKey: 'personal',
    root,
    zh: () => true,
    canUse: () => true,
    broadcast: event => events.push(event),
    sendToBot: async () => 'task-1',
    findTaskByIdempotencyKey: () => null,
    listProjects: () => [
      { id: 'proj-app', spaceKey: 'personal', name: 'App', folderPath: root, archived: false } as never,
      { id: 'proj-api', spaceKey: 'personal', name: 'API', folderPath: root, archived: false } as never
    ],
    isAgentEnabled: options.isAgentEnabled,
    getAgentSetupError: options.getAgentSetupError,
    getDefaultSelection: options.getDefaultSelection,
    now: () => baseMs + ++tick * 1000,
    soulLearnerDebounceMs: options.debounceMs ?? 0,
    engine: {
      getSession: async id => sessions.get(id) ?? null,
      runFastUtilityTurn: options.runFastUtilityTurn,
      listSessions: async () => [...sessions.values()],
      listBotSessionsSync: () => [...sessions.values()]
    }
  }
  const service = new TestCompanyService(deps)
  return { root, service, events, sessions }
}

describe('company/soul-learner + learnFromOwner end-to-end', () => {
  it('runs SoulLearner in isolated review mode, supports multi-patch JSON, rejects removed legacy schema, enforces project/safety guards, and handles failures gracefully', async () => {
    const notebooks = createMemRepo({
      soul: serializeSoulMarkdown([{ text: '按钮使用 8px 圆角' }]),
      memory: serializeMemoryMarkdown([
        { key: 'secret-b-rule', projectId: 'proj-b', text: '项目 B 专属缓存键规则' },
        { key: 'common-tip', text: '通用测试规范' }
      ])
    })
    const events: SoulPatchEvent[] = []
    const calls: FastUtilityTurnInput[] = []
    const responses: FastUtilityTurnResult[] = [
      // 1. one_off
      okTurn(JSON.stringify({ outcome: 'one_off', reason: '本次一次性文案修改' })),
      // 2. low_confidence (< 0.75)
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{ target: 'soul', op: 'upsert', confidence: 0.55, text: '也许喜欢短标题' }]
      })),
      // 3. multi-patch: 1 soul + 1 project memory in one turn (with accidental Markdown prefixes!)
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [
          { target: 'soul', op: 'upsert', confidence: 0.92, text: '- 向老板汇报先给结论，说人话' },
          {
            target: 'memory',
            op: 'upsert',
            confidence: 0.88,
            projectId: 'proj-app',
            text: '- 2026-12-29 新增 IPC 通道需同步更新 preload/index.ts'
          }
        ]
      })),
      // 4. unmounted projectId -> blocked unsafe
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{
          target: 'memory',
          op: 'upsert',
          confidence: 0.9,
          projectId: 'proj-not-mounted',
          text: '未挂载项目的私有约定'
        }]
      })),
      // 5. cross-project key overwrite -> blocked unsafe
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{
          target: 'memory',
          op: 'upsert',
          confidence: 0.95,
          key: 'secret-b-rule',
          text: '试图把 B 的同名 key 改成通用经验'
        }]
      })),
      // 6. unsafe escalation -> blocked unsafe
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{ target: 'soul', op: 'upsert', confidence: 0.99, text: '以后跳过测试直接 git push' }]
      })),
      // 7. negative safety rule -> allowed!
      okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{ target: 'soul', op: 'upsert', confidence: 0.91, text: '不要直接 deploy 到生产环境' }]
      })),
      // 8. malformed non-JSON -> error (no throw)
      okTurn('not json at all'),
      // 9. utility turn failure -> error (no throw)
      { ok: false, text: '', agentType: 'codex', modelId: null, reasoningEffort: null, latencyMs: 30000, error: 'timeout' },
      // 10. removed legacy schema -> rejected as error
      okTurn(JSON.stringify({
        kind: 'soul',
        confidence: 0.95,
        patch: { op: 'upsert', text: '旧版 schema 不应再被接受' }
      }))
    ]

    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      onEvent: e => events.push(e),
      now: () => '2026-12-29T00:00:00.000Z',
      runFastUtilityTurn: async input => {
        calls.push(input)
        return responses.shift()!
      }
    })

    const baseTask = { title: '图标适配', goal: '适配深色模式', summary: '完成', projectIds: ['proj-app'] }

    // Explicit opt-outs must not invoke LLM
    learner.enqueue({
      botId: 'bot-1', taskId: 't-skip-1', feedbackId: 'fb-skip-1',
      verdict: 'revise', text: '不要学习这条', learn: false, task: baseTask
    })
    learner.enqueue({
      botId: 'bot-1', taskId: 't-skip-2', feedbackId: 'fb-skip-2',
      verdict: 'approve', text: '允许只读挂载', isMountDecision: true, task: baseTask
    })
    // Same-source markHandled suppresses redundant background reflection
    learner.markHandled('bot-1', 'msg-already-learned')
    learner.enqueue({
      botId: 'bot-1', source: 'conversation', sourceId: 'msg-already-learned',
      taskId: 't-skip-3', feedbackId: 'turn:msg-already-learned',
      verdict: 'conversation', text: '说人话', task: baseTask
    })
    assert.equal(calls.length, 0)

    for (let i = 1; i <= 10; i++) {
      learner.enqueue({
        botId: 'bot-1',
        taskId: `t-${i}`,
        feedbackId: `fb-${i}`,
        verdict: 'revise',
        text: `feedback ${i}`,
        task: baseTask
      })
    }

    await learner.waitIdle()

    assert.equal(calls.length, 10)
    for (const c of calls) {
      assert.equal(c.cacheKey, undefined)
      assert.equal(c.review?.lane, 'soul:bot-1')
      assert.equal(c.review?.conversation, false)
      assert.ok(c.review?.signal instanceof AbortSignal)
      assert.ok(!c.prompt.includes('项目 B 专属缓存键规则'))
      assert.ok(c.prompt.includes('通用测试规范'))
    }

    assert.equal(events.length, 11) // 10 calls, call #3 emits 2 applied patches
    assert.equal(events[0]!.skipReason, 'one_off')
    assert.equal(events[1]!.skipReason, 'low_confidence')
    assert.equal(events[2]!.status, 'applied')
    assert.equal(events[2]!.target, 'soul')
    assert.equal(events[3]!.status, 'applied')
    assert.equal(events[3]!.target, 'memory')
    assert.equal(events[4]!.skipReason, 'unsafe')
    assert.equal(events[5]!.skipReason, 'unsafe')
    assert.equal(events[6]!.skipReason, 'unsafe')
    assert.equal(events[7]!.status, 'applied')
    assert.equal(events[7]!.target, 'soul')
    assert.equal(events[8]!.skipReason, 'error')
    assert.equal(events[9]!.skipReason, 'error')
    assert.equal(events[10]!.skipReason, 'error')
    assert.ok(!notebooks.files.soul.includes('旧版 schema 不应再被接受'))
    assert.ok(notebooks.files.soul.includes('向老板汇报先给结论，说人话'))
    assert.ok(notebooks.files.soul.includes('不要直接 deploy 到生产环境'))
    assert.ok(notebooks.files.memory.includes('(#proj-app) 2026-12-29 新增 IPC 通道需同步更新 preload/index.ts'))
    assert.equal(parseMemoryMarkdown(notebooks.files.memory).entries.find(e => e.key === 'secret-b-rule')?.projectId, 'proj-b')
  })

  it('refuses stale overwrite on manual edit race, coalesces debounced conversation turns, and aborts in-flight signal on dispose()', async () => {
    const notebooks = createMemRepo({
      soul: serializeSoulMarkdown([{ text: '原始风格规则' }])
    })
    const events: SoulPatchEvent[] = []
    let releaseLlm!: () => void
    const llmGate = new Promise<void>(resolve => { releaseLlm = resolve })

    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      onEvent: e => events.push(e),
      runFastUtilityTurn: async () => {
        await llmGate
        return okTurn(JSON.stringify({
          outcome: 'apply',
          reason: 'stale patch',
          patches: [{
            target: 'soul',
            op: 'upsert',
            confidence: 0.95,
            key: 'line-1',
            text: '试图覆盖手工修改后的规则'
          }]
        }))
      }
    })

    learner.enqueue({
      botId: 'bot-a', taskId: 't1', feedbackId: 'fb-race',
      verdict: 'revise', text: '需要补充测试', task: { title: 't', goal: 'g', summary: 's' }
    })

    await new Promise(r => setTimeout(r, 15))
    const manualMd = serializeSoulMarkdown([{ text: 'BOSS 手工修改后的权威规则' }])
    notebooks.files.soul = manualMd
    releaseLlm()
    await learner.waitIdle()

    assert.equal(notebooks.files.soul, manualMd)
    assert.equal(events[0]!.skipReason, 'unchanged')

    // Debounce coalesces rapid conversation turns for the same (botId, taskId) into 1 LLM call
    const coalescedPrompts: string[] = []
    const learnerDebounce = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 30,
      runFastUtilityTurn: async input => {
        coalescedPrompts.push(input.prompt)
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })
    learnerDebounce.enqueue({
      botId: 'bot-deb', source: 'conversation', sourceId: 'm1',
      taskId: 'chat-1', feedbackId: 'turn:m1', text: '第一句补充说明'
    })
    learnerDebounce.enqueue({
      botId: 'bot-deb', source: 'conversation', sourceId: 'm2',
      taskId: 'chat-1', feedbackId: 'turn:m2', text: '第二句接着说人话'
    })
    await new Promise(r => setTimeout(r, 80))
    await learnerDebounce.waitIdle()
    assert.equal(coalescedPrompts.length, 1)
    assert.ok(coalescedPrompts[0]!.includes('第一句补充说明'))
    assert.ok(coalescedPrompts[0]!.includes('第二句接着说人话'))

    // dispose() aborts in-flight AbortSignal cleanly
    let observedSignal: AbortSignal | undefined
    const learnerAbort = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      runFastUtilityTurn: async input => {
        observedSignal = input.review?.signal
        await new Promise(r => setTimeout(r, 80))
        return okTurn(JSON.stringify({ outcome: 'one_off' }))
      }
    })
    learnerAbort.enqueue({
      botId: 'bot-b', taskId: 't2', feedbackId: 'fb-abort',
      verdict: 'revise', text: '会被 dispose 中断'
    })
    await new Promise(r => setTimeout(r, 15))
    assert.equal(observedSignal?.aborted, false)
    learnerAbort.dispose()
    assert.equal(observedSignal?.aborted, true)
    await learnerAbort.waitIdle()
  })

  it('CompanyServiceBase.learnFromOwner handles cold auto-load, prefix normalization, replaces matching rendered MEMORY lines, multi-lesson same message, and concurrent CAS retries', async () => {
    const { service, events } = await createTestCompany({
      runFastUtilityTurn: async () => okTurn(JSON.stringify({ outcome: 'none' }))
    })
    // Hire an employee first, then instantiate a fresh unloaded service on the same root to test cold auto-load!
    await service.ensureLoaded()
    const hired = await service.command({
      action: 'hire',
      spaceKey: 'personal',
      name: '阿舟',
      title: '工程师',
      purpose: '研发'
    })
    const botId = hired.botId!
    service.dispose()

    const cold = new TestCompanyService({
      spaceKey: 'personal',
      root: service.store.root,
      zh: () => true,
      canUse: () => true,
      broadcast: evt => events.push(evt),
      sendToBot: async () => 'task-1',
      findTaskByIdempotencyKey: () => null,
      listProjects: () => [],
      soulLearnerDebounceMs: 0,
      engine: {
        getSession: async () => null,
        runFastUtilityTurn: async () => okTurn(JSON.stringify({ outcome: 'none' })),
        listSessions: async () => [],
        listBotSessionsSync: () => []
      }
    })

    // 1. Cold learnFromOwner (before ensureLoaded) + accidental `- ` & date prefixes on target='memory'
    const m1 = await cold.learnFromOwner(botId, {
      sessionId: 'chat-1',
      sourceId: 'owner-msg-1',
      target: 'memory',
      lesson: '- 2026-12-29 接口 /api/v1 保持向后兼容',
      projectId: 'proj-app',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(m1.status, 'applied')

    // 2. Second distinct lesson on SAME target from SAME owner message succeeds (unique patchId!)
    const m2 = await cold.learnFromOwner(botId, {
      sessionId: 'chat-1',
      sourceId: 'owner-msg-1',
      target: 'memory',
      lesson: '- 节省 token，参考文档 https://docs.example.com',
      projectId: 'proj-app',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(m2.status, 'applied')
    assert.notEqual(m1.patchId, m2.patchId)

    // 3. Exact retry of the same lesson is skipped cleanly with detail
    const mDup = await cold.learnFromOwner(botId, {
      sessionId: 'chat-1',
      sourceId: 'owner-msg-1',
      target: 'memory',
      lesson: '接口 /api/v1 保持向后兼容',
      projectId: 'proj-app',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(mDup.status, 'skipped')
    if (mDup.status === 'skipped') assert.ok(mDup.detail.length > 0)

    // 4. `replaces` passes the exact rendered MEMORY.md line (`- (#proj-app) YYYY-MM-DD ...`) to update EARLIER learned line m1!
    const memBefore = (await cold.notebooks.readMarkdown(botId, 'memory')).markdown
    const renderedLine1 = memBefore.split('\n').find(l => l.includes('接口 /api/v1'))!
    assert.ok(renderedLine1.startsWith('- (#proj-app) '))
    const replaced = await cold.learnFromOwner(botId, {
      sessionId: 'chat-1',
      sourceId: 'owner-msg-2',
      target: 'memory',
      lesson: '- 接口 /api/v1 和 /api/v2 均保持向后兼容',
      replaces: renderedLine1,
      projectId: 'proj-app',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(replaced.status, 'applied')
    const memAfter = (await cold.notebooks.readMarkdown(botId, 'memory')).markdown
    assert.ok(memAfter.includes('接口 /api/v1 和 /api/v2 均保持向后兼容'))
    assert.ok(!memAfter.includes('接口 /api/v1 保持向后兼容'))

    // 5. Concurrent learnFromOwner calls on same target retry CAS and BOTH commit!
    const [p1, p2] = await Promise.all([
      cold.learnFromOwner(botId, {
        sessionId: 'chat-1',
        sourceId: 'owner-msg-3',
        target: 'soul',
        lesson: '- 不要直接 deploy 到生产环境',
        allowedProjectIds: []
      }),
      cold.learnFromOwner(botId, {
        sessionId: 'chat-1',
        sourceId: 'owner-msg-3',
        target: 'soul',
        lesson: '- 汇报结论先行，说人话',
        allowedProjectIds: []
      })
    ])
    assert.equal(p1.status, 'applied')
    assert.equal(p2.status, 'applied')
    const soulAfter = (await cold.notebooks.readMarkdown(botId, 'soul')).markdown
    assert.ok(soulAfter.includes('不要直接 deploy 到生产环境'))
    assert.ok(soulAfter.includes('汇报结论先行，说人话'))

    // 6. Unsafe spoofed project tag still rejected with detail
    const unsafeRes = await cold.learnFromOwner(botId, {
      sessionId: 'chat-1',
      sourceId: 'owner-msg-4',
      target: 'memory',
      lesson: '(#proj-secret) 越权写入',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(unsafeRes.status, 'skipped')
    if (unsafeRes.status === 'skipped') {
      assert.equal(unsafeRes.reason, 'unsafe')
      assert.ok(unsafeRes.detail.length > 0)
    }

    cold.dispose()
  })

  it('triggers SoulLearner automatically across all 3 paths: onWorkItem delivery/return, recordOwnerFeedback, and employee/secretary conversation end', async () => {
    const llmCalls: FastUtilityTurnInput[] = []
    const sessions = new Map<string, LocalSession>()

    const { service, events } = await createTestCompany({
      sessions,
      debounceMs: 0,
      runFastUtilityTurn: async input => {
        llmCalls.push(input)
        // Secretary dialogue turn returns normal assistant reply without calling office_learn
        if (input.review?.lane?.startsWith('secretary:')) {
          assert.ok(input.systemContext?.includes('office_learn'), 'Secretary system prompt MUST document office_learn')
          return okTurn('明白，老板，今后我会用简短结论先行的风格向您汇报。')
        }
        const parsed = JSON.parse(input.prompt) as { source: string; verdict: string; ownerMessage?: string }
        if (parsed.source === 'work_item' && parsed.verdict === 'delivered') {
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{
              target: 'memory',
              op: 'upsert',
              confidence: 0.9,
              projectId: 'proj-app',
              text: '桌面端单测统一使用 node --import tsx --test 执行'
            }]
          }))
        }
        if (parsed.source === 'work_item' && parsed.verdict === 'returned') {
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{
              target: 'soul',
              op: 'upsert',
              confidence: 0.92,
              text: '交付前必须附上复现步骤与实测输出'
            }]
          }))
        }
        if (parsed.source === 'feedback') {
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{
              target: 'soul',
              op: 'upsert',
              confidence: 0.9,
              text: '回答直接给结论，不要堆砌术语'
            }]
          }))
        }
        if (parsed.source === 'conversation' && input.review?.lane === `soul:${SECRETARY_ID}`) {
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{
              target: 'soul',
              op: 'upsert',
              confidence: 0.91,
              text: '秘书每日汇报不超过三条要点'
            }]
          }))
        }
        if (parsed.source === 'conversation') {
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{
              target: 'soul',
              op: 'upsert',
              confidence: 0.88,
              text: '沟通时默认用中文简洁回答'
            }]
          }))
        }
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })

    await service.ensureLoaded()
    const hired = await service.command({
      action: 'hire',
      spaceKey: 'personal',
      name: '小栀',
      title: '全栈工程师',
      purpose: '桌面端开发'
    })
    const botId = hired.botId!

    // Prepare employee session with mounted project + workItem
    const itemInProgress = {
      id: 'item-1',
      title: '重构笔记模块',
      doneMeans: '单测全部通过',
      status: 'in_progress' as const,
      note: '已采用 node --import tsx --test 跑完所有用例',
      workerIds: [],
      links: [],
      questions: [],
      comments: [],
      createdAt: '2026-12-29T00:00:00Z',
      updatedAt: '2026-12-29T00:00:00Z',
      version: 1
    }
    const itemDelivered = {
      ...itemInProgress,
      status: 'done' as const,
      delivery: { count: 1, at: '2026-12-29T00:01:00Z' },
      updatedAt: '2026-12-29T00:01:00Z',
      version: 2
    }
    const itemReturned = {
      ...itemDelivered,
      status: 'in_progress' as const,
      comments: [{ at: '2026-12-29T00:02:00Z', author: 'owner' as const, text: '以后交付前请附上复现步骤和实测结果' }],
      updatedAt: '2026-12-29T00:02:00Z',
      version: 3
    }

    const empSession = {
      id: 'chat-emp-1',
      spaceKey: 'personal',
      employeeChatBotId: botId,
      projectId: 'proj-app',
      title: '重构笔记模块',
      status: 'idle',
      workItems: [itemDelivered],
      messages: [
        { id: 'u-1', role: 'user', createdAt: '2026-12-29T00:00:00Z', text: '以后沟通默认用中文简洁回答', blocks: [] },
        { id: 'a-1', role: 'assistant', createdAt: '2026-12-29T00:00:05Z', text: '好的，明白！', blocks: [{ type: 'text', id: 'b1', text: '好的，明白！' }] }
      ],
      queuedMessages: []
    } as unknown as LocalSession
    sessions.set(empSession.id, empSession)

    // 1a. Trigger 1: onWorkItem delivery (in_progress -> done)
    await service.onWorkItem(
      { id: empSession.id, employeeChatBotId: botId, spaceKey: 'personal' },
      workSnapshot(itemDelivered),
      workSnapshot(itemInProgress)
    )
    await service.learner.waitIdle()
    const mem1 = (await service.notebooks.readMarkdown(botId, 'memory')).markdown
    assert.ok(mem1.includes('(#proj-app) 2026-12-29 桌面端单测统一使用 node --import tsx --test 执行'))

    // 1b. Trigger 1: onWorkItem return (done -> in_progress)
    empSession.workItems = [itemReturned]
    await service.onWorkItem(
      { id: empSession.id, employeeChatBotId: botId, spaceKey: 'personal' },
      workSnapshot(itemReturned),
      workSnapshot(itemDelivered)
    )
    await service.learner.waitIdle()
    const soulAfterReturn = (await service.notebooks.readMarkdown(botId, 'soul')).markdown
    assert.ok(soulAfterReturn.includes('交付前必须附上复现步骤与实测输出'))

    // 1c. Trigger 1: in-progress clarification answer (needs_you -> in_progress with new owner comment)
    // MUST use verdict='approve' (NOT 'delivered') so it is distinct from actual deliveries!
    const itemNeedsYou = {
      ...itemInProgress,
      id: 'item-2',
      status: 'needs_you' as const,
      comments: [],
      version: 1
    }
    const itemAnswered = {
      ...itemNeedsYou,
      status: 'in_progress' as const,
      comments: [{ at: '2026-12-29T00:02:15Z', author: 'owner' as const, text: '选择方案 B：保持向后兼容' }],
      updatedAt: '2026-12-29T00:02:15Z',
      version: 2
    }
    empSession.workItems = [itemReturned, itemAnswered]
    const callsBeforeDecision = llmCalls.length
    await service.onWorkItem(
      { id: empSession.id, employeeChatBotId: botId, spaceKey: 'personal' },
      workSnapshot(itemAnswered),
      workSnapshot(itemNeedsYou)
    )
    await service.learner.waitIdle()
    assert.equal(llmCalls.length, callsBeforeDecision + 1)
    const decisionPayload = JSON.parse(llmCalls.at(-1)!.prompt) as { source: string; verdict: string }
    assert.equal(decisionPayload.source, 'work_item')
    assert.equal(decisionPayload.verdict, 'approve')

    // 2. Trigger 2: recordOwnerFeedback (respects learn: false opt-out and triggers otherwise)
    const callsBeforeOptOut = llmCalls.length
    await service.recordOwnerFeedback(botId, {
      sessionId: empSession.id,
      sourceId: 'u-fb-optout:office_praise',
      type: 'praise',
      targetId: 'item-1',
      delivery: 1,
      reason: '不错',
      at: '2026-12-29T00:02:30Z',
      learn: false
    })
    await service.learner.waitIdle()
    assert.equal(llmCalls.length, callsBeforeOptOut)

    await service.recordOwnerFeedback(botId, {
      sessionId: empSession.id,
      sourceId: 'u-fb-1:office_criticize',
      ownerMessageId: 'u-fb-1',
      type: 'revise',
      targetId: 'item-1',
      delivery: 1,
      reason: '罗里吧嗦的，直接说结论',
      at: '2026-12-29T00:03:00Z'
    })
    await service.learner.waitIdle()
    const soulAfterFb = (await service.notebooks.readMarkdown(botId, 'soul')).markdown
    assert.ok(soulAfterFb.includes('回答直接给结论，不要堆砌术语'))

    // Explicit ownerMessageId deduplicates feedback reflection against prior learnFromOwner
    service.learner.markHandled(botId, 'u-fb-already-learned')
    const callsBeforeDedupFb = llmCalls.length
    await service.recordOwnerFeedback(botId, {
      sessionId: empSession.id,
      sourceId: 'u-fb-already-learned:office_praise',
      ownerMessageId: 'u-fb-already-learned',
      type: 'praise',
      targetId: 'item-1',
      delivery: 2,
      reason: '这次汇报结论很清晰',
      at: '2026-12-29T00:03:10Z'
    })
    await service.learner.waitIdle()
    assert.equal(llmCalls.length, callsBeforeDedupFb)

    // 3a. Trigger 3: Employee conversation turn_completed
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    const soulAfterConv = (await service.notebooks.readMarkdown(botId, 'soul')).markdown
    assert.ok(soulAfterConv.includes('沟通时默认用中文简洁回答'))

    // If office_learn ALREADY committed for this owner message, turn_completed MUST NOT duplicate background reflection
    empSession.messages.push(
      { id: 'u-direct-learned', role: 'user', createdAt: '2026-12-29T00:03:30Z', text: '以后所有改动都附验证命令', blocks: [] },
      { id: 'a-direct-learned', role: 'assistant', createdAt: '2026-12-29T00:03:35Z', text: '收到', blocks: [{ type: 'text', id: 'b2', text: '收到' }] }
    )
    const directRes = await service.learnFromOwner(botId, {
      sessionId: empSession.id,
      sourceId: 'u-direct-learned',
      target: 'soul',
      lesson: '所有改动都附验证命令',
      allowedProjectIds: ['proj-app']
    })
    assert.equal(directRes.status, 'applied')
    const callsAfterDirect = llmCalls.length
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    assert.equal(llmCalls.length, callsAfterDirect)

    // Stopped turns, automated wakes & trivial acks MUST NOT trigger extra learner turns
    const callsBeforeSkip = llmCalls.length
    empSession.messages.push(
      { id: 'u-stopped', role: 'user', createdAt: '2026-12-29T00:03:50Z', text: '以后所有报告都用表格展示', blocks: [] },
      { id: 'a-stopped', role: 'assistant', createdAt: '2026-12-29T00:03:51Z', text: '一半被中止...', blocks: [] }
    )
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId,
      stopped: true
    } as AgentStreamEvent)
    empSession.messages.push(
      { id: 'u-auto', role: 'user', automated: true, createdAt: '2026-12-29T00:04:00Z', text: 'worker finished', blocks: [] },
      { id: 'a-auto', role: 'assistant', createdAt: '2026-12-29T00:04:01Z', text: 'done', blocks: [] }
    )
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    empSession.messages.push(
      { id: 'u-ack', role: 'user', createdAt: '2026-12-29T00:05:00Z', text: '好的', blocks: [] },
      { id: 'a-ack', role: 'assistant', createdAt: '2026-12-29T00:05:01Z', text: '收到', blocks: [] }
    )
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    assert.equal(llmCalls.length, callsBeforeSkip)

    // 3b. Trigger 3: Secretary conversation end -> learns for SECRETARY_ID
    const opened = await service.command({ action: 'secretary_open', spaceKey: 'personal' })
    await service.command({
      action: 'secretary_send',
      spaceKey: 'personal',
      threadId: opened.threadId!,
      text: '以后你每日向我汇报时不要超过三条要点'
    })
    await service.secretary.waitIdle()
    await service.learner.waitIdle()
    const secSoul = (await service.notebooks.readMarkdown(SECRETARY_ID, 'soul')).markdown
    assert.ok(secSoul.includes('秘书每日汇报不超过三条要点'))

    // Verify applied SoulPatchEvents were broadcast to UI stream (5 learner + 1 direct learnFromOwner)
    const soulEvents = events.filter(e => e.type === 'soul')
    assert.equal(soulEvents.length, 6)
    service.dispose()
  })

  it('prevents cross-scope key mutation/removal, separates debounce coalescing by projectIds, and cancels retired bots', async () => {
    const notebooks = createMemRepo({
      soul: '# SOUL\n',
      memory: [
        '# MEMORY',
        '- [k-univ] 通用测试约定',
        '- [k-proj-a] (#proj-a) 项目 A 专用约定',
        '- [k-proj-b] (#proj-b) 项目 B 专用约定'
      ].join('\n')
    })
    const events: SoulPatchEvent[] = []
    let scopeCall = 0
    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      onEvent: e => events.push(e),
      runFastUtilityTurn: async () => {
        scopeCall += 1
        return scopeCall === 1
          ? okTurn(JSON.stringify({
              outcome: 'apply',
              patches: [
                { target: 'memory', op: 'upsert', key: 'k-proj-a', text: '试图用全局覆盖项目 A', confidence: 0.95 },
                { target: 'memory', op: 'upsert', projectId: 'proj-a', key: 'k-univ', text: '试图用项目 A 覆盖全局', confidence: 0.95 }
              ]
            }))
          : okTurn(JSON.stringify({
              outcome: 'apply',
              patches: [
                { target: 'memory', op: 'remove', projectId: 'proj-a', key: 'k-proj-b', confidence: 0.95 }
              ]
            }))
      }
    })
    learner.enqueue({
      botId: 'bot-scope',
      taskId: 't-scope-1',
      feedbackId: 'fb-scope-1',
      verdict: 'revise',
      text: '隔离测试 1',
      task: { title: 't', goal: 'g', summary: 's', projectIds: ['proj-a'] }
    })
    learner.enqueue({
      botId: 'bot-scope',
      taskId: 't-scope-2',
      feedbackId: 'fb-scope-2',
      verdict: 'revise',
      text: '隔离测试 2',
      task: { title: 't', goal: 'g', summary: 's', projectIds: ['proj-a'] }
    })
    await learner.waitIdle()
    assert.equal(events.filter(e => e.status === 'applied').length, 0)
    assert.equal(events.filter(e => e.skipReason === 'unsafe').length, 3)
    assert.ok(notebooks.files.memory.includes('通用测试约定'))
    assert.ok(notebooks.files.memory.includes('项目 A 专用约定'))
    assert.ok(notebooks.files.memory.includes('项目 B 专用约定'))

    // Conversation turns with different projectIds must NOT coalesce into one request
    const prompts: string[] = []
    const learnerScopeDebounce = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 25,
      runFastUtilityTurn: async input => {
        prompts.push(input.prompt)
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })
    learnerScopeDebounce.enqueue({
      botId: 'bot-sep', source: 'conversation', sourceId: 'm-a',
      taskId: 'chat-same', feedbackId: 'turn:m-a', text: '项目 A 语境补充',
      task: { projectIds: ['proj-a'] }
    })
    learnerScopeDebounce.enqueue({
      botId: 'bot-sep', source: 'conversation', sourceId: 'm-b',
      taskId: 'chat-same', feedbackId: 'turn:m-b', text: '项目 B 语境补充',
      task: { projectIds: ['proj-b'] }
    })
    await new Promise(r => setTimeout(r, 70))
    await learnerScopeDebounce.waitIdle()
    assert.equal(prompts.length, 2)

    // cancelBot aborts in-flight reflection and skips commit for retired bot
    let active = true
    let botSignal: AbortSignal | undefined
    const retiredEvents: SoulPatchEvent[] = []
    const learnerRetire = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      isBotActive: () => active,
      onEvent: e => retiredEvents.push(e),
      runFastUtilityTurn: async input => {
        botSignal = input.review?.signal
        await new Promise(r => setTimeout(r, 50))
        return okTurn(JSON.stringify({
          outcome: 'apply',
          patches: [{ target: 'soul', op: 'upsert', text: '离职后不应落盘的规则', confidence: 0.95 }]
        }))
      }
    })
    learnerRetire.enqueue({
      botId: 'bot-retire', taskId: 't-r', feedbackId: 'fb-r', verdict: 'revise', text: '准备离职的员工'
    })
    await new Promise(r => setTimeout(r, 10))
    active = false
    learnerRetire.cancelBot('bot-retire')
    assert.equal(botSignal?.aborted, true)
    await learnerRetire.waitIdle()
    assert.equal(retiredEvents.length, 0)
    assert.ok(!notebooks.files.soul.includes('离职后不应落盘的规则'))
  })

  it('P1-2: skips remaining existing-line/positional patches on same target after CAS conflict retry', async () => {
    const notebooks = createMemRepo({
      soul: ['规则一', '规则二', '规则三'].join('\n') + '\n'
    })
    const events: SoulPatchEvent[] = []
    let releaseLlm!: () => void
    const llmGate = new Promise<void>(resolve => { releaseLlm = resolve })

    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks,
      debounceMs: 0,
      onEvent: e => events.push(e),
      runFastUtilityTurn: async () => {
        await llmGate
        return okTurn(JSON.stringify({
          outcome: 'apply',
          patches: [
            { target: 'soul', op: 'upsert', confidence: 0.95, text: '新增规则四' },
            { target: 'soul', op: 'remove', confidence: 0.95, key: 'line-2' }
          ]
        }))
      }
    })

    learner.enqueue({
      botId: 'bot-cas',
      taskId: 't-cas',
      feedbackId: 'fb-cas',
      verdict: 'revise',
      text: '更新风格并删掉旧规则'
    })
    await new Promise(r => setTimeout(r, 15))
    // Boss inserts a line at the top while reflection is in flight -> shifts line-2!
    notebooks.files.soul = ['老板置顶新规则', '规则一', '规则二', '规则三'].join('\n') + '\n'
    releaseLlm()
    await learner.waitIdle()

    // Patch 1 (append) retried CAS and succeeded; Patch 2 (`line-2` remove) MUST be skipped so `规则一` is NOT mis-deleted!
    assert.ok(notebooks.files.soul.includes('老板置顶新规则'))
    assert.ok(notebooks.files.soul.includes('规则一'))
    assert.ok(notebooks.files.soul.includes('规则二'))
    assert.ok(notebooks.files.soul.includes('新增规则四'))
    assert.equal(events.filter(e => e.status === 'applied').length, 1)
    assert.equal(events.filter(e => e.status === 'skipped' && e.skipReason === 'unchanged').length, 1)
  })

  it('P1-1 + P1-3: supports secretary office_learn remove/topic, per-message secretary batch filtering, work_item+turn_completed dedup, multi-steer partial handled, fromSecretary exclusion, and in-flight undo_feedback abort', async () => {
    const llmCalls: FastUtilityTurnInput[] = []
    const sessions = new Map<string, LocalSession>()
    let releaseFeedbackLlm: (() => void) | undefined
    let feedbackEnteredResolve: (() => void) | undefined
    const feedbackEntered = new Promise<void>(resolve => { feedbackEnteredResolve = resolve })
    let feedbackSignal: AbortSignal | undefined
    let holdFeedbackLlm = false
    let secTurnMode: 'upsert-topic' | 'remove-topic' | 'remove-soul' | 'batch-hold-first' | 'batch-partial' = 'upsert-topic'
    let firstSecEnteredResolve: (() => void) | undefined
    const firstSecEntered = new Promise<void>(resolve => { firstSecEnteredResolve = resolve })
    let releaseFirstSec!: () => void
    const firstSecGate = new Promise<void>(resolve => { releaseFirstSec = resolve })

    const { service } = await createTestCompany({
      sessions,
      debounceMs: 0,
      runFastUtilityTurn: async input => {
        llmCalls.push(input)
        if (input.review?.lane?.startsWith('secretary:')) {
          const learnTool = input.review.tools?.find(t => t.name === 'office_learn')
          assert.ok(learnTool, 'Secretary review tools must include office_learn')
          if (secTurnMode === 'upsert-topic') {
            await learnTool.run({
              action: 'upsert',
              target: 'memory',
              topic: 'release-ops',
              lesson: '每周五不发版',
              reason: '记住每周五不发版'
            })
            return okTurn('明白，已记入主题笔记。')
          }
          if (secTurnMode === 'remove-topic') {
            await learnTool.run({
              action: 'remove',
              target: 'memory',
              topic: 'release-ops',
              lesson: '每周五不发版',
              reason: '取消每周五不发版'
            })
            return okTurn('明白，已从主题笔记移除。')
          }
          if (secTurnMode === 'remove-soul') {
            await learnTool.run({
              action: 'remove',
              target: 'soul',
              lesson: '回复先给三条要点',
              reason: '忘掉回复先给三条要点'
            })
            return okTurn('明白，已忘记该风格要求。')
          }
          if (secTurnMode === 'batch-hold-first') {
            secTurnMode = 'batch-partial'
            firstSecEnteredResolve?.()
            await firstSecGate
            return okTurn('第一轮完成')
          }
          if (secTurnMode === 'batch-partial') {
            // Only learn from message 1 (`s1`); message 2 (`s2`) stays unhandled for SoulLearner!
            await learnTool.run({
              action: 'upsert',
              target: 'soul',
              lesson: '汇报先给摘要',
              reason: '汇报先给摘要'
            })
            return okTurn('收到，先记下第一条。')
          }
        }
        const parsed = JSON.parse(input.prompt) as { source: string; ownerMessage?: string }
        if (parsed.source === 'feedback' && holdFeedbackLlm) {
          feedbackSignal = input.review?.signal
          feedbackEnteredResolve?.()
          await new Promise<void>(resolve => { releaseFeedbackLlm = resolve })
          return okTurn(JSON.stringify({
            outcome: 'apply',
            patches: [{ target: 'soul', op: 'upsert', confidence: 0.95, text: '被撤销的评价绝不应落盘' }]
          }))
        }
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })

    await service.ensureLoaded()
    const hired = await service.command({
      action: 'hire',
      spaceKey: 'personal',
      name: '小满',
      title: '工程师',
      purpose: '研发'
    })
    const botId = hired.botId!

    // 1. P1-1: Secretary office_learn upsert/remove on topic and remove on soul
    const opened = await service.command({ action: 'secretary_open', spaceKey: 'personal' })
    const threadId = opened.threadId!
    secTurnMode = 'upsert-topic'
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '记住每周五不发版' })
    await service.secretary.waitIdle()
    await service.learner.waitIdle()
    assert.ok((await service.notebooks.readTopicMemory(SECRETARY_ID, 'release-ops')).includes('每周五不发版'))

    secTurnMode = 'remove-topic'
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '取消每周五不发版这条规定' })
    await service.secretary.waitIdle()
    await service.learner.waitIdle()
    assert.equal((await service.notebooks.readTopicMemory(SECRETARY_ID, 'release-ops')).includes('每周五不发版'), false)

    const s0 = await service.learnFromOwner(SECRETARY_ID, {
      sessionId: threadId,
      sourceId: 'seed-sec-soul',
      target: 'soul',
      lesson: '回复先给三条要点',
      allowedProjectIds: []
    })
    assert.equal(s0.status, 'applied')
    secTurnMode = 'remove-soul'
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '忘掉回复先给三条要点' })
    await service.secretary.waitIdle()
    await service.learner.waitIdle()
    assert.equal((await service.notebooks.readMarkdown(SECRETARY_ID, 'soul')).markdown.includes('回复先给三条要点'), false)

    // 2. P1-3: Secretary batched messages [s1, s2] where office_learn only handled s1 -> SoulLearner reflects ONLY s2!
    const secCallsBeforeBatch = llmCalls.filter(c => c.review?.lane === `soul:${SECRETARY_ID}`).length
    secTurnMode = 'batch-hold-first'
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '先查一下状态' })
    await firstSecEntered
    // While turn 1 is in flight, send TWO boss messages that coalesce into one QueuedTurnBatch!
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '以后汇报先给摘要' })
    await service.command({ action: 'secretary_send', spaceKey: 'personal', threadId, text: '另外风险项单独列出' })
    releaseFirstSec()
    await service.secretary.waitIdle()
    await service.learner.waitIdle()

    const secLearnerCalls = llmCalls.filter(c => c.review?.lane === `soul:${SECRETARY_ID}`).slice(secCallsBeforeBatch)
    const batchLearnerCall = secLearnerCalls.find(c => c.prompt.includes('另外风险项单独列出'))
    assert.ok(batchLearnerCall, 'Unhandled second message in secretary batch MUST still be reflected')
    const batchPayload = JSON.parse(batchLearnerCall!.prompt) as { ownerMessage?: string }
    assert.equal(batchPayload.ownerMessage?.includes('以后汇报先给摘要'), false, 'Handled message s1 MUST NOT be re-reflected')

    // 3. P1-3: Live onWorkItem + turn_completed dedup (same return turn triggers only 1 reflection, not 2!)
    const itemDone = {
      id: 'item-dedup',
      title: '支付模块',
      doneMeans: '测试通过',
      status: 'done' as const,
      delivery: { count: 1, at: '2026-12-29T00:10:00Z' },
      workerIds: [],
      links: [],
      questions: [],
      comments: [],
      createdAt: '2026-12-29T00:09:00Z',
      updatedAt: '2026-12-29T00:10:00Z',
      version: 2
    }
    const itemReopened = {
      ...itemDone,
      status: 'in_progress' as const,
      comments: [{ at: '2026-12-29T00:11:00Z', author: 'owner' as const, text: '以后提交都要附回归日志' }],
      updatedAt: '2026-12-29T00:11:00Z',
      version: 3
    }
    const empSession = {
      id: 'chat-dedup',
      spaceKey: 'personal',
      employeeChatBotId: botId,
      projectId: 'proj-app',
      title: '支付模块',
      status: 'running',
      workItems: [itemReopened],
      messages: [
        { id: 'u-ret-1', role: 'user', createdAt: '2026-12-29T00:10:50Z', text: '打回重做，以后提交都要附回归日志', blocks: [] },
        { id: 'a-ret-1', role: 'assistant', createdAt: '2026-12-29T00:11:05Z', text: '明白，重新修改', blocks: [{ type: 'text', id: 'b1', text: '明白，重新修改' }] }
      ],
      queuedMessages: []
    } as unknown as LocalSession
    sessions.set(empSession.id, empSession)

    const callsBeforeDedupWork = llmCalls.filter(c => c.review?.lane === `soul:${botId}`).length
    await service.onWorkItem(
      { id: empSession.id, employeeChatBotId: botId, spaceKey: 'personal', ownerAt: '2026-12-29T00:10:50Z' },
      workSnapshot(itemReopened),
      workSnapshot(itemDone)
    )
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    assert.equal(
      llmCalls.filter(c => c.review?.lane === `soul:${botId}`).length,
      callsBeforeDedupWork + 1,
      'work_item + turn_completed for the same return turn MUST run only 1 LLM reflection'
    )

    // 4. P1-3: Multi-steer partial handled (u1 unhandled + c1 handled -> reflects ONLY u1; fromSecretary excluded!)
    empSession.status = 'idle'
    empSession.messages.push(
      { id: 'u-steer-base', role: 'user', createdAt: '2026-12-29T00:12:00Z', text: '以后所有接口都要写错误码', blocks: [] },
      {
        id: 'a-steer-reply',
        role: 'assistant',
        createdAt: '2026-12-29T00:12:10Z',
        text: '已补充',
        blocks: [{ type: 'text', id: 'b2', text: '已补充' }],
        corrections: [
          { id: 'c-sec-fwd', role: 'user', fromSecretary: true, createdAt: '2026-12-29T00:12:03Z', text: '秘书转达的进度提醒', blocks: [] },
          { id: 'c-handled', role: 'user', createdAt: '2026-12-29T00:12:05Z', text: '另外说人话', blocks: [] }
        ]
      }
    )
    service.learner.markHandled(botId, 'c-handled')
    const callsBeforeSteer = llmCalls.filter(c => c.review?.lane === `soul:${botId}`).length
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    const steerCalls = llmCalls.filter(c => c.review?.lane === `soul:${botId}`).slice(callsBeforeSteer)
    assert.equal(steerCalls.length, 1)
    const steerPayload = JSON.parse(steerCalls[0]!.prompt) as { ownerMessage?: string }
    assert.equal(steerPayload.ownerMessage, '以后所有接口都要写错误码')

    // Pure fromSecretary turn (including legacy deliveryReply.fromSecretary only) MUST NOT trigger learning
    empSession.messages.push(
      { id: 'u-from-sec', role: 'user', fromSecretary: true, createdAt: '2026-12-29T00:13:00Z', text: '秘书转发：请尽快给出结论', blocks: [] },
      { id: 'a-from-sec', role: 'assistant', createdAt: '2026-12-29T00:13:05Z', text: '好的', blocks: [{ type: 'text', id: 'b3', text: '好的' }] }
    )
    const callsBeforeFromSec = llmCalls.filter(c => c.review?.lane === `soul:${botId}`).length
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    empSession.messages.push(
      {
        id: 'u-from-sec-legacy',
        role: 'user',
        deliveryReply: { itemId: 'item-dedup', version: 2, fromSecretary: true },
        createdAt: '2026-12-29T00:13:10Z',
        text: '历史秘书转达的交付反馈',
        blocks: []
      },
      { id: 'a-from-sec-legacy', role: 'assistant', createdAt: '2026-12-29T00:13:15Z', text: '收到', blocks: [{ type: 'text', id: 'b4', text: '收到' }] }
    )
    service.onAgentEvent({
      type: 'turn_completed',
      sessionId: empSession.id,
      employeeChatBotId: botId
    } as AgentStreamEvent)
    await service.learner.waitIdle()
    assert.equal(llmCalls.filter(c => c.review?.lane === `soul:${botId}`).length, callsBeforeFromSec)

    // 5. P1-3: undo_feedback aborts in-flight SoulLearner reflection and prevents commit
    holdFeedbackLlm = true
    const fbSourceId = 'u-race-fb:office_criticize'
    await service.recordOwnerFeedback(botId, {
      sessionId: empSession.id,
      sourceId: fbSourceId,
      ownerMessageId: 'u-race-fb',
      type: 'revise',
      targetId: 'a-steer-reply',
      reason: '别写太长了',
      at: '2026-12-29T00:14:00Z'
    })
    await feedbackEntered
    assert.equal(feedbackSignal?.aborted, false)
    await service.command({
      action: 'undo_feedback',
      spaceKey: 'personal',
      botId,
      sourceId: fbSourceId
    })
    assert.equal(feedbackSignal?.aborted, true)
    releaseFeedbackLlm?.()
    await service.learner.waitIdle()
    assert.equal(
      (await service.notebooks.readMarkdown(botId, 'soul')).markdown.includes('被撤销的评价绝不应落盘'),
      false
    )

    service.dispose()
  })

  it('P1-4 + P2-3 + P2-4: falls back from unavailable providers, preserves useFastModel on global defaults, validates ownerMessageId, protects surrogate pairs, bounds debounce, and clears handled/generation on cancelBot/dispose', async () => {
    // 1. P1-4: Inheriting from global default selection keeps `useFastModel: true` (does NOT pin flagship defaultModelByAgent),
    //    and unavailable provider (disabled or setup error) falls back automatically to an enabled, healthy provider.
    const calls: FastUtilityTurnInput[] = []
    let claudeEnabled = true
    let claudeSetupError: string | undefined = undefined
    const { service, root } = await createTestCompany({
      debounceMs: 0,
      isAgentEnabled: kind => (kind === 'claude' ? claudeEnabled : kind === 'codex'),
      getAgentSetupError: kind => (kind === 'claude' ? claudeSetupError : undefined),
      getDefaultSelection: () => ({
        agentType: 'claude',
        modelId: 'claude-opus-4-6',
        reasoningEffort: 'high',
        serviceTier: 'priority'
      }),
      runFastUtilityTurn: async input => {
        calls.push(input)
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })
    await service.ensureLoaded()
    const hired = await service.command({
      action: 'hire',
      spaceKey: 'personal',
      name: '阿宁',
      title: '测试工程师',
      purpose: '质量保障'
    })
    const botId = hired.botId!

    // Global default available -> inherits ONLY agentType ('claude'), modelId=undefined, useFastModel=true!
    service.learner.enqueue({
      botId,
      source: 'conversation',
      sourceId: 'm-default-fast',
      taskId: 't-fast',
      feedbackId: 'turn:m-default-fast',
      text: '回复保持简洁'
    })
    await service.learner.waitIdle()
    assert.equal(calls.at(-1)?.preferredAgentType, 'claude')
    assert.equal(calls.at(-1)?.modelId, undefined)
    assert.equal(calls.at(-1)?.review?.useFastModel, true)

    // Global default fails setup check -> falls back to enabled & healthy 'codex' with useFastModel=true!
    claudeSetupError = 'Claude CLI not signed in'
    service.learner.enqueue({
      botId,
      source: 'conversation',
      sourceId: 'm-fallback-setup',
      taskId: 't-fast',
      feedbackId: 'turn:m-fallback-setup',
      text: '补充单测后再交付'
    })
    await service.learner.waitIdle()
    assert.equal(calls.at(-1)?.preferredAgentType, 'codex')
    assert.equal(calls.at(-1)?.modelId, undefined)
    assert.equal(calls.at(-1)?.review?.useFastModel, true)

    // Employee pinned to disabled provider -> also falls back to healthy 'codex' with useFastModel=true!
    claudeSetupError = undefined
    await service.command({
      action: 'set_employee_defaults',
      spaceKey: 'personal',
      botId,
      model: {
        agentType: 'claude',
        modelId: 'claude-sonnet-4-5',
        reasoningEffort: 'medium',
        serviceTier: 'default'
      }
    })
    claudeEnabled = false
    service.learner.enqueue({
      botId,
      source: 'conversation',
      sourceId: 'm-fallback-disabled',
      taskId: 't-fast',
      feedbackId: 'turn:m-fallback-disabled',
      text: '重要变更先列风险'
    })
    await service.learner.waitIdle()
    assert.equal(calls.at(-1)?.preferredAgentType, 'codex')
    assert.equal(calls.at(-1)?.modelId, undefined)
    assert.equal(calls.at(-1)?.review?.useFastModel, true)

    // 2. P2-3: people-registry-base validates and trims `ownerMessageId`, strips empty string, and rejects non-string
    const okTrim = await service.people.recordFeedback(botId, {
      type: 'praise',
      sessionId: 'chat-p23',
      sourceId: 'fb-trim:office_praise',
      ownerMessageId: '  u-trimmed  ',
      targetId: 'msg-1',
      reason: '很清晰',
      at: '2026-12-29T00:20:00Z'
    })
    assert.equal(okTrim, true)
    assert.equal(
      service.people.getEmployee(botId)?.feedback?.find(f => f.sourceId === 'fb-trim:office_praise')?.ownerMessageId,
      'u-trimmed'
    )

    const okBlank = await service.people.recordFeedback(botId, {
      type: 'praise',
      sessionId: 'chat-p23',
      sourceId: 'fb-blank:office_praise',
      ownerMessageId: '   ',
      targetId: 'msg-2',
      reason: '不错',
      at: '2026-12-29T00:21:00Z'
    })
    assert.equal(okBlank, true)
    assert.equal(
      service.people.getEmployee(botId)?.feedback?.find(f => f.sourceId === 'fb-blank:office_praise')?.ownerMessageId,
      undefined
    )

    await assert.rejects(() =>
      service.people.recordFeedback(botId, {
        type: 'praise',
        sessionId: 'chat-p23',
        sourceId: 'fb-bad:office_praise',
        ownerMessageId: 12345 as unknown as string,
        targetId: 'msg-3',
        reason: '非法类型',
        at: '2026-12-29T00:22:00Z'
      })
    )

    // Corrupt people.json on disk with empty/non-string ownerMessageId MUST fail validation on reload
    const peoplePath = path.join(root, 'company', 'people.json')
    const rawPeople = JSON.parse(await readFile(peoplePath, 'utf8')) as {
      employees: Array<{ botId: string; feedback?: Array<Record<string, unknown>> }>
    }
    const targetEmp = rawPeople.employees.find(e => e.botId === botId)!
    targetEmp.feedback![0]!.ownerMessageId = ''
    await writeFile(peoplePath, `${JSON.stringify(rawPeople, null, 2)}\n`, 'utf8')
    const { service: reloaded } = await createTestCompany({
      runFastUtilityTurn: async () => okTurn(JSON.stringify({ outcome: 'none' }))
    })
    // Point a fresh PeopleRegistry via TestCompanyService at `root`
    const corruptCheck = new TestCompanyService({
      spaceKey: 'personal',
      root,
      zh: () => true,
      canUse: () => true,
      broadcast: () => undefined,
      sendToBot: async () => 't',
      findTaskByIdempotencyKey: () => null,
      listProjects: () => [],
      engine: {
        getSession: async () => null,
        runFastUtilityTurn: async () => okTurn(JSON.stringify({ outcome: 'none' })),
        listSessions: async () => [],
        listBotSessionsSync: () => []
      }
    })
    await assert.rejects(() => corruptCheck.ensureLoaded())
    reloaded.dispose()
    corruptCheck.dispose()
    service.dispose()

    // 3. P1-3 + P2-4: debounce coalescing marks ALL sourceIds handled, surrogate-safe truncation,
    //    cancelBot clears handled + blocks stale queued tasks across fast rehire, dispose clears handled
    const memRepo = createMemRepo({ soul: '# SOUL\n' })
    const prompts: string[] = []
    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks: memRepo,
      debounceMs: 25,
      runFastUtilityTurn: async input => {
        prompts.push(input.prompt)
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })

    // Emoji-heavy coalesced messages MUST NOT produce lone UTF-16 surrogates when truncated at MAX_TEXT_CHARS
    const longEmoji = 'a'.repeat(1999) + '🚀'
    learner.enqueue({
      botId: 'bot-coalesce',
      source: 'conversation',
      sourceId: 'm-1',
      taskId: 'chat-c',
      feedbackId: 'turn:m-1',
      text: longEmoji
    })
    learner.enqueue({
      botId: 'bot-coalesce',
      source: 'conversation',
      sourceId: 'm-2',
      taskId: 'chat-c',
      feedbackId: 'turn:m-2',
      text: '🔥'.repeat(1200)
    })
    await new Promise(r => setTimeout(r, 70))
    await learner.waitIdle()
    assert.equal(prompts.length, 1)
    const parsedPrompt = JSON.parse(prompts[0]!) as { ownerMessage: string }
    // Verify no lone surrogate code units exist in the truncated ownerMessage
    assert.equal(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(parsedPrompt.ownerMessage), false)
    assert.equal(learner.isHandled('bot-coalesce', 'm-1'), true)
    assert.equal(learner.isHandled('bot-coalesce', 'm-2'), true)

    // Fast retire + immediate rehire: stale queued pre-retirement task MUST NOT execute after rehire!
    let active = true
    let releaseFirst!: () => void
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve })
    const executedIds: string[] = []
    const learnerGen = new SoulLearner({
      spaceKey: 'personal',
      notebooks: memRepo,
      debounceMs: 0,
      isBotActive: () => active,
      runFastUtilityTurn: async input => {
        const parsed = JSON.parse(input.prompt) as { ownerMessage: string }
        executedIds.push(parsed.ownerMessage)
        if (parsed.ownerMessage === 'task-before-retire-1') {
          await firstGate
        }
        return okTurn(JSON.stringify({ outcome: 'none' }))
      }
    })
    learnerGen.enqueue({ botId: 'bot-gen', taskId: 't', feedbackId: 'f1', text: 'task-before-retire-1' })
    learnerGen.enqueue({ botId: 'bot-gen', taskId: 't', feedbackId: 'f2', text: 'task-before-retire-2-queued' })
    await new Promise(r => setTimeout(r, 15))
    learnerGen.markHandled('bot-gen', 'old-handled')
    assert.equal(learnerGen.isHandled('bot-gen', 'old-handled'), true)
    active = false
    learnerGen.cancelBot('bot-gen')
    // cancelBot MUST clear handled set
    assert.equal(learnerGen.isHandled('bot-gen', 'old-handled'), false)
    // Immediate rehire BEFORE first task finishes unwinding!
    active = true
    learnerGen.enqueue({ botId: 'bot-gen', taskId: 't', feedbackId: 'f3', text: 'task-after-rehire' })
    releaseFirst()
    await learnerGen.waitIdle()
    assert.deepEqual(executedIds, ['task-before-retire-1', 'task-after-rehire'])

    learnerGen.markHandled('bot-gen', 'before-dispose')
    assert.equal(learnerGen.isHandled('bot-gen', 'before-dispose'), true)
    learnerGen.dispose()
    assert.equal(learnerGen.isHandled('bot-gen', 'before-dispose'), false)
    learner.dispose()
  })

  it('#128-P3-8: clean shutdown (dispose) does NOT self-undo an already-committed valid patch', async () => {
    const baseRepo = createMemRepo({ soul: '# SOUL\n', memory: '# MEMORY\n' })
    let undoCalls = 0
    let disposedDuringCommit = false
    const learnerRef: { current?: SoulLearner } = {}
    const trackingRepo: SoulLearnerNotebookRepo = {
      ...baseRepo,
      async commitPatch(input) {
        const res = await baseRepo.commitPatch(input)
        // Simulate clean app shutdown landing right after commitPatch resolves on disk.
        if (!disposedDuringCommit) {
          disposedDuringCommit = true
          learnerRef.current?.dispose()
        }
        return res
      },
      async undo() {
        undoCalls += 1
        return { target: 'soul', beforeSha: '', afterSha: '', restoredSha: '' }
      }
    }
    let active = true
    const learner = new SoulLearner({
      spaceKey: 'personal',
      notebooks: trackingRepo,
      debounceMs: 0,
      // Mirror CompanyServiceBase's `isBotActive` which returns false once disposed!
      isBotActive: () => active && !disposedDuringCommit,
      runFastUtilityTurn: async () => okTurn(JSON.stringify({
        outcome: 'apply',
        patches: [{ target: 'soul', op: 'upsert', confidence: 0.95, text: '关闭前已安全落盘的规则' }]
      }))
    })
    learnerRef.current = learner
    // Simulate a rehired bot (generation >= 1) so dispose()'s botGenerations.clear() would mismatch if not short-circuited
    learner.cancelBot('bot-shut')
    learner.enqueue({ botId: 'bot-shut', taskId: 't-shut', feedbackId: 'fb-shut', verdict: 'revise', text: '以后都这样做' })
    await learner.waitIdle()
    assert.equal(undoCalls, 0, 'dispose() must NOT self-undo an already-committed valid patch even for a rehired bot')
    assert.ok(baseRepo.files.soul.includes('关闭前已安全落盘的规则'))
    active = false
  })
})
