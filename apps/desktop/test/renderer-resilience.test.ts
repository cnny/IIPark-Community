import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import { createElement, isValidElement } from 'react'
import type { CompanyRuntimeSnapshot, CompanyStreamEvent } from '../src/shared/company.js'
import type { IIParkDesktopApi } from '../src/shared/iipark-api.js'
import type { LocalMessageBlock } from '../src/shared/types.js'
import {
  buildPreviewDocument,
  createMcpPreviewHandshake,
  createParagraphRenderer,
  defaultPreviewSource,
  normalizeBrowserUrl,
  sanitizeEmbeddedCss
} from '../src/renderer/components/previewLogic.js'
import { safeDateTimeFormat, safeFormatTime, safeTimeZone } from '../src/renderer/state/safeTimeZone.js'
import {
  IIParkStore,
  MAX_PENDING_EVENTS,
  MAX_RESYNC_PASSES,
  RESYNC_BACKOFF_BASE_MS
} from '../src/renderer/state/store.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function makeSnapshot(seq: number, spaceKey = 'personal'): CompanyRuntimeSnapshot {
  return {
    spaceKey,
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
      name: 'Secretary',
      title: 'Chief of Staff',
      avatar: { skin: 0, hair: 0, hairColor: 0, outfit: 0, outfitColor: 0 },
      busyThreads: 0
    } as unknown as CompanyRuntimeSnapshot['secretary'],
    roster: [],
    layout: { rooms: [] } as unknown as CompanyRuntimeSnapshot['layout'],
    projects: [],
    tasks: [],
    recentCompleted: [],
    queue: [],
    capacity: { active: 0, limit: 4 } as unknown as CompanyRuntimeSnapshot['capacity'],
    meetings: [],
    threads: [],
    recentSoul: [],
    actors: [],
    robots: []
  }
}

function makeFrameEvent(seq: number, spaceKey = 'personal'): CompanyStreamEvent {
  return {
    type: 'frame',
    spaceKey,
    seq,
    actors: [],
    robots: []
  } as unknown as CompanyStreamEvent
}

