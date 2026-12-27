import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { SUPPORTED_LOCALE_CODES as locales } from '@iipark/protocol'
import { mainMessages, type MainNotice } from '../src/shared/messages/main.js'
import { displaySecretaryNotice, displayMeetingNotice, browserActionLabel, captureMainMessage, displayMainMessage, mainNoticeText } from '../src/shared/main-display.js'
import { translate } from '../src/shared/i18n.js'
import { IIPARK_IPC as channels } from '../src/shared/iipark-api.js'
import { scheduleRunLabels } from '../src/shared/local-schedules.js'
import { officePromptSelection } from '../src/shared/employees.js'
import { COMPUTER_TOOL_DEFINITIONS } from '../src/shared/computer-tools.js'
import { SUBAGENT_MCP_TOOL_NAMES } from '../src/shared/knowledge-extraction.js'
import { getMainLocale, setMainLocale, t } from '../src/main/i18n.js'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { checkAgyDirectory } from '../src/main/agents/agy-session-storage.js'
import { commitSelection } from '../src/main/workspace/git-review.js'
import { suggestSchedule } from '../src/main/agents/schedule-draft.js'
import { languageClient } from '../src/renderer/state/i18n.js'
import { ipcError as cache, errorText } from '../src/renderer/state/useLocalizedError.js'
import { liveError, noteTurnError, turnFailure, uiException, cliFailure, installFailure, ipcError, subagentLabel, uiError, uiFailure, uiText } from '../src/main/ui-error.js'
import { formatToolTitle, getCodexNativeCommands } from '../src/main/agents/codex-adapter.js'
import { friendlyAgyToolTitle } from '../src/main/agents/agy-adapter.js'
import { getCliInstallPlan } from '../src/main/agents/cli-installer.js'
import { registerIIParkIpc } from '../src/main/runtime.js'
import { ProjectStore } from '../src/main/projects/store.js'

const value = 'path/صورة · 王 $& {{value}}\n<text> 😀'
const slots = (s: string) => s.match(/\{\{\w+\}\}/g) ?? []
const wire = (channel: string, error: unknown) => new Error("Error invoking remote method '" + channel + "': " + String(error))

test('all main notices are registered, complete and reusable across locale changes', ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  assert.equal(locales.length, 26)
  const source = readFileSync(new URL('../src/shared/messages/main.ts', import.meta.url), 'utf8')
  const names = [...source.matchAll(/^  '(main\.\w+)':/gm)].map(match => match[1])
  assert.deepEqual(names, Object.keys(mainMessages))
  assert.ok(names.length >= 368)
  // The full edition also calls this key from its own secretary extension.
  assert.ok(names.includes('main.appearance'))
  const columns = new Set<string>()
  const rows = new Set<string>()
  // Cognates and established technical nouns. Any other English copy fails this check.
  const shared = new Set(['participants.fr', 'tabs.de', 'snapshot.fil', 'subagent.nl', 'agentStatus.nl',
    'focus.de', 'focus.id', 'focus.ms', 'focus.nl'])
  for (const [name, row] of Object.entries(mainMessages)) {
    const key = name.slice(5) as MainNotice
    assert.deepEqual(Object.keys(row).sort(), [...locales].sort(), name)
    assert.ok(!rows.has(JSON.stringify(row)), 'duplicate row ' + name)
    rows.add(JSON.stringify(row))
    const vars = slots(row.en)
    assert.deepEqual(vars, row.en.endsWith('{{value}}') ? ['{{value}}'] : [])
    for (const locale of locales) {
      setMainLocale(locale)
      const raw = row[locale]
      assert.ok(raw.trim() && !raw.includes('undefined') && !raw.includes('�'), name + '/' + locale)
      assert.deepEqual(slots(raw), vars, name + '/' + locale)
      if (locale !== 'en' && raw === row.en) assert.ok(shared.has(key + '.' + locale), name + '/' + locale)
      const expected = raw.replace('{{value}}', () => value)
      assert.equal(translate(locale, name, { value }), expected)
      assert.equal(t(name, { value }), expected)
      const notice = uiFailure(key, value)
      assert.equal(notice.error, expected)
      assert.equal(captureMainMessage(notice.mainNotice), notice.mainNotice)
      for (const next of ['ar', 'pt-BR', 'zh-CN', 'zh-TW', locale] as const) {
        assert.equal(displayMainMessage(next, notice.mainNotice), row[next].replace('{{value}}', () => value))
      }
    }
  }
  for (const locale of locales) columns.add(JSON.stringify(Object.values(mainMessages).map(row => row[locale])))
  assert.equal(columns.size, locales.length)
})

