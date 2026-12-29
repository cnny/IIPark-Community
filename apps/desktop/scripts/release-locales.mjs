import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from '@iipark/protocol/i18n'

const MAC_LPROJ_RE = /\.lproj$/i
const MAC_GENDER_SUFFIX_RE = /_(?:FEMININE|MASCULINE|NEUTER)$/i

/**
 * Derive electron-builder's `electronLanguages` allowlist dynamically from
 * `@iipark/protocol/i18n`'s `SUPPORTED_LOCALES` (single source of truth).
 * electron-builder uses BCP-47 prefix matching (e.g. `en` retains `en-US` and `en-GB`,
 * `es` retains `es` and `es-419`), pruning the 27 unused Chromium `.pak` files.
 */
export function deriveElectronLanguages(locales = SUPPORTED_LOCALES) {
  return locales.map(opt => opt.code)
}

function normalizeMacLprojTag(dirName) {
  const base = dirName.replace(MAC_LPROJ_RE, '').replace(MAC_GENDER_SUFFIX_RE, '')
  const normalized = base.trim().replace(/_/g, '-').toLowerCase()
  if (!normalized || normalized === 'base') return normalized
  // Canonicalize Apple script-tagged Chinese lproj directories if present.
  if (normalized === 'zh-hans' || normalized.startsWith('zh-hans-')) return 'zh-cn'
  if (normalized === 'zh-hant' || normalized.startsWith('zh-hant-')) return 'zh-tw'
  return normalized
}

/**
 * Determine whether a macOS `*.lproj` bundle directory corresponds to any locale
 * in `SUPPORTED_LOCALES` (including macOS `Base.lproj` and grammatical gender variants).
 */
export function shouldKeepMacLproj(dirName, locales = SUPPORTED_LOCALES) {
  if (!MAC_LPROJ_RE.test(dirName)) return true
  const tag = normalizeMacLprojTag(dirName)
  if (!tag || tag === 'base') return true
  for (const { code } of locales) {
    const wanted = code.toLowerCase()
    if (wanted === tag || tag.startsWith(`${wanted}-`) || wanted.startsWith(`${tag}-`)) {
      return true
    }
  }
  return false
}

/**
 * Prune unused Chromium `*.lproj` localization directories under a macOS `.app`'s
 * `Contents/Frameworks` tree prior to codesigning. Never follows symlinks so
 * framework `Versions/Current` links stay intact.
 */
export function pruneMacFrameworksLocales(frameworksDir, locales = SUPPORTED_LOCALES) {
  let pruned = 0
  let kept = 0
  function walk(dir) {
    const entries = readdirSync(dir, { withFileTypes: true })
    const lprojs = []
    for (const entry of entries) {
      if (entry.isSymbolicLink() || !entry.isDirectory()) continue
      if (MAC_LPROJ_RE.test(entry.name)) lprojs.push(entry.name)
      else walk(path.join(dir, entry.name))
    }
    if (lprojs.length === 0) return
    const toRemove = []
    let dirKept = 0
    for (const name of lprojs) {
      if (shouldKeepMacLproj(name, locales)) dirKept++
      else toRemove.push(name)
    }
    // Fail safe: never strip all lproj directories from a framework resource folder.
    if (dirKept === 0) return
    kept += dirKept
    for (const name of toRemove) {
      rmSync(path.join(dir, name), { recursive: true, force: true })
      pruned++
    }
  }
  if (existsSync(frameworksDir)) walk(frameworksDir)
  return { kept, pruned }
}

/**
 * Emit compact UTF-8 JSON dictionaries for every non-English main-process locale
 * alongside the bundled `dist/main/index.js` so `src/main/i18n.ts` loads only the
 * active locale on demand inside `app.asar` instead of parsing all 25 at startup.
 */
export async function emitMainLocaleJson(srcMainDir, outMainDir, locales = SUPPORTED_LOCALES) {
  const srcLocalesDir = path.join(srcMainDir, 'i18n-locales')
  const outLocalesDir = path.join(outMainDir, 'i18n-locales')
  mkdirSync(outLocalesDir, { recursive: true })
  const written = []
  for (const { code } of locales) {
    if (code === DEFAULT_LOCALE) continue
    const compiledFile = path.join(srcLocalesDir, `${code}.js`)
    if (!existsSync(compiledFile)) {
      throw new Error(`Missing compiled main locale module: ${compiledFile}`)
    }
    const mod = await import(pathToFileURL(compiledFile).href)
    const dict = Object.values(mod).find(value => value && typeof value === 'object' && !Array.isArray(value))
    if (!dict) {
      throw new Error(`Main locale module exported no dictionary object: ${compiledFile}`)
    }
    const outFile = path.join(outLocalesDir, `${code}.json`)
    writeFileSync(outFile, JSON.stringify(dict), 'utf8')
    written.push(outFile)
  }
  return written
}

const UNUSED_ZOD_RE = /^(?:v4-mini(?:\/|$)|v4\/mini(?:\/|$)|v4\/.*\.cjs$)/

/**
 * Filter unused `node_modules/zod` trees when staging packaged apps.
 * Note: `orca-acp` (`acp-rpc-envelope.ts`, `acp-incoming-requests.ts`) imports ESM
 * `zod/v4` at runtime, and `zod/v4/classic/external.js` re-exports `zod/v4/locales/index.js`,
 * so ESM `v4/*.js` MUST stay intact while `v4-mini/`, `v4/mini/`, and CJS `v4/*.cjs`
 * (~623 KB unpacked) are safely excluded.
 */
export function isAllowedZodFile(rel) {
  if (!rel) return true
  const normalized = rel.split(path.sep).join('/')
  return !UNUSED_ZOD_RE.test(normalized)
}
