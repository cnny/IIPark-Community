import type { Locale, TemplateParams } from '@iipark/protocol/i18n'
import { createTranslator, type MessageCatalog } from './i18n-core.js'
import { editionMainCatalogs } from './edition-i18n.js'
import { languageMessages } from './messages/language.js'
import { commonMessages } from './messages/common.js'
import { appMessages } from './messages/app.js'
import { providersMessages } from './messages/providers.js'
import { mainMessages } from './messages/main.js'

// Shared message namespaces needed by the Electron main process.
// Keeps pure renderer catalogs (campus, people, chat, meetings, settings, work,
// git, workspace, projects, browser, and renderer-only edition UI strings) out
// of dist/main/index.js without maintaining a brittle hardcoded key list.
export const mainSharedCatalogs: readonly MessageCatalog[] = [
  languageMessages,
  commonMessages,
  appMessages,
  providersMessages,
  mainMessages,
  ...editionMainCatalogs
]

let mainSharedTranslator: ReturnType<typeof createTranslator> | undefined

export function translateMainShared(
  locale: Locale,
  key: string,
  params?: TemplateParams,
  fallback?: string
): string {
  mainSharedTranslator ??= createTranslator(mainSharedCatalogs)
  return mainSharedTranslator(locale, key, params, fallback)
}
