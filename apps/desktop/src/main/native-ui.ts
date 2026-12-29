import { formatTemplate } from '@iipark/protocol'
import type { Menu, MenuItemConstructorOptions as Item, MessageBoxOptions, Tray } from 'electron'
import type { CliDependency } from './agents/cli-installer.js'
import { productName } from './edition.js'
import { getMainLocale, subscribeMainLocale, t, tMain, type MainTranslationKey } from './i18n.js'
import { nativeLabels } from './native-messages.js'

export const windowTitle = () => productName + ' — ' + t('app.workspace')
export const briefingText = () => nativeLabels[getMainLocale()].briefing

export function installPrompt(name: string, dependency?: CliDependency): MessageBoxOptions {
  const labels = nativeLabels[getMainLocale()]
  return {
    type: 'question',
    title: labels.install,
    message: formatTemplate(labels.installQuestion, { name }),
    ...(dependency && { detail: labels.installSummary }),
    buttons: [t('common.cancel'), labels.install, labels.details],
    defaultId: 0, cancelId: 0, noLink: true
  }
}

// The detailed confirmation is shown only on request.
export function installDialog(
  name: string, source: string, target: string, dependency?: CliDependency
): MessageBoxOptions {
  const labels = nativeLabels[getMainLocale()]
  const details = [labels.source + '  ' + source, labels.destination + '  ' + target, labels.verify]
  if (dependency) details.unshift(formatTemplate(labels.dependency, dependency))
  return {
    type: 'question',
    title: t('providers.install'),
    message: tMain('provider.action.installTitle', { name }),
    detail: details.join('\n'),
    buttons: [t('common.cancel'), labels.install],
    defaultId: 0, cancelId: 0, noLink: true
  }
}

