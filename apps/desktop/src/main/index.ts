import { productName } from './edition.js'
import { registerEditionLogin } from './edition-login.js'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { readAppSettings } from './settings/store.js'
import { prepareElectronProfile, resolveDataRoot } from './data-root.js'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { app, BrowserWindow, ipcMain, Menu, Notification, protocol, shell, systemPreferences, Tray } from 'electron'
import { registerDesktopUpdates } from './updates.js'
import { IIPARK_IPC, PROVIDERS_UPDATED, type DeviceLocation } from '../shared/iipark-api.js'
import { createIIParkRuntime, isSafeExternalUrl, registerIIParkIpc, type IIParkRuntime } from './runtime.js'
import { openPathInFinder, pickWorkspaceFolder } from './workspace/inspector.js'
import { clearPreviews, previewScheme, servePreview } from './workspace/preview.js'
import { watchSystemLanguage } from './language.js'
import { bindNativeLanguage, windowTitle } from './native-ui.js'
import { createTrayIcon } from './tray.js'
import { EmployeeBrowser } from './browser/host.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const APP_ROOT = path.resolve(__dirname, '../..')
const RENDERER_DIR_URL = pathToFileURL(path.join(APP_ROOT, 'dist', 'renderer') + path.sep).toString()
const DATA_DIR = resolveDataRoot()
readAppSettings(path.join(DATA_DIR, 'settings.json'))
const LOG_DIR = prepareElectronProfile(DATA_DIR)
const WINDOW_BG_COLOR = '#091324'

protocol.registerSchemesAsPrivileged([{
  scheme: previewScheme,
  privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
}])

app.setName(productName)
app.setPath('userData', DATA_DIR)
app.setPath('sessionData', DATA_DIR)
app.setAppLogsPath(LOG_DIR)

let mainWindow: BrowserWindow | null = null
let runtimeRef: IIParkRuntime | null = null
let browser: EmployeeBrowser | undefined
let isQuitting = false
let installUpdate: (() => void) | undefined

// Only application windows receive language changes. Never send settings or
// company events to browser guests or unrelated web contents.
const appWindows = new Set<BrowserWindow>()

function broadcast(channel: string, payload: unknown): void {
  if (channel === IIPARK_IPC.LANGUAGE_CHANGED) {
    for (const win of appWindows) {
      if (win.isDestroyed() || win.webContents.isDestroyed()) continue
      try {
        win.webContents.send(channel, payload)
      } catch {
        // A frame can close during dispatch. Its replacement reads the current revision on startup.
      }
    }
    return
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload)
  }
}

function isMainWindowActive(): boolean {
  return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused())
}

function showOsNotification(title: string, body: string): void {
  if (!Notification.isSupported()) return
  const note = new Notification({ title, body })
  note.on('click', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })
  note.show()
}

