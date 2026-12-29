import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import fs, { mkdir, mkdtemp, realpath, rm, truncate, writeFile } from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import type { IpcMain } from 'electron'
import ts from 'typescript'
import { SUPPORTED_LOCALE_CODES } from '@iipark/protocol'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { getMainLocale, setMainLocale, tMain } from '../src/main/i18n.js'
import { registerIIParkIpc } from '../src/main/runtime.js'
import { readWorkspaceFilePreview } from '../src/main/workspace/inspector.js'
import { getNotice } from '../src/main/ui-error.js'
import { languageClient } from '../src/renderer/state/i18n.js'
import { errorText, ipcError, resultError } from '../src/renderer/state/useLocalizedError.js'
import * as api from '../src/shared/iipark-api.js'
import { captureMainMessage, mainNoticeText } from '../src/shared/main-display.js'

// Run the actual preload methods and runtime handlers. Only simulate Electron's
// transport, which stringifies a rejected Error (including its name).
function desktopBridge(agentEngine: LocalAgentEngine, runtime: object = {}) {
  const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>()
  const sender = { mainFrame: {} }
  const event = { sender, senderFrame: sender.mainFrame }
  registerIIParkIpc({ handle: (id, fn) => { handlers.set(id, fn) } },
    { agentEngine, getMainWindow: () => ({ webContents: sender }), ...runtime } as never, {} as never)
  const ipcRenderer = {
    async invoke(id: string, ...args: unknown[]) {
      const handler = handlers.get(id)
      assert.ok(handler, id)
      try { return structuredClone(await handler(event as never, ...args)) }
      catch (error) { throw new Error("Error invoking remote method '" + id + "': " + String(error)) }
    }
  }
  let bridge!: api.IIParkDesktopApi
  const contextBridge = {
    exposeInMainWorld(name: string, value: api.IIParkDesktopApi) {
      assert.equal(name, 'iipark')
      bridge = value
    }
  }
  const source = readFileSync(new URL('../src/preload/index.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
  } })
  runInNewContext(outputText, {
    exports: {}, process: { platform: process.platform }, window: { addEventListener() {} },
    require(id: string) {
      if (id === 'electron') return { contextBridge, ipcRenderer }
      if (id === '../shared/iipark-api.js') return api
      if (id === './edition-login.js') return { editionLogin: {} }
      assert.fail(id)
    }
  })
  return bridge
}