function createMockApi(snapshotImpl: (spaceKey: string) => Promise<CompanyRuntimeSnapshot>) {
  let emit: ((event: CompanyStreamEvent) => void) | undefined
  let snapshotCalls = 0
  const api = {
    company: {
      snapshot: async (spaceKey: string) => {
        snapshotCalls++
        return snapshotImpl(spaceKey)
      },
      onEvent: (fn: (event: CompanyStreamEvent) => void) => {
        emit = fn
        return () => { emit = undefined }
      },
      command: async () => ({ ok: true })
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
    emit: (event: CompanyStreamEvent) => emit?.(event),
    get snapshotCalls() { return snapshotCalls },
    resetSnapshotCalls() { snapshotCalls = 0 }
  }
}

describe('safeTimeZone / safeDateTimeFormat (PERF-02)', () => {
  it('accepts valid IANA timezones and rejects corrupted or empty values', () => {
    assert.equal(safeTimeZone('UTC'), 'UTC')
    assert.equal(safeTimeZone('Asia/Shanghai'), 'Asia/Shanghai')
    assert.equal(safeTimeZone(' America/New_York '), 'America/New_York')
    assert.equal(safeTimeZone('Mars/Olympus'), undefined)
    assert.equal(safeTimeZone('Invalid/Zone'), undefined)
    assert.equal(safeTimeZone(''), undefined)
    assert.equal(safeTimeZone('   '), undefined)
    assert.equal(safeTimeZone(null), undefined)
    assert.equal(safeTimeZone(undefined), undefined)
  })

  it('never throws RangeError when formatting with invalid persisted timezones', () => {
    const formatter = safeDateTimeFormat('en-US', {
      timeZone: 'Mars/Olympus',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    })
    assert.equal(typeof formatter.format(Date.UTC(2026, 0, 15, 12, 30)), 'string')
    assert.equal(
      typeof safeFormatTime(Date.UTC(2026, 0, 15, 12, 30), 'en-US', {
        timeZone: 'Not/A_Real_Zone',
        month: 'short',
        day: 'numeric'
      }),
      'string'
    )
    // Valid timezone still honored deterministically.
    assert.equal(
      safeFormatTime(Date.UTC(2026, 0, 15, 12, 30), 'en-GB', {
        timeZone: 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
      }),
      '12:30'
    )
  })

  it('returns empty string without throwing RangeError on NaN or out-of-range timestamps', () => {
    const opts: Intl.DateTimeFormatOptions = { timeZone: 'UTC', hour: '2-digit', minute: '2-digit' }
    assert.equal(safeFormatTime(Number.NaN, 'en-GB', opts), '')
    assert.equal(safeFormatTime(Number.POSITIVE_INFINITY, 'en-GB', opts), '')
    assert.equal(safeFormatTime(Number.NEGATIVE_INFINITY, 'en-GB', opts), '')
    assert.equal(safeFormatTime(new Date(Number.NaN), 'en-GB', opts), '')
    assert.equal(safeFormatTime(8.64e15 + 1, 'en-GB', opts), '')
    assert.equal(safeFormatTime(-8.64e15 - 1, 'en-GB', opts), '')
    assert.equal(safeFormatTime(1e20, 'en-GB', opts), '')
    assert.equal(safeFormatTime(new Date(Date.UTC(2026, 0, 15, 12, 30)), 'en-GB', { ...opts, hourCycle: 'h23' }), '12:30')
  })
})

describe('IIParkStore resync recovery and pendingEvents bounds (PERF-03)', () => {
  it('clears pendingEvents when snapshot fails to advance, allowing subsequent in-order events without storms', async () => {
    let currentSnapshotSeq = 5
    const mock = createMockApi(async () => makeSnapshot(currentSnapshotSeq))
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(store.seq, 5)
      mock.resetSnapshotCalls()

      // Emit a far-ahead event while snapshot remains stuck at seq=5.
      mock.emit(makeFrameEvent(9))
      await new Promise((r) => setTimeout(r, 30))

      // Snapshot ran bounded retries (2 passes before detecting snapshot.seq === previous), failed cleanly,
      // and cleared pendingEvents so normal seq=6 is accepted directly with zero extra snapshot IPCs.
      assert.ok(mock.snapshotCalls <= 2, `expected bounded snapshot calls, got ${mock.snapshotCalls}`)
      assert.ok(store.error.length > 0)

      const callsAfterStall = mock.snapshotCalls
      mock.emit(makeFrameEvent(6))
      assert.equal(store.seq, 6)
      assert.equal(mock.snapshotCalls, callsAfterStall)
    } finally {
      disconnect()
    }
  })

  it('clears pendingEvents and applies backoff when snapshot() rejects instead of thrashing IPC', async () => {
    let shouldFail = false
    let snapshotSeq = 5
    const mock = createMockApi(async () => {
      if (shouldFail) throw new Error('ipc-down')
      return makeSnapshot(snapshotSeq)
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(store.seq, 5)
      mock.resetSnapshotCalls()

      shouldFail = true
      mock.emit(makeFrameEvent(7))
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(mock.snapshotCalls, 1)
      assert.match(store.error, /ipc-down/)

      // Rapid burst of out-of-order events during backoff must NOT fire per-event snapshot IPC calls.
      for (let seq = 8; seq <= 30; seq++) mock.emit(makeFrameEvent(seq))
      await new Promise((r) => setTimeout(r, 30))
      assert.equal(mock.snapshotCalls, 1, 'backoff must suppress IPC storm during failure window')

      // Manual refresh recovers cleanly when IPC returns.
      shouldFail = false
      snapshotSeq = 30
      await store.refresh()
      assert.equal(store.seq, 30)
      assert.equal(store.error, '')
    } finally {
      disconnect()
    }
  })

  it('caps pendingEvents at MAX_PENDING_EVENTS during slow in-flight snapshots', async () => {
    let resolveInitial!: (snap: CompanyRuntimeSnapshot) => void
    const mock = createMockApi(
      () => new Promise<CompanyRuntimeSnapshot>((resolve) => { resolveInitial = resolve })
    )
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      for (let seq = 1; seq <= MAX_PENDING_EVENTS + 150; seq++) {
        mock.emit(makeFrameEvent(seq))
      }
      const getQueued = () => (store as unknown as { pendingEvents: CompanyStreamEvent[] }).pendingEvents
      assert.ok(getQueued().length <= MAX_PENDING_EVENTS, `expected <= ${MAX_PENDING_EVENTS}, got ${getQueued().length}`)

      resolveInitial(makeSnapshot(MAX_PENDING_EVENTS + 150))
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(store.seq, MAX_PENDING_EVENTS + 150)
      assert.equal(getQueued().length, 0)
    } finally {
      disconnect()
    }
  })

  it('arms backoff timer and auto-recovers after transient snapshot error with zero subsequent stream events', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const flushMicrotasks = async () => {
      await new Promise((resolve) => setImmediate(resolve))
    }
    let shouldFail = false
    let snapshotSeq = 10
    const mock = createMockApi(async () => {
      if (shouldFail) throw new Error('transient-ipc-error')
      return makeSnapshot(snapshotSeq)
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      assert.equal(store.seq, 10)
      mock.resetSnapshotCalls()

      // Gap event arrives while snapshot IPC fails transiently.
      shouldFail = true
      snapshotSeq = 12
      mock.emit(makeFrameEvent(12))
      await flushMicrotasks()
      assert.equal(mock.snapshotCalls, 1)
      assert.equal(store.seq, 10)
      assert.match(store.error, /transient-ipc-error/)

      // Recover IPC without emitting any further stream events.
      shouldFail = false
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS - 1)
      await flushMicrotasks()
      assert.equal(mock.snapshotCalls, 1, 'should wait full backoff window before retrying')

      t.mock.timers.tick(1)
      await flushMicrotasks()
      assert.equal(mock.snapshotCalls, 2)
      assert.equal(store.seq, 12)
      assert.equal(store.error, '')
    } finally {
      disconnect()
    }
  })

  it('arms backoff timer and auto-recovers after stale snapshot seq and MAX_RESYNC_PASSES exhaustion with zero subsequent events', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const flushMicrotasks = async () => {
      await new Promise((resolve) => setImmediate(resolve))
    }

    // (1) Stale seq stays in error across a still-stale retry, then auto-recovers once snapshot catches up.
    let currentSeq = 10
    const mockStale = createMockApi(async () => makeSnapshot(currentSeq))
    const storeStale = new IIParkStore('personal')
    const disconnectStale = storeStale.connect(mockStale.api)
    try {
      await flushMicrotasks()
      assert.equal(storeStale.seq, 10)
      mockStale.resetSnapshotCalls()

      mockStale.emit(makeFrameEvent(12))
      await flushMicrotasks()
      assert.equal(storeStale.seq, 10)
      assert.ok(storeStale.error.length > 0)

      // First backoff retry still sees stale seq=10 -> must NOT falsely clear error or drop resyncPending.
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS)
      await flushMicrotasks()
      assert.equal(storeStale.seq, 10)
      assert.ok(storeStale.error.length > 0)

      // Snapshot advances to seq=12; second backoff retry (2x base) recovers with 0 further stream events.
      currentSeq = 12
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS * 2)
      await flushMicrotasks()
      assert.equal(storeStale.seq, 12)
      assert.equal(storeStale.error, '')
    } finally {
      disconnectStale()
    }

    // (2) Exhausting MAX_RESYNC_PASSES during an active burst arms backoff retry and recovers when stream quiets.
    let passCount = 0
    let burstRecovered = false
    const finalBurstSeq = 100 + MAX_RESYNC_PASSES * 2
    const mockBurst = createMockApi(async () => {
      if (burstRecovered) return makeSnapshot(finalBurstSeq)
      passCount++
      const seq = 10 + passCount
      // Emit a far-ahead gap event during each resync pass so all MAX_RESYNC_PASSES exhaust.
      mockBurst.emit(makeFrameEvent(100 + passCount * 2))
      return makeSnapshot(seq)
    })
    const storeBurst = new IIParkStore('personal')
    // Seed initial seq=10 cleanly before starting the burst test.
    storeBurst.restore(makeSnapshot(10))
    const disconnectBurst = storeBurst.connect(mockBurst.api)
    try {
      await flushMicrotasks()
      assert.equal(passCount, MAX_RESYNC_PASSES)
      assert.equal(storeBurst.seq, 10 + MAX_RESYNC_PASSES)
      assert.ok(storeBurst.error.length > 0)

      // Stream goes quiet; snapshot now catches up to the observed seq without any new stream event.
      burstRecovered = true
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS)
      await flushMicrotasks()
      assert.equal(storeBurst.seq, finalBurstSeq)
      assert.equal(storeBurst.error, '')
    } finally {
      disconnectBurst()
    }

    // (3) Initial bootstrap() failure in an idle company with 0 stream events also auto-recovers via backoff.
    let bootFail = true
    const mockBoot = createMockApi(async () => {
      if (bootFail) throw new Error('boot-ipc-down')
      return makeSnapshot(3)
    })
    const storeBoot = new IIParkStore('personal')
    const disconnectBoot = storeBoot.connect(mockBoot.api)
    try {
      await flushMicrotasks()
      assert.equal(storeBoot.ready, false)
      assert.match(storeBoot.error, /boot-ipc-down/)

      bootFail = false
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS)
      await flushMicrotasks()
      assert.equal(storeBoot.ready, true)
      assert.equal(storeBoot.seq, 3)
      assert.equal(storeBoot.error, '')
    } finally {
      disconnectBoot()
    }
  })

  it('preserves secretary unread badge tracking across transient resync failures', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
    const flushMicrotasks = async () => {
      await new Promise((resolve) => setImmediate(resolve))
    }
    const thread = {
      id: 'sec-thread-1',
      title: 'Chief of Staff',
      isEmpty: false,
      pending: false,
      openCards: 0,
      updatedAt: '2026-12-29T00:00:00Z',
      lastText: 'Done'
    }
    let shouldFail = false
    let snapshotSeq = 10
    const mock = createMockApi(async () => {
      if (shouldFail) throw new Error('ipc-blip')
      return { ...makeSnapshot(snapshotSeq), threads: [thread] } as unknown as CompanyRuntimeSnapshot
    })
    const store = new IIParkStore('personal')
    const disconnect = store.connect(mock.api)
    try {
      await flushMicrotasks()
      assert.equal(store.seq, 10)
      assert.equal(store.secretaryReplies.size, 0)

      // Transient resync outage while a gap secretary reply arrives.
      shouldFail = true
      snapshotSeq = 12
      mock.emit({
        type: 'secretary',
        spaceKey: 'personal',
        seq: 12,
        thread,
        message: { id: 'msg-reply-1', role: 'secretary', at: '2026-12-29T00:00:01Z', text: 'Ready' }
      } as unknown as CompanyStreamEvent)
      await flushMicrotasks()
      assert.equal(store.seq, 10)
      assert.match(store.error, /ipc-blip/)

      // IPC recovers; backoff retry runs with zero new events and preserves the unread badge.
      shouldFail = false
      t.mock.timers.tick(RESYNC_BACKOFF_BASE_MS)
      await flushMicrotasks()
      assert.equal(store.seq, 12)
      assert.equal(store.error, '')
      assert.deepEqual(store.secretaryReplies.get(thread.id), { id: 'msg-reply-1', unread: true })
    } finally {
      disconnect()
    }
  })
})

