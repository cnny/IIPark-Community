import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { LocalAgentEngine } from '../src/main/agents/engine.js'
import { DEFAULT_APP_SETTINGS } from '../src/main/settings/store.js'
import { SpaceManager } from '../src/main/spaces/manager.js'
import type { Project } from '../src/shared/types.js'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'campus-workspace-'))
  const app = join(root, 'app')
  const project = join(root, 'project')
  const outside = join(root, 'local')
  const spaces = new SpaceManager(app)
  const grant = { id: 'demo', folderPath: project, spaceKey: 'personal', archived: false } as Project
  const managed = { codexHomeDir: join(app, 'managed/.codex'), agyGeminiDir: join(app, 'managed/.gemini'), agyAppDataDirName: 'antigravity-cli' }
  const engines: LocalAgentEngine[] = []
  t.after(async () => {
    for (const engine of engines) await engine.disposeAll()
    await rm(root, { recursive: true, force: true })
  })
  await mkdir(project)
  await mkdir(outside)
  await writeFile(join(project, 'note.txt'), 'allowed')
  await writeFile(join(outside, 'private.png'), 'unchanged')
  await symlink(outside, join(project, 'escape'))
  await link(join(outside, 'private.png'), join(project, 'linked.png'))
  const open = async () => {
    const engine = new LocalAgentEngine({
      userDataPath: app, spaceManager: spaces, getMcpEnv: () => null, getMainWindow: () => null,
      getSettings: () => ({ ...DEFAULT_APP_SETTINGS, enabledAgents: { ...DEFAULT_APP_SETTINGS.enabledAgents, codex: true } }),
      getProject: id => id === grant.id ? grant : null, listWorkspaceProjects: () => [grant],
      resolveManagedHomes: () => managed, emitEvent: () => undefined
    })
    engine.registerAdapter({ kind: 'codex', disposeAll: async () => {}, sendTurn: async () => assert.fail('unexpected turn') } as any)
    ;(engine as any).codexAdapter.readRateLimits = async () => assert.fail('unexpected quota probe')
    engines.push(engine)
    await engine.init()
    return engine
  }
  return { engine: await open(), open, spaces, grant, project, outside, managed }
}

test('search checks native results, fallback, and revocation during native lookup', async t => {
  const { engine, grant, project, outside } = await fixture(t)
  let calls = 0
  engine.registerAdapter({
    kind: 'codex', disposeAll: async () => {},
    searchFiles: async () => {
      calls++
      if (calls === 1) return [{ path: join(outside, 'private.png') }, { path: join(project, 'note.txt') }]
      if (calls === 3) grant.archived = true
      throw new Error('fallback')
    }
  } as any)
  for (const bad of [outside, join(project, 'escape'), '.', join(project, 'missing')]) {
    await assert.rejects(engine.searchFiles('codex', bad, 'note'))
  }
  assert.equal(calls, 0)
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await engine.searchFiles('codex', project, 'note')).map(f => f.path), [await realpath(join(project, 'note.txt'))])
  }
  await assert.rejects(engine.searchFiles('codex', project, 'note'))
  grant.archived = false
  assert.equal((await engine.searchFiles('codex', project, 'note')).length, 1)
})

test('probe and creation reject unregistered roots before mkdir or adapter calls', async t => {
  const { engine, project, outside } = await fixture(t)
  const missing = join(outside, 'missing')
  for (const cwd of [missing, outside, join(project, 'escape')]) {
    await assert.rejects(engine.getCapabilities({ agentType: 'codex', cwd }))
    await assert.rejects(engine.readCodexRateLimits(cwd))
    await assert.rejects(engine.openSession({ projectId: 'demo', workspacePath: cwd }, {}))
    await assert.rejects(engine.openSession({ workspacePath: cwd }, {}))
  }
  await assert.rejects(stat(missing), { code: 'ENOENT' })
  await assert.rejects(engine.openSession({ projectId: 'demo' }, { additionalDirectories: [outside] }))
  const seen: string[] = []
  engine.registerAdapter({ kind: 'codex', disposeAll: async () => {},
    getCapabilities: async (cwd: string) => { seen.push(cwd); return { skills: [], commands: [], mentions: [] } }
  } as any)
  await engine.getCapabilities({ agentType: 'codex', cwd: project })
  assert.deepEqual(seen, [await realpath(project)])
})

test('restart preserves history and read access, rechecks live project and attachment paths', async t => {
  const { engine, open, spaces, project, grant, outside } = await fixture(t)
  const { session } = await engine.openSession({ projectId: 'demo', agentType: 'codex' }, { primaryAccess: 'read' })
  const restored = await open()
  assert.equal((await restored.getSession(session.id))?.primaryAccess, 'read')
  assert.equal((await restored.previewWorkspaceFile(project, 'note.txt')).ok, true)
  for (const file of ['escape/private.png', 'linked.png']) {
    await assert.rejects(restored.previewWorkspaceFile(project, file))
    await assert.rejects(restored.responseMediaPath(session.id, file))
  }
  const clip = await restored.saveClipboardImage({ dataBase64: 'YWJj', mimeType: 'image/png' })
  assert.equal(await restored.responseMediaPath(session.id, clip.path), clip.path)
  const request = { text: 'test', attachments: [{ ...clip, path: join(outside, 'private.png') }] }
  assert.equal((await restored.sendMessage(session.id, request)).ok, false)
  grant.archived = true
  await assert.rejects(restored.forkSession(session.id))
  assert.equal((await restored.sendMessage(session.id, { text: 'test' })).ok, false)
  await assert.rejects(restored.responseMediaPath(session.id, clip.path))
  grant.archived = false
  assert.equal((await restored.forkSession(session.id))?.workspacePath, project)
  const dir = spaces.getPaths().attachmentsDir
  await rename(dir, dir + '-old')
  await symlink(outside, dir)
  await assert.rejects(restored.saveClipboardImage({ dataBase64: 'YQ==', mimeType: 'image/png' }))
  await assert.rejects(restored.clearAttachmentCache())
  assert.equal(await readFile(join(outside, 'private.png'), 'utf8'), 'unchanged')
})

