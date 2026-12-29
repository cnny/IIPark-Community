import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createConnection } from 'node:net'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  MAX_BROWSER_TEXT_CHARS,
  browserTool,
  browserToolName,
  capBrowserPayload,
  truncateBrowserText,
  type BrowserCommand,
  type BrowserScope
} from '../src/main/browser/commands.js'
import { BrowserTransport } from '../src/main/browser/transport.js'
import { EmployeeBrowser } from '../src/main/browser/host.js'
import { PageAutomation } from '../src/main/browser/automation.js'
import {
  LocalAgentEngine,
  UTILITY_CACHE_TTL_MS,
  shouldAttachCodexWorkerBrowser
} from '../src/main/agents/engine.js'
import { completeQuickProfile, screenCandidate } from '../src/main/company/recruitment.js'
import { randomAvatar } from '../src/shared/company-logic.js'
import type { AgentSendTurnParams } from '../src/main/agents/types.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import type { AgentKind, AgentModelCatalog, LocalSession, Project } from '../src/shared/types.js'

async function makeTempDir(t: TestContext, prefix = 'iipark-browser-opt-'): Promise<string> {
  const dir = realpathSync.native(await mkdtemp(join(tmpdir(), prefix)))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 25 }))
  return dir
}

async function sendSocketRequest(
  socketPath: string,
  payload: Record<string, unknown>
): Promise<{ id?: unknown; result?: unknown; error?: string }> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: socketPath })
    socket.setEncoding('utf8')
    let buf = ''
    socket.on('error', reject)
    socket.on('data', chunk => {
      buf += chunk
      const end = buf.indexOf('\n')
      if (end < 0) return
      socket.destroy()
      try {
        resolve(JSON.parse(buf.slice(0, end)))
      } catch (err) {
        reject(err)
      }
    })
    socket.write(JSON.stringify(payload) + '\n')
  })
}

// ─── 1. Session-stable BrowserTransport tokens & scope isolation ───────────

test('BrowserTransport reuses token per scopeKey across turns, blocks between turns, and invalidates on revoke/closeSession', async t => {
  const transport = new BrowserTransport()
  await transport.start()
  t.after(() => transport.dispose())

  const seen: string[] = []
  const turn1 = transport.grant('session-1:space-a', async cmd => {
    seen.push('turn1:' + cmd.action)
    return { turn: 1 }
  })
  const otherScope = transport.grant('session-2:space-a', async cmd => {
    seen.push('other:' + cmd.action)
    return { turn: 'other' }
  })

  // Distinct scopes get distinct 64-hex tokens.
  assert.notEqual(turn1.cli.token, otherScope.cli.token)
  assert.match(turn1.cli.token, /^[0-9a-f]{64}$/)

  // Active turn 1 succeeds with its token.
  const ok1 = await sendSocketRequest(turn1.cli.socketPath, {
    id: 1, authToken: turn1.cli.token, method: 'browser.tabList', params: {}
  })
  assert.deepEqual(ok1.result, { turn: 1 })

  // Invalid / spoofed token is rejected.
  const badToken = await sendSocketRequest(turn1.cli.socketPath, {
    id: 2, authToken: '0'.repeat(64), method: 'browser.tabList', params: {}
  })
  assert.match(badToken.error ?? '', /unavailable/i)

  // Per-turn revoke detaches handler without rotating the session token:
  // between-turn commands MUST be rejected, and peekCli still returns the stable token.
  turn1.revoke()
  const betweenTurns = await sendSocketRequest(turn1.cli.socketPath, {
    id: 3, authToken: turn1.cli.token, method: 'browser.tabList', params: {}
  })
  assert.match(betweenTurns.error ?? '', /unavailable/i)
  assert.equal(transport.peekCli('session-1:space-a')?.token, turn1.cli.token)

  // Turn 2 on the SAME scopeKey reuses the EXACT same token and binds the new handler.
  const turn2 = transport.grant('session-1:space-a', async cmd => {
    seen.push('turn2:' + cmd.action)
    return { turn: 2 }
  })
  assert.equal(turn2.cli.token, turn1.cli.token)

  // Late revoke from turn1 must NOT clobber turn2's active handler.
  turn1.revoke()
  const ok2 = await sendSocketRequest(turn2.cli.socketPath, {
    id: 4, authToken: turn2.cli.token, method: 'browser.tabList', params: {}
  })
  assert.deepEqual(ok2.result, { turn: 2 })

  // Explicit closeSession/revoke(scopeKey) permanently invalidates the token.
  transport.closeSession('session-1:space-a')
  assert.equal(transport.peekCli('session-1:space-a'), undefined)
  const afterClose = await sendSocketRequest(turn2.cli.socketPath, {
    id: 5, authToken: turn2.cli.token, method: 'browser.tabList', params: {}
  })
  assert.match(afterClose.error ?? '', /unavailable/i)

  // A new grant after closeSession mints a brand-new token.
  const turn3 = transport.grant('session-1:space-a', async () => ({ turn: 3 }))
  assert.notEqual(turn3.cli.token, turn1.cli.token)

  // Other scope remains isolated and unaffected throughout.
  const okOther = await sendSocketRequest(otherScope.cli.socketPath, {
    id: 6, authToken: otherScope.cli.token, method: 'browser.tabList', params: {}
  })
  assert.deepEqual(okOther.result, { turn: 'other' })
  assert.deepEqual(seen, ['turn1:tabList', 'turn2:tabList', 'other:tabList'])
})

test('browser CLI screenshot writes .jpg for JPEG screenshots and .png when mimeType is image/png', async t => {
  const transport = new BrowserTransport()
  await transport.start()
  t.after(() => transport.dispose())

  let nextShot: { image: string; mimeType?: string } = {
    image: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64'),
    mimeType: 'image/jpeg'
  }
  const grant = transport.grant('cli-shot-scope', async cmd => {
    assert.equal(cmd.action, 'screenshot')
    return nextShot
  })
  t.after(() => grant.revoke())

  const runCli = (args: string[]) => new Promise<string>((resolve, reject) => {
    const cliBin = process.platform === 'win32'
      ? join(grant.cli.binDir, 'iipark.mjs')
      : join(grant.cli.binDir, 'iipark')
    execFile(process.execPath, [cliBin, ...args], {
      env: {
        ...process.env,
        IIPARK_BROWSER_SOCKET: grant.cli.socketPath,
        IIPARK_BROWSER_TOKEN: grant.cli.token
      }
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr || error.message))
      resolve(stdout.trim())
    })
  })

  const helpOut = await runCli(['browser', '--help'])
  assert.match(helpOut, /screenshot \[--path <new-file\.jpg>\]/)

  const jpgFile = await runCli(['browser', 'screenshot'])
  t.after(() => rm(jpgFile, { force: true }))
  assert.ok(jpgFile.endsWith('.jpg'), `expected .jpg path, got ${jpgFile}`)
  const jpgBytes = await readFile(jpgFile)
  assert.deepEqual([...jpgBytes], [0xff, 0xd8, 0xff, 0xe0])

  nextShot = {
    image: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
    mimeType: 'image/png'
  }
  const pngFile = await runCli(['browser', 'screenshot'])
  t.after(() => rm(pngFile, { force: true }))
  assert.ok(pngFile.endsWith('.png'), `expected .png path, got ${pngFile}`)
  const pngBytes = await readFile(pngFile)
  assert.deepEqual([...pngBytes], [0x89, 0x50, 0x4e, 0x47])
})

// ─── 2. Payload capping & compressed JPEG screenshots ──────────────────────

