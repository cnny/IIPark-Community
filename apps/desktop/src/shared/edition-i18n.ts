import type { CompleteCatalog, MessageCatalog } from './i18n.js'

// Editions may supply their own namespaced catalogs by replacing this module.
export const editionCatalogs: readonly MessageCatalog[] = []

// Unprefixed notice names point to complete, parameter-free rows owned by the edition.
// Keep literal keys (satisfies, not a Record annotation) for the IPC contract.
export const editionMainNotices = Object.freeze({} as const satisfies CompleteCatalog)
