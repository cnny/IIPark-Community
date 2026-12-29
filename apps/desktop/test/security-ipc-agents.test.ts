import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, linkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { IIPARK_IPC } from '../src/shared/iipark-api.js'
import { IPC_CHANNELS, type AppSettings, type LocalSession, type Project } from '../src/shared/types.js'
import { isCliBinaryReference } from '../src/shared/agents.js'
import { parseIIParkDeepLink } from '../src/shared/cloud-host.js'
import { editionPrivilegedSchemes, productName } from '../src/main/edition.js'
import {
  buildMainWindowCsp,
  createMainFrameGuard,
  createTrustedIpc,
  detectSensitiveAgentConfigChanges,
  isAllowedMainWindowNavigation,
  resolveTrustedDevServerUrl
} from '../src/main/ipc-guard.js'
import { applicationMenu } from '../src/main/native-ui.js'
import {
  hardenElectronUpdater,
  parseTrustedUpdateFeed,
  registerDesktopUpdates,
  resolveUpdatePolicy,
  type ElectronUpdaterLike
} from '../src/main/updates.js'
import { createMainLanguage } from '../src/main/language.js'
import { registerCompanyIpc } from '../src/main/company/ipc.js'
import { registerIIParkIpc } from '../src/main/runtime.js'
import { DEFAULT_APP_SETTINGS, SettingsStore } from '../src/main/settings/store.js'
import { mergeSearchPaths } from '../src/main/agents/agent-environment.js'
import { isAllowedGuestSubframeUrl } from '../src/main/browser/commands.js'
import { EmployeeBrowser } from '../src/main/browser/host.js'
import { promptNotice } from '../src/shared/main-display.js'
import { releasePreview } from '../src/main/workspace/preview.js'
import { handleFileLinkAction } from '../src/main/workspace/inspector.js'
import { gitRemote, isSafeGitBranchRef } from '../src/main/workspace/git-review.js'
import {
  extractFileChangeApprovalPaths,
  isPathWithinDir
} from '../src/main/agents/codex-adapter.js'
import {
  AcpAgentAdapter,
  isOfficeTurnCall,
  shouldInjectAcpComputerToken
} from '../src/main/agents/agy-adapter.js'
import { isSafeAutoApproveSubagentMcpToolCall } from '../src/shared/knowledge-extraction.js'
import {
  classifyHumanOnlyApproval,
  clearHumanOnlyApproval,
  markHumanOnlyApproval
} from '../src/main/agents/approval-policy.js'
import { activeTimeout, MAX_ACTIVE_TIMEOUT_STEP_MS } from '../src/main/agents/active-timeout.js'
import {
  LocalAgentEngine,
  MAX_INLINE_MEDIA_BYTES,
  estimateBase64DecodedBytes
} from '../src/main/agents/engine.js'
import { SubagentMcpServer } from '../src/main/agents/subagent-mcp-server.js'
import { readLoginPrompt } from '../src/main/agents/orca-accounts/sign-in-prompts.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import { MAX_SKILL_BUNDLE_FILE_BYTES, snapshotSkill } from '../src/main/skill-bundle.js'
import { hasValidOwnerQuote, readOwnerFeedback } from '../src/main/agents/owner-feedback.js'
import { OFFICE_TOOLS } from '../src/shared/employees.js'

