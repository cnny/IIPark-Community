import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { agentExecutable, childEnvironment } from './agent-environment.js'
export { cliAccountEnv } from './agent-environment.js'
import type { CliAccountProvider } from '../../shared/agents.js'
import { ACP_ARGS } from './external-agents.js'
import { readCopilot } from './external-quota.js'
import { AcpAgentConnection } from './orca-acp/acp-agent-connection.js'
import { asString, isRecord } from './quota.js'

const exec = promisify(execFile)
const timeout = 20_000

interface CliIdentity {
  id?: string | null
  email?: string | null
  name?: string | null
  organizationId?: string | null
}

// Only the CLI can confirm that it can read the staged login. A zero exit
// status, a provider name or a previously signed-in default is insufficient.
export async function probeCliAccount(
  provider: CliAccountProvider, command: string, extraEnv: Record<string, string>
): Promise<CliIdentity | null> {
  const env = childEnvironment(extraEnv, provider)
  const cwd = env.HOME
  const json = async (args: string[]): Promise<unknown> => {
    const { stdout } = await exec(agentExecutable(command, env), args, { env, cwd, timeout, windowsHide: true })
    return JSON.parse(stdout)
  }
  try {
    switch (provider) {
      case 'claude': {
        const status = await json(['--cli', 'auth', 'status', '--json'])
        if (!isRecord(status) || status.loggedIn !== true) return null
        const email = asString(status.email)
        return email ? { id: email.toLowerCase(), email, organizationId: asString(status.orgId) } : null
      }
      case 'qoder': {
        const status = await json(['status', '-o', 'json'])
        return isRecord(status) && status.logged_in === true ? { email: asString(status.email) } : null
      }
      case 'cursor': {
        env.CURSOR_AGENT_DISABLE_DEBUG_LOG = '1'
        const status = await json(['--disable-auto-update', 'status', '--format', 'json'])
        if (!isRecord(status) || status.isAuthenticated !== true) return null
        const user = isRecord(status.userInfo) ? status.userInfo : {}
        return { id: asString(user.userId), email: asString(user.email) }
      }
      case 'copilot': {
        const status = await readCopilot(command, env, 'auth.getStatus')
        if (!isRecord(status) || status.isAuthenticated !== true) return null
        const login = asString(status.login)
        return { id: login, name: login }
      }
      case 'opencode': {
        const providers = await json(['auth', 'list', '--format', 'json', '--standalone'])
        const connected = Array.isArray(providers) && providers.find(row => isRecord(row) &&
          Array.isArray(row.connections) && row.connections.some(c => isRecord(c) && c.type !== 'env'))
        return connected ? { name: asString(connected.id) } : null
      }
      case 'kiro':
      case 'workbuddy':
      case 'kimi':
      case 'hermes': {
        const client = new AcpAgentConnection({
          command, args: ACP_ARGS[provider], env, cwd, onNotification: () => {}
        })
        try {
          const init = await client.request<{
            authMethods?: { id: string }[]
            agentCapabilities?: { auth?: { status?: object }; sessionCapabilities?: { delete?: object } }
          }>(
            'initialize', { protocolVersion: 1, clientCapabilities: {} }, timeout)
          if (provider === 'kimi') {
            await client.request('authenticate', { methodId: 'login' }, timeout)
            return {}
          }
          if (provider === 'hermes') {
            const backend = init.authMethods?.[0]?.id
            return backend ? { name: backend } : null
          }
          if (init.agentCapabilities?.auth?.status) {
            const auth = await client.request<{ state: string }>('auth/status', {}, timeout)
            if (auth.state === 'unauthenticated') return null
          }
          if (provider === 'workbuddy') {
            const result = await client.request<{ userInfo?: Record<string, unknown> }>('_codebuddy.ai/getUserInfo', {}, timeout)
            const user = result.userInfo
            if (user?.userId) return { id: String(user.userId), name: asString(user.userNickname) || asString(user.userName) }
          }
          // An API key need not have a browser user profile. Kiro answers
          // initialize even when signed out. Confirm ACP accepts a session,
          // without sending a prompt or claiming a verified user identity.
          const session = await client.request<{ sessionId?: string }>('session/new', { cwd, mcpServers: [] }, timeout)
          if (!session.sessionId) return null
          if (init.agentCapabilities?.sessionCapabilities?.delete) {
            await client.request('session/delete', { sessionId: session.sessionId }, timeout).catch(() => {})
          }
          return {}
        } finally {
          await client.dispose()
        }
      }
    }
  } catch {
    // Never forward command output, authentication URLs or credentials to the renderer.
    return null
  }
}
