import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import { SUPPORTED_LOCALES, SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { scheduleRunLabels } from '../src/shared/local-schedules.js'
import { workMessages } from '../src/shared/messages/work.js'
import { captureMainMessage, displayMainMessage, displayToolTitle, mainErrorName, mainNoticeText, type ToolTitleNotice } from '../src/shared/main-display.js'
import type { CompactSessionResult, LocalSession, SendMessageResult } from '../src/shared/types.js'
import { buildTaskDetail } from '../src/main/company/task-detail.js'
import { readRobotTrace } from '../src/main/company/robot-trace.js'
import { liveError, noteTurnError, promptHeading, promptLabel, toolHeading, uiFailure, withNativeErrorNotice } from '../src/main/ui-error.js'
import { tMain } from '../src/main/i18n.js'
import { languageClient, getLanguage } from '../src/renderer/state/i18n.js'
import { actionError, errorText, ipcError, sessionErrorText } from '../src/renderer/state/useLocalizedError.js'
import { createTimeFormatter } from '../src/renderer/state/logic.js'
import {
  approvalDescription, approvalLabel, approvalSummary, approvalTitle, audienceTopic, ROBOT_STATE, STATE_TEXT
} from '../src/renderer/state/taskDetail.js'

const files = ['WorkTrace', 'TaskProgress', 'SessionModal', 'OfficeQueue', 'DeliveryButton', 'ApprovalForm']
const sources = files.map(file => readFileSync(new URL('../src/renderer/components/' + file + '.tsx', import.meta.url), 'utf8'))

test('every work label is referenced, registered and translated with the expected slots', () => {
  const all = Object.assign({}, ...catalogs)
  const used = new Set<string>()
  for (const [i, source] of sources.entries()) {
    const file = ts.createSourceFile(files[i] + '.tsx', source, ts.ScriptTarget.Latest, true)
    function checkCopy(node: ts.Node) {
      if (ts.isJsxText(node)) assert.doesNotMatch(node.text, /\p{L}/u, file.fileName)
      if (ts.isJsxAttribute(node) && ['aria-label', 'alt', 'title', 'placeholder', 'label'].includes(node.name.getText()) &&
          node.initializer && ts.isStringLiteral(node.initializer)) {
        assert.fail(file.fileName + ' · ' + node.getText())
      }
      ts.forEachChild(node, checkCopy)
    }
    checkCopy(file)
    assert.doesNotMatch(source, /[\p{Script=Han}]|ipcMessage\(|\b(?:err|e)\.message|\.toLocaleString\(\)/u)
    for (const [, key] of source.matchAll(/['"]([a-z]+\.\w+)['"]/g)) {
      assert.ok(Object.hasOwn(all, key), key)
      if (key.startsWith('work.')) used.add(key)
    }
  }
  assert.ok(catalogs.includes(workMessages))
  assert.deepEqual(used, new Set(Object.keys(workMessages)))
  assert.ok(SUPPORTED_LOCALES.length >= 26)
  const slots = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort()
  for (const [key, row] of Object.entries(workMessages)) {
    assert.deepEqual(Object.keys(row).sort(), [...SUPPORTED_LOCALE_CODES].sort())
    for (const { code, intlLocale } of SUPPORTED_LOCALES) {
      const n = (12345).toLocaleString(intlLocale)
      assert.ok(row[code]?.trim(), key + '/' + code)
      assert.deepEqual(slots(row[code]), slots(row.en), key + '/' + code)
      assert.equal(translate(code, key, { n }), row[code].replace('{{n}}', n))
    }
  }
  const signatures = SUPPORTED_LOCALE_CODES.map(code => JSON.stringify(Object.values(workMessages).map(row => row[code])))
  assert.equal(new Set(signatures).size, signatures.length)
})

test('all schedule run states use the selected locale without changing the protocol', () => {
  const keys = {
    running: 'main.running', finished: 'common.done', failed: 'common.failed',
    interrupted: 'common.interrupted', offline: 'main.skippedOffline', busy: 'main.skippedBusy',
    changed: 'main.skippedChanged', space: 'main.skippedSpace', missing: 'main.stoppedMissing'
  }
  for (const code of SUPPORTED_LOCALE_CODES) {
    assert.deepEqual(scheduleRunLabels(code), Object.fromEntries(Object.entries(keys).map(([state, key]) => [state, translate(code, key)])))
    for (const value of Object.values(scheduleRunLabels(code))) assert.ok(value.trim() && !/^(main|common)\./.test(value))
  }
  assert.deepEqual(scheduleRunLabels(true), scheduleRunLabels('zh-CN'))
  assert.deepEqual(scheduleRunLabels(false), scheduleRunLabels('en'))
})

test('task and worker projections preserve source text and retire live notices after retry', async () => {
  const value = '工作记录 {{value}} $& العربية'
  const failure = uiFailure('listRead', value)
  const createdAt = '2026-04-15T03:25:00Z'
  const session = (id: string): LocalSession => ({
    id, title: value, agentType: 'codex', projectId: null, pinned: false, workspacePath: null,
    externalThreadId: null, modelId: null, reasoningEffort: null, serviceTier: 'default',
    permissionMode: 'ask', approvalMode: 'ask', status: 'error', lastError: failure.error,
    planSteps: [], usage: null, draftText: '', queuedMessages: [], lastTurnDurationMs: null,
    changedFiles: [], createdAt, updatedAt: createdAt,
    messages: [{ id: 'input', role: 'user', text: failure.error, blocks: [], createdAt }]
  })
  const parent = session('chat')
  parent.employeeChatBotId = 'bot'
  const child = session('child')
  child.subagentMeta = { parentSessionId: 'chat', subagentId: 'agent', depth: 1, isolation: 'shared' }
  const branch = [parent, child]
  for (const record of branch) noteTurnError(record, failure)
  for (const source of [branch, branch.map(s => ({ ...s, ...liveError(s) }))]) {
    const detail = buildTaskDetail(source, [])
    const trace = await readRobotTrace(source, 's:agent')
    assert.equal(detail.statusNotice, failure.mainNotice)
    assert.equal(trace.errorNotice, failure.mainNotice)
    for (const code of SUPPORTED_LOCALE_CODES) {
      for (const notice of [detail.statusNotice, trace.errorNotice]) {
        const marker = captureMainMessage(notice)
        assert.ok(marker)
        assert.equal(displayMainMessage(code, marker), mainNoticeText(code, 'listRead', value))
      }
    }
    assert.equal(detail.goal, failure.error)
    assert.equal(trace.instruction, failure.error)
    assert.equal(detail.statusText, failure.error)
    assert.equal(trace.error, failure.error)
  }
  for (const record of branch) {
    noteTurnError(record)
    record.lastError = null
    record.status = 'idle'
  }
  assert.equal(buildTaskDetail(branch, []).statusNotice, undefined)
  const recovered = await readRobotTrace(branch, 's:agent')
  assert.equal(recovered.errorNotice, undefined)
  assert.equal(recovered.error, undefined)
  for (const raw of [failure.error, failure.mainNotice, value]) {
    for (const record of branch) {
      record.status = 'error'
      record.lastError = raw
    }
    const detail = buildTaskDetail(branch, [])
    const trace = await readRobotTrace(branch, 's:agent')
    assert.equal(detail.statusNotice, undefined)
    assert.equal(trace.errorNotice, undefined)
    assert.equal(detail.statusText, raw)
    assert.equal(trace.error, raw)
  }
  const long = uiFailure('listRead', value.repeat(20))
  parent.lastError = long.error
  noteTurnError(parent, long)
  const truncated = buildTaskDetail(branch, [])
  assert.equal(truncated.statusNotice, undefined)
  assert.ok(truncated.statusText.length < long.error.length)
  const mirror = withNativeErrorNotice({ id: 'native', error: failure.error }, failure.mainNotice)
  parent.messages.push({ id: 'turn', role: 'assistant', blocks: [], createdAt, subagents: [mirror] })
  assert.equal((await readRobotTrace(branch, 's:native')).errorNotice, failure.mainNotice)
  mirror.error = value
  const external = await readRobotTrace(branch, 's:native')
  assert.equal(external.errorNotice, undefined)
  assert.equal(external.error, value)

  // History is cloned across the trace boundary. Keep the original heading
  // and the arguments alongside its optional display metadata.
  const heading = toolHeading({ template: 'adapter.tool.webSearch', detail: value })
  const image = uiFailure('imageLimit')
  const { blocks } = await readRobotTrace(branch, 's:native', async () => [
    { type: 'tool_call', id: 'web', name: 'webSearch', kind: 'webSearch', status: 'completed',
      ...heading, input: value, output: image.mainNotice },
    { type: 'generated_image', id: 'image', status: 'failed', description: image.error,
      error: image.error, errorNotice: image.mainNotice }
  ])
  const [tool, media] = blocks
  assert.ok(tool?.type === 'tool_call' && media?.type === 'generated_image' && media.errorNotice)
  const snapshot = structuredClone(blocks)
  for (const code of SUPPORTED_LOCALE_CODES) {
    assert.equal(displayToolTitle(code, tool), tMain('adapter.tool.webSearch', { detail: value }, code))
    assert.equal(displayToolTitle(code, { title: heading.title }), heading.title)
    assert.equal(displayToolTitle(code, { ...tool, title: value }), value)
    assert.equal(displayMainMessage(code, media.errorNotice), mainNoticeText(code, 'imageLimit'))
  }
  assert.deepEqual(blocks, snapshot)
  assert.equal(tool.input, value)
  assert.equal(tool.output, image.mainNotice)
  assert.equal(media.description, image.error)
})

test('a fixed built-in task label keeps its preview limit and rejects mismatched text', () => {
  const template = 'codex.cmd.review.desc'
  const preview = (value: string) => value.length > 40 ? value.slice(0, 39) + '…' : value
  const title = preview(tMain(template, undefined, 'en'))
  const titleNotice: ToolTitleNotice = { source: 'en', parts: [{ template }], limit: 40 }
  assert.equal(title.length, 40)
  for (const code of SUPPORTED_LOCALE_CODES) {
    const expected = preview(tMain(template, undefined, code))
    assert.equal(displayToolTitle(code, { title, titleNotice }), expected)
    const other = title.slice(0, 38) + '!…'
    assert.equal(displayToolTitle(code, { title: other, titleNotice }), other)
  }
})

test('only marked approval copy changes, including compound headings and resolved question options', () => {
  const title = uiFailure('agyApprove')
  const body = uiFailure('approveSummary')
  const action = promptLabel('allowOnce')
  const path = '/fixture/工作记录 {{value}} $&'
  const compound = promptHeading(toolHeading({ label: 'approveSummary' }, ' ' + path))
  assert.ok(compound.titleNotice)
  const option = { ...action, description: body.error, descriptionNotice: body.mainNotice }
  const request = { title: title.error, titleNotice: title.mainNotice, summary: body.error, summaryNotice: body.mainNotice }
  const entry = { ...request, id: 'notice', kind: 'approval' as const, tone: 'red' as const, botIds: ['bot'], count: 1,
    since: '', updatedAt: '', prompt: { ...request, id: 'card', type: 'approval' as const, approvalId: 'same',
      status: 'approved' as const, options: [{ ...option, kind: 'allow_once' as const, optionId: 'opaque-id' }] } }
  const snapshot = structuredClone(entry)
  for (const code of SUPPORTED_LOCALE_CODES) {
    assert.equal(approvalTitle(entry, code), mainNoticeText(code, 'agyApprove'))
    assert.equal(approvalSummary(entry, code), mainNoticeText(code, 'approveSummary'))
    assert.equal(audienceTopic(entry, code), mainNoticeText(code, 'approveSummary'))
    assert.equal(approvalLabel(option, code), mainNoticeText(code, 'allowOnce'))
    assert.equal(approvalDescription(option, code), mainNoticeText(code, 'approveSummary'))
    assert.equal(approvalTitle(compound, code), mainNoticeText(code, 'approveSummary') + ' ' + path)
    assert.equal(approvalSummary({ question: path, summaryNotice: compound.titleNotice }, code),
      mainNoticeText(code, 'approveSummary') + ' ' + path)
    assert.equal(approvalSummary({ question: body.mainNotice }, code), body.mainNotice)
    assert.equal(approvalTitle({ title: path, titleNotice: compound.titleNotice + '!' }, code), path)
    assert.equal(approvalLabel({ label: action.label, labelNotice: 'IIPark_missing_enError: ignored' }, code), action.label)
    assert.equal(approvalDescription({ label: action.label, description: body.error }, code), body.error)
  }
  assert.deepEqual(entry, snapshot)
})

test('live states, dates, permission choices and marked failures follow repeated switches', async ctx => {
  let revision = 0
  const root = { lang: '', dir: '' }
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'zh-TW', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'zh-TW' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, root))
  const date = '2026-04-15T03:25:00Z'
  const options = { dateStyle: 'short', timeStyle: 'short' } as const
  const time = createTimeFormatter(options)
  const error = mainNoticeText('en', 'deliveryChanged')
  const mainNotice = mainErrorName('deliveryChanged', 'en') + ': ' + error
  const returned = (result: SendMessageResult | CompactSessionResult) =>
    ipcError(actionError(t => t('common.failed'), result))
  const marked = returned({ ok: false, error, mainNotice })
  // The same bytes in a rejected IPC exception and a provider's result.error
  // have different provenance. Only the former is a legacy application notice.
  const exceptions = [IIPARK_IPC.SESSIONS_SEND, IIPARK_IPC.SESSIONS_COMPACT].map(channel =>
    new Error("Error invoking remote method '" + channel + "': " + mainNotice))
  const legacy = exceptions.map(ipcError)
  const diagnostics = [error, mainNotice, ...exceptions.map(e => e.message)].map(raw =>
    ({ raw, cached: returned({ ok: false, error: raw }) }))
  const choice = Object.freeze({ kind: 'allow_once', optionId: 'allow_once', label: 'Allow once' } as const)
  for (const { code, dir, htmlLang, intlLocale } of [...SUPPORTED_LOCALES, ...SUPPORTED_LOCALES].reverse()) {
    await languageClient.setLanguage(code)
    const { t } = getLanguage()
    assert.deepEqual(root, { lang: htmlLang, dir })
    assert.equal(time(date), new Intl.DateTimeFormat(intlLocale, options).format(new Date(date)))
    assert.equal(STATE_TEXT.delivered, t('common.delivered'))
    assert.equal(ROBOT_STATE.asking, t('common.pending'))
    assert.equal(errorText(marked), mainNoticeText(code, 'deliveryChanged'))
    for (const failure of legacy) assert.equal(errorText(failure), mainNoticeText(code, 'deliveryChanged'))
    for (const { raw, cached } of diagnostics) assert.equal(errorText(cached), raw)
    assert.equal(sessionErrorText(code, { lastError: mainNotice }), mainNotice)
    assert.equal(sessionErrorText(code, { lastError: error, lastErrorNotice: mainNotice }), mainNoticeText(code, 'deliveryChanged'))
    assert.equal(approvalLabel(choice, code), choice.label)
    assert.equal(approvalLabel({ ...choice, label: '今回のみ許可' }, code), '今回のみ許可')
    assert.equal(approvalLabel({ ...choice, label: '工作记录 {{n}}' }, code), '工作记录 {{n}}')
    assert.equal(choice.label, 'Allow once')
  }
  await languageClient.setLanguage('system')
  assert.equal(getLanguage().locale, 'zh-TW')
})
