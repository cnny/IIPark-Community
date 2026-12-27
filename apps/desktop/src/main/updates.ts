import { app, autoUpdater, ipcMain } from 'electron'
import { createRequire } from 'node:module'
import { IIPARK_IPC, type DesktopUpdateState } from '../shared/iipark-api.js'

// Only release packages embed a feed. Local .app builds can also be
// app.isPackaged, and neither settings nor renderer input may choose a binary.
declare const __IIPARK_UPDATE_FEED__: string

export function registerDesktopUpdates(options: {
  enabled: () => boolean
  isMainFrame: (event: Electron.IpcMainInvokeEvent) => boolean
  broadcast: (channel: string, state: DesktopUpdateState) => void
  restart: (install: () => void) => void
}) {
  const feed = typeof __IIPARK_UPDATE_FEED__ === 'string' ? __IIPARK_UPDATE_FEED__ : ''
  // NSIS and AppImage use the GitHub provider in the packaged app-update.yml.
  // Keep the native Squirrel.Mac feed and its Developer ID verification on Mac.
  const updater = feed && process.platform !== 'darwin'
    ? (createRequire(import.meta.url)('electron-updater') as typeof import('electron-updater')).autoUpdater
    : undefined
  let state: DesktopUpdateState = { phase: feed ? 'idle' : 'unavailable' }
  function publish(next: DesktopUpdateState) {
    state = next
    options.broadcast(IIPARK_IPC.UPDATE_CHANGED, next)
  }
  function failed(error: unknown) {
    console.warn('[iipark-updates]', error)
    publish({ phase: 'failed' })
  }
  const canCheck = () => state.phase === 'idle' || state.phase === 'current' || state.phase === 'failed'
  function check() {
    if (!feed || !canCheck()) return
    publish({ phase: 'checking' })
    try {
      if (updater) {
        void updater.checkForUpdates().then(result => {
          if (!result) publish({ phase: 'unavailable' })
          return result?.downloadPromise
        }).catch(failed)
        return
      }
      autoUpdater.setFeedURL({ url: feed, serverType: 'json' })
      // Squirrel can emit an error synchronously while initializing the feed.
      if (state.phase === 'checking') autoUpdater.checkForUpdates()
    } catch (error) {
      failed(error)
    }
  }

  ipcMain.handle(IIPARK_IPC.UPDATE_STATUS, () => state)
  ipcMain.handle(IIPARK_IPC.UPDATE_CHECK, event => {
    if (options.isMainFrame(event)) check()
  })
  ipcMain.handle(IIPARK_IPC.UPDATE_RESTART, event => {
    if (options.isMainFrame(event) && state.phase === 'ready') {
      options.restart(() => updater ? updater.quitAndInstall(false, true) : autoUpdater.quitAndInstall())
    }
  })
  if (!feed) return

  const current = () => publish({ phase: 'current' })
  const downloading = () => publish({ phase: 'downloading' })
  if (updater) {
    updater.autoInstallOnAppQuit = false
    updater.on('error', failed)
    updater.on('update-not-available', current)
    updater.on('update-available', downloading)
    updater.on('update-downloaded', info => publish({ phase: 'ready', version: info.version }))
  } else {
    autoUpdater.on('error', failed)
    autoUpdater.on('update-not-available', current)
    autoUpdater.on('update-available', downloading)
    autoUpdater.on('update-downloaded', (_event, _notes, version) => publish({ phase: 'ready', version }))
  }

  const automatic = () => { if (options.enabled()) check() }
  const startup = setTimeout(automatic, 15_000)
  const periodic = setInterval(automatic, 6 * 60 * 60 * 1000)
  app.once('before-quit', () => {
    clearTimeout(startup)
    clearInterval(periodic)
  })
}
