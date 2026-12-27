// Adapted from Orca 1.4.322, bot-skill-projects.ts and skill-metadata.ts (MIT, ORCA-LICENSE).
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { cp, lstat, mkdtemp, open, readdir, readlink, realpath, rename, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import type { SkillLibraryItem } from '../shared/skill-library.js'
import { ORCHESTRATION_SKILL } from './agents/orchestration.js'
import { containsPath, stableDirectory, systemPath } from './agents/project-mount-guard.js'
import { directoryExists } from './agents/orca-accounts/private-path.js'
import { skillMetadata } from './skill-metadata.js'

type Source = Pick<SkillLibraryItem, 'scope' | 'botId' | 'projectId' | 'projectName' | 'provider'>
const MAX_SKILL_FILE_BYTES = 256 * 1024

export async function readSkill(folder: string, source: Source): Promise<SkillLibraryItem | null> {
  if (stableDirectory(folder) !== folder) return null
  const file = path.join(folder, 'SKILL.md')
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null)
  if (!handle) return null
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.nlink !== 1 || !info.size) return null
    const bytes = Buffer.alloc(Math.min(info.size, MAX_SKILL_FILE_BYTES))
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0)
    const metadata = skillMetadata(bytes.toString('utf8', 0, bytesRead), source.scope === 'provider' ? path.basename(folder) : undefined)
    return metadata && {
      ...source, ...metadata, path: file, revision: info.mtimeMs + ':' + info.size,
      id: [source.scope, source.botId ?? source.projectId ?? source.provider, file].join(':')
    }
  } catch {
    return null
  } finally {
    await handle.close()
  }
}

// Native loaders walk up to six levels below every submitted root, including
// beyond the catalog's depth limit. A parent must not double as a grant for an
// independently disabled or manual-only skill. Never traverse linked trees here.
export async function hasNestedSkills(folder: string, depth = 0): Promise<boolean> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => null)
  if (!entries) return true
  for (const entry of entries) {
    if (depth > 0 && entry.name === 'SKILL.md' && !entry.isDirectory()) return true
    if (depth === 6) continue
    const child = path.join(folder, entry.name)
    if (entry.isSymbolicLink() && await stat(child).then(info => info.isDirectory(), () => true)) return true
    if (entry.isDirectory() && await hasNestedSkills(child, depth + 1)) return true
  }
  return false
}

// Checking only the final realpath loses which account a link passed through:
// a provider's private skill folder may itself link to an external checkout.
async function linkedFolder(dir: string, allowed: (dir: string) => boolean) {
  let target = systemPath(path.resolve(dir))
  const seen = new Set<string>()
  while (!seen.has(target) && allowed(target)) {
    seen.add(target)
    const actual = await realpath(target).catch(() => null)
    if (!actual || !allowed(actual)) return null
    if (actual === target) return actual
    let part = path.parse(target).root
    const tail = target.slice(part.length).split(path.sep)
    let link = false
    for (let i = 0; i < tail.length; i++) {
      part = path.join(part, tail[i])
      const entry = await lstat(part).catch(() => null)
      if (!entry) return null
      if (!entry.isSymbolicLink()) continue
      const next = await readlink(part).catch(() => null)
      if (!next) return null
      target = systemPath(path.resolve(path.dirname(part), next, ...tail.slice(i + 1)))
      link = true
      break
    }
    if (!link) return actual
  }
  return null
}

// Orca's skill-root-file-walk visits the root as well as nested skills. A
// directory link can point into a shared checkout, but never import another
// account's skills. The SKILL.md itself must be a real file.
export async function scanSkills(
  dir: string, source: Source, allowed: (dir: string) => boolean = () => true, maxDepth = 4
): Promise<SkillLibraryItem[]> {
  const managed = source.scope === 'company' || source.scope === 'employee'
  const root = managed ? stableDirectory(dir) : await linkedFolder(dir, allowed)
  if (!root) return []
  const found = new Map<string, SkillLibraryItem>()
  const visited = new Map<string, number>()
  async function walk(folder: string, depth: number) {
    if ((visited.get(folder) ?? Infinity) <= depth || !allowed(folder)) return
    visited.set(folder, depth)
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => [])
    if ((!managed || depth > 0) && entries.some(e => e.name === 'SKILL.md' && e.isFile())) {
      const skill = await readSkill(folder, source)
      if (skill) found.set(folder, skill)
    }
    if (depth >= (managed ? 1 : maxDepth)) return
    for (const entry of entries) {
      if (entry.name === 'SKILL.md' || entry.name === '.git' || entry.name.startsWith('.install-') ||
        entry.name === '.trash' || entry.name === '.staging' || /^\..+\.orca-/.test(entry.name)) continue
      if (managed && entry.name.startsWith('.')) continue
      const child = path.join(folder, entry.name)
      if (entry.isDirectory()) await walk(child, depth + 1)
      else if (!managed && entry.isSymbolicLink()) {
        const target = await linkedFolder(child, allowed)
        if (target) await walk(target, depth + 1)
      }
    }
  }
  await walk(root, 0)
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function projectSkills(
  project: { id: string; name: string; folderPath: string | null }, allowed: (dir: string) => boolean
) {
  if (!project.folderPath || !stableDirectory(project.folderPath)) return []
  for (const provider of ['.agents', '.claude']) {
    const dir = path.join(project.folderPath, provider, 'skills')
    const skills = await scanSkills(dir, { scope: 'project', projectId: project.id, projectName: project.name }, allowed)
    if (skills.length) return skills
  }
  return []
}

