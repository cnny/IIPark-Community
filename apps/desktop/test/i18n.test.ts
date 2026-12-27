import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  LocaleSchema, matchLocale, normalizeLocale, SUPPORTED_LOCALES, SUPPORTED_LOCALE_CODES
} from '@iipark/protocol'
import { createMainLanguage, watchSystemLanguage } from '../src/main/language.js'
import { getMainLocale, subscribeMainLocale, t as mainText } from '../src/main/i18n.js'
import { SettingsStore } from '../src/main/settings/store.js'
import { createLanguageClient } from '../src/renderer/state/i18n.js'
import { catalogs, createTranslator, translate } from '../src/shared/i18n.js'
import { languageMessages } from '../src/shared/messages/language.js'
import { IIPARK_IPC, type IIParkDesktopApi, type LanguageSnapshot } from '../src/shared/iipark-api.js'

const sorted = (items: readonly string[]) => [...items].sort()
const codes = sorted(SUPPORTED_LOCALE_CODES)
const slots = (text: string) => sorted(text.match(/\{\{\w+\}\}/g) ?? [])

test('one registry covers the required languages, direction, schemas and regional variants', () => {
  const required = 'zh-CN zh-TW en ja ko es pt-BR fr de it ru ar hi id ms vi th tr nl pl uk he bn ur fa fil'
  for (const code of required.split(' ')) assert.ok(codes.includes(code), code)
  assert.equal(codes.length, new Set(codes).size)
  assert.deepEqual(sorted(LocaleSchema.options), codes)
  assert.deepEqual(sorted(SUPPORTED_LOCALES.filter(x => x.dir === 'rtl').map(x => x.code)), ['ar', 'fa', 'he', 'ur'])
  for (const { code, htmlLang, intlLocale, nativeLabel } of SUPPORTED_LOCALES) {
    assert.ok(nativeLabel.trim())
    for (const tag of [code, htmlLang, intlLocale]) assert.equal(matchLocale(tag), code)
  }
  for (const [input, expected] of Object.entries({
    'zh-Hant-SG': 'zh-TW', 'zh_HK.UTF-8': 'zh-TW', 'zh-MO': 'zh-TW', 'zh-Hans-HK': 'zh-CN',
    'zh-SG': 'zh-CN', 'pt-PT': 'pt-BR', 'iw-IL': 'he', 'in_ID': 'id', 'tl-PH': 'fil',
    'bad tag,sv-SE,es_MX;q=0.8': 'es', 'fa-AF': 'fa', 'BN_in': 'bn', 'uk-UA': 'uk'
  })) assert.equal(normalizeLocale(input), expected, input)
  assert.equal(normalizeLocale('unknown'), 'en')
  assert.equal(matchLocale({}), undefined)
  assert.equal(matchLocale('system'), undefined)
})

test('every registered namespace has complete, nonempty translations and matching placeholders', () => {
  const keys = new Set<string>()
  for (const catalog of catalogs) {
    assert.ok(Object.keys(catalog).length)
    for (const [key, row] of Object.entries(catalog)) {
      assert.match(key, /^[a-zA-Z][\w-]*(\.[\w-]+)+$/)
      assert.ok(!keys.has(key), key)
      keys.add(key)
      assert.deepEqual(sorted(Object.keys(row)), codes, key)
      for (const code of SUPPORTED_LOCALE_CODES) {
        const text = row[code]!
        assert.ok(text.trim() && text !== key, key + '/' + code)
        assert.deepEqual(slots(text), slots(row.en!), key + '/' + code)
        assert.doesNotMatch(text.replace(/\{\{\w+\}\}/g, ''), /\{\{|\}\}/)
      }
    }
  }
  for (const code of SUPPORTED_LOCALE_CODES) {
    assert.match(translate(code, 'language.current', { language: '日本語' }), /日本語/)
    assert.ok(translate(code, 'language.saveError').length)
  }
  for (const name of ['label', 'system', 'current', 'description', 'saveError']) {
    assert.ok(keys.has('language.' + name))
  }
  assert.ok(catalogs.includes(languageMessages))
})

