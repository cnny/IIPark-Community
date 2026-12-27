import { z } from 'zod';

function option<C extends string>(
  code: C, label: string, nativeLabel: string, intlLocale: string, dir: 'ltr' | 'rtl' = 'ltr',
) {
  return { code, label, nativeLabel, htmlLang: code, intlLocale, dir };
}

// The schema, settings choices and system language matching all use this list.
export const SUPPORTED_LOCALES = [
  option('en', 'English', 'English', 'en-US'),
  option('zh-CN', 'Simplified Chinese', '简体中文', 'zh-CN'),
  option('zh-TW', 'Traditional Chinese', '繁體中文', 'zh-TW'),
  option('ja', 'Japanese', '日本語', 'ja-JP'),
  option('ko', 'Korean', '한국어', 'ko-KR'),
  option('es', 'Spanish', 'Español', 'es-ES'),
  option('fr', 'French', 'Français', 'fr-FR'),
  option('de', 'German', 'Deutsch', 'de-DE'),
  option('pt-BR', 'Portuguese (Brazil)', 'Português (Brasil)', 'pt-BR'),
  option('ru', 'Russian', 'Русский', 'ru-RU'),
  option('it', 'Italian', 'Italiano', 'it-IT'),
  option('ar', 'Arabic', 'العربية', 'ar-SA', 'rtl'),
  option('hi', 'Hindi', 'हिन्दी', 'hi-IN'),
  option('id', 'Indonesian', 'Bahasa Indonesia', 'id-ID'),
  option('ms', 'Malay', 'Bahasa Melayu', 'ms-MY'),
  option('vi', 'Vietnamese', 'Tiếng Việt', 'vi-VN'),
  option('th', 'Thai', 'ไทย', 'th-TH'),
  option('tr', 'Turkish', 'Türkçe', 'tr-TR'),
  option('nl', 'Dutch', 'Nederlands', 'nl-NL'),
  option('pl', 'Polish', 'Polski', 'pl-PL'),
  option('uk', 'Ukrainian', 'Українська', 'uk-UA'),
  option('he', 'Hebrew', 'עברית', 'he-IL', 'rtl'),
  option('bn', 'Bengali', 'বাংলা', 'bn-BD'),
  option('ur', 'Urdu', 'اردو', 'ur-PK', 'rtl'),
  option('fa', 'Persian', 'فارسی', 'fa-IR', 'rtl'),
  option('fil', 'Filipino', 'Filipino', 'fil-PH'),
] as const;

export type Locale = typeof SUPPORTED_LOCALES[number]['code'];
export type LocaleOption = ReturnType<typeof option<Locale>>;
export const SUPPORTED_LOCALE_CODES: readonly Locale[] = SUPPORTED_LOCALES.map(opt => opt.code);
export const LocaleSchema = z.enum(SUPPORTED_LOCALE_CODES as [Locale, ...Locale[]]);
export const DEFAULT_LOCALE = 'en' as const;
export const LOCALE_STORAGE_KEY = 'iipark.locale';

const byLanguage = new Map(SUPPORTED_LOCALES.map(({code}) => [code.split('-')[0], code]));

// Keep invalid settings distinct from a deliberate choice of English.
export function matchLocale(input: unknown): Locale | undefined {
  if (typeof input !== 'string') return;
  for (const part of input.split(',')) {
    const tag = part.split(/[;.@]/)[0].trim().replace(/_/g, '-');
    if (!tag) continue;
    try {
      // Canonicalizes deprecated subtags such as iw, in and tl.
      const { language, script, region } = new Intl.Locale(tag);
      if (language === 'zh') {
        if (script === 'Hant') return 'zh-TW';
        if (script === 'Hans') return 'zh-CN';
        return region && ['TW', 'HK', 'MO'].includes(region) ? 'zh-TW' : 'zh-CN';
      }
      const code = byLanguage.get(language);
      if (code) return code;
    } catch {
      // Invalid or unsupported system tags must not hide the next preference.
    }
  }
}

export function normalizeLocale(input?: string | null): Locale {
  return matchLocale(input) ?? DEFAULT_LOCALE;
}

export function getLocaleOption(locale: Locale): LocaleOption {
  return SUPPORTED_LOCALES.find(opt => opt.code === locale) ?? SUPPORTED_LOCALES[0];
}

export type TemplateParams = Record<string, string | number | boolean | null | undefined>;

export function formatTemplate(template: string, params?: TemplateParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => {
    const value = Object.hasOwn(params, key) ? params[key] : undefined;
    return value === null || value === undefined ? '' : String(value);
  });
}

export function pickLocaleText<T>(locale: Locale, map: Record<Locale, T>): T {
  return map[locale] ?? map[DEFAULT_LOCALE];
}