export function managedFolder(root: string, botId?: string) {
  if (botId === undefined) return path.join(root, 'company')
  if (!/^[a-zA-Z0-9_-]+$/.test(botId)) throw new Error('员工标识无效。')
  return path.join(root, 'employees', botId)
}

/** Move out of discovery, retaining the previous files locally even after an update. */
export async function retireCopy(
  root: string, item: SkillLibraryItem,
  onRemoved?: (root: string, item: SkillLibraryItem) => Promise<void>
) {
  const folder = path.dirname(item.path)
  const target = managedFolder(root, item.botId)
  if ((item.scope !== 'employee' && item.scope !== 'company') || stableDirectory(target) !== path.dirname(folder) ||
      stableDirectory(folder) !== folder) throw new Error('只能移除图书馆中的本地副本。')
  const archive = path.join(root, '.removed')
  directoryExists(archive, true)
  const saved = path.join(archive, randomUUID() + '-' + path.basename(folder))
  await rename(folder, saved)
  try {
    await onRemoved?.(root, item)
  } catch (error) {
    await rename(saved, folder)
    throw error
  }
  return saved
}

export async function installCopy(
  root: string, source: string, botId: string | undefined,
  existing: SkillLibraryItem[], replace: SkillLibraryItem | undefined, assertActive: () => void,
  commit: (installed: SkillLibraryItem, previous?: string) => Promise<void> | undefined
) {
  const target = managedFolder(root, botId)
  const origin = stableDirectory(source)
  if (!origin || containsPath(origin, target)) throw new Error('请选择单独的技能文件夹。')
  const scope = botId ? 'employee' : 'company'
  const item = await readSkill(origin, { scope, botId })
  if (!item || !/^[^./\\][^/\\]*$/.test(item.name)) throw new Error('请选择有 SKILL.md 的技能文件夹，文件头需要有效的 name 和 description。')
  if (item.name === ORCHESTRATION_SKILL.slug) throw new Error('该名称由园区的内置编排技能使用。')
  if (replace && (replace.scope !== scope || replace.botId !== botId || replace.name !== item.name)) {
    throw new Error('请使用相同名称的技能更新此副本。')
  }
  if (!replace && existing.some(x => x.scope === scope && x.botId === botId && x.name === item.name)) {
    throw new Error('此处已有同名技能，请使用更新操作。')
  }
  assertActive()
  directoryExists(target, true)
  const dest = replace ? path.dirname(replace.path) : path.join(stableDirectory(target)!, item.name)
  if (dest === origin) throw new Error('请选择另一个来源文件夹。')
  const stagingDir = await mkdtemp(path.join(target, '.install-'))
  const stage = path.join(stagingDir, 'skill')
  let previous: string | undefined
  let published = false
  try {
    await cp(origin, stage, {
      recursive: true, force: false, errorOnExist: true,
      filter: async file => {
        const info = await lstat(file)
        if (info.isDirectory()) return path.basename(file) !== '.git'
        if (info.isFile() && info.nlink === 1) return true
        throw new Error('技能包包含链接或特殊文件，无法安全导入。')
      }
    })
    const installed = await readSkill(stage, { scope, botId })
    if (installed?.name !== item.name) throw new Error('技能文件已变化，请重新选择。')
    assertActive()
    directoryExists(target, true)
    if (replace) previous = await retireCopy(root, replace)
    else if (await lstat(dest).catch(() => null)) throw new Error('目标文件夹已存在，未覆盖。')
    await rename(stage, dest)
    published = true
    installed.path = path.join(dest, 'SKILL.md')
    installed.id = [scope, botId, installed.path].join(':')
    assertActive()
    await commit(installed, previous)
    return { installed, previous }
  } catch (error) {
    if (published) await rename(dest, stage)
    if (previous) await rename(previous, dest)
    throw error
  } finally {
    if (directoryExists(stagingDir)) await rm(stagingDir, { recursive: true })
  }
}
