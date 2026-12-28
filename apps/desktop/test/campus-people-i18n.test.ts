import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORTED_LOCALES, SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { catalogs, translate, type Translate } from '../src/shared/i18n.js'
import { campusMessages } from '../src/shared/messages/campus.js'
import { peopleMessages } from '../src/shared/messages/people.js'
import { recordDelegateFailure, type SecretaryDelegateResult } from '../src/main/company/secretary.js'
import { uiError, uiFailure } from '../src/main/ui-error.js'
import { SECRETARY_PRESETS } from '../src/shared/company.js'
import { languageClient, getLanguage } from '../src/renderer/state/i18n.js'
import { profileAction } from '../src/renderer/components/editionPeople.js'
import * as forms from '../src/renderer/components/editionForms.js'
import { commandError, commandErrors, dispatchFailureText, notebookConflict, personaLabel, renderFailure, secretaryTitle } from '../src/renderer/components/peopleText.js'
import { installNotice, providerSource, skillDisplay, skillError, skillFailure } from '../src/renderer/components/skillText.js'
import { ipcError, errorText } from '../src/renderer/state/useLocalizedError.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { displayMeetingLastText, mainErrorName, mainNoticeText, meetingLastText } from '../src/shared/main-display.js'

const files = [
  ...['CampusCanvas.tsx', 'CampusDirectory.tsx', 'environment.tsx', 'pixels.ts', 'edition-scene.tsx', 'audienceWalk.ts'].map(f => 'campus/' + f),
  ...['CampusLocation', 'CampusWeather', 'CampusGuide', 'HireModal', 'SecretaryPicker', 'SecretaryModal',
    'SoulToast', 'StudioDrawer', 'NotebookModal', 'editionForms', 'editionPeople', 'editionProfile', 'useProfileForm',
    'PersonSignal', 'SkillInstalls', 'SkillLibrary'].map(f => 'components/' + f + '.tsx'),
  'components/skillText.ts', 'components/peopleText.ts'
]

