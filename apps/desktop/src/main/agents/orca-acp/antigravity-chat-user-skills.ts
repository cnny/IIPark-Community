// Orca 1.4.321 · src/main/antigravity/antigravity-chat-user-skills.ts · MIT (ORCA-LICENSE)
import { lstat, mkdir, readlink, readdir, rmdir, stat, symlink, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

// AGY_HOME_SKILL_FOLDERS, scoped to the selected IIPark account. The app data
// folder is already linked for that account's native sessions.
export async function linkAntigravityAccountSkills(overlay: string, account: string): Promise<void> {
  await linkAntigravityFolder(join(overlay, 'config', 'skills'), join(account, 'config', 'skills'), process.platform)
  await linkAntigravityFolder(join(overlay, 'skills'), join(account, 'skills'), process.platform)
}

// Antigravity can omit a command's type. Provide a skill path only for an
// actually advertised command whose local SKILL.md exists in the same account.
export async function antigravitySkillFiles(account: string, appData: string): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  for (const parent of ['config', '', appData]) {
    const root = join(account, parent, 'skills')
    const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
    await Promise.all(entries.filter(entry => entry.isDirectory()).map(async entry => {
      const file = join(root, entry.name, 'SKILL.md')
      if ((await lstat(file).catch(() => null))?.isFile()) files.set(entry.name, file)
    }))
  }
  return files
}

async function linkAntigravityFolder(
  link: string,
  target: string,
  platform: NodeJS.Platform
): Promise<void> {
  const entry = await lstat(link).catch(ignoreMissing)
  // An unreadable target changes nothing; only a missing one removes the link.
  const targetExists = await stat(target).then(
    (found) => found.isDirectory(),
    (error: unknown) => ignoreMissing(error) ?? false
  )
  if (entry?.isSymbolicLink()) {
    if (targetExists && (await linksTo(link, target, platform))) {
      return
    }
    // The harness creates this folder itself, and its mkdir fails on a dangling link.
    await unlink(link)
  } else if (entry) {
    if (!targetExists || !entry.isDirectory()) {
      return
    }
    // An empty folder is the harness's placeholder; rmdir refuses one with content, which stays.
    await rmdir(link)
  }
  if (!targetExists) {
    return
  }
  await mkdir(dirname(link), { recursive: true, mode: 0o700 })
  await symlink(target, link, platform === 'win32' ? 'junction' : 'dir').catch(
    async (error: unknown) => {
      if (await linksTo(link, target, platform).catch(() => false)) {
        return
      }
      // A running chat's harness may have recreated its placeholder meanwhile.
      if ((await lstat(link)).isDirectory()) {
        await rmdir(link)
        await symlink(target, link, platform === 'win32' ? 'junction' : 'dir')
        return
      }
      throw error
    }
  )
}

async function linksTo(link: string, target: string, platform: NodeJS.Platform): Promise<boolean> {
  const linked = resolve(dirname(link), await readlink(link))
  if (platform !== 'win32') {
    return linked === target
  }
  const norm = (p: string) =>
    p
      .replace(/^\\\\\?\\/, '')
      .replace(/[\\/]+$/, '')
      .toLowerCase()
  return norm(linked) === norm(target)
}

function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  )
}

function ignoreMissing(error: unknown): undefined {
  if (isMissing(error)) {
    return undefined
  }
  throw error
}
