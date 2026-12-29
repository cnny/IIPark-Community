import { isDeepStrictEqual } from 'node:util'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron'
import { isCustomAgentKind } from '@iipark/protocol'
import type { AppSettings, UpdateAppSettingsPatch } from '../shared/types.js'
import { containsPath, normalizePhysicalPath } from './agents/project-mount-guard.js'
import { getMainLocale } from './i18n.js'
import { uiError, uiHandlers } from './ui-error.js'

export type MainFrameGuard = (event: IpcMainInvokeEvent) => boolean

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Strict main-window main-frame check for Electron IPC invocations.
 * Rejects secondary windows, destroyed WebContents, subframes, and detached frames.
 */
export function createMainFrameGuard(
  getMainWindow?: () => BrowserWindow | null | undefined
): MainFrameGuard {
  return (event) => {
    try {
      const win = getMainWindow?.()
      if (!win) return false
      if (typeof win.isDestroyed === 'function' && win.isDestroyed()) return false
      const wc = win.webContents
      if (!wc || (typeof wc.isDestroyed === 'function' && wc.isDestroyed())) return false
      const frame = event?.senderFrame
      if (!frame || event.sender !== wc || frame !== wc.mainFrame) return false
      if (typeof frame.detached === 'boolean' && frame.detached) return false
      return true
    } catch {
      return false
    }
  }
}

/**
 * Resolves the effective IPC main-frame guard.
 * - Whenever an explicit `isMainFrame` callback is supplied, it is always enforced.
 * - Inside Electron (`process.versions.electron`), always fails closed against `getMainWindow`.
 * - In headless Node unit harnesses without Electron and without an explicit guard:
 *   enforces `getMainWindow` whenever a window is returned, and only permits `event == null`
 *   for legacy unit test stubs that invoke handlers directly without a window.
 */
export function resolveMainFrameGuard(
  explicit?: MainFrameGuard,
  getMainWindow?: () => BrowserWindow | null | undefined
): MainFrameGuard {
  if (explicit) return explicit
  const windowGuard = createMainFrameGuard(getMainWindow)
  if (process.versions.electron) return windowGuard
  return (event) => {
    if (getMainWindow?.()) return windowGuard(event)
    return event == null || (typeof event === 'object' && event.sender == null && event.senderFrame == null)
  }
}

export function unauthorizedIpcError(): Error {
  return uiError(
    'space',
    new Error(getMainLocale().startsWith('zh') ? '工作空间不可用。' : 'Workspace space is not active.')
  )
}

/**
 * Centralized trusted IPC registrar: enforces `isMainFrame(event)` by default on every
 * handler registered through it and normalizes errors through `uiHandlers`.
 */
export function createTrustedIpc(
  ipc: Pick<IpcMain, 'handle'>,
  isMainFrame: MainFrameGuard,
  onDenied: () => Error = unauthorizedIpcError,
  options?: { wrapUiHandlers?: boolean }
): Pick<IpcMain, 'handle'> {
  const target = options?.wrapUiHandlers === false ? ipc : uiHandlers(ipc)
  return {
    handle(channel, handler) {
      target.handle(channel, (event, ...args) => {
        if (!isMainFrame(event)) throw onDenied()
        return handler(event, ...args)
      })
    }
  }
}

/**
 * Validates `IIPARK_DEV_SERVER_URL` / `VITE_DEV_SERVER_URL`.
 * Packaged builds NEVER trust dev-server environment variables.
 * Unpackaged builds accept loopback http(s) origins only, with no embedded credentials.
 */
export function resolveTrustedDevServerUrl(
  rawUrl: string | undefined,
  isPackaged: boolean
): URL | null {
  if (isPackaged) return null
  const trimmed = rawUrl?.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
    return null
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return null
  return parsed
}

/**
 * Validates main-window `will-navigate` destinations using exact parsed origin equality
 * (eliminating prefix-spoofing such as `http://localhost:5173.attacker.example/`) and
 * canonical physical containment inside `dist/renderer` for `file:` URLs.
 */
export function isAllowedMainWindowNavigation(
  targetUrl: string,
  options: { rendererDir: string; devServerOrigin: string | null }
): boolean {
  if (typeof targetUrl !== 'string' || !targetUrl.trim()) return false
  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return false
  }
  if (parsed.username || parsed.password) return false

  if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
    return Boolean(options.devServerOrigin && parsed.origin === options.devServerOrigin)
  }

  if (parsed.protocol === 'file:') {
    let targetPath: string
    try {
      targetPath = fileURLToPath(parsed)
    } catch {
      return false
    }
    const physicalRoot = normalizePhysicalPath(options.rendererDir)
    const physicalTarget = normalizePhysicalPath(targetPath)
    return containsPath(physicalRoot, physicalTarget)
  }

  return false
}

