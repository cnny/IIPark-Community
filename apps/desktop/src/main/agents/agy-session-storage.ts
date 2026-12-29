import { uiError } from '../ui-error.js'
import type { AgentProfileFile } from './edition-session.js'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, readdir, readlink } from 'node:fs/promises'
import path from 'node:path'

const info = (file: string) => lstatSync(file, { throwIfNoEntry: false, bigint: true })
const unsafe = () => uiError('agyPath', new Error('Antigravity 账号路径或会话文件归属不明'))
const loginFiles = ['antigravity-oauth-token', 'antigravity-oauth-token-unified', 'antigravity-oauth-token-unified-session']
const TREE_CHECK_CONCURRENCY = 16

async function infoAsync(file: string) {
  try {
    return await lstat(file, { bigint: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return undefined
    throw err
  }
}

// Check each component before mkdir or inspecting any child, including missing targets
// behind dangling links. macOS exposes the system temporary roots through these aliases.
export function checkAgyDirectory(dir: string): void {
  if (!path.isAbsolute(dir) || path.resolve(dir) !== dir) throw unsafe()
  let current = path.parse(dir).root
  for (const part of dir.slice(current.length).split(path.sep)) {
    current = path.join(current, part)
    const entry = info(current)
    if (!entry) return
    if (entry.isDirectory()) continue
    if (process.platform === 'darwin' && ['/var', '/tmp'].includes(current) &&
        readlinkSync(current) === 'private' + current) continue
    throw unsafe()
  }
}

export async function checkAgyDirectoryAsync(dir: string, verifiedDirs?: Set<string>): Promise<void> {
  if (!path.isAbsolute(dir) || path.resolve(dir) !== dir) throw unsafe()
  if (verifiedDirs?.has(dir)) return
  let current = path.parse(dir).root
  for (const part of dir.slice(current.length).split(path.sep)) {
    if (!part) continue
    current = path.join(current, part)
    if (verifiedDirs?.has(current)) continue
    const entry = await infoAsync(current)
    if (!entry) return
    if (entry.isDirectory()) {
      verifiedDirs?.add(current)
      continue
    }
    if (process.platform === 'darwin' && ['/var', '/tmp'].includes(current) &&
        (await readlink(current)) === 'private' + current) {
      verifiedDirs?.add(current)
      continue
    }
    throw unsafe()
  }
}

export function checkAgyFile(file: string): boolean {
  checkAgyDirectory(path.dirname(file))
  const entry = info(file)
  if (entry && (!entry.isFile() || entry.nlink !== 1n)) throw unsafe()
  return Boolean(entry)
}

export async function checkAgyFileAsync(file: string, verifiedDirs?: Set<string>): Promise<boolean> {
  await checkAgyDirectoryAsync(path.dirname(file), verifiedDirs)
  const entry = await infoAsync(file)
  if (entry && (!entry.isFile() || entry.nlink !== 1n)) throw unsafe()
  return Boolean(entry)
}

// Check metadata only. Do not read credentials or traverse native session history.
async function checkTreeAsync(dir: string, verifiedDirs: Set<string>): Promise<void> {
  await checkAgyDirectoryAsync(dir, verifiedDirs)
  const rootEntry = await infoAsync(dir)
  if (!rootEntry) return
  if (!rootEntry.isDirectory()) throw unsafe()

  const pendingDirs: string[] = [dir]
  while (pendingDirs.length > 0) {
    const batch = pendingDirs.splice(0, TREE_CHECK_CONCURRENCY)
    await Promise.all(
      batch.map(async (currentDir) => {
        const names = await readdir(currentDir)
        for (let i = 0; i < names.length; i += TREE_CHECK_CONCURRENCY) {
          const slice = names.slice(i, i + TREE_CHECK_CONCURRENCY)
          const stats = await Promise.all(
            slice.map(async (name) => {
              const child = path.join(currentDir, name)
              const entry = await infoAsync(child)
              return { child, entry }
            })
          )
          for (const { child, entry } of stats) {
            if (entry?.isDirectory()) {
              verifiedDirs.add(child)
              pendingDirs.push(child)
            } else if (!entry?.isFile() || entry.nlink !== 1n) {
              throw unsafe()
            }
          }
        }
      })
    )
  }
}

export async function checkAgyAccount(base: string, app = 'antigravity-cli', shared = base): Promise<void> {
  if (app !== 'antigravity-cli' || !['.gemini', 'gemini'].includes(path.basename(base)) ||
      (shared !== base && shared !== path.join(path.dirname(base), 'shared-gemini'))) throw unsafe()
  const verifiedDirs = new Set<string>()
  const roots = Array.from(new Set([base, shared]))
  await Promise.all([
    ...roots.flatMap((root) => [
      checkTreeAsync(path.join(root, 'config'), verifiedDirs),
      checkTreeAsync(path.join(root, 'skills'), verifiedDirs),
      checkTreeAsync(path.join(root, app, 'skills'), verifiedDirs),
      ...['brain', 'conversations', 'sessions', 'cache'].map((name) =>
        checkAgyDirectoryAsync(path.join(root, app, name), verifiedDirs)
      ),
      ...['settings.json', ...loginFiles].map((name) =>
        checkAgyFileAsync(path.join(root, app, name), verifiedDirs)
      ),
      checkAgyFileAsync(path.join(root, 'antigravity-unified-session'), verifiedDirs)
    ]),
    ...['session-gemini', '.tmp', '.run'].map((name) =>
      checkAgyDirectoryAsync(path.join(path.dirname(base), name), verifiedDirs)
    )
  ])
}

export function createAgyOverlay(base: string, preferred: string, skills: string | null) {
  const root = path.join(path.dirname(base), 'session-gemini')
  if (path.dirname(preferred) !== root || !/^[a-f0-9]{16}$/.test(path.basename(preferred)) ||
      (skills && skills !== base && skills !== path.join(path.dirname(base), 'shared-gemini'))) throw unsafe()
  checkAgyDirectory(root)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const app = 'antigravity-cli'
  const links = new Map<string, string>()
  const unifiedMarker = 'antigravity-unified-session'
  if (checkAgyFile(path.join(base, unifiedMarker))) links.set(unifiedMarker, path.join(base, unifiedMarker))
  if (skills) {
    for (const name of [app, 'config/config.json', 'config/.migrated', 'config/projects', 'config/skills', 'skills']) {
      const target = path.join(name.endsWith('skills') ? skills : base, name)
      if (info(target)) links.set(path.normalize(name), target)
    }
  }
  let dir = preferred
  if (info(dir)) {
    // A previous process can still own this overlay. Recognize only the exact
    // account links and leave its files intact. The native thread lives in base.
    checkAgyDirectory(path.join(dir, 'config'))
    if (!skills || !info(path.join(dir, app))) throw unsafe()
    for (const parent of ['', 'config']) {
      const folder = path.join(dir, parent)
      if (!info(folder)) continue
      for (const name of readdirSync(folder)) {
        const rel = path.join(parent, name)
        if (rel === 'config') continue
        const file = path.join(dir, rel)
        if (rel === path.join('config', 'mcp_config.json')) {
          checkAgyFile(file)
          continue
        }
        const target = links.get(rel)
        if (!target || !info(file)?.isSymbolicLink() ||
            ![target, path.relative(folder, target)].includes(readlinkSync(file)) ||
            realpathSync(file) !== realpathSync(target)) throw unsafe()
      }
    }
    dir = path.join(root, randomBytes(8).toString('hex'))
  }

  // Track only entries created exclusively here. Neither a hash-shaped name
  // nor a marker in a pre-existing directory proves ownership after a restart.
  const owned = new Map<string, string>()
  function formatIdentity(st: NonNullable<ReturnType<typeof info>>) {
    return [st.dev, st.ino, st.birthtimeNs, st.isDirectory() ? '' : st.ctimeNs].join('/')
  }
  function identity(file: string) {
    const st = info(file)
    if (!st) throw unsafe()
    return formatIdentity(st)
  }
  async function identityAsync(file: string) {
    const st = await infoAsync(file)
    if (!st) throw unsafe()
    return formatIdentity(st)
  }
  function verify() {
    checkAgyDirectory(dir)
    for (const [file, id] of owned) if (identity(file) !== id) throw unsafe()
  }
  async function verifyAsync() {
    const verifiedDirs = new Set<string>()
    await checkAgyDirectoryAsync(dir, verifiedDirs)
    const entries = Array.from(owned.entries())
    await Promise.all(
      entries.map(async ([file, id]) => {
        if ((await identityAsync(file)) !== id) throw unsafe()
      })
    )
  }
  function cleanup() {
    try {
      verify()
      for (const file of [...owned.keys()].reverse()) {
        checkAgyDirectory(path.dirname(file))
        if (identity(file) !== owned.get(file)) return
        if (info(file)?.isDirectory()) {
          try { rmdirSync(file) } catch { /* Preserve any CLI-created files. */ }
        } else unlinkSync(file)
      }
      owned.clear()
    } catch { /* A renamed or replaced overlay is no longer ours to clean. */ }
  }
  function add(rel: string, create: (file: string) => void) {
    const file = path.join(dir, rel)
    // O(1) parent/root verification instead of re-statting all prior sibling entries (O(K^2)).
    if (rel === '') {
      checkAgyDirectory(dir)
    } else {
      const rootId = owned.get(dir)
      if (!rootId || identity(dir) !== rootId) throw unsafe()
      const parentDir = path.dirname(file)
      if (parentDir !== dir) {
        const parentId = owned.get(parentDir)
        if (!parentId || identity(parentDir) !== parentId) throw unsafe()
      }
    }
    create(file)
    owned.set(file, identity(file))
  }
  const directory = (name: string) => add(name, file => mkdirSync(file, { mode: 0o700 }))
  const write = (name: 'config/mcp_config.json' | AgentProfileFile, data: string) =>
    add(name, file => writeFileSync(file, data, { flag: 'wx', mode: 0o600 }))
  try {
    directory('')
    directory('config')
    if (!skills) {
      directory(app)
      directory('config/agents')
      for (const name of loginFiles) {
        const token = path.join(app, name)
        if (checkAgyFile(path.join(base, token))) links.set(token, path.join(base, token))
      }
    }
    for (const [name, target] of links) {
      add(name, file => symlinkSync(target, file, info(target)?.isDirectory() ? 'dir' : 'file'))
    }
    return { dir, verify, verifyAsync, cleanup, write }
  } catch (error) {
    cleanup()
    throw error
  }
}