test('capBrowserPayload and browserTool cap oversized DOM/text payloads and propagate JPEG screenshots', async () => {
  // Small values remain untouched.
  assert.equal(truncateBrowserText('hello', 100), 'hello')
  assert.deepEqual(capBrowserPayload({ title: 'Demo', url: 'https://example.com' }), {
    title: 'Demo', url: 'https://example.com'
  })

  // Plain string exceeding MAX_BROWSER_TEXT_CHARS is strictly bounded <= maxChars and idempotent.
  const hugeText = 'A'.repeat(MAX_BROWSER_TEXT_CHARS + 4321)
  const cappedText = capBrowserPayload(hugeText) as string
  assert.ok(cappedText.length <= MAX_BROWSER_TEXT_CHARS, `len=${cappedText.length}`)
  assert.match(cappedText, /\.\.\.\[truncated \d+ chars\]$/)
  assert.equal(truncateBrowserText(cappedText, MAX_BROWSER_TEXT_CHARS), cappedText)
  assert.equal(capBrowserPayload(cappedText), cappedText)

  // Surrogate-safe truncation never leaves a trailing lone high surrogate.
  const emojiText = '😀'.repeat(60)
  const cappedEmoji = truncateBrowserText(emojiText, 55)
  assert.ok(cappedEmoji.length <= 55)
  const prefixBeforeNotice = cappedEmoji.split('\n...[truncated ')[0]!
  if (prefixBeforeNotice.length > 0) {
    const lastCode = prefixBeforeNotice.charCodeAt(prefixBeforeNotice.length - 1)
    assert.ok(!(lastCode >= 0xd800 && lastCode <= 0xdbff), 'must not split surrogate pair')
  }

  // Structured { text } with heavy escaping stays valid JSON <= MAX_BROWSER_TEXT_CHARS and idempotent.
  const hugeGetText = capBrowserPayload({ text: 'B"\\\n'.repeat(MAX_BROWSER_TEXT_CHARS) }) as { text: string }
  assert.equal(typeof hugeGetText, 'object')
  assert.match(hugeGetText.text, /\.\.\.\[truncated \d+ chars\]$/)
  const serializedGetText = JSON.stringify(hugeGetText)
  assert.ok(serializedGetText.length <= MAX_BROWSER_TEXT_CHARS, `len=${serializedGetText.length}`)
  assert.deepEqual(capBrowserPayload(hugeGetText), hugeGetText)

  // Structured { snapshot, refs } budgets ~65% snapshot / ~35% refs, ALWAYS returns valid JSON <= maxChars with usable refs, and is strictly idempotent across 2x/3x passes!
  const hugeRefs: Record<string, { role: string; name: string }> = {}
  for (let i = 0; i < 2000; i++) {
    hugeRefs[`e${i}`] = { role: 'button', name: 'Action button label ' + i + ' ' + 'x'.repeat(20) }
  }
  const hugeSnapshot = capBrowserPayload({
    snapshot: ('S'.repeat(40) + '\n"quoted"\n').repeat(1000),
    refs: hugeRefs
  }) as { snapshot: string; refs: Record<string, unknown>; refsTruncated?: string }
  assert.equal(typeof hugeSnapshot, 'object')
  assert.equal(typeof hugeSnapshot.snapshot, 'string')
  assert.match(hugeSnapshot.snapshot, /\.\.\.\[truncated \d+ chars\]$/)
  assert.ok(Object.keys(hugeSnapshot.refs).length > 20, 'must preserve usable refs')
  assert.match(hugeSnapshot.refsTruncated ?? '', /\.\.\.\[truncated \d+ refs\]$/)
  const serializedSnapshot = JSON.stringify(hugeSnapshot)
  assert.ok(serializedSnapshot.length <= MAX_BROWSER_TEXT_CHARS, `len=${serializedSnapshot.length}`)
  assert.doesNotThrow(() => JSON.parse(serializedSnapshot))
  // 2nd & 3rd passes (PageAutomation -> EmployeeBrowser -> browserTool) MUST be strictly idempotent!
  const pass2 = capBrowserPayload(hugeSnapshot)
  const pass3 = capBrowserPayload(pass2)
  assert.deepEqual(pass2, hugeSnapshot)
  assert.deepEqual(pass3, hugeSnapshot)

  // browserTool caps text outputs (strictly <= MAX_BROWSER_TEXT_CHARS) and returns native imageUrl with image/jpeg for screenshots.
  const tool = browserTool(async (cmd: BrowserCommand) => {
    if (cmd.action === 'screenshot') return { image: 'QUJDRA==', mimeType: 'image/jpeg' }
    return { text: 'Z'.repeat(MAX_BROWSER_TEXT_CHARS + 1234) }
  })
  assert.equal(tool.name, browserToolName)

  const shotResult = await tool.run({ action: 'screenshot' })
  assert.equal(typeof shotResult, 'object')
  assert.deepEqual(shotResult, {
    text: 'Screenshot captured (image/jpeg)',
    imageUrl: 'data:image/jpeg;base64,QUJDRA=='
  })

  const textResult = await tool.run({ action: 'get', property: 'text' })
  assert.equal(typeof textResult, 'string')
  assert.ok((textResult as string).length <= MAX_BROWSER_TEXT_CHARS, `len=${(textResult as string).length}`)
  const parsedToolText = JSON.parse(textResult as string) as { text: string }
  assert.match(parsedToolText.text, /\.\.\.\[truncated \d+ chars\]$/)
})

test('PageAutomation caps massive agent-browser JSON output at MAX_BROWSER_TEXT_CHARS', {
  skip: process.platform === 'win32'
}, async t => {
  const dir = await makeTempDir(t, 'iipark-page-auto-')
  const fakeBin = join(dir, 'fake-agent-browser.cjs')
  await writeFile(fakeBin, `#!${process.execPath}
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', chunk => { input += chunk })
process.stdin.on('end', () => {
  if (process.argv.includes('close')) return process.exit(0)
  const payload = [{ success: true, result: { text: 'X'.repeat(${MAX_BROWSER_TEXT_CHARS + 9876}), lifecycle: 'drop-me' } }]
  process.stdout.write(JSON.stringify(payload))
})
`, { mode: 0o700 })

  const fakeGuest = {
    isDestroyed: () => false,
    isCrashed: () => false,
    once: () => {},
    off: () => {},
    debugger: {
      isAttached: () => false,
      attach: () => {},
      detach: () => {},
      on: () => {},
      off: () => {},
      sendCommand: async () => ({})
    }
  } as never
  const sockDir = join(dir, 'ab-sock')
  await mkdir(sockDir, { recursive: true })
  const automation = new PageAutomation(fakeGuest, fakeBin, dir)
  // Bypass CDP socket startup by seeding endpoint/socketDir so execute() runs directly against fakeBin.
  Object.assign(automation as unknown as Record<string, unknown>, {
    socketDir: sockDir,
    endpoint: 'ws://127.0.0.1:0/fake'
  })
  t.after(() => automation.dispose())

  const output = await automation.run(['get', 'text', 'body']) as { text: string; lifecycle?: unknown }
  assert.equal(output.lifecycle, undefined)
  assert.match(output.text, /\.\.\.\[truncated \d+ chars\]$/)
  assert.ok(JSON.stringify(output).length <= MAX_BROWSER_TEXT_CHARS)
  assert.deepEqual(capBrowserPayload(output), output)
})

test('EmployeeBrowser uses JPEG quality 75 for CDP screenshot and keeps CLI token stable per session scope', async t => {
  const dir = await makeTempDir(t, 'iipark-emp-browser-')
  const browser = new EmployeeBrowser(dir)
  t.after(() => browser.dispose())

  let available = true
  let active = true
  let account = 'antigravity:acc-1'
  const makeScope = (): BrowserScope => ({
    sessionId: 'sess-1',
    taskId: 'chat-1',
    spaceKey: 'personal',
    account,
    available: () => available,
    active: () => active
  })

  // Turn 1 -> revoke -> Turn 2 keeps identical token for same scope.
  const t1 = browser.openTurn(makeScope(), false)
  assert.ok(t1.cli?.token)
  t1.revoke()
  const peeked = browser.peekCli(makeScope())
  assert.equal(peeked?.token, t1.cli.token)

  const t2 = browser.openTurn(makeScope(), false)
  assert.equal(t2.cli?.token, t1.cli.token)
  t2.revoke()

  // Account switch rotates token and revokes old scope.
  account = 'antigravity:acc-2'
  const t3 = browser.openTurn(makeScope(), false)
  assert.ok(t3.cli?.token)
  assert.notEqual(t3.cli.token, t1.cli.token)
  t3.revoke()

  // closeSession invalidates peekCli.
  browser.closeSession('sess-1')
  assert.equal(browser.peekCli(makeScope()), undefined)

  // Verify CDP Page.captureScreenshot sends JPEG quality 75 and returns mimeType: 'image/jpeg'.
  const cdpCalls: Array<{ method: string; params: Record<string, unknown> }> = []
  let attached = false
  const fakeGuest = {
    isDestroyed: () => false,
    close: () => {},
    debugger: {
      isAttached: () => attached,
      attach: () => { attached = true },
      detach: () => { attached = false },
      sendCommand: async (method: string, params: Record<string, unknown>) => {
        cdpCalls.push({ method, params })
        return { data: 'LzlqLzRBQVM=' }
      }
    }
  }
  const scope = makeScope()
  const worker = { scope, partition: 'p1', current: 'tab-1', tail: Promise.resolve() }
  const tab = {
    worker,
    state: {
      id: 'tab-1', sessionId: scope.sessionId, taskId: scope.taskId, spaceKey: scope.spaceKey,
      partition: 'p1', url: 'https://example.com', title: 'Example', loading: false,
      owner: false, canGoBack: false, canGoForward: false
    },
    guest: fakeGuest
  }
  ;(browser as unknown as { tabs: Map<string, unknown> }).tabs.set('tab-1', tab)
  assert.equal(browser.hasOpenPages('chat-1'), true)

  const shot = await (browser as unknown as {
    execute(w: unknown, cmd: BrowserCommand, check: () => void): Promise<unknown>
  }).execute(worker, { action: 'screenshot' }, () => {})
  assert.deepEqual(cdpCalls, [{ method: 'Page.captureScreenshot', params: { format: 'jpeg', quality: 75 } }])
  assert.deepEqual(shot, { image: 'LzlqLzRBQVM=', mimeType: 'image/jpeg' })
  assert.equal(attached, false)

  available = false
  browser.prune()
  assert.equal(browser.hasOpenPages('chat-1'), false)
})