describe('WorkspaceFiles & ResponsePreview security and MCP handshake (SEC-02, SEC-04)', () => {
  it('defaults workspace HTML files to source view while keeping Markdown previewable', () => {
    assert.equal(defaultPreviewSource({ document: '<html><script>for(;;){}</script></html>' }, undefined), true)
    assert.equal(defaultPreviewSource({ document: undefined }, undefined), false)
    assert.equal(defaultPreviewSource({ document: undefined }, 12), true)
    assert.equal(defaultPreviewSource(undefined, undefined), false)
  })

  it('escapes closing </style> tags defensively when building preview documents', () => {
    const escaped = sanitizeEmbeddedCss('body { color: red; }</style><script>alert(1)</script></STYLE>')
    assert.ok(!/<\/style/i.test(escaped))
    const doc = buildPreviewDocument('<p>ok</p>', 'a{}</style><svg>')
    assert.ok(doc.includes('Content-Security-Policy'))
    assert.ok(!doc.includes('a{}</style><svg>'))
    assert.ok(doc.includes('<\\/style><svg></style><p>ok</p>'))
  })

  it('preserves MCP Apps handshake across streaming tool updates and pushes new results', () => {
    type Tool = Extract<LocalMessageBlock, { type: 'tool_call' }>
    const sent: unknown[] = []
    let resized = 0
    const target = { postMessage: (msg: unknown) => sent.push(msg) }
    let currentTool: Tool = {
      type: 'tool_call',
      id: 'tool-1',
      name: 'chart',
      status: 'running',
      output: 'partial'
    } as Tool

    const bridge = createMcpPreviewHandshake({
      getTarget: () => target,
      getTool: () => currentTool,
      setHeight: (h) => { resized = h }
    })

    // Reject spoofed origin or mismatched source window.
    bridge.receive({ source: target as unknown as MessageEventSource, origin: 'https://evil.test', data: { jsonrpc: '2.0', id: 1, method: 'ui/initialize' } })
    bridge.receive({ source: {} as MessageEventSource, origin: 'null', data: { jsonrpc: '2.0', id: 1, method: 'ui/initialize' } })
    assert.equal(sent.length, 0)
    assert.equal(bridge.phase, 'idle')

    // Valid ui/initialize
    bridge.receive({ source: target as unknown as MessageEventSource, origin: 'null', data: { jsonrpc: '2.0', id: 1, method: 'ui/initialize' } })
    assert.equal(bridge.phase, 'initializing')
    assert.equal(sent.length, 1)

    // Streaming parent update replaces `tool` object reference BEFORE ui/notifications/initialized arrives.
    currentTool = {
      ...currentTool,
      status: 'completed',
      output: 'streamed-v1',
      structuredOutput: '{"rows":2}'
    }

    bridge.receive({ source: target as unknown as MessageEventSource, origin: 'null', data: { jsonrpc: '2.0', method: 'ui/notifications/initialized' } })
    assert.equal(bridge.phase, 'ready')
    assert.equal(sent.length, 3)
    const firstResult = sent[2] as { method: string; params: { content: Array<{ text: string }>; structuredContent: { rows: number }; isError: boolean } }
    assert.equal(firstResult.method, 'ui/notifications/tool-result')
    assert.equal(firstResult.params.content[0]?.text, 'streamed-v1')
    assert.deepEqual(firstResult.params.structuredContent, { rows: 2 })
    assert.equal(firstResult.params.isError, false)

    // Deduplicates identical payload.
    assert.equal(bridge.pushToolResult(), false)
    assert.equal(sent.length, 3)

    // Pushes subsequent live updates once ready.
    currentTool = { ...currentTool, status: 'failed', output: 'final-error' }
    assert.equal(bridge.pushToolResult(), true)
    assert.equal(sent.length, 4)
    const secondResult = sent[3] as { params: { content: Array<{ text: string }>; isError: boolean } }
    assert.equal(secondResult.params.content[0]?.text, 'final-error')
    assert.equal(secondResult.params.isError, true)

    // Clamps height to [80, 640].
    bridge.receive({ source: target as unknown as MessageEventSource, origin: 'null', data: { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 9999 } } })
    assert.equal(resized, 640)
    bridge.receive({ source: target as unknown as MessageEventSource, origin: 'null', data: { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 10 } } })
    assert.equal(resized, 80)
  })
})

