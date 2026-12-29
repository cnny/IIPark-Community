import type { App, AutoUpdater, IpcMain } from 'electron'
import { createRequire } from 'node:module'
import { IIPARK_IPC, type DesktopUpdateState } from '../shared/iipark-api.js'
import { createTrustedIpc, type MainFrameGuard } from './ipc-guard.js'

function loadElectron(): { app: App; autoUpdater: AutoUpdater; ipcMain: IpcMain } {
  return createRequire(import.meta.url)('electron') as {
    app: App
    autoUpdater: AutoUpdater
    ipcMain: IpcMain
  }
}

// Only release packages embed a feed. Local .app builds can also be
// app.isPackaged, and neither settings nor renderer input may choose a binary.
declare const __IIPARK_UPDATE_FEED__: string
declare const __IIPARK_UPDATE_SIGNED__: boolean | undefined
declare const __IIPARK_WIN_PUBLISHER__: string | undefined

export type TrustedUpdateFeed =
  | { kind: 'github'; url: string; owner: string; repo: string }
  | { kind: 'generic'; url: string }

export type ResolvedUpdatePolicy =
  | { mode: 'disabled'; reason: string }
  | { mode: 'squirrel-mac'; feedUrl: string }
  | {
      mode: 'electron-updater'
      platform: 'win32' | 'linux'
      feed: TrustedUpdateFeed
      publisherName?: string[]
    }

export interface EmbeddedUpdateConfig {
  readonly provider: 'github' | 'generic'
  readonly owner?: string
  readonly repo?: string
  readonly url?: string
  readonly updaterCacheDirName: string
  readonly publisherName?: readonly string[]
}

export interface ElectronUpdaterLike {
  disableWebInstaller: boolean
  autoInstallOnAppQuit: boolean
  setFeedURL(options: unknown): void
  loadUpdateConfig?: () => Promise<unknown>
  configOnDisk?: { readonly value: Promise<unknown> }
  verifySignature?: (tempUpdateFile: string) => Promise<string | null>
  verifyUpdateCodeSignature?: (publisherNames: string[], tempUpdateFile: string) => Promise<string | null>
}

const GITHUB_RELEASES_RE = /^\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/releases(?:\/|$)/
const DEFAULT_UPDATER_CACHE_DIR_NAME = 'iipark-updater'

/**
 * Parses and validates the build-time update feed URL.
 * Strictly requires `https:` with no embedded credentials.
 */
export function parseTrustedUpdateFeed(raw: unknown): TrustedUpdateFeed | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
    return null
  }
  if (parsed.hostname.toLowerCase() === 'github.com') {
    const match = GITHUB_RELEASES_RE.exec(parsed.pathname)
    if (match?.[1] && match?.[2]) {
      return {
        kind: 'github',
        url: parsed.href,
        owner: match[1],
        repo: match[2]
      }
    }
  }
  return { kind: 'generic', url: parsed.href }
}

/**
 * Resolves the safe auto-update policy for the current platform and signing guarantees.
 * - macOS: native Squirrel.Mac enforces Developer ID signature + notarization.
 * - Windows: requires build-time `__IIPARK_UPDATE_SIGNED__ === true` AND a non-empty
 *   Authenticode `__IIPARK_WIN_PUBLISHER__`; refuses silent download/install for unsigned
 *   releases and never trusts external mutable `resources/app-update.yml`.
 * - Linux: AppImageUpdater performs no cryptographic signature verification, so automatic
 *   download/install stays disabled unless explicitly built with `__IIPARK_UPDATE_SIGNED__ === true`.
 */
export function resolveUpdatePolicy(input: {
  platform: NodeJS.Platform
  feed: unknown
  signed?: unknown
  winPublisher?: unknown
}): ResolvedUpdatePolicy {
  const parsed = parseTrustedUpdateFeed(input.feed)
  if (!parsed) return { mode: 'disabled', reason: 'missing_or_invalid_feed' }

  if (input.platform === 'darwin') {
    if (input.signed === false) {
      return { mode: 'disabled', reason: 'unsigned_macos_release' }
    }
    return { mode: 'squirrel-mac', feedUrl: parsed.url }
  }

  if (input.platform === 'win32') {
    const publisher = typeof input.winPublisher === 'string' ? input.winPublisher.trim() : ''
    if (input.signed !== true || !publisher) {
      return { mode: 'disabled', reason: 'unsigned_windows_release' }
    }
    return { mode: 'electron-updater', platform: 'win32', feed: parsed, publisherName: [publisher] }
  }

  if (input.platform === 'linux') {
    if (input.signed !== true) {
      return { mode: 'disabled', reason: 'unverified_linux_release' }
    }
    return { mode: 'electron-updater', platform: 'linux', feed: parsed }
  }

  return { mode: 'disabled', reason: 'unsupported_platform' }
}