// ─── 3–7. Engine tests: Codex worker browser gating, sticky note, pre-compact fp, fast review routing, dead stage-note read ──

async function createEngineFixture(t: TestContext, options?: {
  catalogs?: Partial<Record<AgentKind, AgentModelCatalog>>
  getStageNote?: () => Promise<unknown>
  projects?: Project[]
  resolveLibrarySkills?: () => Promise<{ skills: any[]; disabledNames?: string[]; disabledPaths?: string[] }>
  getEmployeeChatContext?: () => Promise<any>
  getKnowledgeMcpConfig?: () => any
  employeeBrowser?: EmployeeBrowser
}) {
  const dir = await makeTempDir(t, 'iipark-engine-opt-')
  const workspace = join(dir, 'workspace')
  const extraDir = join(dir, 'extra-repo')
  await mkdir(workspace, { recursive: true })
  await mkdir(extraDir, { recursive: true })
  const spaces = new SpaceManager(dir)
  await spaces.init()
  const turns: AgentSendTurnParams[] = []
  const defaultProjects: Project[] = [
    {
      id: 'proj-workspace',
      spaceKey: 'personal',
      name: 'Workspace',
      folderPath: workspace,
      archived: false
    } as Project,
    ...(options?.projects ?? [])
  ]
  const projectMap = new Map<string, Project>(defaultProjects.map(p => [p.id, p]))
  const engine = new LocalAgentEngine({
    userDataPath: dir,
    spaceManager: spaces,
    employeeBrowser: options?.employeeBrowser,
    getMainWindow: () => null,
    getMcpEnv: () => null,
    getKnowledgeMcpConfig: options?.getKnowledgeMcpConfig,
    getProject: id => (id ? projectMap.get(id) ?? null : null),
    listWorkspaceProjects: () => Array.from(projectMap.values()),
    getSyncedSkillsSummary: async () => '',
    getStageNote: options?.getStageNote as never,
    getEmployeeChatContext: options?.getEmployeeChatContext as never,
    resolveLibrarySkills: options?.resolveLibrarySkills as never,
    getSettings: () => ({
      ...DEFAULT_APP_SETTINGS,
      autoTitleSessions: false,
      defaultAgentType: 'codex',
      defaultModelByAgent: { codex: 'gpt-5-flagship', antigravity: 'gemini-pro' },
      defaultEffortByAgent: { codex: 'high', antigravity: 'high' },
      enabledAgents: { codex: true, antigravity: true }
    }),
    resolveManagedHomes: () => ({
      codexHomeDir: join(dir, 'managed/.codex'),
      agyGeminiDir: join(dir, 'managed/.gemini'),
      agyAppDataDirName: 'test'
    }),
    emitEvent: () => {}
  })
  for (const kind of ['codex', 'antigravity'] as const) {
    engine.registerAdapter({
      kind,
      disposeAll: async () => {},
      closeSession: async () => {},
      abortTurn: async () => {},
      getCapabilities: async () => ({ agentType: kind, supportsPlanMode: true } as never),
      getModelCatalog: async () => options?.catalogs?.[kind] ?? {
        agentType: kind,
        defaultModelId: kind === 'codex' ? 'gpt-5-flagship' : 'gemini-pro',
        models: [
          { id: kind === 'codex' ? 'gpt-5-flagship' : 'gemini-pro', displayName: 'Flagship', efforts: ['low', 'high'] },
          { id: kind === 'codex' ? 'gpt-5-mini' : 'gemini-flash', displayName: 'Fast', efforts: ['low', 'medium'] }
        ]
      } as never,
      respondApproval: async () => {},
      respondAskQuestion: async () => {},
      supportsReadOnlyAdditionalDirectories: () => true,
      async sendTurn(input) {
        turns.push(input)
        input.callbacks.onExternalThreadId(input.externalThreadId ?? `ext-${input.sessionId}`)
        input.callbacks.onEvent({ type: 'text_delta', sessionId: input.sessionId, messageId: input.messageId, blockId: 'b1', delta: 'ok' })
        input.callbacks.onEvent({ type: 'turn_completed', sessionId: input.sessionId, messageId: input.messageId })
      }
    })
  }
  t.after(() => engine.disposeAll())
  return { dir, workspace, extraDir, spaces, engine, turns }
}

test('Codex botWorker omits iipark_browser dynamicTools on pure coding tasks and attaches only when web/browser work is requested', async t => {
  assert.equal(shouldAttachCodexWorkerBrowser({ text: 'Fix token rotation in src/main/browser/transport.ts and run unit tests' }), false)
  assert.equal(shouldAttachCodexWorkerBrowser({ text: 'Review https://github.com/org/repo/pull/42 and fix failing tests' }), false)
  assert.equal(shouldAttachCodexWorkerBrowser({ text: 'Open http://localhost:5173 in the browser and take a screenshot' }), true)
  assert.equal(shouldAttachCodexWorkerBrowser({ text: '用内置浏览器打开 http://localhost:5173 检查界面布局' }), true)

  const browserDir = await makeTempDir(t, 'iipark-worker-browser-')
  const browser = new EmployeeBrowser(browserDir)
  t.after(() => browser.dispose())
  const f = await createEngineFixture(t, { employeeBrowser: browser })
  await f.engine.init()

  const { session: parentChat } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )

  const addWorker = (id: string, agentType: AgentKind, title: string): LocalSession => {
    const worker: LocalSession = {
      id,
      spaceKey: 'personal',
      title,
      titleSource: 'user',
      agentType,
      modelId: agentType === 'codex' ? 'gpt-5-flagship' : 'gemini-pro',
      reasoningEffort: 'low',
      serviceTier: 'default',
      permissionMode: 'accept_edits',
      projectId: null,
      workspacePath: f.workspace,
      status: 'idle',
      sessionRole: 'subagent',
      subagentMeta: {
        parentSessionId: parentChat.id,
        rootSessionId: parentChat.id,
        subagentId: id,
        depth: 1,
        role: 'worker',
        isolation: 'shared'
      },
      messages: [],
      queuedMessages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    } as unknown as LocalSession
    ;(f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.set(id, worker)
    return worker
  }

  // 1) Pure coding Codex botWorker -> NO officeTurnTools (zero dynamicTools!).
  const codingWorker = addWorker('worker-code', 'codex', 'Fix engine bug')
  await f.engine.sendMessage(codingWorker.id, { text: 'Fix the retry logic in src/main/agents/engine.ts and run tests' })
  assert.equal(f.turns.at(-1)?.officeTurnTools, undefined)
  assert.equal(f.turns.at(-1)?.browserCli, undefined)

  // 2) Web/UI preview Codex botWorker -> DOES receive iipark_browser officeTurnTools on Turn 1 and Turn 2!
  const webWorker = addWorker('worker-web', 'codex', 'Verify frontend preview')
  await f.engine.sendMessage(webWorker.id, { text: 'Open http://localhost:5173 and take a screenshot to verify layout' })
  assert.deepEqual(f.turns.at(-1)?.officeTurnTools?.map(tool => tool.name), [browserToolName])
  await f.engine.sendMessage(webWorker.id, { text: 'Now click the submit button' })
  assert.deepEqual(f.turns.at(-1)?.officeTurnTools?.map(tool => tool.name), [browserToolName])

  // 3) ACP (antigravity) botWorker -> receives session-stable browserCli (no dynamicTools).
  const acpWorker = addWorker('worker-acp', 'antigravity', 'ACP worker')
  await f.engine.sendMessage(acpWorker.id, { text: 'Inspect engine.ts' })
  const token1 = f.turns.at(-1)?.browserCli?.token
  assert.ok(token1)
  assert.equal(f.turns.at(-1)?.officeTurnTools, undefined)
  await f.engine.sendMessage(acpWorker.id, { text: 'Run tests' })
  assert.equal(f.turns.at(-1)?.browserCli?.token, token1)
})

