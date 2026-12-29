import { LocaleSchema, normalizeLocale } from '@iipark/protocol'
import type { IpcMain, SystemPreferences } from 'electron'
import { IIPARK_IPC, type LanguageSnapshot } from '../shared/iipark-api.js'
import type { LanguagePreference } from '../shared/types.js'
import { setMainLocale, t } from './i18n.js'
import { createTrustedIpc, type MainFrameGuard } from './ipc-guard.js'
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
    register(ipc: Pick<IpcMain, 'handle'>, isMainFrame?: MainFrameGuard) {
      const guarded = isMainFrame ? createTrustedIpc(ipc, isMainFrame) : ipc
      guarded.handle(IIPARK_IPC.LANGUAGE_GET, () => refresh())
      guarded.handle(IIPARK_IPC.LANGUAGE_SET, async (_, input: unknown) => {
        const value = input === 'system' ? input : LocaleSchema.safeParse(input).data
        if (!value) throw new Error(t('language.saveError'))
        await settings.update({ language: value })
        return refresh()
      })
    }
  }
}

// macOS posts a local locale notification; skip the 5s polling timer when
// native subscription is active so macOS idle/App Nap is not woken unnecessarily.
// Focus and renderer languagechange cover active windows; non-macOS falls back
// to an unref'd polling timer to cover tray-only applications.
export function watchSystemLanguage(
  refresh: () => void,
  mac?: Pick<SystemPreferences, 'subscribeLocalNotification' | 'unsubscribeLocalNotification'>
) {
  const id = mac?.subscribeLocalNotification('NSCurrentLocaleDidChangeNotification', refresh)
  const timer = id !== undefined ? undefined : setInterval(refresh, 5000)
  timer?.unref()
  refresh()
  return () => {
    if (timer) clearInterval(timer)
    if (id !== undefined) mac?.unsubscribeLocalNotification(id)
  }
}
