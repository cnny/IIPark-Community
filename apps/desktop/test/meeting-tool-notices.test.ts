import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test, type TestContext } from 'node:test'
import { SUPPORTED_LOCALE_CODES as locales, redactSecretsInText } from '@iipark/protocol'
import { AcpAgentAdapter, friendlyAgyToolTitle } from '../src/main/agents/agy-adapter.js'
import { CodexAppServerAdapter, formatCodexCollabToolTitle } from '../src/main/agents/codex-adapter.js'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import type { AgentSendTurnParams } from '../src/main/agents/types.js'
import { toolHeading, uiFailure } from '../src/main/ui-error.js'
import { MeetingService } from '../src/main/company/meeting.js'
import { CompanyRuntimeProjectionBase } from '../src/main/company/projection-base.js'
import { CompanyServiceBase } from '../src/main/company/service-base.js'
import { MAIN_MESSAGES, getMainLocale, setMainLocale, tMain } from '../src/main/i18n.js'
import type { Meeting, MeetingMessage, TaskSummary } from '../src/shared/company.js'
import { displayMainMessage, displayMeetingLastText, displayMeetingNotice, displayToolTitle,
  mainNoticeText, type ToolTitleNotice } from '../src/shared/main-display.js'
import { legacyToolTitles } from '../src/shared/messages/main.js'
import { approvalDescription, approvalLabel, approvalSummary, approvalTitle, audienceTopic } from '../src/renderer/state/taskDetail.js'
import { IIParkStore } from '../src/renderer/state/store.js'
import type { AgentStreamEvent, LocalMessageBlock, LocalSession } from '../src/shared/types.js'

const opaque = '王 $& {{value}} عربي'
const excerpt = (text: string) => {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 120 ? clean.slice(0, 119) + '…' : clean
}

test('shared title templates and account errors are identical to tMain for all 26 locales', () => {
  assert.equal(Object.keys(legacyToolTitles).length, 38)
  for (const locale of locales) {
    for (const key of Object.keys(legacyToolTitles) as (keyof typeof legacyToolTitles)[]) {
      assert.ok(legacyToolTitles[key][locale].trim())
      assert.equal(legacyToolTitles[key][locale], MAIN_MESSAGES[locale][key])
    }
    assert.equal(mainNoticeText(locale, 'accountMissing'), tMain('accounts.error.notFound', undefined, locale))
    assert.equal(mainNoticeText(locale, 'loginMissing'), tMain('accounts.error.noPendingLogin', undefined, locale))
    assert.equal(mainNoticeText(locale, 'loginDifferent'), tMain('accounts.error.different', undefined, locale))
  }
})

test('actual meeting summaries capture system provenance before clipping, never infer from lastText', () => {
  const summary = (msg?: MeetingMessage) => structuredClone(MeetingService.prototype.summarize({
    id: 'test', participantIds: [], activeSpeakerIds: [], queuedSpeakerIds: [], projectIds: [],
    messages: msg ? [msg] : []
  } as unknown as Meeting))
  const system = (text: string) => ({ senderId: 'system', senderRole: 'system', text }) as MeetingMessage
  assert.equal(summary().lastText, '')
  for (const msg of [system('Meeting concluded (17 action item(s)).'), system('邀请了 ' + opaque + ' 加入讨论'),
    system('已自动讨论 9 轮并暂停，点击「继续讨论」或直接发言继续。'),
    system('Invited ' + opaque + '；Removed example'),
    system('A could not respond. Meeting paused. ' + opaque + ' Then resume the discussion.'),
    { ...system('Previous meeting summary\n' + opaque), previousConclusion: true as const }]) {
    const original = structuredClone(msg)
    const row = summary(msg)
    assert.equal(row.lastText, excerpt(msg.text))
    assert.ok(row.lastNotice)
    for (const locale of locales) {
      assert.equal(displayMeetingLastText(locale, row), excerpt(displayMeetingNotice(locale, msg)))
      assert.equal(displayMeetingLastText(locale, { lastText: row.lastText }), row.lastText)
    }
    assert.deepEqual(msg, original)
    for (const other of [{ ...msg, senderId: 'user' }, { ...msg, senderRole: 'user' }, system('Unknown ' + opaque)]) {
      const raw = summary(other as MeetingMessage)
      assert.ok(!Object.hasOwn(raw, 'lastNotice'))
      assert.equal(displayMeetingLastText('ja', raw), excerpt(other.text))
    }
  }
  const previous = { ...system('上轮会议结论\n' + '内容 '.repeat(60) + 'HIDDEN'), previousConclusion: true as const }
  const row = summary(previous)
  assert.ok(row.lastNotice)
  assert.equal(row.lastText, excerpt(previous.text))
  assert.ok(!JSON.stringify(row).includes('HIDDEN'))
  for (const locale of locales) assert.ok(displayMeetingLastText(locale, row).length <= 120)
})

