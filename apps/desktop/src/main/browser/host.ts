import { createMainFrameGuard } from '../ipc-guard.js'
import { uiError, uiHandlers } from '../ui-error.js'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { sep } from 'node:path'
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent, Session, WebContents } from 'electron'
import { IIPARK_IPC } from '../../shared/iipark-api.js'
import type { BrowserAction, BrowserPage } from '../../shared/browser.js'
import { automationArgs, browserTool, capBrowserPayload, isAllowedGuestSubframeUrl, parseSafeWebUrl, truncateBrowserText, type BrowserAccess, type BrowserCommand, type BrowserScope } from './commands.js'
import { BrowserTransport } from './transport.js'
import { PageAutomation } from './automation.js'
import { acquireEphemeralPartition, type EphemeralPartition } from './partition-pool.js'

interface Worker {
  scope: BrowserScope
  partition: string
  partitionLease?: EphemeralPartition
  profile?: Session
  current?: string
  activeTurns: number
  tail: Promise<void>
}

interface Tab {
  worker: Worker
  state: BrowserPage
  guest?: WebContents
  attached?: (guest?: WebContents) => void
  automation?: PageAutomation
  lastActivityAt: number
  detachedAt?: number
}

const WORKER_PARTITION_PREFIX = 'iipark-worker'
const MAX_TABS_PER_WORKER = 6
const MAX_GLOBAL_TABS = 16
const IDLE_TAB_TTL_MS = 10 * 60 * 1000
const IDLE_TAB_SWEEP_INTERVAL_MS = 60 * 1000
const PUBLISH_COALESCE_MS = 100

// Sessions reused across pooled partition slots must only install permission
// and download handlers once to avoid duplicate listener leaks.
const configuredSessions = new WeakSet<Session>()

function browserBinary() {
  const target = process.platform === 'win32' ? 'win32-' + process.arch + '-msvc'
    : process.platform === 'linux' ? 'linux-' + process.arch + '-gnu' : 'darwin-' + process.arch
  const executable = process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser'
  return createRequire(import.meta.url).resolve('@agent-browser/cli-' + target + '/bin/' + executable)
    .replace(sep + 'app.asar' + sep, sep + 'app.asar.unpacked' + sep)
}

function webUrl(input?: string) {
  const safe = parseSafeWebUrl(input)
  if (!safe) {
    throw uiError('url', new Error('仅支持不含账号密码的 HTTP 或 HTTPS 网页'))
  }
  return safe
}

export { isAllowedGuestSubframeUrl }

const MAX_TAB_TITLE_CHARS = 512
const MAX_TAB_URL_CHARS = 2048

// Desktop guests live in the renderer like Orca. Only the host resolves a page
// to its webContents. Neither a CLI caller nor a remote page selects a guest ID.
export class EmployeeBrowser implements BrowserAccess {
  private readonly workers = new Map<string, Worker>()
  private readonly tabs = new Map<string, Tab>()
  private readonly sessionScopes = new Map<string, { scopeKey: string; scope: BrowserScope }>()
  private readonly transport = new BrowserTransport({
    hasActiveResources: scopeKey =>
      [...this.tabs.values()].some(tab => this.scopeKeyOf(tab.worker.scope) === scopeKey),
    onEvict: scopeKey => {
      for (const [sessionId, tracked] of this.sessionScopes.entries()) {
        if (tracked.scopeKey === scopeKey) this.sessionScopes.delete(sessionId)
      }
    }
  })
  private resolvedBinary?: string
  private ipcMain?: Pick<IpcMain, 'handle' | 'removeHandler'>
  private hostWindow?: BrowserWindow
  private host?: WebContents
  private composing = false
  private started = false
  private publishTimer?: ReturnType<typeof setTimeout>
  private idleSweepTimer?: ReturnType<typeof setInterval>

  constructor(
    private readonly dataDir: string,
    private readonly bossScope?: (taskId: string) => BrowserScope | undefined
  ) {}

  private getBinary(): string {
    return (this.resolvedBinary ??= browserBinary())
  }