test('only marked application errors are translated at the IPC boundary', () => {
  const original = new TypeError(value)
  const internal = uiError('listRead', original, value)
  assert.equal(internal, original)
  const error = ipcError(internal) as Error
  assert.ok(error instanceof Error)
  assert.equal(original.message, value)
  assert.equal(original.name, 'TypeError')
  assert.equal(error.message, uiText('listRead', value))
  const cached = captureMainMessage(wire(channels.PROJECTS_CREATE, error))!
  assert.equal(displayMainMessage('ko', cached), mainNoticeText('ko', 'listRead', value))
  assert.equal(captureMainMessage(wire('other:channel', error)), undefined)
  const external = new Error(uiText('listRead', value))
  assert.equal(ipcError(external), external)
  for (const text of [external.message, value, '会话名称不能为空。', 'IIPark_bad_enError: x',
    'IIPark_space_enError: other', 'IIPark_space_xxError: x', 'IIPark_constructor_enError: x',
    'Error: ' + cached, String(wire(channels.COMPANY_COMMAND, external).message)]) {
    assert.equal(captureMainMessage(text), undefined)
    assert.equal(displayMainMessage('ja', text), text)
  }
  assert.equal(browserActionLabel('fr', '__proto__'), '__proto__')
  assert.equal(browserActionLabel('hi', value), value)
})

test('dynamic labels, tool identifiers, approval detail and schedule states', ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  const ids = COMPUTER_TOOL_DEFINITIONS.map(def => def.name)
  for (const locale of locales) {
    setMainLocale(locale)
    const states = scheduleRunLabels(locale)
    assert.equal(new Set(Object.values(states)).size, 9)
    assert.equal(states.busy, t('main.skippedBusy'))
    assert.equal(states.finished, t('common.done'))
    assert.equal(getCodexNativeCommands().find(x => x.name === 'goal')?.description, t('main.goalDescription'))
    for (const tool of SUBAGENT_MCP_TOOL_NAMES) {
      const expected = subagentLabel(tool)
      assert.ok(expected)
      assert.equal(formatToolTitle('mcpToolCall', tool), expected)
      assert.equal(friendlyAgyToolTitle(tool, undefined), expected)
    }
    for (const id of [...ids.map(name => 'iipark_computer:' + name), 'browser_click', 'browser_navigate']) {
      const title = formatToolTitle('mcpToolCall', id)
      assert.equal(friendlyAgyToolTitle(id, undefined), title)
      assert.ok(title.startsWith(t(id.startsWith('browser') ? 'main.browser' : 'main.desktop') + ' · '))
    }
    assert.equal(friendlyAgyToolTitle('browser_click', undefined, { ref: value }),
      t('main.browser') + ' · ' + t('main.click') + ' (' + value + ')')
  }
  assert.equal(subagentLabel('unknown'), undefined)
  assert.deepEqual(ids, COMPUTER_TOOL_DEFINITIONS.map(def => def.name))
  assert.deepEqual(scheduleRunLabels(true), scheduleRunLabels('zh-CN'))
  assert.deepEqual(scheduleRunLabels(false), scheduleRunLabels('en'))
})