function fixture(t: TestContext) {
  const before = getMainLocale()
  setMainLocale('zh-CN')
  t.after(() => { setMainLocale(before) })
  const blocks: LocalMessageBlock[] = []
  const chat = { id: 'chat', agentType: 'codex', queuedMessages: [],
    messages: [{ id: 'reply', role: 'assistant', text: '', blocks }] } as unknown as LocalSession
  const noop = () => {}
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    sessions: new Map([[chat.id, chat]]), turnControllers: new Map(), dispatchingQueue: new Map(),
    pausedQueues: new Set(), scheduleSave: noop, emitEvent: noop, mirrorChildSessionToParent: noop
  })
  const projection = new CompanyRuntimeProjectionBase({ spaceKey: 'personal', emit: noop })
  projection['sessionOwners'].set('chat', { botId: 'bot', taskId: 'task' })
  projection['tasks'].set('task', { taskId: 'task', state: 'running', mounts: [] } as unknown as TaskSummary)
  function onEvent(event: AgentStreamEvent) {
    if (event.type !== 'tool_call_started' && event.type !== 'tool_call_completed' && event.type !== 'image_generation') return
    engine['applyAndForwardEvent'](chat, event)
    projection.onAgentEvent(event)
  }
  const turn = { threadId: 'root', turnId: 'turn', messageId: 'reply', callbacks: { onEvent },
    startedTools: new Map(), startedToolItems: new Set() }
  const rt = { threadId: 'root', sessionId: 'chat', activeTurn: turn, onEvent,
    subagentThreads: new Map(), subagents: new Map(), abandonedForkIds: new Set(), subagentAliases: new Map(), acpSessionId: 'root' }
  const codex: CodexAppServerAdapter = Object.create(CodexAppServerAdapter.prototype)
  const acp: AcpAgentAdapter = Object.assign(Object.create(AcpAgentAdapter.prototype), { kind: 'antigravity' })
  const call = (id: string, item: Record<string, unknown>) =>
    codex['handleToolItem'](rt as never, turn as never, item, id, false)
  const tool = (id: string) => {
    const block = structuredClone(blocks.find(b => b.id === id))
    assert.ok(block?.type === 'tool_call')
    return block
  }
  return { blocks, rt, turn, codex, acp, projection, call, tool, chat, engine }
}

test('Codex webSearch emits a typed title notice that survives the session snapshot', t => {
  const { call, tool, turn } = fixture(t)
  const events = t.mock.method(turn.callbacks, 'onEvent')
  call('web', { type: 'webSearch', query: 'IIPark' })
  const event = events.mock.calls[0]!.arguments[0]
  assert.ok(event.type === 'tool_call_started')
  const expected: ToolTitleNotice = {
    source: 'zh-CN', parts: [{ template: 'adapter.tool.webSearch', detail: 'IIPark' }]
  }
  assert.deepEqual(event.titleNotice, expected)
  const block = tool('web')
  assert.equal(block.title, '网页搜索：IIPark')
  assert.equal(block.input, 'IIPark')
  assert.deepEqual(block.titleNotice, event.titleNotice)
  assert.equal(displayToolTitle('en', block), 'Web search: IIPark')
  for (const locale of locales) {
    assert.equal(displayToolTitle(locale, block), tMain('adapter.tool.webSearch', { detail: 'IIPark' }, locale))
    assert.equal(displayToolTitle(locale, { title: block.title }), block.title)
  }
  assert.equal(displayToolTitle('zh-CN', block), block.title)
})

test('Codex collaboration, tool and task projections keep raw values and relocalize the original event', t => {
  const { codex, rt, turn, call, tool, projection } = fixture(t)
  const names = [opaque, 'two', 'three', 'four', 'five']
  codex['handleCollabOrSubagentActivityItem'](rt as never, turn as never, {
    id: 'wait', type: 'collabAgentToolCall', tool: 'wait',
    agentsStates: Object.fromEntries(names.map((name, i) => ['agent' + i, { name }]))
  }, null, 'completed')
  const collab = tool('wait')
  assert.ok(collab.titleNotice)
  call('command', { type: 'commandExecution', command: opaque })
  const command = tool('command')
  assert.equal(command.input, opaque)
  const task = projection.getTasks()[0]!
  const live = projection.getLiveEvents('task').at(-1)!
  assert.ok(task.labelNotice && live.titleNotice)
  for (const locale of locales) {
    setMainLocale(locale)
    const expected = tMain('adapter.tool.runCommand', { detail: opaque })
    assert.equal(displayToolTitle(locale, command), expected)
    assert.equal(displayToolTitle(locale, collab), formatCodexCollabToolTitle('wait', names))
    assert.equal(displayToolTitle(locale, live), expected)
    assert.equal(displayToolTitle(locale, { title: task.label, titleNotice: task.labelNotice }),
      expected.length > 40 ? expected.slice(0, 39) + '…' : expected)
    assert.equal(displayToolTitle(locale, { ...collab, title: opaque }), opaque)
  }
  call('long', { type: 'commandExecution', command: 'z'.repeat(50) + 'HIDDEN' })
  assert.ok(!JSON.stringify(projection.getTasks()).includes('HIDDEN'))
  call('custom', { type: 'dynamicToolCall', tool: collab.title })
  assert.equal(tool('custom').titleNotice, undefined)
  assert.equal(projection.getTasks()[0]!.labelNotice, undefined)
  assert.equal(displayToolTitle('de', tool('custom')), collab.title)
})

test('ACP tool events distinguish a generated title from an opaque provider title', t => {
  const { acp, rt, tool } = fixture(t)
  for (const [id, title, kind, rawInput] of [
    ['read', 'read', 'read', { path: opaque }],
    ['browser', 'iipark_browser.browser_click', 'other', { ref: opaque }],
    ['custom', opaque, 'other', {}]
  ] as const) {
    setMainLocale('zh-CN')
    acp['handleNotification'](rt as never, { method: 'session/update', params: { sessionId: 'root',
      update: { sessionUpdate: 'tool_call', toolCallId: id, title, kind, rawInput, status: 'in_progress' }
    } } as never)
    const block = tool(id)
    assert.equal(!!block.titleNotice, id !== 'custom')
    for (const locale of locales) {
      setMainLocale(locale)
      assert.equal(displayToolTitle(locale, block), friendlyAgyToolTitle(title, kind, rawInput))
    }
  }
})

