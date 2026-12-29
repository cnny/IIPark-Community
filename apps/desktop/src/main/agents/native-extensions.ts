import { uiError } from '../ui-error.js'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { privateFile, readPrivate } from './orca-accounts/private-path.js'
import path from 'node:path'
import { promisify } from 'node:util'
import { agentExecutable, childEnvironment } from './agent-environment.js'
import { isCliBinaryReference } from '../../shared/agents.js'
import type { ExtensionItem, ExtensionList, ExtensionRequest } from '../../shared/native-extensions.js'
import type { SpacePaths } from '../spaces/manager.js'
import { getMainLocale } from '../i18n.js'
import { JsonRpcStdioClient } from './jsonrpc-stdio.js'

interface NativeContext {
  paths: Pick<SpacePaths, 'spaceKey' | 'codexHomeDir' | 'agyGeminiDir'>
  command: string
  extraEnv: Record<string, string>
  openOAuth: (url: string) => Promise<void>
}

const execute = promisify(execFile)
const message = (cn: string, en: string) => getMainLocale().startsWith('zh') ? cn : en
const invalid = () => uiError('args', new Error(message('请检查名称和参数。', 'Check the name and arguments.')))

const codexStores = ['-c', 'cli_auth_credentials_store="file"', '-c', 'mcp_oauth_credentials_store="file"']

const MAX_STDIO_EXTENSION_ARGS = 64
const MAX_STDIO_EXTENSION_ARG_CHARS = 4096

const INTERNAL_MCP_NAME_RE =
  /^(?:iipark|iipark[-_](?:browser|computer|workbench|memory|skill|board|subagent|office|turn))$/i

async function readAgyServers(dir: string): Promise<ExtensionItem[]> {
  const trimmed = readPrivate(path.join(dir, 'config', 'mcp_config.json'))?.trim()
  if (!trimmed) return []
  const config = JSON.parse(trimmed) as { mcpServers?: Record<string, { disabled?: boolean; command?: string }> }
  return Object.entries(config.mcpServers ?? {})
    .filter(([name]) => !INTERNAL_MCP_NAME_RE.test(name))
    .map(([name, server]) => ({
      name, enabled: !server.disabled, transport: server.command ? 'stdio' : 'http'
    }))
}

async function updateCodex(
  ctx: NativeContext, env: NodeJS.ProcessEnv, input: Exclude<ExtensionRequest, { action: 'list' }>
) {
  let finish!: (ok: boolean) => void
  const done = new Promise<boolean>(resolve => { finish = resolve })
  const client = new JsonRpcStdioClient({
    command: ctx.command,
    args: ['app-server', ...codexStores, '-c', `sqlite_home=${JSON.stringify(env.CODEX_HOME)}`],
    cwd: env.TMPDIR!,
    env,
    onNotification: ({ method, params }) => {
      if (method !== 'mcpServer/oauthLogin/completed') return
      const event = params as { name: string; success: boolean }
      if (event.name === input.name) finish(event.success)
    },
    onExit: () => finish(false)
  })
  let timer: NodeJS.Timeout | undefined
  try {
    await client.request('initialize', { clientInfo: { name: 'iipark', version: '0.1.0' } }, 15_000)
    client.notify('initialized')
    if (input.action === 'login') {
      const { authorizationUrl } = await client.request<{ authorizationUrl: string }>(
        'mcpServer/oauth/login', { name: input.name, timeoutSecs: 180 }
      )
      const url = new URL(authorizationUrl)
      if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) throw invalid()
      timer = setTimeout(() => finish(false), 180_000)
      await ctx.openOAuth(url.href)
      if (!await done) throw invalid()
    } else {
      const section = input.kind === 'mcp' ? 'mcp_servers' : 'plugins'
      const result = await client.request<{ status: string }>('config/value/write', {
        keyPath: section + '.' + JSON.stringify(input.name) + '.enabled',
        value: input.action === 'enable',
        mergeStrategy: 'replace'
      })
      if (result.status !== 'ok') throw invalid()
    }
  } finally {
    if (timer) clearTimeout(timer)
    await client.dispose()
  }
}

