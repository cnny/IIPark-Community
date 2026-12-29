import { isAbsolute } from 'node:path'
import { agentExecutable, childEnvironment } from './agent-environment.js'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { tMain } from '../i18n.js'
import {
  createIncrementalNdjsonFramer,
  type IncrementalNdjsonFramer
} from './orca-transport/main-process-ndjson-framer.js'

export type JsonRpcId = number | string

export interface JsonRpcNotification {
  method: string
  params?: unknown
}

export interface JsonRpcServerRequest {
  id: JsonRpcId
  method: string
  params?: unknown
}

interface PendingCall {
  method: string
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer?: NodeJS.Timeout
}

export class JsonRpcError extends Error {
  public readonly code: number
  public readonly data: unknown

  constructor(code: number, message: string, data?: unknown) {
    super(message)
    this.name = 'JsonRpcError'
    this.code = code
    this.data = data
  }
}

export interface JsonRpcStdioOptions {
  command: string
  args: string[]
  framing?: 'content-length'
  cwd: string
  env: NodeJS.ProcessEnv
  onNotification: (notification: JsonRpcNotification) => void
  onRequest?: (request: JsonRpcServerRequest) => Promise<unknown>
  onExit?: (info: { code: number | null; signal: NodeJS.Signals | null; stderr: string }) => void
}

const MAX_RPC_HEADER_BYTES = 16 * 1024
const MAX_RPC_MESSAGE_BYTES = 32 * 1024 * 1024
const MAX_QUEUED_WRITE_BYTES = 16 * 1024 * 1024
const HEADER_SEPARATOR = Buffer.from('\r\n\r\n', 'ascii')

/**
 * O(N) chunked byte buffer for LSP / Copilot `Content-Length` framing.
 * Avoids O(N^2) per-chunk `Buffer.concat` and retains no oversized backing slabs.
 */
class ContentLengthFrameReader {
  private chunks: Buffer[] = []
  private bufferedBytes = 0
  private pendingBodyLength: number | null = null

  public push(
    chunk: Buffer,
    onMessage: (jsonText: string) => void,
    onError: (error: Error) => void
  ): void {
    if (chunk.length === 0) return
    if (this.bufferedBytes + chunk.length > MAX_RPC_MESSAGE_BYTES + MAX_RPC_HEADER_BYTES) {
      this.reset()
      onError(new Error('JSON-RPC frame exceeds maximum size'))
      return
    }
    this.chunks.push(chunk)
    this.bufferedBytes += chunk.length

    while (this.bufferedBytes > 0) {
      if (this.pendingBodyLength === null) {
        const headerScanLen = Math.min(this.bufferedBytes, MAX_RPC_HEADER_BYTES + HEADER_SEPARATOR.length)
        const headerBuf = this.peekBytes(headerScanLen)
        const sepIdx = headerBuf.indexOf(HEADER_SEPARATOR)
        if (sepIdx < 0) {
          if (this.bufferedBytes > MAX_RPC_HEADER_BYTES) {
            this.reset()
            onError(new Error('JSON-RPC header exceeds maximum size'))
          }
          return
        }
        if (sepIdx > MAX_RPC_HEADER_BYTES) {
          this.reset()
          onError(new Error('JSON-RPC header exceeds maximum size'))
          return
        }
        const match = /^Content-Length:\s*(\d+)/im.exec(headerBuf.toString('ascii', 0, sepIdx))
        if (!match) {
          this.reset()
          onError(new Error('Invalid JSON-RPC header'))
          return
        }
        const bodyLength = Number(match[1])
        if (!Number.isSafeInteger(bodyLength) || bodyLength < 0 || bodyLength > MAX_RPC_MESSAGE_BYTES) {
          this.reset()
          onError(new Error('JSON-RPC Content-Length exceeds maximum size'))
          return
        }
        this.consumeBytes(sepIdx + HEADER_SEPARATOR.length)
        this.pendingBodyLength = bodyLength
      }

      if (this.bufferedBytes < this.pendingBodyLength) return
      const bodyLen = this.pendingBodyLength
      this.pendingBodyLength = null
      const bodyBuf = this.takeBytes(bodyLen)
      onMessage(bodyBuf.toString('utf8'))
    }
  }