  async start() {
    if (this.started) return
    this.started = true
    this.ipcMain ??= (await import('electron')).ipcMain
    const ui = uiHandlers(this.ipcMain)
    const isMainFrame = createMainFrameGuard(() =>
      this.hostWindow ??
      (this.host
        ? ({
            webContents: this.host,
            isDestroyed: () => (typeof this.host?.isDestroyed === 'function' ? this.host.isDestroyed() : false)
          } as BrowserWindow)
        : null)
    )
    const trusted = (e: IpcMainInvokeEvent) => {
      if (!isMainFrame(e)) throw uiError('access', new Error('无权操作此页面'))
    }
    ui.handle(IIPARK_IPC.BROWSER_PAGES, e => {
      trusted(e)
      this.prune()
      return this.pages()
    })
    ui.handle(IIPARK_IPC.BROWSER_OPEN, (e, taskId: string, url: string) => {
      trusted(e)
      return this.openForOwner(taskId, url)
    })
    ui.handle(IIPARK_IPC.BROWSER_ACTION, (e, id: string, action: BrowserAction, url?: string) => {
      trusted(e)
      return this.userAction(id, action, url)
    })
  }

  attach(window: BrowserWindow) {
    this.hostWindow = window
    const host = this.host = window.webContents
    this.composing = false
    host.ipc.on(IIPARK_IPC.BROWSER_COMPOSING, (event, composing) => {
      const frame = event.senderFrame
      if (host === this.host && !host.isDestroyed() && frame && !frame.detached && frame === host.mainFrame) {
        this.composing = composing === true
      }
    })
    host.on('will-attach-webview', (event, prefs, params) => {
      const tab = [...this.tabs.values()].find(t => t.attached && t.state.partition === params.partition)
      if (!tab || params.src !== 'about:blank' || host !== this.host || !tab.worker.scope.available()) {
        event.preventDefault()
        return
      }
      delete prefs.preload
      Object.assign(prefs, {
        sandbox: true, contextIsolation: true, webSecurity: true, webviewTag: false,
        nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        allowRunningInsecureContent: false, plugins: false, disableDialogs: true, navigateOnDragDrop: false
      })
    })
    host.on('did-attach-webview', (_event, guest) => {
      const tab = [...this.tabs.values()].find(t => t.attached && !t.guest && t.worker.profile === guest.session)
      if (!tab || host !== this.host) return guest.close()
      this.bind(tab, guest)
    })
    host.once('destroyed', () => {
      if (this.host !== host) return
      this.hostWindow = undefined
      this.host = undefined
      for (const tab of [...this.tabs.values()]) void this.close(tab)
    })
  }

  private pages() {
    return [...this.tabs.values()].filter(t => t.worker.scope.available()).map(t => t.state)
  }

  private publishNow() {
    if (this.publishTimer) {
      clearTimeout(this.publishTimer)
      this.publishTimer = undefined
    }
    if (this.host && !this.host.isDestroyed()) this.host.send(IIPARK_IPC.BROWSER_CHANGED, this.pages())
  }

  private publishCoalesced() {
    if (this.publishTimer || !this.host || this.host.isDestroyed()) return
    this.publishTimer = setTimeout(() => {
      this.publishTimer = undefined
      if (this.host && !this.host.isDestroyed()) this.host.send(IIPARK_IPC.BROWSER_CHANGED, this.pages())
    }, PUBLISH_COALESCE_MS)
    this.publishTimer.unref?.()
  }

  private ensureIdleSweeper() {
    if (this.idleSweepTimer || this.tabs.size === 0) return
    this.idleSweepTimer = setInterval(() => {
      this.sweepIdleTabs()
    }, IDLE_TAB_SWEEP_INTERVAL_MS)
    this.idleSweepTimer.unref?.()
  }

  private stopIdleSweeperIfEmpty() {
    if (this.tabs.size === 0 && this.idleSweepTimer) {
      clearInterval(this.idleSweepTimer)
      this.idleSweepTimer = undefined
    }
  }

  private sweepIdleTabs(now = Date.now()) {
    for (const tab of [...this.tabs.values()]) {
      if (tab.state.owner || (tab.worker.activeTurns ?? 0) > 0) continue
      const idleSince = tab.detachedAt ?? tab.lastActivityAt
      if (idleSince !== undefined && now - idleSince >= IDLE_TAB_TTL_MS) {
        void this.close(tab)
      }
    }
    this.stopIdleSweeperIfEmpty()
  }

  private hasTabsForWorker(worker: Worker): boolean {
    for (const tab of this.tabs.values()) {
      if (tab.worker === worker) return true
    }
    return false
  }

