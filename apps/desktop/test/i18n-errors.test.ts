import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { chatMessages } from '../src/shared/messages/chat.js'
import type { RewindSessionResult } from '../src/shared/types.js'
import { IIPARK_IPC, type IIParkDesktopApi } from '../src/shared/iipark-api.js'
import { captureMainMessage, mainErrorName, mainNoticeText } from '../src/shared/main-display.js'
import { getLanguage, languageClient } from '../src/renderer/state/i18n.js'
import { IIParkStore, ipcMessage } from '../src/renderer/state/store.js'
import { accountErrorText, accountLabelText, actionError, ipcError, errorText, noticeText, sessionActionError, sessionErrorText } from '../src/renderer/state/useLocalizedError.js'
import { commandErrors } from '../src/renderer/components/peopleText.js'
import { ipcError as serializeIpcError, liveError, noteTurnError, turnFailure, uiException } from '../src/main/ui-error.js'

const value = '路径 $& {{value}}\nالعربية / demo'
const wire = (message: string) => new Error("Error invoking remote method '" + IIPARK_IPC.COMPANY_COMMAND + "': " + message)

function messageKeys(file: string) {
  const source = readFileSync(new URL('../src/renderer/components/' + file + '.tsx', import.meta.url), 'utf8')
  const references = source.matchAll(/['"]((?:chat|common|app|main|providers|people|meetings|workspace|campus|settings|work|projects|git)\.\w+)['"]/g)
  return new Set(Array.from(references, match => match[1]!))
}

test('chat and audience use registered messages and preserve interpolated names', () => {
  assert.ok(catalogs.includes(chatMessages))
  const keys = new Set<string>()
  for (const file of ['ChatComposer', 'EmployeeChatModal', 'BossChatModal', 'AudienceThread', 'AudienceModal',
    'AgentText', 'ResponseResources', 'ResponsePreview']) {
    for (const key of messageKeys(file)) {
      assert.ok(catalogs.some(catalog => Object.hasOwn(catalog, key)), file + '/' + key)
      if (key.startsWith('chat.')) keys.add(key)
    }
  }
  assert.deepEqual(keys, new Set(Object.keys(chatMessages)))
  assert.equal(translate('fr', 'chat.image'), 'Image')
  assert.equal(translate('fr', 'chat.attachedImage'), 'Image jointe')
  assert.equal(translate('fr', 'chat.attachment'), 'Pièces jointes')
  const sharedTerms: Record<string, string[]> = {
    'chat.code': ['fr', 'de', 'nl'], 'chat.image': ['fr'], 'chat.media': ['id', 'ms'],
    'chat.audio': ['es', 'fr', 'it', 'id', 'ms'], 'chat.video': ['de', 'it', 'id', 'ms', 'vi', 'tr', 'nl']
  }
  const dictionaries = new Set<string>()
  for (const locale of SUPPORTED_LOCALE_CODES) {
    dictionaries.add(JSON.stringify(Object.values(chatMessages).map(row => row[locale])))
    for (const [key, row] of Object.entries(chatMessages)) {
      assert.ok(row[locale]?.trim(), key + '/' + locale)
      if (locale !== 'en' && !sharedTerms[key]?.includes(locale)) assert.notEqual(row[locale], row.en, key + '/' + locale)
      assert.equal(translate(locale, key, { value }), row[locale].replace('{{value}}', () => value))
    }
  }
  assert.equal(dictionaries.size, SUPPORTED_LOCALE_CODES.length)
})

test('response and account labels resolve directly in every locale', ctx => {
  const labels = new Set<string>()
  const all = new Map(catalogs.flatMap(catalog => Object.entries(catalog)))
  for (const file of ['AgentText', 'ResponseResources', 'ResponsePreview', 'ProviderAccounts']) {
    const keys = messageKeys(file)
    ctx.diagnostic(file + ' · ' + keys.size)
    for (const key of keys) labels.add(key)
  }
  for (const key of labels) for (const locale of SUPPORTED_LOCALE_CODES) {
    const template = all.get(key)?.[locale]
    assert.ok(template && template.trim(), key + '/' + locale)
    assert.equal(translate(locale, key, { value }), template.replaceAll('{{value}}', () => value))
  }
  ctx.diagnostic(labels.size + ' distinct keys × ' + SUPPORTED_LOCALE_CODES.length + ' locales')
})

test('only an explicit fallback label can change language, never an alias or address', () => {
  const label = 'WorkBuddy · 中国版'
  const labelNotice = mainErrorName('buddyChina', 'pt-BR') + ': ' + mainNoticeText('pt-BR', 'buddyChina')
  const auto = { provider: 'workbuddy' as const, label, labelNotice, displayName: null, email: null }
  for (const locale of SUPPORTED_LOCALE_CODES) {
    assert.equal(accountLabelText(locale, auto), mainNoticeText(locale, 'buddyChina'))
    assert.equal(accountLabelText(locale, { ...auto, provider: 'codex' }), label)
    assert.equal(accountLabelText(locale, { ...auto, displayName: label }), label)
    assert.equal(accountLabelText(locale, { ...auto, labelNotice: undefined }), label)
    assert.equal(accountLabelText(locale, { ...auto, labelNotice: 'invalid' }), label)
    assert.equal(accountLabelText(locale, { ...auto, label: labelNotice, displayName: labelNotice }), labelNotice)
    assert.equal(accountLabelText(locale, { ...auto, label: value, email: 'demo@example.invalid' }), value)
    assert.equal(noticeText(locale, 'IIPark_future_zh_CNError: ' + value), undefined)
  }
})

test('a live turn failure supplies the display notice, never a saved diagnostic or conversation body', () => {
  const error = mainNoticeText('pt-BR', 'listRead', value)
  const mainNotice = mainErrorName('listRead', 'pt-BR') + ': ' + error
  const session = { lastError: error }
  const event = { type: 'turn_failed', error, mainNotice }
  noteTurnError(session, event)
  const snapshot = { ...session, ...liveError(session) }
  const restored = { ...session }
  assert.equal(snapshot.lastErrorNotice, mainNotice)
  assert.deepEqual(liveError(restored), {})
  for (const locale of SUPPORTED_LOCALE_CODES) {
    assert.equal(sessionErrorText(locale, snapshot), mainNoticeText(locale, 'listRead', value))
    assert.equal(sessionErrorText(locale, restored), error)
    assert.equal(sessionErrorText(locale, { lastError: mainNotice }), mainNotice)
  }
  session.lastError = value
  assert.deepEqual(liveError(session), {})
  noteTurnError(session)
  session.lastError = error
  assert.deepEqual(liveError(session), {})
})

test('preserve marked IPC input across repeated language changes and keep legacy display readable', async ctx => {
  let revision = 0
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const source of ['zh-CN', 'pt-BR', 'zh-TW'] as const) {
    const body = mainNoticeText(source, 'listRead', value)
    const marker = mainErrorName('listRead', source) + ': ' + body
    const original = wire(marker)
    assert.equal(captureMainMessage(original), marker)
    const cached = ipcError(original)
    const forwarded = ipcError(actionError(t => t('common.failed'), { mainNotice: marker, error: body }))
    const literal = ipcError(sessionActionError(t => t('common.failed'), { ok: false, error: original.message }))
    const marked = ipcError(sessionActionError(t => t('common.failed'), { ok: false, mainNotice: marker, error: value }))
    const diagnostic = mainErrorName('listRead', source) + ': ' + value
    const plain = ipcError(sessionActionError(t => t('common.failed'), { ok: false, error: diagnostic }))
    const missing = ipcError(sessionActionError(t => t('common.failed'), { ok: false }))
    // The desktop bridge does not expose rewind. Verify its result contract
    // without invoking the engine or touching restored conversation text.
    const rewind = (result: RewindSessionResult) => result.ok ? '' : ipcError(actionError(t => t('common.failed'), result))
    const rejected = rewind({ ok: false, error: value, mainNotice: marker })
    const external = rewind({ ok: false, error: marker })
    const restored = { ok: true, restoredText: marker }
    assert.equal(rewind(restored), '')
    assert.equal(restored.restoredText, marker)
    const unmarked = ipcError(actionError(t => t('common.failed'), { error: body }))
    const errors = commandErrors([body, value, body], [marker, null, marker])
    // A provider can return the same text as an app error, including its full marker.
    const plainErrors = commandErrors([body, value, marker])
    const shortNotices = commandErrors([marker, body, body], [null, marker])
    const extraNotices = commandErrors([body, value], [marker, null, marker])
    const store = new IIParkStore('mock')
    let calls = 0
    const disconnect = store.connect({
      company: { onEvent: () => () => {}, snapshot: async () => { calls++; throw original } },
      providers: {}, skills: { list: async () => { throw original } }
    } as unknown as IIParkDesktopApi)
    await store.refreshLibrary()
    for (const locale of ['ar', 'en', 'pt-BR', 'zh-CN', 'ar', source] as const) {
      await languageClient.setLanguage(locale)
      const expected = mainNoticeText(locale, 'listRead', value)
      for (const actual of [store.error, store.libraryError, errorText(cached), errorText(forwarded), ipcMessage(original), ipcMessage(marker)]) {
        assert.equal(actual, expected)
        assert.doesNotMatch(actual, /IIPark_\w+Error: /)
      }
      assert.equal(errorText(unmarked), body)
      assert.equal(errorText(literal), original.message)
      assert.equal(errorText(rejected), expected)
      assert.equal(errorText(marked), expected)
      assert.equal(errorText(plain), diagnostic)
      assert.equal(errorText(missing), translate(locale, 'common.failed'))
      assert.equal(errorText(external), marker)
      assert.equal(errors(getLanguage().t, locale), [expected, value, expected].join(' · '))
      assert.equal(plainErrors(getLanguage().t, locale), [body, value, marker].join(' · '))
      assert.equal(shortNotices(getLanguage().t, locale), [marker, expected, body].join(' · '))
      assert.equal(extraNotices(getLanguage().t, locale), [expected, value].join(' · '))
      assert.equal(sessionErrorText(locale, { lastErrorNotice: marker, lastError: body }), expected)
      assert.equal(sessionErrorText(locale, { lastError: marker }), marker)
      assert.equal(accountErrorText(locale, { unsupportedReason: body, unsupportedReasonNotice: marker }), expected)
      assert.equal(accountErrorText(locale, { loadError: value, unsupportedReason: body, unsupportedReasonNotice: marker }), value)
      assert.equal(accountErrorText(locale, { loadError: body, loadErrorNotice: marker, unsupportedReason: null }), expected)
      assert.equal(accountErrorText(locale, { unsupportedReason: marker }), marker)
      assert.equal(sessionErrorText(locale, { lastErrorNotice: 'IIPark_unknownKey_pt_BRError: x', lastError: body }), body)
      assert.equal(ipcMessage(Error("Error invoking remote method 'unknown': " + marker)), body)
      assert.equal(ipcMessage(wire(mainErrorName('listRead', source) + ': ' + value)), value)
      assert.equal(ipcMessage(wire('Error: ' + body)), body)
      assert.equal(ipcMessage(Error(value)), value)
      assert.equal(ipcMessage(Error('IIPark_unknownKey_pt_BRError: ' + value)), value)
      assert.equal(ipcMessage(wire('IIPark_unknownKey_zh_CNError: ' + value)), value)
      assert.equal(errorText(marker), marker)
      assert.equal(getLanguage().locale, locale)
    }
    assert.equal(calls, 1)
    disconnect()
  }
})

test('send and compact distinguish IPC rejections from identical resolved provider errors', async ctx => {
  let revision = getLanguage().revision
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const channel of [IIPARK_IPC.SESSIONS_SEND, IIPARK_IPC.SESSIONS_COMPACT]) {
    const key = channel === IIPARK_IPC.SESSIONS_SEND ? 'signIn' : 'switchBack'
    const param = key === 'signIn' ? value : undefined
    const error = uiException(key, param)
    const result = turnFailure(error)
    const marker = String(serializeIpcError(error))
    assert.equal(result.mainNotice, marker)
    const wireText = "Error invoking remote method '" + channel + "': " + marker
    const rejected = ipcError(new Error(wireText))
    const marked = ipcError(sessionActionError(t => t('common.failed'), { ok: false, ...result }))
    const opaque = [marker, wireText, result.error].map(text => {
      const external = { ok: false, ...turnFailure(new Error(text)) }
      return {
        text,
        normal: ipcError(actionError(t => t('common.failed'), external)),
        session: ipcError(sessionActionError(t => t('common.failed'), external)),
        invalid: ipcError(sessionActionError(t => t('common.failed'), { ...external, mainNotice: 'invalid' }))
      }
    })
    for (const locale of SUPPORTED_LOCALE_CODES) {
      await languageClient.setLanguage(locale)
      const expected = mainNoticeText(locale, key, param)
      assert.equal(errorText(rejected), expected)
      assert.equal(errorText(marked), expected)
      for (const { text, normal, session, invalid } of opaque) {
        for (const actual of [normal, session, invalid]) assert.equal(errorText(actual), text)
      }
    }
  }
})
