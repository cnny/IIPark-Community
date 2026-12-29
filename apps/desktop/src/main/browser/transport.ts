import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { createConnection, createServer, type Server, type Socket } from 'node:net'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserCommand, type BrowserCommand } from './commands.js'

// Like Orca's local CLI, the launcher is a client only. Authority comes from the
// caller's current turn, never a command-line session ID or the foreground tab.
type Caller = (command: BrowserCommand) => Promise<unknown>
interface ActiveCallBinding {
  call: Caller
}
interface SessionGrant {
  scopeKey: string
  token: string
  calls: ActiveCallBinding[]
  detachedAt?: number
}

interface TransportPaths {
  root: string
  binDir: string
  socketPath: string
}

export const DEFAULT_GRANT_IDLE_TTL_MS = 30 * 60 * 1000
const TMP_PREFIX = 'iipark-browser-'
const STALE_TMP_MIN_AGE_MS = 10 * 60 * 1000

function tmpBaseDir(): string {
  return process.platform === 'win32' ? tmpdir() : '/tmp'
}

/**
 * Probes whether a Unix domain socket is actively accepting connections so the
 * stale temp-dir sweeper never removes a directory belonging to another live process.
 */
function isSocketAlive(socketPath: string): Promise<boolean> {
  return new Promise(resolve => {
    const probe = createConnection(socketPath)
    const done = (alive: boolean) => {
      probe.removeAllListeners()
      probe.destroy()
      resolve(alive)
    }
    probe.setTimeout(500, () => done(true))
    probe.once('connect', () => done(true))
    probe.once('error', () => done(false))
  })
}

