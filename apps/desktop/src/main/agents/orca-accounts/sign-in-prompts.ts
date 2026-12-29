// Adapted from Orca 1.4.321 (MIT), codex-accounts/login, claude-accounts/sign-in,
// and antigravity/antigravity-sign-in-url. URLs and codes come only from the login process.
import { stripVTControlCharacters as stripAnsiEscapeSequences } from 'node:util'
import type { AgentProvider } from '../../../shared/types.js'

const CODEX_AUTH_HOST = 'auth.openai.com'

export function isCodexLoginAuthUrl(authUrl: string): boolean {
  try {
    const url = new URL(authUrl)
    return url.protocol === 'https:' && url.hostname === CODEX_AUTH_HOST && !url.username && !url.password
  } catch {
    return false
  }
}
const CODE_MARKER = 'one-time code'
// Match Codex's 15-minute device-code validity window.
export const DEVICE_AUTH_TIMEOUT_MS = 900_000

/** Wait for a complete OpenAI device link and a code following its marker. */
export function parseCodexDeviceAuthPrompt(
  output: string
): { url: string; userCode: string } | null {
  const plain = stripAnsiEscapeSequences(output)
  const markerIndex = plain.toLowerCase().indexOf(CODE_MARKER)
  if (markerIndex === -1) {
    return null
  }
  const url = [...plain.slice(0, markerIndex).matchAll(/https:\/\/\S+/g)]
    .map((match) => match[0])
    .find(isCodexLoginAuthUrl)
  const afterMarkerLine = plain.slice(markerIndex).replace(/^[^\n]*\n/, '')
  // Trailing whitespace proves the streamed code is complete.
  const code = /^\s*([A-Z0-9]{4,}(?:-[A-Z0-9]{4,})+)\s/.exec(afterMarkerLine)
  if (!url || !code || afterMarkerLine === plain.slice(markerIndex)) {
    return null
  }
  return { url: new URL(url).toString(), userCode: code[1] }
}
const CLAUDE_AUTHORIZE_HOSTS = new Set(['claude.com', 'claude.ai'])
const LOCAL_CALLBACK_HOSTS = new Set(['localhost', '127.0.0.1'])
export function isClaudeLocalSignInLink(signInLink: string): boolean {
  try {
    const url = new URL(signInLink)
    const redirect = new URL(url.searchParams.get('redirect_uri') ?? '')
    return (
      url.protocol === 'https:' &&
      CLAUDE_AUTHORIZE_HOSTS.has(url.hostname) &&
      redirect.protocol === 'http:' &&
      LOCAL_CALLBACK_HOSTS.has(redirect.hostname)
    )
  } catch {
    return false
  }
}
// Claude 2.1.330+ shortens the full /cai/ link to /oauth/authorize without code or redirect_uri.
const CLAUDE_AUTHORIZE_PATHS = new Set(['/cai/oauth/authorize', '/oauth/authorize'])
export function parseClaudePastedCodeSignInLink(output: string): string | null {
  const plain = stripAnsiEscapeSequences(output)
  // Require trailing whitespace to avoid publishing a link truncated between chunks.
  for (const match of plain.matchAll(/(https:\/\/\S+)\s/g)) {
    try {
      const url = new URL(match[1])
      if (
        !url.username && !url.password &&
        CLAUDE_AUTHORIZE_HOSTS.has(url.hostname) &&
        CLAUDE_AUTHORIZE_PATHS.has(url.pathname) &&
        !isClaudeLocalSignInLink(url.toString())
      ) {
        return url.toString()
      }
    } catch {
      // Not a link; keep scanning.
    }
  }
  return null
}
// `agy login --no-browser` (and `agy acp --login` on an older agy) prints Google's sign-in link on
// its own line, then reads the code (or the address of the page Google lands on) from stdin. Only
// Google's own link back to agy's callback page is shown or opened, and only one line is ever
// written back.

const MAX_CHARS = 16_384
const AGY_LOGIN_REDIRECT = 'https://antigravity.google/oauth-callback'
const AUTH_PATHS = new Set(['/o/oauth2/auth', '/o/oauth2/v2/auth'])

/** The sign-in link on one line of agy's output, or null for any other line. */
export function agyLoginLink(line: string): string | null {
  const link = line.trim()
  if (link.length > MAX_CHARS || /\s/.test(link) || !URL.canParse(link)) {
    return null
  }
  const url = new URL(link)
  const one = (name: string): string =>
    url.searchParams.getAll(name).length === 1 ? (url.searchParams.get(name) ?? '') : ''
  const valid =
    url.origin === 'https://accounts.google.com' &&
    AUTH_PATHS.has(url.pathname) &&
    !url.username &&
    !url.password &&
    !url.hash &&
    one('response_type') === 'code' &&
    one('redirect_uri') === AGY_LOGIN_REDIRECT &&
    /^\S{1,512}$/.test(one('state'))
  return valid ? link : null
}

