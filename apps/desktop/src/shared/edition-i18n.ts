import type { CompleteCatalog, MessageCatalog } from './i18n-core.js'

// Editions may supply their own namespaced catalogs by replacing this module.
export const editionCatalogs: readonly MessageCatalog[] = []

// Subset of edition catalogs needed by the main process (notices + main service labels).
export const editionMainCatalogs: readonly MessageCatalog[] = []

// Unprefixed notice names point to complete, parameter-free rows owned by the edition.
// Keep literal keys (satisfies, not a Record annotation) for the IPC contract.
export const editionMainNotices = /* @__PURE__ */ Object.freeze({} as const satisfies CompleteCatalog)