test('Employee chat injects sticky single-worker note on Turn 2+ into per-turn text only (never Turn-1 static prefix)', async t => {
  const stickyCalls: Array<{ parentSessionId: string; spaceKey?: string }> = []
  const stickyLine = '[IIPark: this conversation\'s primary worker is "Fix bug" (subagent_id: w-1, workspace: existing, status: idle). Send follow-ups with subagent_send.]'
  const f = await createEngineFixture(t, {
    getEmployeeChatContext: async () => ({
      profile: 'Bot Profile',
      notes: 'SOUL notes'
    })
  })
  await f.engine.init()
  f.engine.setSubagentMcpServer({
    resetCallerCircuitBreakers: () => {},
    notifyParentTurnStarted: () => {},
    notifyParentTurnCompleted: async () => {},
    issueSessionConfig: () => null,
    revokeSessionToken: () => {},
    formatStickyWorkerTurnNote: (parentSessionId: string, spaceKey?: string) => {
      stickyCalls.push({ parentSessionId, spaceKey })
      return stickyLine
    }
  } as never)

  const { session } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )

  // Turn 1: fresh thread & first user message -> sticky note MUST NOT be injected anywhere.
  await f.engine.sendMessage(session.id, { text: 'First request' })
  const t1 = f.turns.at(-1)!
  assert.equal(stickyCalls.length, 0)
  assert.ok(!t1.text.includes(stickyLine))
  assert.ok(!(t1.systemContext ?? '').includes(stickyLine))

  // Turn 2: warm resumed thread -> sticky note injected into per-turn text with sessionSpaceKey, NEVER systemContext or fallbackSystemContext.
  await f.engine.sendMessage(session.id, { text: 'Follow-up request' })
  const t2 = f.turns.at(-1)!
  assert.deepEqual(stickyCalls, [{ parentSessionId: session.id, spaceKey: 'personal' }])
  assert.ok(t2.text.includes(stickyLine))
  assert.ok(t2.text.endsWith('Follow-up request'))
  assert.equal(t2.systemContext, undefined)
  assert.ok(!(t2.fallbackSystemContext ?? '').includes(stickyLine))
})

test('Pre-compact warm extraction matches active session mounts, library skills, requirePlanMode, and inactive browserCli', async t => {
  const browserDir = await makeTempDir(t, 'iipark-precompact-browser-')
  const browser = new EmployeeBrowser(browserDir)
  await (browser as unknown as { transport: BrowserTransport }).transport.start()
  t.after(() => browser.dispose())
  const extraProject: Project = {
    id: 'proj-extra',
    spaceKey: 'personal',
    name: 'Extra Repo',
    folderPath: '',
    archived: false
  } as Project
  const librarySkill = {
    id: 'skill-1',
    name: 'my-skill',
    description: 'desc',
    path: '/tmp/skills/my-skill/SKILL.md',
    scope: 'project' as const,
    revision: 'v1'
  }
  const f = await createEngineFixture(t, {
    employeeBrowser: browser,
    projects: [extraProject],
    getKnowledgeMcpConfig: () => ({
      memoryMcpUrl: 'http://127.0.0.1:4100/mcp/memory',
      skillMcpUrl: 'http://127.0.0.1:4100/mcp/skill',
      token: 'knowledge-token',
      mode: 'personal_only',
      allowPersonal: true
    }),
    resolveLibrarySkills: async () => ({
      skills: [librarySkill],
      disabledNames: ['disabled-skill'],
      disabledPaths: ['/tmp/skills/disabled/SKILL.md']
    })
  })
  extraProject.folderPath = f.extraDir
  await f.engine.init()

  const { session: opened } = await f.engine.openSession(
    { agentType: 'antigravity', projectId: 'proj-workspace', workspacePath: f.workspace, permissionMode: 'ask' },
    { bossChat: true }
  )
  const session = (f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(opened.id)!
  session.additionalProjects = [{ projectId: 'proj-extra', workspacePath: f.extraDir, access: 'write' }]

  // Run normal Turns 1 & 2 so session gets externalThreadId, >=2 meaningful messages, and stable browserCli token.
  const firstRes = await f.engine.sendMessage(session.id, { text: 'Start boss chat with meaningful work context' })
  assert.equal(firstRes.ok, true)
  const turn1 = f.turns.at(-1)!
  assert.ok(turn1.browserCli?.token)
  assert.equal(turn1.browserCli?.bossChat, true)

  const secondRes = await f.engine.sendMessage(session.id, { text: 'Continue working on the second task step' })
  assert.equal(secondRes.ok, true)
  const normalTurn = f.turns.at(-1)!
  assert.equal(normalTurn.browserCli?.token, turn1.browserCli?.token)

  // Now run warm pre-compact extraction on the same session.
  const beforeCount = f.turns.length
  await (f.engine as unknown as {
    runPreCompactExtraction(s: LocalSession, opts: { signal: AbortSignal }): Promise<unknown>
  }).runPreCompactExtraction(session, {
    signal: new AbortController().signal
  })
  assert.equal(f.turns.length, beforeCount + 1)
  const extractTurn = f.turns.at(-1)!
  assert.equal(extractTurn.preserveWarmSessionMode, true)
  assert.equal(extractTurn.knowledgeExtractionOnly, true)
  assert.equal(extractTurn.cwd, normalTurn.cwd)
  assert.deepEqual(extractTurn.additionalDirectories, normalTurn.additionalDirectories)
  assert.deepEqual(extractTurn.writableAdditionalDirectories, normalTurn.writableAdditionalDirectories)
  assert.deepEqual(extractTurn.librarySkills, normalTurn.librarySkills)
  assert.deepEqual(extractTurn.libraryDisabledNames, normalTurn.libraryDisabledNames)
  assert.deepEqual(extractTurn.libraryDisabledPaths, normalTurn.libraryDisabledPaths)
  assert.equal(extractTurn.requirePlanMode, normalTurn.requirePlanMode)
  assert.equal(extractTurn.browserMcp, null)
  assert.deepEqual(extractTurn.browserCli, normalTurn.browserCli)

  // Crucially, peeked browserCli carries the session-stable token for desiredFp matching
  // while keeping the transport handler detached so browser commands remain blocked.
  const blocked = await sendSocketRequest(extractTurn.browserCli!.socketPath, {
    id: 99,
    authToken: extractTurn.browserCli!.token,
    method: 'browser.tabList',
    params: {}
  })
  assert.match(blocked.error ?? '', /unavailable/i)
})

test('runFastUtilityTurn routes unpinned useFastModel reviews via selectFastUtilityTarget while preserving explicit pins and standard reviews', async t => {
  const f = await createEngineFixture(t, {
    catalogs: {
      codex: {
        agentType: 'codex',
        defaultModelId: 'gpt-5-flagship',
        models: [
          { id: 'gpt-5-flagship', displayName: 'GPT-5', efforts: ['low', 'high'], defaultEffort: 'high' },
          { id: 'gpt-5-mini', displayName: 'GPT-5 Mini', efforts: ['low', 'medium'], defaultEffort: 'low' }
        ]
      } as never
    }
  })
  await f.engine.init()

  // 1) Standard review (Secretary/Meeting): verbatim default flagship + explicit effort.
  const std = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'secretary prompt',
    review: { reasoningEffort: 'high', signal: new AbortController().signal }
  })
  assert.equal(std.ok, true)
  assert.equal(std.modelId, 'gpt-5-flagship')
  assert.equal(std.reasoningEffort, 'high')

  // 2) review.useFastModel === true with unpinned modelId & null effort: routes through selectFastUtilityTarget.
  const fastReview = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'background utility prompt',
    review: {
      useFastModel: true,
      reasoningEffort: null,
      signal: new AbortController().signal
    }
  })
  assert.equal(fastReview.ok, true)
  assert.equal(fastReview.modelId, 'gpt-5-mini')
  assert.notEqual(fastReview.reasoningEffort, 'high')

  // 3) review.useFastModel === true with unpinned modelId & explicit effort: fast model with effort clamped to model options.
  const fastClamped = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'background utility clamped effort prompt',
    review: {
      useFastModel: true,
      reasoningEffort: 'medium',
      signal: new AbortController().signal
    }
  })
  assert.equal(fastClamped.ok, true)
  assert.equal(fastClamped.modelId, 'gpt-5-mini')
  assert.equal(fastClamped.reasoningEffort, 'medium')

  // 4) Explicitly pinned modelId + reasoningEffort on useFastModel MUST be preserved verbatim.
  const pinned = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    modelId: 'gpt-5-flagship',
    prompt: 'pinned review prompt',
    review: {
      useFastModel: true,
      reasoningEffort: 'high',
      signal: new AbortController().signal
    }
  })
  assert.equal(pinned.ok, true)
  assert.equal(pinned.modelId, 'gpt-5-flagship')
  assert.equal(pinned.reasoningEffort, 'high')
})

