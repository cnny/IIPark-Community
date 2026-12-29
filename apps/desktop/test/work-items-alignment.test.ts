import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { DEFAULT_LOOK_AROUND_CONFIG } from '../src/shared/company.js'
import { OFFICE_TOOLS, type EmployeeWorkItem } from '../src/shared/employees.js'
import type { LocalSession } from '../src/shared/types.js'
import {
  MAX_ATTACHMENT_PATH_LENGTH,
  MAX_ITEM_ATTACHMENTS,
  describeItem,
  editWorkItem,
  keepOnChatDeletion,
  newItem,
  openItem,
  parseItemCommand,
  prepareReassignedWorkItem,
  validateAttachmentPaths,
  workItemTool,
  workSnapshot
} from '../src/main/agents/work-items.js'
import { MAX_FEEDBACK_PATCH_SOURCES, PeopleRegistryBase } from '../src/main/company/people-registry-base.js'
import { chatSummary, createSecretaryHistory, linkedTaskContext } from '../src/main/company/task-detail.js'

function makeChat(overrides: Partial<LocalSession> = {}): LocalSession {
  const now = '2026-05-01T10:00:00.000Z'
  return {
    id: 'chat-1',
    spaceKey: 'personal',
    employeeChatBotId: 'bot-1',
    title: 'Bot Chat',
    agentType: 'codex',
    projectId: null,
    pinned: false,
    workspacePath: null,
    externalThreadId: null,
    modelId: null,
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'accept_edits',
    approvalMode: 'auto',
    status: 'idle',
    planSteps: [],
    usage: null,
    draftText: '',
    queuedMessages: [],
    lastTurnDurationMs: null,
    messages: [
      {
        id: 'msg-1',
        role: 'user',
        text: 'Please track the release work',
        blocks: [],
        createdAt: now
      },
      {
        id: 'msg-2',
        role: 'assistant',
        text: 'Working on it.',
        blocks: [],
        createdAt: '2026-05-01T10:01:00.000Z'
      }
    ],
    changedFiles: [],
    createdAt: now,
    updatedAt: '2026-05-01T10:01:00.000Z',
    ...overrides
  }
}