test('private workspace and managed homes follow active space, stale project disabled', async t => {
  const { engine, project, spaces, managed } = await fixture(t)
  const { session } = await engine.openSession({ agentType: 'codex' }, { employeeChatBotId: 'demo' })
  assert.ok(session.workspacePath)
  assert.deepEqual(await engine.searchFiles('codex', session.workspacePath, ''), [])
  await spaces.syncEnterpriseContext({ authenticated: true, employeeId: 'mock', teamId: 'team',
    teamName: 'Test', serverUrl: 'https://example.invalid', autoSwitchToEnterprise: true })
  await spaces.switchSpace('enterprise')
  assert.equal(spaces.getActiveKind(), 'enterprise')
  await assert.rejects(engine.searchFiles('codex', project, 'note'))
  await assert.rejects(engine.searchFiles('codex', session.workspacePath, ''))
  for (const key of ['personal', spaces.getActiveSpaceKey()]) {
    const homes = (engine as any).resolveSpaceIsolation(key)
    assert.equal(homes.codexHomeDir, managed.codexHomeDir)
    assert.equal(homes.agyGeminiDir, managed.agyGeminiDir)
    assert.equal(homes.sharedCodexHomeDir, managed.codexHomeDir)
  }
})

test('read-only session dispatch, resume and revocation use the same live grant', async t => {
  const { engine, project, grant } = await fixture(t)
  const turns: any[] = []
  engine.registerAdapter({
    kind: 'codex', disposeAll: async () => {},
    sendTurn: async (params: any) => {
      turns.push(params)
      params.callbacks.onExternalThreadId('synthetic-thread')
      params.callbacks.onEvent({ type: 'turn_completed', sessionId: params.sessionId, messageId: params.messageId })
    }
  } as any)
  const { session } = await engine.openSession({ projectId: 'demo', title: 'Test', agentType: 'codex' }, { primaryAccess: 'read' })
  const send = () => engine.sendMessage(session.id, { text: 'mock' })
  assert.equal((await send()).ok, true)
  assert.equal(turns[0].cwd, await realpath(project))
  assert.equal(turns[0].permissionMode, 'plan')
  assert.equal(turns[0].sandboxOverride, 'read-only')
  grant.archived = true
  assert.equal((await send()).ok, false)
  assert.equal(turns.length, 1)
  grant.archived = false
  assert.equal((await send()).ok, true)
  assert.equal(turns[1].externalThreadId, 'synthetic-thread')
})

test('project IPC needs a current native selection for a new folder', async t => {
  const { project, outside, spaces, engine } = await fixture(t)
  const { registerIIParkIpc } = await import('../src/main/runtime.js')
  const { IIPARK_IPC } = await import('../src/shared/iipark-api.js')
  const handlers = new Map()
  registerIIParkIpc({ handle: (key, fn) => { handlers.set(key, fn) } }, {
    spaceManager: spaces, agentEngine: engine, canUseActiveAgentSpace: (space: string) => space === 'personal',
    projectStore: { create: async (input: unknown) => input, getSync: () => ({ folderPath: project }) },
    getLoadedCompany: () => undefined
  } as any, { pickFolder: async () => ({ canceled: false, path: project }) } as any)
  const create = (folderPath: string) => handlers.get(IIPARK_IPC.PROJECTS_CREATE)(null, { folderPath })
  await assert.rejects(create(outside))
  await assert.rejects(handlers.get(IIPARK_IPC.PROJECTS_UPDATE)(null, 'demo', { folderPath: outside }))
  const picked = await handlers.get(IIPARK_IPC.PROJECTS_PICK_FOLDER)()
  assert.equal((await create(picked.path)).folderPath, await realpath(project))
  await assert.rejects(create(picked.path))
  await assert.rejects(handlers.get(IIPARK_IPC.WORKSPACE_READ_FILE)(null, outside, 'private.png'))
})

test('replacing a registered root or private scratch with a link cannot redirect access', async t => {
  const { engine, project, outside, spaces } = await fixture(t)
  const { session } = await engine.openSession({ projectId: 'demo' }, {})
  await rename(project, project + '-old')
  await symlink(outside, project)
  await assert.rejects(engine.searchFiles('codex', project, 'private'))
  await assert.rejects(engine.responseMediaPath(session.id, 'private.png'))
  const scratch = spaces.getPaths().scratchDir
  await rename(scratch, scratch + '-old')
  await symlink(outside, scratch)
  await assert.rejects(engine.searchFiles('codex', '', 'private'))
  assert.equal(await readFile(join(outside, 'private.png'), 'utf8'), 'unchanged')
})
