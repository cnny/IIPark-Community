import { formatTemplate } from '@iipark/protocol'
import type { Menu, MenuItemConstructorOptions as Item, MessageBoxOptions, Tray } from 'electron'
import type { CliDependency } from './agents/cli-installer.js'
import { productName } from './edition.js'
import { getMainLocale, subscribeMainLocale, t, tMain, type MainTranslationKey } from './i18n.js'
import { nativeLabels } from './native-messages.js'

export const windowTitle = () => productName + ' — ' + t('app.workspace')
export const briefingText = () => nativeLabels[getMainLocale()].briefing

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

// Preserve role actions and system shortcuts. Never replace labels in user data.
function brand(key: MainTranslationKey) {
  return tMain(key).replace('IIPark', productName)
}

export function applicationMenu(mac: boolean): Item[] {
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
      { role: 'toggleDevTools', label: tMain('menu.devTools') }, separator,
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
    host.install(track(host.build(applicationMenu(host.mac))))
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
