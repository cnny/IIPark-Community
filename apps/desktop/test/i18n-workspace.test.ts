import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { SUPPORTED_LOCALES } from '@iipark/protocol'
import { catalogs, translate } from '../src/shared/i18n.js'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { mainErrorName, mainNoticeText } from '../src/shared/main-display.js'
import { projectsMessages } from '../src/shared/messages/projects.js'
import { workspaceMessages } from '../src/shared/messages/workspace.js'
import { browserMessages } from '../src/shared/messages/browser.js'
import { gitMessages } from '../src/shared/messages/git.js'
import { mainMessages } from '../src/shared/messages/main.js'
import { languageClient } from '../src/renderer/state/i18n.js'
import { ipcError, errorText } from '../src/renderer/state/useLocalizedError.js'
import { turnFailure, uiError } from '../src/main/ui-error.js'

const opaque = '文件 {{value}} العربية $&\nError: <a>'

test('project, workspace, Git and browser messages are registered with complete slots', () => {
  const all = Object.assign({}, ...catalogs)
  const keys = new Set<string>()
  for (const file of ['TaskBrowser', 'GitReview', 'ProjectLibraryDrawer', 'WorkspaceFiles', 'WorkspacePanel']) {
    const source = readFileSync(new URL('../src/renderer/components/' + file + '.tsx', import.meta.url), 'utf8')
    for (const [, key] of source.matchAll(/['"]((?:projects|workspace|browser|git|app|common|main|providers|people)\.\w+)['"]/g)) {
      assert.ok(all[key], file + '/' + key)
      keys.add(key)
    }
  }
  assert.ok(catalogs.includes(mainMessages))
  for (const messages of [projectsMessages, workspaceMessages, browserMessages, gitMessages]) {
    assert.ok(catalogs.includes(messages))
    const rows = Object.values(messages)
    assert.equal(new Set(SUPPORTED_LOCALES.map(({ code }) => JSON.stringify(rows.map(row => row[code])))).size, SUPPORTED_LOCALES.length)
    for (const [key, row] of Object.entries(messages)) {
      assert.ok(keys.has(key), key)
      const positions = (text: string) => text.match(/\{\{\w+\}\}/g) ?? []
      for (const { code } of SUPPORTED_LOCALES) {
        assert.ok(row[code]?.trim(), key + '/' + code)
        assert.deepEqual(positions(row[code]), positions(row.en), key + '/' + code)
        assert.equal(translate(code, key, { value: opaque }), row[code].replaceAll('{{value}}', () => opaque))
      }
    }
  }
})

test('cached IPC errors change language without interpreting plain or external text', async ctx => {
  let revision = 0
  ctx.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  const body = mainNoticeText('en', 'listRead', opaque)
  const notice = mainErrorName('listRead', 'en') + ': ' + body
  const message = ipcError(Error("Error invoking remote method '" + IIPARK_IPC.WORKSPACE_PANEL + "': " + notice))
  const raw = ipcError(Error(body))
  const commit = turnFailure(uiError('diffChanged', Error('stale')))
  const git = turnFailure(Error(opaque))
  assert.ok(commit.mainNotice)
  assert.equal(git.mainNotice, undefined)
  const cachedCommit = ipcError(commit.mainNotice)
  const foreign = ipcError(Error("Error invoking remote method 'other': " + notice))
  assert.equal(typeof foreign, 'string')
  assert.equal(typeof ipcError(Error(mainErrorName('fileMissing', 'en') + ': ' + body)), 'string')
  for (const { code } of SUPPORTED_LOCALES) {
    await languageClient.setLanguage(code)
    assert.equal(errorText(message), mainNoticeText(code, 'listRead', opaque))
    assert.equal(errorText(cachedCommit), mainNoticeText(code, 'diffChanged'))
    assert.equal(errorText(git.error), opaque)
    assert.equal(errorText(raw), body)
    assert.equal(errorText(notice), notice)
  }
})