test('campus and people resolve their own and shared messages directly for every supported locale', () => {
  const source = files.map(file => readFileSync(new URL('../src/renderer/' + file, import.meta.url), 'utf8')).join('\n')
  const used = new Set(source.match(/(?<=['"])(?:campus|people|app|common|settings|main|projects|providers)\.\w+(?=['"])/g))
  for (const preset of SECRETARY_PRESETS) used.add('people.' + preset.id)
  for (const gender of ['female', 'male', 'nonbinary']) used.add('people.' + gender)
  const all = Object.assign({}, ...catalogs)
  for (const key of used) assert.ok(all[key], key)
  const name = 'أمل {{name}} 老板 <i>literal</i>'
  for (const catalog of [campusMessages, peopleMessages]) {
    assert.ok(catalogs.includes(catalog))
    for (const [key, row] of Object.entries(catalog)) {
      assert.ok(used.has(key), 'unused ' + key)
      assert.deepEqual(Object.keys(row).sort(), [...SUPPORTED_LOCALE_CODES].sort())
      for (const { code } of SUPPORTED_LOCALES) {
        const raw = row[code]
        assert.ok(raw.trim(), key + '/' + code)
        assert.deepEqual(raw.match(/\{\{\w+\}\}/g)?.sort(), row.en.match(/\{\{\w+\}\}/g)?.sort())
        assert.equal(translate(code, key, { name }), raw.replaceAll('{{name}}', name))
        if (!['zh-CN', 'zh-TW', 'ja'].includes(code)) assert.doesNotMatch(raw, /\p{Script=Han}/u)
        if (code !== 'en' && row.en.length > 15) assert.notEqual(raw, row.en, key + '/' + code)
      }
    }
    const dictionaries = SUPPORTED_LOCALES.map(({ code }) => JSON.stringify(Object.values(catalog).map(row => row[code])))
    assert.equal(new Set(dictionaries).size, SUPPORTED_LOCALES.length)
  }
})

test('campus meeting previews localize a marked summary only and keep the animation source stable', () => {
  const text = '已生成会议结论（3 项待派发行动项）。'
  const preview = Object.freeze(meetingLastText({ senderId: 'system', senderRole: 'system', text }))
  const unmarked = [
    { lastText: text },
    ...(['boss', 'employee', 'secretary'] as const).map(senderRole =>
      meetingLastText({ senderId: senderRole, senderRole, text }))
  ]
  assert.ok(preview.lastNotice?.length)
  for (const locale of SUPPORTED_LOCALE_CODES) {
    assert.equal(displayMeetingLastText(locale, preview), mainNoticeText(locale, 'meetingConclusion', '3'))
    for (const raw of unmarked) assert.equal(displayMeetingLastText(locale, raw), text)
    assert.equal(preview.lastText, text)
  }
})

test('notebook reload uses validated application notices and keeps legacy conflict handling', () => {
  const prefix = "Error invoking remote method '" + IIPARK_IPC.COMPANY_COMMAND + "': "
  for (const locale of SUPPORTED_LOCALE_CODES) {
    for (const key of ['noteChanged', 'noteConflict', 'threadLimit'] as const) {
      const marked = mainErrorName(key, locale) + ': ' + mainNoticeText(locale, key, 'SHA conflict · 冲突')
      assert.equal(notebookConflict(new Error(prefix + marked)), key !== 'threadLimit')
      assert.equal(notebookConflict(new Error(marked)), key !== 'threadLimit')
    }
  }
  assert.ok(notebookConflict(new Error('Conflict: notebook has changed since last load.')))
  assert.ok(notebookConflict(new Error('笔记已被更新，请刷新后再保存。')))
  assert.equal(notebookConflict(new Error('API 429')), false)
  for (const key of ['noteChanged', 'noteConflict'] as const) {
    assert.equal(notebookConflict(new Error(prefix + mainErrorName(key, 'fr') + ': API 429')), false)
  }
})

test('marked errors retain distinct sources, values and render locales while opaque text stays intact', () => {
  const channel = "Error invoking remote method '" + IIPARK_IPC.SKILLS_INSTALLS + "': "
  const detail = 'اسم · 路径 {{value}}\nIIPark_extra_enError: literal'
  const dynamic = mainErrorName('noteConflict', 'pt-BR') + ': ' + mainNoticeText('pt-BR', 'noteConflict', detail)
  const fixed = mainErrorName('employee', 'fr') + ': ' + mainNoticeText('fr', 'employee')
  const unknown = channel + 'IIPark_future_enError: not recognized'
  const mismatched = mainErrorName('employee', 'fr') + ': API timeout'
  const opaque = 'HTTP 503 · ' + fixed
  const plain = mainNoticeText('fr', 'employee')
  const sources = ['dynamic reason', 'employee error', 'not recognized', 'API timeout', opaque, plain, fixed]
  const notices = [channel + dynamic, fixed, unknown, mismatched, null, null, null]
  const cached = commandErrors(sources, notices)
  notices.length = 0
  const taggedSkill = skillFailure(new Error(channel + dynamic))
  const legacySkill = skillFailure(new Error(channel + 'Error: 目标文件夹已存在，未覆盖。'))
  const externalSkill = skillFailure(new Error(channel + 'Error: ' + opaque))
  sources.length = 0
  for (const locale of [...SUPPORTED_LOCALE_CODES, 'ar', 'pt-BR', 'fr'] as const) {
    const t: Translate = (key, params, fallback) => translate(locale, key, params, fallback)
    const rendered = mainNoticeText(locale, 'noteConflict', detail)
    assert.equal(cached(t, locale), [rendered, t('main.employee'), 'not recognized', 'API timeout', opaque, plain, fixed].join(' · '))
    assert.equal(errorText(ipcError(unknown)), 'not recognized')
    assert.equal(errorText(ipcError(mismatched)), 'API timeout')
    assert.equal(commandError(locale, plain, fixed), t('main.employee'))
    assert.equal(commandError(locale, fixed), fixed)
    assert.equal(commandError(locale, plain, mismatched), plain)
    assert.equal(commandError(locale, opaque), opaque)
    assert.equal(renderFailure(taggedSkill, t, locale), rendered)
    assert.equal(renderFailure(legacySkill, t, locale), t('people.folder') + ' · ' + t('people.exists'))
    assert.equal(renderFailure(externalSkill, t, locale), opaque)
  }
})

test('live bindings, getters, tagged errors and display-only skill metadata follow the connected client', async context => {
  const root = { lang: '', dir: '' }
  let revision = 0
  context.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'zh-TW' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, root))
  const original = { id: 'orchestration', scope: 'employee' as const, path: 'unchanged', name: '编排工作', description: '原文 <text>' }
  const tagged = mainErrorName('noteChanged', 'en') + ': ' + mainNoticeText('en', 'noteChanged')
  const ipc = "Error invoking remote method '" + IIPARK_IPC.COMPANY_COMMAND + "': " + tagged
  const failure = ipcError(new Error(ipc))
  const detail = '原文 {{name}} · مرحبا'
  const external = 'HTTP 429 · ' + tagged
  const unmarked = mainNoticeText('en', 'noteChanged')
  const reported = Object.freeze([unmarked, external, unmarked, mainNoticeText('ja', 'noteConflict', detail)])
  const errors = commandErrors(reported, [ipc, null, null, mainErrorName('noteConflict', 'ja') + ': ' + reported[3]])
  for (const { code, dir, intlLocale } of SUPPORTED_LOCALES) {
    await languageClient.setLanguage(code)
    const { t } = getLanguage()
    assert.equal(root.dir, dir)
    assert.equal(forms.hireExample, t('people.hireExample'))
    assert.equal(forms.hireHelp, t('people.hireHelp'))
    assert.equal(forms.interviewHint, t('people.interviewHint'))
    assert.equal(profileAction.employee, t('people.profile'))
    assert.ok(profileAction.title.includes(t('people.edit')))
    assert.equal(errorText(failure), t('main.noteChanged'))
    assert.equal(errors(t, code), [t('main.noteChanged'), external, unmarked, t('main.noteConflict', { value: detail })].join(' · '))
    assert.equal(skillDisplay(original), original)
    assert.equal(skillDisplay({ ...original, scope: 'builtin' }).name, t('people.orchestrate'))
    assert.equal(skillError('目标文件夹已存在，未覆盖。'), t('people.folder') + ' · ' + t('people.exists'))
    assert.equal(installNotice('已更新至版本 27。'), t('people.updated') + ' · v27')
    assert.equal(skillError('External · 技能文件已变化，请重新选择。'), 'External · 技能文件已变化，请重新选择。')
    assert.equal(providerSource('Demo · 本机'), 'Demo · ' + t('people.device'))
    assert.equal(personaLabel({ gender: 'nonbinary', age: 27, personality: 'untouched' }),
      [t('people.nonbinary'), t('people.age') + ' ' + (27).toLocaleString(intlLocale)].join(' · '))
  }
  await languageClient.setLanguage('system')
  assert.equal(root.lang, 'zh-TW')
  assert.equal(forms.hireExample, translate('zh-TW', 'people.hireExample'))
})

test('secretary receipts use compact failure indexes and snapshots, never the wording of a reply or title', () => {
  const detail = 'مسار {{name}} · 原文'
  const { error, mainNotice } = uiFailure('employeeUnavailable', detail)
  const result: SecretaryDelegateResult = { taskIds: ['ok'] }
  recordDelegateFailure(result, 0, new Error(mainNotice))
  recordDelegateFailure(result, 2, uiError('employeeUnavailable', new Error('internal'), detail))
  recordDelegateFailure(result, 3, new Error('HTTP 429'))
  assert.deepEqual(result.failedIndexes, [0, 2, 3])
  assert.deepEqual(result.errorNotices, [null, mainNotice, null])
  const cached = commandErrors(result.errors!, result.errorNotices)
  const targetName = '夏 {{value}} أحمد'
  const receipt = Object.freeze({ targetName, error, mainNotice })
  const original = Object.freeze({ role: 'secretary' as const, text: 'Historical receipt', dispatchFailure: receipt })
  for (const locale of SUPPORTED_LOCALE_CODES) {
    const tr: Translate = (key, params) => translate(locale, key, params)
    const reason = mainNoticeText(locale, 'employeeUnavailable', detail)
    assert.equal(cached(tr, locale), [mainNotice, reason, 'HTTP 429'].join(' · '))
    assert.equal(commandErrors([])(tr, locale), '')
    const headline = tr('people.directFailed', { name: '\u2068' + targetName + '\u2069' })
    assert.equal(dispatchFailureText(original, tr, locale), headline + '\n' + reason)
    assert.equal(dispatchFailureText({ ...original, dispatchFailure: { targetName, mainNotice } }, tr, locale), headline + '\n' + reason)
    assert.equal(dispatchFailureText({ ...original, role: 'system' }, tr, locale), headline + '\n' + reason)
    assert.equal(dispatchFailureText({ ...original, dispatchFailure: { targetName, error: mainNotice } }, tr, locale),
      headline + '\n' + mainNotice)
    assert.equal(dispatchFailureText({ ...original, dispatchFailure: { targetName } }, tr, locale), headline + '\n' + tr('common.retry'))
    assert.equal(dispatchFailureText({ ...original, role: 'boss' }, tr, locale), undefined)
    assert.equal(dispatchFailureText({ ...original, response: { id: 'model', blocks: [] } }, tr, locale), undefined)
    assert.equal(dispatchFailureText({ role: 'secretary' }, tr, locale), undefined)
    for (const title of ['新对话', 'New thread', '招聘面试', 'Interview']) {
      const isNew = title === '新对话' || title === 'New thread'
      assert.equal(secretaryTitle({ title }, tr), title)
      assert.equal(secretaryTitle({ title, titleKind: isNew ? 'new' : 'interview' }, tr), tr(isNew ? 'people.newChat' : 'campus.interview'))
      assert.equal(secretaryTitle({ title, titleKind: isNew ? 'interview' : 'new' }, tr), title)
    }
    assert.equal(secretaryTitle({ title: '自定义', titleKind: 'new' }, tr), '自定义')
  }
  assert.equal(original.text, 'Historical receipt')
})