/**
 * Hardens an `electron-updater` instance against ASAR-external `resources/app-update.yml`
 * tampering or deletion (`F-02`):
 * 1. Disables web installers (`disableWebInstaller = true`) and quit-time silent install.
 * 2. Replaces both `loadUpdateConfig()` and `configOnDisk` with a deeply frozen in-memory
 *    configuration derived exclusively from the ASAR-embedded build-time policy, so
 *    `NsisUpdater.verifySignature()` and `AppUpdater.getOrCreateDownloadHelper()` never read
 *    or trust `resources/app-update.yml`.
 * 3. Locks Windows `verifySignature()` to fail closed against the build-time `publisherName`
 *    list (never falling open on ENOENT, null publisherName, missing verifier, or errors).
 */
export function hardenElectronUpdater(
  updater: ElectronUpdaterLike,
  policy: Extract<ResolvedUpdatePolicy, { mode: 'electron-updater' }>,
  cacheDirName = DEFAULT_UPDATER_CACHE_DIR_NAME
): EmbeddedUpdateConfig {
  const pinnedPublishers = Object.freeze(
    (policy.publisherName ?? []).map(name => name.trim()).filter(Boolean)
  )
  if (policy.platform === 'win32' && pinnedPublishers.length === 0) {
    throw new Error('Signed Windows updates require a non-empty build-time publisherName.')
  }

  const embeddedConfig: EmbeddedUpdateConfig = Object.freeze({
    ...(policy.feed.kind === 'github'
      ? { provider: 'github' as const, owner: policy.feed.owner, repo: policy.feed.repo }
      : { provider: 'generic' as const, url: policy.feed.url }),
    updaterCacheDirName: cacheDirName,
    ...(pinnedPublishers.length > 0 ? { publisherName: pinnedPublishers } : {})
  })

  updater.disableWebInstaller = true
  updater.autoInstallOnAppQuit = false

  // Eliminate all reads from ASAR-external resources/app-update.yml.
  Object.defineProperty(updater, 'loadUpdateConfig', {
    value: async () => embeddedConfig,
    writable: false,
    configurable: false
  })
  Object.defineProperty(updater, 'configOnDisk', {
    value: Object.freeze({
      get value() {
        return Promise.resolve(embeddedConfig)
      },
      hasValue: true
    }),
    writable: false,
    configurable: false
  })

  updater.setFeedURL({
    ...embeddedConfig,
    ...(pinnedPublishers.length > 0 ? { publisherName: [...pinnedPublishers] } : {})
  })

  if (policy.platform === 'win32') {
    const baseVerifier =
      typeof updater.verifyUpdateCodeSignature === 'function'
        ? updater.verifyUpdateCodeSignature.bind(updater)
        : null
    const strictVerifySignature = async (tempUpdateFile: string): Promise<string | null> => {
      if (pinnedPublishers.length === 0) {
        return 'Missing build-time publisherName for Authenticode verification.'
      }
      if (typeof tempUpdateFile !== 'string' || !tempUpdateFile.trim()) {
        return 'Missing update installer path for Authenticode verification.'
      }
      if (!baseVerifier) {
        return 'Windows Authenticode signature verifier is unavailable.'
      }
      try {
        return await baseVerifier([...pinnedPublishers], tempUpdateFile)
      } catch (error) {
        return error instanceof Error ? error.message : String(error)
      }
    }
    Object.defineProperty(updater, 'verifySignature', {
      value: strictVerifySignature,
      writable: false,
      configurable: false
    })
  }

  return embeddedConfig
}

