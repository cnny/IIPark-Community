import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { KeyboardInputEvent, WebContents } from 'electron'
import { WebSocket, WebSocketServer } from 'ws'

// Expose one guest as a single-target CDP browser. Never expose Electron's browser process.
export class GuestCdp {
  private server?: WebSocketServer
  private client?: WebSocket
  private ownsDebugger = false
  private readonly target = randomBytes(16).toString('hex')
  private readonly pageSession = randomBytes(16).toString('hex')
  private readonly browserSession = randomBytes(16).toString('hex')
  private pageAttached = false

  constructor(private readonly guest: WebContents, private readonly disconnected: () => void) {}

  async start(): Promise<string> {
    const dbg = this.guest.debugger
    if (!dbg.isAttached()) {
      dbg.attach('1.3')
      this.ownsDebugger = true
    }
    dbg.on('message', this.forward)
    dbg.once('detach', this.disconnected)
    await dbg.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    const path = '/' + randomBytes(32).toString('hex')
    let host = ''
    const server = this.server = new WebSocketServer({
      host: '127.0.0.1', port: 0, maxPayload: 8 * 1024 * 1024,
      verifyClient: ({ req }: { req: IncomingMessage }) => !!host && req.headers.host === host &&
        req.headers.origin === undefined && req.url === path && !this.guest.isDestroyed()
    })
    server.on('connection', socket => {
      this.client?.terminate()
      this.client = socket
      this.pageAttached = false
      socket.on('error', () => socket.terminate())
      socket.on('close', () => {
        if (this.client === socket) this.client = undefined
      })
      socket.on('message', raw => {
        if (this.client !== socket) return
        let command
        try { command = JSON.parse(raw.toString()) } catch { return socket.terminate() }
        const { id, method, params, sessionId } = command ?? {}
        if (!Number.isInteger(id) || typeof method !== 'string') return socket.terminate()
        void this.dispatch(method, params ?? {}, sessionId).then(
          result => this.send(socket, { id, sessionId, result: result ?? {} }),
          error => this.send(socket, { id, sessionId, error: { code: -32000, message: error.message } })
        )
      })
    })
    await once(server, 'listening')
    server.on('error', this.disconnected)
    const address = server.address()
    if (!address || typeof address === 'string' || this.guest.isDestroyed() || !dbg.isAttached()) {
      throw new Error('Browser page unavailable')
    }
    host = '127.0.0.1:' + address.port
    return 'ws://' + host + path
  }

  private send(socket: WebSocket, payload: object) {
    if (socket === this.client && socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload))
  }

  private readonly forward = (_event: unknown, method: string, params: unknown, sessionId?: string) => {
    if (!this.client || sessionId) return
    this.send(this.client, { method, params, sessionId: this.pageAttached ? this.pageSession : undefined })
  }

  private async dispatch(method: string, params: Record<string, unknown>, sessionId?: string) {
    if (this.guest.isDestroyed() || this.guest.isCrashed()) throw new Error('Browser page unavailable')
    if (sessionId && sessionId !== this.pageSession && sessionId !== this.browserSession) {
      throw new Error('Unknown browser session')
    }
    // agent-browser expects browser-level discovery and a flattened page session.
    // Electron's guest debugger is already attached directly to that page.
    switch (method) {
      case 'Target.getTargets':
      case 'Target.getTargetInfo': {
        const targetInfo = {
          targetId: this.target, type: 'page', title: this.guest.getTitle(), url: this.guest.getURL(),
          attached: true, canAccessOpener: false
        }
        return method === 'Target.getTargets' ? { targetInfos: [targetInfo] } : { targetInfo }
      }
      case 'Target.attachToTarget':
        if (params.targetId !== this.target) throw new Error('Unknown browser page')
        this.pageAttached = true
        return { sessionId: this.pageSession }
      case 'Target.attachToBrowserTarget':
        return { sessionId: this.browserSession }
      case 'Target.detachFromTarget':
        if (params.sessionId === this.pageSession) this.pageAttached = false
        return {}
      case 'Browser.getVersion':
        return { protocolVersion: '1.3', product: 'Chrome/' + process.versions.chrome, userAgent: '', jsVersion: '' }
      // In embedded guests, root CDP keyboard and IME input can target the
      // active editor in the host window. Address the guest document/widget.
      case 'Input.insertText': {
        if (typeof params.text !== 'string') throw new Error('Invalid text')
        const inserted = await this.guest.executeJavaScriptInIsolatedWorld(1, [{ code: `(() => {
          const target = () => {
            let el = document.activeElement
            while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement
            return el
          }
          const el = target()
          if (!el || el.disabled || el.readOnly ||
              !(el.isContentEditable || el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false
          const data = ${JSON.stringify(params.text)}
          const event = new InputEvent('beforeinput', {
            bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data
          })
          return el.dispatchEvent(event) && target() === el && document.execCommand('insertText', false, data)
        })()` }])
        if (!inserted) throw new Error('请先选择网页中的可编辑输入框')
        return {}
      }
      case 'Input.dispatchKeyEvent': {
        if (typeof params.key !== 'string' || !params.key) throw new Error('Unsupported browser key')
        const flags = Number(params.modifiers ?? 0)
        const modifiers: KeyboardInputEvent['modifiers'] = []
        if (flags & 1) modifiers.push('alt')
        if (flags & 2) modifiers.push('control')
        if (flags & 4) modifiers.push('meta')
        if (flags & 8) modifiers.push('shift')
        if (params.type !== 'char') this.guest.sendInputEvent({
          type: params.type === 'keyUp' ? 'keyUp' : 'keyDown', keyCode: params.key, modifiers
        })
        if (params.type !== 'keyUp' && typeof params.text === 'string' && params.text) {
          this.guest.sendInputEvent({ type: 'char', keyCode: params.text, modifiers })
        }
        return {}
      }
      case 'Input.imeSetComposition': throw new Error('Unsupported browser composition')
      case 'Target.setDiscoverTargets':
      case 'Target.setAutoAttach':
      case 'Target.activateTarget':
      case 'Page.bringToFront':
      case 'Browser.close':
        return {}
    }
    if (method.startsWith('Target.') || method.startsWith('Browser.') || method === 'Page.close') {
      throw new Error('Command outside the browser page')
    }
    return this.guest.debugger.sendCommand(method, params)
  }

  stop() {
    this.client?.terminate()
    this.client = undefined
    this.server?.close()
    this.server = undefined
    if (this.guest.isDestroyed()) return
    const dbg = this.guest.debugger
    dbg.off('message', this.forward)
    dbg.off('detach', this.disconnected)
    if (this.ownsDebugger && dbg.isAttached()) dbg.detach()
  }
}
