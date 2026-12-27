import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORTED_LOCALE_CODES as locales } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { meetingsMessages } from '../src/shared/messages/meetings.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { mainErrorName, mainNoticeText } from '../src/shared/main-display.js'
import { getLanguage, languageClient } from '../src/renderer/state/i18n.js'
import { dispatchErrorText, isolate, meetingFailure } from '../src/renderer/components/meetingText.js'
import { COMPANY_SCHEMA, type Meeting } from '../src/shared/company.js'
import { MeetingService, type MeetingDeps } from '../src/main/company/meeting.js'

test('all meeting messages are used, registered, translated and preserve parameters', () => {
  assert.ok(catalogs.includes(meetingsMessages))
  const used = new Set<string>()
  for (const name of ['MeetingDrawer', 'MeetingStage', 'NewMeetingModal']) {
    const file = new URL('../src/renderer/components/' + name + '.tsx', import.meta.url)
    const source = readFileSync(file, 'utf8')
    for (const [, key] of source.matchAll(/'(meetings\.\w+)'/g)) used.add(key)
    // These words are literal @mention aliases in the original message.
    assert.doesNotMatch(source.replace("tokens.push('所有人', '全体', '大家', 'all')", ''), /\p{Script=Han}/u)
    assert.match(source, /useLanguage\(\)/)
  }
  assert.deepEqual([...used].sort(), Object.keys(meetingsMessages).sort())
  const slots = (s: string) => s.match(/\{\{\w+\}\}/g)?.sort() ?? []
  for (const [key, row] of Object.entries(meetingsMessages)) {
    assert.deepEqual(Object.keys(row).sort(), [...locales].sort(), key)
    for (const code of locales) {
      const label = key + '/' + code
      const value = row[code]
      assert.ok(value.trim() && value !== key, label)
      assert.equal(translate(code, key), value, label)
      assert.deepEqual(slots(value), slots(row.en), label)
      if (code !== 'en') assert.notEqual(value, row.en, label)
      if (!['zh-CN', 'zh-TW', 'ja'].includes(code)) assert.doesNotMatch(value, /\p{Script=Han}/u, label)
    }
  }
})

test('cached errors change language without changing unmarked errors, names or topics', async ctx => {
  const raw = 'بحث · {{topic}}\n{{value}} · 会议'
  const marked = mainErrorName('participant', 'zh-TW') + ': ' + mainNoticeText('zh-TW', 'participant', raw)
  const error = meetingFailure(new Error("Error invoking remote method '" + IIPARK_IPC.COMPANY_COMMAND + "': " + marked))
  const plain = meetingFailure(new Error(mainNoticeText('zh-TW', 'participant', raw)))
  const direct = meetingFailure(marked)
  const fallback = meetingFailure(null)
  let revision = 1
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const locale of locales) {
    await languageClient.setLanguage(locale)
    const { t } = getLanguage()
    assert.equal(error(), mainNoticeText(locale, 'participant', raw))
    assert.equal(direct(), error())
    assert.equal(plain(), mainNoticeText('zh-TW', 'participant', raw))
    assert.equal(fallback(), t('main.meetingLoad'))
    assert.ok(t('meetings.archivePrompt', { topic: isolate(raw) }).includes(raw))
    assert.ok(t('meetings.point', { name: isolate(raw) }).includes(raw))
  }
})

test('real dispatch receipts survive reload, translate only marked failures and clear on retry', async ctx => {
  const at = '2025-01-01T12:05:00Z'
  const external = 'External failure · {{value}} · أحمد'
  const missing = 'absent-employee'
  let stored: Meeting = {
    schemaVersion: COMPANY_SCHEMA, id: 'meeting-test', roomId: null, topic: 'Test', status: 'concluded',
    participantIds: ['staff'], projectIds: [], activeSpeakerIds: [], queuedSpeakerIds: [], hopCount: 1,
    maxAutoHops: 10, messages: [], linkedTaskIds: [], createdAt: at, updatedAt: at,
    conclusion: { summary: 'Test', decisions: [], generatedAt: at, generatedBy: 'staff',
      actionItems: [missing, 'staff'].map(botId => ({ id: botId, botId, goal: 'Task', reason: '', mounts: [] })) }
  }
  let retry = false
  const deps: MeetingDeps = {
    spaceKey: 'test', listProjects: () => [], getBossName: () => 'A', onEvent: () => {},
    runFastUtilityTurn: async () => { throw Error('Unexpected model call') },
    store: {
      readMeeting: async () => structuredClone(stored),
      listMeetings: async () => [structuredClone(stored)],
      writeMeeting: async meeting => { stored = structuredClone(meeting) }
    },
    getParticipantInfo: id => id === missing && !retry ? null : { id, role: 'employee', name: id, title: '', retired: false },
    delegate: async items => retry ? { taskIds: items.map(item => 'task-' + item.botId) }
      : { taskIds: [], failedIndexes: [0], errors: [external] }
  }
  const service = new MeetingService(deps)
  ctx.after(() => service.dispose())
  const first = await service.dispatch({ meetingId: stored.id })
  assert.deepEqual(first.failedIndexes, [0, 1])
  const reloaded = new MeetingService(deps)
  ctx.after(() => reloaded.dispose())
  const [marked, plain] = (await reloaded.get(stored.id)).conclusion!.actionItems
  assert.ok(marked?.dispatchErrorNotice)
  assert.ok(plain && !plain.dispatchErrorNotice)
  for (const locale of locales) {
    assert.equal(dispatchErrorText(locale, marked), mainNoticeText(locale, 'employeeUnavailable', missing))
    assert.equal(dispatchErrorText(locale, plain), external)
    assert.equal(dispatchErrorText(locale, { ...plain, dispatchErrorNotice: 'invalid' }), external)
  }
  retry = true
  const next = await reloaded.dispatch({ meetingId: stored.id })
  assert.equal(next.taskIds.length, 2)
  for (const item of stored.conclusion!.actionItems) {
    assert.ok(item.dispatchedTaskId)
    assert.equal(item.dispatchErrorNotice, undefined)
    assert.equal(dispatchErrorText('ar', item), undefined)
  }
})
