import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { IpcMain } from 'electron'
import { SUPPORTED_LOCALE_CODES as locales } from '@iipark/protocol'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import type { FastUtilityTurnResult } from '../src/main/agents/engine.js'
import { agentSetupCheck } from '../src/main/runtime.js'
import { MeetingService, type MeetingDeps } from '../src/main/company/meeting.js'
import { CompanyServiceBase, type CompanyDeps } from '../src/main/company/service-base.js'
import { isValidPersistedMeetingShape } from '../src/main/company/store-base.js'
import { getMainLocale, setMainLocale } from '../src/main/i18n.js'
import { turnFailure, uiError, uiFailure } from '../src/main/ui-error.js'
import { dispatchErrorText } from '../src/renderer/components/meetingText.js'
import { COMPANY_SCHEMA, MEETING_ROOM_ID, type CompanyCommandResult, type CompanyQuery,
  type Meeting, type MeetingSummary, type MeetingActionItem } from '../src/shared/company.js'
import { displayMeetingNotice, displayMeetingLastText, displaySecretaryNotice, captureMainMessage, displayMainMessage, errorFromMainResult, mainNoticeText } from '../src/shared/main-display.js'
import { IPC_CHANNELS } from '../src/shared/types.js'

const at = '2026-01-01T00:00:00Z'
const detail = '员工 $& {{value}} · العربية\n<name>'
const external = 'remote: 拒绝发送\n' + detail
const item = (id: string, botId = id): MeetingActionItem => ({ id, botId, goal: detail, mounts: [], reason: detail })
function record(actionItems: MeetingActionItem[]): Meeting {
  return {
    schemaVersion: COMPANY_SCHEMA, id: 'meeting-test', topic: detail, status: 'concluded',
    roomId: MEETING_ROOM_ID, participantIds: ['ok'], projectIds: [], activeSpeakerIds: [], queuedSpeakerIds: [],
    messages: [], linkedTaskIds: [], createdAt: at, updatedAt: at, hopCount: 0, maxAutoHops: 4,
    conclusion: { summary: detail, decisions: [detail], actionItems, generatedBy: 'ok', generatedAt: at }
  }
}

class TestCompany extends CompanyServiceBase {
  protected async editionCommand(): Promise<never> { throw new Error('Unexpected edition command') }
}

function commandChannel(current: () => CompanyServiceBase) {
  let invoke!: (query: CompanyQuery) => Promise<CompanyCommandResult>
  registerCompanyIpc({
    handle(channel, handler) {
      if (channel === IPC_CHANNELS.COMPANY_COMMAND) {
        invoke = async query => structuredClone(await handler(null!, structuredClone(query)))
      }
    }
  } as IpcMain, { companyFor: current, canUseActiveAgentSpace: key => key === 'personal' })
  return invoke
}

test('unavailable employee generates a typed notice in the main process, on disk and in the meeting drawer', async ctx => {
  const root = await mkdtemp(fileURLToPath(new URL('./.meeting-dispatch-', import.meta.url)))
  const previous = getMainLocale()
  const open = () => new TestCompany({
    root, spaceKey: 'personal', zh: () => false, canUse: () => true, broadcast() {},
    listProjects: () => [], findTaskByIdempotencyKey: () => null,
    sendToBot: async () => assert.fail('Missing employee must fail before sending'),
    engine: {
      getSession: async () => null, listSessions: async () => [], listBotSessionsSync: () => [],
      runFastUtilityTurn: async () => assert.fail('No model call expected')
    }
  })
  let service = open()
  ctx.after(async () => {
    setMainLocale(previous)
    service.dispose()
    await rm(root, { recursive: true, force: true })
  })
  const missing = 'absent-employee-42'
  const original = record([item('pending', missing)])
  original.participantIds = []
  await service.store.writeMeeting(original)
  const invoke = commandChannel(() => service)
  const query = { spaceKey: 'personal', meetingId: original.id }
  setMainLocale('zh-CN')
  const before = await invoke({ ...query, action: 'meeting_get' })
  assert.deepEqual(before.meeting?.conclusion?.actionItems, original.conclusion!.actionItems)
  const result = await invoke({ ...query, action: 'meeting_dispatch' })
  const failed: MeetingActionItem | undefined = result.meeting?.conclusion?.actionItems[0]
  assert.ok(failed?.dispatchErrorNotice)
  assert.equal(failed.dispatchError, mainNoticeText('zh-CN', 'employeeUnavailable', missing))
  assert.deepEqual(result.errors, [failed.dispatchError])
  assert.deepEqual(result.failedIndexes, [0])
  assert.deepEqual((await service.store.readMeeting(original.id))?.conclusion?.actionItems[0], failed)
  service.dispose()
  service = open()
  const reloaded = (await invoke({ ...query, action: 'meeting_get' })).meeting?.conclusion?.actionItems[0]
  assert.ok(reloaded)
  assert.deepEqual(reloaded, failed)
  for (const locale of locales) {
    assert.equal(dispatchErrorText(locale, reloaded), mainNoticeText(locale, 'employeeUnavailable', missing))
  }
  assert.deepEqual((await service.store.readMeeting(original.id))?.conclusion?.actionItems[0], failed)
})

