import { uiError } from '../../ui-error.js'
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

export const unsafeAccount = '无法确认园区账号数据归属，已保留原位置。请使用独立目录重新授权。'

export function assertProfile(id: string) {
  if (!z.string().uuid().safeParse(id).success) throw uiError('accountOwnership', new Error(unsafeAccount))
}

// Check each component before creation. On macOS only the standard OS aliases
// are allowed, never an arbitrary symlink in the application data path.
export function directoryExists(dir: string, create = false): boolean {
  if (!path.isAbsolute(dir) || path.resolve(dir) !== dir) throw uiError('accountOwnership', new Error(unsafeAccount))
  let current = path.parse(dir).root
  for (const part of dir.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part)
    let info = lstatSync(current, { throwIfNoEntry: false })
    if (!info) {
      if (!create) return false
      try { mkdirSync(current, { mode: 0o700 }) } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      info = lstatSync(current)
    }
    if (info.isDirectory()) continue
    if (process.platform === 'darwin' && ['/tmp', '/var'].includes(current) &&
        realpathSync(current) === '/private' + current) continue
    throw uiError('accountOwnership', new Error(unsafeAccount))
  }
  return true
}

export function privateFile(file: string) {
  if (!directoryExists(path.dirname(file))) return undefined
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.nlink !== 1)) throw uiError('accountOwnership', new Error(unsafeAccount))
  return info
}

export function readPrivate(file: string) {
  const info = privateFile(file)
  if (!info) return null
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  try {
    const opened = fstatSync(fd)
    if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== info.dev || opened.ino !== info.ino) {
      throw uiError('accountOwnership', new Error(unsafeAccount))
    }
    return readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
}

export function checkDatabase(file: string) {
  const info = privateFile(file)
  for (const suffix of ['-wal', '-shm', '-journal']) privateFile(file + suffix)
  return info
}

// Staging is short-lived. Never recursively clean an ambiguous tree.
export function checkStagingTree(dir: string) {
  if (!directoryExists(dir)) throw uiError('accountOwnership', new Error(unsafeAccount))
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) checkStagingTree(file)
    else if (!privateFile(file)) throw uiError('accountOwnership', new Error(unsafeAccount))
  }
}
