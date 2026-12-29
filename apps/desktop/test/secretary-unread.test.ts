import assert from 'node:assert/strict'
import test from 'node:test'
import { secretaryTabs } from '../src/renderer/state/logic.js'
import { IIParkStore } from '../src/renderer/state/store.js'
import type { CompanyRuntimeSnapshot, CompanyStreamEvent, SecretaryMessage } from '../src/shared/company.js'
import type { IIParkDesktopApi } from '../src/shared/iipark-api.js'

const spaceKey = 'test'
const at = '2026-12-27T10:00:00Z'
const thread = {
  id: 'one', title: '会话', isEmpty: false, pending: false, openCards: 0, updatedAt: at, lastText: '收到'
}
const snapshot = (seq: number) => ({
  spaceKey, seq, actors: [], robots: [], config: { ui: { soundEnabled: false } }, threads: [thread]
} as unknown as CompanyRuntimeSnapshot)
const event = (seq: number, pending: boolean, role?: SecretaryMessage['role'], id = 'first') => ({
  type: 'secretary' as const, spaceKey, seq, thread: { ...thread, pending },
  message: role && { id, role, at, text: '收到' }
})

test('open secretary tabs keep their slots across background completions and resyncs', () => {
  const store = new IIParkStore(spaceKey)
  const b = { ...thread, id: 'two' }
  const c = { ...thread, id: 'three', pending: true }
  store.restore({ ...snapshot(0), threads: [b, c, thread] })
  let order: string[] = []
  const tabs = () => {
    const result = secretaryTabs(order, store.hud!.threads)
    order = result.map(t => t.id)
    return result
  }
  tabs()
  store.accept(event(1, true, 'secretary'))
  store.accept({ ...event(2, false, 'secretary', 'other'), thread: { ...c, pending: false } })
  store.accept(event(3, false))
  assert.equal(store.hud!.threads[0].id, thread.id)
  assert.deepEqual(tabs().map(t => t.id), [b.id, c.id, thread.id])
  assert.equal(tabs()[0], b)
  assert.equal(tabs()[1].pending, false)
  assert.equal(store.secretaryReplies.get(c.id)?.unread, true)
  assert.equal(store.secretaryReplies.get(thread.id)?.unread, true)

  const fresh = { ...thread, id: 'new' }
  store.restore({ ...snapshot(4), threads: [fresh, thread, b] })
  store.restore(snapshot(2))
  assert.deepEqual(tabs().map(t => t.id), [b.id, thread.id, fresh.id])
  assert.equal(store.secretaryReplies.has(c.id), false)
  assert.equal(secretaryTabs([], store.hud!.threads)[0], fresh)
})

test('secretary unread follows committed message IDs across pending, idle and late reads', () => {
  const store = new IIParkStore(spaceKey)
  store.restore(snapshot(0))
  store.accept(event(1, true, 'boss', 'question'))
  store.accept(event(2, true))
  assert.equal(store.secretaryReplies.size, 0)

  store.accept(event(3, true, 'secretary'))
  store.accept(event(4, true, 'system', 'notice'))
  store.accept(event(5, false))
  assert.deepEqual(store.secretaryReplies.get(thread.id), { id: 'first', unread: true })

  store.accept(event(6, true, 'secretary', 'second'))
  store.markSecretaryReplyRead(thread.id, 'first')
  assert.equal(store.secretaryReplies.get(thread.id)?.unread, true)
  store.markSecretaryReplyRead(thread.id, 'second')
  store.accept(event(7, false))
  store.accept(event(8, false, 'secretary', 'second'))
  assert.equal(store.secretaryReplies.get(thread.id)?.unread, false)
  store.accept({ ...event(9, false), thread: { ...thread, archived: true } })
  assert.equal(store.secretaryReplies.size, 0)
})

test('a resync includes buffered replies without marking snapshot history unread', async t => {
  const store = new IIParkStore(spaceKey)
  store.restore(snapshot(0))
  assert.equal(store.secretaryReplies.size, 0)
  let emit!: (event: CompanyStreamEvent) => void
  const disconnect = store.connect({
    providers: {},
    company: {
      onEvent(listener: typeof emit) { emit = listener; return () => {} },
      snapshot: async () => snapshot(2)
    }
  } as unknown as IIParkDesktopApi)
  t.after(disconnect)
  emit(event(1, true, 'secretary'))
  emit(event(2, false))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.seq, 2)
  assert.deepEqual(store.secretaryReplies.get(thread.id), { id: 'first', unread: true })
  store.restore({ ...snapshot(3), threads: [] })
  assert.equal(store.secretaryReplies.size, 0)
})