  private releaseWorkerIfIdle(worker: Worker) {
    if ((worker.activeTurns ?? 0) > 0 || this.hasTabsForWorker(worker)) return
    if (this.workers.get(worker.scope.sessionId) === worker) {
      this.workers.delete(worker.scope.sessionId)
    }
    const profile = worker.profile
    worker.profile = undefined
    void worker.partitionLease?.release(profile)
  }

  private enforceTabCaps(worker: Worker) {
    this.sweepIdleTabs()
    const workerTabs = [...this.tabs.values()].filter(t => t.worker === worker)
    if (workerTabs.length >= MAX_TABS_PER_WORKER) {
      const candidate = workerTabs
        .filter(t => !t.state.owner && t.state.id !== worker.current)
        .sort((a, b) => a.lastActivityAt - b.lastActivityAt)[0]
      if (!candidate) {
        throw uiError('page', new Error(`单个会话最多打开 ${MAX_TABS_PER_WORKER} 个网页标签，请先关闭不需要的页面`))
      }
      void this.close(candidate)
    }
    if (this.tabs.size >= MAX_GLOBAL_TABS) {
      const candidate = [...this.tabs.values()]
        .filter(t => !t.state.owner && (t.worker !== worker || t.state.id !== worker.current))
        .sort((a, b) => {
          const idleDiff = (a.worker.activeTurns > 0 ? 1 : 0) - (b.worker.activeTurns > 0 ? 1 : 0)
          return idleDiff !== 0 ? idleDiff : a.lastActivityAt - b.lastActivityAt
        })[0]
      if (!candidate) {
        throw uiError('page', new Error(`园区同时打开的网页标签已达上限（${MAX_GLOBAL_TABS}），请先关闭不需要的页面`))
      }
      void this.close(candidate)
    }
  }

  private bind(tab: Tab, guest: WebContents) {
    tab.guest = guest
    const state = tab.state
    const update = () => {
      if (guest.isDestroyed() || !this.tabs.has(state.id)) return
      tab.lastActivityAt = Date.now()
      Object.assign(state, {
        title: guest.getTitle(), url: guest.getURL(), loading: guest.isLoadingMainFrame(),
        canGoBack: guest.navigationHistory.canGoBack(), canGoForward: guest.navigationHistory.canGoForward()
      })
      this.publishCoalesced()
    }
    guest.setWindowOpenHandler(({ url }) => {
      // Never forward an untrusted window.open to the desktop shell.
      if (tab.worker.scope.available() && this.tabs.has(state.id)) {
        try { void guest.loadURL(webUrl(url)).catch(() => {}) } catch { /* invalid destination */ }
      }
      return { action: 'deny' }
    })
    guest.on('will-attach-webview', event => event.preventDefault())
    guest.on('will-navigate', (event, url) => {
      try { webUrl(url) } catch { event.preventDefault() }
    })
    guest.on('will-frame-navigate', event => {
      if (event.isMainFrame) {
        try { webUrl(event.url) } catch { event.preventDefault() }
      } else if (!isAllowedGuestSubframeUrl(event.url)) {
        event.preventDefault()
      }
    })
    guest.on('will-redirect', (event, url, _inPlace, main) => {
      if (main) {
        try { webUrl(url) } catch { event.preventDefault() }
      } else if (!isAllowedGuestSubframeUrl(url)) {
        event.preventDefault()
      }
    })
    // Let about:blank finish before loadURL installs its navigation listeners.
    guest.once('did-stop-loading', () => {
      tab.attached?.(guest)
      delete tab.attached
    })
    guest.on('did-start-loading', () => { delete state.error; update() })
    guest.on('did-stop-loading', update)
    guest.on('did-navigate', update)
    guest.on('did-navigate-in-page', update)
    guest.on('page-title-updated', update)
    guest.on('did-fail-load', (_event, code, reason, _url, main) => {
      if (main && code !== -3) { state.error = reason; update() }
    })
    guest.on('render-process-gone', () => this.close(tab))
    guest.once('destroyed', () => this.close(tab))
  }