test('module fallback, collision detection and interpolation never recursively translate values', () => {
  const catalog = {
    'test.a': { en: 'Hello {{name}}: {{count}} {{ok}} {{missing}}{{constructor}}', fr: '  ', 'zh-CN': '你好' },
    'test.b': { 'zh-CN': '只有中文' }
  }
  const t = createTranslator([catalog])
  const input = '{{name}} $& <b>原文</b>'
  assert.equal(t('fr', 'test.a', { name: input, count: 0, ok: false }), 'Hello ' + input + ': 0 false ')
  assert.equal(t('fr', 'test.b'), '只有中文')
  assert.equal(t('fr', 'test.c', { n: 3 }, 'Missing {{n}}'), 'Missing 3')
  assert.equal(t('en', 'constructor'), 'constructor')
  assert.throws(() => createTranslator([catalog, catalog]), /Duplicate/)
})

function profile(ctx: TestContext) {
  const dir = mkdtempSync(join(import.meta.dirname, '.language-test-'))
  ctx.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('old settings keep explicit preferences, invalid data follows the system', async ctx => {
  for (const [language, expected] of [['zh-CN', 'zh-CN'], ['zh-Hant-HK', 'zh-TW'], ['invalid', 'system']]) {
    const dir = profile(ctx)
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ language }))
    const settings = new SettingsStore(dir)
    assert.equal((await settings.get()).language, expected)
  }
})

test('real settings writes and IPC handlers synchronize two windows, survive restart and reject failed saves', async ctx => {
  const dir = profile(ctx)
  const file = join(dir, 'settings.json')
  const settings = new SettingsStore(dir)
  await settings.init()
  let system = ['sv', 'zh-HK']
  const listeners = new Set<(state: LanguageSnapshot) => void>()
  const main = createMainLanguage(settings, () => system, state => {
    for (const cb of listeners) cb(state)
  })
  ctx.after(main.dispose)
  const handlers = new Map()
  main.register({ handle: (channel, fn) => { handlers.set(channel, fn) } })
  const bridge: IIParkDesktopApi['language'] = {
    get: async () => handlers.get(IIPARK_IPC.LANGUAGE_GET)(),
    set: async input => handlers.get(IIPARK_IPC.LANGUAGE_SET)(null, input),
    onChange: cb => { listeners.add(cb); return () => { listeners.delete(cb) } }
  }
  const windows = [0, 1].map(() => {
    const client = createLanguageClient(['ja'])
    const root = { lang: '', dir: '' }
    ctx.after(client.connect(bridge, root))
    return { client, root }
  })
  const mainUpdates: string[] = []
  ctx.after(subscribeMainLocale(locale => mainUpdates.push(locale)))
  const [a, b] = windows.map(w => w.client)
  await Promise.all([a.refresh(), b.refresh()])
  assert.equal(a.getSnapshot().preference, 'system')
  assert.equal(getMainLocale(), 'zh-TW')
  let notifications = 0
  const stop = b.subscribe(() => { notifications++ })
  system = ['he-IL']
  main.refresh()
  main.refresh()
  assert.equal(notifications, 1)
  assert.equal(b.getSnapshot().preference, 'system')
  assert.equal(mainText('language.system'), b.getSnapshot().t('language.system'))
  for (const w of windows) assert.deepEqual(w.root, { lang: 'he', dir: 'rtl' })
  await Promise.all([a.setLanguage('ja'), b.setLanguage('ar'), a.setLanguage('pl')])
  assert.equal(notifications, 4)
  assert.deepEqual(mainUpdates, ['he', 'ja', 'ar', 'pl'])
  stop()
  system = ['fa']
  main.refresh()
  assert.equal(getMainLocale(), 'pl')
  for (const w of windows) assert.deepEqual(w.root, { lang: 'pl', dir: 'ltr' })
  const restart = new SettingsStore(dir)
  assert.equal((await restart.get()).language, 'pl')
  const source = readFileSync(file, 'utf8')
  writeFileSync(file, source + ' ')
  await assert.rejects(b.setLanguage('ur'))
  assert.equal(a.getSnapshot().preference, 'pl')
  assert.equal(b.getSnapshot().locale, 'pl')
  assert.equal(getMainLocale(), 'pl')
  writeFileSync(file, source)
  await assert.rejects(bridge.set('unknown' as never))
  await b.setLanguage('system')
  assert.equal(main.refresh().preference, 'system')
  assert.equal(a.getSnapshot().locale, 'fa')
  assert.equal(notifications, 4)
  assert.equal((await new SettingsStore(dir).get()).language, 'system')
  await settings.update({ language: 'en' })
  assert.equal(a.getSnapshot().preference, 'en')
  await settings.reset()
  assert.equal(b.getSnapshot().locale, 'fa')
  await a.setLanguage('fa')
  assert.equal(b.getSnapshot().preference, 'fa')
  await a.setLanguage('system')
  assert.equal(b.getSnapshot().preference, 'system')
  assert.deepEqual(mainUpdates.slice(-3), ['fa', 'en', 'fa'])
})

