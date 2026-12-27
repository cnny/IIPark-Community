import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentStreamEvent, LocalSession } from '../src/shared/types.js'
import { botConversations, readRobotTrace } from '../src/main/company/robot-trace.js'
import { matchesChild, matchesTrace, watchSession } from '../src/renderer/state/employeeSession.js'

const link = { spaceKey: 'personal', parentId: 'chat', messageId: 'turn', agentId: 'worker' }
const meta = { parentSessionId: 'chat', parentMessageId: 'turn', subagentId: 'worker', depth: 1, isolation: 'shared' } as const
const child = { id: 'child', spaceKey: 'personal', sessionRole: 'subagent', subagentMeta: meta } as LocalSession

test('only the linked worker can supply a conversation, including after handover', () => {
  assert.ok(matchesChild(child, 'child', link))
  assert.ok(matchesChild({ ...child, subagentMeta: { ...meta, parentMessageId: null } }, 'child', link))
  for (const other of [
    null, { ...child, id: 'other' }, { ...child, spaceKey: 'other' }, { ...child, subagentMeta: null },
    { ...child, sessionRole: undefined }, { ...child, subagentMeta: { ...meta, parentSessionId: 'home' } },
    { ...child, subagentMeta: { ...meta, parentMessageId: 'other' } },
    { ...child, subagentMeta: { ...meta, subagentId: 'other' } }
  ]) assert.equal(matchesChild(other, 'child', link), false)
})

test('resolve mirrors within the employee branch and reject the same agent from a different turn', async () => {
  const a = { id: 'worker', title: '相同标题', childSessionId: 'child', source: 'iipark' as const }
  const b = { ...a, id: 'worker-b', childSessionId: 'child-b' }
  const native = { id: 'provider', source: 'native' as const }
  const parent = { id: 'chat', employeeChatBotId: 'employee', messages: [
    { id: 'turn', subagents: [a, b, native] }, { id: 'latest', subagents: [native] }
  ] } as LocalSession
  const branch = botConversations([parent, { ...child, messages: [] }, {
    ...child, id: 'child-b', subagentMeta: { ...meta, subagentId: b.id }, messages: []
  }]).get(parent.id)!
  const trace = await readRobotTrace(branch, 's:worker')
  assert.ok(matchesTrace(trace, link, child.id))
  assert.ok(!matchesTrace(await readRobotTrace(branch, 's:worker-b'), link, child.id))
  const latest = await readRobotTrace(branch, 's:provider')
  const nativeLink = { ...link, agentId: native.id, messageId: 'latest' }
  assert.ok(matchesTrace(latest, nativeLink))
  for (const other of [
    { ...latest, source: 'subagent' as const }, { ...latest, robotId: 's:other' },
    { ...latest, sessionId: 'other' }, { ...latest, parentMessageId: 'turn' }
  ]) assert.equal(matchesTrace(other, nativeLink), false)
  const transferred = { ...child, subagentMeta: { ...meta, parentSessionId: 'other' }, messages: [] }
  const old = botConversations([parent, transferred]).get(parent.id)!
  await assert.rejects(readRobotTrace(old, 's:worker'))
})

test('one snapshot in flight, one follow-up for a burst, no late updates after close', async t => {
  let notify!: (event: Partial<AgentStreamEvent>) => void
  let frame: (() => void) | undefined
  const reads: ((value: LocalSession) => void)[] = []
  let off = false
  const sessions = {
    get(id: string) {
      assert.equal(id, child.id)
      return new Promise<LocalSession>(resolve => reads.push(resolve))
    },
    onEvent(listener: typeof notify) { notify = listener; return () => { off = true } }
  }
  const globals = {
    window: { iipark: { sessions } },
    requestAnimationFrame(fn: () => void) { frame = fn; return 1 },
    cancelAnimationFrame() { frame = undefined }
  }
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => { if (old) Object.defineProperty(globalThis, key, old); else Reflect.deleteProperty(globalThis, key) })
  }
  const seen: (LocalSession | null)[] = []
  const trace = { robotId: 's:worker', title: '任务', source: 'subagent' as const, sessionId: child.id, blocks: [] }
  let checks = 0
  const scope = { ...link, chatId: 'chat', robotTrace: async () => { checks++; return trace } }
  const receive = (value: LocalSession | null) => seen.push(value)
  const fail = (err: unknown) => assert.fail(String(err))
  const observer = watchSession(child.id, receive, fail, scope)
  await Promise.resolve()
  notify({ sessionId: 'other' })
  notify({ sessionId: link.parentId, type: 'subagent_updated', messageId: 'turn', agent: { id: 'other' } })
  assert.equal(frame, undefined)
  const progress = { sessionId: child.id, rootSessionId: 'chat', parentSessionId: 'chat' }
  notify(progress)
  notify(progress)
  const flush = () => { const fn = frame; frame = undefined; assert.ok(fn); fn() }
  flush()
  assert.equal(reads.length, 1)
  reads[0]!(child)
  await Promise.resolve()
  assert.equal(reads.length, 2)
  assert.equal(checks, 1)
  reads[1]!({ ...child, subagentMeta: null })
  await Promise.resolve()
  assert.deepEqual(seen, [child, null])
  notify({ sessionId: link.parentId, type: 'subagent_updated', messageId: 'turn', agent: { id: link.agentId } })
  flush()
  await Promise.resolve()
  assert.equal(checks, 2)
  observer.close()
  assert.ok(off)
  reads[2]!(child)
  await Promise.resolve()
  assert.deepEqual(seen, [child, null])

  // A stale mirror or a late branch lookup must never initiate a transcript read.
  const wrong = watchSession(child.id, receive, fail, { ...scope,
    robotTrace: async () => ({ ...trace, sessionId: 'sibling' }) })
  await Promise.resolve()
  wrong.close()
  const abandoned = watchSession(child.id, receive, fail, scope)
  abandoned.close()
  await Promise.resolve()
  assert.equal(reads.length, 3)
  assert.deepEqual(seen, [child, null, null])

  // Detach immediately on a live event from the new owner, even mid-read.
  const moved = watchSession(child.id, receive, fail, scope)
  await Promise.resolve()
  notify({ ...progress, rootSessionId: 'other' })
  reads[3]!(child)
  await Promise.resolve()
  assert.deepEqual(seen, [child, null, null, null])
  moved.close()
})