test('registered runtime handlers preserve sync/async failures, old provider errors and external messages', async ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  const handlers = new Map<string, Function>()
  let status: Record<string, unknown> = { cliState: 'error' }
  const spaces = { init: async () => {}, onChange() {}, getActiveSpaceKey: () => 'personal',
    getPaths: () => ({ projectsFile: new URL('./nonexistent-synthetic-projects.json', import.meta.url).pathname }) }
  const external = new Error(value)
  const projects = new ProjectStore(spaces as never)
  registerIIParkIpc({ handle: (id, fn) => { handlers.set(id, fn) } }, {
    dataDir: '/synthetic', spaceManager: spaces, canUseActiveAgentSpace: (s: string) => s === 'personal',
    projectStore: projects, getLoadedCompany: () => undefined,
    companyFor: () => ({ command() { throw external } }),
    getMainWindow: () => undefined, providerManager: {
      refresh: async () => [{ ...status, id: 'codex' }], effectiveSettings: () => ({}), getCachedProvidersSync: () => []
    }, quotaManager: { onAgentsChanged() {} }, agentEngine: { invalidateProviderCache() {} },
    settingsStore: { getSync: () => ({}), update: async () => {} }
  } as never, {} as never)
  const call = (key: string, ...args: unknown[]) => handlers.get(key)!(null, ...args)
  const toggle = () => call(channels.PROVIDERS_TOGGLE, 'codex', true)
  for (const locale of locales) {
    setMainLocale(locale)
    const expected = (channel: string, key: MainNotice) => (err: Error) => {
      assert.equal(err.message, t('main.' + key))
      const saved = captureMainMessage(wire(channel, err))
      assert.ok(saved)
      assert.equal(displayMainMessage('bn', saved), mainNoticeText('bn', key))
      return true
    }
    await assert.rejects(call(channels.PROJECTS_CREATE, { name: '' }), expected(channels.PROJECTS_CREATE, 'projectName'))
    await assert.rejects(call(channels.COMPANY_COMMAND, { spaceKey: 'inactive' }), expected(channels.COMPANY_COMMAND, 'space'))
    assert.throws(() => call(channels.WORKSPACE_SEARCH_FILES, 'codex', undefined, null), expected(channels.WORKSPACE_SEARCH_FILES, 'fileQuery'))
    assert.throws(() => officePromptSelection({ nativeCommand: { kind: 'rpc' } } as never),
      error => (ipcError(error) as Error).message === t('main.office'))
    const result = await toggle()
    assert.equal(result.error, t('main.probe'))
    assert.equal(displayMainMessage('uk', result.mainNotice), mainNoticeText('uk', 'probe'))
    const plan = getCliInstallPlan('custom:test' as never, '/synthetic')
    assert.equal(plan.manualReason, t('main.manualAcp'))
    assert.equal(displayMainMessage('he', plan.mainNotice!), mainNoticeText('he', 'manualAcp'))
  }
  await assert.rejects(call(channels.COMPANY_COMMAND, { spaceKey: 'personal' }), err => err === external)
  status = { cliState: 'error', cliError: value }
  const legacy = await toggle()
  assert.equal(legacy.error, value)
  assert.equal(legacy.mainNotice, undefined)
  assert.deepEqual(cliFailure({ cliError: '' }, 'probe'), { error: '' })
  const detail = uiFailure('probeExit', 127)
  status = { cliState: 'error', cliError: detail.error, cliNotice: detail.mainNotice }
  assert.equal((await toggle()).mainNotice, detail.mainNotice)
  status = { cliState: 'missing', binaryOverride: '/synthetic' }
  const manual = (await toggle()).installPlan
  assert.equal(manual.manualReason, t('main.fixPath'))
  assert.equal(displayMainMessage('de', manual.mainNotice), mainNoticeText('de', 'fixPath'))
  assert.deepEqual(installFailure(external), { error: value })
  assert.deepEqual(installFailure(uiError('installTimeout', new Error(value), 'npm')), uiFailure('installTimeout', 'npm'))
})