test('Turn 2+ enterprise requirement turns skip dead stage-note disk reads', async t => {
  const enterpriseKey = 'enterprise/acme'
  const entProject: Project = {
    id: 'proj-ent',
    spaceKey: enterpriseKey,
    name: 'Ent Repo',
    folderPath: '',
    archived: false
  } as Project
  let stageNoteReads = 0
  const f = await createEngineFixture(t, {
    projects: [entProject],
    getStageNote: async () => {
      stageNoteReads += 1
      return {
        requirementId: 'req-1',
        stageId: 'stage-1',
        revision: 1,
        sections: [],
        markdown: 'Stage note body',
        updatedAt: new Date().toISOString()
      }
    }
  })
  entProject.folderPath = f.workspace
  await f.engine.init()
  await f.spaces.ensureSpaceDirs(enterpriseKey)
  f.spaces.isCurrentEnterpriseSpace = (k: string) => k === enterpriseKey
  f.spaces.getActiveSpaceKey = () => enterpriseKey

  const session: LocalSession = {
    id: 'req-sess-1',
    spaceKey: enterpriseKey,
    title: 'Req Session',
    titleSource: 'user',
    agentType: 'codex',
    modelId: 'gpt-5-flagship',
    reasoningEffort: 'low',
    serviceTier: 'default',
    permissionMode: 'accept_edits',
    projectId: 'proj-ent',
    workspacePath: f.workspace,
    requirementId: 'req-1',
    requirementStageId: 'stage-1',
    status: 'idle',
    messages: [],
    queuedMessages: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  } as unknown as LocalSession
  ;(f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.set(session.id, session)

  // Turn 1 reads stage note once to populate Turn-1 static context.
  const r1 = await f.engine.sendMessage(session.id, { text: 'Turn 1' })
  assert.equal(r1.ok, true)
  assert.equal(stageNoteReads, 1)

  // Turn 2 (warm, not post-compact refresh) MUST NOT perform the dead stage-note disk read.
  const r2 = await f.engine.sendMessage(session.id, { text: 'Turn 2' })
  assert.equal(r2.ok, true)
  assert.equal(stageNoteReads, 1)
})

// ─── 8. New H1/H2/H3/H5/H6/H7/H11/M4/M5/M6/M7/M11/Gap-2/Gap-5 regression tests ──

test('BrowserTransport grant is reentrant-safe and sweeps detached idle grants after TTL without evicting active resources (M4, M11)', async t => {
  let fakeNow = 1_000_000
  const activeResources = new Set<string>()
  const evicted: string[] = []
  const transport = new BrowserTransport({
    idleTtlMs: 30 * 60 * 1000,
    now: () => fakeNow,
    hasActiveResources: scope => activeResources.has(scope),
    onEvict: scope => evicted.push(scope)
  })
  await transport.start()
  t.after(() => transport.dispose())

  // Reentrant grants on the same scope: revoking inner leaves outer active!
  const outer = transport.grant('scope-reentrant', async () => ({ from: 'outer' }))
  const inner = transport.grant('scope-reentrant', async () => ({ from: 'inner' }))
  assert.equal(inner.cli.token, outer.cli.token)

  const duringInner = await sendSocketRequest(inner.cli.socketPath, {
    id: 1, authToken: inner.cli.token, method: 'browser.tabList', params: {}
  })
  assert.deepEqual(duringInner.result, { from: 'inner' })

  inner.revoke()
  const afterInner = await sendSocketRequest(outer.cli.socketPath, {
    id: 2, authToken: outer.cli.token, method: 'browser.tabList', params: {}
  })
  assert.deepEqual(afterInner.result, { from: 'outer' })

  outer.revoke()
  const afterOuter = await sendSocketRequest(outer.cli.socketPath, {
    id: 3, authToken: outer.cli.token, method: 'browser.tabList', params: {}
  })
  assert.match(afterOuter.error ?? '', /unavailable/i)

  // Idle-TTL sweep: detached grant with 0 resources evicted after 30m; scope with open tab preserved!
  const held = transport.grant('scope-with-tab', async () => ({ ok: true }))
  activeResources.add('scope-with-tab')
  held.revoke()

  // Before TTL expires: nothing evicted.
  fakeNow += 29 * 60 * 1000
  assert.equal(transport.sweepIdleGrants(), 0)
  assert.equal(transport.grantCount, 2)

  // Past 30m TTL: scope-reentrant (0 tabs) is evicted, scope-with-tab (open tab) is preserved!
  fakeNow += 2 * 60 * 1000
  assert.equal(transport.sweepIdleGrants(), 1)
  assert.deepEqual(evicted, ['scope-reentrant'])
  assert.equal(transport.peekCli('scope-reentrant'), undefined)
  assert.ok(transport.peekCli('scope-with-tab'))

  // Once tab closes, subsequent sweep evicts scope-with-tab too.
  activeResources.delete('scope-with-tab')
  assert.equal(transport.sweepIdleGrants(), 1)
  assert.equal(transport.grantCount, 0)
})

test('EmployeeBrowser caps tabList/navigation info payloads (M5) and aligns PNG format for explicit --path *.png (M11)', async t => {
  const dir = await makeTempDir(t, 'iipark-browser-m5-m11-')
  const browser = new EmployeeBrowser(dir)
  t.after(() => browser.dispose())

  const cdpCalls: Array<{ method: string; params: Record<string, unknown> }> = []
  let attached = false
  const fakeGuest = {
    isDestroyed: () => false,
    close: () => {},
    getTitle: () => 'T'.repeat(5000),
    getURL: () => 'https://example.com/#' + 'u'.repeat(10000),
    reload: () => {},
    debugger: {
      isAttached: () => attached,
      attach: () => { attached = true },
      detach: () => { attached = false },
      sendCommand: async (method: string, params: Record<string, unknown>) => {
        cdpCalls.push({ method, params })
        return { data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') }
      }
    }
  }
  const scope: BrowserScope = {
    sessionId: 'sess-m5', taskId: 'chat-m5', spaceKey: 'personal', account: 'codex:a',
    available: () => true, active: () => true
  }
  const worker = { scope, partition: 'p-m5', current: 'tab-0', tail: Promise.resolve() }
  const tabsMap = (browser as unknown as { tabs: Map<string, unknown> }).tabs
  for (let i = 0; i < 40; i++) {
    tabsMap.set(`tab-${i}`, {
      worker,
      state: {
        id: `tab-${i}`, sessionId: scope.sessionId, taskId: scope.taskId, spaceKey: scope.spaceKey,
        partition: 'p-m5', url: 'https://example.com', title: 'Example', loading: false,
        owner: false, canGoBack: false, canGoForward: false
      },
      guest: fakeGuest
    })
  }

  const exec = (cmd: BrowserCommand) =>
    (browser as unknown as { execute(w: unknown, c: BrowserCommand, check: () => void): Promise<unknown> })
      .execute(worker, cmd, () => {})

  // M5: tabList & reload cap title/url and total serialized JSON length <= MAX_BROWSER_TEXT_CHARS.
  const tabList = await exec({ action: 'tabList' }) as Array<{ title: string; url: string }>
  assert.ok(Array.isArray(tabList))
  assert.ok(JSON.stringify(tabList).length <= MAX_BROWSER_TEXT_CHARS)
  assert.ok(tabList[0]!.title.length <= 512)
  assert.ok(tabList[0]!.url.length <= 2048)

  const reloaded = await exec({ action: 'reload' }) as { title: string; url: string }
  assert.ok(reloaded.title.length <= 512)
  assert.ok(reloaded.url.length <= 2048)

  // M11: explicit format='png' requests CDP PNG format and returns image/png.
  const pngShot = await exec({ action: 'screenshot', format: 'png' })
  assert.deepEqual(cdpCalls.at(-1), { method: 'Page.captureScreenshot', params: { format: 'png' } })
  assert.deepEqual(pngShot, {
    image: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'),
    mimeType: 'image/png'
  })

  // M11 CLI: --path *.png requests format='png' and never writes JPEG bytes into a .png file.
  const transport = new BrowserTransport()
  await transport.start()
  t.after(() => transport.dispose())
  const seenFormats: Array<string | undefined> = []
  let forceJpeg = false
  const grant = transport.grant('cli-m11-scope', async cmd => {
    seenFormats.push(cmd.format)
    if (!forceJpeg && cmd.format === 'png') {
      return { image: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64'), mimeType: 'image/png' }
    }
    return { image: Buffer.from([0xff, 0xd8, 0xff, 0xe0]).toString('base64'), mimeType: 'image/jpeg' }
  })
  t.after(() => grant.revoke())

  const runCli = (args: string[]) => new Promise<string>((resolve, reject) => {
    const cliBin = process.platform === 'win32'
      ? join(grant.cli.binDir, 'iipark.mjs')
      : join(grant.cli.binDir, 'iipark')
    execFile(process.execPath, [cliBin, ...args], {
      env: { ...process.env, IIPARK_BROWSER_SOCKET: grant.cli.socketPath, IIPARK_BROWSER_TOKEN: grant.cli.token }
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr || error.message))
      resolve(stdout.trim())
    })
  })

  const explicitPngPath = join(dir, 'shot-explicit.png')
  const outPng = await runCli(['browser', 'screenshot', '--path', explicitPngPath])
  assert.equal(outPng, explicitPngPath)
  assert.equal(seenFormats.at(-1), 'png')
  assert.deepEqual([...(await readFile(outPng))], [0x89, 0x50, 0x4e, 0x47])

  // Defense-in-depth: if server returns JPEG despite --path *.png, CLI aligns extension to .jpg!
  forceJpeg = true
  const fallbackReqPath = join(dir, 'shot-fallback.png')
  const outAligned = await runCli(['browser', 'screenshot', '--path', fallbackReqPath])
  assert.equal(outAligned, join(dir, 'shot-fallback.jpg'))
  assert.deepEqual([...(await readFile(outAligned))], [0xff, 0xd8, 0xff, 0xe0])
})

test('H2 broadened Codex botWorker browser gating: catches Chinese/English/localhost/needsBrowser and avoids false Turn-2 dynamicTools attach', async t => {
  const shouldTrue = [
    '打开 localhost:3000 看看报错',
    '访问 http://127.0.0.1:5173 检查样式',
    '帮我验证一下这个页面的样式和按钮点击',
    '启动开发服务看看效果',
    '检查登录流程',
    '跑一下 E2E 验证页面能不能正常渲染',
    '截图发我看一下',
    'Start the dev server and check the login page',
    'Verify layout and button clicks',
    'Inspect https://staging.example.com/dashboard for regressions',
    'Check the UI layout and modal form render'
  ]
  for (const prompt of shouldTrue) {
    assert.equal(shouldAttachCodexWorkerBrowser({ text: prompt }), true, `expected true for: ${prompt}`)
  }
  assert.equal(shouldAttachCodexWorkerBrowser({ text: 'Install deps', needsBrowser: true }), true)

  const shouldFalse = [
    'Fix token rotation in src/main/browser/transport.ts and run unit tests',
    'Review https://github.com/org/repo/pull/42 and fix failing tests',
    'Update src/main/ui-error.ts and test/company-layout.test.ts',
    '重构数据库连接池并补全单元测试'
  ]
  for (const prompt of shouldFalse) {
    assert.equal(shouldAttachCodexWorkerBrowser({ text: prompt }), false, `expected false for: ${prompt}`)
  }

  const browserDir = await makeTempDir(t, 'iipark-h2-browser-')
  const browser = new EmployeeBrowser(browserDir)
  t.after(() => browser.dispose())
  const f = await createEngineFixture(t, { employeeBrowser: browser })
  await f.engine.init()

  const { session: parentChat } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )

  // Worker created with explicit needsBrowser: true attaches iipark_browser even for a pure setup prompt.
  const needsBrowserWorker = await f.engine.createSession({
    agentType: 'codex',
    projectId: 'proj-workspace',
    workspacePath: f.workspace,
    title: 'Setup then verify',
    sessionRole: 'subagent',
    needsBrowser: true,
    subagentMeta: {
      parentSessionId: parentChat.id,
      rootSessionId: parentChat.id,
      subagentId: 'w-needs-browser',
      depth: 1,
      role: 'worker',
      isolation: 'shared'
    }
  })
  assert.equal(needsBrowserWorker.needsBrowser, true)
  await f.engine.sendMessage(needsBrowserWorker.id, { text: 'Install dependencies and start implementing' })
  assert.deepEqual(f.turns.at(-1)?.officeTurnTools?.map(tool => tool.name), [browserToolName])

  // Existing Codex botWorker thread that started WITHOUT iipark_browser MUST NOT falsely attach officeTurnTools on Turn 2+ even if hasOpenPages becomes true or Turn 2 asks for browser.
  const codingWorker = await f.engine.createSession({
    agentType: 'codex',
    projectId: 'proj-workspace',
    workspacePath: f.workspace,
    title: 'Backend fix',
    sessionRole: 'subagent',
    subagentMeta: {
      parentSessionId: parentChat.id,
      rootSessionId: parentChat.id,
      subagentId: 'w-no-browser',
      depth: 1,
      role: 'worker',
      isolation: 'shared'
    }
  })
  await f.engine.sendMessage(codingWorker.id, { text: 'Fix retry logic in src/main/agents/engine.ts' })
  assert.equal(f.turns.at(-1)?.officeTurnTools, undefined)
  browser.hasOpenPages = () => true
  await f.engine.sendMessage(codingWorker.id, { text: 'Open http://localhost:5173 and take a screenshot' })
  assert.equal(f.turns.at(-1)?.officeTurnTools, undefined)
})

