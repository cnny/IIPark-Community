import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { SUPPORTED_LOCALES } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { commonMessages } from '../src/shared/messages/common.js'
import { appMessages } from '../src/shared/messages/app.js'
import { providersMessages } from '../src/shared/messages/providers.js'
import { settingsMessages } from '../src/shared/messages/settings.js'
import { shortcutActions, shortcutError, shortcutLabels } from '../src/shared/shortcuts.js'
import { getLanguage, languageClient } from '../src/renderer/state/i18n.js'
import { period, percentage, quotaTime } from '../src/renderer/components/campusQuota.js'
import { renderQuotaSummary } from '../src/renderer/components/quotaSummary.js'
import { createTimeFormatter } from '../src/renderer/state/logic.js'
import { STATE_TEXT, ROBOT_STATE } from '../src/renderer/state/taskDetail.js'

test('business messages resolve in every language and preserve opaque values', () => {
  const messages = Object.assign({}, ...catalogs)
  const files = [
    'renderer/App.tsx', 'shared/shortcuts.ts',
    ...['taskDetail', 'bossChats', 'store', 'shortcuts', 'employeeSession'].map(file => 'renderer/state/' + file + '.ts'),
    ...['SettingsModal', 'ShortcutSettings', 'ProviderAccounts', 'ProviderButtons', 'IIParkSelect',
      'ModelPicker', 'PowerStation', 'EmployeeDefaults'].map(file => 'renderer/components/' + file + '.tsx'),
    'renderer/components/campusQuota.ts', 'renderer/components/quotaSummary.ts'
  ]
  const keys = new Set<string>()
  for (const file of files) {
    const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
    for (const [, key] of source.matchAll(/['"]((?:providers|settings|common|app)\.\w+)['"]/g)) keys.add(key)
  }
  for (const module of [commonMessages, appMessages, providersMessages, settingsMessages]) {
    assert.ok(catalogs.includes(module))
    const rows = Object.values(module)
    // Individual terms can coincide, but no language should be a copied dictionary.
    const dictionaries = SUPPORTED_LOCALES.map(({ code }) => JSON.stringify(rows.map(row => row[code])))
    assert.equal(new Set(dictionaries).size, SUPPORTED_LOCALES.length)
  }
  for (const key of ['common.cancel', 'app.dispatch', 'providers.via', 'settings.conflict']) assert.ok(keys.has(key))
  const value = '王 {{value}} العربية <b>hello</b>'
  const name = '代理 {{value}} {{name}}'
  for (const key of keys) {
    assert.ok(messages[key], key)
    for (const { code } of SUPPORTED_LOCALES) {
      const raw = messages[key][code]
      assert.ok(raw?.trim(), key + '/' + code)
      const expected = raw.replace(/\{\{(name|value)\}\}/g, (_match: string, slot: string) => slot === 'name' ? name : value)
      assert.equal(translate(code, key, { value, name }), expected)
    }
  }
  for (const action of shortcutActions) assert.ok(messages[shortcutLabels[action]])
  assert.equal(shortcutError('F5'), 'settings.reserved')
  assert.equal(shortcutError('KeyQ'), 'settings.combo')
  assert.equal(shortcutError('Space'), undefined)
})

test('existing time formatter, states and quota text use the latest locale', async ctx => {
  const stamp = Date.UTC(2026, 2, 12, 10, 50)
  const options = { month: 'long', day: 'numeric' } as const
  const format = createTimeFormatter(options)
  let revision = 0
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const { code, intlLocale } of SUPPORTED_LOCALES) {
    await languageClient.setLanguage(code)
    const { t } = getLanguage()
    assert.equal(format(new Date(stamp).toISOString()), new Intl.DateTimeFormat(intlLocale, options).format(stamp))
    assert.equal(STATE_TEXT.completed, t('common.done'))
    assert.equal(ROBOT_STATE.queued, t('common.queued'))
    assert.equal(period(60), (1).toLocaleString(intlLocale, { style: 'unit', unit: 'hour', unitDisplay: 'short' }))
    assert.equal(period(10080), (7).toLocaleString(intlLocale, { style: 'unit', unit: 'day', unitDisplay: 'short' }))
    assert.equal(percentage(54), (0.54).toLocaleString(intlLocale, { style: 'percent' }))
    assert.ok(quotaTime(stamp).length)
    assert.equal(renderQuotaSummary(), t('providers.noData'))
  }
})
