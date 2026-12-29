import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

// Reject development artifacts, credentials, keys, databases, VCS metadata, and docs inside release ASARs.
export const ASAR_LEAK_RE =
  /\.(?:map|[cm]?ts|tsx|rs|patch|p12|p8|pem|key|sqlite3?|db)$|(?:^|\/)(?:\.env[^/]*|test|fixtures|src|\.git|\.github|\.npmrc)(?:\/|$)|(?:^|\/)README(?:\.[^/]*)?$/i

export function isAllowedDistFile(filePath) {
  const normalized = filePath.split(path.sep).join('/')
  return !ASAR_LEAK_RE.test(normalized)
}

/**
 * Guard against untracked/shadowing `apps/desktop/scripts/node_modules` overriding
 * root lockfile-managed release tooling (F-03).
 */
export function assertRootToolingResolution(repoRoot, packageNames, fromFile) {
  const resolvedRoot = realpathSync(repoRoot)
  const shadowedDir = path.join(resolvedRoot, 'apps/desktop/scripts/node_modules')
  if (existsSync(shadowedDir)) {
    throw new Error(
      `Shadowing dependency directory detected at ${shadowedDir}. Remove it so release tooling resolves from root node_modules.`
    )
  }
  const rootModulesDir = path.join(resolvedRoot, 'node_modules')
  if (!existsSync(rootModulesDir)) {
    throw new Error(`Missing root node_modules directory at ${rootModulesDir}. Run npm ci first.`)
  }
  const canonicalRootModules = realpathSync(rootModulesDir)
  const req = createRequire(fromFile)
  for (const pkg of packageNames) {
    let resolved
    try {
      resolved = req.resolve(pkg)
    } catch (error) {
      throw new Error(`Required release tool "${pkg}" could not be resolved from ${fromFile}: ${error.message}`)
    }
    const canonical = realpathSync(resolved)
    if (!canonical.startsWith(canonicalRootModules + path.sep)) {
      throw new Error(
        `Release tool "${pkg}" resolved outside root node_modules (${canonical} not under ${canonicalRootModules}).`
      )
    }
  }
}

/**
 * Canonical Electron V1 fuse hardening policy across all platforms (F-01).
 * Linux does not support EnableEmbeddedAsarIntegrityValidation in Electron; macOS and Windows enforce it.
 */
export function expectedReleaseFuses(platform) {
  return {
    RunAsNode: false,
    EnableCookieEncryption: true,
    EnableNodeOptionsEnvironmentVariable: false,
    EnableNodeCliInspectArguments: false,
    EnableEmbeddedAsarIntegrityValidation: platform !== 'linux',
    OnlyLoadAppFromAsar: true,
    GrantFileProtocolExtraPrivileges: false
  }
}

export function buildFlipFusesConfig(FuseVersion, FuseV1Options, platform) {
  const expected = expectedReleaseFuses(platform)
  const config = { version: FuseVersion.V1 }
  for (const [name, enabled] of Object.entries(expected)) {
    const option = FuseV1Options[name]
    if (option === undefined) {
      throw new Error(`Unknown Electron fuse option: ${name}`)
    }
    config[option] = enabled
  }
  return config
}

export function buildElectronBuilderFusesConfig(platform) {
  const expected = expectedReleaseFuses(platform)
  return {
    runAsNode: expected.RunAsNode,
    enableCookieEncryption: expected.EnableCookieEncryption,
    enableNodeOptionsEnvironmentVariable: expected.EnableNodeOptionsEnvironmentVariable,
    enableNodeCliInspectArguments: expected.EnableNodeCliInspectArguments,
    enableEmbeddedAsarIntegrityValidation: expected.EnableEmbeddedAsarIntegrityValidation,
    onlyLoadAppFromAsar: expected.OnlyLoadAppFromAsar,
    grantFileProtocolExtraPrivileges: expected.GrantFileProtocolExtraPrivileges
  }
}

/**
 * Post-flip verification inspecting the actual binary fuse wire via `@electron/fuses`.
 */
export async function verifyBinaryFuses(targetPath, fusesModule, { platform }) {
  const { getCurrentFuseWire, FuseVersion, FuseV1Options, FuseState } = fusesModule
  const wire = await getCurrentFuseWire(targetPath)
  if (wire.version !== FuseVersion.V1) {
    throw new Error(`Unexpected Electron fuse wire version "${wire.version}" in ${targetPath} (expected V1).`)
  }
  const expected = expectedReleaseFuses(platform)
  const mismatches = []
  for (const [name, shouldEnable] of Object.entries(expected)) {
    const index = FuseV1Options[name]
    const expectedState = shouldEnable ? FuseState.ENABLE : FuseState.DISABLE
    const actualState = wire[index]
    if (actualState !== expectedState) {
      const actualLabel = FuseState[actualState] ?? String(actualState)
      const expectedLabel = FuseState[expectedState]
      mismatches.push(`${name}: expected ${expectedLabel}, got ${actualLabel}`)
    }
  }
  if (mismatches.length > 0) {
    throw new Error(`Electron fuse verification failed for ${targetPath}:\n  - ${mismatches.join('\n  - ')}`)
  }
  return wire
}

export function assertCleanAsar(archivePath, listPackage) {
  const leaked = listPackage(archivePath)
    .map((entry) => entry.replaceAll('\\', '/'))
    .filter((entry) => ASAR_LEAK_RE.test(entry))
  if (leaked.length > 0) {
    const sample = leaked.slice(0, 10).join(', ')
    throw new Error(`Disallowed file(s) detected in release ASAR (${leaked.length}): ${sample}`)
  }
}