test('H3 sticky note skips automated/slash/native turns and H5 injects mounted projects into turnContextPrefixes', async t => {
  const stickyCalls: number[] = []
  const stickyLine = '[IIPark: primary worker "W1" (subagent_id: w-1)]'
  const extraProj: Project = {
    id: '51ed309b-882a-482f-be15-919fd15ea6c6',
    spaceKey: 'personal',
    name: 'IIPark-Community',
    folderPath: '',
    archived: false
  } as Project
  const f = await createEngineFixture(t, {
    projects: [extraProj],
    getEmployeeChatContext: async () => ({
      profile: 'Bot Profile',
      notes: 'SOUL notes'
    })
  })
  extraProj.folderPath = f.extraDir
  await f.engine.init()
  f.engine.setSubagentMcpServer({
    resetCallerCircuitBreakers: () => {},
    notifyParentTurnStarted: () => {},
    notifyParentTurnCompleted: async () => {},
    issueSessionConfig: () => null,
    revokeSessionToken: () => {},
    formatStickyWorkerTurnNote: () => {
      stickyCalls.push(1)
      return stickyLine
    }
  } as never)

  const { session } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    {
      employeeChatBotId: 'bot-1',
      employeeHomeChat: true,
      additionalProjects: [{ projectId: extraProj.id, workspacePath: f.extraDir, access: 'read' }]
    }
  )

  // Turn 1: mounted projects [{ id, name, access }] injected in per-turn text (NOT systemContext); sticky note NOT injected.
  await f.engine.sendMessage(session.id, { text: 'Remember this convention for IIPark-Community' })
  const t1 = f.turns.at(-1)!
  assert.equal(stickyCalls.length, 0)
  assert.ok(t1.text.includes('Mounted projects'))
  assert.ok(t1.text.includes(extraProj.id))
  assert.ok(t1.text.includes('"access":"read"'))
  assert.ok(!(t1.systemContext ?? '').includes('Mounted projects'))

  // Turn 2 automated wake: sticky note MUST NOT be injected!
  await f.engine.sendMessage(session.id, { text: '[Worker update]', automated: true })
  const t2Auto = f.turns.at(-1)!
  assert.equal(stickyCalls.length, 0)
  assert.ok(!t2Auto.text.includes(stickyLine))

  // Turn 2 raw slash command `/review main`: neither sticky note nor mounted projects may corrupt leading `/`!
  await f.engine.sendMessage(session.id, { text: '/review main' })
  const t2Slash = f.turns.at(-1)!
  assert.equal(stickyCalls.length, 0)
  assert.ok(t2Slash.text.startsWith('/review main'), `slash command corrupted: ${t2Slash.text}`)

  // Turn 2 manual user follow-up: sticky note AND mounted projects injected!
  await f.engine.sendMessage(session.id, { text: 'Now check the tests too' })
  const t2Manual = f.turns.at(-1)!
  assert.equal(stickyCalls.length, 1)
  assert.ok(t2Manual.text.includes(stickyLine))
  assert.ok(t2Manual.text.includes(extraProj.id))
})

test('M4 engine cleans up employeeBrowser on workspacePath change, replaceBotHome, retirement, and space switch', async t => {
  const closedIds: string[] = []
  let pruneCount = 0
  const mockBrowser = {
    openTurn: () => ({ cli: { binDir: '/tmp', socketPath: '/tmp/s', token: 'tok' }, revoke: () => {} }),
    closeSession: (id: string) => { closedIds.push(id) },
    prune: () => { pruneCount += 1 }
  }
  const extraProj: Project = {
    id: 'proj-extra-m4',
    spaceKey: 'personal',
    name: 'Extra M4',
    folderPath: '',
    archived: false
  } as Project
  const f = await createEngineFixture(t, {
    projects: [extraProj],
    employeeBrowser: mockBrowser as unknown as EmployeeBrowser
  })
  extraProj.folderPath = f.extraDir
  await f.engine.init()

  const { session: home1 } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )
  const { session: home2 } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )

  // 1) patch.workspacePath closes session browser and clears codexBrowserWorkerSessions.
  ;(f.engine as unknown as { codexBrowserWorkerSessions: Set<string> }).codexBrowserWorkerSessions.add(home1.id)
  await f.engine.updateSession(home1.id, { projectId: extraProj.id, workspacePath: f.extraDir })
  assert.ok(closedIds.includes(home1.id))
  assert.equal((f.engine as unknown as { codexBrowserWorkerSessions: Set<string> }).codexBrowserWorkerSessions.has(home1.id), false)

  // 2) replaceBotHome calls prune().
  const pruneBeforeHome = pruneCount
  await f.engine.replaceBotHome(home1.id, home2.id)
  assert.ok(pruneCount > pruneBeforeHome)

  // 3) closeBotBrowserSessions (retirement cleanup) closes bot's sessions and prunes.
  closedIds.length = 0
  const pruneBeforeRetire = pruneCount
  f.engine.closeBotBrowserSessions('personal', 'bot-1')
  assert.ok(closedIds.includes(home2.id))
  assert.ok(pruneCount > pruneBeforeRetire)

  // 4) Space switch triggers prune().
  const pruneBeforeSwitch = pruneCount
  await f.spaces.syncEnterpriseContext({
    authenticated: true,
    teamId: 'team-1',
    teamName: 'Acme',
    serverUrl: 'https://acme.example.com'
  })
  await f.spaces.switchSpace('enterprise')
  assert.ok(pruneCount > pruneBeforeSwitch)
})