// Isolate the different batch outcomes using an in-memory store and a controlled sender.
class MeetingCompany extends TestCompany {
  override async ensureLoaded() { await this.meetings.ensureLoaded() }
}

test('meeting dispatch keeps per-item notice identity over IPC, reload, external failure and successful retry', async ctx => {
  const previous = getMainLocale()
  ctx.after(() => { setMainLocale(previous) })
  setMainLocale('pt-BR')
  const old = { ...item('old'), dispatchError: uiFailure('dispatchFailed').error }
  let stored = record([item('gone', detail), item('ok'), item('raw'), item('tagged'), item('send'), item('missing'), old])
  const original = structuredClone(stored)
  let writes = 0
  let retry = false
  let recovered = false
  const open = () => new MeetingCompany({
    spaceKey: 'personal', root: '/synthetic', zh: () => false, canUse: () => true, broadcast() {},
    listProjects: () => [], engine: {} as CompanyDeps['engine'],
    store: {
      async listMeetingsWithStatus() { return { meetings: [structuredClone(stored)], incomplete: false } },
      async writeMeeting(meeting: Meeting) {
        assert.ok(isValidPersistedMeetingShape(meeting))
        stored = JSON.parse(JSON.stringify(meeting))
        writes++
      }
    } as CompanyDeps['store'],
    people: {
      getEmployee(botId: string) {
        return botId === detail ? null : { botId, name: botId, title: 'test' }
      }
    } as CompanyDeps['people'],
    findTaskByIdempotencyKey(key) {
      return recovered && key.endsWith(':missing')
        ? { taskId: 'found', botId: 'missing', mounts: [], goal: detail } : null
    },
    async sendToBot({ botId }) {
      if (botId === 'raw' || (botId === 'tagged' && retry)) throw new Error(external)
      if (botId === 'tagged') throw uiError('transfer', new Error('diagnostic'))
      if (botId === 'send' && !retry) {
        const sent = uiFailure('employeeUnavailable', detail)
        throw errorFromMainResult(sent.error, sent.mainNotice)
      }
      if (botId === 'missing') return ''
      return 'task-' + botId
    }
  })
  let service = open()
  ctx.after(() => service.dispose())
  const invoke = commandChannel(() => service)
  const base = { spaceKey: 'personal', meetingId: stored.id }
  const read = async () => (await invoke({ ...base, action: 'meeting_get' })).meeting!.conclusion!.actionItems
  const dispatch = (...itemIds: string[]) => invoke({ ...base, action: 'meeting_dispatch', itemIds })

  assert.deepEqual(await read(), original.conclusion!.actionItems)
  assert.equal(writes, 0)
  const result = await dispatch('gone', 'ok', 'raw', 'tagged', 'send', 'missing')
  const items = result.meeting!.conclusion!.actionItems
  assert.deepEqual(result.failedIndexes, [0, 2, 3, 4, 5])
  assert.deepEqual(result.taskIds, ['task-ok'])
  assert.deepEqual(result.errors, [0, 2, 3, 4, 5].map(i => items[i].dispatchError))
  assert.deepEqual(items[2], { ...item('raw'), dispatchError: external })
  assert.deepEqual(items[6], old)
  assert.equal(captureMainMessage(items[3].dispatchErrorNotice), uiFailure('transfer').mainNotice)
  for (const locale of [...locales, ...locales.slice().reverse()]) {
    setMainLocale(locale)
    for (const [index, key, value] of [[0, 'employeeUnavailable', detail], [3, 'transfer'],
      [4, 'employeeUnavailable', detail], [5, 'missingChat']] as const) {
      const entry = items[index]
      assert.equal(entry.dispatchError, mainNoticeText('pt-BR', key, value))
      assert.equal(displayMainMessage(locale, entry.dispatchErrorNotice!), mainNoticeText(locale, key, value))
    }
  }
  service.dispose()
  service = open()
  assert.deepEqual(await read(), items)
  assert.equal(writes, 1)
  retry = true
  recovered = true
  const next = await dispatch('tagged', 'send', 'missing')
  assert.deepEqual(next.errors, [external])
  assert.deepEqual(next.failedIndexes, [0])
  const updated = await read()
  assert.deepEqual(updated, next.meeting!.conclusion!.actionItems)
  assert.deepEqual(updated[3], { ...item('tagged'), dispatchError: external })
  assert.deepEqual(updated[4], { ...item('send'), dispatchedTaskId: 'task-send' })
  assert.deepEqual(updated[5], { ...item('missing'), dispatchedTaskId: 'found' })
  assert.deepEqual(updated[0], items[0])
  assert.deepEqual(updated[6], old)
  assert.deepEqual(stored.conclusion!.actionItems, updated)
  assert.equal(stored.conclusion!.summary, detail)
  assert.deepEqual(stored.conclusion!.decisions, [detail])
})

