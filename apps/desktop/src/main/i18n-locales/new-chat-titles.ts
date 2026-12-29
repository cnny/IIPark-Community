import type { Locale } from '@iipark/protocol/i18n'

// Single source of truth for default new-chat titles across all supported locales
// so isDefaultNewChatTitle() runs in O(1) without eagerly loading all 25 locale files.
export const NEW_CHAT_TITLES: Readonly<Record<Locale, string>> = {
  en: "New Chat",
  "zh-CN": "新对话",
  "zh-TW": "新對話",
  ja: "新規チャット",
  ko: "새 채팅",
  es: "Nuevo chat",
  fr: "Nouveau chat",
  de: "Neuer Chat",
  "pt-BR": "Novo Chat",
  ru: "Новый чат",
  it: "Nuova chat",
  ar: "دردشة جديدة",
  hi: "नई चैट",
  id: "Obrolan baru",
  ms: "Sembang baharu",
  vi: "Trò chuyện mới",
  th: "แชตใหม่",
  tr: "Yeni sohbet",
  nl: "Nieuwe chat",
  pl: "Nowy czat",
  uk: "Новий чат",
  he: "שיחה חדשה",
  bn: "নতুন চ্যাট",
  ur: "نئی گفتگو",
  fa: "گفتگوی جدید",
  fil: "Bagong chat",
}
