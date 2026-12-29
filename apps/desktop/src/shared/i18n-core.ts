import { DEFAULT_LOCALE, formatTemplate, type Locale, type TemplateParams } from '@iipark/protocol/i18n'

export type MessageCatalog = Readonly<Record<string, Partial<Record<Locale, string>>>>
export type CompleteCatalog = Readonly<Record<string, Record<Locale, string>>>
export type Translate = (key: string, params?: TemplateParams, fallback?: string) => string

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
