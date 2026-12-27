export const shortcutLabels = {
  secretary: 'app.callSecretary',
  audience: 'app.audience',
  computer: 'app.computer',
  projects: 'app.projects',
  meetings: 'app.meetings',
  hire: 'app.staff',
  overview: 'app.overview',
  office: 'app.office',
  rooms: 'app.rooms',
  staff: 'app.searchStaff',
  library: 'app.library',
  settings: 'common.settings'
}

export type ShortcutAction = keyof typeof shortcutLabels
export type Shortcuts = Record<ShortcutAction, string>
export const shortcutActions = Object.keys(shortcutLabels) as ShortcutAction[]

// Store physical key codes in modifier order. An empty binding disables the action.
export function defaultShortcuts(isMac: boolean): Shortcuts {
  const mod = isMac ? 'Meta+' : 'Ctrl+'
  return {
    secretary: mod + 'KeyK',
    audience: 'Space',
    computer: mod + 'KeyJ',
    projects: mod + 'KeyP',
    meetings: mod + 'Shift+KeyM',
    hire: mod + 'Shift+KeyH',
    overview: mod + 'Digit1',
    office: mod + 'Digit2',
    rooms: mod + 'Digit3',
    staff: mod + 'Digit4',
    library: mod + 'KeyL',
    settings: mod + 'Comma'
  }
}

const reserved = new Set([
  'Meta+KeyQ', 'Meta+KeyH', 'Meta+Alt+KeyH', 'Meta+KeyM', 'Meta+Space', 'Ctrl+Space',
  'Ctrl+Meta+KeyF', 'Meta+Alt+KeyI', 'Meta+Alt+Shift+KeyV', 'Ctrl+Shift+KeyI',
  'Ctrl+KeyY', 'Alt+F4', 'F5', 'F11', 'F12'
])

export function shortcutError(binding: string): string | undefined {
  if (!binding || binding === 'Space') return
  if (reserved.has(binding) || /^(Ctrl|Meta)\+(Key[ACRVWXZ]|Digit0|Minus|Equal|Shift\+(Key[RZ]|Equal))$/.test(binding)) {
    return 'settings.reserved'
  }
  if (!/^(Ctrl\+)?(Meta\+)?(Alt\+)?(Shift\+)?(Key[A-Z]|Digit\d|F[1-9]|F1[0-2]|Space|Comma|Period|Slash|Semicolon|Quote|Minus|Equal|Backquote|BracketLeft|BracketRight|Backslash)$/.test(binding) ||
      !/^(Ctrl\+|Meta\+|Alt\+|F\d)/.test(binding)) {
    return 'settings.combo'
  }
}

export function readShortcuts(value: unknown, base: Shortcuts): Shortcuts {
  if (!value || typeof value !== 'object') return { ...base }
  const next = { ...base }
  const used = new Set<string>()
  for (const action of shortcutActions) {
    const binding = (value as Partial<Shortcuts>)[action] ?? base[action]
    if (typeof binding !== 'string' || shortcutError(binding) || used.has(binding)) return { ...base }
    if (binding) used.add(binding)
    next[action] = binding
  }
  return next
}
