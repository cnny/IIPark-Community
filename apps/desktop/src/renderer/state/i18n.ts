import { useSyncExternalStore } from 'react'
import { getLocaleOption, normalizeLocale, SUPPORTED_LOCALES, type Locale, type LocaleOption } from '@iipark/protocol/i18n'
import { ensureLocaleLoaded, isLocaleLoaded, translate, type Translate } from '../../shared/i18n.js'
import type { IIParkDesktopApi, LanguageSnapshot } from '../../shared/iipark-api.js'
import type { LanguagePreference } from '../../shared/types.js'

export type { LanguagePreference } from '../../shared/types.js'
export type { Locale, LocaleOption } from '@iipark/protocol/i18n'

type Bridge = IIParkDesktopApi['language']
type Root = Pick<HTMLElement, 'lang' | 'dir'>

export function createLanguageClient(systemLanguages: readonly string[]) {
  const listeners = new Set<() => void>()
  let bridge: Bridge | undefined
  let root: Root | undefined
  const notify = () => {
    for (const fn of listeners) {
      try { fn() } catch { console.warn('[i18n] Language listener failed') }
    }
  }
  const setLanguage = async (preference: LanguagePreference): Promise<void> => {
    if (!bridge) throw new Error(state.t('language.saveError'))
    const next = await bridge.set(preference)
    if (!isLocaleLoaded(next.locale)) await ensureLocaleLoaded(next.locale)
    apply(next)
  }
  const view = ({ locale, preference, revision }: LanguageSnapshot) => {
    const { dir, htmlLang, intlLocale } = getLocaleOption(locale)
    const t: Translate = (key, params, fallback) => translate(locale, key, params, fallback)
    const languages: readonly LocaleOption[] = SUPPORTED_LOCALES
    return { locale, preference, revision, dir, htmlLang, intlLocale, languages, setLanguage, t }
  }
  let current: LanguageSnapshot = {
    locale: normalizeLocale(systemLanguages.join(',')),
    preference: 'system',
    revision: -1
  }
  let state = view(current)
  function scheduleLocaleLoad(locale: Locale, revision: number) {
    if (isLocaleLoaded(locale)) return
    void ensureLocaleLoaded(locale).then(() => {
      // Only re-emit if this locale/revision is still the active snapshot.
      if (current.locale === locale && current.revision === revision) {
        state = view(current)
        notify()
      }
    }).catch(() => {
      console.warn('[i18n] Failed to load locale bundle:', locale)
    })
  }
  scheduleLocaleLoad(current.locale, current.revision)
  function apply(next: LanguageSnapshot) {
    // A delayed startup read or save reply cannot rewind a newer broadcast.
    if (next.revision <= current.revision) return
    current = next
    state = view(next)
    if (root) {
      root.lang = state.htmlLang
      root.dir = state.dir
    }
    notify()
    scheduleLocaleLoad(next.locale, next.revision)
  }
  const refresh = async () => {
    if (!bridge) return
    const next = await bridge.get()
    if (!isLocaleLoaded(next.locale)) await ensureLocaleLoaded(next.locale)
    apply(next)
  }
  return {
    getSnapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => { listeners.delete(fn) }
    },
    setLanguage,
    refresh,
    connect(api: Bridge | undefined, element: Root) {
      bridge = api
      root = element
      root.lang = state.htmlLang
      root.dir = state.dir
      const stop = api?.onChange(apply)
      return () => {
        stop?.()
        bridge = undefined
        root = undefined
      }
    }
  }
}

export const languageClient = createLanguageClient(typeof navigator === 'undefined' ? [] : navigator.languages)
export const { getSnapshot: getLanguage, subscribe: subscribeLanguage, setLanguage } = languageClient
export const t: Translate = (...args) => getLanguage().t(...args)

/**
 * SettingsModal: import { useLanguage, type LanguagePreference } from '../state/i18n.js'
 * const { preference, locale, languages, setLanguage, t, dir } = useLanguage()
 * await setLanguage('system') // or a languages[i].code
 * t('language.current', { language: languages.find(x => x.code === locale)?.nativeLabel })
 */
export function useLanguage() {
  return useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage)
}
