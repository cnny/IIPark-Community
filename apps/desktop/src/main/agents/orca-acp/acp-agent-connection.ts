import { uiError } from '../../ui-error.js'
import { isAbsolute } from 'node:path'
import { agentExecutable, childEnvironment } from '../agent-environment.js'
import type { prepareSkillLinks } from '../library-skills.js'
// Orca 1.4.321 · src/main/acp/process/acp-agent-connection.ts · MIT (ORCA-LICENSE)
// Adapted from Orca's acp/process/acp-agent-connection and process-host/spawn-resolution.
// The desktop process owns a direct stdio child. There is no external daemon or relay.
import { tmpdir } from 'node:os'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { AcpJsonRpcPeer, type AcpPeerHandlers } from './acp-json-rpc-peer.js'
import { AcpConnectionClosedError } from './acp-errors.js'
import { afterProviderOutputDrains, PROVIDER_EXIT_OUTPUT_DRAIN_MS } from './provider-exit-output-drain.js'

interface AcpLaunch {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  skillLinks?: ReturnType<typeof prepareSkillLinks>
  onNotification: AcpPeerHandlers['onNotification']
  onRequest?: AcpPeerHandlers['onRequest']
  onExit?: () => void
}

export class AcpAgentConnection {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly peer: AcpJsonRpcPeer
  private readonly exited: Promise<void>
  private closing = false
  private readonly quotaCwd?: string

  constructor(launch: AcpLaunch) {
    const { command, args, cwd, env, onRequest, onNotification, onExit } = launch
    const isolated = childEnvironment(env, undefined, true)
    // These overrides come only from the session's validated library, never from inherited env.
    const links = launch.skillLinks
    if (links?.provider === 'opencode') {
      isolated.OPENCODE_CONFIG_CONTENT = JSON.stringify({ skills: { paths: [links.dir] } })
    } else if (links?.provider === 'copilot') {
      isolated.COPILOT_SKILLS_DIRS = links.dir
    }
    // readAccountQuota also supplies the system temp placeholder in
    // session/new. Both requests must refer to the same private directory.
    if (cwd === tmpdir()) this.quotaCwd = isolated.TMPDIR
    if (!isAbsolute(cwd)) throw new Error('代理工作目录必须为绝对路径')
    if (isolated.GEMINI_HOME) {
      // agy accepts both spellings and gives CLI flags priority over the environment.
      for (const [i, arg] of args.entries()) {
        const match = /^--(gemini[-_]dir|app[-_]data[-_]dir)(?:=(.*))?$/.exec(arg)
        if (!match) continue
        const expected = match[1].startsWith('gemini') ? isolated.GEMINI_HOME : 'antigravity-cli'
        if ((match[2] ?? args[i + 1]) !== expected) throw uiError('agyPath', new Error('Antigravity 启动目录与当前账号不匹配'))
      }
    }
    const child = this.child = spawn(agentExecutable(command, isolated), args, {
      cwd: this.quotaCwd ?? cwd, env: isolated, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false,
      detached: process.platform !== 'win32'
    })
    let outputEndTimer: NodeJS.Timeout | undefined
    const peer = this.peer = new AcpJsonRpcPeer(child.stdout, child.stdin, {
      onNotification,
      onRequest,
      onOutputEnd: (_error, finish) => {
        outputEndTimer = setTimeout(finish, PROVIDER_EXIT_OUTPUT_DRAIN_MS)
        outputEndTimer.unref()
      },
      onClose: () => {
        if (!this.closing && child.pid && child.exitCode === null && child.signalCode === null) {
          void this.dispose()
        }
      }
    }, { closeOnInputEnd: false })
    // Never capture credentials, login links, or other private agent output from stderr.
    child.stderr.on('error', error => peer.close(error))
    child.stderr.resume()
    this.exited = new Promise(resolve => {
      let done = false
      const finish = (error: Error) => {
        if (done) return
        done = true
        clearTimeout(outputEndTimer)
        peer.close(error)
        resolve()
        onExit?.()
      }
      child.on('error', error => {
        if (!child.pid) finish(error)
        else peer.close(error)
      })
      child.once('exit', (code, signal) => {
        const error = new AcpConnectionClosedError(`${command} exited (${signal ?? code})`)
        if (this.closing || peer.closed) finish(error)
        else afterProviderOutputDrains(child.stdout, () => finish(error), child)
      })
    })
  }

  get isAlive(): boolean {
    return !this.peer.closed && !this.closing && this.child.exitCode === null && this.child.signalCode === null
  }

  request<T = unknown>(method: string, params?: unknown, timeoutMs = 60_000): Promise<T> {
    if (this.quotaCwd && method === 'session/new' && params && typeof params === 'object' &&
        'cwd' in params && params.cwd === tmpdir()) {
      params = { ...params, cwd: this.quotaCwd }
    }
    return this.peer.request(method, params, { timeoutMs: timeoutMs === 0 ? null : timeoutMs }) as Promise<T>
  }

  notify(method: string, params?: unknown): void {
    if (this.isAlive) void this.peer.notify(method, params).catch(error => this.peer.close(error))
  }

  private stop(signal: NodeJS.Signals): void {
    const child = this.child
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    try {
      if (process.platform === 'win32') child.kill(signal)
      else process.kill(-child.pid, signal)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    }
  }

  async dispose(): Promise<void> {
    if (this.closing) return this.exited
    this.closing = true
    this.peer.close()
    this.child.stdin.end()
    this.stop('SIGTERM')
    // Keep signal errors on the disposal promise. An exception in the timer
    // callback would terminate the host along with unrelated active sessions.
    let timer: NodeJS.Timeout | undefined
    const deadline = new Promise<boolean>(resolve => {
      timer = setTimeout(() => resolve(true), PROVIDER_EXIT_OUTPUT_DRAIN_MS)
      timer.unref()
    })
    try {
      if (await Promise.race([this.exited, deadline])) {
        this.stop('SIGKILL')
        await this.exited
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