test('Codex usage limit and Cursor missing media retain source, replacement removes stale error', t => {
  const { blocks, rt, turn, codex, acp } = fixture(t)
  const image = (failure?: string) => codex['handleImageItem'](rt as never, turn as never, {
    type: 'imageGeneration', id: 'image', status: failure ? 'failed' : 'completed', revisedPrompt: opaque,
    ...(failure && { failure: { type: failure } })
  } as never, false)
  image('usageLimitExceeded')
  acp['cursorReceipt'](rt as never, 'cursor/generate_image', { description: opaque })
  assert.equal(blocks.length, 2)
  for (const [i, key] of (['imageLimit', 'imageMissing'] as const).entries()) {
    const block = structuredClone(blocks[i])
    assert.ok(block?.type === 'generated_image' && block.errorNotice)
    assert.equal(block.error, mainNoticeText('zh-CN', key))
    assert.equal(block.description, opaque)
    for (const locale of locales) assert.equal(displayMainMessage(locale, block.errorNotice), mainNoticeText(locale, key))
  }
  for (const failure of ['external', undefined]) {
    image(failure)
    const next = blocks[0]
    assert.ok(next?.type === 'generated_image')
    assert.equal(next.error, undefined)
    assert.equal(next.errorNotice, undefined)
    assert.equal(next.status, failure ? 'failed' : 'completed')
  }
})

test('office reply snapshots preserve only public image errors and mark generated labels, not external content', async t => {
  const root = await mkdtemp(fileURLToPath(new URL('./.office-notices-', import.meta.url)))
  t.after(() => rm(root, { recursive: true, force: true }))
  const before = getMainLocale()
  t.after(() => { setMainLocale(before) })
  setMainLocale('en')
  const reply = '![unchanged](https://example.invalid/image.png)'
  const adapter = {
    async sendTurn({ sessionId, messageId, callbacks }: AgentSendTurnParams) {
      const ids = { sessionId, messageId }
      callbacks.onExternalThreadId('mock')
      callbacks.onEvent({ type: 'text_delta', ...ids, blockId: 'body', delta: reply, resources: [
        { title: '图片', uri: 'https://example.invalid/document', kind: 'source' },
        { title: 'provider label', uri: 'https://example.invalid/other.jpg', mimeType: 'image/jpeg' }
      ] })
      for (const id of ['imageLimit', 'imageMissing', 'external', 'stale'] as const) {
        const failure = uiFailure(id === 'imageMissing' ? id : 'imageLimit')
        callbacks.onEvent({ type: 'image_generation', ...ids, block: {
          type: 'generated_image', id, status: 'failed', description: 'private description',
          error: id === 'stale' ? 'unrelated' : failure.error,
          ...(id !== 'external' && { errorNotice: failure.mainNotice })
        } })
      }
      callbacks.onEvent({ type: 'media_received', ...ids, block: {
        type: 'media', id: 'media', mimeType: 'audio/ogg', path: 'opaque-local-path'
      } })
      callbacks.onEvent({ type: 'turn_completed', ...ids })
    },
    closeSession: async () => {}
  }
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    init: async () => {}, getSettings: () => ({ defaultAgentType: 'codex', defaultModelByAgent: {} }),
    adapters: new Map([['codex', adapter]]), utilityQueues: new Map(), utilityIdleTimers: new Map(),
    employeeAgentError: () => null, canUseSpace: () => true, accountId: () => null, requireActive() {},
    spaceManager: { ensureSpaceDirs: async () => ({ scratchDir: root, attachmentsDir: root }) },
    validateReferences() {}, resolveSpaceIsolation: () => ({}), touchUtilityIdleEviction() {},
    resolveResponseFile: async () => { throw new Error('private system error') }
  })
  const result = await engine.runFastUtilityTurn({
    prompt: 'fixture', spaceKey: 'personal', review: {
      reasoningEffort: null, signal: new AbortController().signal, meetingImages: 'reply',
      office: { sessionKey: 'fixture', resumePrompt: '' }
    }
  })
  assert.ok(result.ok && result.response, result.error)
  assert.equal(result.text, reply)
  const { blocks } = structuredClone(result.response)
  assert.doesNotMatch(JSON.stringify(blocks), /private description|opaque-local-path|private system error/)
  for (const key of ['imageLimit', 'imageMissing'] as const) {
    const image = blocks.find(block => block.id === key)
    assert.ok(image?.type === 'generated_image' && image.errorNotice)
    assert.equal(image.error, mainNoticeText('en', key))
    for (const locale of locales) assert.equal(displayMainMessage(locale, image.errorNotice), mainNoticeText(locale, key))
  }
  for (const id of ['external', 'stale']) {
    assert.deepEqual(blocks.find(block => block.id === id), { type: 'generated_image', id, status: 'failed' })
  }
  const failed = blocks.find(block => block.id === 'media')
  assert.ok(failed?.type === 'text' && failed.errorNotice)
  assert.equal(failed.text, 'Media preview unavailable.')
  const refs = blocks.find(block => block.type === 'text' && block.resources)
  assert.ok(refs?.type === 'text' && refs.resources)
  assert.equal(refs.resources.length, 3)
  for (const ref of refs.resources) {
    assert.equal(ref.title, '图片')
    if (ref.kind === 'source') assert.ok(!Object.hasOwn(ref, 'titleNotice'))
    else {
      assert.ok(ref.titleNotice)
      for (const locale of locales) assert.equal(displayMainMessage(locale, ref.titleNotice), mainNoticeText(locale, 'responseImage'))
    }
  }
  for (const locale of locales) assert.equal(displayMainMessage(locale, failed.errorNotice), mainNoticeText(locale, 'mediaPreview'))
})