export async function manageExtensions(ctx: NativeContext, input: ExtensionRequest): Promise<ExtensionList> {
  const { paths } = ctx
  const codex = input.agent === 'codex'
  if (!['codex', 'antigravity'].includes(input.agent) || !['mcp', 'plugin'].includes(input.kind)) throw invalid()
  const mcp = input.kind === 'mcp'
  const home = codex ? paths.codexHomeDir : paths.agyGeminiDir
  // Validate the account before touching any path supplied by the space.
  const env = childEnvironment(ctx.extraEnv, input.agent)
  if ((codex ? env.CODEX_HOME : env.GEMINI_HOME) !== home) throw invalid()
  if (codex) privateFile(path.join(home, '.credentials.json'))
  const scope = createHash('sha256').update(JSON.stringify([paths.spaceKey, home])).digest('hex')
  if (input.action !== 'list' && input.scope !== scope) {
    throw uiError('accountChanged', new Error(message('账号或空间已切换，请刷新列表。', 'Account or space changed. Reload this list.')))
  }
  const cli = async (args: string[]) => {
    const argv = [...(codex ? codexStores : []), input.kind, ...args]
    const { stdout } = await execute(agentExecutable(ctx.command, env), argv, {
      cwd: env.TMPDIR, env, timeout: 90_000, maxBuffer: 8 * 1024 * 1024
    })
    return stdout
  }
  const list = async (): Promise<ExtensionItem[]> => {
    if (!codex && mcp) {
      // Recheck after mutations before the desktop reads the file itself.
      return readAgyServers(childEnvironment(env, 'antigravity').GEMINI_HOME)
    }
    const result = JSON.parse(await cli(['list', '--json']))
    if (mcp) {
      return result.map((server: {name: string; enabled: boolean; transport?: { type: string }; auth_status?: string}) => ({
        name: server.name, enabled: server.enabled !== false, transport: server.transport?.type === 'stdio' ? 'stdio' : 'http',
        auth: server.auth_status
      }))
    }
    const plugins: { name: string; pluginId?: string; enabled?: boolean; disabled?: boolean }[] =
      codex ? result.installed : result
    return plugins.map(plugin => ({
      name: codex ? plugin.pluginId! : plugin.name,
      enabled: plugin.enabled ?? !plugin.disabled
    })).filter(item => typeof item.name === 'string' && !!item.name)
  }

  if (input.action !== 'list') {
    const { action, name } = input
    if (!/^[\w][\w.-]*(?:@[\w.-]+)?$/.test(name) || (mcp && INTERNAL_MCP_NAME_RE.test(name))) throw invalid()
    const existing = (await list()).find(item => item.name === name)
    if (action === 'add') {
      if (existing) throw uiError('duplicateName', new Error(message('同名配置已存在。', 'This entry already exists.')))
      if (mcp) {
        const target = input.target?.trim()
        if (!target || target.startsWith('-')) throw invalid()
        if (input.transport === 'http') {
          if (!URL.canParse(target)) throw invalid()
          const url = new URL(target)
          if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw invalid()
          await cli(codex ? ['add', name, '--url', target] : ['add', '--type', 'http', name, target])
        } else if (input.transport === 'stdio') {
          if (!isCliBinaryReference(target)) throw invalid()
          const rawArgs = input.args ?? []
          if (
            !Array.isArray(rawArgs) ||
            rawArgs.length > MAX_STDIO_EXTENSION_ARGS ||
            rawArgs.some(arg => typeof arg !== 'string' || arg.length > MAX_STDIO_EXTENSION_ARG_CHARS || /[\0\r\n]/.test(arg))
          ) {
            throw invalid()
          }
          await cli(['add', name, '--', target, ...rawArgs])
        } else throw invalid()
      } else {
        await cli([codex ? 'add' : 'install', name])
      }
    } else {
      if (!existing) throw invalid()
      if (action === 'remove') await cli([mcp || codex ? 'remove' : 'uninstall', name])
      else if (action === 'enable' || action === 'disable') {
        if (codex) await updateCodex(ctx, env, input)
        else await cli([action, name])
      } else if (codex && mcp && existing.transport === 'http' && action === 'login') {
        await updateCodex(ctx, env, input)
      } else if (codex && mcp && action === 'logout') await cli(['logout', name])
      else throw invalid()
    }
  }
  return { scope, items: await list() }
}
