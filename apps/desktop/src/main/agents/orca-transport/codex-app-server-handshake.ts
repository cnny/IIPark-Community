// Orca 1.4.321 · src/main/codex/app-server/codex-app-server-handshake.ts · MIT (ORCA-LICENSE)
import type { OrcaCodexConnection } from './codex-app-server-connection.js'
export async function initializeCodexAppServerConnection(
  connection: OrcaCodexConnection,
  timeoutMs: number
): Promise<unknown> {
  const result = await connection.request(
    'initialize',
    {
      clientInfo: { name: 'iipark', title: 'IIPark', version: '0.0.0' },
      capabilities: {
        experimentalApi: true,
        requestAttestation: false,
        mcpServerOpenaiFormElicitation: false,
        // Lets a user thread in Full Access show an MCP server's form instead of Codex declining it.
        extensions: { 'openai/standard-form-input': {} }
      }
    },
    timeoutMs
  )
  connection.notify('initialized')
  await connection.useLocalLogin(timeoutMs)
  return result
}