test('Codex trace snapshots from both read paths agree with live tools and image errors', async t => {
  const { codex, call, tool } = fixture(t)
  const items = [
    { id: 'shell', type: 'commandExecution', command: opaque, aggregatedOutput: opaque },
    { id: 'external', type: 'dynamicToolCall', tool: opaque },
    { id: 'limit', type: 'imageGeneration', status: 'failed', failure: { type: 'usageLimitExceeded' } },
    { id: 'other', type: 'imageGeneration', status: 'failed', failure: { type: 'unknown' } }
  ]
  call('shell', items[0]!)
  const live = tool('shell')
  for (const paged of [false, true]) {
    const client = {
      isAlive: true,
      request: async (method: string) => method === 'thread/read'
        ? { thread: { turns: paged ? [] : [{ items }] } }
        : { data: items.map(item => ({ item })) }
    }
    Object.assign(codex, { ownsRuntime: () => true, runtimes: new Map([['chat', { client }]]) })
    const blocks = structuredClone(await codex.readSubagentTrace('chat', 'mock'))
    assert.ok(blocks)
    const [shell, external, limit, other] = blocks
    assert.ok(shell?.type === 'tool_call' && shell.titleNotice)
    assert.equal(shell.input, opaque)
    assert.equal(shell.output, opaque)
    assert.ok(external?.type === 'tool_call' && !external.titleNotice)
    assert.ok(limit?.type === 'generated_image' && limit.errorNotice)
    assert.ok(other?.type === 'generated_image' && !other.errorNotice)
    for (const locale of locales) {
      assert.equal(displayToolTitle(locale, shell), displayToolTitle(locale, live))
      assert.equal(displayToolTitle(locale, external), opaque)
      assert.equal(displayMainMessage(locale, limit.errorNotice), mainNoticeText(locale, 'imageLimit'))
    }
  }
})

function taskFixture(t: TestContext) {
  const before = getMainLocale()
  setMainLocale('en')
  const sent: TaskSummary[] = []
  const projection = new CompanyRuntimeProjectionBase({
    spaceKey: 'personal', emit: event => {
      if (event.type === 'tasks') sent.push(...structuredClone(event.tasks))
    }
  })
  t.after(() => { projection.dispose(); setMainLocale(before) })
  const chat = { id: 'chat', employeeChatBotId: 'bot', spaceKey: 'personal', status: 'running',
    title: 'Original', queuedMessages: [], messages: [], updatedAt: '2026-01-01T00:00:00Z' } as unknown as LocalSession
  const sync = () => projection.syncBotSessions([chat], [chat.employeeChatBotId!])
  const task = () => projection.getTasks()[0]!
  const ids = { sessionId: chat.id, messageId: 'reply', blockId: 'one' }
  const hook = { ...ids, type: 'tool_call_started', name: 'hookPrompt', ...toolHeading({ label: 'hook' }) } as const
  sync()
  return { projection, chat, sync, task, ids, hook, sent }
}

test('HUD sends only intact tool labels, with independent event, snapshot and read copies', t => {
  const { projection, sync, task, hook, sent } = taskFixture(t)
  const event = { ...hook, name: 'webSearch', input: 'never send this input',
    ...toolHeading({ template: 'adapter.tool.webSearch', detail: opaque }) }
  const original = structuredClone(event)
  projection.onAgentEvent(event)
  const immediate = task()
  assert.ok(immediate.labelNotice)
  assert.equal(immediate.label, event.title)
  assert.equal(immediate.labelNotice.limit, 40)
  assert.deepEqual(sent.at(-1)?.labelNotice, immediate.labelNotice)
  assert.ok(!JSON.stringify(immediate).includes(event.input))
  assert.deepEqual(event, original)
  event.titleNotice!.parts.length = 0
  task().labelNotice!.parts.length = 0
  projection.getLiveEvents('chat')[0]!.titleNotice!.parts.length = 0
  sync()
  assert.deepEqual(task().labelNotice, immediate.labelNotice)
  for (const locale of locales) {
    const label = tMain('adapter.tool.webSearch', { detail: opaque }, locale)
    assert.equal(displayToolTitle(locale, { title: immediate.label, titleNotice: immediate.labelNotice }),
      label.length > 40 ? label.slice(0, 39) + '…' : label)
  }
  const edge = toolHeading({ template: 'adapter.tool.webSearch', detail: 'x'.repeat(28) })
  assert.equal(edge.title.length, 40)
  projection.onAgentEvent({ ...hook, ...edge, name: 'webSearch' })
  assert.ok(task().labelNotice)
})

test('HUD rejects changed, redacted, truncated, malformed and unmarked same-text titles', t => {
  const { projection, sync, task, hook } = taskFixture(t)
  const search = (detail: string) => toolHeading({ template: 'adapter.tool.webSearch', detail })
  const hidden = 'NOT_FOR_DISPLAY'
  const badPart = { label: 'hook' as const, payload: hidden }
  const cases = [
    { title: hook.title, titleNotice: undefined },
    { title: 'Other title', titleNotice: hook.titleNotice },
    search('two   words'), search('a\nb'), search('Bearer fictional0123456789012345'),
    search('x'.repeat(29)), search('x'.repeat(85) + hidden),
    toolHeading({ template: 'codex.cmd.review.desc', detail: hidden }),
    toolHeading({ label: 'hook', value: hidden }), toolHeading(badPart),
    { title: hook.title, titleNotice: { source: 'en', parts: [hook.title] } },
    { title: hook.title, titleNotice: { ...hook.titleNotice, extra: hidden } }
  ]
  for (const heading of cases) {
    projection.onAgentEvent(hook)
    assert.ok(task().labelNotice)
    const event = { ...hook, ...heading } as AgentStreamEvent
    const original = structuredClone(event)
    projection.onAgentEvent(event)
    const row = task()
    assert.ok(!Object.hasOwn(row, 'labelNotice'), heading.title)
    assert.ok(!JSON.stringify(row).includes(hidden))
    if (heading.title.includes('Bearer')) assert.match(row.label, /REDACTED/)
    if (heading.title.length > 40 && !heading.title.includes('Bearer')) {
      assert.equal(row.label, heading.title.slice(0, 39) + '…')
    }
    sync()
    assert.equal(task().label, row.label)
    assert.ok(!Object.hasOwn(task(), 'labelNotice'))
    assert.deepEqual(event, original)
    assert.ok(!JSON.stringify(projection.getLiveEvents('chat')).includes(hidden))
  }
})