test('an open error follows repeated changes without writing a marker to the session or touching external text', async ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  let revision = 0
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  setMainLocale('pt-BR')
  const exception = uiException('unconfirmed', value)
  const failure = turnFailure(exception)
  const session = { lastError: failure.error }
  noteTurnError(session, failure)
  const saved = cache(wire(channels.SESSIONS_SEND, ipcError(exception)))
  const external = cache(wire(channels.SESSIONS_SEND, new Error(value)))
  const marker = liveError(session).lastErrorNotice
  assert.ok(marker)
  const fromSnapshot = cache(marker)
  for (const locale of [...locales, ...locales.slice().reverse()]) {
    setMainLocale(locale)
    await languageClient.setLanguage(locale)
    const expected = t('main.unconfirmed', { value })
    assert.equal(errorText(saved), expected)
    assert.equal(errorText(fromSnapshot), expected)
    assert.equal(liveError(session).lastError, expected)
    assert.equal(errorText(external), value)
    assert.deepEqual(structuredClone(session), { lastError: failure.error })
  }
  noteTurnError(session)
  assert.deepEqual(liveError(session), {})
  const retry = uiFailure('sendCancelled')
  noteTurnError(session, retry)
  assert.deepEqual(liveError(session), {}) // a different lastError cannot inherit the label
  session.lastError = retry.error
  assert.equal(liveError(session).lastErrorNotice, retry.mainNotice)
  noteTurnError(session, turnFailure(new Error(retry.error)))
  assert.deepEqual(liveError(session), {})
})

test('meeting projections require system origin and exact templates, including old bilingual records', () => {
  const name = '민지、A $& {{value}}'
  const notice = (text: string) => ({ senderRole: 'system' as const, senderId: 'system', text })
  const history = Object.freeze({ ...notice('Previous meeting summary\n' + value + '\nDispatched · raw'), previousConclusion: true as const })
  const invitation = Object.freeze(notice('Invited ' + name + '；Removed 李'))
  const snapshot = structuredClone(invitation)
  for (const locale of [...locales, ...locales.slice().reverse()]) {
    const label = (key: MainNotice, detail?: string) => mainNoticeText(locale, key, detail)
    const show = (text: string) => displayMeetingNotice(locale, notice(text))
    const invited = label('meetingInvited', name)
    const removed = label('meetingRemoved', '李')
    assert.equal(displayMeetingNotice(locale, invitation), invited + '\n' + removed)
    assert.equal(show('邀请了 ' + name + ' 加入讨论；李 已退出会议'), invited + '\n' + removed)
    assert.equal(show('Invited ' + name), invited)
    assert.equal(show('李 已退出会议'), removed)
    assert.equal(show(name + ' retired and was removed from this meeting.'), label('meetingRetired', name))
    assert.equal(show(name + ' 已离职，自动移出本场会议。'), label('meetingRetired', name))
    assert.equal(displayMeetingNotice(locale, history), label('previousMeeting') + '\n' + value + '\nDispatched · raw')
    assert.equal(show(history.text), history.text)
    for (const [zh, en, expected] of [
      ['已生成会议结论（0 项待派发行动项）。', 'Meeting concluded (0 action item(s)).', label('meetingConclusion', '0')],
      ['已自动讨论 19 轮并暂停，点击「继续讨论」或直接发言继续。', 'Auto-paused after 19 rounds. Click Resume or post a message to continue.',
        label('meetingPaused', '19') + '\n' + label('resumePost')],
      [name + ' 暂时未能发言，已暂停等待继续或重试。', name + ' could not respond. Paused until resumed.',
        label('speakerFailed', name) + '\n' + label('resumeAfter')],
      [name + '未能发言，会议已暂停。' + value + '完成后点击「继续讨论」。',
        name + ' could not respond. Meeting paused. ' + value + ' Then resume the discussion.',
        [label('speakerFailed', name), value, label('resumeAfter')].join('\n')]
    ]) {
      for (const text of [zh, en]) {
        assert.equal(show(text), expected)
        for (const senderRole of ['employee', 'secretary', 'boss'] as const) {
          assert.equal(displayMeetingNotice(locale, { ...notice(text), senderRole }), text)
        }
        assert.equal(displayMeetingNotice(locale, { ...notice(text), senderId: 'unknown' }), text)
      }
    }
    for (const text of [value, 'Removed ', 'Invited A；unknown', 'Meeting concluded (a action item(s)).',
      'Meeting concluded (1 action item(s)). More', '已生成会议结论（2 项待派发行动项）。用户注释']) {
      assert.equal(show(text), text)
    }
  }
  assert.deepEqual(invitation, snapshot)
})