function createWindow(): BrowserWindow {
  const iconPath = path.join(APP_ROOT, 'build', 'icon.png')
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 620,
    show: false,
    title: windowTitle(),
    backgroundColor: WINDOW_BG_COLOR,
    ...(existsSync(iconPath) ? { icon: iconPath } : {}),
    ...(process.platform === 'darwin'
      ? {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: { x: 16, y: 20 }
        }
      : {}),
    webPreferences: {
      preload: path.join(APP_ROOT, 'dist', 'preload.cjs'),
      contextIsolation: true,
      webviewTag: !!browser,
      nodeIntegration: false,
      sandbox: true
    }
  })

  // The static HTML title must not replace the localized native title on load or reload.
  win.on('page-title-updated', event => event.preventDefault())
  appWindows.add(win)
  win.webContents.on('destroyed', clearPreviews)
  win.webContents.on('did-start-navigation', (_event, _url, inPlace, main) => {
    if (main && !inPlace) clearPreviews()
  })
  browser?.attach(win)
  win.once('ready-to-show', () => {
    if (!win.isDestroyed() && process.env.IIPARK_HEADLESS_SMOKE !== '1') {
      win.show()
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    const safeUrl = isSafeExternalUrl(url)
    if (safeUrl) void shell.openExternal(safeUrl).catch(() => undefined)
    return { action: 'deny' }
  })

  // Keep generated HTML inside its sandbox, including links and scripted redirects.
  win.webContents.on('will-frame-navigate', event => {
    if (!event.isMainFrame && event.url !== 'about:srcdoc' && event.url !== 'about:blank') event.preventDefault()
  })

  win.webContents.on('will-navigate', (event, targetUrl) => {
    const devUrl = process.env.IIPARK_DEV_SERVER_URL || process.env.VITE_DEV_SERVER_URL
    const allowedOrigin = devUrl ? new URL(devUrl).origin : null
    if (targetUrl.startsWith(RENDERER_DIR_URL)) return
    if (allowedOrigin && targetUrl.startsWith(allowedOrigin)) return
    event.preventDefault()
    const safeUrl = isSafeExternalUrl(targetUrl)
    if (safeUrl) void shell.openExternal(safeUrl).catch(() => undefined)
  })

  win.on('focus', () => {
    runtimeRef?.language.refresh()
    void runtimeRef?.quotaManager.refreshOnWindowFocus().catch(() => undefined)
  })

  win.on('closed', () => {
    appWindows.delete(win)
    if (mainWindow === win) mainWindow = null
  })

  const devUrl = process.env.IIPARK_DEV_SERVER_URL || process.env.VITE_DEV_SERVER_URL
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(APP_ROOT, 'dist', 'renderer', 'index.html'))
  }

  return win
}

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  })

  app.on('before-quit', (event) => {
    if (isQuitting) return
    isQuitting = true
    if (runtimeRef) {
      event.preventDefault()
      const rt = runtimeRef
      runtimeRef = null
      void Promise.all([rt.dispose(), browser?.dispose()])
        .catch((err) => console.error('[iipark-main] Shutdown error:', err))
        .finally(() => {
          if (installUpdate) installUpdate()
          else app.exit(0)
        })
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit()
    }
  })

  const showWindow = () => {
    if (!runtimeRef || isQuitting) return
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow()
    else {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    }
  }
  app.on('activate', showWindow)

  void app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      const dockIcon = path.join(APP_ROOT, 'build', 'dock-icon.png')
      if (existsSync(dockIcon)) app.dock?.setIcon(dockIcon)
    }

    if (process.platform === 'darwin') {
      browser = new EmployeeBrowser(path.join(DATA_DIR, 'employee-browser'), id => runtimeRef?.agentEngine.bossBrowserScope(id))
      await browser.start()
    }
    protocol.handle(previewScheme, servePreview)
    const runtime = await createIIParkRuntime({
      employeeBrowser: browser,
      systemLanguages: () => [...app.getPreferredSystemLanguages(), app.getSystemLocale()],
      dataDir: DATA_DIR,
      appVersion: app.getVersion() || '0.1.0',
      broadcast,
      isWindowActive: isMainWindowActive,
      getMainWindow: () => mainWindow,
      notify: showOsNotification
    })
    runtimeRef = runtime
    const stopLanguage = watchSystemLanguage(runtime.language.refresh,
      process.platform === 'darwin' ? systemPreferences : undefined)
    app.once('before-quit', stopLanguage)

    registerEditionLogin(ipcMain, DATA_DIR, () => mainWindow)
    const isMainFrame = (event: Electron.IpcMainInvokeEvent) =>
      event.sender === mainWindow?.webContents && event.senderFrame === event.sender.mainFrame
    registerDesktopUpdates({
      enabled: () => runtime.settingsStore.getSync().updateCheckEnabled,
      isMainFrame,
      broadcast,
      restart: install => {
        if (isQuitting) return
        // Drain the same workers and pending writes as a normal quit before
        // Squirrel closes the windows and relaunches the application.
        installUpdate = install
        app.quit()
      }
    })
    registerIIParkIpc(ipcMain, runtime, {
      isMainFrame,
      pickFolder: () => pickWorkspaceFolder(mainWindow),
      openExternalUrl: (safeUrl) => shell.openExternal(safeUrl),
      revealInFinder: (targetPath) => openPathInFinder(targetPath)
    })

    if (process.platform === 'darwin') {
      // Electron's web permission alone does not request first-time macOS authorization.
      let pending: Promise<DeviceLocation> | undefined
      ipcMain.handle(IIPARK_IPC.APP_LOCATE, event => {
        if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) {
          return 'denied'
        }
        const locate: () => Promise<DeviceLocation> = createRequire(import.meta.url)(
          path.join(APP_ROOT, 'build', 'location.node')
        )
        pending ??= locate().finally(() => { pending = undefined })
        return pending
      })
    }

    const allowTray = process.env.IIPARK_HEADLESS_SMOKE !== '1'
    const nativeUI = bindNativeLanguage({
      mac: process.platform === 'darwin',
      build: items => Menu.buildFromTemplate(items),
      install: menu => Menu.setApplicationMenu(menu),
      updateTitles: title => {
        for (const win of appWindows) if (!win.isDestroyed()) win.setTitle(title)
      },
      createTray: () => {
        const tray = new Tray(createTrayIcon(false))
        if (process.platform !== 'darwin') tray.on('click', showWindow)
        return tray
      },
      open: showWindow
    }, allowTray && runtime.settingsStore.getSync().showTrayIcon)
    const stopTray = runtime.settingsStore.onTrayChange(visible => nativeUI.setTrayVisible(allowTray && visible))
    app.once('before-quit', () => {
      stopTray()
      nativeUI.dispose()
    })

    mainWindow = createWindow()

    // The renderer may already have read the install-only snapshot.
    void runtime.providerManager.refresh({ probeAuth: true })
      .then(providers => broadcast(PROVIDERS_UPDATED, { providers }))
      .catch(() => undefined)
  })
}
