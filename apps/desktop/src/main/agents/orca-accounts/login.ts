import { agentExecutable, childEnvironment } from '../agent-environment.js'
import { uiError } from '../../ui-error.js'
// Host-only adaptation of Orca 1.4.321's codex-login-session, claude-pasted-code-login,
// antigravity-chat-sign-in, agy-isolation-capability, and cli/accounts/data-account-commands.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { lstat, mkdir, mkdtemp, open, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { agentName } from '@iipark/protocol'
import type { AgentProvider, ProviderAccountsSnapshot } from '../../../shared/types.js'
import { CLI_LOGIN_ARGS } from '../external-agents.js'
import { usesProviderKey } from '../../../shared/agents.js'
import { agyLoginAnswer, DEVICE_AUTH_TIMEOUT_MS, isUnsupportedAgyLoginCommand, readLoginPrompt } from './sign-in-prompts.js'

export interface LoginOptions {
  loginProvider?: string
  loginMethod?: string
}
export const AGY_APP_DIR = 'antigravity-cli'
type LoginStatus = NonNullable<ProviderAccountsSnapshot['pendingLogin']>

function loginArgs(provider: AgentProvider, env: Record<string, string>, options: LoginOptions): string[] {
  switch (provider) {
    case 'codex': return ['-c', 'cli_auth_credentials_store="file"', 'login', '--device-auth']
    case 'claude': return ['--cli', 'auth', 'login', '--claudeai']
    case 'antigravity': return ['--gemini_dir', env.GEMINI_HOME!, '--app_data_dir', AGY_APP_DIR, 'login', '--no-browser']
    case 'opencode': {
      const integration = options.loginProvider?.trim()
      // The CLI cannot show its method or deployment picker over pipes.
      const method = options.loginMethod?.trim() || (integration === 'openai' ? 'chatgpt-headless' :
        integration === 'github-copilot' ? 'device' : undefined)
      if (!integration || integration.startsWith('-') || method?.startsWith('-')) {
        throw new Error('请输入有效的 OpenCode 集成 ID 和登录方式。')
      }
      const answer = integration === 'github-copilot' && method === 'device'
        ? ['--answer', 'deploymentType=github.com'] : []
      return ['auth', 'login', integration, ...(method ? ['--method', method] : []), ...answer, '--standalone']
    }
    default: return CLI_LOGIN_ARGS[provider]
  }
}

async function probe(program: string, args: string[], env: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { env, cwd: env.HOME, windowsHide: true, timeout: 10_000, killSignal: 'SIGKILL' })
    let output = ''
    const capture = (part: Buffer) => { output = (output + part).slice(-65_536) }
    child.stdout.on('data', capture)
    child.stderr.on('data', capture)
    child.stdin.on('error', () => {})
    child.stdin.end()
    child.once('error', () => reject(uiError('accountLaunch', new Error('无法启动代理，请检查安装路径。'))))
    child.once('close', code => code === 0 ? resolve(output.trim()) :
      reject(uiError('accountUpgrade', new Error('此版本不支持独立账号目录，请先升级代理。'))))
  })
}

