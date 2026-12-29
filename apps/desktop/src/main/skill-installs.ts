import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { lstat, mkdtemp, rename, rm } from 'node:fs/promises'
import { z } from 'zod'
import type { SkillInstall, SkillInstallAction, SkillInstallResult, SkillLibraryItem } from '../shared/skill-library.js'
import { writeAtomicFile } from './company/store-base.js'
import { directoryExists, readPrivate } from './agents/orca-accounts/private-path.js'
import { stableDirectory } from './agents/project-mount-guard.js'
import { ORCHESTRATION_SKILL } from './agents/orchestration.js'
import type { SkillLibrary } from './skill-library.js'
import { copySkillTree, managedFolder } from './skill-files.js'
import { snapshotSkill } from './skill-bundle.js'

const RevisionSchema = z.object({
  version: z.number().int().positive(),
  fingerprint: z.string().min(1).max(256),
  source: z.string().min(1).max(4096).optional()
})

const HistoryEntrySchema = RevisionSchema.extend({
  backup: z.string().min(1).max(4096),
  backupDigest: z.string().min(1).max(256).optional()
})

const InstallationSchema = RevisionSchema.extend({
  id: z.string().min(1).max(128),
  folder: z.string().min(1).max(4096),
  name: z.string().min(1).max(256),
  target: z.union([
    z.object({ scope: z.literal('company') }),
    z.object({ scope: z.literal('employee'), botId: z.string().min(1).max(128) })
  ]),
  history: z.array(HistoryEntrySchema)
})

const InstallRegistrySchema = z.array(InstallationSchema)

type Installation = z.infer<typeof InstallationSchema>

const registry = (root: string) => path.join(root, '.installs.json')
function load(root: string): Installation[] {
  const raw = readPrivate(registry(root))
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  const validated = InstallRegistrySchema.safeParse(parsed)
  if (!validated.success) throw new Error('技能安装记录格式无效。')
  return validated.data
}
async function save(root: string, installs: Installation[]) {
  directoryExists(root, true)
  await writeAtomicFile(registry(root), JSON.stringify(installs))
}
async function fingerprint(folder: string) {
  return (await snapshotSkill(folder, path.basename(folder))).digest
}
function backupOf(old: Installation, backup: string, backupDigest: string) {
  const { version, fingerprint, source } = old
  // Keep the installed baseline separate from the bytes the user edited before the upgrade.
  return { version, fingerprint, source, backup, backupDigest }
}

export async function rememberImport(root: string, source: string | undefined, item: SkillLibraryItem, previous?: string) {
  const folder = path.dirname(item.path)
  const all = load(root)
  const old = all.find(i => i.folder === folder)
  const history = old?.history ?? []
  if (previous) {
    // Roll back to the actual local bytes, including edits made since the previous installation.
    const saved = await fingerprint(previous)
    history.push(old ? backupOf(old, previous, saved) :
      { version: 1, fingerprint: saved, backup: previous })
  }
  const record: Installation = {
    id: old?.id ?? randomUUID(), name: item.name, folder,
    target: item.botId ? { scope: 'employee', botId: item.botId } : { scope: 'company' },
    source: source ? stableDirectory(source) ?? undefined : undefined, fingerprint: await fingerprint(folder),
    version: (history.at(-1)?.version ?? 0) + 1, history
  }
  await save(root, [...all.filter(i => i.folder !== folder), record])
}

export async function forgetInstall(root: string, item: SkillLibraryItem) {
  const all = load(root)
  const remaining = all.filter(i => i.folder !== path.dirname(item.path))
  if (all.length !== remaining.length) await save(root, remaining)
}

async function latest(record: Installation) {
  if (!record.source) return
  const { name, digest, description, files } = await snapshotSkill(record.source)
  if (name !== record.name) throw new Error('来源已更名。')
  if (digest !== record.fingerprint) return { version: record.version + 1, digest, description, files }
}