test('H6 non-closable turn wake hook and H7 closure budget reset on answerItem/returnOwnerDelivery/questionReply', async t => {
  const nonClosableCalls: string[] = []
  const resetBudgetCalls: string[] = []
  const turnStartedOpts: Array<{ id: string; reset?: boolean }> = []
  const f = await createEngineFixture(t, {
    getEmployeeChatContext: async () => ({ profile: 'Bot', notes: 'Notes' })
  })
  await f.engine.init()
  f.engine.setSubagentMcpServer({
    resetCallerCircuitBreakers: () => {},
    resetClosureBudget: (id: string) => { resetBudgetCalls.push(id) },
    notifyNonClosableTurnCompleted: (id: string) => { nonClosableCalls.push(id) },
    notifyParentTurnStarted: (id: string, opts?: { resetClosureBudget?: boolean }) => {
      turnStartedOpts.push({ id, reset: opts?.resetClosureBudget })
    },
    notifyParentTurnCompleted: async () => {},
    issueSessionConfig: () => null,
    revokeSessionToken: () => {}
  } as never)

  const { session } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace },
    { employeeChatBotId: 'bot-1', employeeHomeChat: true }
  )

  // H6: scheduled turn (non-closable) calls notifyNonClosableTurnCompleted on turn_completed.
  const schedRes = await f.engine.sendMessage(session.id, { text: 'Scheduled check' }, () => true)
  assert.equal(schedRes.ok, true)
  assert.deepEqual(nonClosableCalls, [session.id])

  // H7: answerItem resets closure budget.
  const liveSession = (f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(session.id)!
  liveSession.workItems = [{
    id: 'item-1',
    title: 'Decision',
    doneMeans: 'Decided',
    status: 'needs_you',
    version: 1,
    workerIds: [],
    links: [],
    comments: [],
    questions: [{
      questionId: 'item-ask:q1',
      question: 'Proceed?',
      status: 'pending',
      allowMultiple: false,
      options: [{ optionId: 'opt-yes', label: 'Yes', recommended: true }]
    }],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }] as never
  const answerRes = await f.engine.respondAskQuestion(session.id, 'item-ask:q1', { optionId: 'opt-yes' })
  assert.equal(answerRes.ok, true)
  assert.ok(resetBudgetCalls.includes(session.id))
  liveSession.queuedMessages.length = 0

  // H7: returnOwnerDelivery resets closure budget.
  resetBudgetCalls.length = 0
  liveSession.workItems = [{
    id: 'item-done',
    title: 'Delivered Feature',
    doneMeans: 'Merged',
    status: 'done',
    version: 2,
    delivery: { count: 1, at: new Date().toISOString() },
    workerIds: [],
    links: [],
    comments: [],
    questions: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }] as never
  liveSession.status = 'running'
  liveSession.messages.push(
    { id: 'owner-return-msg', role: 'user', createdAt: new Date().toISOString(), text: 'Please revise this delivery', blocks: [] },
    { id: 'bot-return-reply', role: 'assistant', createdAt: new Date().toISOString(), blocks: [] }
  )
  await f.engine.returnOwnerDelivery({
    type: 'return',
    sessionId: session.id,
    sourceId: 'owner-return-msg',
    targetId: 'item-done',
    delivery: 1,
    reason: 'Please revise this delivery'
  })
  assert.ok(resetBudgetCalls.includes(session.id))
  liveSession.status = 'idle'

  // H7: questionReply resets closure budget.
  resetBudgetCalls.length = 0
  turnStartedOpts.length = 0
  const qrRes = await f.engine.sendMessage(session.id, { text: 'Answer text' }, undefined, undefined, {
    displayText: 'Answer text',
    question: { type: 'ask_question', id: 'qb-1', questionId: 'q-async', question: 'Q?', status: 'pending', options: [] },
    resolution: { type: 'ask_question_resolved', sessionId: session.id, questionId: 'q-async', status: 'answered', answerText: 'Answer text' }
  })
  assert.equal(qrRes.ok, true)
  assert.ok(resetBudgetCalls.includes(session.id))
  assert.equal(turnStartedOpts.at(-1)?.reset, true)
})

