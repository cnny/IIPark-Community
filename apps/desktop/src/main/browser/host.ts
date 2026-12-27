import { uiError, uiHandlers } from '../ui-error.js'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { sep } from 'node:path'
import { ipcMain, session, type BrowserWindow, type IpcMainInvokeEvent, type Session, type WebContents } from 'electron'
import { IIPARK_IPC } from '../../shared/iipark-api.js'
import type { BrowserAction, BrowserPage } from '../../shared/browser.js'
import { automationArgs, browserTool, type BrowserAccess, type BrowserCommand, type BrowserScope } from './commands.js'
import { BrowserTransport } from './transport.js'
import { PageAutomation } from './automation.js'

interface Worker {
  scope: BrowserScope
  partition: string
  profile?: Session
  current?: string
  tail: Promise<void>
}

interface Tab {
  worker: Worker
  state: BrowserPage
  guest?: WebContents
  attached?: (guest?: WebContents) => void
  automation?: PageAutomation
}

function browserBinary() {
  const target = process.platform === 'win32' ? 'win32-' + process.arch + '-msvc'
    : process.platform === 'linux' ? 'linux-' + process.arch + '-gnu' : 'darwin-' + process.arch
  const executable = process.platform === 'win32' ? 'agent-browser.exe' : 'agent-browser'
  return createRequire(import.meta.url).resolve('@agent-browser/cli-' + target + '/bin/' + executable)
    .replace(sep + 'app.asar' + sep, sep + 'app.asar.unpacked' + sep)
}

function webUrl(input?: string) {
  const url = URL.parse(input || '')
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw uiError('url', new Error('仅支持不含账号密码的 HTTP 或 HTTPS 网页'))
  }
  return url.href
}

// Desktop guests live in the renderer like Orca. Only the host resolves a page
// to its webContents. Neither a CLI caller nor a remote page selects a guest ID.
export class EmployeeBrowser implements BrowserAccess {
  private readonly workers = new Map<string, Worker>()
  private readonly tabs = new Map<string, Tab>()
  private readonly transport = new BrowserTransport()
  private readonly binary = browserBinary()
  private host?: WebContents
  private composing = false

  constructor(
    private readonly dataDir: string,
    private readonly bossScope?: (taskId: string) => BrowserScope | undefined
  ) {}