async function inspect(record: Installation): Promise<SkillInstall> {
  const { id, name, folder, version, history } = record
  const item: SkillInstall = {
    id, name, version, path: folder, hasSource: !!record.source, currentDigest: '', modified: false
  }
  if (!stableDirectory(folder)) return { ...item, missing: true }
  try {
    item.currentDigest = await fingerprint(folder)
    item.modified = item.currentDigest !== record.fingerprint
    item.previous = history.at(-1)?.version
    item.update = await latest(record)
  } catch {
    item.unavailable = true
  }
  return item
}

const changed = () => new Error('技能已在预览后发生变化，请刷新后重新检查。')

export async function manageSkillInstalls(
  library: SkillLibrary, space: string, action: SkillInstallAction
): Promise<SkillInstallResult> {
  const root = library.active(space)
  const active = () => { if (library.active(space) !== root) throw changed() }
  const records = load(root)
  const { links } = await library.list(space)
  // Manage only park and employee copies in this space. Paths never come from the renderer.
  const eligible = records.filter(({ name, folder, target }) => {
    if (!/^[^./\\][^/\\]*$/.test(name) || name === ORCHESTRATION_SKILL.slug) return false
    if (target.scope === 'company') return folder === path.join(managedFolder(root), name)
    return target.scope === 'employee' && Object.hasOwn(links, target.botId) &&
      folder === path.join(managedFolder(root, target.botId), name)
  })
  if (action.action === 'updates') {
    const installs = await Promise.all(eligible.map(inspect))
    active()
    return { installs }
  }

  const old = eligible.find(r => r.id === action.id)
  if (!old) throw changed()
  const { folder, name } = old
  const remaining = records.filter(r => r.id !== old.id)
  if (action.action === 'uninstall' && !action.currentDigest &&
      !(await lstat(folder).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error }))) {
    active()
    await save(root, remaining)
    return { message: '已移除失效的安装记录。' }
  }
  if (!action.currentDigest || (action.currentDigest !== old.fingerprint && action.replace !== true)) throw changed()

  let source: string | undefined
  let expected: string | undefined
  const next = { ...old, history: [...old.history] }
  if (action.action === 'rollback') {
    const previous = next.history.pop()
    if (!previous || path.dirname(previous.backup) !== path.join(root, '.removed') ||
        stableDirectory(previous.backup) !== previous.backup) throw changed()
    source = previous.backup
    expected = previous.backupDigest ?? previous.fingerprint
    next.version = previous.version
    next.fingerprint = previous.fingerprint
    next.source = previous.source
  } else if (action.action === 'upgrade') {
    const update = await latest(old)
    if (!old.source || !update || update.digest !== action.digest) throw changed()
    source = old.source
    expected = update.digest
    next.version = update.version
    next.fingerprint = update.digest
  } else if (action.action !== 'uninstall') throw changed()

  // Stage a local copy and archive the original. Restore it if the registry write fails.
  active()
  const parent = path.dirname(folder)
  directoryExists(parent, true)
  const staging = await mkdtemp(path.join(parent, '.install-'))
  const stage = path.join(staging, 'skill')
  let backup: string | undefined
  let installed = false
  try {
    if (source) {
      await copySkillTree(source, stage)
      const copy = await snapshotSkill(stage)
      if (copy.name !== name || copy.digest !== expected) throw changed()
    }
    if (await fingerprint(folder) !== action.currentDigest) throw changed()
    active()
    const archive = path.join(root, '.removed')
    directoryExists(archive, true)
    const saved = path.join(archive, randomUUID())
    await rename(folder, saved)
    backup = saved
    if (source) {
      active()
      if (action.action === 'upgrade') next.history.push(backupOf(old, saved, action.currentDigest))
      await rename(stage, folder)
      installed = true
      remaining.push(next)
    }
    active()
    await save(root, remaining)
  } catch (error) {
    if (installed) await rename(folder, stage)
    if (backup) await rename(backup, folder)
    throw error
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
  if (action.action === 'uninstall') return { message: '已移出并保留归档。' }
  return { message: (action.action === 'rollback' ? '已恢复版本 ' : '已更新至版本 ') + next.version + '。' }
}
