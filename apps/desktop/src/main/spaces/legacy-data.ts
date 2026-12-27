import { randomUUID } from 'node:crypto'
import { constants, lstatSync } from 'node:fs'
import { link, mkdir, open, readdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { directoryExists, privateFile } from '../agents/orca-accounts/private-path.js'

const warning = '部分旧空间数据无法确认归属或目标已存在，已保留原件。请核对备份、链接和目标内容后手动导入。'

// Publish only a complete copy. Neither rename over a racing destination nor
// hard-link the legacy file itself (future writes must remain independent).
async function copyFileOnce(source: string, target: string) {
  const original = privateFile(source)
  if (!original || !directoryExists(path.dirname(target))) throw new Error(warning)
  const input = await open(source, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK)
  const tmp = path.join(path.dirname(target), '.migration-' + randomUUID())
  try {
    const file = await input.stat()
    if (!file.isFile() || file.nlink !== 1 || file.dev !== original.dev || file.ino !== original.ino) {
      throw new Error(warning)
    }
    const output = await open(tmp, 'wx', file.mode & 0o100 ? 0o700 : 0o600)
    try {
      await pipeline(input.createReadStream(), output.createWriteStream())
      if (!privateFile(tmp)) throw new Error(warning)
      await link(tmp, target)
    } finally {
      await output.close()
      if (directoryExists(path.dirname(tmp))) await unlink(tmp)
    }
  } finally {
    await input.close()
  }
}

// Reject the entire legacy item before publishing any part of a linked tree.
// Repeat the individual checks during copy in case the source has changed.
async function checkTree(dir: string): Promise<void> {
  if (!directoryExists(dir)) throw new Error(warning)
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const child = path.join(dir, entry.name)
    if (entry.isDirectory()) await checkTree(child)
    else if (!privateFile(child)) throw new Error(warning)
  }
}

async function copyEntry(source: string, target: string, allowDirectory: boolean, nested = false): Promise<void> {
  if (!directoryExists(path.dirname(source)) || !directoryExists(path.dirname(target)) ||
      lstatSync(target, { throwIfNoEntry: false })) throw new Error(warning)
  if (allowDirectory && lstatSync(source).isDirectory()) {
    if (!nested) await checkTree(source)
    if (!directoryExists(path.dirname(target))) throw new Error(warning)
    if (!directoryExists(source)) throw new Error(warning)
    await mkdir(target, { mode: 0o700 })
    for (const name of await readdir(source)) {
      await copyEntry(path.join(source, name), path.join(target, name), true, true)
    }
    return
  }
  await copyFileOnce(source, target)
}

/** Only the old APP layout is eligible. Never search provider homes or remove originals. */
export async function migrateLegacyFlatData(app: string, personal: string) {
  const marker = path.join(path.dirname(personal), '.migrated-v2')
  let skipped = false
  try {
    if (privateFile(marker)) return
    const projects = path.join(app, 'projects.json')
    if (lstatSync(projects, { throwIfNoEntry: false })) {
      await copyEntry(projects, path.join(personal, 'projects.json'), false).catch(() => { skipped = true })
    }
    for (const group of ['sessions', 'attachments', 'scratch']) {
      const dir = path.join(app, group)
      try {
        if (!directoryExists(dir)) continue
        for (const name of await readdir(dir)) {
          if (group !== 'scratch' && name.startsWith('.')) continue
          if (group === 'sessions' && !name.endsWith('.json')) continue
          await copyEntry(path.join(dir, name), path.join(personal, group, name), group !== 'sessions')
            .catch(() => { skipped = true })
        }
      } catch {
        skipped = true
      }
    }
    // A subsequent startup must not restore deleted items from retained originals.
    if (!directoryExists(path.dirname(marker))) throw new Error(warning)
    await writeFile(marker, JSON.stringify({ migratedAt: new Date().toISOString(), version: 2, skipped }) + '\n',
      { flag: 'wx', mode: 0o600 })
  } catch {
    skipped = true
  }
  if (skipped) console.warn(warning)
}