async function sweepStaleBrowserTempDirs(activeRoot?: string): Promise<void> {
  const base = tmpBaseDir()
  let entries: string[]
  try {
    entries = await readdir(base)
  } catch {
    return
  }
  const now = Date.now()
  for (const name of entries) {
    if (!name.startsWith(TMP_PREFIX)) continue
    const dir = join(base, name)
    if (activeRoot && dir === activeRoot) continue
    try {
      const info = await lstat(dir)
      if (!info.isDirectory() || info.isSymbolicLink()) continue
      if (now - info.mtimeMs < STALE_TMP_MIN_AGE_MS) continue
      if (process.platform !== 'win32') {
        const sock = join(dir, 'runtime.sock')
        const sockInfo = await lstat(sock).catch(() => null)
        if (sockInfo && await isSocketAlive(sock)) continue
      }
      await rm(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup; ignore races with concurrent instances.
    }
  }
}

export interface BrowserTransportOptions {
  idleTtlMs?: number
  sweepIntervalMs?: number
  now?: () => number
  hasActiveResources?: (scopeKey: string) => boolean
  onEvict?: (scopeKey: string) => void
}

export class BrowserTransport {
  private readonly grantsByScope = new Map<string, SessionGrant>()
  private readonly grantsByToken = new Map<string, SessionGrant>()
  private readonly clients = new Set<Socket>()
  private readonly idleTtlMs: number
  private readonly sweepIntervalMs: number
  private readonly now: () => number
  private readonly hasActiveResources?: (scopeKey: string) => boolean
  private readonly onEvict?: (scopeKey: string) => void
  private paths?: TransportPaths
  private server?: Server
  private startPromise?: Promise<void>
  private started = false
  private disposed = false
  private sweepTimer?: ReturnType<typeof setInterval>

  constructor(options: BrowserTransportOptions = {}) {
    this.idleTtlMs = Math.max(0, options.idleTtlMs ?? DEFAULT_GRANT_IDLE_TTL_MS)
    this.sweepIntervalMs = Math.max(1_000, options.sweepIntervalMs ?? Math.min(this.idleTtlMs || DEFAULT_GRANT_IDLE_TTL_MS, 5 * 60 * 1000))
    this.now = options.now ?? (() => Date.now())
    this.hasActiveResources = options.hasActiveResources
    this.onEvict = options.onEvict
  }

  get grantCount(): number {
    return this.grantsByScope.size
  }

  private ensurePaths(): TransportPaths {
    if (this.paths) return this.paths
    const root = realpathSync(mkdtempSync(join(tmpBaseDir(), TMP_PREFIX)))
    const binDir = join(root, 'bin')
    const socketPath = process.platform === 'win32'
      ? '\\\\.\\pipe\\iipark-browser-' + randomBytes(16).toString('hex')
      : join(root, 'runtime.sock')
    this.paths = { root, binDir, socketPath }
    return this.paths
  }

  async start(): Promise<void> {
    if (this.disposed) return
    if (this.started) return
    if (this.startPromise) return this.startPromise
    this.startPromise = this.doStart().catch(error => {
      this.startPromise = undefined
      throw error
    })
    return this.startPromise
  }

  private async doStart(): Promise<void> {
    const paths = this.ensurePaths()
    await mkdir(paths.binDir, { recursive: true, mode: 0o700 })
    if (this.disposed) return
    const file = join(paths.binDir, 'iipark')
    const source = new URL('./cli.mjs', import.meta.url)
    if (process.platform === 'win32') {
      await copyFile(source, file + '.mjs')
      await writeFile(file + '.cmd', '@node "%~dp0iipark.mjs" %*\r\n')
    } else {
      await copyFile(source, file)
      await chmod(file, 0o700)
    }
    if (this.disposed) return
    const server = createServer(socket => this.receive(socket))
    this.server = server
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(paths.socketPath, () => {
        server.off('error', reject)
        resolve()
      })
    })
    if (this.disposed) {
      server.close()
      return
    }
    server.on('error', error => console.error('[iipark-browser]', error.message))
    this.started = true
    if (!this.sweepTimer && this.idleTtlMs > 0) {
      this.sweepTimer = setInterval(() => {
        this.sweepIdleGrants()
      }, this.sweepIntervalMs)
      this.sweepTimer.unref?.()
    }
    void sweepStaleBrowserTempDirs(paths.root).catch(() => undefined)
  }

  sweepIdleGrants(currentTime = this.now()): number {
    let evicted = 0
    for (const [scopeKey, entry] of this.grantsByScope.entries()) {
      if (entry.calls.length > 0 || entry.detachedAt === undefined) continue
      if (currentTime - entry.detachedAt < this.idleTtlMs) continue
      if (this.hasActiveResources?.(scopeKey)) continue
      this.grantsByScope.delete(scopeKey)
      this.grantsByToken.delete(entry.token)
      this.onEvict?.(scopeKey)
      evicted += 1
    }
    return evicted
  }

  grant(scopeKey: string, call: Caller): {
    cli: { binDir: string; socketPath: string; token: string }
    revoke: () => void
  }
  grant(call: Caller): {
    cli: { binDir: string; socketPath: string; token: string }
    revoke: () => void
  }
  grant(scopeKeyOrCall: string | Caller, maybeCall?: Caller) {
    this.sweepIdleGrants()
    if (typeof scopeKeyOrCall === 'function') {
      const ephemeralScope = 'ephemeral:' + randomBytes(16).toString('hex')
      const granted = this.grant(ephemeralScope, scopeKeyOrCall)
      return {
        cli: granted.cli,
        revoke: () => { this.revoke(ephemeralScope) }
      }
    }
    const paths = this.ensurePaths()
    const scopeKey = scopeKeyOrCall
    const call = maybeCall!
    const binding: ActiveCallBinding = { call }
    let entry = this.grantsByScope.get(scopeKey)
    if (entry) {
      entry.calls.push(binding)
      entry.detachedAt = undefined
    } else {
      const token = randomBytes(32).toString('hex')
      entry = { scopeKey, token, calls: [binding] }
      this.grantsByScope.set(scopeKey, entry)
      this.grantsByToken.set(token, entry)
    }
    const activeEntry = entry
    let revoked = false
    return {
      cli: { binDir: paths.binDir, socketPath: paths.socketPath, token: activeEntry.token },
      // Detach only this grant's binding so reentrant outer grants stay active
      // and warm subprocesses retain their session-stable token across turns.
      revoke: () => {
        if (revoked) return
        revoked = true
        const idx = activeEntry.calls.indexOf(binding)
        if (idx >= 0) activeEntry.calls.splice(idx, 1)
        if (activeEntry.calls.length === 0) {
          activeEntry.detachedAt = this.now()
        }
      }
    }
  }

  peekCli(scopeKey: string) {
    this.sweepIdleGrants()
    const entry = this.grantsByScope.get(scopeKey)
    if (!entry || !this.paths) return undefined
    return { binDir: this.paths.binDir, socketPath: this.paths.socketPath, token: entry.token }
  }

  revoke(scopeKey: string) {
    const entry = this.grantsByScope.get(scopeKey)
    if (!entry) return
    entry.calls.length = 0
    entry.detachedAt = undefined
    this.grantsByScope.delete(scopeKey)
    this.grantsByToken.delete(entry.token)
  }

  closeSession(scopeKey: string) {
    this.revoke(scopeKey)
  }

  private receive(socket: Socket) {
    this.clients.add(socket)
    socket.on('close', () => this.clients.delete(socket))
    socket.on('error', () => socket.destroy())
    socket.setEncoding('utf8')
    socket.setTimeout(65000, () => socket.destroy())
    let buffer = ''
    const read = async (chunk: string) => {
      buffer += chunk
      if (buffer.length > 256 * 1024) return socket.destroy()
      const end = buffer.indexOf('\n')
      if (end < 0) return
      socket.off('data', read)
      let id: unknown
      try {
        const msg = JSON.parse(buffer.slice(0, end))
        id = msg.id
        const entry = typeof msg.authToken === 'string' ? this.grantsByToken.get(msg.authToken) : undefined
        const call = entry?.calls.at(-1)?.call
        if (!call || typeof msg.method !== 'string' || !msg.method.startsWith('browser.')) {
          throw new Error('Browser session unavailable')
        }
        const cmd = browserCommand.parse({ ...msg.params, action: msg.method.slice(8) })
        const result = await call(cmd)
        socket.end(JSON.stringify({ id, result }) + '\n')
      } catch (e) {
        socket.end(JSON.stringify({ id, error: e instanceof Error ? e.message : 'Browser command failed' }) + '\n')
      }
    }
    socket.on('data', read)
  }

  dispose() {
    this.disposed = true
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = undefined
    }
    this.grantsByScope.clear()
    this.grantsByToken.clear()
    for (const client of this.clients) client.destroy()
    this.clients.clear()
    if (this.server) {
      this.server.close()
      this.server = undefined
    }
    this.started = false
    if (this.paths) {
      const root = this.paths.root
      this.paths = undefined
      rmSync(root, { recursive: true, force: true })
    }
  }
}
