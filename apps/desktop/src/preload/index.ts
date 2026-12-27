import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { editionLogin } from './edition-login.js'
import { ACCOUNTS_UPDATED, IIPARK_IPC, PROVIDERS_UPDATED, QUOTA_UPDATED, type IIParkDesktopApi } from '../shared/iipark-api.js'

window.addEventListener('compositionstart', () => ipcRenderer.send(IIPARK_IPC.BROWSER_COMPOSING, true), true)
window.addEventListener('compositionend', () => ipcRenderer.send(IIPARK_IPC.BROWSER_COMPOSING, false), true)

type Panel = IIParkDesktopApi['panel']
const panelCall = <K extends keyof Panel>(method: K) =>
  (...args: Parameters<Panel[K]>) => ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_PANEL, method, ...args)

const api: IIParkDesktopApi = {
  ...editionLogin,
  panel: {
    roots: panelCall('roots'),
    list: panelCall('list'),
    search: panelCall('search'),
    preview: panelCall('preview'),
    release: panelCall('release'),
    changes: panelCall('changes'),
    diff: panelCall('diff'),
    action: panelCall('action'),
    commit: panelCall('commit'),
    message: panelCall('message'),
    remote: panelCall('remote'),
    history: panelCall('history'),
    historyDiff: panelCall('historyDiff'),
    compare: panelCall('compare'),
    apply: panelCall('apply')
  },
  browser: {
    pages: () => ipcRenderer.invoke(IIPARK_IPC.BROWSER_PAGES),
    open: (taskId, url) => ipcRenderer.invoke(IIPARK_IPC.BROWSER_OPEN, taskId, url),
    onChange: cb => {
      const listener = (_: unknown, pages: Parameters<typeof cb>[0]) => cb(pages)
      ipcRenderer.on(IIPARK_IPC.BROWSER_CHANGED, listener)
      return () => { ipcRenderer.removeListener(IIPARK_IPC.BROWSER_CHANGED, listener) }
    },
    action: (id, action, url) => ipcRenderer.invoke(IIPARK_IPC.BROWSER_ACTION, id, action, url)
  },
  updates: {
    status: () => ipcRenderer.invoke(IIPARK_IPC.UPDATE_STATUS),
    check: () => ipcRenderer.invoke(IIPARK_IPC.UPDATE_CHECK),
    restart: () => ipcRenderer.invoke(IIPARK_IPC.UPDATE_RESTART),
    onChange: cb => {
      const listener = (_: unknown, state: Parameters<typeof cb>[0]) => cb(state)
      ipcRenderer.on(IIPARK_IPC.UPDATE_CHANGED, listener)
      return () => { ipcRenderer.removeListener(IIPARK_IPC.UPDATE_CHANGED, listener) }
    }
  },
  app: {
    info: () => ipcRenderer.invoke(IIPARK_IPC.APP_INFO),
    memoryHeadroom: () => {
      const memory = process.getSystemMemoryInfo()
      // Linux MemAvailable already accounts for the page cache. macOS reports
      // reclaimable file-backed and purgeable pages separately from free pages.
      const available = process.platform === 'linux' ? memory.available
        : process.platform === 'darwin' ? memory.free + memory.fileBacked + memory.purgeable
          : memory.free
      return memory.total > 0 && Number.isFinite(available) && available >= 0
        ? Math.min(1, available / memory.total) : 1
    },
    ...(process.platform === 'darwin' ? { locate: () => ipcRenderer.invoke(IIPARK_IPC.APP_LOCATE) } : {})
  },

  company: {
    snapshot: (spaceKey) => ipcRenderer.invoke(IIPARK_IPC.COMPANY_SNAPSHOT, spaceKey),
    command: (query) => ipcRenderer.invoke(IIPARK_IPC.COMPANY_COMMAND, query),
    taskDetail: (spaceKey, taskId) => ipcRenderer.invoke(IIPARK_IPC.COMPANY_TASK_DETAIL, spaceKey, taskId),
    robotTrace: (spaceKey, taskId, robotId) =>
      ipcRenderer.invoke(IIPARK_IPC.COMPANY_ROBOT_TRACE, spaceKey, taskId, robotId),
    onEvent: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload)
      ipcRenderer.on(IIPARK_IPC.COMPANY_EVENT, listener)
      return () => {
        ipcRenderer.removeListener(IIPARK_IPC.COMPANY_EVENT, listener)
      }
    }
  },

  skills: {
    list: space => ipcRenderer.invoke(IIPARK_IPC.SKILLS_LIST, space),
    installs: (space, action) => ipcRenderer.invoke(IIPARK_IPC.SKILLS_INSTALLS, space, action),
    change: (space, action) => ipcRenderer.invoke(IIPARK_IPC.SKILLS_CHANGE, space, action)
  },
  projects: {
    list: (spaceKey) => ipcRenderer.invoke(IIPARK_IPC.PROJECTS_LIST, spaceKey),
    create: (input) => ipcRenderer.invoke(IIPARK_IPC.PROJECTS_CREATE, input),
    update: (id, patch) => ipcRenderer.invoke(IIPARK_IPC.PROJECTS_UPDATE, id, patch),
    delete: (id) => ipcRenderer.invoke(IIPARK_IPC.PROJECTS_DELETE, id),
    pickFolder: () => ipcRenderer.invoke(IIPARK_IPC.PROJECTS_PICK_FOLDER)
  },

  providers: {
    list: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_LIST, opts),
    catalog: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_CATALOG, opts),
    capabilities: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_CAPABILITIES, opts),
    accounts: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_ACCOUNTS, opts),
    selectAccount: (input) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_SELECT_ACCOUNT, input),
    addAccount: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_ADD_ACCOUNT, input),
    reauthenticateAccount: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_REAUTHENTICATE_ACCOUNT, input),
    finishLogin: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_FINISH_LOGIN, input),
    cancelLogin: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_CANCEL_LOGIN, input),
    renameAccount: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_RENAME_ACCOUNT, input),
    removeAccount: input => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_REMOVE_ACCOUNT, input),
    onAccounts: cb => {
      const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) => cb(state)
      ipcRenderer.on(ACCOUNTS_UPDATED, listener)
      return () => { ipcRenderer.removeListener(ACCOUNTS_UPDATED, listener) }
    },
    onProviderUpdate: cb => {
      const listener = (_event: Electron.IpcRendererEvent, update: Parameters<typeof cb>[0]) => cb(update)
      ipcRenderer.on(PROVIDERS_UPDATED, listener)
      return () => { ipcRenderer.removeListener(PROVIDERS_UPDATED, listener) }
    },
    onQuota: cb => {
      const listener = (_event: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) => cb(state)
      ipcRenderer.on(QUOTA_UPDATED, listener)
      return () => { ipcRenderer.removeListener(QUOTA_UPDATED, listener) }
    },
    onInstallProgress: cb => {
      const listener = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]) => cb(progress)
      ipcRenderer.on(IIPARK_IPC.PROVIDERS_INSTALL_PROGRESS, listener)
      return () => { ipcRenderer.removeListener(IIPARK_IPC.PROVIDERS_INSTALL_PROGRESS, listener) }
    },
    toggle: (kind, enabled, options) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_TOGGLE, kind, enabled,
      options?.requestInstall === true ? { requestInstall: true } : undefined),
    runAction: (input) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_RUN_ACTION, input),
    quota: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_QUOTA, opts),
    refreshQuota: (opts) => ipcRenderer.invoke(IIPARK_IPC.PROVIDERS_REFRESH_QUOTA, opts)
  },

  language: {
    get: () => ipcRenderer.invoke(IIPARK_IPC.LANGUAGE_GET),
    set: preference => ipcRenderer.invoke(IIPARK_IPC.LANGUAGE_SET, preference),
    onChange: cb => {
      const listener = (_: unknown, state: Parameters<typeof cb>[0]) => cb(state)
      ipcRenderer.on(IIPARK_IPC.LANGUAGE_CHANGED, listener)
      return () => { ipcRenderer.removeListener(IIPARK_IPC.LANGUAGE_CHANGED, listener) }
    }
  },
  settings: {
    get: () => ipcRenderer.invoke(IIPARK_IPC.SETTINGS_GET),
    update: (patch) => ipcRenderer.invoke(IIPARK_IPC.SETTINGS_UPDATE, patch)
  },

  sessions: {
    list: (spaceKey) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_LIST, spaceKey),
    openBossChat: (spaceKey, agentType) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_OPEN_BOSS_CHAT, spaceKey, agentType),
    readWorkItem: (sessionId, entryId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_READ_WORK_ITEM, sessionId, entryId),
    listWorkItems: space => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_LIST_WORK_ITEMS, space),
    updateDelivery: (id, itemId, version, action) =>
      ipcRenderer.invoke(IIPARK_IPC.SESSIONS_UPDATE_DELIVERY, id, itemId, version, action),
    readBossReply: (sessionId, messageId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_READ_BOSS_REPLY, sessionId, messageId),
    setBossProject: (sessionId, projectId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_SET_BOSS_PROJECT, sessionId, projectId),
    manageEmployeeChat: (spaceKey, botId, sessionId, change) =>
      ipcRenderer.invoke(IIPARK_IPC.SESSIONS_MANAGE_EMPLOYEE_CHAT, spaceKey, botId, sessionId, change),
    createEmployeeChat: (spaceKey, botId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_CREATE_EMPLOYEE_CHAT, spaceKey, botId),
    openHomeChat: (spaceKey, botId, expectedId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_OPEN_HOME_CHAT, spaceKey, botId, expectedId),
    get: (sessionId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_GET, sessionId),
    previewImage: (sessionId, path) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_PREVIEW_IMAGE, sessionId, path),
    previewVisualization: (sessionId, path) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_PREVIEW_VISUALIZATION, sessionId, path),
    previewToolApp: (sessionId, callId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_PREVIEW_TOOL_APP, sessionId, callId),
    send: (input) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_SEND, input),
    compact: id => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_COMPACT, id),
    fork: id => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_FORK, id),
    abort: (sessionId) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_ABORT, sessionId),
    respondApproval: (input) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_RESPOND_APPROVAL, input),
    respondQuestion: (input) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_RESPOND_QUESTION, input),
    switchConfig: (sessionId, patch) => ipcRenderer.invoke(IIPARK_IPC.SESSIONS_SWITCH_CONFIG, sessionId, patch),
    onEvent: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: Parameters<typeof cb>[0]) => cb(payload)
      ipcRenderer.on(IIPARK_IPC.SESSIONS_EVENT, listener)
      return () => {
        ipcRenderer.removeListener(IIPARK_IPC.SESSIONS_EVENT, listener)
      }
    }
  },

  workspace: {
    pathForFile: file => webUtils.getPathForFile(file),
    saveClipboardImage: (input) => ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_SAVE_CLIPBOARD_IMAGE, input),
    saveAttachmentFile: file => ipcRenderer.invoke(
      IIPARK_IPC.WORKSPACE_SAVE_ATTACHMENT_FILE, webUtils.getPathForFile(file), file.type
    ),
    searchFiles: (kind, cwd, query) => ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_SEARCH_FILES, kind, cwd, query),
    readFile: (workspacePath, filePath) =>
      ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_READ_FILE, workspacePath, filePath),
    openExternal: (url) => ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_OPEN_EXTERNAL, url),
    revealInFinder: (targetPath) => ipcRenderer.invoke(IIPARK_IPC.WORKSPACE_REVEAL_IN_FINDER, targetPath)
  }
}

contextBridge.exposeInMainWorld('iipark', api)