  private async create(worker: Worker, owner = false) {
    if (!this.host || this.host.isDestroyed()) throw uiError('window', new Error('请先打开园区窗口'))
    this.enforceTabCaps(worker)
    if (!worker.profile) {
      const electronSession = (await import('electron')).session
      const profile = worker.profile = electronSession.fromPartition(worker.partition, { cache: false })
      if (!configuredSessions.has(profile)) {
        configuredSessions.add(profile)
        profile.setPermissionRequestHandler((_guest, _permission, respond) => respond(false))
        profile.setPermissionCheckHandler(() => false)
        profile.on('will-download', event => event.preventDefault())
      }
    }
    const { sessionId, taskId, spaceKey } = worker.scope
    const state: BrowserPage = {
      id: randomUUID(), sessionId, taskId, spaceKey, partition: worker.partition,
      url: 'about:blank', title: '', loading: true, owner, canGoBack: false, canGoForward: false
    }
    const tab: Tab = { state, worker, lastActivityAt: Date.now() }
    const ready = new Promise<WebContents | undefined>(resolve => { tab.attached = resolve })
    const timeout = setTimeout(() => tab.attached?.(), 12000)
    this.tabs.set(state.id, tab)
    this.ensureIdleSweeper()
    this.publishNow()
    const guest = await ready
    clearTimeout(timeout)
    if (!guest || guest.isDestroyed()) {
      await this.close(tab)
      throw uiError('page', new Error('园区网页未能挂载'))
    }
    worker.current = state.id
    return tab
  }

  private close(tab: Tab) {
    if (!this.tabs.delete(tab.state.id)) return
    tab.attached?.()
    if (tab.worker.current === tab.state.id) {
      tab.worker.current = [...this.tabs.values()].find(t => t.worker === tab.worker)?.state.id
    }
    this.stopIdleSweeperIfEmpty()
    this.publishNow()
    if (tab.guest && !tab.guest.isDestroyed()) tab.guest.close({ waitForBeforeUnload: false })
    const disposed = tab.automation?.dispose()
    this.releaseWorkerIfIdle(tab.worker)
    return disposed
  }

  private async openForOwner(taskId: string, input: string) {
    const scope = this.bossScope?.(taskId)
    if (!scope) throw uiError('chat', new Error('老板会话已不可用'))
    const url = webUrl(input)
    const worker = this.workerFor(scope)
    return this.enqueue(worker, async () => {
      if (!scope.available() || !this.bossScope?.(taskId)) throw uiError('chat', new Error('老板会话已不可用'))
      const tab = await this.create(worker, true)
      if (!scope.available() || !this.bossScope?.(taskId)) {
        await this.close(tab)
        throw uiError('chat', new Error('老板会话已不可用'))
      }
      // Report navigation failures through the tab's did-fail-load event.
      void tab.guest!.loadURL(url).catch(() => {})
      return tab.state.id
    })
  }

  private async userAction(id: string, action: BrowserAction, url?: string) {
    const tab = this.tabs.get(id)
    if (!tab || !tab.worker.scope.available()) throw uiError('pageClosed', new Error('网页已关闭'))
    tab.lastActivityAt = Date.now()
    if (action === 'close') return this.close(tab)
    if (action === 'take') {
      tab.state.owner = true
      delete tab.detachedAt
      const automation = tab.automation
      delete tab.automation
      await automation?.dispose()
      this.publishNow()
      return
    }
    if (!tab.state.owner) throw uiError('take', new Error('请先接手操作'))
    if (action === 'release') {
      tab.state.owner = false
      if (tab.worker.activeTurns === 0) tab.detachedAt = Date.now()
      if (this.bossScope?.(tab.state.taskId)) tab.worker.current = id
      this.publishNow()
      return
    }
    const guest = tab.guest
    if (!guest || guest.isDestroyed()) throw uiError('pageWait', new Error('网页尚未就绪'))
    if (action === 'navigate') {
      if (!this.bossScope?.(tab.state.taskId)) throw uiError('chat', new Error('老板会话已不可用'))
      void guest.loadURL(webUrl(url)).catch(() => {})
    } else if (action === 'reload') guest.reload()
    else if (action === 'back') guest.navigationHistory.goBack()
    else if (action === 'forward') guest.navigationHistory.goForward()
    else throw uiError('pageAction', new Error('不支持的网页操作'))
  }

  private workerFor(scope: BrowserScope) {
    this.prune()
    const previous = this.workers.get(scope.sessionId)
    if (previous && (previous.scope.account !== scope.account || previous.scope.taskId !== scope.taskId ||
        previous.scope.spaceKey !== scope.spaceKey)) this.remove(previous)
    let worker = this.workers.get(scope.sessionId)
    if (!worker) {
      const partitionLease = acquireEphemeralPartition(WORKER_PARTITION_PREFIX)
      worker = {
        scope,
        partition: partitionLease.name,
        partitionLease,
        activeTurns: 0,
        tail: Promise.resolve()
      }
      this.workers.set(scope.sessionId, worker)
    }
    return worker
  }

