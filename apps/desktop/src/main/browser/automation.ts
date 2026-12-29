import { execFile, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { constants } from 'node:fs'
import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { WebContents } from 'electron'
import { GuestCdp } from './automation-cdp.js'
import { capBrowserPayload } from './commands.js'

const MAX_PID = 4_194_304

// One named agent-browser daemon per guest. Its element references must survive
// between a snapshot and the following interactions, including while hidden.
export class PageAutomation {
  private readonly session = 'ii-' + randomBytes(8).toString('hex')
  private readonly cdp: GuestCdp
  private readonly controller = new AbortController()
  private queue: Promise<void> = Promise.resolve()
  private closing?: Promise<void>
  private socketDir?: string
  private endpoint?: string
  private activeChild?: ChildProcess

  constructor(private readonly guest: WebContents, private readonly binaryPath: string, private readonly dataDir: string) {
    if (!isAbsolute(binaryPath)) throw new Error('Expected an absolute agent-browser binary path')
    this.cdp = new GuestCdp(guest, this.onDisconnect)
    guest.once('destroyed', this.onDisconnect)
  }

  private readonly onDisconnect = () => { void this.dispose() }

  run(args: string[]): Promise<unknown> {
    const pending = this.queue.then(async () => {
      this.controller.signal.throwIfAborted()
      if (this.guest.isDestroyed() || this.guest.isCrashed()) throw new Error('Browser page unavailable')
      if (!this.endpoint) {
        try {
          await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
          // Keep Darwin socket names below the Unix-domain path limit.
          const root = process.platform === 'darwin' ? '/tmp' : tmpdir()
          this.socketDir = await mkdtemp(join(root, 'iipark-ab-'))
          await writeFile(join(this.socketDir, 'config.json'), '{}\n', { mode: 0o600 })
          this.controller.signal.throwIfAborted()
          this.endpoint = await this.cdp.start()
        } catch (error) {
          void this.dispose()
          throw error
        }
      }
      this.controller.signal.throwIfAborted()
      return this.execute(args)
    })
    this.queue = pending.then(() => {}, () => {})
    return pending
  }

  private execute(args?: string[]): Promise<unknown> {
    if (!this.socketDir || (args && !this.endpoint)) throw new Error('Browser page is not connected')
    // The CLI scans global flags anywhere on argv. Keep selectors and typed text
    // in the one-command JSON batch on stdin, never in flags or the process list.
    const argv = ['--session', this.session, ...(args ? ['batch', '--json'] : ['close'])]
    const endpoint = this.endpoint ?? ''
    const env: NodeJS.ProcessEnv = {
      ...(endpoint ? { AGENT_BROWSER_CDP: endpoint } : {}),
      // If the helper ever leaves CDP mode it must fail instead of discovering host Chrome.
      AGENT_BROWSER_EXECUTABLE_PATH: process.platform === 'win32' ? 'NUL' : '/dev/null',
      AGENT_BROWSER_CONFIG: join(this.socketDir, 'config.json'),
      AGENT_BROWSER_SOCKET_DIR: this.socketDir,
      AGENT_BROWSER_IDLE_TIMEOUT_MS: '120000',
      AGENT_BROWSER_NO_AUTO_DIALOG: '1',
      AGENT_BROWSER_NO_VERSION_CHECK: '1'
    }
    return new Promise((resolve, reject) => {
      const child = execFile(this.binaryPath, argv, {
        env, cwd: this.dataDir, windowsHide: true, timeout: args ? 30000 : 2000,
        signal: args ? this.controller.signal : undefined, maxBuffer: 16 * 1024 * 1024
      }, (error, stdout) => {
        if (this.activeChild === child) this.activeChild = undefined
        if (!args) return resolve(undefined)
        if (this.closing) return reject(new Error('Browser automation stopped'))
        let reply
        try { reply = JSON.parse(stdout) } catch { /* spawn error or unreadable result */ }
        const entry = Array.isArray(reply) ? reply[0] : reply
        if (error || entry?.success !== true) {
          const detail = typeof entry?.error === 'string' ? entry.error : error?.message || 'Invalid agent-browser reply'
          return reject(new Error(endpoint ? detail.replaceAll(endpoint, '[page]') : detail))
        }
        const data = Array.isArray(reply) ? entry.result : entry.data
        if (data && typeof data === 'object') delete data.lifecycle
        resolve(capBrowserPayload(data))
      })
      this.activeChild = child
      child.stdin?.on('error', () => {})
      child.stdin?.end(args ? JSON.stringify([args]) : undefined)
    })
  }

  private async terminateDaemon(socketDir: string): Promise<void> {
    const pidFile = join(socketDir, `${this.session}.pid`)
    let raw = ''
    try {
      const handle = await open(pidFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      try {
        const info = await handle.stat()
        if (!info.isFile() || info.size === 0 || info.size > 32) return
        raw = (await handle.readFile({ encoding: 'utf8' })).trim()
      } finally {
        await handle.close()
      }
    } catch {
      return
    }
    if (!/^\d+$/.test(raw)) return
    const pid = Number(raw)
    if (!Number.isSafeInteger(pid) || pid <= 1 || pid === process.pid || pid > MAX_PID) return
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      return
    }
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 200)
      timer.unref()
    })
    try {
      process.kill(pid, 0)
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already exited
    }
  }

  dispose(): Promise<void> {
    if (this.closing) return this.closing
    this.guest.off('destroyed', this.onDisconnect)
    this.controller.abort()
    try {
      this.activeChild?.kill('SIGTERM')
    } catch {
      // ignore
    }
    this.cdp.stop()
    this.closing = this.queue.then(async () => {
      if (this.socketDir) {
        await this.execute().catch(() => {})
        await this.terminateDaemon(this.socketDir).catch(() => {})
        await rm(this.socketDir, { recursive: true, force: true }).catch(() => {})
      }
    })
    return this.closing
  }
}
