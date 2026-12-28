import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { agentExecutable, childEnvironment, isLocalAccount } from './agent-environment.js'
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
// For native status checks, null means signed out and undefined means inconclusive.
export async function probeCliAccount(
  provider: CliAccountProvider, command: string, extraEnv: Record<string, string>
): Promise<CliIdentity | null | undefined> {
  const env = childEnvironment(extraEnv, provider)
  const cwd = env.HOME
  const json = async (args: string[], loginField?: string): Promise<unknown> => {
    try {
      const { stdout } = await exec(agentExecutable(command, env), args, { env, cwd, timeout, windowsHide: true })
      return JSON.parse(stdout)
    } catch (error) {
      // Some status commands exit nonzero when signed out. Only trust an
      // explicit negative flag in that case, never a partial positive result.
      const { code, stdout } = error as { code?: unknown; stdout?: unknown }
      if (loginField && typeof code === 'number' && typeof stdout === 'string') {
        const status: unknown = JSON.parse(stdout)
        if (isRecord(status) && status[loginField] === false) return status
      }
      throw error
    }
  }
  try {
    // A local Kiro login can be checked without opening an ACP session. A
    // staged API key still needs the normal session check below.
    if (provider === 'kiro' && isLocalAccount(env)) {
      const status = await json(['whoami', '--format', 'json'])
      const email = isRecord(status) && asString(status.email)
      return email ? { email } : undefined
    }
    switch (provider) {
      case 'claude': {
        const status = await json(['--cli', 'auth', 'status', '--json'], 'loggedIn')
        if (!isRecord(status) || typeof status.loggedIn !== 'boolean') return undefined
        if (!status.loggedIn) return null
        const email = asString(status.email)
        if (!email) return isLocalAccount(env) ? {} : undefined
        return { id: email.toLowerCase(), email, organizationId: asString(status.orgId) }
      }
      case 'qoder': {
        const status = await json(['status', '-o', 'json'], 'logged_in')
        if (!isRecord(status) || typeof status.logged_in !== 'boolean') return undefined
        return status.logged_in ? { email: asString(status.email) } : null
      }
      case 'cursor': {
        env.CURSOR_AGENT_DISABLE_DEBUG_LOG = '1'
        const status = await json(['--disable-auto-update', 'status', '--format', 'json'], 'isAuthenticated')
        if (!isRecord(status) || typeof status.isAuthenticated !== 'boolean') return undefined
        if (!status.isAuthenticated) return null
        const user = isRecord(status.userInfo) ? status.userInfo : {}
        return { id: asString(user.userId), email: asString(user.email) }
      }
      case 'copilot': {
        const status = await readCopilot(command, env, 'auth.getStatus')
        if (!isRecord(status) || typeof status.isAuthenticated !== 'boolean') return undefined
        if (!status.isAuthenticated) return null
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
            const backend = env.HERMES_INFERENCE_PROVIDER
            return backend && init.authMethods?.some(method => method.id === backend) ? { name: backend } : null
          }
          if (init.agentCapabilities?.auth?.status) {
            const auth = await client.request<{ state: string }>('auth/status', {}, timeout)
            if (auth.state === 'unauthenticated') return null
          }
          // CodeBuddy's API-key user ID and name include the key's last eight
          // characters. Never request that profile or persist it as an identity.
          // Both CLIs can start a local session without validating the key online.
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
    return undefined
  }
}
