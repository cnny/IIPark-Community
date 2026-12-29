import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { describe, it } from 'node:test'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  SECRETARY_ID,
  type CompanyCommand,
  type CompanyCommandResult,
  type CompanyRuntimeSnapshot,
  type CompanyStreamEvent,
  type NotebookDocument,
  type SoulPatchEvent
} from '../src/shared/company.js'
import type { IIParkDesktopApi } from '../src/shared/iipark-api.js'
import { IIParkProvider, IIParkStore } from '../src/renderer/state/store.js'
import { cloneEditionHud } from '../src/renderer/state/editionEvents.js'
import { SoulToast, reconcileSoulToastFocus, syncSoulToastPause } from '../src/renderer/components/SoulToast.js'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith('.css')) {
      return { url: 'data:text/javascript,export%20default%20%7B%7D', shortCircuit: true }
    }
    return nextResolve(specifier, context)
  }
})

const {
  NotebookTopicList,
  readNoteByteStamp,
  noteByteStampChanged,
  reconcileNotebookPair
} = await import('../src/renderer/components/NotebookModal.js')

;(globalThis as unknown as { React: typeof React }).React = React

function makeSoulEvent(
  id: string,
  overrides: Partial<SoulPatchEvent> = {}
): SoulPatchEvent {
  return {
    id,
    botId: 'bot-1',
    taskId: 'task-1',
    feedbackId: `fb-${id}`,
    at: '2026-12-29T10:00:00.000Z',
    scope: 'employee',
    status: 'applied',
    op: 'upsert',
    target: 'soul',
    entry: { key: id, text: `Rule ${id}` },
    ...overrides
  } as SoulPatchEvent
}

function makeSnapshot(
  seq: number,
  extra: Partial<CompanyRuntimeSnapshot> = {}
): CompanyRuntimeSnapshot {
  return {
    spaceKey: 'personal',
    seq,
    at: Date.now(),
    config: {
      name: 'Test Park',
      bossName: 'Boss',
      bossAvatar: { skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0 },
      ui: { soundEnabled: false, city: null }
    } as unknown as CompanyRuntimeSnapshot['config'],
    secretary: {
      id: 'secretary',
      presetId: 'linxi',
      name: 'Linxi',
      title: 'Chief of Staff',
      avatar: { skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0 },
      busyThreads: 0,
      soulBytes: 120,
      memoryBytes: 80
    } as unknown as CompanyRuntimeSnapshot['secretary'],
    roster: [
      {
        botId: 'bot-1',
        name: 'Azhou',
        title: 'Engineer',
        retired: false,
        soulBytes: 100,
        memoryBytes: 60
      } as unknown as CompanyRuntimeSnapshot['roster'][number]
    ],
    layout: { rooms: [] } as unknown as CompanyRuntimeSnapshot['layout'],
    projects: [],
    tasks: [],
    recentCompleted: [],
    queue: [],
    capacity: { jobs: { used: 0, max: null }, workers: { used: 0, max: null } } as unknown as CompanyRuntimeSnapshot['capacity'],
    meetings: [],
    threads: [],
    recentSoul: [],
    actors: [],
    robots: [],
    ...extra
  } as CompanyRuntimeSnapshot
}

function makeFrameEvent(seq: number): CompanyStreamEvent {
  return {
    type: 'frame',
    spaceKey: 'personal',
    seq,
    actors: [],
    robots: []
  } as unknown as CompanyStreamEvent
}

function makeSoulStreamEvent(seq: number, event: SoulPatchEvent): CompanyStreamEvent {
  return {
    type: 'soul',
    spaceKey: 'personal',
    seq,
    event
  }
}

function createMockApi(options: {
  snapshot: (spaceKey: string) => Promise<CompanyRuntimeSnapshot>
  command?: (input: CompanyCommand & { spaceKey: string }) => Promise<CompanyCommandResult>
}) {
  let emit: ((event: CompanyStreamEvent) => void) | undefined
  const commands: Array<CompanyCommand & { spaceKey: string }> = []
  const api = {
    company: {
      snapshot: options.snapshot,
      onEvent: (fn: (event: CompanyStreamEvent) => void) => {
        emit = fn
        return () => { emit = undefined }
      },
      command: async (input: CompanyCommand & { spaceKey: string }) => {
        commands.push(input)
        return options.command ? options.command(input) : { ok: true }
      }
    },
    app: {
      info: async () => ({ version: '0.0.0', isMac: true, platform: 'darwin', dataDir: '/tmp', edition: 'community' })
    },
    projects: { list: async () => [] },
    settings: { get: async () => ({ language: 'en' }) },
    providers: {
      list: async () => [],
      catalog: async () => ({}),
      accounts: async () => null,
      quota: async () => null
    }
  } as unknown as IIParkDesktopApi

  return {
    api,
    commands,
    emit: (event: CompanyStreamEvent) => emit?.(event)
  }
}