test('HUD retires the matching tool only and never revives a marker on sync or task reuse', t => {
  const { projection, chat, task, hook, ids, sync, sent } = taskFixture(t)
  const complete = { ...ids, type: 'tool_call_completed', status: 'completed' } as const
  projection.onAgentEvent(hook)
  projection.onAgentEvent({ ...hook, blockId: 'two' })
  projection.onAgentEvent(complete)
  projection.onAgentEvent({ ...complete, blockId: 'two', messageId: 'older' })
  projection.onAgentEvent({ ...complete, blockId: 'two', subagentId: 'other' })
  assert.ok(task().labelNotice)
  projection.onAgentEvent({ ...complete, blockId: 'two' })
  assert.ok(!task().labelNotice && !sent.at(-1)?.labelNotice)
  sync()
  assert.ok(!task().labelNotice)
  const cleared = () => {
    assert.ok(!Object.hasOwn(task(), 'labelNotice'))
    assert.ok(!Object.hasOwn(sent.at(-1)!, 'labelNotice'))
    sync()
    assert.ok(!Object.hasOwn(task(), 'labelNotice'))
  }
  for (const event of [
    { ...ids, type: 'text_delta', delta: hook.title },
    { ...ids, type: 'file_changed', change: { kind: 'modified', path: 'file', source: 'agent', updatedAt: chat.updatedAt } },
    { ...ids, type: 'turn_started', turnId: 'next' },
    { ...ids, type: 'turn_completed' },
    { ...ids, type: 'turn_failed', error: hook.title }
  ] as const) {
    projection.onAgentEvent(hook)
    assert.ok(task().labelNotice)
    projection.onAgentEvent(event)
    cleared()
  }
  projection.onAgentEvent({ ...hook, subagentId: 'worker' })
  projection.onAgentEvent({ ...ids, type: 'subagent_updated', agent: { id: 'worker', status: 'completed' } })
  cleared()
  projection.onAgentEvent(hook)
  projection.onEmployeeActivity('bot', 'chat', null)
  cleared()
  projection.onAgentEvent(hook)
  chat.status = 'error'
  sync()
  chat.status = 'running'
  cleared()
  projection.onAgentEvent(hook)
  chat.employeeChatBotId = 'different-bot'
  sync()
  cleared()
  projection.onAgentEvent(hook)
  projection.syncBotSessions([], [])
  assert.deepEqual(projection.getTasks(), [])
  sync()
  cleared()
})

test('session refresh invalidates stale HUD tool identity without relabeling stored records', t => {
  const { projection, chat, task, sync, hook } = taskFixture(t)
  for (const change of ['completed', 'new reply', 'empty', 'replaced', 'same text without marker', 'extra field']) {
    const block = {
      type: 'tool_call' as const, id: hook.blockId, name: hook.name, title: hook.title,
      titleNotice: hook.titleNotice, status: 'running' as const
    }
    const reply = { id: hook.messageId, role: 'assistant' as const, blocks: [block],
      text: hook.title, createdAt: chat.updatedAt }
    chat.messages = [reply]
    projection.onAgentEvent(hook)
    sync()
    assert.ok(task().labelNotice)
    switch (change) {
      case 'completed': chat.messages[0]!.blocks = [{ ...block, status: 'completed' }]; break
      case 'new reply': chat.messages = [{ ...reply, id: 'next' }]; break
      case 'empty': chat.messages = []; break
      case 'replaced': chat.messages[0]!.blocks = [{ ...block, id: 'next' }]; break
      case 'same text without marker': chat.messages[0]!.blocks = [{ ...block, titleNotice: undefined }]; break
      case 'extra field': chat.messages[0]!.blocks = [{ ...block, titleNotice: { ...block.titleNotice!, limit: 80 } }]; break
    }
    const original = structuredClone(chat)
    sync()
    assert.ok(!Object.hasOwn(task(), 'labelNotice'), change)
    assert.deepEqual(chat, original)
    chat.messages = [{ ...reply, blocks: [block] }]
    sync()
    assert.ok(!Object.hasOwn(task(), 'labelNotice'), change)
  }
})