  public reset(): void {
    this.chunks = []
    this.bufferedBytes = 0
    this.pendingBodyLength = null
  }

  private peekBytes(length: number): Buffer {
    if (this.chunks.length === 1 || this.chunks[0]!.length >= length) {
      return this.chunks[0]!.subarray(0, length)
    }
    const out = Buffer.allocUnsafe(length)
    let written = 0
    for (const part of this.chunks) {
      const needed = length - written
      if (needed <= 0) break
      const copyLen = Math.min(part.length, needed)
      part.copy(out, written, 0, copyLen)
      written += copyLen
    }
    return out
  }

  private consumeBytes(length: number): void {
    let remaining = length
    this.bufferedBytes -= length
    while (remaining > 0 && this.chunks.length > 0) {
      const head = this.chunks[0]!
      if (head.length <= remaining) {
        remaining -= head.length
        this.chunks.shift()
      } else {
        // Copy remainder only if tiny relative to backing slab, otherwise advance cleanly.
        const rest = head.subarray(remaining)
        this.chunks[0] =
          rest.length * 4 < head.buffer.byteLength ? Buffer.from(rest) : rest
        remaining = 0
      }
    }
  }

  private takeBytes(length: number): Buffer {
    if (length === 0) return Buffer.alloc(0)
    const head = this.chunks[0]!
    if (head.length === length) {
      this.chunks.shift()
      this.bufferedBytes -= length
      return head
    }
    if (head.length > length) {
      const slice = head.subarray(0, length)
      const rest = head.subarray(length)
      this.chunks[0] =
        rest.length * 4 < head.buffer.byteLength ? Buffer.from(rest) : rest
      this.bufferedBytes -= length
      return slice
    }
    const out = Buffer.allocUnsafe(length)
    let written = 0
    let remaining = length
    this.bufferedBytes -= length
    while (remaining > 0 && this.chunks.length > 0) {
      const part = this.chunks[0]!
      if (part.length <= remaining) {
        part.copy(out, written)
        written += part.length
        remaining -= part.length
        this.chunks.shift()
      } else {
        part.copy(out, written, 0, remaining)
        const rest = part.subarray(remaining)
        this.chunks[0] =
          rest.length * 4 < part.buffer.byteLength ? Buffer.from(rest) : rest
        remaining = 0
      }
    }
    return out
  }
}