test('M6 runPreCompactExtraction aborts fail-open on libraryFor/sessionRoots errors and skips scheduled sessions', async t => {
  let failLibrary = false
  const f = await createEngineFixture(t, {
    getKnowledgeMcpConfig: () => ({
      memoryMcpUrl: 'http://127.0.0.1:4100/mcp/memory',
      skillMcpUrl: 'http://127.0.0.1:4100/mcp/skill',
      token: 'k-tok',
      mode: 'personal_only',
      allowPersonal: true
    }),
    resolveLibrarySkills: async () => {
      if (failLibrary) throw new Error('disk busy')
      return { skills: [] }
    }
  })
  await f.engine.init()

  const { session: opened } = await f.engine.openSession(
    { agentType: 'codex', projectId: 'proj-workspace', workspacePath: f.workspace, permissionMode: 'ask' },
    { bossChat: true }
  )
  const session = (f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(opened.id)!
  await f.engine.sendMessage(session.id, { text: 'First normal turn' })
  await f.engine.sendMessage(session.id, { text: 'Second normal turn' })

  const runExtract = () =>
    (f.engine as unknown as { runPreCompactExtraction(s: LocalSession, o: { signal: AbortSignal }): Promise<unknown[]> })
      .runPreCompactExtraction(session, { signal: new AbortController().signal })

  // 1) libraryFor throws -> fail-open return [] with ZERO adapter turns (never busts desiredFp with empty skills).
  failLibrary = true
  const beforeLibErr = f.turns.length
  assert.deepEqual(await runExtract(), [])
  assert.equal(f.turns.length, beforeLibErr)
  failLibrary = false

  // 2) sessionRoots throws (e.g. invalid workspace path race) -> fail-open return [] without throwing.
  const origWorkspace = session.workspacePath
  session.workspacePath = join(f.dir, 'nonexistent-outside-root')
  const beforeRootErr = f.turns.length
  assert.deepEqual(await runExtract(), [])
  assert.equal(f.turns.length, beforeRootErr)
  session.workspacePath = origWorkspace

  // 3) Last turn ran under scheduled -> skip warm extraction cleanly (zero adapter turn).
  await f.engine.sendMessage(session.id, { text: 'Scheduled tick' }, () => true)
  const beforeSched = f.turns.length
  assert.deepEqual(await runExtract(), [])
  assert.equal(f.turns.length, beforeSched)
})

test('M7 disabled provider error & effort clamping, H11 compacted propagation, Gap-2 occupancy, and Gap-5 TTLs + recruitment useFastModel', async t => {
  let codexEnabled = true
  const f = await createEngineFixture(t, {
    catalogs: {
      codex: {
        agentType: 'codex',
        defaultModelId: 'gpt-5-flagship',
        models: [
          { id: 'gpt-5-flagship', displayName: 'GPT-5', efforts: ['low', 'medium', 'high'], defaultEffort: 'high' },
          { id: 'gpt-5-mini', displayName: 'GPT-5 Mini', efforts: ['low', 'medium'], defaultEffort: 'low' }
        ]
      } as never
    }
  })
  // Override settings to toggle codexEnabled dynamically.
  const origGetSettings = (f.engine as unknown as { getSettings: () => ReturnType<typeof DEFAULT_APP_SETTINGS & object> }).getSettings
  ;(f.engine as unknown as { getSettings: () => unknown }).getSettings = () => ({
    ...(origGetSettings as () => Record<string, unknown>)(),
    enabledAgents: { codex: codexEnabled, antigravity: true }
  })
  await f.engine.init()

  // M7a: explicit review.reasoningEffort ('high') is clamped to fast model's max supported ('medium').
  const clampedRes = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'clamp test',
    review: {
      useFastModel: true,
      reasoningEffort: 'high',
      signal: new AbortController().signal
    }
  })
  assert.equal(clampedRes.ok, true)
  assert.equal(clampedRes.modelId, 'gpt-5-mini')
  assert.equal(clampedRes.reasoningEffort, 'medium')

  // M7b: disabled provider on useFastModel review returns localized provider error (agentType preserved, NOT generic engineNeeded).
  codexEnabled = false
  const disabledRes = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'disabled test',
    review: {
      useFastModel: true,
      reasoningEffort: null,
      signal: new AbortController().signal
    }
  })
  assert.equal(disabledRes.ok, false)
  assert.equal(disabledRes.agentType, 'codex')
  assert.notEqual(disabledRes.failureNotice?.key, 'engineNeeded')
  codexEnabled = true

  // H11 / M7: compacted flag from turn_completed propagates into top-level FastUtilityTurnResult.officeCompacted
  // while keeping turn.office a pure persistable OfficeConversation.
  let emitCompacted = true
  f.engine.registerAdapter({
    kind: 'codex',
    disposeAll: async () => {},
    closeSession: async () => {},
    abortTurn: async () => {},
    getCapabilities: async () => ({ agentType: 'codex', supportsPlanMode: true } as never),
    getModelCatalog: async () => ({
      agentType: 'codex',
      defaultModelId: 'gpt-5-flagship',
      models: [
        { id: 'gpt-5-flagship', displayName: 'GPT-5', efforts: ['low', 'medium', 'high'], defaultEffort: 'high' },
        { id: 'gpt-5-mini', displayName: 'GPT-5 Mini', efforts: ['low', 'medium'], defaultEffort: 'low' }
      ]
    } as never),
    respondApproval: async () => {},
    respondAskQuestion: async () => {},
    async sendTurn(input) {
      f.turns.push(input)
      input.callbacks.onExternalThreadId(input.externalThreadId ?? 'ext-office-1')
      input.callbacks.onEvent({ type: 'text_delta', sessionId: input.sessionId, messageId: input.messageId, blockId: 'b1', delta: 'done' })
      input.callbacks.onEvent({
        type: 'turn_completed',
        sessionId: input.sessionId,
        messageId: input.messageId,
        ...(emitCompacted ? { compacted: true } : {})
      })
    }
  })

  const compactedOffice = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'designer turn',
    review: {
      reasoningEffort: 'low',
      signal: new AbortController().signal,
      office: { sessionKey: 'renovation:1', resumePrompt: 'next' }
    }
  })
  assert.equal(compactedOffice.ok, true)
  assert.equal(compactedOffice.officeCompacted, true)
  assert.equal('compacted' in (compactedOffice.office ?? {}), false)

  emitCompacted = false
  const normalOffice = await f.engine.runFastUtilityTurn({
    spaceKey: 'personal',
    preferredAgentType: 'codex',
    prompt: 'designer turn 2',
    review: {
      reasoningEffort: 'low',
      signal: new AbortController().signal,
      office: { sessionKey: 'renovation:1', resumePrompt: 'next' }
    }
  })
  assert.equal(normalOffice.ok, true)
  assert.equal(normalOffice.officeCompacted, undefined)

  // Gap-2: computeContextOccupancy respects inputIncludesCached & cacheWriteTokens without double-counting!
  const calcOcc = (session: Partial<LocalSession>) =>
    (f.engine as unknown as { computeContextOccupancy(s: LocalSession): number | null })
      .computeContextOccupancy(session as LocalSession)

  // Non-Codex provider with inputIncludesCached: true MUST NOT double-count cachedTokens.
  const occInclusive = calcOcc({
    agentType: 'antigravity',
    modelId: 'gemini-pro',
    usage: {
      usedTokens: 0,
      contextWindow: 100_000,
      inputTokens: 40_000,
      cachedTokens: 35_000,
      inputIncludesCached: true,
      percent: 40
    }
  })
  assert.equal(occInclusive, 0.4)

  // Provider with inputIncludesCached: false sums inputTokens + cachedTokens + cacheWriteTokens.
  const occExclusive = calcOcc({
    agentType: 'antigravity',
    modelId: 'gemini-pro',
    usage: {
      usedTokens: 0,
      contextWindow: 100_000,
      inputTokens: 10_000,
      cachedTokens: 30_000,
      cacheWriteTokens: 15_000,
      inputIncludesCached: false,
      percent: 55
    }
  })
  assert.equal(occExclusive, 0.55)

  // Gap-5a: UTILITY_CACHE_TTL_MS is 4.5 minutes (270_000ms, inside Anthropic 5m TTL).
  assert.equal(UTILITY_CACHE_TTL_MS, 270_000)

  // Gap-5b: pre_compact_sandbox rotates after 4.5m elapsed since lastUsedAt!
  const agyOpened = await f.engine.createSession(
    { agentType: 'antigravity', projectId: 'proj-workspace', workspacePath: f.workspace, permissionMode: 'full_auto' }
  )
  const agySession = (f.engine as unknown as { sessions: Map<string, LocalSession> }).sessions.get(agyOpened.id)!
  agySession.externalThreadId = 'ext-agy-1'
  agySession.messages.push(
    { id: 'u1', role: 'user', createdAt: new Date().toISOString(), text: 'Please remember we use strict TS', blocks: [] },
    { id: 'a1', role: 'assistant', createdAt: new Date().toISOString(), text: 'Got it', blocks: [] }
  )
  ;(f.engine as unknown as { getKnowledgeMcpConfig?: () => unknown }).getKnowledgeMcpConfig = () => ({
    memoryMcpUrl: 'http://127.0.0.1:4100/mcp/memory',
    skillMcpUrl: 'http://127.0.0.1:4100/mcp/skill',
    token: 'tok',
    mode: 'personal_only',
    allowPersonal: true
  })
  const utilKey = `personal::${agySession.id}::personal_only`
  const stateMap = (f.engine as unknown as {
    preCompactUtilityState: Map<string, { externalThreadId: string | null; turnsUsed: number; estimatedTokens: number; lastUsedAt: number }>
  }).preCompactUtilityState
  stateMap.set(utilKey, {
    externalThreadId: 'stale-sandbox-thread',
    turnsUsed: 1,
    estimatedTokens: 500,
    lastUsedAt: Date.now() - UTILITY_CACHE_TTL_MS - 1_000
  })
  await (f.engine as unknown as { runPreCompactExtraction(s: LocalSession, o: { signal: AbortSignal }): Promise<unknown[]> })
    .runPreCompactExtraction(agySession, { signal: new AbortController().signal })
  assert.equal(f.turns.at(-1)?.resetThread, true)
  assert.equal(f.turns.at(-1)?.externalThreadId, null)

  // Gap-5c: recruitment.ts uses useFastModel: true when no explicit model is pinned, and preserves pinned modelId verbatim!
  const recruitCalls: Array<{ modelId?: string | null; useFastModel?: boolean }> = []
  const sampleAvatar = randomAvatar([])
  const makeRecruitDeps = (
    secretaryConfig: { agentType: AgentKind; modelId: string | null; reasoningEffort: null; serviceTier: 'default' } | null,
    responseObj: Record<string, unknown>
  ) => ({
    spaceKey: 'personal',
    zh: () => true,
    getSecretaryProfile: async () => ({ name: '小秘', avatar: sampleAvatar, config: secretaryConfig }),
    listRoster: async () => [],
    getDefaultSelection: () => ({ agentType: 'codex' as const, modelId: 'gpt-5-flagship', reasoningEffort: null, serviceTier: 'default' as const }),
    runFastUtilityTurn: async (input: { modelId?: string | null; review?: { useFastModel?: boolean } }) => {
      recruitCalls.push({ modelId: input.modelId, useFastModel: input.review?.useFastModel })
      return {
        ok: true,
        text: JSON.stringify(responseObj)
      }
    }
  })

  await completeQuickProfile(
    makeRecruitDeps(null, {
      title: '工程师',
      purpose: '负责后端开发',
      persona: { age: 28, gender: 'male', personality: '细致严谨，习惯先写测试再改动代码' }
    }) as never,
    { botId: 'b1', name: '林工', title: '新员工', purpose: '' } as never,
    '帮我整理测试报告',
    new AbortController().signal
  )
  assert.deepEqual(recruitCalls.at(-1), { modelId: undefined, useFastModel: true })

  await screenCandidate(
    makeRecruitDeps(
      { agentType: 'codex', modelId: 'gpt-5-flagship', reasoningEffort: null, serviceTier: 'default' },
      {
        name: '林工',
        title: '工程师',
        purpose: '负责后端开发',
        persona: { age: 28, gender: 'male', personality: '细致严谨，习惯先写测试再改动代码' },
        soulSeed: [{ text: '改动前先核对上下文' }],
        reason: '符合需求',
        introduction: '你好，我是林工。',
        avatar: sampleAvatar
      }
    ) as never,
    'thread-1',
    { request: '招一名后端工程师' },
    undefined,
    new AbortController().signal
  )
  assert.deepEqual(recruitCalls.at(-1), { modelId: 'gpt-5-flagship', useFastModel: undefined })
})