test('slow startup and out-of-order responses cannot overwrite newer broadcasts', async () => {
  const client = createLanguageClient(['fr'])
  let send!: (state: LanguageSnapshot) => void
  const stale: LanguageSnapshot = { preference: 'system', locale: 'fr', revision: 0 }
  const root = { lang: '', dir: '' }
  const disconnect = client.connect({
    onChange(cb) { send = cb; return () => {} },
    get: async () => stale,
    set: async () => ({ preference: 'ja', locale: 'ja', revision: 1 })
  }, root)
  const read = client.refresh()
  const save = client.setLanguage('ja')
  send({ preference: 'ur', locale: 'ur', revision: 2 })
  await Promise.all([read, save])
  assert.deepEqual(root, { lang: 'ur', dir: 'rtl' })
  assert.equal(client.getSnapshot().preference, 'ur')
  disconnect()
})

test('recreating settings and the main controller restores every choice and re-resolves system mode', async ctx => {
  const dir = profile(ctx)
  async function boot(system: string) {
    const settings = new SettingsStore(dir)
    await settings.init()
    const language = createMainLanguage(settings, () => [system], () => {})
    return { settings, language }
  }
  let app = await boot('zh-Hant')
  assert.equal(app.language.refresh().locale, 'zh-TW')
  for (const code of SUPPORTED_LOCALE_CODES) {
    await app.settings.update({ language: code })
    app.language.dispose()
    app = await boot(code === 'en' ? 'ja' : 'en')
    assert.deepEqual(app.language.refresh(), { preference: code, locale: code, revision: 0 })
    assert.equal(getMainLocale(), code)
  }
  await app.settings.update({ language: 'system' })
  app.language.dispose()
  app = await boot('ur-PK')
  assert.deepEqual(app.language.refresh(), { preference: 'system', locale: 'ur', revision: 0 })
  app.language.dispose()
})

test('native locale notification reruns system detection only in system mode and is released', async ctx => {
  const settings = new SettingsStore(profile(ctx))
  await settings.init()
  const states: LanguageSnapshot[] = []
  let current = 'en-US'
  let refresh!: () => void
  let removed = false
  const controller = createMainLanguage(settings, () => [current], state => states.push(state))
  ctx.after(controller.dispose)
  const stop = watchSystemLanguage(controller.refresh, {
    subscribeLocalNotification(event, callback) {
      assert.equal(event, 'NSCurrentLocaleDidChangeNotification')
      refresh = () => callback(event!, {}, '')
      return 0
    },
    unsubscribeLocalNotification(id) { assert.equal(id, 0); removed = true }
  })
  current = 'bn-BD'
  refresh()
  await settings.update({ language: 'tr' })
  current = 'th-TH'
  refresh()
  assert.equal(getMainLocale(), 'tr')
  await settings.update({ language: 'system' })
  assert.deepEqual(states.map(state => state.locale), ['bn', 'tr', 'th'])
  stop()
  assert.ok(removed)
})