  async start() {
    await this.transport.start()
    const ui = uiHandlers(ipcMain)
    const trusted = (e: IpcMainInvokeEvent) => {
      if (e.sender !== this.host || e.senderFrame !== this.host.mainFrame) throw uiError('access', new Error('无权操作此页面'))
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
    const host = this.host = window.webContents
    this.composing = false
    host.ipc.on(IIPARK_IPC.BROWSER_COMPOSING, (event, composing) => {
      if (host === this.host && event.senderFrame === host.mainFrame) this.composing = composing === true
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
      this.host = undefined
      for (const tab of this.tabs.values()) this.close(tab)
    })
  }

  private pages() {
    return [...this.tabs.values()].filter(t => t.worker.scope.available()).map(t => t.state)
  }

  private publish() {
    if (this.host && !this.host.isDestroyed()) this.host.send(IIPARK_IPC.BROWSER_CHANGED, this.pages())
  }

  private bind(tab: Tab, guest: WebContents) {
    tab.guest = guest
    const state = tab.state
    const update = () => {
      if (guest.isDestroyed() || !this.tabs.has(state.id)) return
      Object.assign(state, {
        title: guest.getTitle(), url: guest.getURL(), loading: guest.isLoadingMainFrame(),
        canGoBack: guest.navigationHistory.canGoBack(), canGoForward: guest.navigationHistory.canGoForward()
      })
      this.publish()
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
    guest.on('will-redirect', (event, url, _inPlace, main) => {
      if (main) try { webUrl(url) } catch { event.preventDefault() }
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
    if (!worker.profile) {
      const profile = worker.profile = session.fromPartition(worker.partition)
      profile.setPermissionRequestHandler((_guest, _permission, respond) => respond(false))
      profile.setPermissionCheckHandler(() => false)
      profile.on('will-download', event => event.preventDefault())
    }
    const { sessionId, taskId, spaceKey } = worker.scope
    const state: BrowserPage = {
      id: randomUUID(), sessionId, taskId, spaceKey, partition: worker.partition,
      url: 'about:blank', title: '', loading: true, owner, canGoBack: false, canGoForward: false
    }
    const tab: Tab = { state, worker }
    const ready = new Promise<WebContents | undefined>(resolve => { tab.attached = resolve })
    const timeout = setTimeout(() => tab.attached?.(), 12000)
    this.tabs.set(state.id, tab)
    this.publish()
    const guest = await ready
    clearTimeout(timeout)
    if (!guest || guest.isDestroyed()) {
      this.close(tab)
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
    this.publish()
    if (tab.guest && !tab.guest.isDestroyed()) tab.guest.close({ waitForBeforeUnload: false })
    return tab.automation?.dispose()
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
    if (action === 'close') return this.close(tab)
    if (action === 'take') {
      tab.state.owner = true
      const automation = tab.automation
      delete tab.automation
      await automation?.dispose()
      this.publish()
      return
    }
    if (!tab.state.owner) throw uiError('take', new Error('请先接手操作'))
    if (action === 'release') {
      tab.state.owner = false
      if (this.bossScope?.(tab.state.taskId)) tab.worker.current = id
      this.publish()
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
    const worker: Worker = this.workers.get(scope.sessionId) ?? {
      scope, partition: 'iipark-worker-' + randomUUID(), tail: Promise.resolve()
    }
    this.workers.set(scope.sessionId, worker)
    return worker
  }

  private enqueue<T>(worker: Worker, command: () => Promise<T>) {
    const result = worker.tail.then(command)
    worker.tail = result.then(() => {}, () => {})
    return result
  }

  openTurn(scope: BrowserScope, codex: boolean) {
    const worker = this.workerFor(scope)
    // Manual tabs share the direct chat's partition, without replacing an active turn's grant.
    worker.scope = scope
    let revoked = false
    const check = () => {
      if (revoked || worker.scope !== scope || !scope.available() || !scope.active()) {
        throw uiError('spaceChanged', new Error('执行会话已结束或权限已变化'))
      }
    }
    const run = (cmd: BrowserCommand) => this.enqueue(worker, () => this.execute(worker, cmd, check))
    const grant = codex ? undefined : this.transport.grant(run)
    return {
      cli: grant?.cli, tools: codex ? [browserTool(run)] : undefined,
      revoke: () => {
        revoked = true
        grant?.revoke()
        if (worker.scope !== scope) return
        for (const tab of this.tabs.values()) {
          if (tab.worker !== worker) continue
          void tab.automation?.dispose()
          delete tab.automation
        }
        if (!worker.current) void worker.tail.then(() => {
          if (worker.scope === scope && !worker.current && this.workers.get(scope.sessionId) === worker) {
            this.workers.delete(scope.sessionId)
          }
        })
      }
    }
  }

  private async execute(worker: Worker, cmd: BrowserCommand, check: () => void) {
    check()
    const info = ({state, guest}: Tab) => ({
      page: state.id, title: guest?.getTitle() || state.title, url: guest?.getURL() || state.url,
      current: worker.current === state.id
    })
    const own = [...this.tabs.values()].filter(tab => tab.worker === worker)
    if (own.some(t => t.state.owner)) throw new Error('用户正在操作，请等用户交还网页后再继续。')
    if (cmd.action === 'tabList') return own.map(info)
    const url = cmd.action === 'goto' || (cmd.action === 'tabNew' && cmd.url) ? webUrl(cmd.url) : undefined
    const tab = cmd.action === 'tabNew' || (cmd.action === 'goto' && !cmd.page && !worker.current)
      ? await this.create(worker) : this.tabs.get(cmd.page ?? worker.current ?? '')
    check()
    if (!tab || tab.worker !== worker || !tab.guest || tab.guest.isDestroyed()) throw new Error('当前会话没有此页面，请先打开网址')
    if (tab.state.owner) throw new Error('用户正在操作此页面')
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
          const { data } = await debug.sendCommand('Page.captureScreenshot', { format: 'png' })
          access()
          return { image: data }
        } finally {
          if (attachedHere && !guest.isDestroyed() && debug.isAttached()) debug.detach()
        }
      }
      default: {
        // Mouse presses can commit an unfinished IME candidate on the host.
        if (this.composing && ['click', 'fill', 'type', 'select', 'keypress'].includes(cmd.action)) {
          throw new Error('用户正在用输入法编辑文字，请稍后再操作网页')
        }
        tab.automation ??= new PageAutomation(guest, this.binary, this.dataDir)
        const value = await tab.automation.run(automationArgs(cmd))
        access()
        return value
      }
    }
    access()
    return info(tab)
  }

  private remove(worker: Worker) {
    this.workers.delete(worker.scope.sessionId)
    for (const tab of this.tabs.values()) if (tab.worker === worker) void this.close(tab)
  }

  prune() {
    for (const worker of this.workers.values()) if (!worker.scope.available()) this.remove(worker)
  }

  async dispose() {
    this.transport.dispose()
    ipcMain.removeHandler(IIPARK_IPC.BROWSER_PAGES)
    ipcMain.removeHandler(IIPARK_IPC.BROWSER_OPEN)
    ipcMain.removeHandler(IIPARK_IPC.BROWSER_ACTION)
    await Promise.all(Array.from(this.tabs.values(), tab => this.close(tab)))
    this.workers.clear()
  }
}