export function worktreeSetupApprovalDialog(projectName: string, setupCommand: string): MessageBoxOptions {
  const zh = getMainLocale().startsWith('zh')
  const safeName = projectName.trim() || (zh ? '此项目' : 'this project')
  const trimmedCmd = setupCommand.trim()
  const preview = trimmedCmd.length > 600 ? trimmedCmd.slice(0, 599) + '…' : trimmedCmd
  return {
    type: 'warning',
    title: zh ? '确认允许工作树初始化命令' : 'Confirm Worktree Setup Command',
    message: zh
      ? `是否允许项目「${safeName}」在创建工作树时运行以下本地命令？`
      : `Allow project "${safeName}" to run this local command when creating worktrees?`,
    detail: (zh
      ? '该命令会在每次新建 Git 工作树时在本地执行，仅在你信任此命令时确认：\n\n'
      : 'This command runs locally whenever a new Git worktree is created. Confirm only if you trust this command:\n\n')
      + preview,
    buttons: [t('common.cancel'), zh ? '确认允许' : 'Confirm & Allow'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

export function sensitiveAgentConfigDialog(changes: readonly string[]): MessageBoxOptions {
  const zh = getMainLocale().startsWith('zh')
  const preview = changes.slice(0, 6).join('\n')
  const more = changes.length > 6 ? `\n… (+${changes.length - 6})` : ''
  return {
    type: 'warning',
    title: zh ? '确认更改代理可执行配置' : 'Confirm Agent Executable Configuration',
    message: zh
      ? '是否允许保存并检测新的代理可执行路径、PATH 或自定义 ACP 命令？'
      : 'Allow saving and probing new or modified agent executables, PATH, or custom ACP commands?',
    detail: (zh
      ? '以下配置会直接影响园区启动的本地命令，仅在你信任这些路径和命令时确认：\n\n'
      : 'These settings control local commands launched by the desktop app. Confirm only if you trust these paths and commands:\n\n')
      + preview + more,
    buttons: [t('common.cancel'), zh ? '确认保存' : 'Confirm & Save'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

// Preserve role actions and system shortcuts. Never replace labels in user data.
function brand(key: MainTranslationKey) {
  return tMain(key).replace('IIPark', productName)
}

export function applicationMenu(mac: boolean, allowDevTools = true): Item[] {
  const labels = nativeLabels[getMainLocale()]
  const separator: Item = { type: 'separator' }
  const quit: Item = { role: 'quit', label: brand('menu.quit') }
  const close: Item = { role: 'close', label: tMain('menu.close') }
  const about: Item = { role: 'about', label: brand('menu.about') }
  const appMenu: Item = {
    label: productName,
    submenu: [
      about, separator, { role: 'services', label: labels.services }, separator,
      { role: 'hide', label: brand('menu.hide') },
      { role: 'hideOthers', label: tMain('menu.hideOthers') },
      { role: 'unhide', label: tMain('menu.showAll') },
      separator, quit
    ]
  }
  const edit: Item[] = [
    { role: 'undo', label: tMain('menu.undo') },
    { role: 'redo', label: tMain('menu.redo') }, separator,
    { role: 'cut', label: tMain('menu.cut') },
    { role: 'copy', label: tMain('menu.copy') },
    { role: 'paste', label: tMain('menu.paste') }
  ]
  if (mac) edit.push({ role: 'pasteAndMatchStyle', label: labels.pasteAndMatchStyle })
  edit.push({ role: 'delete', label: labels.delete }, { role: 'selectAll', label: tMain('menu.selectAll') })
  if (mac) edit.push(separator, { role: 'startSpeaking', label: labels.startSpeaking },
    { role: 'stopSpeaking', label: labels.stopSpeaking })
  const windowItems: Item[] = [{ role: 'minimize', label: tMain('menu.minimize') }]
  if (mac) windowItems.push({ role: 'zoom', label: tMain('menu.zoom') }, separator,
    { role: 'front', label: tMain('menu.front') })
  windowItems.push(close)
  return [
    mac ? appMenu : { label: labels.file, submenu: [about, separator, quit] },
    { label: tMain('menu.edit'), submenu: edit },
    { label: tMain('menu.view'), submenu: [
      { role: 'reload', label: tMain('menu.reload') },
      { role: 'forceReload', label: tMain('menu.forceReload') },
      ...(allowDevTools ? [{ role: 'toggleDevTools', label: tMain('menu.devTools') } as Item] : []),
      separator,
      { role: 'resetZoom', label: tMain('menu.resetZoom') },
      { role: 'zoomIn', label: tMain('menu.zoomIn') },
      { role: 'zoomOut', label: tMain('menu.zoomOut') }, separator,
      { role: 'togglefullscreen', label: tMain('menu.fullScreen') }
    ] },
    { role: 'windowMenu', label: tMain('menu.window'), submenu: windowItems }
  ]
}

export function trayMenu(open: () => void): Item[] {
  return [
    { label: brand('tray.open'), click: open },
    { type: 'separator' },
    { label: brand('tray.quit'), role: 'quit' }
  ]
}

interface NativeHost {
  mac: boolean
  allowDevTools?: boolean
  build(items: Item[]): Menu
  install(menu: Menu): void
  createTray(): Pick<Tray, 'setContextMenu' | 'setToolTip' | 'destroy'>
  updateTitles(title: string): void
  open(): void
}

// Replacing a menu while the OS is tracking it can lose the selected action.
// Wait until all visible submenus close, then apply only the latest locale.
export function bindNativeLanguage(host: NativeHost, showTray: boolean) {
  const open = new Set<Menu>()
  let tray: ReturnType<NativeHost['createTray']> | undefined
  let pending = false
  let disposed = false
  function track(menu: Menu) {
    menu.on('menu-will-show', () => open.add(menu))
    menu.on('menu-will-close', () => {
      open.delete(menu)
      if (pending) setImmediate(() => { if (pending && !open.size && !disposed) rebuild() })
    })
    for (const item of menu.items) if (item.submenu) track(item.submenu)
    return menu
  }
  function rebuild() {
    pending = open.size > 0
    if (pending) return
    host.install(track(host.build(applicationMenu(host.mac, host.allowDevTools ?? true))))
    if (showTray) {
      try {
        tray ??= host.createTray()
        tray.setToolTip(brand('tray.localMode'))
        tray.setContextMenu(track(host.build(trayMenu(host.open))))
      } catch {
        // A desktop without a system tray must still be able to open the app.
        console.warn('[i18n] System tray unavailable')
      }
    } else {
      tray?.destroy()
      tray = undefined
    }
  }
  function update() {
    host.updateTitles(windowTitle())
    rebuild()
  }
  update()
  const stop = subscribeMainLocale(update)
  return {
    setTrayVisible(visible: boolean) {
      if (visible === showTray) return
      showTray = visible
      rebuild()
    },
    dispose() {
      disposed = true
      stop()
      open.clear()
      tray?.destroy()
    }
  }
}