const flushMicrotasks = async () => {
  await new Promise((resolve) => setImmediate(resolve))
}

describe('IIParkStore SoulToast FIFO queue, resync recovery, undo timer & HUD cloning', () => {
  it('queues concurrent soul toasts FIFO instead of overwriting and advances on auto-hide or dismiss', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const store = new IIParkStore('personal')
    store.restore(makeSnapshot(1))

    const p1 = makeSoulEvent('p1', { target: 'soul', at: '2026-12-29T10:00:01.000Z' })
    const p2 = makeSoulEvent('p2', { target: 'memory', at: '2026-12-29T10:00:02.000Z' })
    const p3 = makeSoulEvent('p3', { target: 'soul', at: '2026-12-29T10:00:03.000Z' })

    store.accept(makeSoulStreamEvent(2, p1))
    store.accept(makeSoulStreamEvent(3, p2))
    store.accept(makeSoulStreamEvent(4, p3))
    // Duplicate id must be ignored cleanly.
    store.showSoulToast(p2)

    assert.equal(store.soulToast?.id, 'p1')
    assert.equal(store.soulToastPendingCount, 2)

    // Auto-hide advances from p1 -> p2 after 6500ms.
    t.mock.timers.tick(6499)
    assert.equal(store.soulToast?.id, 'p1')
    t.mock.timers.tick(1)
    assert.equal(store.soulToast?.id, 'p2')
    assert.equal(store.soulToastPendingCount, 1)

    // Manual dismiss advances p2 -> p3 immediately.
    store.dismissSoulToast()
    assert.equal(store.soulToast?.id, 'p3')
    assert.equal(store.soulToastPendingCount, 0)

    // Final auto-hide clears soulToast cleanly.
    t.mock.timers.tick(6500)
    assert.equal(store.soulToast, null)
    assert.equal(store.soulToastPendingCount, 0)
  })

  it('removes queued or active soul toasts when an undone stream event arrives', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const store = new IIParkStore('personal')
    store.restore(makeSnapshot(1))

    const p1 = makeSoulEvent('p1', { at: '2026-12-29T10:00:01.000Z' })
    const p2 = makeSoulEvent('p2', { at: '2026-12-29T10:00:02.000Z' })
    const p3 = makeSoulEvent('p3', { at: '2026-12-29T10:00:03.000Z' })
    store.accept(makeSoulStreamEvent(2, p1))
    store.accept(makeSoulStreamEvent(3, p2))
    store.accept(makeSoulStreamEvent(4, p3))

    // Undoing queued p2 drops it without dismissing active p1.
    store.accept(makeSoulStreamEvent(5, makeSoulEvent('p2', { status: 'undone', at: '2026-12-29T10:00:04.000Z' })))
    assert.equal(store.soulToast?.id, 'p1')
    assert.equal(store.soulToastPendingCount, 1)

    // Undoing active p1 advances directly to p3.
    store.accept(makeSoulStreamEvent(6, makeSoulEvent('p1', { status: 'undone', at: '2026-12-29T10:00:05.000Z' })))
    assert.equal(store.soulToast?.id, 'p3')
    assert.equal(store.soulToastPendingCount, 0)

    store.dismissSoulToast()
  })

  it('does not toast historical recentSoul on cold start, but recovers missed soul events during resync', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const oldHist = makeSoulEvent('hist-1', { at: '2026-12-28T08:00:00.000Z' })
    const missed1 = makeSoulEvent('missed-1', { target: 'soul', at: '2026-12-29T10:01:00.000Z' })
    const missed2 = makeSoulEvent('missed-2', { target: 'memory', at: '2026-12-29T10:02:00.000Z' })
    const undoneBothApplied = makeSoulEvent('transient-3', { status: 'applied', at: '2026-12-29T10:03:00.000Z' })
    const undoneBothUndone = makeSoulEvent('transient-3', { status: 'undone', at: '2026-12-29T10:03:05.000Z' })

    let currentSnap = makeSnapshot(10, { recentSoul: [oldHist] })
    const mock = createMockApi({ snapshot: async () => currentSnap })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      assert.equal(store.seq, 10)
      assert.equal(store.soulToast, null, 'cold-start historical recentSoul must not pop SoulToast')

      // Simulate seq gap (10 -> 15) where soul events occurred on main and are present in snapshot.recentSoul (newest-first).
      currentSnap = makeSnapshot(15, {
        recentSoul: [undoneBothUndone, undoneBothApplied, missed2, missed1, oldHist]
      })
      mock.emit(makeFrameEvent(15))
      await flushMicrotasks()

      assert.equal(store.seq, 15)
      // Oldest newly missed event pops first; second is queued; already-undone transient-3 and oldHist are skipped.
      assert.equal(store.soulToast?.id, 'missed-1')
      assert.equal(store.soulToastPendingCount, 1)

      store.dismissSoulToast()
      assert.equal(store.soulToast?.id, 'missed-2')
      assert.equal(store.soulToastPendingCount, 0)

      // A redundant refresh with the same snapshot must NOT re-toast seen events.
      await store.refresh()
      store.dismissSoulToast()
      assert.equal(store.soulToast, null)
    } finally {
      disconnect()
    }
  })

  it('toasts a live soul stream event absorbed during initial bootstrap while still skipping older history', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const oldHist = makeSoulEvent('hist-boot', { at: '2026-12-28T08:00:00.000Z' })
    const liveBoot = makeSoulEvent('live-boot', { at: '2026-12-29T10:05:00.000Z' })
    let resolveSnap!: (snap: CompanyRuntimeSnapshot) => void
    const mock = createMockApi({
      snapshot: () => new Promise<CompanyRuntimeSnapshot>((resolve) => { resolveSnap = resolve })
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      // Live soul stream event arrives while initial snapshot is still in flight.
      mock.emit(makeSoulStreamEvent(5, liveBoot))
      resolveSnap(makeSnapshot(5, { recentSoul: [liveBoot, oldHist] }))
      await flushMicrotasks()

      assert.equal(store.seq, 5)
      assert.equal(store.soulToast?.id, 'live-boot')
      assert.equal(store.soulToastPendingCount, 0)
    } finally {
      disconnect()
    }
  })

  it('restarts auto-hide timer when undoSoulToast() fails so toast never hangs stuck on screen', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    let shouldFail = true
    const mock = createMockApi({
      snapshot: async () => makeSnapshot(1),
      command: async (input) => {
        if (input.action === 'undo_note' && shouldFail) throw new Error('disk-locked')
        return { ok: true }
      }
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      const p1 = makeSoulEvent('undo-fail-1', { at: '2026-12-29T10:10:00.000Z' })
      const p2 = makeSoulEvent('undo-next-2', { at: '2026-12-29T10:10:01.000Z' })
      store.showSoulToast(p1, 4000)
      store.showSoulToast(p2, 4000)

      // Advance partway before clicking Undo.
      t.mock.timers.tick(2000)
      await assert.rejects(() => store.undoSoulToast(), /disk-locked/)
      assert.equal(store.soulToast?.id, 'undo-fail-1', 'failed undo keeps toast visible to display inline error')

      // Timer must be restarted for full 4000ms window and auto-advance to p2 instead of hanging forever.
      t.mock.timers.tick(3999)
      assert.equal(store.soulToast?.id, 'undo-fail-1')
      t.mock.timers.tick(1)
      assert.equal(store.soulToast?.id, 'undo-next-2')

      // Successful undo dismisses immediately.
      shouldFail = false
      await store.undoSoulToast()
      assert.equal(store.soulToast, null)
    } finally {
      disconnect()
    }
  })

  it('shallow-clones HUD snapshots across restore() resyncs without aliasing', () => {
    const store = new IIParkStore('personal')
    const snap1 = makeSnapshot(10)
    store.restore(snap1)

    const hud1 = store.hud
    assert.ok(hud1)
    assert.equal(hud1.config.name, 'Test Park')
    const cloned = cloneEditionHud(hud1)
    assert.notEqual(cloned, hud1, 'cloneEditionHud must return a fresh shallow copy')
    assert.deepEqual(cloned, hud1)

    store.restore(makeSnapshot(12, {
      config: { ...snap1.config, name: 'Resynced Park' }
    }))
    assert.notEqual(store.hud, hud1, 'restore() must replace hud with a fresh clone')
    assert.equal(store.hud?.config.name, 'Resynced Park')
  })

  it('guards undoSoulToast(expectedId) and dismissSoulToast(expectedId) against queue advance races', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    let resolveInFlightUndo: (() => void) | null = null
    const mock = createMockApi({
      snapshot: async () => makeSnapshot(1),
      command: async (input) => {
        if (input.action === 'undo_note' && input.patchId === 'p4') {
          await new Promise<void>((resolve) => { resolveInFlightUndo = resolve })
        }
        return { ok: true }
      }
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      const p1 = makeSoulEvent('p1', { at: '2026-12-29T10:15:01.000Z' })
      const p2 = makeSoulEvent('p2', { target: 'memory', at: '2026-12-29T10:15:02.000Z' })
      const p3 = makeSoulEvent('p3', { at: '2026-12-29T10:15:03.000Z' })
      store.showSoulToast(p1, 4000)
      store.showSoulToast(p2, 4000)
      store.showSoulToast(p3, 4000)

      // Timer advances p1 -> p2 right as a stale click arrives for p1.
      t.mock.timers.tick(4000)
      assert.equal(store.soulToast?.id, 'p2')

      await store.undoSoulToast('p1')
      store.dismissSoulToast('p1')
      store.dismissSoulToast('p3')
      assert.equal(mock.commands.length, 0, 'stale undo must not dispatch undo_note for p2')
      assert.equal(store.soulToast?.id, 'p2', 'stale dismiss must not close p2')
      assert.equal(store.soulToastPendingCount, 1, 'mismatched dismiss must not drop queued p3')

      // Matching expectedId dismisses p2 -> p3, then matching undo clears p3.
      store.dismissSoulToast('p2')
      assert.equal(store.soulToast?.id, 'p3')
      await store.undoSoulToast('p3')
      assert.equal(mock.commands.length, 1)
      assert.equal((mock.commands[0] as { patchId?: string }).patchId, 'p3')
      assert.equal(store.soulToast, null)

      // Concurrent duplicate undo for the same id is deduplicated, and mid-flight advance never dismisses the next toast.
      const p4 = makeSoulEvent('p4', { at: '2026-12-29T10:15:04.000Z' })
      const p5 = makeSoulEvent('p5', { at: '2026-12-29T10:15:05.000Z' })
      store.showSoulToast(p4, 4000)
      store.showSoulToast(p5, 4000)

      const firstUndo = store.undoSoulToast('p4')
      const dupUndo = store.undoSoulToast('p4')
      await dupUndo
      assert.equal(mock.commands.length, 2, 'duplicate undo call for active p4 must no-op')

      // Remote undone event advances p4 -> p5 before p4 undo IPC resolves.
      store.accept(makeSoulStreamEvent(2, makeSoulEvent('p4', { status: 'undone', at: '2026-12-29T10:15:06.000Z' })))
      assert.equal(store.soulToast?.id, 'p5')

      resolveInFlightUndo?.()
      await firstUndo
      assert.equal(store.soulToast?.id, 'p5', 'settling stale p4 undo must not dismiss p5')
      store.dismissSoulToast('p5')
    } finally {
      disconnect()
    }
  })

  it('forwards topic in undo_note when undoing a topic memory SoulToast and omits it otherwise', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const mock = createMockApi({ snapshot: async () => makeSnapshot(1) })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      const topicToast = makeSoulEvent('topic-1', {
        target: 'memory',
        topic: 'postgres',
        entry: { key: 'topic-1', text: 'Prefer pool size 20' }
      })
      const plainToast = makeSoulEvent('plain-1', {
        target: 'memory',
        entry: { key: 'plain-1', text: 'Keep migrations reversible' }
      })
      store.showSoulToast(topicToast, 4000)
      store.showSoulToast(plainToast, 4000)

      await store.undoSoulToast('topic-1')
      assert.equal(mock.commands.length, 1)
      assert.deepEqual(mock.commands[0], {
        spaceKey: 'personal',
        action: 'undo_note',
        botId: 'bot-1',
        patchId: 'topic-1',
        target: 'memory',
        topic: 'postgres'
      })
      assert.equal(store.soulToast?.id, 'plain-1')

      await store.undoSoulToast('plain-1')
      assert.equal(mock.commands.length, 2)
      assert.deepEqual(mock.commands[1], {
        spaceKey: 'personal',
        action: 'undo_note',
        botId: 'bot-1',
        patchId: 'plain-1',
        target: 'memory'
      })
      assert.equal('topic' in mock.commands[1]!, false)
      assert.equal(store.soulToast, null)
    } finally {
      disconnect()
    }
  })

  it('pauses and resumes soulToast auto-hide timer on hover/focus and resets pause when queue empties', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const store = new IIParkStore('personal')
    store.restore(makeSnapshot(1))

    const p1 = makeSoulEvent('hover-1', { at: '2026-12-29T10:20:01.000Z' })
    const p2 = makeSoulEvent('hover-2', { at: '2026-12-29T10:20:02.000Z' })
    const p3 = makeSoulEvent('hover-3', { at: '2026-12-29T10:20:03.000Z' })
    store.showSoulToast(p1, 4000)
    store.showSoulToast(p2, 4000)

    t.mock.timers.tick(2000)
    store.pauseSoulToastTimer()
    t.mock.timers.tick(20_000)
    assert.equal(store.soulToast?.id, 'hover-1', 'paused toast must not auto-dismiss')

    store.resumeSoulToastTimer()
    t.mock.timers.tick(3999)
    assert.equal(store.soulToast?.id, 'hover-1')
    t.mock.timers.tick(1)
    assert.equal(store.soulToast?.id, 'hover-2')

    // Dismissing the final toast while paused must reset pause state for future toasts.
    store.pauseSoulToastTimer()
    store.dismissSoulToast('hover-2')
    assert.equal(store.soulToast, null)

    store.showSoulToast(p3, 4000)
    t.mock.timers.tick(4000)
    assert.equal(store.soulToast, null, 'future toast after paused dismiss must still auto-hide')
  })

  it('restarts soulToast auto-hide timer on reconnect/restore unless paused or undoing', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    let resolveUndo: (() => void) | null = null
    let snapSeq = 1
    const mock = createMockApi({
      snapshot: async () => makeSnapshot(snapSeq),
      command: async (input) => {
        if (input.action === 'undo_note') {
          await new Promise<void>((resolve) => { resolveUndo = resolve })
        }
        return { ok: true }
      }
    })
    const store = new IIParkStore('personal')
    const disconnect1 = store.connect(mock.api)
    await flushMicrotasks()

    const p1 = makeSoulEvent('reconn-1', { at: '2026-12-29T10:25:01.000Z' })
    store.showSoulToast(p1, 4000)
    disconnect1()

    // While disconnected, timer is cleared so toast stays intact.
    t.mock.timers.tick(10_000)
    assert.equal(store.soulToast?.id, 'reconn-1')

    // Reconnecting restarts the auto-hide timer cleanly.
    snapSeq = 2
    const disconnect2 = store.connect(mock.api)
    try {
      await flushMicrotasks()
      t.mock.timers.tick(3999)
      assert.equal(store.soulToast?.id, 'reconn-1')
      t.mock.timers.tick(1)
      assert.equal(store.soulToast, null, 'reconnected toast must auto-dismiss instead of hanging')

      // When paused across disconnect/reconnect, timer stays paused until resumed.
      const p2 = makeSoulEvent('reconn-paused', { at: '2026-12-29T10:25:02.000Z' })
      store.showSoulToast(p2, 4000)
      store.pauseSoulToastTimer()
      disconnect2()
      snapSeq = 3
      const disconnect3 = store.connect(mock.api)
      try {
        await flushMicrotasks()
        t.mock.timers.tick(10_000)
        assert.equal(store.soulToast?.id, 'reconn-paused', 'paused toast must stay paused across reconnect')
        store.resumeSoulToastTimer()
        t.mock.timers.tick(4000)
        assert.equal(store.soulToast, null)

        // When undo is in flight across restore(), timer must not prematurely auto-dismiss.
        const p3 = makeSoulEvent('reconn-undoing', { at: '2026-12-29T10:25:03.000Z' })
        store.showSoulToast(p3, 4000)
        const undoPromise = store.undoSoulToast('reconn-undoing')
        store.restore(makeSnapshot(4))
        t.mock.timers.tick(10_000)
        assert.equal(store.soulToast?.id, 'reconn-undoing', 'undoing toast must not auto-dismiss after restore()')
        resolveUndo?.()
        await undoPromise
        assert.equal(store.soulToast, null)
      } finally {
        disconnect3()
      }
    } finally {
      disconnect2()
    }
  })
})

