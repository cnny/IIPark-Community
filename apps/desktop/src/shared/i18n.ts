import { DEFAULT_LOCALE, formatTemplate, type Locale, type TemplateParams } from '@iipark/protocol'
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

export type MessageCatalog = Readonly<Record<string, Partial<Record<Locale, string>>>>
export type CompleteCatalog = Readonly<Record<string, Record<Locale, string>>>
export type Translate = (key: string, params?: TemplateParams, fallback?: string) => string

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

export function createTranslator(modules: readonly MessageCatalog[]) {
  const messages = new Map<string, MessageCatalog[string]>()
  for (const catalog of modules) {
    for (const [key, translations] of Object.entries(catalog)) {
      if (messages.has(key)) throw new Error('Duplicate translation key: ' + key)
      messages.set(key, translations)
    }
  }
  return (locale: Locale, key: string, params?: TemplateParams, fallback?: string): string => {
    const row = messages.get(key)
    const template = [row?.[locale], row?.[DEFAULT_LOCALE], row?.['zh-CN'], fallback]
      .find(value => value?.trim())
    return formatTemplate(template ?? key, params)
  }
}

export const translate = createTranslator(catalogs)
