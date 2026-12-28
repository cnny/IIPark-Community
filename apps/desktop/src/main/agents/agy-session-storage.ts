import { uiError } from '../ui-error.js'
import type { AgentProfileFile } from './edition-session.js'
import { randomBytes } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readlinkSync, realpathSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const info = (file: string) => lstatSync(file, { throwIfNoEntry: false, bigint: true })
const unsafe = () => uiError('agyPath', new Error('Antigravity 账号路径或会话文件归属不明'))
const loginFiles = ['antigravity-oauth-token', 'antigravity-oauth-token-unified', 'antigravity-oauth-token-unified-session']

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

export function checkAgyFile(file: string): boolean {
  checkAgyDirectory(path.dirname(file))
  const entry = info(file)
  if (entry && (!entry.isFile() || entry.nlink !== 1n)) throw unsafe()
  return Boolean(entry)
}

// Check metadata only. Do not read credentials or traverse native session history.
function checkTree(dir: string): void {
  checkAgyDirectory(dir)
  if (!info(dir)) return
  for (const name of readdirSync(dir)) {
    const child = path.join(dir, name)
    const entry = info(child)
    if (entry?.isDirectory()) checkTree(child)
    else if (!entry?.isFile() || entry.nlink !== 1n) throw unsafe()
  }
}

export function checkAgyAccount(base: string, app = 'antigravity-cli', shared = base): void {
  if (app !== 'antigravity-cli' || !['.gemini', 'gemini'].includes(path.basename(base)) ||
      (shared !== base && shared !== path.join(path.dirname(base), 'shared-gemini'))) throw unsafe()
  for (const root of new Set([base, shared])) {
    checkTree(path.join(root, 'config'))
    checkTree(path.join(root, 'skills'))
    checkTree(path.join(root, app, 'skills'))
    for (const name of ['brain', 'conversations', 'sessions', 'cache']) checkAgyDirectory(path.join(root, app, name))
    for (const name of ['settings.json', ...loginFiles]) checkAgyFile(path.join(root, app, name))
    checkAgyFile(path.join(root, 'antigravity-unified-session'))
  }
  for (const name of ['session-gemini', '.tmp', '.run']) checkAgyDirectory(path.join(path.dirname(base), name))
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
  function identity(file: string) {
    const st = info(file)
    if (!st) throw unsafe()
    return [st.dev, st.ino, st.birthtimeNs, st.isDirectory() ? '' : st.ctimeNs].join('/')
  }
  function verify() {
    checkAgyDirectory(dir)
    for (const [file, id] of owned) if (identity(file) !== id) throw unsafe()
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
    verify()
    const file = path.join(dir, rel)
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
    return { dir, verify, cleanup, write }
  } catch (error) {
    cleanup()
    throw error
  }
}
