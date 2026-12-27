import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  COMPANY_SCHEMA,
  DEFAULT_BOSS_AVATAR,
  DEFAULT_SECRETARY_AVATAR,
  SECRETARY_ID,
  type CompanyConfig,
  type SecretaryThread
} from '../src/shared/company.js'
import { CompanyStore, assertSafeCompanyId } from '../src/main/company/store.js'

test('CompanyStore atomic read/write for company.json, people.json, tasks.json, secretary threads, and safe ID validation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'iipark-company-store-'))
  try {
    const store = new CompanyStore(dir)

    // Path traversal / invalid IDs rejected
    assert.throws(() => assertSafeCompanyId('../escape', 'botId'))
    assert.throws(() => assertSafeCompanyId('bad/id', 'threadId'))
    assert.throws(() => assertSafeCompanyId('', 'botId'))
    assert.equal(assertSafeCompanyId('bot_1-abc', 'botId'), 'bot_1-abc')

    // Missing files return null / []
    assert.equal(await store.hasConfig(), false)
    assert.equal(await store.readConfig(), null)
    assert.equal(await store.readPeople(), null)
    assert.equal(await store.readTasks(), null)
    assert.deepEqual(await store.listSecretaryThreads(), [])

    // Config round-trip
    const cfg: CompanyConfig = {
      schemaVersion: COMPANY_SCHEMA,
      name: 'IIPark工作室',
      bossName: '老板',
      bossStyle: 'lively',
      bossAvatar: structuredClone(DEFAULT_BOSS_AVATAR),
      bossDeskProps: [{ kind: 'lamp', slot: 'desk_left', variant: 0 }],
      bossStyleHistory: [],
      ui: { mode: 'office', sidebarFolded: false, teamFolded: false, soundEnabled: true },
      createdAt: '2026-12-24T00:00:00.000Z'
    }
    await store.writeConfig(cfg)
    assert.equal(await store.hasConfig(), true)
    assert.deepEqual(await store.readConfig(), cfg)

    // People round-trip
    const peopleData = {
      schemaVersion: COMPANY_SCHEMA,
      rooms: [{ id: 'boss', kind: 'boss_office' as const, status: 'active' as const, order: 0, createdAt: '2026-12-24T00:00:00.000Z' }],
      employees: [],
      secretary: {
        schemaVersion: COMPANY_SCHEMA,
        id: SECRETARY_ID,
        role: 'secretary' as const,
        builtIn: true as const,
        name: '林汐',
        title: '首席秘书',
        avatar: structuredClone(DEFAULT_SECRETARY_AVATAR),
        config: null,
        createdAt: '2026-12-24T00:00:00.000Z'
      }
    }
    await store.writePeople(peopleData)
    assert.deepEqual(await store.readPeople(), peopleData)

    // Tasks round-trip
    const tasksData = { schemaVersion: 1, jobs: [{ id: 't-1' }] }
    await store.writeTasks(tasksData)
    assert.deepEqual(await store.readTasks(), tasksData)

    // Secretary threads round-trip, sorted descending by updatedAt, and delete
    const t1: SecretaryThread = {
      schemaVersion: COMPANY_SCHEMA,
      id: 'thread-1',
      title: '较早会话',
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T01:00:00.000Z',
      messages: [],
      cards: [],
      linkedTaskIds: []
    }
    const t2: SecretaryThread = {
      schemaVersion: COMPANY_SCHEMA,
      id: 'thread-2',
      title: '较新会话',
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T02:00:00.000Z',
      messages: [],
      cards: [],
      linkedTaskIds: []
    }
    await store.writeSecretaryThread(t1)
    await store.writeSecretaryThread(t2)
    assert.deepEqual((await store.listSecretaryThreads()).map(t => t.id), ['thread-2', 'thread-1'])
    assert.deepEqual(await store.readSecretaryThread('thread-1'), t1)
    await store.deleteSecretaryThread('thread-1')
    assert.equal(await store.readSecretaryThread('thread-1'), null)
    assert.deepEqual((await store.listSecretaryThreads()).map(t => t.id), ['thread-2'])

    // P0-5: readJsonWithPresence distinguishes ENOENT from literal JSON `null`, and rejects path traversal
    const storeNullDir = await mkdtemp(path.join(os.tmpdir(), 'iipark-company-store-null-'))
    try {
      const s2 = new CompanyStore(storeNullDir)
      assert.deepEqual(await s2.readJsonWithPresence('people.json'), { exists: false })
      await assert.rejects(() => s2.readJsonWithPresence('../escape.json'))

      await mkdir(s2.companyDir, { recursive: true })
      await writeFile(s2.peoplePath(), 'null\n', 'utf8')
      await writeFile(s2.configPath(), 'null\n', 'utf8')
      await writeFile(s2.tasksPath(), 'null\n', 'utf8')

      assert.deepEqual(await s2.readJsonWithPresence('people.json'), { exists: true, value: null })
      assert.deepEqual(await s2.readPeopleWithPresence(), { exists: true, value: null })
      // Convenience readers MUST reject literal `null` instead of treating it as ENOENT!
      await assert.rejects(() => s2.readPeople(), /Corrupted JSON file/i)
      await assert.rejects(() => s2.readConfig(), /Corrupted JSON file/i)
      await assert.rejects(() => s2.readTasks(), /Corrupted JSON file/i)
    } finally {
      await rm(storeNullDir, { recursive: true, force: true })
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