export function registerDesktopUpdates(options: {
  enabled: () => boolean
  isMainFrame: MainFrameGuard
  broadcast: (channel: string, state: DesktopUpdateState) => void
  restart: (install: () => void) => void
  ipc?: Pick<IpcMain, 'handle'>
  platform?: NodeJS.Platform
  feed?: string
  signed?: boolean
  winPublisher?: string
}) {
  const rawFeed = options.feed !== undefined
    ? options.feed
    : (typeof __IIPARK_UPDATE_FEED__ === 'string' ? __IIPARK_UPDATE_FEED__ : '')
  const rawSigned = options.signed !== undefined
    ? options.signed
    : (typeof __IIPARK_UPDATE_SIGNED__ === 'boolean' ? __IIPARK_UPDATE_SIGNED__ : undefined)
  const rawWinPublisher = options.winPublisher !== undefined
    ? options.winPublisher
    : (typeof __IIPARK_WIN_PUBLISHER__ === 'string' ? __IIPARK_WIN_PUBLISHER__ : '')
  const policy = resolveUpdatePolicy({
    platform: options.platform ?? process.platform,
    feed: rawFeed,
    signed: rawSigned,
    winPublisher: rawWinPublisher
  })

  const electronApi = options.ipc && policy.mode === 'disabled' ? null : loadElectron()
  const resolvedIpc = options.ipc ?? electronApi!.ipcMain

  // Only load electron-updater when the platform policy verifies signed binaries.
  // Never rely on external mutable resources/app-update.yml; bind an immutable
  // ASAR-embedded config and enforce fail-closed signature verification.
  const updater = policy.mode === 'electron-updater'
    ? (createRequire(import.meta.url)('electron-updater') as typeof import('electron-updater')).autoUpdater
    : undefined

  let state: DesktopUpdateState = { phase: policy.mode === 'disabled' ? 'unavailable' : 'idle' }
  function publish(next: DesktopUpdateState) {
    state = next
    options.broadcast(IIPARK_IPC.UPDATE_CHANGED, next)
  }
  function failed(error: unknown) {
    console.warn('[iipark-updates]', error)
    publish({ phase: 'failed' })
  }
  const canCheck = () => state.phase === 'idle' || state.phase === 'current' || state.phase === 'failed'

  if (updater && policy.mode === 'electron-updater') {
    hardenElectronUpdater(updater as unknown as ElectronUpdaterLike, policy)
  }

  function check() {
    if (policy.mode === 'disabled' || !canCheck()) return
    publish({ phase: 'checking' })
    try {
      if (updater) {
        void updater.checkForUpdates().then(result => {
          if (!result) publish({ phase: 'unavailable' })
          return result?.downloadPromise
        }).catch(failed)
        return
      }
      if (policy.mode === 'squirrel-mac') {
        const squirrel = electronApi!.autoUpdater
        squirrel.setFeedURL({ url: policy.feedUrl, serverType: 'json' })
        // Squirrel can emit an error synchronously while initializing the feed.
        if (state.phase === 'checking') squirrel.checkForUpdates()
      }
    } catch (error) {
      failed(error)
    }
  }

  const ipcMain = createTrustedIpc(resolvedIpc, options.isMainFrame)
  ipcMain.handle(IIPARK_IPC.UPDATE_STATUS, () => state)
  ipcMain.handle(IIPARK_IPC.UPDATE_CHECK, () => {
    check()
  })
  ipcMain.handle(IIPARK_IPC.UPDATE_RESTART, () => {
    if (policy.mode !== 'disabled' && state.phase === 'ready') {
      options.restart(() => updater ? updater.quitAndInstall(false, true) : electronApi!.autoUpdater.quitAndInstall())
    }
  })
  if (policy.mode === 'disabled') return

  const current = () => publish({ phase: 'current' })
  const downloading = () => publish({ phase: 'downloading' })
  if (updater) {
    updater.on('error', failed)
    updater.on('update-not-available', current)
    updater.on('update-available', downloading)
    updater.on('update-downloaded', info => publish({ phase: 'ready', version: info.version }))
  } else {
    const squirrel = electronApi!.autoUpdater
    squirrel.on('error', failed)
    squirrel.on('update-not-available', current)
    squirrel.on('update-available', downloading)
    squirrel.on('update-downloaded', (_event, _notes, version) => publish({ phase: 'ready', version }))
  }

  const automatic = () => { if (options.enabled()) check() }
  const startup = setTimeout(automatic, 15_000)
  startup.unref?.()
  const periodic = setInterval(automatic, 6 * 60 * 60 * 1000)
  periodic.unref?.()
  electronApi!.app.once('before-quit', () => {
    clearTimeout(startup)
    clearInterval(periodic)
  })
}