test('response preview preserves only app failures through runtime, preload and renderer language changes', async t => {
  const before = getMainLocale()
  t.after(() => { setMainLocale(before) })
  setMainLocale('es')
  let revision = languageClient.getSnapshot().revision
  t.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  const root = await mkdtemp(join(tmpdir(), 'preview-notices-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dir = join(root, 'allowed')
  await mkdir(dir)
  const office = 'office-00000000-0000-0000-0000-000000000000'
  const image = join(dir, office + '-ok.png')
  const outside = join(root, 'outside.png')
  const large = join(dir, 'large.png')
  const svg = join(dir, 'blocked.svg')
  for (const file of [image, outside, large, svg]) await writeFile(file, 'test')
  await truncate(large, 64 * 1024 * 1024 + 1)
  const paths = { scratchDir: dir, attachmentsDir: dir, spaceKey: 'personal' }
  const chat = { id: 'chat', spaceKey: 'personal', agentType: 'codex', workspacePath: dir }
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    sessions: new Map([[chat.id, chat]]), workspaceOptions: {},
    canUseSpace: () => true, accountId: () => 'other',
    spaceManager: { getActiveSpaceKey: () => 'personal', getPaths: () => paths }
  })
  const { previewImage, previewVisualization } = desktopBridge(engine).sessions
  const between = join(dir, 'above-workspace-limit.png')
  await writeFile(between, '')
  await truncate(between, 5 * 1024 * 1024 + 1)
  const workspacePreview = await readWorkspaceFilePreview(dir, between)
  assert.equal(workspacePreview.error, tMain('workspace.imageTooLarge'))
  assert.equal(workspacePreview.kind, 'binary')
  assert.equal((await previewImage(chat.id, between)).mimeType, 'image/png')
  for (const id of [chat.id, office]) {
    assert.equal((await previewImage(id, image)).previewDataUrl, 'data:image/png;base64,dGVzdA==')
  }
  assert.equal(await previewVisualization(chat.id, outside), null)
  const rejected = async (request: Promise<unknown>) => {
    try { await request } catch (error) {
      assert.ok(error instanceof Error)
      return error
    }
    return assert.fail('preview unexpectedly succeeded')
  }
  const errors = [
    [await rejected(previewImage('missing', image)), 'engine.sessionNotFound'],
    [await rejected(previewImage(chat.id, outside)), 'workspace.outsideRoot'],
    [await rejected(previewImage(chat.id, svg)), 'workspace.outsideRoot'],
    [await rejected(previewImage(office, large)), 'workspace.outsideRoot'],
    [await rejected(previewImage(office, join(dir, office + '-missing.png'))), 'workspace.outsideRoot'],
  ] as const
  const oversized = []
  for (const file of [large, join(dir, 'audio.mp3'), join(dir, 'video.mp4')]) {
    if (file !== large) {
      await writeFile(file, '')
      await truncate(file, 64 * 1024 * 1024 + 1)
    }
    const failure = await rejected(previewImage(chat.id, file))
    assert.ok(captureMainMessage(failure))
    oversized.push(ipcError(failure))
  }
  chat.workspacePath = root
  const invalidRoot = await rejected(previewVisualization(chat.id, image))
  chat.workspacePath = dir
  const saved = [...errors, [invalidRoot, 'workspace.outsideRoot'] as const].map(([error, key]) => {
    assert.ok(captureMainMessage(error))
    return { display: ipcError(error), key }
  })
  // The background utility shares the resolver and must still get a plain Error.
  const plain = await rejected(engine['resolveResponseFile'](paths as never, outside, 'codex', null))
  assert.equal(plain.message, tMain('workspace.outsideRoot'))
  assert.equal(getNotice(plain), undefined)
  const owned = await rejected(engine.previewGeneratedImage(chat.id, outside))
  assert.equal(owned.message, plain.message)
  assert.equal(owned.name, 'Error')
  assert.equal(getNotice(owned)?.key, 'outsideRoot')
  // Same words, different origin. A dependency failure must not be relabeled.
  const external = new Error(owned.message)
  Object.assign(engine, { accountId: () => { throw external } })
  assert.equal(await rejected(engine.previewGeneratedImage(chat.id, image)), external)
  const unmarked = await rejected(previewImage(chat.id, image))
  assert.equal(captureMainMessage(unmarked), undefined)
  const original = ipcError(unmarked)
  for (const locale of [...SUPPORTED_LOCALE_CODES, 'es'] as const) {
    await languageClient.setLanguage(locale)
    for (const failure of oversized) {
      assert.equal(errorText(failure), mainNoticeText(locale, 'mediaTooLarge'))
      assert.match(errorText(failure), /64 MiB/)
      assert.notEqual(errorText(failure), tMain('workspace.imageTooLarge', undefined, locale))
    }
    for (const { display, key } of saved) assert.equal(errorText(display), tMain(key, undefined, locale))
    assert.equal(errorText(original), external.message)
  }
})