  private enqueue<T>(worker: Worker, command: () => Promise<T>) {
    const result = worker.tail.then(command)
    worker.tail = result.then(() => {}, () => {})
    return result
  }

  private scopeKeyOf(scope: BrowserScope) {
    return JSON.stringify([scope.sessionId, scope.spaceKey, scope.taskId, scope.account])
  }

  hasOpenPages(taskId: string): boolean {
    for (const tab of this.tabs.values()) {
      if (tab.state.taskId === taskId && tab.worker.scope.available()) return true
    }
    return false
  }

  peekCli(scope: BrowserScope) {
    if (!scope.available()) return undefined
    const scopeKey = this.scopeKeyOf(scope)
    const tracked = this.sessionScopes.get(scope.sessionId)
    if (!tracked || tracked.scopeKey !== scopeKey) return undefined
    return this.transport.peekCli(scopeKey)
  }

  closeSession(sessionId: string) {
    const tracked = this.sessionScopes.get(sessionId)
    if (tracked) {
      this.transport.closeSession(tracked.scopeKey)
      this.sessionScopes.delete(sessionId)
    }
    const worker = this.workers.get(sessionId)
    if (worker) this.remove(worker)
  }

  openTurn(scope: BrowserScope, codex: boolean) {
    const scopeKey = this.scopeKeyOf(scope)
    const prevScope = this.sessionScopes.get(scope.sessionId)
    if (prevScope && prevScope.scopeKey !== scopeKey) {
      this.transport.revoke(prevScope.scopeKey)
    }
    this.sessionScopes.set(scope.sessionId, { scopeKey, scope })
    const worker = this.workerFor(scope)
    // Manual tabs share the direct chat's partition, without replacing an active turn's grant.
    worker.scope = scope
    worker.activeTurns += 1
    for (const tab of this.tabs.values()) {
      if (tab.worker === worker) delete tab.detachedAt
    }
    let revoked = false
    const check = () => {
      if (revoked || worker.scope !== scope || !scope.available() || !scope.active()) {
        throw uiError('spaceChanged', new Error('执行会话已结束或权限已变化'))
      }
    }
    const run = (cmd: BrowserCommand) => this.enqueue(worker, () => this.execute(worker, cmd, check))
    const grant = codex ? undefined : this.transport.grant(scopeKey, run)
    if (grant && this.started) {
      void this.transport.start().catch(error => {
        console.error('[iipark-browser] Lazy transport start failed:', error)
      })
    }
    return {
      cli: grant?.cli, tools: codex ? [browserTool(run)] : undefined,
      revoke: () => {
        if (revoked) return
        revoked = true
        grant?.revoke()
        worker.activeTurns = Math.max(0, worker.activeTurns - 1)
        if (worker.scope !== scope) return
        const now = Date.now()
        for (const tab of this.tabs.values()) {
          if (tab.worker !== worker) continue
          void tab.automation?.dispose()
          delete tab.automation
          if (worker.activeTurns === 0 && !tab.state.owner) {
            tab.detachedAt = now
          }
        }
        if (worker.activeTurns === 0 && !this.hasTabsForWorker(worker)) {
          void worker.tail.then(() => {
            if (worker.scope === scope) {
              this.releaseWorkerIfIdle(worker)
            }
          })
        }
      }
    }
  }