test('only missing delegate errors use the default notice, never an external lookalike', async ctx => {
  const app = uiFailure('dispatchFailed')
  const raw = app.mainNotice
  const meeting = record([item('external'), item('missing')])
  const service = new MeetingService({
    spaceKey: 'personal',
    store: { readMeeting: async () => null, listMeetings: async () => [meeting], writeMeeting: async () => {} },
    runFastUtilityTurn: async () => { throw new Error('Unexpected model call') },
    listProjects: () => [], getBossName: () => 'owner', onEvent() {},
    getParticipantInfo: id => ({ id, role: 'employee', name: id, title: '', retired: false }),
    delegate: async () => ({ taskIds: [], failedIndexes: [0, 1], errors: [raw] })
  })
  ctx.after(() => service.dispose())
  const result = await service.dispatch({ meetingId: meeting.id })
  const [first, second] = result.meeting.conclusion!.actionItems
  assert.deepEqual(first, { ...item('external'), dispatchError: raw })
  assert.deepEqual(second, { ...item('missing'), dispatchError: app.error, dispatchErrorNotice: app.mainNotice })
  assert.deepEqual(result.errors, [raw, app.error])
  assert.deepEqual(turnFailure(errorFromMainResult(raw)), { error: raw })
  assert.deepEqual(turnFailure(errorFromMainResult(external, app.mainNotice)), { error: external })
  assert.deepEqual(turnFailure(errorFromMainResult(app.error, 'malformed')), { error: app.error })
})

const timeout = {
  ok: false, text: '', error: 'Fast utility turn timed out after 12000ms',
  failureNotice: { key: 'utilityTimeout' as const, value: '12000 ms' },
  agentType: 'codex' as const, modelId: null, reasoningEffort: null, latencyMs: 12000
}

test('interview reasons survive real recruitment, thread storage and IPC without translating provider diagnostics', async t => {
  const root = await mkdtemp(fileURLToPath(new URL('./.interview-', import.meta.url)))
  let result: FastUtilityTurnResult = timeout
  const open = () => new TestCompany({
    root, spaceKey: 'personal', zh: () => false, canUse: () => true, broadcast() {},
    listProjects: () => [], findTaskByIdempotencyKey: () => null, sendToBot: async () => assert.fail(),
    engine: {
      getSession: async () => null, listSessions: async () => [], listBotSessionsSync: () => [],
      runFastUtilityTurn: async () => result
    }
  })
  let service = open()
  t.after(async () => { service.dispose(); await rm(root, { recursive: true, force: true }) })
  const invoke = commandChannel(() => service)
  const recruit = async (input: FastUtilityTurnResult) => {
    result = input
    const { threadId } = await invoke({ action: 'recruit', spaceKey: 'personal', request: 'Illustrator' })
    await service.secretary.waitIdle()
    const read = async () => (await invoke({ action: 'secretary_thread', threadId: threadId!, spaceKey: 'personal' }))
      .thread!.messages.at(-1)!
    const last = await read()
    assert.equal(last.role, 'system')
    service.dispose()
    service = open()
    assert.deepEqual(await read(), last)
    return last
  }
  const timed = await recruit(timeout)
  const external = await recruit({ ...timeout, failureNotice: undefined })
  const invalid = await recruit({ ...timeout, ok: true, text: '{}', error: undefined, failureNotice: undefined })
  const same = await recruit({ ...timeout, error: '候选人资料不完整，请重新面试。', failureNotice: undefined })
  assert.equal(timed.text, external.text)
  assert.equal(invalid.text, same.text)
  assert.ok(timed.reasonNotice && invalid.reasonNotice)
  assert.equal(external.reasonNotice, undefined)
  assert.equal(same.reasonNotice, undefined)
  for (const locale of locales) {
    const prefix = mainNoticeText(locale, 'interviewFailed') + '\n'
    assert.equal(displaySecretaryNotice(locale, timed), prefix + mainNoticeText(locale, 'utilityTimeout', '12000 ms'))
    assert.equal(displaySecretaryNotice(locale, external), prefix + timeout.error)
    assert.equal(displaySecretaryNotice(locale, invalid), prefix + mainNoticeText(locale, 'candidate'))
    assert.equal(displaySecretaryNotice(locale, same), prefix + '候选人资料不完整，请重新面试。')
    assert.equal(displaySecretaryNotice(locale, { ...timed, role: 'boss' }), timed.text)
  }
})