test('commitSelection carries only app-owned notices across IPC and preserves Git diagnostics verbatim', async ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  setMainLocale('pt-BR')
  const input = { sessionId: 'synthetic', message: '', selected: [], branch: null, head: null }
  // Inject the failure during root resolution, before any filesystem or Git access.
  const fail = async (cause: unknown) => structuredClone(await commitSelection({
    changedFiles: [],
    get workspacePath(): never { throw cause }
  }, input))
  const stale = structuredClone(await commitSelection(null, input))
  assert.deepEqual(stale, { ok: false, ...uiFailure('diffChanged') })
  const tagged = uiError('unsafe', new Error('internal diagnostic'), value)
  const app = await fail(tagged)
  assert.deepEqual(app, { ok: false, ...uiFailure('unsafe', value) })
  assert.equal(tagged.message, 'internal diagnostic')
  assert.ok(app.mainNotice && app.error && stale.mainNotice)
  const source = app.mainNotice ?? app.error
  for (const locale of locales) {
    assert.equal(displayMainMessage(locale, source), mainNoticeText(locale, 'unsafe', value))
    assert.equal(displayMainMessage(locale, stale.mainNotice), mainNoticeText(locale, 'diffChanged'))
  }
  // Neither a matching message nor an Error.name copied by a subprocess grants ownership.
  const lookalike = new Error(app.error)
  lookalike.name = app.mainNotice.split(': ', 1)[0]!
  for (const cause of [new Error('fatal: ' + value + '\n'), lookalike, new Error(app.mainNotice), value]) {
    const raw = cause instanceof Error ? cause.message : cause
    const result = await fail(cause)
    assert.deepEqual(result, { ok: false, error: raw })
    assert.equal(result.mainNotice ?? result.error, raw)
  }
})

test('read-only Git and schedule draft failures keep their display identity without running Git or an agent', async ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  const original = await LocalAgentEngine.prototype.runFastUtilityTurn.call({
    init: async () => {}, getSettings: () => ({ defaultAgentType: 'codex' }),
    utilityCatalog: async () => null,
    getCachedProviders: () => [{ id: 'codex', enabled: false }]
  } as never, { spaceKey: 'personal', prompt: '' } as never)
  assert.equal(original.error, 'No enabled and authenticated local agent available')
  const draft = (result: typeof original) => suggestSchedule({ runFastUtilityTurn: async () => result },
    'personal', { agent: 'codex' } as never, { action: 'suggest', description: 'sample' } as never)
  for (const locale of locales) {
    setMainLocale(locale)
    const result = await commitSelection({ primaryAccess: 'read' } as never, {} as never)
    assert.deepEqual(result, { ok: false, ...uiFailure('readOnly') })
    assert.equal(displayMainMessage('ur', result.mainNotice!), mainNoticeText('ur', 'readOnly'))
    await assert.rejects(draft(original), error => (ipcError(error) as Error).message === t('main.engineNeeded'))
    await assert.rejects(draft({ ...original, failureNotice: undefined }), error =>
      (ipcError(error) as Error).message === original.error)
  }
})