export class JsonRpcStdioClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly pending = new Map<JsonRpcId, PendingCall>()
  private readonly onNotification: (notification: JsonRpcNotification) => void
  private readonly onRequest?: (request: JsonRpcServerRequest) => Promise<unknown>
  private readonly onExit?: (info: {
    code: number | null
    signal: NodeJS.Signals | null
    stderr: string
  }) => void

  private nextId = 1
  private readonly framing: JsonRpcStdioOptions['framing']
  private readonly ndjsonFramer?: IncrementalNdjsonFramer
  private readonly contentLengthReader?: ContentLengthFrameReader
  private readonly writeQueue: Array<{ payload: string; bytes: number }> = []
  private queuedWriteBytes = 0
  private waitingForDrain = false
  private stderrTail = ''
  private closed = false

  constructor(options: JsonRpcStdioOptions) {
    this.framing = options.framing
    this.onNotification = options.onNotification
    this.onRequest = options.onRequest
    this.onExit = options.onExit

    if (!isAbsolute(options.cwd)) throw new Error('代理工作目录必须为绝对路径')
    const env = childEnvironment(options.env)
    this.child = spawn(agentExecutable(options.command, env), options.args, {
      cwd: options.cwd,
      env,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    })

    this.child.stdin.on('error', (err) => {
      if (this.closed) return
      this.failAllPending(err instanceof Error ? err : new Error(String(err)))
      void this.dispose()
    })

    this.child.stdin.on('drain', () => {
      this.waitingForDrain = false
      this.flushWriteQueue()
    })

    if (this.framing === 'content-length') {
      // Copilot's headless SDK counts bytes, including any multi-byte characters.
      const reader = new ContentLengthFrameReader()
      this.contentLengthReader = reader
      this.child.stdout.on('data', (chunk: Buffer) => {
        if (this.closed) return
        reader.push(
          chunk,
          (jsonText) => this.dispatchRawJson(jsonText),
          (err) => {
            this.failAllPending(err)
            void this.dispose()
          }
        )
      })
    } else {
      const framer = createIncrementalNdjsonFramer(
        (record) => {
          if (this.closed) return
          if (record && typeof record === 'object' && !Array.isArray(record)) {
            this.dispatchMessage(record as Record<string, unknown>)
          }
        },
        (rejected) => {
          if (this.closed) return
          if (rejected.kind === 'line-too-long') {
            this.failAllPending(new Error('JSON-RPC stdout buffer exceeds maximum size'))
            void this.dispose()
          }
        },
        {
          maxLineBytes: MAX_RPC_MESSAGE_BYTES,
          acceptLine: (line) => line.trimStart().startsWith('{')
        }
      )
      this.ndjsonFramer = framer
      this.child.stdout.setEncoding('utf8')
      this.child.stdout.on('data', (chunk: string) => {
        if (!this.closed) framer.feed(chunk)
      })
    }

    this.child.stderr.setEncoding('utf8')
    this.child.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-8192)
    })

    this.child.on('error', (err) => {
      this.failAllPending(
        new Error(tMain('rpc.spawnFailed', { command: options.command, error: err.message }))
      )
    })

    this.child.on('exit', (code, signal) => {
      this.closed = true
      this.writeQueue.length = 0
      this.queuedWriteBytes = 0
      this.waitingForDrain = false
      this.ndjsonFramer?.reset()
      this.contentLengthReader?.reset()
      const detail = this.stderrTail.trim()
      const msg = detail
        ? tMain('rpc.exitedWithDetail', {
            code: code ?? 'null',
            signal: signal ?? 'null',
            detail: detail.slice(-400)
          })
        : tMain('rpc.exited', { code: code ?? 'null', signal: signal ?? 'null' })
      this.failAllPending(new Error(msg))
      try {
        this.onExit?.({ code, signal, stderr: this.stderrTail })
      } catch {
        // ignore callback errors
      }
    })
  }

  public get isAlive(): boolean {
    return !this.closed && this.child.exitCode === null && !this.child.killed
  }

  public get stderr(): string {
    return this.stderrTail
  }

  public request<T = unknown>(
    method: string,
    params?: unknown,
    timeoutMs = 60_000
  ): Promise<T> {
    if (!this.isAlive) {
      return Promise.reject(new Error(tMain('rpc.sendClosed', { method })))
    }

    const id = this.nextId++
    const payload =
      params === undefined
        ? { jsonrpc: '2.0', id, method }
        : { jsonrpc: '2.0', id, method, params }

    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs === 0 ? undefined : setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(tMain('rpc.timeout', { method, timeoutMs })))
      }, timeoutMs)
      timer?.unref?.()

      this.pending.set(id, {
        method,
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      })

      try {
        this.writeJson(payload)
      } catch (err) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  }

  public notify(method: string, params?: unknown): void {
    if (!this.isAlive) return
    const payload =
      params === undefined ? { jsonrpc: '2.0', method } : { jsonrpc: '2.0', method, params }
    this.writeJson(payload)
  }

  public replyResult(id: JsonRpcId, result: unknown): void {
    if (!this.isAlive) return
    this.writeJson({ jsonrpc: '2.0', id, result })
  }

  public replyError(id: JsonRpcId, code: number, message: string): void {
    if (!this.isAlive) return
    this.writeJson({ jsonrpc: '2.0', id, error: { code, message } })
  }

  private killProcessTree(signal: NodeJS.Signals): void {
    const pid = this.child.pid
    if (process.platform !== 'win32' && typeof pid === 'number' && pid > 0) {
      try {
        process.kill(-pid, signal)
        return
      } catch {
        // Fallback to direct child signal if process group already exited
      }
    }
    try {
      this.child.kill(signal)
    } catch {
      // ignore
    }
  }

  public async dispose(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.writeQueue.length = 0
    this.queuedWriteBytes = 0
    this.waitingForDrain = false
    this.ndjsonFramer?.reset()
    this.contentLengthReader?.reset()
    this.failAllPending(new Error(tMain('rpc.sessionClosed')))

    try {
      this.child.stdin.end()
    } catch {
      // ignore
    }

    if (this.child.exitCode !== null) return

    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        this.killProcessTree('SIGKILL')
        resolve()
      }, 1500)
      killTimer.unref?.()

      this.child.once('exit', () => {
        clearTimeout(killTimer)
        resolve()
      })

      try {
        this.killProcessTree('SIGTERM')
      } catch {
        clearTimeout(killTimer)
        resolve()
      }
    })
  }

  private writeJson(obj: unknown): void {
    if (this.closed || this.child.stdin.destroyed || !this.child.stdin.writable) {
      throw new Error(tMain('rpc.sessionClosed'))
    }
    const json = JSON.stringify(obj)
    const line = this.framing === 'content-length'
      ? `Content-Length: ${Buffer.byteLength(json)}\r\n\r\n${json}`
      : `${json}\n`
    const bytes = Buffer.byteLength(line, 'utf8')

    if (this.waitingForDrain || this.writeQueue.length > 0) {
      if (this.queuedWriteBytes + bytes > MAX_QUEUED_WRITE_BYTES) {
        this.failAllPending(new Error('JSON-RPC stdin write queue exceeds maximum size'))
        void this.dispose()
        return
      }
      this.writeQueue.push({ payload: line, bytes })
      this.queuedWriteBytes += bytes
      return
    }

    if (!this.child.stdin.write(line, 'utf8')) {
      this.waitingForDrain = true
    }
  }

  private flushWriteQueue(): void {
    while (!this.closed && !this.waitingForDrain && this.writeQueue.length > 0) {
      const next = this.writeQueue.shift()!
      this.queuedWriteBytes -= next.bytes
      if (this.child.stdin.destroyed || !this.child.stdin.writable) {
        this.writeQueue.length = 0
        this.queuedWriteBytes = 0
        return
      }
      if (!this.child.stdin.write(next.payload, 'utf8')) {
        this.waitingForDrain = true
      }
    }
  }

  private dispatchRawJson(raw: string): void {
    if (this.closed) return
    const trimmed = raw.trim()
    if (!trimmed || !trimmed.startsWith('{')) return
    let msg: unknown
    try {
      msg = JSON.parse(trimmed)
    } catch {
      return
    }
    if (msg && typeof msg === 'object' && !Array.isArray(msg)) {
      this.dispatchMessage(msg as Record<string, unknown>)
    }
  }

  private dispatchMessage(msg: Record<string, unknown>): void {
    const hasId = msg.id !== undefined && msg.id !== null
    const hasMethod = typeof msg.method === 'string'

    if (hasId && !hasMethod) {
      // Response to our client->server request
      const id = msg.id as JsonRpcId
      const pending = this.pending.get(id)
      if (!pending) return
      this.pending.delete(id)
      clearTimeout(pending.timer)

      if (msg.error && typeof msg.error === 'object') {
        const err = msg.error as { code?: number; message?: string; data?: unknown }
        pending.reject(
          new JsonRpcError(err.code ?? -32000, err.message ?? `RPC error in ${pending.method}`, err.data)
        )
      } else {
        pending.resolve(msg.result)
      }
      return
    }

    if (hasId && hasMethod) {
      // Server->client request (e.g. approval request)
      const id = msg.id as JsonRpcId
      const method = msg.method as string
      if (!this.onRequest) {
        this.replyError(id, -32601, `Method not handled: ${method}`)
        return
      }
      void Promise.resolve(this.onRequest({ id, method, params: msg.params }))
        .then((result) => {
          this.replyResult(id, result)
        })
        .catch((err) => {
          this.replyError(id, -32000, err instanceof Error ? err.message : String(err))
        })
      return
    }

    if (!hasId && hasMethod) {
      // Server->client notification
      this.onNotification({
        method: msg.method as string,
        params: msg.params
      })
    }
  }

  private failAllPending(error: Error): void {
    for (const [id, call] of this.pending.entries()) {
      clearTimeout(call.timer)
      this.pending.delete(id)
      call.reject(error)
    }
  }
}