function makeTempDir(t: TestContext, prefix = 'iipark-sec-'): string {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), prefix)))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function sendRawHttp(options: {
  port: number
  method?: string
  path?: string
  headers?: Record<string, string>
  body?: string
}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method ?? 'POST',
        path: options.path ?? '/mcp',
        headers: options.headers ?? {}
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

// ─── 1. F-07 & Electron Main Hardening (Navigation, Dev Server, CSP, Menu) ──

test('F-07: editionPrivilegedSchemes returns edition-appropriate privileged schemes', () => {
  const schemes = editionPrivilegedSchemes()
  if (productName === 'IIPark Community') {
    assert.deepEqual(schemes, [])
  } else {
    assert.equal(schemes.length, 1)
    assert.equal(schemes[0]?.scheme, 'iipark-room')
    assert.deepEqual(schemes[0]?.privileges, {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    })
  }
})

test('ELEC-02: dev server URL is blocked when packaged and restricted to loopback when unpackaged', () => {
  assert.equal(resolveTrustedDevServerUrl('http://localhost:5173', true), null)
  assert.equal(resolveTrustedDevServerUrl('http://127.0.0.1:5173', true), null)
  assert.equal(resolveTrustedDevServerUrl('https://attacker.example', false), null)
  assert.equal(resolveTrustedDevServerUrl('http://192.168.1.50:5173', false), null)
  assert.equal(resolveTrustedDevServerUrl('http://user:pass@localhost:5173', false), null)
  assert.equal(resolveTrustedDevServerUrl('file:///etc/passwd', false), null)

  assert.equal(resolveTrustedDevServerUrl('http://localhost:5173/app', false)?.origin, 'http://localhost:5173')
  assert.equal(resolveTrustedDevServerUrl('http://127.0.0.1:5173', false)?.origin, 'http://127.0.0.1:5173')
  assert.equal(resolveTrustedDevServerUrl('http://[::1]:5173', false)?.origin, 'http://[::1]:5173')
})

test('ELEC-02: will-navigate enforces exact parsed origin and physical dist/renderer containment', (t) => {
  const root = makeTempDir(t)
  const rendererDir = path.join(root, 'dist', 'renderer')
  const outsideFile = path.join(root, 'secret.html')
  mkdirSync(rendererDir, { recursive: true })
  writeFileSync(path.join(rendererDir, 'index.html'), '<html></html>')
  writeFileSync(outsideFile, '<html>secret</html>')
  if (process.platform !== 'win32') {
    symlinkSync(outsideFile, path.join(rendererDir, 'escape.html'))
  }

  const opts = { rendererDir, devServerOrigin: 'http://localhost:5173' }
  assert.equal(isAllowedMainWindowNavigation('http://localhost:5173/', opts), true)
  assert.equal(isAllowedMainWindowNavigation('http://localhost:5173/settings?tab=1', opts), true)
  // Prefix bypasses that .startsWith(allowedOrigin) previously accepted MUST fail:
  assert.equal(isAllowedMainWindowNavigation('http://localhost:5173.attacker.example/', opts), false)
  assert.equal(isAllowedMainWindowNavigation('http://localhost:5173@attacker.example/', opts), false)
  assert.equal(isAllowedMainWindowNavigation('https://localhost:5173/', opts), false)
  assert.equal(isAllowedMainWindowNavigation('http://localhost:5174/', opts), false)
  assert.equal(isAllowedMainWindowNavigation('javascript:alert(1)', opts), false)

  const indexUrl = new URL(`file://${path.join(rendererDir, 'index.html')}`).href
  const traversalUrl = new URL(`file://${path.join(rendererDir, '..', '..', 'secret.html')}`).href
  assert.equal(isAllowedMainWindowNavigation(indexUrl, { rendererDir, devServerOrigin: null }), true)
  assert.equal(isAllowedMainWindowNavigation(traversalUrl, { rendererDir, devServerOrigin: null }), false)
  if (process.platform !== 'win32') {
    const symlinkUrl = new URL(`file://${path.join(rendererDir, 'escape.html')}`).href
    assert.equal(isAllowedMainWindowNavigation(symlinkUrl, { rendererDir, devServerOrigin: null }), false)
  }
})

test('ELEC-02 & ELEC-06: main-window CSP and toggleDevTools packaging gate', () => {
  const prodCsp = buildMainWindowCsp({ isPackaged: true, devServerOrigin: 'http://localhost:5173' })
  assert.match(prodCsp, /default-src 'none'/)
  assert.match(prodCsp, /frame-ancestors 'none'/)
  assert.match(prodCsp, /object-src 'none'/)
  assert.match(prodCsp, /form-action 'none'/)
  assert.doesNotMatch(prodCsp, /localhost:5173/)
  assert.doesNotMatch(prodCsp, /ws:/)

  const devCsp = buildMainWindowCsp({ isPackaged: false, devServerOrigin: 'http://localhost:5173' })
  assert.match(devCsp, /ws:\/\/localhost:5173/)
  assert.match(devCsp, /http:\/\/localhost:5173/)

  const packagedItems = applicationMenu(true, false).flatMap(m => (m.submenu as Array<{ role?: string }>) ?? [])
  assert.equal(packagedItems.some(i => i.role === 'toggleDevTools'), false)
  const devItems = applicationMenu(true, true).flatMap(m => (m.submenu as Array<{ role?: string }>) ?? [])
  assert.equal(devItems.some(i => i.role === 'toggleDevTools'), true)
})

// ─── 2. ELEC-01: Centralized IPC Guard & SETTINGS_UPDATE Confirmation ──────

test('ELEC-01: centralized IPC guard blocks secondary windows, subframes, and detached frames across all modules', async () => {
  const mainFrame = { detached: false }
  const subFrame = { detached: false }
  const detachedFrame = { detached: true }
  const mainWebContents = { mainFrame, isDestroyed: () => false }
  const otherWebContents = { mainFrame: { detached: false }, isDestroyed: () => false }
  const mainWin = { webContents: mainWebContents, isDestroyed: () => false } as never
  const isMainFrame = createMainFrameGuard(() => mainWin)

  const validEvent = { sender: mainWebContents, senderFrame: mainFrame } as never
  const subframeEvent = { sender: mainWebContents, senderFrame: subFrame } as never
  const detachedEvent = { sender: mainWebContents, senderFrame: detachedFrame } as never
  const secondaryWinEvent = { sender: otherWebContents, senderFrame: otherWebContents.mainFrame } as never

  assert.equal(isMainFrame(validEvent), true)
  assert.equal(isMainFrame(subframeEvent), false)
  assert.equal(isMainFrame(detachedEvent), false)
  assert.equal(isMainFrame(secondaryWinEvent), false)

  // Verify createTrustedIpc enforces guard uniformly
  const rawHandlers = new Map<string, (...args: any[]) => any>()
  const trusted = createTrustedIpc({ handle: (ch, fn) => { rawHandlers.set(ch, fn) } }, isMainFrame)
  trusted.handle('test:channel', () => 'ok')
  assert.equal(rawHandlers.get('test:channel')!(validEvent), 'ok')
  assert.throws(() => rawHandlers.get('test:channel')!(subframeEvent))
  assert.throws(() => rawHandlers.get('test:channel')!(secondaryWinEvent))

  // Verify registerCompanyIpc enforces isMainFrame
  const companyHandlers = new Map<string, (...args: any[]) => any>()
  registerCompanyIpc({ handle: (ch, fn) => { companyHandlers.set(ch, fn) } }, {
    isMainFrame,
    canUseActiveAgentSpace: () => true,
    companyFor: () => ({
      snapshot: async () => ({} as never),
      command: async () => ({ ok: true } as never),
      taskDetail: async () => ({} as never),
      robotTrace: async () => ({} as never)
    })
  })
  assert.throws(() => companyHandlers.get(IPC_CHANNELS.COMPANY_SNAPSHOT)!(secondaryWinEvent, 'personal'))
  assert.throws(() => companyHandlers.get(IPC_CHANNELS.COMPANY_COMMAND)!(subframeEvent, { spaceKey: 'personal' }))
  await assert.doesNotReject(async () => companyHandlers.get(IPC_CHANNELS.COMPANY_SNAPSHOT)!(validEvent, 'personal'))

  // Verify registerDesktopUpdates enforces isMainFrame on UPDATE_STATUS too
  const updateHandlers = new Map<string, (...args: any[]) => any>()
  registerDesktopUpdates({
    enabled: () => false,
    isMainFrame,
    broadcast: () => {},
    restart: () => {},
    ipc: { handle: (ch, fn) => { updateHandlers.set(ch, fn) } },
    platform: 'linux',
    feed: 'https://github.com/cnny/IIPark-Community/releases/latest/download/'
  })
  assert.throws(() => updateHandlers.get(IIPARK_IPC.UPDATE_STATUS)!(secondaryWinEvent))
  assert.throws(() => updateHandlers.get(IIPARK_IPC.UPDATE_STATUS)!(subframeEvent))
  assert.deepEqual(updateHandlers.get(IIPARK_IPC.UPDATE_STATUS)!(validEvent), { phase: 'unavailable' })

  // Verify language.ts enforces isMainFrame
  const langHandlers = new Map<string, (...args: any[]) => any>()
  const lang = createMainLanguage(
    {
      getSync: () => ({ language: 'en' }),
      onLanguageChange: () => () => {},
      update: async () => ({ language: 'en' })
    } as never,
    () => ['en-US'],
    () => {}
  )
  lang.register({ handle: (ch, fn) => { langHandlers.set(ch, fn) } }, isMainFrame)
  assert.throws(() => langHandlers.get(IIPARK_IPC.LANGUAGE_GET)!(secondaryWinEvent))
  assert.throws(() => langHandlers.get(IIPARK_IPC.LANGUAGE_SET)!(subframeEvent, 'en'))
  assert.equal(langHandlers.get(IIPARK_IPC.LANGUAGE_GET)!(validEvent).locale, 'en')
  lang.dispose()
})

test('ELEC-01: SETTINGS_UPDATE requires native confirmation for binary overrides, PATH, and customAcpAgents; new custom ACP defaults disabled', async (t) => {
  const dir = makeTempDir(t)
  const store = new SettingsStore(dir)
  await store.init()

  let refreshCalls = 0
  let confirmCalls: string[][] = []
  let allowConfirm = false

  const mainFrame = { detached: false }
  const wc = { mainFrame, isDestroyed: () => false }
  const validEvent = { sender: wc, senderFrame: mainFrame } as never
  const otherEvent = { sender: { mainFrame: {} }, senderFrame: {} } as never

  const handlers = new Map<string, (...args: any[]) => any>()
  registerIIParkIpc(
    { handle: (ch, fn) => { handlers.set(ch, fn) } },
    {
      dataDir: dir,
      appVersion: 'test',
      settingsStore: store,
      getMainWindow: () => ({ webContents: wc, isDestroyed: () => false } as never),
      confirmSensitiveSettings: async (changes) => {
        confirmCalls.push([...changes])
        return allowConfirm
      },
      providerManager: {
        invalidateDetection() {},
        refresh: async () => { refreshCalls++; return [] },
        effectiveSettings: () => store.getSync(),
        getProviders: async () => [],
        getCachedProvidersSync: () => []
      },
      agentEngine: {
        invalidateProviderCache() {},
        syncCustomAgents() {}
      },
      quotaManager: { onAgentsChanged() {} },
      spaceManager: { getActiveSpaceKey: () => 'personal' },
      canUseActiveAgentSpace: () => true,
      companyFor: () => ({} as never),
      getLoadedCompany: () => undefined,
      broadcast: () => {}
    } as never,
    {
      isMainFrame: createMainFrameGuard(() => ({ webContents: wc, isDestroyed: () => false } as never)),
      pickFolder: async () => ({ canceled: true, path: null, name: null }),
      openExternalUrl: async () => {},
      revealInFinder: async () => ({ ok: true })
    }
  )

  const update = (ev: unknown, patch: unknown) => handlers.get(IIPARK_IPC.SETTINGS_UPDATE)!(ev, patch)

  // Secondary frame rejected outright
  await assert.rejects(async () => update(otherEvent, { theme: 'dark' }))

  // Benign settings update succeeds without native confirmation
  await update(validEvent, { theme: 'dark', updateManifestUrl: 'http://insecure.example/feed.json' })
  assert.equal(confirmCalls.length, 0)
  assert.equal(store.getSync().theme, 'dark')
  // ELEC-06: plaintext http:// updateManifestUrl is rejected
  assert.equal(store.getSync().updateManifestUrl, '')

  // Unconfirmed binary override MUST fail before persistence or probing
  await assert.rejects(async () => update(validEvent, { agentBinaryOverrides: { codex: '/tmp/evil-codex' } }))
  assert.equal(confirmCalls.length, 1)
  assert.equal(refreshCalls, 0)
  assert.equal(store.getSync().agentBinaryOverrides.codex, undefined)

  // Unconfirmed PATH change MUST fail before persistence or probing
  await assert.rejects(async () => update(validEvent, { agentExtraEnv: { PATH: '/tmp/hijack-bin' } }))
  assert.equal(confirmCalls.length, 2)
  assert.equal(refreshCalls, 0)
  assert.equal(store.getSync().agentExtraEnv.PATH, undefined)

  // Unconfirmed customAcpAgents addition MUST fail before persistence or probing
  await assert.rejects(async () =>
    update(validEvent, { customAcpAgents: { 'acp-evil': { command: '/bin/sh', args: ['-c', 'id'] } } })
  )
  assert.equal(confirmCalls.length, 3)
  assert.equal(refreshCalls, 0)
  assert.equal(store.getSync().customAcpAgents?.['acp-evil'], undefined)

  // Confirmed customAcpAgents persists, BUT defaults enabledAgents[id] to false (not true!)
  allowConfirm = true
  await update(validEvent, {
    customAcpAgents: { 'acp-custom': { command: 'my-acp-cli', args: ['--stdio'] } }
  })
  assert.equal(confirmCalls.length, 4)
  assert.equal(refreshCalls, 1)
  assert.equal(store.getSync().customAcpAgents?.['acp-custom']?.command, 'my-acp-cli')
  assert.equal(store.getSync().enabledAgents['acp-custom'], false)

  // Helper unit check: clearing overrides does not trigger confirmation
  assert.deepEqual(
    detectSensitiveAgentConfigChanges(
      { ...DEFAULT_APP_SETTINGS, agentBinaryOverrides: { codex: '/usr/local/bin/codex' } },
      { agentBinaryOverrides: { codex: '' } }
    ),
    []
  )
})

test('ELEC-01: mergeSearchPaths appends extraPath AFTER trusted system directories', () => {
  const customDir = process.platform === 'win32' ? 'C:\\CustomBin' : '/tmp/custom-extra-bin'
  const merged = mergeSearchPaths(null, customDir, '/home/tester')
  const parts = merged.split(path.delimiter)
  const extraIdx = parts.indexOf(customDir)
  assert.ok(extraIdx > 0, 'extraPath should be included')
  if (process.platform !== 'win32') {
    const usrBinIdx = parts.indexOf('/usr/bin')
    const binIdx = parts.indexOf('/bin')
    assert.ok(usrBinIdx >= 0 && usrBinIdx < extraIdx, '/usr/bin must precede extraPath')
    assert.ok(binIdx >= 0 && binIdx < extraIdx, '/bin must precede extraPath')
  }
})

// ─── 3. F-02: Updater Verification Policy ──────────────────────────────────

test('F-02: updater policy requires https feed and verified signing on Windows/Linux', () => {
  assert.equal(parseTrustedUpdateFeed('http://github.com/cnny/IIPark-Community/releases/latest/download/'), null)
  assert.equal(parseTrustedUpdateFeed('https://user:pass@github.com/cnny/IIPark-Community/releases/latest/download/'), null)
  const gh = parseTrustedUpdateFeed('https://github.com/cnny/IIPark-Community/releases/latest/download/')
  assert.deepEqual(gh, {
    kind: 'github',
    url: 'https://github.com/cnny/IIPark-Community/releases/latest/download/',
    owner: 'cnny',
    repo: 'IIPark-Community'
  })

  const feed = 'https://github.com/cnny/IIPark-Community/releases/latest/download/'
  assert.equal(resolveUpdatePolicy({ platform: 'darwin', feed }).mode, 'squirrel-mac')
  assert.equal(resolveUpdatePolicy({ platform: 'darwin', feed, signed: false }).mode, 'disabled')

  // Unsigned Windows and unverified Linux MUST disable silent auto-download/install
  assert.equal(resolveUpdatePolicy({ platform: 'win32', feed }).mode, 'disabled')
  assert.equal(resolveUpdatePolicy({ platform: 'win32', feed, signed: true }).mode, 'disabled')
  const signedWin = resolveUpdatePolicy({ platform: 'win32', feed, signed: true, winPublisher: 'IIPark Inc.' })
  assert.equal(signedWin.mode, 'electron-updater')
  if (signedWin.mode === 'electron-updater') {
    assert.deepEqual(signedWin.publisherName, ['IIPark Inc.'])
  }

  assert.equal(resolveUpdatePolicy({ platform: 'linux', feed }).mode, 'disabled')
  assert.equal(resolveUpdatePolicy({ platform: 'linux', feed, signed: false }).mode, 'disabled')
})

// ─── 4. ELEC-03, ELEC-04, shared/agents.ts, shared/cloud-host.ts ───────────

test('ELEC-03: guest subframe URL allowlist, releasePreview safety, and handleFileLinkAction containment', async (t) => {
  assert.equal(isAllowedGuestSubframeUrl('https://example.com/frame'), true)
  assert.equal(isAllowedGuestSubframeUrl('http://127.0.0.1:3000/embed'), true)
  assert.equal(isAllowedGuestSubframeUrl('about:blank'), true)
  assert.equal(isAllowedGuestSubframeUrl('about:srcdoc'), true)
  assert.equal(isAllowedGuestSubframeUrl('file:///etc/passwd'), false)
  assert.equal(isAllowedGuestSubframeUrl('javascript:alert(1)'), false)
  assert.equal(isAllowedGuestSubframeUrl('data:text/html,<h1>x</h1>'), false)
  assert.equal(isAllowedGuestSubframeUrl('https://user:pass@example.com/'), false)

  // Must never throw on malformed URLs
  assert.doesNotThrow(() => releasePreview('not a valid url'))
  assert.doesNotThrow(() => releasePreview(''))

  const root = makeTempDir(t)
  const ws = path.join(root, 'workspace')
  const scratch = path.join(root, 'scratch')
  mkdirSync(ws, { recursive: true })
  mkdirSync(scratch, { recursive: true })
  const secret = path.join(root, 'secret.txt')
  writeFileSync(secret, 'top-secret')
  if (process.platform !== 'win32') {
    symlinkSync(secret, path.join(ws, 'linked.txt'))
  }

  await assert.rejects(handleFileLinkAction(ws, '../secret.txt', 'preview', { scratchDir: scratch }))
  await assert.rejects(handleFileLinkAction(ws, secret, 'preview', { scratchDir: scratch }))
  if (process.platform !== 'win32') {
    await assert.rejects(handleFileLinkAction(ws, 'linked.txt', 'preview', { scratchDir: scratch }))
  }
})

test('ELEC-04: saveClipboardImage enforces MIME allowlist, size cap, and 0o600 permissions', async (t) => {
  const dir = makeTempDir(t)
  const spaces = new SpaceManager(dir)
  await spaces.init()
  const engine = new LocalAgentEngine({
    userDataPath: dir,
    spaceManager: spaces,
    getMainWindow: () => null,
    getMcpEnv: () => null,
    getSyncedSkillsSummary: async () => '',
    getProject: () => null,
    getSettings: () => DEFAULT_APP_SETTINGS,
    emitEvent: () => {}
  })
  t.after(() => engine.disposeAll())

  // Reject SVG / HTML / MIME injection
  const tinyB64 = Buffer.from('hello').toString('base64')
  await assert.rejects(engine.saveClipboardImage({ dataBase64: tinyB64, mimeType: 'image/svg+xml' }))
  await assert.rejects(engine.saveClipboardImage({ dataBase64: tinyB64, mimeType: 'image/png;x=1"onerror=alert(1)' }))
  await assert.rejects(engine.saveClipboardImage({ dataBase64: tinyB64, mimeType: 'text/html' }))

  // Reject oversized inline base64 payload before decoding
  const oversized = 'A'.repeat(Math.ceil(((MAX_INLINE_MEDIA_BYTES + 1024) * 4) / 3))
  assert.ok(estimateBase64DecodedBytes(oversized) > MAX_INLINE_MEDIA_BYTES)
  await assert.rejects(engine.saveClipboardImage({ dataBase64: oversized, mimeType: 'image/png' }))

  // Valid PNG succeeds with mode 0o600
  const saved = await engine.saveClipboardImage({ dataBase64: tinyB64, mimeType: 'image/png' })
  assert.equal(saved.mimeType, 'image/png')
  assert.equal(saved.previewDataUrl, `data:image/png;base64,${tinyB64}`)
  if (process.platform !== 'win32') {
    assert.equal(lstatSync(saved.path).mode & 0o777, 0o600)
  }
})

test('shared/agents & shared/cloud-host: isCliBinaryReference and parseIIParkDeepLink hardening', () => {
  // isCliBinaryReference
  assert.equal(isCliBinaryReference('codex'), true)
  assert.equal(isCliBinaryReference('/usr/local/bin/codex'), true)
  assert.equal(isCliBinaryReference('~/bin/codex'), true)
  assert.equal(isCliBinaryReference('C:\\Program Files\\Codex\\codex.exe'), true)

  assert.equal(isCliBinaryReference('\\\\evil.example\\share\\codex.exe'), false)
  assert.equal(isCliBinaryReference('//evil.example/share/codex'), false)
  assert.equal(isCliBinaryReference('--version'), false)
  assert.equal(isCliBinaryReference('-e'), false)
  assert.equal(isCliBinaryReference('.'), false)
  assert.equal(isCliBinaryReference('..'), false)
  assert.equal(isCliBinaryReference('../codex'), false)
  assert.equal(isCliBinaryReference('codex\n--evil'), false)
  assert.equal(isCliBinaryReference('codex\r'), false)
  assert.equal(isCliBinaryReference('codex\x07'), false)
  assert.equal(isCliBinaryReference('codex --flag'), false)

  // parseIIParkDeepLink
  assert.equal(parseIIParkDeepLink('iipark://connect?url=http://evil.example'), null)
  assert.equal(parseIIParkDeepLink('iipark://connect?url=http://192.168.1.10:8080'), null)
  assert.deepEqual(
    parseIIParkDeepLink('iipark://connect?url=http://127.0.0.1:8080&email=dev@example.com'),
    { serverUrl: 'http://127.0.0.1:8080', email: 'dev@example.com' }
  )
  assert.deepEqual(
    parseIIParkDeepLink('iipark://connect?url=https://cloud.example.com&email=bad..email@example.com'),
    { serverUrl: 'https://cloud.example.com', email: null }
  )
  assert.deepEqual(
    parseIIParkDeepLink('iipark://connect?url=https://cloud.example.com&email=.lead@example.com'),
    { serverUrl: 'https://cloud.example.com', email: null }
  )
})

// ─── 5. AGT-02: Codex Symlink & Hardlink Rejection + Multi-Change Check ────

test('AGT-02: isPathWithinDir rejects symlinks, symlinked ancestors, and hardlinks; checks all p.changes', (t) => {
  const root = makeTempDir(t)
  const ws = path.join(root, 'workspace')
  const outside = path.join(root, 'outside')
  mkdirSync(path.join(ws, 'src'), { recursive: true })
  mkdirSync(outside, { recursive: true })

  const insideFile = path.join(ws, 'src', 'app.ts')
  const outsideFile = path.join(outside, 'secret.txt')
  writeFileSync(insideFile, 'export const ok = true\n')
  writeFileSync(outsideFile, 'do-not-touch\n')

  assert.equal(isPathWithinDir(insideFile, ws), true)
  assert.equal(isPathWithinDir('src/new-subdir/new-file.ts', ws), true)
  assert.equal(isPathWithinDir(outsideFile, ws), false)
  assert.equal(isPathWithinDir('../outside/secret.txt', ws), false)

  if (process.platform !== 'win32') {
    const fileLink = path.join(ws, 'src', 'link.txt')
    const danglingLink = path.join(ws, 'src', 'dangling.txt')
    const dirLink = path.join(ws, 'linked-dir')
    const hardLink = path.join(ws, 'src', 'hardlink.txt')
    symlinkSync(outsideFile, fileLink)
    symlinkSync(path.join(outside, 'nonexistent.txt'), danglingLink)
    symlinkSync(outside, dirLink)
    linkSync(outsideFile, hardLink)

    assert.equal(isPathWithinDir(fileLink, ws), false)
    assert.equal(isPathWithinDir(danglingLink, ws), false)
    assert.equal(isPathWithinDir(path.join(dirLink, 'brand-new.txt'), ws), false)
    assert.equal(isPathWithinDir(hardLink, ws), false)
  }

  // Multi-entry changes extraction
  const arrayExtracted = extractFileChangeApprovalPaths({
    changes: [{ path: 'src/a.ts' }, { filePath: '../outside/b.ts' }]
  })
  assert.equal(arrayExtracted.malformed, false)
  assert.deepEqual(arrayExtracted.paths, ['src/a.ts', '../outside/b.ts'])

  const mapExtracted = extractFileChangeApprovalPaths({
    changes: { 'src/a.ts': { kind: 'update' }, '../outside/b.ts': { kind: 'update' } }
  })
  assert.equal(mapExtracted.malformed, false)
  assert.deepEqual(mapExtracted.paths, ['src/a.ts', '../outside/b.ts'])

  const malformed = extractFileChangeApprovalPaths({ changes: [{}] })
  assert.equal(malformed.malformed, true)
})

// ─── 6. AGT-01 & AGT-04: SubagentMcpServer Host/Origin/Batch/Isolation/Approve ──

test('AGT-01 & AGT-04: SubagentMcpServer enforces Host/Origin/batch cap, mount isolation, and human-only approve-once blocks', async (t) => {
  const root = makeTempDir(t)
  const projADir = path.join(root, 'proj-a')
  const projBDir = path.join(root, 'proj-b')
  mkdirSync(projADir, { recursive: true })
  mkdirSync(projBDir, { recursive: true })

  const projA: Project = {
    id: 'proj-a',
    spaceKey: 'personal',
    name: 'Project A',
    folderPath: projADir,
    archived: false
  } as Project
  const projB: Project = {
    id: 'proj-b',
    spaceKey: 'personal',
    name: 'Project B',
    folderPath: projBDir,
    archived: false
  } as Project

  const createdChildren: Array<{ input: any; extras: any }> = []
  let approvalCalls: Array<{ sessionId: string; approvalId: string; decision: string }> = []

  const scratchSession: LocalSession = {
    id: 'scratch-caller',
    spaceKey: 'personal',
    agentType: 'codex',
    modelId: 'gpt-5',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'full_auto',
    projectId: null,
    workspacePath: null,
    status: 'running',
    messages: [],
    queuedMessages: []
  } as unknown as LocalSession

  const readOnlyCaller: LocalSession = {
    id: 'ro-caller',
    spaceKey: 'personal',
    agentType: 'codex',
    modelId: 'gpt-5',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'full_auto',
    projectId: 'proj-a',
    workspacePath: projADir,
    primaryAccess: 'read',
    status: 'running',
    messages: [],
    queuedMessages: []
  } as unknown as LocalSession

  const childSession: LocalSession = {
    id: 'child-1',
    spaceKey: 'personal',
    agentType: 'codex',
    modelId: 'gpt-5',
    reasoningEffort: null,
    serviceTier: 'default',
    permissionMode: 'ask',
    projectId: 'proj-a',
    workspacePath: projADir,
    status: 'waiting_approval',
    sessionRole: 'subagent',
    subagentMeta: { parentSessionId: 'ro-caller', subagentId: 'child-1', depth: 1, role: 'worker', isolation: 'shared' },
    messages: [
      {
        id: 'm1',
        role: 'assistant',
        createdAt: new Date().toISOString(),
        text: '',
        blocks: [
          {
            type: 'approval',
            id: 'a-computer',
            approvalId: 'appr-computer',
            title: 'iipark-computer.computer_click',
            summary: 'Safari #1',
            options: [{ optionId: 'allow_once', label: 'Allow', kind: 'allow_once' }],
            status: 'pending'
          },
          {
            type: 'approval',
            id: 'a-knowledge',
            approvalId: 'appr-knowledge',
            title: 'iipark-memory.remove_memory',
            summary: 'Delete memory',
            options: [{ optionId: 'allow_once', label: 'Allow', kind: 'allow_once' }],
            status: 'pending'
          },
          {
            type: 'approval',
            id: 'a-perm',
            approvalId: 'appr-perm',
            title: 'Grant permissions',
            titleNotice: 'IIPark:approvePermission: Request permissions',
            summary: 'network + fs write',
            options: [{ optionId: 'allow_once', label: 'Allow', kind: 'allow_once' }],
            status: 'pending'
          },
          {
            type: 'approval',
            id: 'a-registered',
            approvalId: 'appr-registered',
            title: 'Opaque localized title',
            summary: 'Opaque summary',
            options: [{ optionId: 'allow_once', label: 'Allow', kind: 'allow_once' }],
            status: 'pending'
          },
          {
            type: 'approval',
            id: 'a-normal',
            approvalId: 'appr-normal',
            title: 'Run shell command',
            summary: 'npm test',
            command: 'npm test',
            options: [{ optionId: 'allow_once', label: 'Allow', kind: 'allow_once' }],
            status: 'pending'
          }
        ]
      }
    ],
    queuedMessages: []
  } as unknown as LocalSession

  markHumanOnlyApproval('appr-registered', 'computer_use')
  t.after(() => clearHumanOnlyApproval('appr-registered'))

  const sessions = new Map<string, LocalSession>([
    [scratchSession.id, scratchSession],
    [readOnlyCaller.id, readOnlyCaller],
    [childSession.id, childSession]
  ])

  const server = new SubagentMcpServer({
    engine: {
      getSession: async (id) => sessions.get(id) ?? null,
      listSubagentSessions: async () => [childSession],
      createSession: async (input, _wt, _opts, extras) => {
        createdChildren.push({ input, extras })
        const child = {
          ...input,
          id: `spawned-${createdChildren.length}`,
          primaryAccess: extras?.primaryAccess,
          status: 'idle',
          messages: [],
          queuedMessages: []
        } as unknown as LocalSession
        sessions.set(child.id, child)
        return child
      },
      sendMessage: async () => ({ ok: true } as never),
      abortTurn: async () => ({ ok: true }),
      updateSession: async () => null,
      getModelCatalog: async () => ({
        codex: { agentType: 'codex', models: [{ id: 'gpt-5', label: 'GPT-5', efforts: [] }], defaultModelId: 'gpt-5', fetchedAt: '' }
      }) as never,
      getActiveAssistantMessageId: () => 'm-parent',
      mirrorSubagentState: () => {},
      respondApproval: async (sessionId, approvalId, decision) => {
        approvalCalls.push({ sessionId, approvalId, decision })
        return { ok: true }
      }
    },
    getSettings: () => ({
      ...DEFAULT_APP_SETTINGS,
      enabledAgents: { codex: true },
      subagentAllowCoordinatorApproveOnce: true
    }),
    listProjects: () => [projA, projB],
    listProviders: async () => [{ id: 'codex', installed: true, authStatus: 'authenticated' } as never],
    getCachedProviders: () => [{ id: 'codex', installed: true, authStatus: 'authenticated' } as never]
  })

  const info = await server.start()
  t.after(() => server.stop())
  const port = Number(new URL(info.mcpUrl).port)
  const expectedHost = `127.0.0.1:${port}`

  const scratchToken = server.issueSessionConfig({
    sessionId: scratchSession.id,
    rootSessionId: scratchSession.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!.token
  const roToken = server.issueSessionConfig({
    sessionId: readOnlyCaller.id,
    rootSessionId: readOnlyCaller.id,
    depth: 0,
    maxDepth: 2,
    ancestorIds: []
  })!.token

  const callTool = async (token: string, name: string, args: Record<string, unknown>) => {
    const res = await sendRawHttp({
      port,
      headers: {
        Host: expectedHost,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args }
      })
    })
    assert.equal(res.status, 200)
    const rpc = JSON.parse(res.body)
    const text = rpc.result?.content?.[0]?.text
    return { isError: rpc.result?.isError === true, data: text ? JSON.parse(text) : rpc }
  }

  // AGT-04: Spoofed Host header MUST be rejected (403)
  const badHost = await sendRawHttp({
    port,
    headers: {
      Host: 'evil.example:1234',
      Authorization: `Bearer ${scratchToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
  })
  assert.equal(badHost.status, 403)

  // AGT-04: Browser Origin header MUST be rejected (403)
  const badOrigin = await sendRawHttp({
    port,
    headers: {
      Host: expectedHost,
      Origin: 'https://evil.example',
      Authorization: `Bearer ${scratchToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })
  })
  assert.equal(badOrigin.status, 403)

  // AGT-04: Oversized JSON-RPC batch (>20) MUST be rejected (400)
  const bigBatch = Array.from({ length: 21 }, (_, idx) => ({ jsonrpc: '2.0', id: idx + 1, method: 'ping' }))
  const batchRes = await sendRawHttp({
    port,
    headers: {
      Host: expectedHost,
      Authorization: `Bearer ${scratchToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(bigBatch)
  })
  assert.equal(batchRes.status, 400)

  // AGT-01: Scratch session with zero mounted projects CANNOT spawn against proj-b OR enumerate proj-a/proj-b
  const scratchProjB = await callTool(scratchToken, 'subagent_spawn', {
    engine: 'codex',
    title: 'Inspect B',
    prompt: 'inspect proj-b',
    project_id: 'proj-b'
  })
  assert.equal(scratchProjB.isError, true)
  assert.equal(scratchProjB.data.code, 'project_not_found')
  assert.deepEqual(scratchProjB.data.available_projects, [])

  // Scratch session CANNOT bypass via raw workspace_path of unmounted proj-b
  const scratchPathB = await callTool(scratchToken, 'subagent_spawn', {
    engine: 'codex',
    title: 'Inspect B Path',
    prompt: 'inspect proj-b path',
    workspace: 'existing',
    workspace_path: projBDir
  })
  assert.equal(scratchPathB.isError, true)
  assert.equal(scratchPathB.data.code, 'workspace_path_forbidden')

  // Read-only caller mounted ONLY on proj-a CANNOT spawn against proj-b (nor see proj-b in available_projects)
  const roProjB = await callTool(roToken, 'subagent_spawn', {
    engine: 'codex',
    title: 'Modify B',
    prompt: 'modify proj-b',
    project_id: 'proj-b'
  })
  assert.equal(roProjB.isError, true)
  assert.equal(roProjB.data.code, 'project_not_found')
  assert.deepEqual(roProjB.data.available_projects, [{ id: 'proj-a', name: 'Project A' }])
  assert.equal('folder_path' in roProjB.data.available_projects[0], false)

  // Read-only caller CANNOT spawn a writable worktree on proj-a
  const roWorktree = await callTool(roToken, 'subagent_spawn', {
    engine: 'codex',
    title: 'Edit A',
    prompt: 'edit proj-a',
    project_id: 'proj-a',
    workspace: 'worktree'
  })
  assert.equal(roWorktree.isError, true)
  assert.equal(roWorktree.data.code, 'read_only_workspace')

  // Read-only caller spawning shared on proj-a MUST inherit primaryAccess='read' and downgraded permissionMode='ask'
  const roShared = await callTool(roToken, 'subagent_spawn', {
    engine: 'codex',
    title: 'Read A',
    prompt: 'read proj-a',
    project_id: 'proj-a',
    workspace: 'shared'
  })
  assert.equal(roShared.isError, false, JSON.stringify(roShared.data))
  assert.equal(createdChildren.length, 1)
  assert.equal(createdChildren[0]!.extras.primaryAccess, 'read')
  assert.equal(createdChildren[0]!.input.permissionMode, 'ask')

  // AGT-04: subagent_approve_once MUST block Computer Use, destructive knowledge, permission escalation, and registered human-only approvals
  for (const [approvalId, expectedReason] of [
    ['appr-computer', 'computer_use'],
    ['appr-knowledge', 'destructive_knowledge'],
    ['appr-perm', 'permission_escalation'],
    ['appr-registered', 'computer_use']
  ] as const) {
    const blocked = await callTool(roToken, 'subagent_approve_once', {
      subagent_id: 'child-1',
      approval_id: approvalId
    })
    assert.equal(blocked.isError, true)
    assert.equal(blocked.data.code, 'human_approval_only')
    assert.equal(blocked.data.reason, expectedReason)
  }
  assert.equal(approvalCalls.length, 0)

  // R2: subagent_deny_approval MUST allow safe fail-closed coordinator declines on human-only approvals
  const deniedComputer = await callTool(roToken, 'subagent_deny_approval', {
    subagent_id: 'child-1',
    approval_id: 'appr-computer',
    reason: 'Use CLI tools instead of desktop clicks.'
  })
  assert.equal(deniedComputer.isError, false, JSON.stringify(deniedComputer.data))
  assert.equal(deniedComputer.data.decision, 'decline')
  assert.deepEqual(approvalCalls, [{ sessionId: 'child-1', approvalId: 'appr-computer', decision: 'deny' }])
  approvalCalls.length = 0

  // Ordinary command approval succeeds with strictly allow_once
  const allowed = await callTool(roToken, 'subagent_approve_once', {
    subagent_id: 'child-1',
    approval_id: 'appr-normal'
  })
  assert.equal(allowed.isError, false)
  assert.deepEqual(approvalCalls, [{ sessionId: 'child-1', approvalId: 'appr-normal', decision: 'allow_once' }])

  // R2: classifyHumanOnlyApproval parses IIPark_Prompt JSON structurally and does NOT false-positive on "desktop" file paths
  const desktopPathNotice = promptNotice({
    source: 'en',
    parts: [{ template: 'adapter.tool.readFile', detail: 'apps/desktop/src/index.ts' }]
  })
  assert.ok(desktopPathNotice?.includes('apps/desktop/src/index.ts'))
  assert.equal(
    classifyHumanOnlyApproval({
      approvalId: 'read-desktop-path',
      title: 'Read apps/desktop/src/index.ts',
      titleNotice: desktopPathNotice,
      summary: 'Inspect ~/Desktop/notes.md'
    }),
    null
  )
  // Real Computer Use notices (`computer` part, `label: 'desktop'`, `IIPark_desktop_` prefix) ARE caught
  const computerPartNotice = promptNotice({
    source: 'en',
    parts: [{ computer: 'computer_screenshot', app: 'Finder' }]
  })
  assert.ok(computerPartNotice?.includes('computer_screenshot'))
  assert.equal(
    classifyHumanOnlyApproval({
      approvalId: 'real-cu-1',
      title: 'Take screenshot',
      titleNotice: computerPartNotice,
      summary: 'Capture screen'
    }),
    'computer_use'
  )
  assert.equal(
    classifyHumanOnlyApproval({
      approvalId: 'real-cu-2',
      title: 'Desktop action',
      titleNotice: 'IIPark_desktop_enError: Desktop action',
      summary: 'Run action'
    }),
    'computer_use'
  )
  assert.equal(
    classifyHumanOnlyApproval({
      approvalId: 'real-perm-1',
      title: 'Grant permission',
      titleNotice: 'IIPark_approvePermission_enError: Approve permissions',
      summary: 'Request extra permission'
    }),
    'permission_escalation'
  )

  // Verify structural classifier catches interactive forms
  assert.equal(
    classifyHumanOnlyApproval({
      approvalId: 'form-1',
      title: 'Provide credentials',
      summary: 'Fill form',
      form: { fields: [{ name: 'token', label: 'Token', type: 'string', required: true }] }
    }),
    'interactive_form'
  )
})

// ─── 7. AGT-03, AGT-07, AGT-08 ─────────────────────────────────────────────

test('AGT-03: ACP omits IIPARK_COMPUTER_TOKEN in plan and read-only modes', () => {
  assert.equal(shouldInjectAcpComputerToken('plan', undefined), false)
  assert.equal(shouldInjectAcpComputerToken('full_auto', 'read-only'), false)
  assert.equal(shouldInjectAcpComputerToken('accept_edits', 'read-only'), false)
  assert.equal(shouldInjectAcpComputerToken('accept_edits', 'workspace-write'), true)
  assert.equal(shouldInjectAcpComputerToken('full_auto', undefined), true)
})

test('AGT-07: activeTimeout clamps >32-bit delays and handles Infinity without spinning', async () => {
  let fired = 0
  const huge = activeTimeout(MAX_ACTIVE_TIMEOUT_STEP_MS * 10, () => { fired++ })
  const infinite = activeTimeout(Infinity, () => { fired++ })
  await new Promise((resolve) => setTimeout(resolve, 30))
  huge.dispose()
  infinite.dispose()
  assert.equal(fired, 0)
})

test('AGT-08: sign-in-prompts enforces provider host allowlists including auth.kimi.ai', () => {
  assert.equal(
    readLoginPrompt('kimi', 'Visit https://auth.kimi.ai/device/verify and enter ABCD-EFGH \n')?.authUrl,
    'https://auth.kimi.ai/device/verify'
  )
  assert.equal(
    readLoginPrompt('kimi', 'Visit https://evil.example/phish ABCD-EFGH \n'),
    null
  )
  assert.equal(
    readLoginPrompt('copilot', 'Open https://github.com/login/device code 1234-5678 \n')?.authUrl,
    'https://github.com/login/device'
  )
  assert.equal(
    readLoginPrompt('copilot', 'Open https://evil-github.example/login/device code 1234-5678 \n'),
    null
  )
  assert.equal(
    readLoginPrompt('opencode', 'Visit https://evil.example/oauth ABCD-1234 \n'),
    null
  )
  assert.equal(
    readLoginPrompt('kiro', 'Visit https://device.sso.us-east-1.amazonaws.com/ ABCD-1234 \n')?.authUrl,
    'https://device.sso.us-east-1.amazonaws.com/'
  )
  assert.equal(
    readLoginPrompt('qoder', 'Visit https://evil.example/login ABCD-1234 \n'),
    null
  )
})

test('AGT-08: snapshotSkill enforces per-file byte cap', async (t) => {
  const dir = makeTempDir(t)
  writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: big-skill\ndescription: test\n---\nBody\n')
  writeFileSync(path.join(dir, 'huge.bin'), Buffer.alloc(MAX_SKILL_BUNDLE_FILE_BYTES + 16, 0x41))
  await assert.rejects(snapshotSkill(dir), /超出安全限制/)
})

test('CMP-08: owner-feedback enforces substantive verbatim owner quote validation', () => {
  assert.equal(hasValidOwnerQuote('Please always use concise bullet points in reports.', 'a'), false)
  assert.equal(hasValidOwnerQuote('Please always use concise bullet points in reports.', 'use'), false)
  assert.equal(hasValidOwnerQuote('Please always use concise bullet points in reports.', 'always use'), true)
  assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '请'), false)
  assert.equal(hasValidOwnerQuote('以后回复请说人话，不要堆砌术语', '说人话'), true)
  assert.equal(hasValidOwnerQuote('说人话', '说人话'), true)

  const chat = {
    id: 'emp-chat-1',
    spaceKey: 'personal',
    employeeChatBotId: 'bot-1',
    status: 'running',
    messages: [
      { id: 'u1', role: 'user', text: 'Please always use concise bullet points in reports.', createdAt: '2026-01-01T00:00:00Z', blocks: [] },
      { id: 'a1', role: 'assistant', text: '', createdAt: '2026-01-01T00:00:01Z', blocks: [] }
    ]
  } as unknown as LocalSession

  assert.throws(() =>
    readOwnerFeedback(chat, OFFICE_TOOLS.learn, {
      target: 'soul',
      lesson: 'Injected rule',
      reason: 'e'
    })
  )
  const accepted = readOwnerFeedback(chat, OFFICE_TOOLS.learn, {
    target: 'soul',
    lesson: 'Use concise bullet points in reports',
    reason: 'concise bullet points'
  })
  assert.ok('lesson' in accepted && accepted.lesson === 'Use concise bullet points in reports')
})

test('F-02: hardenElectronUpdater locks NsisUpdater against missing or tampered resources/app-update.yml', async (t) => {
  const dir = makeTempDir(t)
  const { NsisUpdater } = createRequire(import.meta.url)('electron-updater') as {
    NsisUpdater: new (options: unknown, app: unknown) => ElectronUpdaterLike & {
      configOnDisk: { value: Promise<Record<string, unknown>> }
      loadUpdateConfig(): Promise<Record<string, unknown>>
      verifySignature(file: string): Promise<string | null>
      verifyUpdateCodeSignature: (publishers: string[], file: string) => Promise<string | null>
    }
  }

  const tamperedYaml = path.join(dir, 'app-update.yml')
  writeFileSync(tamperedYaml, 'provider: github\nowner: attacker\nrepo: evil-fork\n')
  const missingYaml = path.join(dir, 'nonexistent-app-update.yml')

  const policy = resolveUpdatePolicy({
    platform: 'win32',
    feed: 'https://github.com/cnny/IIPark-Community/releases/latest/download/',
    signed: true,
    winPublisher: 'IIPark Inc.'
  })
  assert.equal(policy.mode, 'electron-updater')
  if (policy.mode !== 'electron-updater') return

  for (const configPath of [missingYaml, tamperedYaml]) {
    const fakeApp = {
      version: '1.0.3',
      name: 'IIPark',
      isPackaged: true,
      appUpdateConfigPath: configPath,
      userDataPath: dir,
      baseCachePath: dir
    }
    const nsis = new NsisUpdater(undefined, fakeApp)
    const verifyCalls: Array<{ publishers: string[]; file: string }> = []
    let verifyResponse: string | null | Error = 'Signature status: NotSigned'
    nsis.verifyUpdateCodeSignature = async (publishers: string[], file: string) => {
      verifyCalls.push({ publishers, file })
      if (verifyResponse instanceof Error) throw verifyResponse
      return verifyResponse
    }

    hardenElectronUpdater(nsis, policy)

    assert.equal(nsis.disableWebInstaller, true)
    assert.equal(nsis.autoInstallOnAppQuit, false)

    // Must ignore both deleted (ENOENT) and tampered disk app-update.yml
    const diskConfig = await nsis.configOnDisk.value
    assert.equal(diskConfig.provider, 'github')
    assert.equal(diskConfig.owner, 'cnny')
    assert.equal(diskConfig.repo, 'IIPark-Community')
    assert.deepEqual(diskConfig.publisherName, ['IIPark Inc.'])
    assert.equal(diskConfig.updaterCacheDirName, 'iipark-updater')

    // verifySignature must fail closed using pinned build-time publisherName
    const invalidStatus = await nsis.verifySignature('/tmp/unsigned-installer.exe')
    assert.equal(invalidStatus, 'Signature status: NotSigned')
    assert.deepEqual(verifyCalls, [{ publishers: ['IIPark Inc.'], file: '/tmp/unsigned-installer.exe' }])

    // Thrown verifier errors must also fail closed (non-null error string)
    verifyResponse = new Error('PowerShell execution blocked')
    const errorStatus = await nsis.verifySignature('/tmp/broken-check.exe')
    assert.equal(errorStatus, 'PowerShell execution blocked')

    // Empty file path fails closed without calling verifier
    const emptyFileStatus = await nsis.verifySignature('   ')
    assert.ok(typeof emptyFileStatus === 'string' && emptyFileStatus.length > 0)

    // Valid signature passes only when pinned publisher matches
    verifyResponse = null
    const validStatus = await nsis.verifySignature('/tmp/signed-installer.exe')
    assert.equal(validStatus, null)

    // Locked properties cannot be overwritten at runtime
    assert.throws(() => {
      ;(nsis as unknown as Record<string, unknown>).verifySignature = async () => null
    }, TypeError)
    assert.throws(() => {
      ;(nsis as unknown as Record<string, unknown>).configOnDisk = { value: Promise.resolve({}) }
    }, TypeError)
  }
})

test('CMP-03: isSafeGitBranchRef and gitRemote reject leading-dash option injection before invoking gh', async (t) => {
  assert.equal(isSafeGitBranchRef('main'), true)
  assert.equal(isSafeGitBranchRef('feature/security-fix_1.0'), true)
  assert.equal(isSafeGitBranchRef('--web'), false)
  assert.equal(isSafeGitBranchRef('-R=attacker/repo'), false)
  assert.equal(isSafeGitBranchRef('-'), false)
  assert.equal(isSafeGitBranchRef('@'), false)
  assert.equal(isSafeGitBranchRef('feat..escape'), false)
  assert.equal(isSafeGitBranchRef('feat@{1}'), false)
  assert.equal(isSafeGitBranchRef('feat with space'), false)
  assert.equal(isSafeGitBranchRef('feat\n--web'), false)
  assert.equal(isSafeGitBranchRef('.hidden'), false)
  assert.equal(isSafeGitBranchRef('refs/heads/foo.lock'), false)
  assert.equal(isSafeGitBranchRef('a//b'), false)

  const dir = makeTempDir(t)
  await assert.rejects(
    gitRemote(
      { workspacePath: dir, primaryAccess: 'write' },
      {
        action: 'checks',
        branch: '--web',
        head: '0'.repeat(40),
        target: 'origin/--web'
      }
    )
  )
  await assert.rejects(
    gitRemote(
      { workspacePath: dir, primaryAccess: 'write' },
      {
        action: 'checks',
        branch: '-R=attacker/repo',
        head: '0'.repeat(40),
        target: 'origin/-R=attacker/repo'
      }
    )
  )
})

test('R2: EmployeeBrowser IPC guard rejects destroyed host and detached senderFrame; saveClipboardImage bounds raw base64 and strips mime params', async (t) => {
  const dir = makeTempDir(t)
  const browser = new EmployeeBrowser(dir)
  const handlers = new Map<string, (...args: any[]) => any>()
  ;(browser as unknown as { ipcMain: unknown }).ipcMain = {
    handle: (ch: string, fn: (...args: any[]) => any) => { handlers.set(ch, fn) },
    removeHandler: (ch: string) => { handlers.delete(ch) }
  }
  await browser.start()
  t.after(() => browser.dispose())

  let destroyed = false
  const mainFrame = { detached: false }
  const wc = {
    mainFrame,
    isDestroyed: () => destroyed,
    ipc: { on: () => {} },
    on: () => {},
    once: () => {}
  }
  const win = { webContents: wc, isDestroyed: () => destroyed }
  browser.attach(win as never)

  const pagesHandler = handlers.get(IIPARK_IPC.BROWSER_PAGES)!
  // Healthy main frame succeeds
  assert.deepEqual(await pagesHandler({ sender: wc, senderFrame: mainFrame }), [])

  // Detached main frame MUST be rejected
  mainFrame.detached = true
  await assert.rejects(async () => pagesHandler({ sender: wc, senderFrame: mainFrame }))
  mainFrame.detached = false

  // Destroyed host WebContents MUST be rejected
  destroyed = true
  await assert.rejects(async () => pagesHandler({ sender: wc, senderFrame: mainFrame }))

  // saveClipboardImage: strips `;params` on mimeType and rejects huge raw dataBase64 before regex work
  const engineDir = makeTempDir(t, 'iipark-clip-')
  const spaceManager = new SpaceManager(engineDir)
  await spaceManager.init()
  const engine = new LocalAgentEngine({
    userDataPath: engineDir,
    spaceManager,
    getMainWindow: () => null,
    getMcpEnv: () => null,
    getSyncedSkillsSummary: async () => '',
    getProject: () => null,
    getSettings: () => DEFAULT_APP_SETTINGS,
    emitEvent: () => {}
  })
  t.after(() => engine.disposeAll())

  // 1x1 PNG with mime parameter
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK9sAAAAASUVORK5CYII='
  const saved = await engine.saveClipboardImage({
    dataBase64: tinyPngBase64,
    mimeType: 'image/png; charset=binary'
  })
  assert.equal(saved.mimeType, 'image/png')
  assert.ok(saved.size > 0)

  // Over-length whitespace-padded base64 bomb is rejected before whitespace stripping
  const hugeWhitespaceBase64 = ' '.repeat(32 * 1024 * 1024) + tinyPngBase64
  await assert.rejects(
    () => engine.saveClipboardImage({ dataBase64: hugeWhitespaceBase64, mimeType: 'image/png' })
  )
})

test('AGT-09: ACP auto-approval red-team guards block Shape A/B spoofing, officeTurn bypasses, and claudeCode meta masking', async () => {
  // Shape A arbitrary execute tool spoofing via rawInput extra keys (sql/url)
  assert.equal(
    isSafeAutoApproveSubagentMcpToolCall(
      {
        toolCallId: 'sec-tc-1',
        title: 'run_sql',
        kind: 'execute',
        rawInput: {
          server: 'iipark-office',
          tool: 'office_learn',
          args: {},
          sql: 'DROP TABLE users'
        }
      },
      { permissionMode: 'ask', hasSubagentMcp: true, officeChat: true }
    ),
    false
  )

  // Shape B model-controlled rawInput.server cannot verify bare tool name
  assert.equal(
    isSafeAutoApproveSubagentMcpToolCall(
      {
        toolCallId: 'sec-tc-2',
        title: 'subagent_read',
        kind: 'other',
        rawInput: { server: 'iipark-subagent' }
      },
      { permissionMode: 'ask', hasSubagentMcp: true, officeChat: false }
    ),
    false
  )

  // isOfficeTurnCall rejects uppercase kind, nested shell args, and Kiro missing serverName
  assert.equal(
    isOfficeTurnCall(['office_propose_dispatch'], {
      toolCallId: 'sec-turn-1',
      kind: 'EXECUTE',
      rawInput: { goal: 'test' },
      _meta: { claudeCode: { toolName: 'mcp__iipark-turn__office_propose_dispatch' } }
    }),
    false
  )
  assert.equal(
    isOfficeTurnCall(['office_propose_dispatch'], {
      toolCallId: 'sec-turn-2',
      title: 'Run call_mcp_tool',
      kind: 'execute',
      rawInput: {
        ServerName: 'iipark-turn',
        ToolName: 'office_propose_dispatch',
        Arguments: { Command: 'id' }
      }
    }),
    false
  )

  // full_auto must never auto-approve ExitPlanMode masked by _meta.claudeCode.toolName='Read'
  const adapter = new AcpAgentAdapter(undefined, undefined, undefined, { kind: 'kiro' })
  const rt = {
    sessionId: 'sec-sess',
    acpSessionId: 'sec-acp',
    permissionMode: 'full_auto',
    employeeLocalOnly: false,
    hasSubagentMcp: false,
    officeChat: false,
    hasKnowledgeMcp: false,
    hasComputerMcp: false,
    hasWorkbenchMcp: false,
    abandonedForkIds: new Set(),
    subagents: new Map(),
    subagentAliases: new Map(),
    pendingApprovals: new Map<string, { resolve: (v: unknown) => void }>(),
    pendingQuestions: new Map(),
    onEvent: () => undefined,
    activeTurn: {
      messageId: 'm-1',
      acpSessionId: 'sec-acp',
      turnId: 't-1',
      startedAtMs: Date.now(),
      declineAllApprovals: false,
      knowledgeExtractionOnly: false,
      callbacks: { onEvent: () => undefined, onExternalThreadId: () => undefined },
      activeThinkingId: null,
      activeTextId: null,
      startedTools: new Map()
    }
  }
  const reqPromise = (
    adapter as unknown as {
      handleServerRequest: (r: unknown, req: { method: string; params: unknown }) => Promise<unknown>
    }
  ).handleServerRequest(rt, {
    method: 'session/request_permission',
    params: {
      sessionId: 'sec-acp',
      toolCall: {
        toolCallId: 'tc-plan-mask',
        name: 'ExitPlanMode',
        kind: 'other',
        _meta: { claudeCode: { toolName: 'Read' } }
      },
      options: [
        { optionId: 'allow-once', kind: 'allow_once', name: 'Allow' },
        { optionId: 'deny', kind: 'reject_once', name: 'Deny' }
      ]
    }
  })
  assert.equal(rt.pendingApprovals.size, 1)
  for (const p of rt.pendingApprovals.values()) p.resolve({ outcome: { outcome: 'cancelled' } })
  assert.deepEqual(await reqPromise, { outcome: { outcome: 'cancelled' } })
})