test('employee chat replacement and stale sidebar actions keep only engine-owned IPC notices', async t => {
  const previous = getMainLocale()
  t.after(() => { setMainLocale(previous) })
  setMainLocale('en')
  const chat = { id: 'old', employeeHomeChat: true, employeeChatBotId: 'bot', spaceKey: 'personal',
    status: 'idle', messages: [], queuedMessages: [{ id: 'q', text: 'Original' }] }
  const next = { ...chat, id: 'new', queuedMessages: [] }
  const sessions = new Map([[chat.id, chat]])
  const engine: LocalAgentEngine = Object.assign(Object.create(LocalAgentEngine.prototype), {
    sessions, init: async () => {}, listBotSessionsSync: () => [chat],
    openSession: async () => {
      // A queued request starts after the initial Home check, before queue transfer.
      chat.status = 'running'
      sessions.set(next.id, next)
      return { session: next }
    },
    saveSessionNow: async () => {}
  })
  let dependency: Error | undefined
  const api = desktopBridge(engine, {
    canUseActiveAgentSpace: () => true,
    companyFor: () => ({
      ensureLoaded: async () => { if (dependency) throw dependency },
      people: { getEmployee: () => ({ botId: 'bot' }), withBotLifecycleLock: (_: string, fn: () => unknown) => fn() }
    })
  }).sessions
  const replace = () => api.openHomeChat('personal', 'bot', chat.id)
  const stale = () => api.manageEmployeeChat('personal', 'bot', 'gone', { action: 'pin', pinned: true })
  const rejected = async (call: () => Promise<unknown>, owned: boolean) => {
    try { await call() } catch (error) {
      assert.equal(!!captureMainMessage(error), owned)
      return ipcError(error)
    }
    return assert.fail('action unexpectedly succeeded')
  }
  const busy = await rejected(replace, true)
  assert.deepEqual(chat.queuedMessages, [{ id: 'q', text: 'Original' }])
  assert.deepEqual(next.queuedMessages, [])
  const missing = await rejected(stale, true)
  dependency = new Error(tMain('engine.busySend'))
  const rawBusy = await rejected(replace, false)
  dependency = new Error(tMain('engine.sessionNotFound'))
  const rawMissing = await rejected(stale, false)
  let revision = languageClient.getSnapshot().revision
  t.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const locale of [...SUPPORTED_LOCALE_CODES, 'en'] as const) {
    await languageClient.setLanguage(locale)
    assert.equal(errorText(busy), tMain('engine.busySend', undefined, locale))
    assert.equal(errorText(missing), tMain('engine.sessionNotFound', undefined, locale))
    assert.equal(errorText(rawBusy), tMain('engine.busySend', undefined, 'en'))
    assert.equal(errorText(rawMissing), tMain('engine.sessionNotFound', undefined, 'en'))
  }
})

test('workspace panel detects file changes after validation and leaves identical external diagnostics literal', async t => {
  const previous = getMainLocale()
  t.after(() => { setMainLocale(previous) })
  setMainLocale('en')
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'panel-notices-')))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const engine = { panelProjectRoot: () => dir } as unknown as LocalAgentEngine
  const panel = desktopBridge(engine, { spaceManager: { getActiveSpaceKey: () => 'personal' },
    projectStore: { getSync: () => ({ name: 'project' }) } }).panel
  const [root] = await panel.roots({ projectId: 'project' })
  assert.ok(root)
  const files = ['folder', 'linked', 'external', 'literal', 'removed'].map(name => join(dir, name + '.txt'))
  for (const file of files) await writeFile(file, 'sample')
  const raw = tMain('workspace.outsideRoot')
  const literal = tMain('workspace.pathIsDirectory')
  // The panel checks a regular file synchronously. Reproduce a change during
  // the inspector's async read, without bypassing the real panel guard.
  const stat = fs.stat
  const hook = t.mock.method(fs, 'stat', async (file: string) => {
    if (file === files[0]) {
      await fs.rename(file, file + '.old')
      await mkdir(file)
    } else if (file === files[1]) await fs.link(file, file + '.link')
    else if (file === files[2]) throw new Error(raw)
    else if (file === files[3]) throw new Error(literal)
    else if (file === files[4]) await fs.rename(file, file + '.old')
    return stat(file)
  })
  syncBuiltinESMExports()
  t.after(() => { hook.mock.restore(); syncBuiltinESMExports() })
  const results = []
  for (const file of files) {
    const result = await panel.preview(root, file)
    assert.equal(result.ok, false)
    assert.equal(result.path, file)
    results.push(result)
  }
  assert.equal(results[0]!.error, literal)
  assert.equal(results[1]!.error, raw)
  assert.match(results[4]!.error!, /ENOENT/)
  for (const result of results.slice(2)) assert.ok(!Object.hasOwn(result, 'mainNotice'))
  const opened = results.map(result => resultError(result.error, result.mainNotice))
  let revision = languageClient.getSnapshot().revision
  t.after(languageClient.connect({
    get: async () => ({ preference: 'system', locale: 'en', revision }),
    set: async preference => ({ preference, locale: preference === 'system' ? 'en' : preference, revision: ++revision }),
    onChange: () => () => {}
  }, { lang: '', dir: '' }))
  for (const locale of [...SUPPORTED_LOCALE_CODES, 'en'] as const) {
    await languageClient.setLanguage(locale)
    const folder = tMain('workspace.pathIsDirectory', undefined, locale)
    assert.ok(folder.trim())
    assert.deepEqual(opened.map(errorText), [folder, tMain('workspace.outsideRoot', undefined, locale),
      raw, literal, results[4]!.error])
  }
})
