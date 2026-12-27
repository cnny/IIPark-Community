import { t, useLanguage } from './i18n.js'
import { defaultShortcuts, type ShortcutAction } from '../../shared/shortcuts.js'
import { useIIParkState } from './store.js'

const keyNames: Record<string, string> = {
  get Space() { return t('settings.space') }, Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", Minus: '−',
  Equal: '=', Backquote: '`', BracketLeft: '[', BracketRight: ']', Backslash: '\\'
}
const macModifiers: Record<string, string> = { Meta: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧' }

export function shortcutParts(binding: string, isMac: boolean) {
  if (!binding) return []
  return binding.split('+').map(key =>
    (isMac ? macModifiers[key] : undefined) ?? keyNames[key] ?? key.replace(/^(Key|Digit)/, ''))
}

export function shortcutFromEvent(event: KeyboardEvent) {
  return [event.ctrlKey && 'Ctrl', event.metaKey && 'Meta', event.altKey && 'Alt',
    event.shiftKey && 'Shift', event.code].filter(Boolean).join('+')
}

export function useShortcuts() {
  useLanguage()
  const isMac = !!useIIParkState(s => s.appInfo?.isMac)
  const shortcuts = useIIParkState(s => s.settings?.shortcuts) ?? defaultShortcuts(isMac)
  const label = (action: ShortcutAction) => shortcutParts(shortcuts[action], isMac).join(isMac ? '' : '+')
  const title = (action: ShortcutAction, text: string) => shortcuts[action] ? text + ' · ' + label(action) : text
  return { isMac, shortcuts, label, title }
}