describe('work-items alignment', () => {
  it('exposes the new OFFICE_TOOLS constants and updated workItemTool schema', () => {
    assert.equal(OFFICE_TOOLS.watchPr, 'office_watch_pr')
    assert.equal(OFFICE_TOOLS.lookAround, 'office_look_around')
    assert.equal(OFFICE_TOOLS.suggest, 'office_suggest')
    assert.equal(OFFICE_TOOLS.colleagues, 'office_colleagues')
    assert.equal(OFFICE_TOOLS.reassignItem, 'office_reassign_item')
    assert.equal(OFFICE_TOOLS.readTopic, 'office_read_topic')

    const parsedAdd = parseItemCommand({
      action: 'add',
      title: 'Draft migration',
      done_means: 'Tests pass',
      status: 'planned'
    })
    assert.equal(parsedAdd.status, 'planned')

    const parsedReassign = parseItemCommand({
      action: 'reassign',
      item_id: 'item-1',
      to_bot_id: 'bot-2',
      note: 'Backend owns migrations'
    })
    assert.equal(parsedReassign.action, 'reassign')
    assert.equal(parsedReassign.to_bot_id, 'bot-2')
    assert.match(workItemTool.description, /planned/)
    assert.match(workItemTool.description, /reassign/)
  })

  it('supports planned initial status and lifecycle transitions', () => {
    const chat = makeChat()
    const planned = newItem('Refactor auth', 'All auth tests pass', 'planned')
    assert.equal(planned.status, 'planned')
    assert.equal(planned.assignedTo, 'bot')
    assert.equal(openItem(planned), true)
    assert.equal(keepOnChatDeletion(planned), true)

    const active = editWorkItem(chat, planned, parseItemCommand({
      action: 'set',
      item_id: planned.id,
      status: 'in_progress',
      note: 'Started implementation'
    }), false)
    assert.equal(active.status, 'in_progress')

    const replanned = editWorkItem(chat, active, parseItemCommand({
      action: 'set',
      item_id: active.id,
      status: 'planned',
      note: 'Deferred behind hotfix'
    }), false)
    assert.equal(replanned.status, 'planned')

    const delivered = editWorkItem(chat, replanned, parseItemCommand({
      action: 'done',
      item_id: replanned.id,
      note: 'Completed and verified'
    }), false)
    assert.equal(delivered.status, 'done')
    assert.equal(workSnapshot({ ...delivered, acceptedAt: '2026-05-01T12:00:00.000Z' }).acceptedAt, '2026-05-01T12:00:00.000Z')

    const reopenedPlanned = editWorkItem(chat, delivered, parseItemCommand({
      action: 'set',
      item_id: delivered.id,
      status: 'planned',
      note: 'Follow-up phase scheduled'
    }), false)
    assert.equal(reopenedPlanned.status, 'planned')
  })

  it('P1 fix: preserves unanswered asks when needs_you omits asks, rejects asks: [], and replaces when non-empty', () => {
    const chat = makeChat()
    const item = newItem('Choose deploy window', 'Owner approves release window')
    const asked = editWorkItem(chat, item, parseItemCommand({
      action: 'set',
      item_id: item.id,
      status: 'needs_you',
      note: 'Need your call on rollout window',
      asks: [{
        question: 'When should we deploy?',
        options: ['Tonight', 'Tomorrow morning'],
        recommended: 2,
        recommendation_reason: 'Lower peak traffic'
      }]
    }), false)

    assert.equal(asked.questions.length, 1)
    assert.equal(asked.noticeId, undefined)
    assert.ok(asked.askedAt)
    assert.equal(asked.anchorMessageId, 'msg-2')
    const originalQuestionId = asked.questions[0]!.questionId
    const originalAskedAt = asked.askedAt

    // Update note while still needs_you and omitting asks -> MUST preserve open questions!
    const chatAfterMoreMsgs = makeChat({
      messages: [
        ...chat.messages,
        { id: 'msg-3', role: 'assistant', text: 'Adding staging metrics.', blocks: [], createdAt: '2026-05-01T10:05:00.000Z' }
      ]
    })
    const preserved = editWorkItem(chatAfterMoreMsgs, asked, parseItemCommand({
      action: 'set',
      item_id: asked.id,
      status: 'needs_you',
      note: 'Added staging benchmark numbers'
    }), false)

    assert.equal(preserved.status, 'needs_you')
    assert.equal(preserved.note, 'Added staging benchmark numbers')
    assert.equal(preserved.questions.length, 1)
    assert.equal(preserved.questions[0]!.questionId, originalQuestionId)
    assert.equal(preserved.askedAt, originalAskedAt)
    assert.equal(preserved.anchorMessageId, 'msg-2')
    assert.equal(preserved.noticeId, undefined)

    // Passing asks: [] over open questions MUST throw rather than silently erasing!
    assert.throws(() => {
      editWorkItem(chatAfterMoreMsgs, preserved, parseItemCommand({
        action: 'set',
        item_id: preserved.id,
        status: 'needs_you',
        note: 'Trying to clear asks',
        asks: []
      }), false)
    }, /不能直接清空/)

    // Passing explicit non-empty asks replaces open asks cleanly
    const replaced = editWorkItem(chatAfterMoreMsgs, preserved, parseItemCommand({
      action: 'set',
      item_id: preserved.id,
      status: 'needs_you',
      note: 'Refined decision',
      asks: [{ question: 'Approve canary first?' }]
    }), false)
    assert.equal(replaced.questions.length, 1)
    assert.notEqual(replaced.questions[0]!.questionId, originalQuestionId)
    assert.equal(replaced.questions[0]!.question, 'Approve canary first?')
    assert.equal(replaced.anchorMessageId, 'msg-3')
    assert.equal(replaced.noticeId, undefined)

    // Notice-only needs_you when no open questions still creates noticeId
    const fresh = newItem('Heads-up', 'Owner acknowledges')
    const noticeOnly = editWorkItem(chat, fresh, parseItemCommand({
      action: 'set',
      item_id: fresh.id,
      status: 'needs_you',
      note: 'Please review the staging URL'
    }), false)
    assert.equal(noticeOnly.questions.length, 0)
    assert.ok(noticeOnly.noticeId?.startsWith('item-report:'))
  })

  it('validates, deduplicates, and attaches local paths on comment, set, and done', () => {
    const chat = makeChat()
    const item = newItem('Audit bundle', 'Report saved')

    // Reject NUL bytes and empty strings
    assert.throws(() => parseItemCommand({
      action: 'comment',
      item_id: item.id,
      attachments: ['/tmp/report\0.txt']
    }))
    assert.throws(() => parseItemCommand({
      action: 'comment',
      item_id: item.id,
      attachments: ['   ']
    }))

    // Comment with attachments only
    const afterComment = editWorkItem(chat, item, parseItemCommand({
      action: 'comment',
      item_id: item.id,
      attachments: ['/tmp/a.png', '/tmp/a.png', '/tmp/b.log']
    }), false)
    assert.deepEqual(afterComment.attachments, ['/tmp/a.png', '/tmp/b.log'])
    assert.deepEqual(afterComment.comments.at(-1)?.attachments, ['/tmp/a.png', '/tmp/b.log'])

    // Set appends & dedupes onto item.attachments
    const afterSet = editWorkItem(chat, afterComment, parseItemCommand({
      action: 'set',
      item_id: afterComment.id,
      status: 'in_progress',
      note: 'Added diff',
      attachments: ['/tmp/b.log', '/tmp/c.diff']
    }), false)
    assert.deepEqual(afterSet.attachments, ['/tmp/a.png', '/tmp/b.log', '/tmp/c.diff'])
    assert.deepEqual(afterSet.comments.at(-1)?.attachments, ['/tmp/b.log', '/tmp/c.diff'])

    // Done appends & dedupes onto item.attachments and describeItem surfaces them
    const afterDone = editWorkItem(chat, afterSet, parseItemCommand({
      action: 'done',
      item_id: afterSet.id,
      note: 'All reports ready',
      attachments: ['/tmp/final.pdf']
    }), false)
    assert.deepEqual(afterDone.attachments, ['/tmp/a.png', '/tmp/b.log', '/tmp/c.diff', '/tmp/final.pdf'])
    assert.deepEqual(afterDone.comments.at(-1)?.attachments, ['/tmp/final.pdf'])

    const described = describeItem(chat, afterDone)
    assert.deepEqual(described.attachments, ['/tmp/a.png', '/tmp/b.log', '/tmp/c.diff', '/tmp/final.pdf'])
    assert.equal(described.assigned_to, 'bot')
  })

  it('hardens attachments with traversal/control/length/total-cap checks and allowedRoots containment', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'iipark-attach-guard-'))
    try {
      const wsDir = path.join(tmpRoot, 'workspace')
      const subDir = path.join(wsDir, 'reports')
      const outsideDir = path.join(tmpRoot, 'outside')
      await mkdir(subDir, { recursive: true })
      await mkdir(outsideDir, { recursive: true })

      const insideFile = path.join(subDir, 'summary.md')
      const outsideFile = path.join(outsideDir, 'secret.txt')
      const escapingLink = path.join(wsDir, 'escape.txt')
      const internalLink = path.join(wsDir, 'alias.md')
      await writeFile(insideFile, 'ok\n')
      await writeFile(outsideFile, 'top-secret\n')
      await symlink(outsideFile, escapingLink)
      await symlink(insideFile, internalLink)

      const realInside = await realpath(insideFile)

      // Relative and absolute files inside allowedRoots resolve to canonical physical path
      assert.deepEqual(validateAttachmentPaths(['reports/summary.md', insideFile], [wsDir]), [realInside])
      assert.deepEqual(validateAttachmentPaths([internalLink], [wsDir]), [realInside])

      // Empty attachments succeeds even when allowedRoots is []
      assert.deepEqual(validateAttachmentPaths([], []), [])

      // Fail-closed when allowedRoots is [] and an attachment is supplied
      assert.throws(() => validateAttachmentPaths([insideFile], []), /没有可用的工作区/)

      // Rejects outside file, escaping symlink, directory, non-existent file
      assert.throws(() => validateAttachmentPaths([outsideFile], [wsDir]), /当前工作区内/)
      assert.throws(() => validateAttachmentPaths([escapingLink], [wsDir]), /当前工作区内/)
      assert.throws(() => validateAttachmentPaths([subDir], [wsDir]), /当前工作区内/)
      assert.throws(() => validateAttachmentPaths([path.join(wsDir, 'missing.txt')], [wsDir]), /当前工作区内/)

      // Rejects .. traversal, control chars, and > MAX_ATTACHMENT_PATH_LENGTH
      assert.throws(() => validateAttachmentPaths(['../outside/secret.txt'], [wsDir]), /有效/)
      assert.throws(() => validateAttachmentPaths([`${subDir}/../reports/summary.md`], [wsDir]), /有效/)
      assert.throws(() => validateAttachmentPaths(['reports/a\tb.md'], [wsDir]), /有效/)
      assert.throws(() => validateAttachmentPaths(['a'.repeat(MAX_ATTACHMENT_PATH_LENGTH + 1)]), /有效/)
      assert.throws(() => parseItemCommand({
        action: 'comment',
        item_id: 'item-1',
        attachments: ['../etc/passwd']
      }))
      assert.throws(() => parseItemCommand({
        action: 'comment',
        item_id: 'item-1',
        attachments: ['a'.repeat(MAX_ATTACHMENT_PATH_LENGTH + 1)]
      }))

      // Enforces total item.attachments cap (MAX_ITEM_ATTACHMENTS = 50)
      const chat = makeChat()
      let item = newItem('Many files', 'Cap enforced')
      const batch1 = Array.from({ length: 30 }, (_, i) => `/ws/f-${i}.txt`)
      item = editWorkItem(chat, item, parseItemCommand({
        action: 'comment',
        item_id: item.id,
        attachments: batch1
      }), false)
      assert.equal(item.attachments?.length, 30)

      const batch2 = Array.from({ length: 21 }, (_, i) => `/ws/f-${30 + i}.txt`)
      assert.throws(() => {
        editWorkItem(chat, item, parseItemCommand({
          action: 'comment',
          item_id: item.id,
          attachments: batch2
        }), false)
      }, new RegExp(String(MAX_ITEM_ATTACHMENTS)))

      // newItem accepts validated note, links, and workspace-contained attachments
      const created = newItem('Initial plan', 'Spec approved', 'planned', {
        note: 'Draft spec attached',
        links: ['https://github.com/org/repo/pull/12'],
        attachments: ['reports/summary.md'],
        allowedRoots: [wsDir]
      })
      assert.equal(created.status, 'planned')
      assert.equal(created.note, 'Draft spec attached')
      assert.deepEqual(created.links, ['https://github.com/org/repo/pull/12'])
      assert.deepEqual(created.attachments, [realInside])
      assert.equal(created.comments.length, 1)
      assert.deepEqual(created.comments[0]?.attachments, [realInside])

      // newItem enforces allowedRoots containment too
      assert.throws(() => newItem('Bad attach', 'Never created', 'in_progress', {
        attachments: [outsideFile],
        allowedRoots: [wsDir]
      }), /当前工作区内/)
    } finally {
      await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('guards done and cancel when hasActivePrWatch is true unless force + reason are given', () => {
    const chat = makeChat()
    const item = newItem('Merge PR #42', 'PR merged cleanly')

    assert.throws(() => {
      editWorkItem(chat, item, parseItemCommand({
        action: 'done',
        item_id: item.id,
        note: 'Looks ready'
      }), false, { hasActivePrWatch: true })
    }, /PR 监控/)

    assert.throws(() => {
      editWorkItem(chat, item, parseItemCommand({
        action: 'cancel',
        item_id: item.id,
        reason: 'No longer needed'
      }), false, { hasActivePrWatch: true })
    }, /PR 监控/)

    // Force without reason fails
    assert.throws(() => {
      editWorkItem(chat, item, parseItemCommand({
        action: 'done',
        item_id: item.id,
        note: 'Merged manually outside watcher',
        force: true
      }), false, { hasActivePrWatch: true })
    }, /强制结束/)

    // Force + reason succeeds
    const forced = editWorkItem(chat, item, parseItemCommand({
      action: 'done',
      item_id: item.id,
      note: 'Owner merged directly',
      force: true,
      reason: 'PR already merged manually'
    }), false, { hasActivePrWatch: true })
    assert.equal(forced.status, 'done')
    assert.match(forced.comments.at(-1)?.text ?? '', /强制结束原因：PR already merged manually/)
  })

  it('prepares governed work-item reassignment to a colleague or back to owner with strict validations', () => {
    const chat = makeChat()
    const base = editWorkItem(chat, newItem('Fix API schema', 'Schema passes CI', 'planned'), parseItemCommand({
      action: 'comment',
      item_id: 'unused',
      note: 'Initial analysis',
      links: ['https://github.com/org/repo/pull/99'],
      attachments: ['/tmp/schema.json']
    }), false)
    const withNotice: EmployeeWorkItem = {
      ...base,
      workerIds: ['worker-old-1'],
      noticeId: 'item-report:stale',
      anchorMessageId: 'msg-2'
    }

    // editWorkItem refuses reassign directly
    assert.throws(() => {
      editWorkItem(chat, withNotice, parseItemCommand({
        action: 'reassign',
        item_id: withNotice.id,
        to_bot_id: 'bot-2'
      }), false)
    }, /reassign/)

    // Validation guards
    assert.throws(() => prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-2', actor: 'bot', hasLiveWorker: true
    }), /机器人/)
    assert.throws(() => prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-2', actor: 'bot', hasLiveWorker: false, expectedVersion: 999
    }), /已变化/)
    assert.throws(() => prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-1', actor: 'bot', hasLiveWorker: false
    }), /自己/)
    assert.throws(() => prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-2', toOwner: true, actor: 'owner', hasLiveWorker: false
    }), /不能同时/)
    assert.throws(() => prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', actor: 'owner', hasLiveWorker: false
    }), /to_bot_id/)
    assert.throws(() => prepareReassignedWorkItem({ ...withNotice, status: 'done' }, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-2', actor: 'owner', hasLiveWorker: false
    }), /未结束/)
    assert.throws(() => prepareReassignedWorkItem({ ...withNotice, archivedAt: '2026-05-01T12:00:00.000Z' }, {
      fromBotId: 'bot-1', fromChatId: 'chat-1', toBotId: 'bot-2', actor: 'owner', hasLiveWorker: false
    }), /归档/)

    // Reassign to colleague bot
    const { sourceAuditText, targetItem } = prepareReassignedWorkItem(withNotice, {
      fromBotId: 'bot-1',
      fromBotName: 'Mina',
      fromChatId: 'chat-1',
      toBotId: 'bot-2',
      toChatId: 'chat-2',
      note: 'Backend owns DB schema',
      actor: 'bot',
      expectedVersion: withNotice.version,
      hasLiveWorker: false
    })
    assert.match(sourceAuditText, /bot-2/)
    assert.equal(targetItem.status, 'in_progress')
    assert.equal(targetItem.assignedTo, 'bot')
    assert.equal(targetItem.version, withNotice.version + 1)
    assert.equal(targetItem.noticeId, undefined)
    assert.equal(targetItem.anchorMessageId, undefined)
    assert.deepEqual(targetItem.workerIds, [])
    assert.deepEqual(targetItem.links, ['https://github.com/org/repo/pull/99'])
    assert.deepEqual(targetItem.attachments, ['/tmp/schema.json'])
    assert.equal(targetItem.reassignedFrom?.botId, 'bot-1')
    assert.equal(targetItem.reassignedFrom?.botName, 'Mina')
    assert.equal(targetItem.reassignedFrom?.chatId, 'chat-1')
    assert.equal(targetItem.reassignmentHistory?.length, 1)
    assert.equal(targetItem.reassignmentHistory?.[0]?.toBotId, 'bot-2')
    assert.equal(targetItem.reassignmentHistory?.[0]?.toChatId, 'chat-2')
    assert.equal(targetItem.reassignmentHistory?.[0]?.actor, 'bot')
    assert.match(targetItem.comments.at(-1)?.text ?? '', /Mina/)

    const described = describeItem(makeChat({ id: 'chat-2', employeeChatBotId: 'bot-2' }), targetItem)
    assert.equal(described.assigned_to, 'bot')
    assert.equal(described.reassigned_from?.botId, 'bot-1')

    // Reassign to owner preserves status & appends history
    const waitingItem: EmployeeWorkItem = {
      ...targetItem,
      status: 'waiting',
      wakeAt: '2026-05-05T10:00:00.000Z',
      workerIds: ['worker-2']
    }
    const toOwnerRes = prepareReassignedWorkItem(waitingItem, {
      fromBotId: 'bot-2',
      fromBotName: 'Hazel',
      fromChatId: 'chat-2',
      toOwner: true,
      note: 'Needs boss legal sign-off',
      actor: 'secretary',
      hasLiveWorker: false
    })
    assert.equal(toOwnerRes.targetItem.status, 'waiting')
    assert.equal(toOwnerRes.targetItem.wakeAt, '2026-05-05T10:00:00.000Z')
    assert.equal(toOwnerRes.targetItem.assignedTo, 'owner')
    assert.deepEqual(toOwnerRes.targetItem.workerIds, ['worker-2'])
    assert.equal(toOwnerRes.targetItem.reassignmentHistory?.length, 2)
    assert.equal(toOwnerRes.targetItem.reassignmentHistory?.[1]?.toOwner, true)
    assert.equal(toOwnerRes.targetItem.reassignmentHistory?.[1]?.actor, 'secretary')
  })

  it('handles planned items and closedAt cleanly in chatSummary and task projections', () => {
    const plannedItem = newItem('Upcoming audit', 'Audit report delivered', 'planned')
    const plannedChat = makeChat({ workItems: [plannedItem] })
    const summary = chatSummary([plannedChat], [])
    assert.equal(summary.state, 'idle')
    assert.equal(summary.title, 'Upcoming audit')

    // Unaccepted delivery outranks planned; accepted delivery yields to planned
    const unacceptedDone: EmployeeWorkItem = {
      ...newItem('Shipped v1', 'Released'),
      status: 'done',
      note: 'v1 shipped'
    }
    const withUnaccepted = makeChat({ workItems: [unacceptedDone, plannedItem] })
    assert.equal(chatSummary([withUnaccepted], []).state, 'delivered')

    const acceptedDone: EmployeeWorkItem = {
      ...unacceptedDone,
      acceptedAt: '2026-05-01T11:00:00.000Z'
    }
    const withAccepted = makeChat({ workItems: [acceptedDone, plannedItem] })
    const acceptedSummary = chatSummary([withAccepted], [])
    assert.equal(acceptedSummary.state, 'idle')
    assert.equal(acceptedSummary.title, 'Upcoming audit')

    // Soft-closed chat is not flagged as interrupted and is rejected by activeOnly resolve
    const closedChat = makeChat({
      id: 'chat-closed',
      interrupted: true,
      closedAt: '2026-05-02T00:00:00.000Z',
      workItems: [{ ...acceptedDone, archivedAt: '2026-05-01T12:00:00.000Z' }]
    })
    const closedSummary = chatSummary([closedChat], [])
    assert.equal(closedSummary.state, 'idle')
    assert.equal(closedSummary.closedAt, '2026-05-02T00:00:00.000Z')

    const linked = linkedTaskContext([closedChat], ['chat-closed'])
    assert.equal(linked[0]?.closedAt, '2026-05-02T00:00:00.000Z')

    const history = createSecretaryHistory(() => [closedChat], () => [])
    const readDetail = history.read({ taskId: 'chat-closed' })
    assert.equal('closedAt' in readDetail ? readDetail.closedAt : undefined, '2026-05-02T00:00:00.000Z')
    assert.throws(() => history.resolve('chat-closed', undefined, { activeOnly: true }))
  })
})

