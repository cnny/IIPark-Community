import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { test } from 'node:test'
import type { Menu, MenuItemConstructorOptions as Item } from 'electron'
import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { productName } from '../src/main/edition.js'
import { MAIN_MESSAGES, promptText, setMainLocale, t, tMain, type MainTranslationKey } from '../src/main/i18n.js'
import { nativeLabels } from '../src/main/native-messages.js'
import { applicationMenu, bindNativeLanguage, briefingText, installDialog, trayMenu, windowTitle } from '../src/main/native-ui.js'
import { buildCodexInput, formatCodexCollabToolTitle, getCodexNativeCommands } from '../src/main/agents/codex-adapter.js'
import { parseAcpCommands } from '../src/main/agents/agy-adapter.js'

const original = new Set(['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'pt-BR', 'fr', 'de', 'it', 'ru', 'ar'])
const keys = Object.keys(MAIN_MESSAGES.en) as MainTranslationKey[]
const vars = (s: string) => (s.match(/\{\{\w+\}\}/g) ?? []).sort()
const literals = ['codex login', '~/.codex', '/logout', 'http://localhost:3100', 'http://', 'https://',
  'sessionId', 'threadId', 'GPT-5', 'IIPark', 'JSON-RPC', 'MCP', 'Markdown']

test('the main registry has 26 distinct dictionaries of 254 keys', () => {
  assert.equal(keys.length, 254)
  assert.equal(Object.keys(MAIN_MESSAGES).length, 26)
  assert.deepEqual(Object.keys(MAIN_MESSAGES).sort(), [...SUPPORTED_LOCALE_CODES].sort())
  assert.equal(new Set(Object.values(MAIN_MESSAGES).map(d => JSON.stringify(keys.map(k => d[k])))).size, 26)
})

for (const locale of SUPPORTED_LOCALE_CODES) {
  test(locale + ': all keys, placeholders, literal commands, implicit and explicit lookups', () => {
    const dict = MAIN_MESSAGES[locale]
    const duplicates = new Map<string, string>()
    setMainLocale(locale)
    assert.deepEqual(Object.keys(dict).sort(), [...keys].sort())
    for (const key of keys) {
      const value = dict[key]
      const base = MAIN_MESSAGES.en[key]
      assert.ok(value.trim() && value !== key, key)
      assert.deepEqual(vars(value), vars(base), key)
      assert.doesNotMatch(value.replace(/\{\{\w+\}\}/g, ''), /[{}]|\uFFFD|\b(?:TODO|FIXME)\b/)
      for (const token of literals) if (base.includes(token)) assert.ok(value.includes(token), key + ' ' + token)
      if (!original.has(locale)) {
        if (key !== 'workspace.appFinder' && key !== 'adapter.tool.subagentCollab.moreTargets') {
          assert.notEqual(value.trim().toLowerCase(), base.trim().toLowerCase(), key)
        }
        if (duplicates.has(value)) assert.equal(base, duplicates.get(value), key)
        duplicates.set(value, base)
      }
      const params = Object.fromEntries(vars(base).map(s => [s.slice(2, -2), '$&例-' + s.slice(2, -2)]))
      const expected = value.replace(/\{\{(\w+)\}\}/g, (_, name) => params[name])
      assert.equal(tMain(key), value, key)
      assert.equal(tMain(key, params), expected, key)
      assert.equal(tMain(key, params, locale), expected, key)
    }
    assert.match(dict['provider.agy.loginHint'], /Ctrl\+D|Strg\+D/)
  })

  test(locale + ': dynamic commands, workflow hints and model-facing input', () => {
    setMainLocale(locale)
    const dict = MAIN_MESSAGES[locale]
    for (const [action, suffix] of Object.entries({
      spawn_agent: 'spawn', send_input: 'sendInput', followup_task: 'followupTask', wait: 'wait',
      close_agent: 'closeAgent', resume_agent: 'resumeAgent', completed: 'completed', interrupted: 'interrupted',
      unknown: 'generic', constructor: 'generic'
    })) {
      const key = 'adapter.tool.subagentCollab.' + suffix
      assert.equal(formatCodexCollabToolTitle(action), dict[(key + 'Plain') as MainTranslationKey])
      assert.equal(formatCodexCollabToolTitle(action, ['Lin']), dict[key as MainTranslationKey].replace('{{detail}}', 'Lin'))
    }
    const workflows = 'goal compact schedule browser plan grill-me teamwork learn boost swarm'.split(' ')
    const commands = parseAcpCommands(workflows.map(name => ({ name })), 'antigravity')
    assert.deepEqual(commands.map(c => c.name), workflows)
    for (const c of commands) {
      const key = 'agy.workflow.' + (c.name === 'grill-me' ? 'grillMe' : c.name)
      assert.equal(c.inputHint, dict[key as MainTranslationKey])
    }
    for (const cmd of getCodexNativeCommands().filter(c => c.name !== 'goal')) {
      assert.equal(cmd.description, dict[('codex.cmd.' + cmd.name + '.desc') as MainTranslationKey])
      assert.equal(cmd.inputHint, dict[('codex.cmd.' + cmd.name + '.hint') as MainTranslationKey])
    }
    const prompt = original.has(locale) ? dict : MAIN_MESSAGES.en
    const body = 'A {{name}} $& 你好'
    const result = buildCodexInput('/sample', body, [], [], [{ id: '1', kind: 'thread', label: 'X', content: body }])
    assert.equal(result[0].text, body + '\n\n' + prompt['adapter.prompt.referencedContext'] + '\n- [' +
      prompt['adapter.prompt.threadTag'] + '] X\n' + body)
    assert.equal(promptText('engine.attachmentOnlyPrompt'), prompt['engine.attachmentOnlyPrompt'])
  })

  test(locale + ': native menu roles, dialogs, notification, title and tray', () => {
    setMainLocale(locale)
    const dict = MAIN_MESSAGES[locale]
    const labels = nativeLabels[locale]
    assert.ok(Object.values(labels).every(value => value.trim()))
    for (const mac of [true, false]) {
      const menu = applicationMenu(mac)
      const items = menu.flatMap(item => item.submenu as Item[])
      for (const item of [...menu, ...items]) {
        if (item.type !== 'separator') assert.ok(item.label && !item.label.includes('{{'))
      }
      assert.equal(menu[1].label, dict['menu.edit'])
      assert.equal(items.find(x => x.role === 'quit')?.label, dict['menu.quit'].replace('IIPark', productName))
      assert.equal(items.find(x => x.role === 'togglefullscreen')?.label, dict['menu.fullScreen'])
      assert.equal(items.find(x => x.role === 'copy')?.label, dict['menu.copy'])
      assert.equal(items.some(x => x.role === 'services'), mac)
    }
    assert.equal(trayMenu(() => {})[0].label, dict['tray.open'].replace('IIPark', productName))
    assert.equal(windowTitle(), productName + ' — ' + t('app.workspace'))
    assert.notEqual(t('app.workspace'), 'app.workspace')
    assert.equal(briefingText(), labels.briefing)
    const dialog = installDialog('Codex', 'source/$&', '/target/{{name}}')
    assert.equal(dialog.message, dict['provider.action.installTitle'].replace('{{name}}', 'Codex'))
    assert.deepEqual(dialog.buttons, [t('common.cancel'), labels.install])
    assert.equal(dialog.detail, labels.source + '  source/$&\n' + labels.destination + '  /target/{{name}}\n' + labels.verify)
    assert.equal(dialog.defaultId, 0)
    assert.equal(dialog.cancelId, 0)
  })
}

test('native menus remain attached during tracking and rebuild once on close, without recreating the tray', async () => {
  const build = (items: Item[]): Menu => Object.assign(new EventEmitter(), {
    items: items.map(item => ({ ...item, submenu: Array.isArray(item.submenu) ? build(item.submenu) : undefined }))
  }) as unknown as Menu
  const menus: Menu[] = []
  const trays: Menu[] = []
  let created = 0, destroyed = 0, opens = 0, title = '', tip = ''
  setMainLocale('en')
  const ui = bindNativeLanguage({
    mac: true, build,
    install: menu => menus.push(menu),
    createTray() {
      created++
      return {
        setContextMenu: menu => { if (menu) trays.push(menu) },
        setToolTip: text => { tip = text },
        destroy: () => { destroyed++ }
      }
    },
    updateTitles: text => { title = text },
    open: () => { opens++ }
  }, true)
  const edit = menus[0].items[1].submenu!
  edit.emit('menu-will-show')
  trays[0].emit('menu-will-show')
  setMainLocale('ar')
  setMainLocale('fil')
  assert.equal(title, windowTitle())
  assert.equal(menus.length, 1)
  edit.emit('menu-will-close')
  await nextTurn()
  assert.equal(menus.length, 1)
  trays[0].emit('menu-will-close')
  await nextTurn()
  assert.equal(menus.length, 2)
  assert.equal(menus[1].items[1].label, MAIN_MESSAGES.fil['menu.edit'])
  assert.equal(tip, MAIN_MESSAGES.fil['tray.localMode'].replace('IIPark', productName))
  assert.equal(created, 1)
  trays[1].items[0].click()
  assert.equal(opens, 1)
  setMainLocale('fil')
  assert.equal(menus.length, 2)
  ui.setTrayVisible(false)
  assert.equal(destroyed, 1)
  ui.setTrayVisible(true)
  assert.equal(created, 2)
  ui.dispose()
  assert.equal(destroyed, 2)
  const count = menus.length
  setMainLocale('ja')
  assert.equal(menus.length, count)
})