// Orca checks the binary itself. A wrapper may ignore the isolation flags while
// forwarding --help, so require ACP to actually initialize an empty private directory.
export async function checkIsolation(provider: AgentProvider, program: string, env: Record<string, string>) {
  env = childEnvironment(env, provider)
  program = agentExecutable(program, env)
  if (provider === 'opencode') {
    if (!/--standalone\b/.test(await probe(program, ['auth', 'login', '--help'], env))) {
      throw uiError('openCodeStandalone', new Error('独立账号需要支持 --standalone 登录的 OpenCode 2。'))
    }
  }
  if (provider !== 'antigravity') return
  const file = await open(program, 'r')
  try {
    const bytes = Buffer.alloc(4)
    await file.read(bytes, 0, bytes.length, 0)
    const magic = bytes.toString('hex')
    const native = process.platform === 'win32' ? magic.startsWith('4d5a') :
      process.platform === 'darwin' ? ['cffaedfe', 'cafebabe', 'cafebabf'].includes(magic) : magic === '7f454c46'
    if (!native) throw uiError('agyDirect', new Error('Antigravity 账号隔离需要直接使用 agy 可执行文件。'))
  } finally {
    await file.close()
  }
  const dir = await mkdtemp(join(env.HOME!, 'probe-'))
  try {
    const app = 'probe-app-data'
    const version = await probe(program, ['--gemini_dir', dir, '--app_data_dir', app, '--version'], env)
    const match = /^(?:agy +)?v?(\d+)\.(\d+)\.(\d+)(?:[-+][\w.-]+)?$/i.exec(version)
    if (!match || +match[1]! < 1 || (+match[1]! === 1 && (+match[2]! < 5 || (+match[2]! === 5 && +match[3]! < 16)))) {
      throw uiError('agyVersion', new Error('独立账号需要 agy 1.5.16 或更高版本。'))
    }
    const startup = join(dir, 'startup')
    await mkdir(startup, { mode: 0o700 })
    const acp = ['acp', '--gemini-dir', startup, '--app-data-dir', app]
    const help = await probe(program, [...acp, '--help'], env)
    const unsupported = uiError('agyVerify', new Error('当前 agy 无法确认账号隔离，请升级后重试。'))
    if (!/^\s*--gemini-dir(?:\s|=|$)/m.test(help) || !/^\s*--app-data-dir(?:\s|=|$)/m.test(help)) throw unsupported
    await probe(program, acp, env)
    const path = join(startup, app)
    if (!(await lstat(path).catch(() => null))?.isDirectory() || !(await readdir(path)).length) throw unsupported
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
}

export class AccountLogin {
  private child?: ChildProcessWithoutNullStreams
  private closed: Promise<void> = Promise.resolve()
  private cancelled = false
  private timer?: NodeJS.Timeout
  private answered = false

  constructor(
    readonly provider: AgentProvider, readonly program: string, readonly env: Record<string, string>,
    readonly status: LoginStatus, readonly options: LoginOptions,
    readonly displayName: string | null, private changed: (autoFinish?: boolean) => void
  ) { this.env = Object.freeze(childEnvironment(env, provider)) }

  start() {
    this.timer = setTimeout(() => this.fail('登录已过期，请重新授权。'),
      this.provider === 'codex' || this.provider === 'hermes' ? DEVICE_AUTH_TIMEOUT_MS : 600_000)
    this.timer.unref()
    if (usesProviderKey(this.provider)) {
      this.status.acceptsInput = true
      return
    }
    this.launch(loginArgs(this.provider, this.env, this.options))
  }

  private launch(args: string[]) {
    const env: Record<string, string> = { ...childEnvironment(this.env, this.provider), NO_COLOR: '1', BROWSER: process.platform === 'win32' ? '' : '/usr/bin/false' }
    // Cursor's debug logger creates a latest.log symlink inside the private
    // staging directory. Both login and its status check must keep it link-free.
    if (this.provider === 'cursor') env.CURSOR_AGENT_DISABLE_DEBUG_LOG = '1'
    const child = spawn(agentExecutable(this.program, env), args, { cwd: env.HOME, env, windowsHide: true,
      detached: process.platform !== 'win32', stdio: 'pipe' })
    this.child = child
    this.closed = new Promise(resolve => child.once('close', () => resolve()))
    child.stdin.on('error', () => {})
    let tail = ''
    // Keep the two streams separate. A chunk boundary is not an end-of-URL marker.
    for (const stream of [child.stdout, child.stderr]) {
      let text = ''
      stream.setEncoding('utf8')
      stream.on('data', (chunk: string) => {
        if (this.cancelled || this.status.error || this.answered) return
        text = (text + chunk).slice(-32_768)
        tail = (tail + chunk).slice(-16_384)
        const prompt = readLoginPrompt(this.provider, text)
        if (!prompt || (this.status.authUrl && this.status.authUrl === prompt.authUrl && this.status.userCode === prompt.userCode)) return
        if (this.status.authUrl && this.status.authUrl !== prompt.authUrl) {
          this.fail('代理发出了多个登录请求，请重新授权。')
          return
        }
        Object.assign(this.status, prompt)
        this.changed()
      })
    }
    child.once('error', () => this.fail('无法启动登录进程，请检查代理安装路径。'))
    child.once('close', code => {
      if (this.cancelled || this.status.error) return
      if (code !== 0 && this.provider === 'antigravity' && args[0] !== 'acp' &&
        !this.status.authUrl && isUnsupportedAgyLoginCommand(tail)) {
        try {
          this.launch(['acp', '--gemini-dir', this.env.GEMINI_HOME!, '--app-data-dir', AGY_APP_DIR, '--login'])
        } catch {
          this.fail('无法建立隔离登录环境，请重新授权。')
        }
        return
      }
      clearTimeout(this.timer)
      if (code !== 0) {
        this.fail(`${agentName(this.provider)} 登录未完成，请重新授权。`)
        return
      }
      this.status.ready = true
      this.status.acceptsInput = false
      // A pasted code already has a finishLogin call waiting for this child to close.
      this.changed(!this.answered)
    })
  }

  private fail(error: string) {
    if (this.cancelled || this.status.error) return
    this.status.error = error
    this.status.acceptsInput = false
    this.status.authUrl = this.status.userCode = undefined
    clearTimeout(this.timer)
    this.stopProcess()
    this.changed()
  }

  async answer(raw: string) {
    const answer = this.provider === 'antigravity' ? agyLoginAnswer(raw) : raw.trim()
    if (!answer || answer.length > 16384 || /[\s\x00-\x1f\x7f]/.test(answer)) throw new Error('请输入有效的授权码。')
    if (usesProviderKey(this.provider)) {
      if (!this.status.acceptsInput || this.status.error || this.cancelled) throw new Error('请重新发起授权。')
      if (this.provider === 'copilot' && !answer.startsWith('github_pat_')) throw new Error('请使用具备 Copilot Requests 权限的 GitHub 细粒度令牌。')
      this.status.acceptsInput = false
      this.status.ready = true
      clearTimeout(this.timer)
      return
    }
    if (!this.status.acceptsInput || !this.child?.stdin.writable || this.answered) throw new Error('当前登录无需输入验证码。')
    this.status.acceptsInput = false
    this.answered = true
    this.child.stdin.end(answer + '\n')
    await this.closed
  }

  private stopProcess() {
    const child = this.child
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
    try {
      if (process.platform === 'win32') child.kill('SIGKILL')
      else process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }

  async cancel() {
    this.cancelled = true
    clearTimeout(this.timer)
    this.stopProcess()
    await this.closed
  }
}
