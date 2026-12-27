import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { chatMessages } from '../src/shared/messages/chat.js'
import { IIPARK_IPC, type IIParkDesktopApi } from '../src/shared/iipark-api.js'
import { captureMainMessage, mainErrorName, mainNoticeText } from '../src/shared/main-display.js'
import { getLanguage, languageClient } from '../src/renderer/state/i18n.js'
import { IIParkStore, ipcMessage } from '../src/renderer/state/store.js'
import { accountErrorText, actionError, ipcError, errorText, sessionErrorText } from '../src/renderer/state/useLocalizedError.js'
import { commandErrors } from '../src/renderer/components/peopleText.js'

const value = '路径 $& {{value}}\nالعربية / demo'
const wire = (message: string) => new Error("Error invoking remote method '" + IIPARK_IPC.COMPANY_COMMAND + "': " + message)

test('chat and audience use registered messages and preserve interpolated names', () => {
  assert.ok(catalogs.includes(chatMessages))
  const keys = new Set<string>()
  for (const file of ['ChatComposer', 'EmployeeChatModal', 'BossChatModal', 'AudienceThread', 'AudienceModal']) {
    const source = readFileSync(new URL('../src/renderer/components/' + file + '.tsx', import.meta.url), 'utf8')
    for (const [, key] of source.matchAll(/['"]((?:chat|common|app|main|providers|people|meetings|workspace|campus|settings)\.\w+)['"]/g)) {
      assert.ok(catalogs.some(catalog => Object.hasOwn(catalog, key)), file + '/' + key)
      if (key.startsWith('chat.')) keys.add(key)
    }
  }
  assert.deepEqual(keys, new Set(Object.keys(chatMessages)))
  const dictionaries = new Set<string>()
  for (const locale of SUPPORTED_LOCALE_CODES) {
    dictionaries.add(JSON.stringify(Object.values(chatMessages).map(row => row[locale])))
    for (const [key, row] of Object.entries(chatMessages)) {
      assert.ok(row[locale]?.trim(), key + '/' + locale)
      assert.equal(translate(locale, key, { value }), row[locale].replace('{{value}}', () => value))
    }
  }
  assert.equal(dictionaries.size, SUPPORTED_LOCALE_CODES.length)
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
    const unmarked = ipcError(actionError(t => t('common.failed'), { error: body }))
    const errors = commandErrors([marker, value, marker])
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
      assert.equal(errors(getLanguage().t, locale), [expected, value, expected].join(' · '))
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