test('secretary system notices are separate from replies, quoted content, tools and attachments', () => {
  const id = 'smsg-00000000-0000-4000-8000-000000000000'
  const short = id.slice(0, 17)
  const record = (text: string) => Object.freeze({ id, role: 'system' as const, text })
  const samples = [
    ['hiringEnded', '招聘已结束。', 'Recruitment ended.'],
    ['providerMissing', '所选代理当前不可用，请切换代理或模型后重试。', 'Selected provider is unavailable. Switch provider/model and retry.'],
    ['ignoredTarget', '建议里的员工或项目无效，已忽略。', 'Suggested employee or project was invalid and ignored.'],
    ['ignoredMeeting', '会议建议包含敏感或无效信息，已忽略。', 'Meeting proposal contained invalid or sensitive details and was ignored.'],
    ['ignoredMembers', '会议建议中未匹配到有效在职参会人，已忽略。', 'Meeting proposal had no valid active participants and was ignored.'],
    ['hirePending', '当前对话已有待确认的招聘建议，请先处理。', 'A pending hire proposal already exists in this thread.'],
    ['ignoredHire', '招聘建议包含敏感或无效信息，已忽略。', 'Hire proposal contained invalid or sensitive details and was ignored.'],
    ['ignoredTask', '招聘建议里的首单项目或内容无效，已忽略。', 'Hire proposal first task or project was invalid and ignored.']
  ] as const
  const name = 'Alex $& {{value}}'
  for (const locale of [...locales, ...locales.slice().reverse()]) {
    const show = (text: string) => displaySecretaryNotice(locale, record(text))
    const label = (key: MainNotice, detail?: string) => mainNoticeText(locale, key, detail)
    for (const [key, zh, en] of samples) {
      for (const text of [zh, en]) {
        const msg = record(text)
        assert.equal(displaySecretaryNotice(locale, msg), label(key))
        assert.equal(displaySecretaryNotice(locale, { ...msg, id: short }), label(key))
        for (const role of ['secretary', 'boss'] as const) {
          assert.equal(displaySecretaryNotice(locale, { ...msg, role }), text)
        }
        for (const change of [{ id: 'smsg-tool' }, { id: 'smsg-test' }, { id: 'unknown' }, { cardId: 'card' },
          { response: { id, blocks: [] } }, { attachments: [] }, { questions: [text] }]) {
          assert.equal(displaySecretaryNotice(locale, { ...msg, ...change }), text)
        }
        assert.equal(show('> ' + text), '> ' + text)
        assert.equal(show(text + ' '), text + ' ')
        assert.equal(msg.text, text)
      }
    }
    assert.equal(show('每场会议最多可邀请 64 人。'), label('participantLimit', '64'))
    assert.equal(show('Meetings allow up to 64 participants.'), label('participantLimit', '64'))
    for (const prefix of ['面试未完成。', 'Interview incomplete. ']) {
      assert.equal(show(prefix + value), label('interviewFailed') + '\n' + value)
    }
    for (const suffix of ['暂时未能响应。已有任务请先查看原员工会话。',
      ' is temporarily unavailable. For existing work, check the original employee chat first.']) {
      assert.equal(show(name + suffix), label('secretaryAway', name) + '\n' + label('checkChat'))
    }
    for (const suffix of ['未能处理这条消息。', ' could not handle the message. ']) {
      assert.equal(show(name + suffix + value), label('handleFailed', name) + '\n' + value)
    }
    assert.equal(show(value), value)
  }
})

test('an invalid synthetic relative path fails before disk access and retains its diagnostic', () => {
  assert.throws(() => checkAgyDirectory('invalid-relative-path'), err => {
    assert.ok(err instanceof Error)
    const result = turnFailure(err)
    assert.deepEqual(result, uiFailure('agyPath'))
    assert.equal(err.message, 'Antigravity 账号路径或会话文件归属不明')
    return true
  })
})