describe('AgentText paragraph composition, TaskBrowser URL filter & CSP meta baseline (SEC-01, SEC-05, SEC-07)', () => {
  it('preserves sessionId visualization rendering when renderText is also provided', () => {
    const FakeViz = (props: { sessionId: string; path: string; title: string }) => createElement('div', props)
    const P = createParagraphRenderer({
      panel: false,
      sessionId: 'sess-42',
      renderText: (text) => `«${text}»`,
      renderVisualization: (props) => createElement(FakeViz, props)
    })

    const visual = P({ children: '\uE200visualize\uE202{"path":"report.html","title":"Sales"}\uE201' })
    assert.ok(isValidElement(visual))
    assert.equal(visual.type, FakeViz)
    assert.deepEqual(visual.props, { sessionId: 'sess-42', path: 'report.html', title: 'Sales' })

    const htmlLink = P({
      children: 'Open report',
      node: {
        type: 'element',
        tagName: 'p',
        properties: {},
        children: [{
          type: 'element',
          tagName: 'a',
          properties: { href: 'docs/demo.html' },
          children: [{ type: 'text', value: 'Demo' }]
        }]
      }
    })
    assert.ok(isValidElement(htmlLink))
    assert.equal(htmlLink.type, FakeViz)
    assert.deepEqual(htmlLink.props, { sessionId: 'sess-42', path: 'docs/demo.html', title: 'Demo' })

    const plain = P({ children: 'Hello @alice' })
    assert.ok(isValidElement(plain))
    assert.equal(plain.type, 'p')
    assert.deepEqual((plain.props as { children: unknown }).children, ['«Hello @alice»'])
  })

  it('restricts TaskBrowser address bar normalization to http/https schemes while accepting bare host:port', () => {
    assert.equal(normalizeBrowserUrl('example.com/docs'), 'https://example.com/docs')
    assert.equal(normalizeBrowserUrl('http://localhost:3000'), 'http://localhost:3000')
    assert.equal(normalizeBrowserUrl('https://iipark.work'), 'https://iipark.work')
    assert.equal(normalizeBrowserUrl('localhost:3000'), 'http://localhost:3000')
    assert.equal(normalizeBrowserUrl('localhost:3000/api?x=1#top'), 'http://localhost:3000/api?x=1#top')
    assert.equal(normalizeBrowserUrl('127.0.0.1:3000'), 'http://127.0.0.1:3000')
    assert.equal(normalizeBrowserUrl('[::1]:3000/health'), 'http://[::1]:3000/health')
    assert.equal(normalizeBrowserUrl('app.internal:8080/docs'), 'https://app.internal:8080/docs')
    assert.equal(normalizeBrowserUrl('example.com:8080/a'), 'https://example.com:8080/a')
    assert.equal(normalizeBrowserUrl('localhost:99999'), null)
    assert.equal(normalizeBrowserUrl('file:///etc/passwd'), null)
    assert.equal(normalizeBrowserUrl('javascript:alert(1)'), null)
    assert.equal(normalizeBrowserUrl('javascript:123'), null)
    assert.equal(normalizeBrowserUrl('data:text/html,<script>alert(1)</script>'), null)
    assert.equal(normalizeBrowserUrl('chrome://settings'), null)
    assert.equal(normalizeBrowserUrl('iipark-preview://abc/index.html'), null)
    assert.equal(normalizeBrowserUrl('//evil.com/path'), null)
    assert.equal(normalizeBrowserUrl('   '), null)
  })

  it('defines layout constraints for .surface-error-fallback inline crash cards', () => {
    const css = readFileSync(path.resolve(__dirname, '../src/renderer/styles/iipark.css'), 'utf8')
    assert.match(css, /\.surface-error-fallback\s*\{[^}]*min-width:\s*0/)
    assert.match(css, /main\s*>\s*\.surface-error-fallback\s*\{/)
    assert.match(css, /\.surface-error-fallback\s*>\s*\.iipark-dialog\s*\{[^}]*max-width:\s*440px/)
  })

  it('declares a hardened CSP meta baseline in Community index.html', () => {
    const html = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8')
    assert.match(html, /http-equiv="Content-Security-Policy"/)
    assert.match(html, /default-src 'none'/)
    assert.match(html, /script-src[^"]*'wasm-unsafe-eval'/)
    assert.match(html, /script-src[^"]*iipark-preview:/)
    assert.match(html, /object-src 'none'/)
    assert.match(html, /frame-src 'none'/)
    assert.match(html, /form-action 'none'/)
  })
})
