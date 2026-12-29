import type { Locale, TemplateParams } from '@iipark/protocol/i18n'
import { createTranslator, type CompleteCatalog, type MessageCatalog, type Translate } from './i18n-core.js'
import { editionCatalogs } from './edition-i18n.js'
import { commonMessages } from './messages/common.js'
import { appMessages } from './messages/app.js'
import { settingsMessages } from './messages/settings.js'
import { providersMessages } from './messages/providers.js'
import { campusMessages } from './messages/campus.js'
import { peopleMessages } from './messages/people.js'
import { mainMessages } from './messages/main.js'
import { workMessages } from './messages/work.js'
import { chatMessages } from './messages/chat.js'
import { meetingsMessages } from './messages/meetings.js'
import { gitMessages } from './messages/git.js'
import { workspaceMessages } from './messages/workspace.js'
import { projectsMessages } from './messages/projects.js'
import { browserMessages } from './messages/browser.js'
import { languageMessages } from './messages/language.js'

export { createTranslator, type CompleteCatalog, type MessageCatalog, type Translate }

export const catalogs: readonly MessageCatalog[] = [
  languageMessages,
  commonMessages,
  appMessages,
  settingsMessages,
  providersMessages,
  campusMessages,
  peopleMessages,
  mainMessages,
  workMessages,
  chatMessages,
  meetingsMessages,
  gitMessages,
  workspaceMessages,
  projectsMessages,
  browserMessages,
  ...editionCatalogs
]

// In Node / tests / dev, all catalogs are synchronously resident.
// In Vite production builds, scripts/vite-plugins.mjs replaces this module with
// a per-locale async chunk loader where only 'en' is eagerly bundled.
export function isLocaleLoaded(_locale: Locale): boolean {
  return true
}

export function ensureLocaleLoaded(_locale: Locale): Promise<void> {
  return Promise.resolve()
}

let cachedTranslate: ReturnType<typeof createTranslator> | undefined

export function translate(locale: Locale, key: string, params?: TemplateParams, fallback?: string): string {
  cachedTranslate ??= createTranslator(catalogs)
  return cachedTranslate(locale, key, params, fallback)
}
