import { LocaleSchema, normalizeLocale } from '@iipark/protocol'
import type { IpcMain, SystemPreferences } from 'electron'
import { IIPARK_IPC, type LanguageSnapshot } from '../shared/iipark-api.js'
import type { LanguagePreference } from '../shared/types.js'
import { setMainLocale, t } from './i18n.js'
import type { SettingsStore } from './settings/store.js'

// Only the main process chooses the effective language. Keep windows on the
// same revision, even when an IPC reply races a change in a different window.
export function createMainLanguage(
  settings: SettingsStore,
  readSystem: () => readonly string[],
  publish: (state: LanguageSnapshot) => void
) {
  let lastSystem = normalizeLocale()
  function resolve(preference: LanguagePreference) {
    if (preference !== 'system') return preference
    try {
      lastSystem = normalizeLocale(readSystem().join(','))
    } catch {
      // Keep the previous result if a system query fails during wake or shutdown.
    }
    return lastSystem
  }
  const preference = settings.getSync().language
  let current: LanguageSnapshot = { preference, locale: setMainLocale(resolve(preference)), revision: 0 }
  function refresh(next = current.preference) {
    const locale = resolve(next)
    if (next !== current.preference || locale !== current.locale) {
      setMainLocale(locale)
      current = { preference: next, locale, revision: current.revision + 1 }
      publish(current)
    }
    return current
  }
  const dispose = settings.onLanguageChange(refresh)
  return {
    refresh: () => refresh(),
    dispose,
    register(ipc: Pick<IpcMain, 'handle'>) {
      ipc.handle(IIPARK_IPC.LANGUAGE_GET, () => refresh())
      ipc.handle(IIPARK_IPC.LANGUAGE_SET, async (_, input: unknown) => {
        const value = input === 'system' ? input : LocaleSchema.safeParse(input).data
        if (!value) throw new Error(t('language.saveError'))
        await settings.update({ language: value })
        return refresh()
      })
    }
  }
}

// macOS posts a local locale notification. Focus and renderer languagechange
// cover active windows, while the timer also covers a tray-only application.
export function watchSystemLanguage(
  refresh: () => void,
  mac?: Pick<SystemPreferences, 'subscribeLocalNotification' | 'unsubscribeLocalNotification'>
) {
  const timer = setInterval(refresh, 5000)
  timer.unref()
  const id = mac?.subscribeLocalNotification('NSCurrentLocaleDidChangeNotification', refresh)
  refresh()
  return () => {
    clearInterval(timer)
    if (id !== undefined) mac?.unsubscribeLocalNotification(id)
  }
}
