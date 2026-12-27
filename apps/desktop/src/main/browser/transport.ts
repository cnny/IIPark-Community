import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { browserCommand, type BrowserCommand } from './commands.js'

// Like Orca's local CLI, the launcher is a client only. Authority comes from the
// caller's current turn, never a command-line session ID or the foreground tab.
type Caller = (command: BrowserCommand) => Promise<unknown>
export class BrowserTransport {
  private readonly callers = new Map<string, Caller>()
  private readonly server = createServer(socket => this.receive(socket))
  private readonly root = realpathSync(mkdtempSync(join(process.platform === 'win32' ? tmpdir() : '/tmp', 'iipark-browser-')))
  private readonly binDir = join(this.root, 'bin')
  private readonly socketPath = process.platform === 'win32'
    ? '\\\\.\\pipe\\iipark-browser-' + randomBytes(16).toString('hex')
    : join(this.root, 'runtime.sock')
  private readonly clients = new Set<Socket>()

  async start() {
    mkdirSync(this.binDir, {mode: 0o700})
    const file = join(this.binDir, 'iipark')
    const source = new URL('./cli.mjs', import.meta.url)
    if (process.platform === 'win32') {
      copyFileSync(source, file + '.mjs')
      writeFileSync(file + '.cmd', '@node "%~dp0iipark.mjs" %*\r\n')
    } else {
      copyFileSync(source, file)
      chmodSync(file, 0o700)
    }
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(this.socketPath, () => {
        this.server.off('error', reject)
        resolve()
      })
    })
    this.server.on('error', error => console.error('[iipark-browser]', error.message))
  }

  grant(call: Caller) {
    const token = randomBytes(32).toString('hex')
    this.callers.set(token, call)
    return {
      cli: { binDir: this.binDir, socketPath: this.socketPath, token },
      revoke: () => { this.callers.delete(token) }
    }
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
        const call = this.callers.get(msg.authToken)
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
    this.callers.clear()
    for (const client of this.clients) client.destroy()
    this.server.close()
    rmSync(this.root, { recursive: true, force: true })
  }
}