  private async execute(worker: Worker, cmd: BrowserCommand, check: () => void) {
    check()
    const info = ({state, guest}: Tab) => ({
      page: state.id,
      title: truncateBrowserText(guest?.getTitle() || state.title, MAX_TAB_TITLE_CHARS),
      url: truncateBrowserText(guest?.getURL() || state.url, MAX_TAB_URL_CHARS),
      current: worker.current === state.id
    })
    const own = [...this.tabs.values()].filter(tab => tab.worker === worker)
    if (own.some(t => t.state.owner)) throw new Error('用户正在操作，请等用户交还网页后再继续。')
    if (cmd.action === 'tabList') return capBrowserPayload(own.map(info))
    const url = cmd.action === 'goto' || (cmd.action === 'tabNew' && cmd.url) ? webUrl(cmd.url) : undefined
    const tab = cmd.action === 'tabNew' || (cmd.action === 'goto' && !cmd.page && !worker.current)
      ? await this.create(worker) : this.tabs.get(cmd.page ?? worker.current ?? '')
    check()
    if (!tab || tab.worker !== worker || !tab.guest || tab.guest.isDestroyed()) throw new Error('当前会话没有此页面，请先打开网址')
    if (tab.state.owner) throw new Error('用户正在操作此页面')
    tab.lastActivityAt = Date.now()
    const guest = tab.guest
    const access = () => {
      check()
      if (tab.state.owner || !this.tabs.has(tab.state.id)) throw new Error('用户已接管或关闭页面')
    }
    switch (cmd.action) {
      case 'tabNew': case 'goto':
        if (url) await guest.loadURL(url)
        break
      case 'tabSwitch': worker.current = tab.state.id; break
      case 'tabClose': await this.close(tab); return { closed: true }
      case 'back': guest.navigationHistory.goBack(); break
      case 'forward': guest.navigationHistory.goForward(); break
      case 'reload': guest.reload(); break
      case 'screenshot': {
        // capturePage can return the previous composited frame for hidden guests.
        const debug = guest.debugger
        const attachedHere = !debug.isAttached()
        if (attachedHere) debug.attach('1.3')
        try {
          const wantPng = cmd.format === 'png'
          const { data } = await debug.sendCommand(
            'Page.captureScreenshot',
            wantPng ? { format: 'png' } : { format: 'jpeg', quality: 75 }
          )
          access()
          return { image: data, mimeType: (wantPng ? 'image/png' : 'image/jpeg') as 'image/png' | 'image/jpeg' }
        } finally {
          if (attachedHere && !guest.isDestroyed() && debug.isAttached()) debug.detach()
        }
      }
      default: {
        // Mouse presses can commit an unfinished IME candidate on the host.
        if (this.composing && ['click', 'fill', 'type', 'select', 'keypress'].includes(cmd.action)) {
          throw new Error('用户正在用输入法编辑文字，请稍后再操作网页')
        }
        tab.automation ??= new PageAutomation(guest, this.getBinary(), this.dataDir)
        const value = await tab.automation.run(automationArgs(cmd))
        access()
        return capBrowserPayload(value)
      }
    }
    access()
    return capBrowserPayload(info(tab))
  }

  private remove(worker: Worker) {
    this.workers.delete(worker.scope.sessionId)
    const tracked = this.sessionScopes.get(worker.scope.sessionId)
    if (tracked && tracked.scopeKey === this.scopeKeyOf(worker.scope)) {
      this.transport.closeSession(tracked.scopeKey)
      this.sessionScopes.delete(worker.scope.sessionId)
    }
    for (const tab of [...this.tabs.values()]) if (tab.worker === worker) void this.close(tab)
    const profile = worker.profile
    worker.profile = undefined
    void worker.partitionLease?.release(profile)
  }

  prune() {
    for (const [sessionId, tracked] of this.sessionScopes.entries()) {
      if (!tracked.scope.available()) {
        this.transport.closeSession(tracked.scopeKey)
        this.sessionScopes.delete(sessionId)
      }
    }
    for (const worker of [...this.workers.values()]) if (!worker.scope.available()) this.remove(worker)
    this.sweepIdleTabs()
    this.transport.sweepIdleGrants()
  }

  async dispose() {
    if (this.publishTimer) {
      clearTimeout(this.publishTimer)
      this.publishTimer = undefined
    }
    if (this.idleSweepTimer) {
      clearInterval(this.idleSweepTimer)
      this.idleSweepTimer = undefined
    }
    this.sessionScopes.clear()
    this.transport.dispose()
    this.ipcMain?.removeHandler(IIPARK_IPC.BROWSER_PAGES)
    this.ipcMain?.removeHandler(IIPARK_IPC.BROWSER_OPEN)
    this.ipcMain?.removeHandler(IIPARK_IPC.BROWSER_ACTION)
    await Promise.all(Array.from(this.tabs.values(), tab => this.close(tab)))
    const remainingWorkers = [...this.workers.values()]
    this.workers.clear()
    await Promise.all(remainingWorkers.map(worker => {
      const profile = worker.profile
      worker.profile = undefined
      return worker.partitionLease?.release(profile)
    }))
    this.started = false
  }
}