test('fixed Codex review previews use the full source and independently clip each target language', t => {
  const { call, tool, turn } = fixture(t)
  const { projection, task, chat, sync, sent } = taskFixture(t)
  const events = t.mock.method(turn.callbacks, 'onEvent')
  const template = 'codex.cmd.review.desc'
  const preview = (text: string, limit: number) => {
    const clean = text.replace(/\s+/g, ' ').trim()
    return clean.length > limit ? clean.slice(0, limit - 1) + '…' : clean
  }
  const review = 'PRIVATE REVIEW INPUT'
  for (const source of locales) {
    setMainLocale(source)
    const id = 'review-' + source
    call(id, { type: 'enteredReviewMode', review })
    const event = events.mock.calls.at(-1)!.arguments[0]
    assert.ok(event.type === 'tool_call_started')
    const full = tMain(template, undefined, source)
    assert.equal(event.title, full)
    const block = tool(id)
    assert.equal(block.input, review)
    chat.messages = [{ id: event.messageId, role: 'assistant', text: '', blocks: [block], createdAt: chat.updatedAt }]
    const original = structuredClone(chat)
    projection.onAgentEvent(event)
    const immediate = task()
    assert.equal(immediate.label, preview(full, 40))
    assert.deepEqual(immediate.labelNotice, { source, parts: [{ template }], limit: 40 })
    assert.deepEqual(sent.at(-1)?.labelNotice, immediate.labelNotice)
    assert.ok(!JSON.stringify(immediate).includes(review))
    sync()
    assert.deepEqual(task().labelNotice, immediate.labelNotice)
    const live = projection.getLiveEvents(chat.id).at(-1)!
    assert.equal(live.title, preview(full, 80))
    for (const target of locales) {
      const translated = tMain(template, undefined, target)
      assert.equal(displayToolTitle(target, { title: immediate.label, titleNotice: immediate.labelNotice }),
        preview(translated, 40), source + ' to ' + target)
      assert.equal(displayToolTitle(target, live), preview(translated, 80))
    }
    assert.deepEqual(chat, original)
    if (full.length > 80) {
      // Tampering beyond both cutoffs must invalidate even an identical preview.
      const altered = full.slice(0, -1) + '!'
      projection.onAgentEvent({ ...event, title: altered })
      assert.equal(task().label, immediate.label)
      assert.ok(!task().labelNotice)
      projection.onAgentEvent(event)
      block.title = altered
      sync()
      assert.ok(!task().labelNotice)
    }
    projection.onAgentEvent({ type: 'tool_call_completed', sessionId: event.sessionId,
      messageId: event.messageId, blockId: id, status: 'completed' })
    assert.ok(!task().labelNotice)
    sync()
    assert.ok(!task().labelNotice)
  }
})

test('cached previews cannot expand clipped, redacted or untrusted arguments in a new language', () => {
  const template = 'codex.cmd.review.desc'
  const full = tMain(template, undefined, 'en')
  const fixed = full.slice(0, 39) + '…'
  const detail = 'x'.repeat(29) + 'HIDDEN'
  const clipped = tMain('adapter.tool.webSearch', { detail }, 'en').slice(0, 39) + '…'
  const cases: [string, ToolTitleNotice][] = [
    [clipped, { source: 'en', limit: 40, parts: [{ template: 'adapter.tool.webSearch', detail }] }],
    ['Web search: [REDACTED]', { source: 'en', limit: 40,
      parts: [{ template: 'adapter.tool.webSearch', detail: 'Bearer fictional0123456789012345' }] }],
    [fixed, { source: 'en', limit: 40, parts: [{ template, detail: 'HIDDEN' }] }],
    [fixed, { source: 'en', limit: 40, parts: [{ template }, 'HIDDEN'] }],
    [fixed, { source: 'en', limit: 40, parts: [{ template }, ' · ', { label: 'hook' }] }],
    [fixed, { source: 'en', limit: 40, parts: [{ template: 'unknown' as typeof template }] }],
    [fixed, { source: 'en', limit: 40, parts: [{ template: 'adapter.tool.runCommandPlain' }] }],
    [fixed, { source: 'en', limit: 80, parts: [{ template }] }],
    [fixed, { source: 'it', limit: 40, parts: [{ template }] }],
    [fixed.slice(0, 38) + '!…', { source: 'en', limit: 40, parts: [{ template }] }]
  ]
  for (const [title, titleNotice] of cases) {
    for (const locale of locales) assert.equal(displayToolTitle(locale, { title, titleNotice }), title)
  }
})

// Exercise the live OfficeQueue input and the independent snapshot resync.
async function reception(t: TestContext, chat: LocalSession) {
  const store = new IIParkStore('personal')
  const projection = new CompanyRuntimeProjectionBase({
    spaceKey: store.spaceKey, emit: event => { assert.ok(store.accept(structuredClone(event))) }
  })
  t.after(() => projection.dispose())
  const service: CompanyServiceBase = Object.assign(Object.create(CompanyServiceBase.prototype), {
    projection, deps: { spaceKey: store.spaceKey }, ensureLoaded: async () => {}, nowMs: Date.now,
    refreshProjectsCache: async () => [], secretary: { listThreadSummaries: async () => [] },
    config: { ui: { soundEnabled: false } }, people: { getLayout: () => ({}) },
    buildRoster: () => [], buildSecretaryEntry: () => ({}), meetings: { listSummaries: () => [] },
    snapshotFields: () => ({}), recentSoul: []
  })
  const restore = async () => store.restore(structuredClone(await service.snapshot()))
  await restore()
  Object.assign(chat, { employeeChatBotId: 'bot', spaceKey: 'personal', title: 'Chat', updatedAt: new Date().toISOString() })
  chat.messages[0]!.createdAt = chat.updatedAt
  return async (saved: LocalSession) => {
    projection.syncBotSessions([saved], ['bot'])
    const live = store.hud!.queue
    assert.deepEqual(live, projection.getQueue())
    await restore()
    assert.deepEqual(store.hud!.queue, live)
    return live
  }
}

