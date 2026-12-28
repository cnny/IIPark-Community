import { ipcError, useLocalizedError } from '../state/useLocalizedError.js'
import { useLanguage } from '../state/i18n.js'
import {
  BookOpen, CornerDownLeft, Crown, DoorOpen, FolderOpen, Map, MessageCircle, MessagesSquare,
  Monitor, RotateCcw, Settings, UserRoundCheck, UserRoundPlus, UsersRound
} from 'lucide-react'
import { useState, type KeyboardEvent } from 'react'
import {
  defaultShortcuts, shortcutActions, shortcutError, shortcutLabels, type ShortcutAction
} from '../../shared/shortcuts.js'
import type { UpdateAppSettingsPatch } from '../../shared/types.js'
import { shortcutFromEvent, shortcutParts, useShortcuts } from '../state/shortcuts.js'
import { useIIParkState, useIIParkStore } from '../state/store.js'

const groups = [
  { name: 'settings.daily', actions: ['secretary', 'audience', 'computer', 'projects', 'meetings', 'hire'] },
  { name: 'settings.navigation', actions: ['overview', 'office', 'rooms', 'staff', 'library', 'settings'] }
] as const

const icons = {
  secretary: MessageCircle, audience: UserRoundCheck, computer: Monitor, projects: FolderOpen,
  meetings: MessagesSquare, hire: UserRoundPlus, overview: Map, office: Crown, rooms: DoorOpen,
  staff: UsersRound, library: BookOpen, settings: Settings
}

export function ShortcutSettings() {
  const { t } = useLanguage()
  const store = useIIParkStore()
  const settings = useIIParkState(s => s.settings)
  const { shortcuts, isMac, label } = useShortcuts()
  const [recording, setRecording] = useState<ShortcutAction>()
  const [error, setError] = useLocalizedError()
  const [saving, setSaving] = useState(false)
  const defaults = defaultShortcuts(isMac)
  const modified = settings?.sendKey === 'cmd_enter' || shortcutActions.some(id => shortcuts[id] !== defaults[id])
  const sendCombo = isMac ? '⌘ Enter' : 'Ctrl + Enter'

  function record(id?: ShortcutAction) {
    setError('')
    setRecording(id)
  }

  async function save(patch: UpdateAppSettingsPatch) {
    record()
    setSaving(true)
    try {
      await store.updateSettings(patch)
    } catch (err) {
      setError(err instanceof Error ? ipcError(err) : translate => translate('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  function capture(event: KeyboardEvent<HTMLButtonElement>, id: ShortcutAction) {
    if (recording !== id || event.key === 'Tab') return
    event.stopPropagation()
    event.preventDefault()
    if (event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') return record()
    if (['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) return
    const binding = event.key === 'Backspace' || event.key === 'Delete' ? '' : shortcutFromEvent(event.nativeEvent)
    if (binding === shortcuts[id]) return record()
    const message = shortcutError(binding)
    if (message) return setError(translate => translate(message))
    const conflict = binding && shortcutActions.find(other => shortcuts[other] === binding)
    if (conflict) return setError(translate => translate('settings.conflict', { value: translate(shortcutLabels[conflict]) }))
    void save({ shortcuts: { ...shortcuts, [id]: binding } })
  }

  return <div className="shortcut-settings">
    <div className="shortcut-help">
      <p id="shortcut-hint" role="status" className={error ? 'danger' : undefined}>
        {error || (recording ? t('settings.record') :
          saving ? t('common.saving') : t('settings.edit'))}
      </p>
      <button type="button" className="small ghost" disabled={!settings || !modified || saving}
        onClick={() => void save({ shortcuts: defaults, sendKey: 'enter' })}>
        <RotateCcw size={14} />{t('settings.reset')}
      </button>
    </div>
    <div className="shortcut-groups">
      {groups.map(group => <section key={group.name}>
        <h3>{t(group.name)}</h3>
        {group.actions.map(id => {
          const Icon = icons[id]
          const active = recording === id
          return <button key={id} type="button" className="shortcut-row" disabled={!settings || saving}
            aria-label={t(shortcutLabels[id]) + ' · ' + (active ? t('settings.press') : label(id) || t('settings.unset'))}
            aria-describedby="shortcut-hint" aria-pressed={active}
            title={shortcuts[id] === defaults[id] ? t('settings.edit') : t('common.default') + ' · ' + shortcutParts(defaults[id], isMac).join(' ')}
            onClick={() => record(active ? undefined : id)}
            onBlur={() => { if (active) record() }}
            onKeyDown={event => capture(event, id)}>
            <Icon size={16} />
            {t(shortcutLabels[id])}
            <span className="shortcut-keys">
              {active ? t('settings.press') : !shortcuts[id] ? t('settings.unset') :
                <span dir="ltr">{shortcutParts(shortcuts[id], isMac).map(key => <kbd key={key}>{key}</kbd>)}</span>}
            </span>
          </button>
        })}
      </section>)}
    </div>
    <div className="shortcut-send">
      <div>
        <h3><CornerDownLeft size={16} />{t('settings.send')}</h3>
        <small><bdi dir="ltr">{settings?.sendKey === 'cmd_enter' ? 'Enter' : 'Shift + Enter'}</bdi> {t('settings.newline')}</small>
      </div>
      <div role="group" aria-label={t('settings.send')}>
        {(['enter', 'cmd_enter'] as const).map(sendKey => <button key={sendKey} type="button"
          aria-pressed={settings?.sendKey === sendKey} disabled={!settings || saving}
          onClick={() => { if (settings?.sendKey !== sendKey) void save({ sendKey }) }}>
          {sendKey === 'enter' ? 'Enter' : sendCombo}
        </button>)}
      </div>
    </div>
  </div>
}