/** What may be written to agy as the one line it reads: a code, or the callback page's address. */
export function agyLoginAnswer(pasted: string): string | null {
  const answer = pasted.trim()
  // One line only: agy reads up to the first newline.
  if (
    !answer ||
    answer.length > MAX_CHARS ||
    [...answer].some((char) => char < ' ' || char === '\x7f')
  ) {
    return null
  }
  if (!URL.canParse(answer)) {
    // A bare code has no spaces.
    return /\s/.test(answer) ? null : answer
  }
  const url = new URL(answer)
  return `${url.origin}${url.pathname}` === AGY_LOGIN_REDIRECT && url.searchParams.get('code')
    ? answer
    : null
}
/** Whether agy rejected `agy login --no-browser` as syntax it predates. */
export const isUnsupportedAgyLoginCommand = (output: string): boolean =>
  /(?:unknown command|unexpected argument) "login"|(?:unknown flag|flag provided but not defined): --?no-browser(?![\w-])/i.test(
    output
  )

export interface LoginPrompt {
  authUrl: string
  userCode?: string
  acceptsInput?: boolean
}

const PROVIDER_AUTH_HOSTS: Partial<Record<AgentProvider, ReadonlySet<string>>> = {
  cursor: new Set(['cursor.com', 'www.cursor.com', 'authenticator.cursor.sh']),
  kimi: new Set(['kimi.com', 'www.kimi.com', 'auth.kimi.com', 'auth.kimi.ai']),
  copilot: new Set(['github.com']),
  opencode: new Set([
    'opencode.ai',
    'auth.opencode.ai',
    'app.opencode.ai',
    'auth.openai.com',
    'github.com',
    'claude.ai',
    'claude.com',
    'accounts.google.com',
    'openrouter.ai'
  ]),
  qoder: new Set(['qoder.com', 'www.qoder.com', 'auth.qoder.com', 'passport.qoder.com', 'login.qoder.com']),
  workbuddy: new Set(['workbuddy.ai', 'www.workbuddy.ai', 'auth.workbuddy.ai', 'codebuddy.ai', 'www.codebuddy.ai']),
  kiro: new Set(['kiro.dev', 'auth.kiro.dev', 'app.kiro.dev', 'view.awsapps.com'])
}

const KIRO_AWS_SSO_HOST_RE = /^(?:device\.sso\.[a-z0-9-]+\.amazonaws\.com|oidc\.[a-z0-9-]+\.amazonaws\.com|[a-z0-9-]+\.awsapps\.com)$/

function isAllowedProviderAuthHost(provider: AgentProvider, hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (PROVIDER_AUTH_HOSTS[provider]?.has(host)) return true
  if (provider === 'kiro' && KIRO_AWS_SSO_HOST_RE.test(host)) return true
  return false
}

export function readLoginPrompt(provider: AgentProvider, output: string): LoginPrompt | null {
  if (provider === 'codex') {
    const prompt = parseCodexDeviceAuthPrompt(output)
    return prompt ? { authUrl: prompt.url, userCode: prompt.userCode } : null
  }
  if (provider === 'hermes') {
    const plain = stripAnsiEscapeSequences(output)
    const authUrl = [...plain.matchAll(/(https:\/\/\S+)\s/g)].map(m => m[1]!).find(isCodexLoginAuthUrl)
    const userCode = plain.match(/Enter this code:\s*([A-Z0-9]+(?:-[A-Z0-9]+)*)\s/)?.[1]
    return authUrl && userCode ? { authUrl, userCode } : null
  }
  if (provider === 'claude') {
    const authUrl = parseClaudePastedCodeSignInLink(output)
    return authUrl ? { authUrl, acceptsInput: true } : null
  }
  const plain = stripAnsiEscapeSequences(output)
  if (provider === 'antigravity') {
    for (const line of plain.split(/\r?\n/).slice(0, -1)) {
      const authUrl = agyLoginLink(line)
      if (authUrl) return { authUrl, acceptsInput: true }
    }
    return null
  }

  // Other CLIs can provide browser callbacks or device flows. Never forward
  // raw terminal output (it may include a token, config values or a local path).
  const code = plain.match(provider === 'opencode'
    ? /\b([A-Z0-9]{4}-[A-Z0-9]{4,5})\b(?=\s)/
    : /\b([A-Z0-9]{4}-[A-Z0-9]{4})\b(?=\s)/)?.[1]
  for (const match of plain.matchAll(/(https:\/\/[^\s<>"']+)\s/g)) {
    const raw = match[1]!
    if (!URL.canParse(raw)) continue
    const link = new URL(raw)
    if (link.protocol !== 'https:' || link.username || link.password) continue
    if (!isAllowedProviderAuthHost(provider, link.hostname)) continue
    return { authUrl: link.toString(), userCode: code }
  }
  return null
}