test('real approval and question events retain built-in labels in the saved blocks and reception references', async t => {
  const { rt, turn, codex, acp, chat, engine } = fixture(t)
  const sync = await reception(t, chat)
  const events: AgentStreamEvent[] = []
  let saved!: LocalSession
  Object.assign(engine, {
    saveSessionNow: async () => { saved = structuredClone(chat) },
    emitEvent: (event: AgentStreamEvent) => events.push(structuredClone(event))
  })
  turn.callbacks.onEvent = event => engine['applyAndForwardEvent'](chat, event)
  Object.assign(rt, { pendingApprovals: new Map(), pendingQuestions: new Map() })
  const ask = async (method: string, params: object, adapter: AcpAgentAdapter | CodexAppServerAdapter = codex) => {
    const count = events.length
    const request = { id: count + 1, method, params }
    const reply = adapter instanceof AcpAgentAdapter
      ? adapter['handleServerRequest'](rt as never, request as never)
      : adapter['handleServerRequest'](rt as never, request as never)
    await Promise.race([reply, Promise.resolve()])
    const evt = events[count]
    assert.ok(evt?.type === 'approval_requested' || evt?.type === 'ask_question_requested', method)
    const block = evt.type === 'approval_requested' ? evt.approval : evt.question
    assert.deepEqual(saved.messages[0]!.blocks.at(-1), block)
    const ref = (await sync(saved)).at(-1)!
    assert.deepEqual(ref.prompt, block)
    assert.equal(ref.titleNotice, block.titleNotice)
    assert.equal(ref.summaryNotice, block.summaryNotice)
    for (const locale of locales) {
      assert.equal(approvalTitle(ref, locale), approvalTitle(block, locale))
      assert.equal(audienceTopic(ref, locale), approvalSummary(block, locale) || approvalTitle(block, locale))
    }
    return block
  }
  const command = await ask('item/commandExecution/requestApproval', {})
  assert.deepEqual(command.options.map(o => o.optionId), ['allow_once', 'allow_always', 'deny'])
  const acpCard = await ask('session/request_permission', { toolCall: {} }, acp)
  const custom = await ask('session/request_permission', {
    toolCall: { title: acpCard.title, rawInput: { Path: tMain('adapter.approval.defaultSummary') } },
    options: [{ optionId: 'literal', kind: 'reject_once', name: tMain('adapter.approval.deny') }]
  }, acp)
  assert.ok(!custom.titleNotice && !custom.summaryNotice && !custom.options[0]?.labelNotice)
  const question = await ask('item/tool/requestUserInput', { questions: [{ options: [{}, {
    label: tMain('adapter.optionLabel', { index: 1 }), description: '推荐 · ' + opaque
  }] }] })
  assert.ok(!question.options[1]?.labelNotice)
  assert.ok(question.type === 'ask_question' && !question.options[1]?.descriptionNotice)
  assert.equal(approvalDescription(question.options[1]!, 'en'), '推荐 · ' + opaque)
  const raw = await ask('item/tool/requestUserInput', { questions: [{
    header: tMain('adapter.codex.confirmTitle'), question: tMain('adapter.codex.confirmPrompt')
  }] })
  assert.ok(!raw.titleNotice && !raw.summaryNotice)
  const url = 'https://example.invalid/approve'
  const form = await ask('mcpServer/elicitation/request', { mode: 'url', url })
  const permissions = await ask('item/permissions/requestApproval', { permissions: { network: true, fileSystem: { write: ['/safe'] } } })
  const same = await ask('item/fileChange/requestApproval', { reason: tMain('adapter.approval.defaultSummary') })
  assert.equal(same.summaryNotice, undefined)
  const literalCommand = 'printf "%s" "你好"'
  const run = await ask('item/commandExecution/requestApproval', { command: literalCommand })
  assert.ok(run.type === 'approval' && run.command === literalCommand && run.summary === literalCommand && !run.summaryNotice)
  const acpQuestion = await ask('session/request_permission', {
    toolCall: { toolCallId: 'interaction_fixture' }, options: [{ optionId: 'opaque' }]
  }, acp)
  codex['handleNotification'](rt as never, { method: 'item/completed', params: {
    threadId: 'root', turnId: 'turn', item: { type: 'agentMessage', id: 'async', delivery: 'async',
      questions: [{ title: opaque, options: [command.options[0]!.label] }] }
  } })
  const asyncQuestion = saved.messages[0]!.blocks.at(-1)
  assert.ok(asyncQuestion?.type === 'ask_question' && asyncQuestion.asyncItemId === 'async')
  assert.equal(asyncQuestion.question, opaque)
  assert.ok(!asyncQuestion.summaryNotice && !asyncQuestion.options[0]!.labelNotice)
  for (const locale of locales) {
    const show = (notice?: string) => { assert.ok(notice); return displayMainMessage(locale, notice) }
    assert.equal(show(command.titleNotice), tMain('adapter.codex.approveCommand', undefined, locale))
    assert.equal(show(acpCard.titleNotice), tMain('adapter.agy.approvalTitle', undefined, locale))
    for (const card of [command, acpCard]) {
      assert.equal(show(card.summaryNotice), tMain('adapter.approval.defaultSummary', undefined, locale))
      assert.deepEqual(card.options.map(o => show(o.labelNotice)), (['allowOnce', 'allowAlways', 'deny'] as const)
        .map(k => tMain(`adapter.approval.${k}`, undefined, locale)))
    }
    assert.equal(show(question.titleNotice), tMain('adapter.codex.confirmTitle', undefined, locale))
    assert.equal(approvalTitle(asyncQuestion, locale), tMain('adapter.codex.confirmTitle', undefined, locale))
    assert.equal(approvalLabel(asyncQuestion.options[0]!, locale), command.options[0]!.label)
    assert.equal(approvalTitle(acpQuestion, locale), tMain('adapter.agy.confirmTitle', undefined, locale))
    assert.equal(approvalSummary(acpQuestion, locale), tMain('adapter.agy.confirmTitle', undefined, locale))
    assert.equal(approvalLabel(acpQuestion.options[0]!, locale), tMain('adapter.optionLabel', { index: 1 }, locale))
    assert.equal(show(question.summaryNotice), tMain('adapter.codex.confirmPrompt', undefined, locale))
    assert.equal(show(question.options[0]!.labelNotice), tMain('adapter.optionLabel', { index: 1 }, locale))
    assert.equal(show(form.summaryNotice), tMain('adapter.approval.defaultSummary', undefined, locale) + '\n' + url)
    assert.equal(show(permissions.summaryNotice), mainNoticeText(locale, 'network') + ' · ' + mainNoticeText(locale, 'write') + ': /safe')
    assert.equal(show(same.titleNotice), tMain('adapter.codex.approveFileChange', undefined, locale))
  }
})