export function assertCleanSources(sources, { allowDirty = false } = {}) {
  if (allowDirty) return
  const dirty = Object.entries(sources)
    .filter(([, info]) => info && info.dirty === true)
    .map(([name]) => name)
  if (dirty.length > 0) {
    throw new Error(
      `Refusing to build distribution from dirty source tree(s): ${dirty.join(', ')}. Commit or stash changes, or pass --allow-dirty for local testing.`
    )
  }
}

const GITHUB_REPO_SLUG_RE = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)$/
const GITHUB_RELEASES_PATH_RE = /^\/([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)\/releases(?:\/|$)/

/**
 * Resolve release update distribution config from env or edition metadata without hardcoding a repository literal (F-05).
 * Precedence: explicit `releaseBase` arg > `IIPARK_UPDATE_RELEASES_URL` > `IIPARK_UPDATE_GITHUB_REPO` > `metadata.updateReleasesUrl`.
 */
export function resolveUpdateReleaseConfig(metadata = {}, env = process.env, { releaseBase } = {}) {
  let raw = (releaseBase ?? env.IIPARK_UPDATE_RELEASES_URL ?? '').trim()
  if (!raw && env.IIPARK_UPDATE_GITHUB_REPO?.trim()) {
    const slug = env.IIPARK_UPDATE_GITHUB_REPO.trim()
    if (!GITHUB_REPO_SLUG_RE.test(slug)) {
      throw new Error(`Invalid IIPARK_UPDATE_GITHUB_REPO "${slug}" (expected "owner/repo").`)
    }
    raw = `https://github.com/${slug}/releases`
  }
  if (!raw && typeof metadata?.updateReleasesUrl === 'string') {
    raw = metadata.updateReleasesUrl.trim()
  }
  if (!raw) {
    return { releaseBase: '', feedBase: '', publish: null }
  }
  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error(`Invalid update release URL: ${raw}`)
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !parsed.hostname) {
    throw new Error(`Update release URL must use https:// without embedded credentials: ${raw}`)
  }
  const normalizedBase = parsed.href.replace(/\/+$/, '')
  const githubMatch =
    parsed.hostname.toLowerCase() === 'github.com'
      ? GITHUB_RELEASES_PATH_RE.exec(parsed.pathname)
      : null
  if (githubMatch) {
    const [, owner, repo] = githubMatch
    return {
      releaseBase: normalizedBase,
      feedBase: `${normalizedBase}/latest/download/`,
      publish: { provider: 'github', owner, repo }
    }
  }
  return {
    releaseBase: normalizedBase,
    feedBase: `${normalizedBase}/latest/download/`,
    publish: { provider: 'generic', url: `${normalizedBase}/latest/download/` }
  }
}

export function createReleaseDefine(feed, { signed = false, winPublisher = '' } = {}) {
  return {
    __IIPARK_UPDATE_FEED__: JSON.stringify(feed),
    __IIPARK_UPDATE_SIGNED__: JSON.stringify(Boolean(signed)),
    __IIPARK_WIN_PUBLISHER__: JSON.stringify(winPublisher || ''),
    'process.env.IIPARK_DEV_SERVER_URL': 'undefined',
    'process.env.VITE_DEV_SERVER_URL': 'undefined',
    'process.env.IIPARK_MOCK': 'undefined',
    'process.env.IIPARK_COMPANY_MOCK': 'undefined',
    'process.env.IIPARK_HEADLESS_SMOKE': 'undefined'
  }
}

export function createPackagedPackageJson(metadata, { packageName } = {}) {
  const { name, productName, version, description, author, main, type, license } = metadata
  return {
    name: packageName ?? name,
    productName,
    version,
    description,
    author,
    main,
    type,
    license
  }
}

/**
 * Uniform esbuild plugin anchoring `import.meta.url` relative to the entry point's
 * output directory and applying optional per-module transforms across `.js`/`.mjs`/`.cjs`.
 */
export function createReleaseModulesPlugin({ srcMainDir, entryAbsPath, isCjs = false, transform }) {
  const resolvedMainDir = path.resolve(srcMainDir)
  const resolvedEntry = path.resolve(entryAbsPath)
  const entryDir = path.dirname(resolvedEntry)
  return {
    name: 'desktop-release',
    setup(builder) {
      builder.onLoad({ filter: /\.[cm]?js$/ }, ({ path: file }) => {
        const resolvedFile = path.resolve(file)
        let contents = readFileSync(resolvedFile, 'utf8')
        if (!isCjs && !resolvedFile.endsWith('.cjs') && resolvedFile !== resolvedEntry && contents.includes('import.meta.url')) {
          let rel = path.relative(entryDir, resolvedFile).split(path.sep).join('/')
          if (!rel.startsWith('.')) rel = './' + rel
          contents = contents.replaceAll(
            'import.meta.url',
            'new URL(' + JSON.stringify(rel) + ',import.meta.url).href'
          )
        }
        if (transform && (resolvedFile === resolvedMainDir || resolvedFile.startsWith(resolvedMainDir + path.sep))) {
          const relativeFromMain = path.relative(resolvedMainDir, resolvedFile).split(path.sep).join('/')
          contents = transform(relativeFromMain, contents)
        }
        return { contents, loader: 'js' }
      })
    }
  }
}
