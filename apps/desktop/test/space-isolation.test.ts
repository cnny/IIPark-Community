import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { SpaceManager } from '../src/main/spaces/manager.js'

async function fixture(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), 'campus-spaces-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  const app = join(base, 'app')
  const local = join(base, 'local')
  const personal = join(app, 'workspaces', 'personal')
  await mkdir(app)
  await mkdir(local)
  await writeFile(join(local, 'history.json'), 'LOCAL')
  return { base, app, local, personal }
}

const read = (file: string) => readFile(file, 'utf8')
const absent = (file: string) => assert.rejects(lstat(file), { code: 'ENOENT' })

test('legacy data is copied independently once and existing workspace edits survive restart', async t => {
  const { app, personal } = await fixture(t)
  for (const name of ['projects.json', 'sessions/old.json', 'scratch/nested/a', 'attachments/file']) {
    await mkdir(join(app, name, '..'), { recursive: true })
    await writeFile(join(app, name), 'APP-' + name)
  }
  const spaces = new SpaceManager(app)
  await Promise.all([spaces.init(), spaces.init()])
  for (const name of ['projects.json', 'sessions/old.json', 'scratch/nested/a', 'attachments/file']) {
    assert.equal(await read(join(personal, name)), 'APP-' + name)
    assert.equal(await read(join(app, name)), 'APP-' + name)
  }
  await writeFile(join(personal, 'sessions/old.json'), 'EDIT')
  await writeFile(join(app, 'sessions/new.json'), 'LATE')
  await new SpaceManager(app).init()
  assert.equal(await read(join(app, 'sessions/old.json')), 'APP-sessions/old.json')
  assert.equal(await read(join(personal, 'sessions/old.json')), 'EDIT')
  await absent(join(personal, 'sessions/new.json'))
})

test('legacy links, hard links and conflicts leave both sides intact', async t => {
  const { app, local, personal } = await fixture(t)
  await mkdir(join(app, 'sessions'))
  await mkdir(join(personal, 'sessions'), { recursive: true })
  await mkdir(join(app, 'scratch/tree'), { recursive: true })
  await symlink(local, join(app, 'attachments'))
  await symlink(local, join(app, 'scratch/tree/escape'))
  await link(join(local, 'history.json'), join(app, 'sessions/hard.json'))
  await symlink(join(local, 'history.json'), join(app, 'sessions/soft.json'))
  await symlink(join(local, 'missing'), join(personal, 'sessions/dangling.json'))
  await writeFile(join(app, 'sessions/dangling.json'), 'APP')
  await writeFile(join(app, 'sessions/good.json'), 'GOOD')
  await writeFile(join(app, 'projects.json'), 'OLD')
  await writeFile(join(personal, 'projects.json'), 'NEW')
  await new SpaceManager(app).init()
  assert.equal(await read(join(app, 'projects.json')), 'OLD')
  assert.equal(await read(join(personal, 'projects.json')), 'NEW')
  assert.equal(await read(join(personal, 'sessions/good.json')), 'GOOD')
  assert.equal(await read(join(app, 'sessions/dangling.json')), 'APP')
  assert.ok((await lstat(join(personal, 'sessions/dangling.json'))).isSymbolicLink())
  assert.ok((await lstat(join(app, 'scratch/tree/escape'))).isSymbolicLink())
  for (const name of ['sessions/hard.json', 'sessions/soft.json', 'scratch/tree', 'attachments/history.json']) {
    await absent(join(personal, name))
  }
  assert.deepEqual(await readdir(local), ['history.json'])
  assert.equal(await read(join(local, 'history.json')), 'LOCAL')
})

test('unsafe roots, ancestors and provider directories cannot create external data', async t => {
  const { base, app, local } = await fixture(t)
  await symlink(local, join(base, 'redirect'))
  await assert.rejects(new SpaceManager(join(base, 'redirect/app')).init())
  for (const name of ['.codex', '.gemini']) {
    assert.throws(() => new SpaceManager(join(local, name)))
  }
  await symlink(local, join(app, 'workspaces'))
  await assert.rejects(new SpaceManager(app).init())
  assert.deepEqual(await readdir(local), ['history.json'])
  assert.equal(await read(join(local, 'history.json')), 'LOCAL')
})

test('state, marker and project links cannot redirect reads or writes', async t => {
  const { app, personal, local } = await fixture(t)
  await mkdir(personal, { recursive: true })
  await writeFile(join(local, 'state'), JSON.stringify({ preferredKind: 'enterprise' }))
  await symlink(join(local, 'state'), join(app, 'workspaces/space-state.json'))
  await symlink(join(local, 'missing'), join(app, 'workspaces/.migrated-v2'))
  await symlink(join(local, 'history.json'), join(personal, 'projects.json'))
  const spaces = new SpaceManager(app)
  await spaces.syncEnterpriseContext({ authenticated: true, serverUrl: 'https://example.invalid', teamId: 't', teamName: 'T' })
  assert.equal(spaces.getActiveKind(), 'personal')
  assert.throws(() => spaces.getPaths().projectsFile)
  await spaces.switchSpace('enterprise')
  assert.ok((await lstat(join(app, 'workspaces/space-state.json'))).isSymbolicLink())
  assert.equal(await read(join(local, 'state')), JSON.stringify({ preferredKind: 'enterprise' }))
  await absent(join(local, 'missing'))
  assert.equal(await read(join(local, 'history.json')), 'LOCAL')
})

test('personal managed homes remain independent of enterprise members and reject redirects', async t => {
  const { app, local } = await fixture(t)
  const codex = join(app, 'managed-accounts/codex', randomUUID(), '.codex')
  const gemini = join(app, 'managed-accounts/antigravity/signed-out/.gemini')
  const localHomes = { codexHomeDir: codex, agyGeminiDir: gemini, agyAppDataDirName: 'antigravity-cli' }
  const spaces = new SpaceManager(app, () => ({ employeeId: 'e', codex: 'account', antigravity: null, localHomes }))
  await mkdir(codex, { recursive: true })
  await writeFile(join(codex, 'config.toml'), 'APP')
  await spaces.init()
  assert.equal(spaces.getPaths().codexHomeDir, codex)
  assert.ok((await lstat(join(gemini, 'config/skills'))).isDirectory())
  await spaces.syncEnterpriseContext({ authenticated: true, serverUrl: 'https://example.invalid', teamId: 't', teamName: 'T' })
  const team = spaces.getPaths(spaces.getEnterpriseSpaceKey()!)
  assert.ok(team.rootDir.startsWith(join(team.sharedRootDir, 'members') + '/'))
  assert.ok(team.codexHomeDir.startsWith(team.agentRuntimeDir + '/'))
  assert.notEqual(team.agyGeminiDir, gemini)
  await symlink(local, join(app, 'workspaces/enterprise/other'))
  await assert.rejects(spaces.ensureSpaceDirs('enterprise/other'))
  localHomes.codexHomeDir = join(local, '.codex')
  await assert.rejects(spaces.ensureSpaceDirs('personal'))
  localHomes.codexHomeDir = join(app, 'managed-accounts/codex/signed-out/.codex')
  await mkdir(localHomes.codexHomeDir, { recursive: true })
  await symlink(local, join(localHomes.codexHomeDir, 'skills'))
  await assert.rejects(spaces.ensureSpaceDirs('personal'))
  assert.equal(await read(join(codex, 'config.toml')), 'APP')
  assert.deepEqual(await readdir(local), ['history.json'])
  assert.equal(await read(join(local, 'history.json')), 'LOCAL')
})
