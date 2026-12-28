import { uiError } from '../../ui-error.js'
import { isAbsolute } from 'node:path'
import { agentExecutable, childEnvironment, localCodexLogin } from '../agent-environment.js'
// Orca 1.4.321 · src/main/codex/app-server/codex-app-server-connection.ts · MIT (ORCA-LICENSE)
// Direct local connection. The campus owns the child, without Orca's desktop daemon or relay.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createCodexRecordReader } from './codex-agent-message-delta-merging.js'
import { createCodexAppServerRecordDispatcher } from './codex-app-server-record-dispatch.js'
import { CodexAppServerTimeoutError } from './codex-app-server-request-error.js'
import type { CodexAppServerServerRequest } from './codex-app-server-connection-types.js'

export type JsonRpcServerRequest = CodexAppServerServerRequest
export type JsonRpcId = JsonRpcServerRequest['id']
export type JsonRpcNotification = Omit<JsonRpcServerRequest, 'id'>

interface Launch {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  onNotification: (notification: JsonRpcNotification) => void
  onRequest?: (request: JsonRpcServerRequest) => Promise<unknown>
  onExit?: (info: {code: number | null; signal: NodeJS.Signals | null; stderr: string}) => void
}

export class OrcaCodexConnection {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly dispatcher: ReturnType<typeof createCodexAppServerRecordDispatcher>
  private readonly exited: Promise<void>
  private nextRequestId = 1
  private terminalError?: Error
  private closing = false
  private readonly readLocalLogin: ReturnType<typeof localCodexLogin>

  constructor(launch: Launch) {
    const { command, args, cwd } = launch
    const env = childEnvironment(launch.env, 'codex', true)
    this.readLocalLogin = localCodexLogin(env)
    if (!env.HOME || !env.CODEX_HOME) throw uiError('codexHome', new Error('缺少园区独立账号目录'))
    if (!isAbsolute(cwd)) throw new Error('代理工作目录必须为绝对路径')
    const child = this.child = spawn(agentExecutable(command, env), args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
    let stderr = ''
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-2048) })
    const fail = (error: Error) => {
      this.terminalError ??= error
      this.dispatcher.failPending(this.terminalError)
      void this.dispose()
    }
    const respond = (payload: Record<string, unknown>) => {
      if (!this.isAlive) return
      try { this.sendLine(payload) } catch (error) { fail(error as Error) }
    }
    this.dispatcher = createCodexAppServerRecordDispatcher({
      handlers: {
        onNotification: (method, params) => launch.onNotification({ method, params }),
        onServerRequest: request => {
          if (request.method === 'account/chatgptAuthTokens/refresh' && this.readLocalLogin) {
            try {
              respond({ id: request.id, result: this.readLocalLogin() })
            } catch {
              respond({ id: request.id, error: { code: -32603, message: 'Local Codex sign-in unavailable' } })
            }
            return
          }
          if (!launch.onRequest) {
            respond({ id: request.id, error: { code: -32601, message: 'Unsupported request' } })
            return
          }
          void launch.onRequest(request).then(
            result => respond({ id: request.id, result: result ?? null }),
            () => respond({ id: request.id, error: { code: -32603, message: 'Request failed' } })
          )
        }
      },
      writeResponse: respond,
      onProtocolFailure: fail
    })
    this.exited = new Promise(resolve => {
      child.once('close', (code, signal) => {
        this.terminalError ??= new Error('Codex app-server exited (' + (code ?? signal) + ')')
        this.dispatcher.failPending(this.terminalError)
        resolve()
        launch.onExit?.({ code, signal, stderr })
      })
    })
    child.on('error', fail)
    child.stdin.on('error', fail)
    createCodexRecordReader({
      stdout: child.stdout,
      onRecord: parsed => {
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          this.dispatcher.dispatch(parsed as Record<string, unknown>)
        }
      },
      onRejected: rejected => {
        if (rejected.kind !== 'invalid-json') this.dispatcher.rejectOversized(rejected)
      },
      onFatal: fail
    })
  }

  get isAlive(): boolean {
    return !this.closing && !this.terminalError && this.child.stdin.writable
  }

  async useLocalLogin(timeoutMs: number): Promise<void> {
    if (this.readLocalLogin) {
      await this.request('account/login/start', { type: 'chatgptAuthTokens', ...this.readLocalLogin() }, timeoutMs)
    }
  }

  private sendLine(payload: Record<string, unknown>): void {
    this.child.stdin.write(JSON.stringify(payload) + '\n')
  }

  notify(method: string, params?: unknown): void {
    if (this.isAlive) this.sendLine({ method, params })
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = 30_000): Promise<T> {
    if (!this.isAlive) return Promise.reject(this.terminalError ?? new Error('Codex app-server closed'))
    const id = this.nextRequestId++
    return new Promise<T>((resolve, reject) => {
      const timer = !timeoutMs ? undefined : setTimeout(() => {
        this.dispatcher.timeOutPending(id)
        reject(new CodexAppServerTimeoutError('codex app-server ' + method + ' exceeded ' + timeoutMs + 'ms'))
      }, timeoutMs)
      this.dispatcher.addPending(id, { method, resolve: value => resolve(value as T), reject, timer })
      try {
        this.sendLine({ method, id, params })
      } catch (error) {
        this.dispatcher.deletePending(id)
        clearTimeout(timer)
        reject(error)
      }
    })
  }

  async dispose(): Promise<void> {
    if (this.closing) return this.exited
    this.closing = true
    this.dispatcher.failPending(new Error('Codex app-server connection closed'))
    this.child.stdin.end()
    const stop = (signal: NodeJS.Signals) => {
      if (!this.child.pid || this.child.exitCode !== null || this.child.signalCode !== null) return
      try {
        if (process.platform === 'win32') this.child.kill(signal)
        else process.kill(-this.child.pid, signal)
      } catch { /* child already exited */ }
    }
    const soft = setTimeout(() => stop('SIGTERM'), 400)
    const hard = setTimeout(() => stop('SIGKILL'), 2000)
    await this.exited
    clearTimeout(soft)
    clearTimeout(hard)
  }
}