describe('PeopleRegistryBase lookAround and listActiveColleagues', () => {
  it('validates, persists, updates lookAround and lists active colleagues excluding retired and self', async () => {
    const tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'iipark-people-align-'))
    try {
      const registry = new PeopleRegistryBase({ root: tmpRoot, zh: () => false })
      await registry.ensureLoaded()
      const alice = await registry.hire({ name: 'Alice', title: 'Frontend', purpose: 'Build UI' })
      const bob = await registry.hire({ name: 'Bob', title: 'Backend', purpose: 'Own APIs' })
      const carol = await registry.hire({ name: 'Carol', title: 'QA', purpose: 'Test flows' })

      // Retire Carol
      await registry.retire(carol.botId, () => false)

      // listActiveColleagues excludes retired + self
      assert.deepEqual(registry.listActiveColleagues(alice.botId), [
        { botId: bob.botId, name: 'Bob', title: 'Backend', purpose: 'Own APIs' }
      ])
      assert.equal(registry.listActiveColleagues().length, 2)
      assert.deepEqual(registry.getPeopleLookup().listActiveColleagues?.(bob.botId), [
        { botId: alice.botId, name: 'Alice', title: 'Frontend', purpose: 'Build UI' }
      ])

      // Default lookAround uses canonical DEFAULT_LOOK_AROUND_CONFIG (twice-daily + weekdaysOnly: true)
      assert.deepEqual(DEFAULT_LOOK_AROUND_CONFIG, {
        enabled: false,
        interval: 'twice-daily',
        weekdaysOnly: true
      })
      const bobDefault = await registry.setLookAround(bob.botId, { enabled: true })
      assert.deepEqual(bobDefault, {
        enabled: true,
        interval: 'twice-daily',
        weekdaysOnly: true,
        consecutiveFailures: 0
      })

      // setLookAround persists and reloads cleanly
      const configured = await registry.setLookAround(alice.botId, {
        enabled: true,
        interval: 'every-2h',
        weekdaysOnly: true,
        focus: 'Open PRs and stale work items'
      })
      assert.deepEqual(configured, {
        enabled: true,
        interval: 'every-2h',
        weekdaysOnly: true,
        focus: 'Open PRs and stale work items',
        consecutiveFailures: 0
      })

      // Reload from disk with a fresh instance
      const reloaded = new PeopleRegistryBase({ root: tmpRoot, zh: () => false })
      await reloaded.ensureLoaded()
      assert.deepEqual(reloaded.getEmployee(alice.botId)?.lookAround, configured)
      assert.deepEqual(reloaded.getRoster().find(r => r.botId === alice.botId)?.lookAround, configured)
      assert.deepEqual(reloaded.getPeopleLookup().getEmployee(alice.botId)?.lookAround, configured)

      // Record failures and auto-disable, then re-enable clears turnedOffReason and consecutiveFailures
      const disabled = await reloaded.setLookAround(alice.botId, {
        enabled: false,
        consecutiveFailures: 10,
        turnedOffReason: 'Disabled after 10 consecutive failures',
        lastRunAt: '2026-05-01T15:00:00.000Z'
      })
      assert.equal(disabled.enabled, false)
      assert.equal(disabled.consecutiveFailures, 10)
      assert.equal(disabled.turnedOffReason, 'Disabled after 10 consecutive failures')

      // Explicit undefined values clear focus and turnedOffReason (matching LookAroundRunner patches)
      const clearedByUndefined = await reloaded.setLookAround(alice.botId, {
        lastRunAt: '2026-05-01T16:00:00.000Z',
        consecutiveFailures: 0,
        turnedOffReason: undefined,
        focus: undefined
      })
      assert.equal(clearedByUndefined.enabled, false)
      assert.equal(clearedByUndefined.consecutiveFailures, 0)
      assert.equal(clearedByUndefined.turnedOffReason, undefined)
      assert.equal(clearedByUndefined.focus, undefined)

      // Re-disabled then re-enabled clears turnedOffReason and resets consecutiveFailures
      await reloaded.setLookAround(alice.botId, {
        enabled: false,
        focus: 'Temporary focus',
        consecutiveFailures: 3,
        turnedOffReason: 'Manual pause'
      })
      const reenabled = await reloaded.setLookAround(alice.botId, { enabled: true, focus: '' })
      assert.equal(reenabled.enabled, true)
      assert.equal(reenabled.consecutiveFailures, 0)
      assert.equal(reenabled.turnedOffReason, undefined)
      assert.equal(reenabled.focus, undefined)

      // recordFeedbackPatch & takeFeedbackPatches persist across restart, dedupe, and bound to MAX_FEEDBACK_PATCH_SOURCES
      await reloaded.recordFeedbackPatch(alice.botId, 'src-1', { target: 'memory', patchId: 'patch-1' })
      await reloaded.recordFeedbackPatch(alice.botId, 'src-1', { target: 'memory', patchId: 'patch-1' }) // deduped
      await reloaded.recordFeedbackPatch(alice.botId, 'src-1', { target: 'memory', topic: 'deploy-rules', patchId: 'patch-2' })
      await reloaded.recordFeedbackPatch(alice.botId, 'src-1', { target: 'soul', patchId: 'patch-3' })

      // Rejects invalid topic on soul target
      await assert.rejects(() => reloaded.recordFeedbackPatch(alice.botId, 'src-bad', {
        target: 'soul',
        topic: 'deploy-rules',
        patchId: 'patch-bad'
      }))

      // Reload from disk to verify persistence & validation
      const afterPatches = new PeopleRegistryBase({ root: tmpRoot, zh: () => false })
      await afterPatches.ensureLoaded()
      const taken = await afterPatches.takeFeedbackPatches(alice.botId, 'src-1')
      assert.deepEqual(taken, [
        { target: 'memory', patchId: 'patch-1' },
        { target: 'memory', topic: 'deploy-rules', patchId: 'patch-2' },
        { target: 'soul', patchId: 'patch-3' }
      ])
      // Second take is empty (removed atomically)
      assert.deepEqual(await afterPatches.takeFeedbackPatches(alice.botId, 'src-1'), [])

      // P2-6 (#65 #6): recordFeedbackPatch is a no-op if feedback for sourceId is already undone
      await afterPatches.recordFeedback(alice.botId, {
        type: 'praise',
        sessionId: 'chat-fb-1',
        sourceId: 'src-undone',
        targetId: 'msg-fb-1',
        reason: 'Great delivery',
        at: '2026-05-01T17:00:00.000Z'
      })
      await afterPatches.undoFeedback(alice.botId, 'src-undone')
      await afterPatches.recordFeedbackPatch(alice.botId, 'src-undone', {
        target: 'memory',
        patchId: 'patch-late-after-undo'
      })
      assert.equal(afterPatches.getEmployee(alice.botId)?.feedbackPatches?.['src-undone'], undefined)
      assert.deepEqual(await afterPatches.takeFeedbackPatches(alice.botId, 'src-undone'), [])

      // Bounding check: recording MAX_FEEDBACK_PATCH_SOURCES + 5 distinct sources keeps only latest MAX_FEEDBACK_PATCH_SOURCES
      for (let i = 0; i < MAX_FEEDBACK_PATCH_SOURCES + 5; i++) {
        await afterPatches.recordFeedbackPatch(alice.botId, `src-cap-${i}`, {
          target: 'memory',
          patchId: `p-${i}`
        })
      }
      const empAfterCap = afterPatches.getEmployee(alice.botId)
      assert.equal(Object.keys(empAfterCap?.feedbackPatches ?? {}).length, MAX_FEEDBACK_PATCH_SOURCES)
      assert.equal(empAfterCap?.feedbackPatches?.['src-cap-0'], undefined)
      assert.ok(empAfterCap?.feedbackPatches?.[`src-cap-${MAX_FEEDBACK_PATCH_SOURCES + 4}`])

      // Validation rejects invalid interval, retired employee, and corrupted disk state
      await assert.rejects(() => afterPatches.setLookAround(alice.botId, { interval: 'hourly' as never }))
      await assert.rejects(() => afterPatches.setLookAround(carol.botId, { enabled: true }))

      const peoplePath = path.join(tmpRoot, 'company', 'people.json')
      const disk = JSON.parse(await readFile(peoplePath, 'utf8'))
      disk.employees[0].feedbackPatches = { 'src-x': [{ target: 'soul', topic: 'illegal', patchId: 'p1' }] }
      await writeFile(peoplePath, JSON.stringify(disk, null, 2))
      const brokenPatches = new PeopleRegistryBase({ root: tmpRoot, zh: () => false })
      await assert.rejects(() => brokenPatches.ensureLoaded(), /invalid employee entry/)

      disk.employees[0].feedbackPatches = undefined
      disk.employees[0].lookAround = { enabled: true, interval: 'bogus-interval' }
      await writeFile(peoplePath, JSON.stringify(disk, null, 2))
      const broken = new PeopleRegistryBase({ root: tmpRoot, zh: () => false })
      await assert.rejects(() => broken.ensureLoaded(), /invalid employee entry/)
    } finally {
      await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})
