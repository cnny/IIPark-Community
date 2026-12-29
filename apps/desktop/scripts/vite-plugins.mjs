import { realpathSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { DEFAULT_LOCALE, SUPPORTED_LOCALE_CODES } from '@iipark/protocol/i18n'

const KATEX_CSS_RE = /katex(?:\.min)?\.css(?:$|\?)/i
const FONT_FACE_RE = /@font-face\s*\{[^}]*\}/g
const LEGACY_FONT_SRC_RE = /,?\s*url\([^)]+\.(?:woff|ttf)(?:[?#][^)]*)?\)\s*(?:format\([^)]*\))?/gi
const VIRTUAL_LOCALE_PREFIX = 'virtual:iipark-i18n/locale/'
const RESOLVED_VIRTUAL_LOCALE_PREFIX = '\0' + VIRTUAL_LOCALE_PREFIX

/**
 * Strip legacy `.woff` and `.ttf` fallbacks from KaTeX `@font-face` rules whenever
 * a `.woff2` source is present. Electron 45's Chromium engine always loads `.woff2`,
 * eliminating 40 dead font files (~800 KB) from `dist/renderer/assets/`.
 */
export function stripLegacyKatexFonts(css) {
  return css.replace(FONT_FACE_RE, block => {
    if (!/\.woff2(?:[?#)'"\s]|$)/i.test(block)) return block
    return block
      .replace(LEGACY_FONT_SRC_RE, '')
      .replace(/src:\s*,/g, 'src:')
  })
}

export function katexWoff2OnlyPlugin() {
  return {
    name: 'iipark-katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!KATEX_CSS_RE.test(id)) return null
      const next = stripLegacyKatexFonts(code)
      return next === code ? null : { code: next, map: null }
    }
  }
}

/**
 * Vite build plugin that transposes `src/shared/i18n.ts`'s composed catalogs
 * (Community + edition catalogs, dynamically discovered at build time with zero
 * hardcoding) from key-major into 26 lazy per-locale virtual chunks.
 * Only `'en'` (fallback) is statically imported; all other 25 locales are emitted
 * as standalone async chunks loaded on demand by `ensureLocaleLoaded(locale)`.
 */
export function i18nLocaleSplitPlugin(desktopDir) {
  const sharedI18nPath = path.resolve(desktopDir, 'src/shared/i18n.ts')
  const sharedI18nTargets = new Set([sharedI18nPath.split(path.sep).join('/')])
  try {
    sharedI18nTargets.add(realpathSync(sharedI18nPath).split(path.sep).join('/'))
  } catch {
    // Ignore if path does not yet exist prior to compose.
  }

  let localeDicts = new Map()

  return {
    name: 'iipark-i18n-locale-split',
    apply: 'build',
    async buildStart() {
      const req = createRequire(path.join(desktopDir, 'package.json'))
      const esbuild = req('esbuild')
      const result = await esbuild.build({
        entryPoints: [sharedI18nPath],
        bundle: true,
        write: false,
        format: 'esm',
        platform: 'neutral',
        mainFields: ['module', 'main'],
        conditions: ['import', 'default'],
        preserveSymlinks: true,
        charset: 'utf8'
      })
      const code = result.outputFiles[0]?.text
      if (!code) throw new Error('Failed to bundle src/shared/i18n.ts for locale splitting')
      const dataUrl = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64')
      const mod = await import(dataUrl)
      const catalogs = mod.catalogs
      if (!Array.isArray(catalogs)) {
        throw new Error('Expected src/shared/i18n.ts to export catalogs array')
      }
      const merged = new Map()
      for (const catalog of catalogs) {
        for (const [key, row] of Object.entries(catalog)) {
          if (merged.has(key)) throw new Error('Duplicate translation key: ' + key)
          merged.set(key, row)
        }
      }
      const nextDicts = new Map()
      for (const locale of SUPPORTED_LOCALE_CODES) {
        const dict = Object.create(null)
        for (const [key, row] of merged) {
          const text = [row?.[locale], row?.[DEFAULT_LOCALE], row?.['zh-CN']].find(v => v?.trim())
          if (text !== undefined) dict[key] = text
        }
        nextDicts.set(locale, dict)
      }
      localeDicts = nextDicts
    },
    resolveId(source) {
      if (source.startsWith(VIRTUAL_LOCALE_PREFIX)) {
        return '\0' + source
      }
      return null
    },
    load(id) {
      if (id.startsWith(RESOLVED_VIRTUAL_LOCALE_PREFIX)) {
        const locale = id.slice(RESOLVED_VIRTUAL_LOCALE_PREFIX.length)
        const dict = localeDicts.get(locale)
        if (!dict) throw new Error('Unknown virtual locale chunk: ' + locale)
        return `export default JSON.parse(${JSON.stringify(JSON.stringify(dict))});\n`
      }
      const normalized = id.split('?')[0].split(path.sep).join('/')
      if (!sharedI18nTargets.has(normalized)) return null

      const loaderEntries = SUPPORTED_LOCALE_CODES
        .filter(code => code !== DEFAULT_LOCALE)
        .map(code => `  ${JSON.stringify(code)}: () => import(${JSON.stringify(VIRTUAL_LOCALE_PREFIX + code)}),`)
        .join('\n')

      return `import { DEFAULT_LOCALE, formatTemplate } from '@iipark/protocol/i18n'
import enMessages from ${JSON.stringify(VIRTUAL_LOCALE_PREFIX + DEFAULT_LOCALE)}
export { createTranslator } from './i18n-core.js'

const loaded = new Map([[DEFAULT_LOCALE, enMessages]])
const pending = new Map()
const loaders = {
${loaderEntries}
}

export const catalogs = []

export function isLocaleLoaded(locale) {
  return loaded.has(locale)
}

export function ensureLocaleLoaded(locale) {
  if (loaded.has(locale)) return Promise.resolve()
  const existing = pending.get(locale)
  if (existing) return existing
  const load = loaders[locale]
  if (!load) return Promise.resolve()
  const task = load().then(
    mod => {
      loaded.set(locale, mod.default)
      pending.delete(locale)
    },
    err => {
      pending.delete(locale)
      throw err
    }
  )
  pending.set(locale, task)
  return task
}

export function translate(locale, key, params, fallback) {
  const active = loaded.get(locale)
  const en = loaded.get(DEFAULT_LOCALE)
  const primary = active && Object.hasOwn(active, key) ? active[key] : undefined
  const base = en && Object.hasOwn(en, key) ? en[key] : undefined
  const template = (primary && primary.trim() ? primary : undefined)
    ?? (base && base.trim() ? base : undefined)
    ?? (fallback && fallback.trim() ? fallback : undefined)
  return formatTemplate(template ?? key, params)
}
`
    }
  }
}

const REACT_VENDOR_RE = /\/node_modules\/(?:react|react-dom|scheduler)\//
const KATEX_VENDOR_RE = /\/node_modules\/(?:katex|rehype-katex|remark-math)\//
const ICONS_VENDOR_RE = /\/node_modules\/lucide-react\//
const MARKDOWN_VENDOR_RE = /\/node_modules\/(?:react-markdown|remark-|rehype-|unified|micromark|mdast-|hast-|unist-|vfile|property-information|decode-named-character-reference|character-entities|parse5|comma-separated-tokens|space-separated-tokens|devlop|bail|trough|is-plain-obj|html-url-attributes|trim-lines|ccount|escape-string-regexp|markdown-table|longest-streak|zwitch|estree-|html-void-elements|stringify-entities|web-namespaces|inline-style-parser|style-to-js|style-to-object|debug|ms)\//

/**
 * Rollup `manualChunks` strategy splitting heavy renderer vendor libraries and
 * per-locale i18n bundles cleanly without pulling main-app markdown/KaTeX chunks
 * into secondary HTML entrypoints or defeating Mermaid's own lazy diagram
 * grammar splitting.
 */
export function createManualChunks() {
  return function manualChunks(id) {
    if (id.startsWith(RESOLVED_VIRTUAL_LOCALE_PREFIX)) {
      const locale = id.slice(RESOLVED_VIRTUAL_LOCALE_PREFIX.length)
      if (locale !== DEFAULT_LOCALE) return `i18n-${locale}`
      return undefined
    }
    const normalized = id.split(path.sep).join('/')
    if (!normalized.includes('/node_modules/')) return undefined
    if (REACT_VENDOR_RE.test(normalized)) return 'vendor-react'
    if (KATEX_VENDOR_RE.test(normalized)) return 'vendor-katex'
    if (ICONS_VENDOR_RE.test(normalized)) return 'vendor-icons'
    if (MARKDOWN_VENDOR_RE.test(normalized)) return 'vendor-markdown'
    return undefined
  }
}