/**
 * Builds the HTTP response-header Content-Security-Policy for the main renderer window.
 * Keeps `iipark-preview:` compatible with local HTML `srcDoc` previews and restricts
 * dev HMR origins strictly to unpackaged loopback dev servers.
 */
export function buildMainWindowCsp(options: {
  isPackaged: boolean
  devServerOrigin: string | null
}): string {
  const devOrigin = !options.isPackaged && options.devServerOrigin ? options.devServerOrigin : null
  let devWsOrigin: string | null = null
  if (devOrigin) {
    try {
      const parsed = new URL(devOrigin)
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
      devWsOrigin = `${wsProto}//${parsed.host}`
    } catch {
      devWsOrigin = null
    }
  }

  const scriptSrc = ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", 'iipark-preview:']
  const styleSrc = ["'self'", "'unsafe-inline'", 'iipark-preview:']
  const connectSrc = [
    "'self'",
    'https://api.open-meteo.com',
    'https://geocoding-api.open-meteo.com'
  ]
  if (devOrigin) {
    scriptSrc.push(devOrigin)
    styleSrc.push(devOrigin)
    connectSrc.push(devOrigin)
    if (devWsOrigin) connectSrc.push(devWsOrigin)
  }

  return [
    "default-src 'none'",
    `script-src ${scriptSrc.join(' ')}`,
    `style-src ${styleSrc.join(' ')}`,
    "img-src 'self' data: blob: https: iipark-preview:",
    "media-src 'self' data: blob: https: iipark-preview:",
    "font-src 'self' data: iipark-preview:",
    `connect-src ${connectSrc.join(' ')}`,
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self' iipark-preview:",
    "form-action 'none'"
  ].join('; ')
}

/**
 * Detects any newly introduced or modified executable / PATH / custom ACP command
 * configuration in a `SETTINGS_UPDATE` patch that requires explicit native OS
 * confirmation before persisting or probing.
 */
export function detectSensitiveAgentConfigChanges(
  previous: Pick<AppSettings, 'agentBinaryOverrides' | 'agentExtraEnv' | 'customAcpAgents'>,
  patch: UpdateAppSettingsPatch | null | undefined
): string[] {
  if (!patch || typeof patch !== 'object') return []
  const changes: string[] = []

  if (patch.agentBinaryOverrides && typeof patch.agentBinaryOverrides === 'object') {
    for (const [kind, rawVal] of Object.entries(patch.agentBinaryOverrides)) {
      if (rawVal === undefined || rawVal === null) continue
      if (typeof rawVal !== 'string') continue
      const nextVal = rawVal.trim().slice(0, 512)
      if (!nextVal) continue
      const prevVal = previous.agentBinaryOverrides?.[kind as keyof typeof previous.agentBinaryOverrides]?.trim() ?? ''
      if (nextVal !== prevVal) {
        changes.push(`binary[${kind}] = ${nextVal}`)
      }
    }
  }

  if (patch.agentExtraEnv && typeof patch.agentExtraEnv === 'object' && !Array.isArray(patch.agentExtraEnv)) {
    const rawPath = patch.agentExtraEnv.PATH
    if (typeof rawPath === 'string') {
      const nextPath = rawPath.trim()
      const prevPath = previous.agentExtraEnv?.PATH?.trim() ?? ''
      if (nextPath && nextPath !== prevPath) {
        changes.push(`PATH = ${nextPath}`)
      }
    }
  }

  if (patch.customAcpAgents && typeof patch.customAcpAgents === 'object') {
    const prevCustom = previous.customAcpAgents ?? {}
    for (const [id, rawCfg] of Object.entries(patch.customAcpAgents)) {
      if (!isCustomAgentKind(id) || !rawCfg || typeof rawCfg !== 'object') continue
      const candidate = {
        command: typeof rawCfg.command === 'string' ? rawCfg.command.trim() : '',
        args: Array.isArray(rawCfg.args) ? rawCfg.args : [],
        ...(rawCfg.authCheckArgs !== undefined ? { authCheckArgs: rawCfg.authCheckArgs } : {})
      }
      if (!candidate.command) continue
      const prevEntry = prevCustom[id]
      const prevNormalized = prevEntry
        ? {
            command: prevEntry.command.trim(),
            args: prevEntry.args,
            ...(prevEntry.authCheckArgs !== undefined ? { authCheckArgs: prevEntry.authCheckArgs } : {})
          }
        : null
      if (!prevNormalized || !isDeepStrictEqual(candidate, prevNormalized)) {
        const renderedArgs = candidate.args.length ? ` ${candidate.args.join(' ')}` : ''
        changes.push(`customAcp[${id}] = ${candidate.command}${renderedArgs}`)
      }
    }
  }

  return changes
}