test('speaker pause keeps setup and timeout provenance through storage, events and clipped summaries', async t => {
  const before = getMainLocale()
  t.after(() => { setMainLocale(before) })
  setMainLocale('en')
  const setup = agentSetupCheck({ getLoadError: () => 'provider-private-details' }, { employeeAgentError: () => assert.fail() })
  const name = '王 $&'
  async function pause(check?: MeetingDeps['getAgentSetupError'], result: FastUtilityTurnResult = timeout) {
    const initial = record([])
    delete initial.conclusion
    initial.status = 'active'
    initial.queuedSpeakerIds = ['ok']
    let stored!: Meeting
    let latest!: MeetingSummary
    let calls = 0
    const service = new MeetingService({
      spaceKey: 'personal', zh: () => false, getAgentSetupError: check,
      getParticipantInfo: id => ({ id, name, title: 'Test', role: 'employee', retired: false }),
      getDefaultSelection: () => ({ agentType: 'codex', modelId: null, reasoningEffort: null, serviceTier: 'default' }),
      store: {
        readMeeting: async () => stored, listMeetings: async () => [],
        async writeMeeting(m) { stored = JSON.parse(JSON.stringify(m)) }
      },
      listProjects: () => [], getBossName: () => 'Test', delegate: async () => assert.fail(),
      runFastUtilityTurn: async () => { calls++; return result },
      onEvent(event) { latest = structuredClone(event.meeting) }
    })
    t.after(() => service.dispose())
    service['meetings'].set(initial.id, initial)
    await service['pumpSpeaker'](initial.id)
    assert.equal(stored.status, 'paused')
    assert.equal(calls, check ? 0 : 1)
    assert.deepEqual(stored.queuedSpeakerIds, check ? ['ok'] : [])
    assert.equal(JSON.stringify(stored).includes('provider-private-details'), false)
    assert.deepEqual(latest, service.summarize(stored))
    return { msg: stored.messages.at(-1)!, latest }
  }
  const account = await pause(setup)
  const external = await pause(() => setup('codex'))
  const timed = await pause()
  const same = await pause(undefined, { ...timeout, failureNotice: undefined })
  assert.equal(account.msg.text, external.msg.text)
  assert.equal(timed.msg.text, same.msg.text)
  assert.equal(external.msg.reasonNotice, undefined)
  assert.equal(same.msg.reasonNotice, undefined)
  assert.ok(account.msg.reasonNotice && timed.msg.reasonNotice)
  for (const locale of locales) {
    const reason = (text: string) => [mainNoticeText(locale, 'speakerFailed', name), text, mainNoticeText(locale, 'resumeAfter')].join('\n')
    assert.equal(displayMeetingNotice(locale, account.msg), reason(mainNoticeText(locale, 'accountRead', 'Codex')))
    assert.equal(displayMeetingNotice(locale, external.msg), reason(setup('codex')!))
    assert.equal(displayMeetingNotice(locale, timed.msg), reason(mainNoticeText(locale, 'utilityTimeout', '12000 ms')))
    assert.ok(!displayMeetingNotice(locale, same.msg).includes('12000'))
    for (const { msg, latest } of [account, external, timed, same]) {
      const clean = displayMeetingNotice(locale, msg).replace(/\s+/g, ' ').trim()
      assert.equal(displayMeetingLastText(locale, latest), clean.length > 120 ? clean.slice(0, 119) + '…' : clean)
    }
  }
})