describe('SoulToast coexistence, stable DOM node, Suspense fallback & animation', () => {
  it('keeps stable id="soul-notice" across coexistence toggles, renders Suspense fallback text, and shows queue count', (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const store = new IIParkStore('personal')
    store.restore(makeSnapshot(1))
    store.showSoulToast(makeSoulEvent('s1', { entry: { key: 's1', text: 'Be concise' } }))
    store.showSoulToast(makeSoulEvent('s2', { target: 'memory', entry: { key: 's2', text: 'Uses Postgres' } }))

    const html = renderToStaticMarkup(
      createElement(
        IIParkProvider,
        { store, connect: false },
        createElement(SoulToast, { notice: { text: 'Saved SOUL.md' } })
      )
    )

    assert.match(html, /id="notice" class="park-notice"/)
    assert.match(html, /Saved SOUL\.md/)
    assert.match(html, /id="soul-notice" class="soul"/)
    assert.match(html, /Azhou/)
    assert.match(html, /SOUL\.md/)
    assert.match(html, /Be concise/, 'Suspense fallback must render toast text instead of empty content')
    assert.match(html, /\(\+1\)/)

    // When notice disappears, SoulToast keeps stable id="soul-notice" class="soul" so DOM node/animation never replays.
    const soloHtml = renderToStaticMarkup(
      createElement(
        IIParkProvider,
        { store, connect: false },
        createElement(SoulToast, { notice: null })
      )
    )
    assert.match(soloHtml, /id="soul-notice" class="soul"/)
    assert.match(soloHtml, /Be concise/)
    assert.doesNotMatch(soloHtml, /id="notice"/)

    store.dismissSoulToast('s1')
    store.dismissSoulToast('s2')

    // Topic memory toast renders memory/<topic>.md instead of generic MEMORY.md.
    store.showSoulToast(
      makeSoulEvent('s-topic', {
        target: 'memory',
        topic: 'postgres',
        entry: { key: 's-topic', text: 'Prefer pool size 20' }
      })
    )
    const topicHtml = renderToStaticMarkup(
      createElement(
        IIParkProvider,
        { store, connect: false },
        createElement(SoulToast, { notice: null })
      )
    )
    assert.match(topicHtml, /memory\/postgres\.md/)
    assert.match(topicHtml, /Prefer pool size 20/)
    assert.doesNotMatch(topicHtml, />MEMORY\.md</)
    store.dismissSoulToast('s-topic')
  })

  it('unfreezes auto-hide after a failed Undo drops button focus without onBlur (#125-P2-1)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    let rejectUndo: ((err: Error) => void) | null = null
    const mock = createMockApi({
      snapshot: async () => makeSnapshot(1),
      command: async (input) => {
        if (input.action === 'undo_note') {
          await new Promise<void>((_, reject) => { rejectUndo = reject })
        }
        return { ok: true }
      }
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      const p1 = makeSoulEvent('focus-undo-1', { at: '2026-12-29T10:30:01.000Z' })
      const p2 = makeSoulEvent('focus-undo-2', { at: '2026-12-29T10:30:02.000Z' })
      store.showSoulToast(p1, 4000)
      store.showSoulToast(p2, 4000)

      const undoBtn = {} as Node
      const body = {} as Node
      const container = { contains: (node: Node | null) => node === undoBtn }

      // Keyboard focus on Undo button pauses auto-hide.
      let focused = syncSoulToastPause(store, { hovered: false, focused: true }, container, undoBtn)
      assert.equal(focused, true)
      t.mock.timers.tick(10_000)
      assert.equal(store.soulToast?.id, 'focus-undo-1')

      // Undo starts -> disabled button drops focus to body WITHOUT onBlur; effect reconciles on undoingId change.
      const undoPromise = store.undoSoulToast('focus-undo-1')
      focused = syncSoulToastPause(store, { hovered: false, focused }, container, body)
      assert.equal(focused, false)
      // Still undoing in-flight, so timer must not dismiss prematurely.
      t.mock.timers.tick(10_000)
      assert.equal(store.soulToast?.id, 'focus-undo-1')

      // Undo rejects -> toast remains for inline error, then auto-advances cleanly at 4000ms.
      rejectUndo?.(new Error('disk-locked'))
      await assert.rejects(() => undoPromise, /disk-locked/)
      t.mock.timers.tick(3999)
      assert.equal(store.soulToast?.id, 'focus-undo-1')
      t.mock.timers.tick(1)
      assert.equal(store.soulToast?.id, 'focus-undo-2', 'failed undo after silent focus drop must not freeze toast')

      // Pointer hover + stale focusedRef on mouseleave must also clear focus and resume timer.
      assert.equal(reconcileSoulToastFocus(true, container, body), false)
      store.pauseSoulToastTimer()
      const staleAfterLeave = syncSoulToastPause(store, { hovered: false, focused: true }, container, body)
      assert.equal(staleAfterLeave, false)
      t.mock.timers.tick(4000)
      assert.equal(store.soulToast, null)
    } finally {
      disconnect()
    }
  })

  it('wires id-bound undo/dismiss, undoingId focus reconciliation, hover/focus pause, Suspense fallback, and clean CSS', () => {
    const toastSrc = readFileSync(new URL('../src/renderer/components/SoulToast.tsx', import.meta.url), 'utf8')
    const cssSrc = readFileSync(new URL('../src/renderer/styles/iipark.css', import.meta.url), 'utf8')

    assert.match(toastSrc, /useState<string \| null>\(null\)/)
    assert.match(toastSrc, /const isUndoing = undoingId === activeId/)
    assert.match(toastSrc, /store\.undoSoulToast\(activeId\)/)
    assert.match(toastSrc, /store\.dismissSoulToast\(activeId\)/)
    assert.match(toastSrc, /disabled=\{isUndoing\}[\s\S]*?onClick=\{\(\) => store\.dismissSoulToast\(activeId\)\}/)
    assert.match(toastSrc, /syncSoulToastPause\(/)
    assert.match(toastSrc, /\[store, soulToastId, undoingId\]/)
    assert.match(toastSrc, /onMouseEnter=/)
    assert.match(toastSrc, /onMouseLeave=/)
    assert.match(toastSrc, /onFocus=/)
    assert.match(toastSrc, /onBlur=/)
    assert.match(toastSrc, /<Suspense fallback=\{text\}>/)
    assert.match(cssSrc, /@media \(prefers-reduced-motion: no-preference\)\s*\{[^}]*#notice,\s*#soul-notice\s*\{\s*animation:\s*reveal\s+\.17s\s+ease;\s*\}/s)
    assert.doesNotMatch(cssSrc, /#notice\.soul\b/)
    assert.match(cssSrc, /main > \.surface-error-fallback\s*\{[^}]*border-inline-start:\s*1px solid var\(--border\)/s)
    assert.doesNotMatch(cssSrc, /main > \.surface-error-fallback\s*\{[^}]*border-left\s*:/s)
  })
})

function makeDoc(target: 'soul' | 'memory', sha: string, markdown: string, historyLen = 0): NotebookDocument {
  return {
    target,
    sha,
    markdown,
    history: Array.from({ length: historyLen }, (_, idx) => ({
      patchId: `${target}-patch-${idx}`,
      at: '2026-12-29T10:00:00.000Z',
      source: 'learner' as const
    }))
  } as NotebookDocument
}

describe('NotebookModal live-sync, dual-doc reconciliation & roster byte filtering', () => {
  it('reconciles both soul and memory on respectDirty loads even if a single target was requested (no blank SOUL.md)', () => {
    const pair = {
      soul: makeDoc('soul', 's1', '# Soul v1'),
      memory: makeDoc('memory', 'm1', '# Memory v1')
    }

    // Initial load interrupted by a memory soul-event while docs are still null: both docs must apply.
    const initDecision = reconcileNotebookPair(
      pair,
      { soul: null, memory: null },
      { soul: false, memory: false },
      'memory',
      true
    )
    assert.deepEqual(initDecision, { apply: ['soul', 'memory'], markRemoteChanged: [], clearRemoteChanged: [] })

    // Back-to-back soul + memory updates: soul is clean, memory is dirty -> apply soul, mark memory remoteChanged.
    const dualUpdate = reconcileNotebookPair(
      {
        soul: makeDoc('soul', 's2', '# Soul v2', 1),
        memory: makeDoc('memory', 'm2', '# Memory v2', 1)
      },
      pair,
      { soul: false, memory: true },
      'memory',
      true
    )
    assert.deepEqual(dualUpdate, { apply: ['soul'], markRemoteChanged: ['memory'], clearRemoteChanged: [] })

    // Explicit single-tab force refresh on memory when soul is still null backfills soul too.
    const forceWithNullOther = reconcileNotebookPair(
      pair,
      { soul: null, memory: makeDoc('memory', 'm0', '# Old') },
      { soul: false, memory: true },
      'memory',
      false
    )
    assert.deepEqual(forceWithNullOther, { apply: ['soul', 'memory'], markRemoteChanged: [], clearRemoteChanged: [] })

    // Explicit single-tab force refresh on memory when soul is dirty & changed remotely protects dirty soul draft.
    const forceProtectingDirtyOther = reconcileNotebookPair(
      {
        soul: makeDoc('soul', 's2', '# Soul v2'),
        memory: makeDoc('memory', 'm2', '# Memory v2')
      },
      pair,
      { soul: true, memory: true },
      'memory',
      false
    )
    assert.deepEqual(forceProtectingDirtyOther, { apply: ['memory'], markRemoteChanged: ['soul'], clearRemoteChanged: [] })

    // Confirmed no-diff reload clears stale remoteChanged flags cleanly (#125-P2-3).
    const noDiffDecision = reconcileNotebookPair(
      pair,
      pair,
      { soul: false, memory: false },
      undefined,
      true
    )
    assert.deepEqual(noDiffDecision, { apply: [], markRemoteChanged: [], clearRemoteChanged: ['soul', 'memory'] })

    // Save/undo on soul also reconciles history-only changes on memory (clean -> apply, dirty -> markRemoteChanged) (#125-P2-4).
    const historyOnlyOnOtherClean = reconcileNotebookPair(
      {
        soul: makeDoc('soul', 's2', '# Soul v2', 1),
        memory: makeDoc('memory', 'm1', '# Memory v1', 1)
      },
      pair,
      { soul: false, memory: false },
      'soul',
      false
    )
    assert.deepEqual(historyOnlyOnOtherClean, { apply: ['soul', 'memory'], markRemoteChanged: [], clearRemoteChanged: [] })

    const historyOnlyOnOtherDirty = reconcileNotebookPair(
      {
        soul: makeDoc('soul', 's2', '# Soul v2', 1),
        memory: makeDoc('memory', 'm1', '# Memory v1', 1)
      },
      pair,
      { soul: false, memory: true },
      'soul',
      false
    )
    assert.deepEqual(historyOnlyOnOtherDirty, { apply: ['soul'], markRemoteChanged: ['memory'], clearRemoteChanged: [] })
  })

  it('detects equal-byte-length edits via soulSha/memorySha while falling back to soulBytes/memoryBytes (#125-P2-2)', () => {
    const initialHud = {
      secretary: { soulBytes: 120, memoryBytes: 80, soulSha: 'sec-s1', memorySha: 'sec-m1' },
      roster: [
        { botId: 'bot-1', soulBytes: 100, memoryBytes: 60, soulSha: 'b1-s1', memorySha: 'b1-m1' },
        { botId: 'bot-2', soulBytes: 50, memoryBytes: 40, soulSha: 'b2-s1', memorySha: 'b2-m1' }
      ]
    }

    // Employee bot-1: unrelated roster update (another employee hired/edited) must not trigger reload.
    const empPrev = readNoteByteStamp('bot-1', initialHud)
    const empUnchanged = readNoteByteStamp('bot-1', {
      roster: [
        { botId: 'bot-1', soulBytes: 100, memoryBytes: 60, soulSha: 'b1-s1', memorySha: 'b1-m1' },
        { botId: 'bot-2', soulBytes: 999, memoryBytes: 888, soulSha: 'b2-s2', memorySha: 'b2-m2' },
        { botId: 'bot-3', soulBytes: 10, memoryBytes: 20, soulSha: 'b3-s1', memorySha: 'b3-m1' }
      ]
    })
    assert.equal(noteByteStampChanged(empPrev, empUnchanged), false)

    // Employee bot-1: equal-byte-length typo fix changes soulSha -> MUST trigger silent reload.
    const empSameBytesNewSha = readNoteByteStamp('bot-1', {
      roster: [{ botId: 'bot-1', soulBytes: 100, memoryBytes: 60, soulSha: 'b1-s2', memorySha: 'b1-m1' }]
    })
    assert.equal(noteByteStampChanged(empPrev, empSameBytesNewSha), true)

    // Secretary: equal-byte-length edit changes memorySha -> MUST trigger silent reload.
    const secPrev = readNoteByteStamp(SECRETARY_ID, initialHud)
    assert.equal(readNoteByteStamp(SECRETARY_ID, { roster: initialHud.roster }), null)
    assert.equal(noteByteStampChanged(secPrev, readNoteByteStamp(SECRETARY_ID, { roster: initialHud.roster })), false)
    assert.equal(
      noteByteStampChanged(secPrev, readNoteByteStamp(SECRETARY_ID, {
        secretary: { soulBytes: 120, memoryBytes: 80, soulSha: 'sec-s1', memorySha: 'sec-m1' }
      })),
      false
    )
    assert.equal(
      noteByteStampChanged(secPrev, readNoteByteStamp(SECRETARY_ID, {
        secretary: { soulBytes: 120, memoryBytes: 80, soulSha: 'sec-s1', memorySha: 'sec-m2' }
      })),
      true
    )

    // Legacy payloads without sha still detect byte changes accurately.
    const legacyPrev = readNoteByteStamp('bot-1', { roster: [{ botId: 'bot-1', soulBytes: 100, memoryBytes: 60 }] })
    assert.equal(
      noteByteStampChanged(legacyPrev, readNoteByteStamp('bot-1', { roster: [{ botId: 'bot-1', soulBytes: 100, memoryBytes: 60 }] })),
      false
    )
    assert.equal(
      noteByteStampChanged(legacyPrev, readNoteByteStamp('bot-1', { roster: [{ botId: 'bot-1', soulBytes: 145, memoryBytes: 60 }] })),
      true
    )
  })

  it('guards saving/pendingSync deferral, avoids pre-clearing remoteChanged, resets dirtyRef on botId change, and reconciles both docs on save/undo', () => {
    const src = readFileSync(new URL('../src/renderer/components/NotebookModal.tsx', import.meta.url), 'utf8')
    assert.match(src, /const loadSeqRef = useRef\(0\)/)
    assert.match(src, /const pendingSyncRef = useRef\(false\)/)
    assert.match(src, /const reqId = \+\+loadSeqRef\.current/)
    assert.match(src, /reqId !== loadSeqRef\.current/)
    assert.match(src, /reconcileNotebookPair\(/)
    assert.match(src, /readNoteByteStamp\(/)
    assert.match(src, /noteByteStampChanged\(/)
    assert.match(src, /dirtyRef\.current = \{ soul: false, memory: false \}/)
    assert.match(src, /if \(saving \|\| savingTargetRef\.current !== null\) return/)
    assert.match(src, /remoteChanged\.soul && !soulDirty/)
    assert.match(src, /remoteChanged\.memory && !memoryDirty/)
    assert.match(src, /surfaceError:\s*true/)
    assert.match(src, /\[soulDirty, memoryDirty, remoteChanged\.soul, remoteChanged\.memory, saving, loadNotebook\]/)
    assert.match(src, /flushPendingSync\(\)/)
    assert.match(src, /store\.onEvent\(/)
    assert.match(src, /event\.type === 'soul'/)
    assert.match(src, /event\.type === 'roster'/)
    assert.match(src, /remoteChanged\[tab\]/)
    assert.match(src, /respectDirty:\s*true/)
    assert.match(src, /<NotebookTopicList topics=\{topics\} \/>/)
  })

  it('renders full multi-line memory/<topic>.md files in collapsible NotebookTopicList (#128-P1-3)', () => {
    const emptyHtml = renderToStaticMarkup(createElement(NotebookTopicList, { topics: [] }))
    assert.equal(emptyHtml, '')

    const topicHtml = renderToStaticMarkup(
      createElement(NotebookTopicList, {
        topics: [
          {
            slug: 'postgres',
            title: 'Postgres Pool & Migrations',
            content: '# Postgres\n- Line 1: pool size 20\n- Line 2: idle timeout 30s\n- Line 3: always keep migrations reversible past 160 chars of detail',
            sha: 'topic-sha-1',
            lineCount: 4,
            updatedAt: '2026-12-29T10:15:00.000Z'
          }
        ]
      })
    )
    assert.match(topicHtml, /class="notebook-topic"/)
    assert.match(topicHtml, /memory\/postgres\.md/)
    assert.match(topicHtml, /Postgres Pool &amp; Migrations/)
    assert.match(topicHtml, /always keep migrations reversible past 160 chars of detail/)
  })
})
