import { isCustomAgentKind, type BuiltinAgentKind } from '@iipark/protocol'
import type { AgentKind, DedicatedProvider, AppSettings } from '../../shared/types.js'
import { usesProviderKey } from '../../shared/agents.js'

import { ACP_ARGS } from './orca-acp/acp-launch.js'
export { ACP_ARGS }

export function acpArguments(kind: Exclude<AgentKind, 'codex'>, settings?: AppSettings): string[] {
  if (!isCustomAgentKind(kind)) return [...ACP_ARGS[kind]]
  const agent = settings?.customAcpAgents?.[kind]
  if (!agent) throw new Error(`Missing ACP configuration: ${kind}`)
  return [...agent.args]
}

export const EXTERNAL_PROVIDERS = {
  claude: {
    vendor: 'Anthropic',
    docsUrl: 'https://github.com/agentclientprotocol/claude-agent-acp',
    install: 'npm install -g @agentclientprotocol/claude-agent-acp',
    description: ['通过 Claude Agent ACP 连接 Claude Code，需 Node.js 22 或更高版本。', 'Connect to Claude Code via Claude Agent ACP. Requires Node.js 22 or later.'],
    hint: ['打开授权链接并将 Claude 返回的授权码粘贴到园区。', 'Open the authorization link and paste the code that Claude returns into IIPark.']
  },
  hermes: {
    vendor: 'Nous Research',
    docsUrl: 'https://github.com/NousResearch/hermes-agent',
    install: 'curl -fsSL https://raw.githubusercontent.com/NousResearch/hermes-agent/main/scripts/install.sh | bash',
    description: ['通过 Hermes Agent 使用园区独立授权的 OpenAI Codex 账号。', 'Use Hermes Agent with an OpenAI Codex account authorized separately for IIPark.'],
    hint: ['打开授权链接并输入设备码，完成 Hermes 登录。', 'Open the authorization link and enter the device code to sign in to Hermes.']
  },
  workbuddy: {
    vendor: 'Tencent',
    docsUrl: 'https://www.workbuddy.ai/docs/cli/README',
    install: 'npm install -g @tencent-ai/codebuddy-code',
    description: ['通过腾讯 CodeBuddy Code 命令行工具连接 WorkBuddy Code。', 'Connect to WorkBuddy Code through Tencent’s CodeBuddy Code CLI.'],
    hint: ['在园区输入 CodeBuddy API Key。', 'Enter your CodeBuddy API key in IIPark.']
  },
  qoder: {
    vendor: 'Qoder',
    docsUrl: 'https://docs.qoder.com/cli/acp',
    install: 'npm install -g @qoder-ai/qodercli',
    description: ['使用在园区登录的 Qoder 账号和模型。', 'Use the Qoder account and models you sign in to through IIPark.'],
    hint: ['在园区输入 Qoder 个人访问令牌。', 'Enter your Qoder personal access token in IIPark.']
  },
  cursor: {
    vendor: 'Anysphere',
    docsUrl: 'https://cursor.com/blog/cli',
    install: 'curl -fsSL https://cursor.com/install | bash',
    description: ['通过 Cursor Agent CLI 使用在园区登录的账号和模型。', 'Use Cursor Agent CLI with the account you sign in to through IIPark.'],
    hint: ['在浏览器中完成 Cursor 登录。', 'Sign in to Cursor in your browser.']
  },
  opencode: {
    vendor: 'Anomaly',
    docsUrl: 'https://opencode.ai/docs/cli/acp/',
    install: 'npm install -g @opencode/cli',
    description: ['使用 OpenCode 2 已连接的服务商和模型。', 'Use models from providers connected to OpenCode 2.'],
    hint: ['选择模型服务商并完成授权。', 'Choose a provider and sign in.']
  },
  copilot: {
    vendor: 'GitHub',
    docsUrl: 'https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server',
    install: 'npm install -g @github/copilot',
    description: ['使用 GitHub Copilot CLI 和账号可用的模型。', 'Use the models available to your account in GitHub Copilot CLI.'],
    hint: ['在园区输入带有 Copilot Requests 权限的 GitHub 细粒度令牌。', 'Enter a fine-grained GitHub token with Copilot Requests permission.']
  },
  kimi: {
    vendor: 'Moonshot AI',
    docsUrl: 'https://www.kimi.com/code/docs/kimi-code-cli/reference/kimi-acp',
    install: 'curl -fsSL https://code.kimi.com/kimi-code/install.sh | bash',
    description: ['通过 Kimi Code CLI 使用园区独立登录的账号、模型和工具。', 'Use Kimi Code CLI with your separate IIPark sign-in.'],
    hint: ['在浏览器中选择 Kimi 账号并授权，完成后自动保存到园区。', 'Choose a Kimi account in the browser. IIPark saves it after authorization.']
  },
  kiro: {
    vendor: 'AWS',
    docsUrl: 'https://kiro.dev/docs/cli/acp/',
    install: 'curl -fsSL https://cli.kiro.dev/install | bash',
    description: ['连接 Kiro CLI，使用当前账号已授权的模型。', 'Connect to Kiro CLI using the models authorized for your account.'],
    hint: ['在园区输入 Kiro API Key。', 'Enter your Kiro API key in IIPark.']
  }
} satisfies Record<Exclude<BuiltinAgentKind, DedicatedProvider>, {
  vendor: string
  docsUrl: string
  install: string
  description: [string, string]
  hint: [string, string]
}>

export const CLI_LOGIN_ARGS = {
  codex: ['login'],
  antigravity: [],
  claude: ['--cli', 'auth', 'login'],
  hermes: ['auth', 'add', 'openai-codex', '--type', 'oauth', '--no-browser'],
  workbuddy: [],
  qoder: ['login'],
  cursor: ['--disable-auto-update', 'login'],
  opencode: ['auth', 'login', '--standalone'],
  copilot: ['login', '--device-code'],
  kimi: ['login'],
  kiro: ['login', '--use-device-flow']
} satisfies Record<BuiltinAgentKind, string[]>

export function cliLoginCommand(kind: AgentKind, binary: string): string {
  return isCustomAgentKind(kind) || usesProviderKey(kind) ? '' : [binary, ...CLI_LOGIN_ARGS[kind]].join(' ')
}