test('work item recommendations translate only the built-in prefix in the queue, never the tool payload', async t => {
  const { chat, engine } = fixture(t)
  const sync = await reception(t, chat)
  let saved!: LocalSession
  Object.assign(engine, {
    canControlChat: () => true, workWakeTimers: new Map(),
    saveSessionNow: async () => { saved = structuredClone(chat) }
  })
  chat.status = 'running'
  const call = (input: Record<string, unknown>) => engine.employeeItem(chat.id, input)
  const added = await call({ action: 'add', title: opaque, done_means: 'finish' })
  assert.ok('item_id' in added)
  const raw = opaque + ' Bearer fictional0123456789012345'
  const reason = redactSecretsInText(raw)
  assert.notEqual(reason, raw)
  const description = '推荐 · ' + reason
  const input = { item_id: added.item_id }
  const result = await call({ action: 'set', ...input, status: 'needs_you', note: opaque, asks: [{
    question: opaque, options: [opaque, opaque], recommended: 2, recommendation_reason: raw
  }] })
  assert.ok('asks' in result)
  assert.deepEqual(result.asks[0]!.options, [
    { optionId: '1', label: opaque }, { optionId: '2', label: opaque, recommended: true, description }
  ])
  for (const action of ['show', 'list']) {
    assert.doesNotMatch(JSON.stringify(await call({ action, ...input })), /Notice|IIPark_|fictional012345/)
  }
  const [item] = await sync(saved)
  assert.ok(item?.prompt?.type === 'ask_question')
  const choice = item.prompt.options[1]!
  assert.ok(choice.recommended && typeof choice.descriptionNotice === 'string')
  assert.equal(choice.description, description)
  assert.equal(choice.labelNotice, undefined)
  assert.equal(item.prompt.options[0]!.descriptionNotice, undefined)
  assert.equal(item.titleNotice ?? item.summaryNotice, undefined)
  assert.doesNotMatch(JSON.stringify(item), /fictional012345/)
  for (const locale of locales) {
    const expected = mainNoticeText(locale, 'recommendation', reason)
    assert.equal(displayMainMessage(locale, choice.descriptionNotice), expected)
    assert.equal(approvalDescription(choice, locale), expected)
    assert.equal(approvalLabel(choice, locale), opaque)
    assert.equal(audienceTopic(item, locale), opaque)
  }
  const legacy = structuredClone(saved)
  delete legacy.workItems![0]!.questions[0]!.options[1]!.descriptionNotice
  const old = (await sync(legacy))[0]!.prompt!
  assert.equal(approvalDescription(old.options[1]!, 'en'), description)
  assert.equal(approvalDescription(choice, 'en'), 'Recommended · ' + reason)
  assert.deepEqual(await sync({ ...saved, workItems: [] }), [])
})

test('ordinary ACP approval keeps external names verbatim and only retranslates unnamed options on the open card', async t => {
  const { rt, turn, acp, chat, engine } = fixture(t)
  setMainLocale('en')
  const sync = await reception(t, chat)
  const pendingApprovals = new Map()
  Object.assign(rt, { pendingApprovals, permissionMode: 'ask' })
  let saved!: LocalSession
  let emitted!: AgentStreamEvent
  Object.assign(engine, {
    saveSessionNow: async () => { saved = structuredClone(chat) },
    emitEvent: (event: AgentStreamEvent) => { emitted = structuredClone(event) }
  })
  turn.callbacks.onEvent = event => engine['applyAndForwardEvent'](chat, event)
  const kinds = ['allow_once', 'allow_always', 'reject_once', 'reject_always'] as const
  const keys = ['allowOnce', 'allowSession', 'deny', 'denyAlways'] as const
  const names = ['Yes', 'Allow always', 'No', 'reject_always', '  Approve  ', '拒绝', 'はい',
    uiFailure('allowOnce').mainNotice, ...locales.map(l => mainNoticeText(l, 'allowOnce'))]
  const options = [
    ...names.map((name, i) => ({ optionId: 'external-' + i, kind: kinds[i % 4]!, name })),
    ...kinds.map((kind, i) => ({ optionId: 'empty-' + i, kind, name: i % 2 ? ' \t ' : undefined }))
  ]
  const original = structuredClone(options)
  const reply = acp['handleServerRequest'](rt as never, {
    id: 1, method: 'session/request_permission', params: { toolCall: {}, options }
  } as never)
  await Promise.race([reply, Promise.resolve()])
  assert.equal(emitted.type, 'approval_requested')
  const card = emitted.approval
  assert.equal(card.status, 'pending')
  assert.deepEqual(pendingApprovals.get(card.approvalId).options, card.options)
  assert.deepEqual(saved.messages[0]!.blocks.at(-1), card)
  const entry = (await sync(saved)).at(-1)!
  assert.deepEqual(entry.prompt, card)
  assert.equal(entry.prompt?.type, 'approval')
  const open = entry.prompt.options
  assert.equal(open.length, options.length)
  for (const [i, item] of open.entries()) {
    assert.equal(item.optionId, options[i]!.optionId)
    assert.equal(item.kind, options[i]!.kind)
    assert.equal(item.label, names[i] ?? mainNoticeText('en', keys[i - names.length]!))
    assert.equal(Object.hasOwn(item, 'labelNotice'), i >= names.length)
  }
  for (const locale of ['ja', ...locales, 'en'] as const) {
    setMainLocale(locale)
    assert.deepEqual(open.map(o => approvalLabel(o, locale)), [...names, ...keys.map(k => mainNoticeText(locale, k))])
  }
  assert.deepEqual(options, original)
  assert.deepEqual(entry.prompt, card)
  assert.equal(pendingApprovals.size, 1)
})
