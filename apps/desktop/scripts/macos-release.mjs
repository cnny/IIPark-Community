import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { sourceVersion } from './source-version.mjs'
import { copyDist, desktopMetadata, stageMacBundle, signMacBundle } from './macos-bundle.mjs'
import { emitMainLocaleJson } from './release-locales.mjs'
import { updateChannel } from './macos-updates.mjs'
import {
  assertCleanAsar,
  assertCleanSources,
  assertRootToolingResolution,
  buildFlipFusesConfig,
  createPackagedPackageJson,
  createReleaseDefine,
  createReleaseModulesPlugin,
  resolveUpdateReleaseConfig,
  verifyBinaryFuses
} from './release-security.mjs'

function parseArchArg() {
  const idx = process.argv.indexOf('--arch')
  if (idx === -1) return process.arch
  const arch = process.argv[idx + 1]
  if (!['arm64', 'x64'].includes(arch)) throw new Error('Expected --arch arm64 or --arch x64.')
  if (arch !== process.arch) {
    throw new Error(
      `Cross-architecture macOS packaging (--arch ${arch} on ${process.arch} host) is not supported because the staged Electron bundle and native addons are host-arch (${process.arch}). Build on a matching ${arch} macOS runner.`
    )
  }
  return arch
}

export async function packageMac({
  appId,
  sourceDependencies = {},
  generated,
  addResources,
  signResources,
  transform,
  extraEntries = [],
  unpackDirs = [],
  unpackFiles = [],
  extraDefine = {},
  releaseBase
}) {
  if (process.platform !== 'darwin') throw new Error('macOS packaging requires macOS')
  const repoRoot = process.cwd()
  const resolverAnchor = path.resolve(repoRoot, 'apps/desktop/scripts/package-macos.mjs')
  assertRootToolingResolution(repoRoot, ['@electron/asar', '@electron/fuses', 'esbuild'], resolverAnchor)

  const require = createRequire(resolverAnchor)
  const { createPackageWithOptions, getRawHeader, listPackage } = require('@electron/asar')
  const fuses = require('@electron/fuses')
  const { flipFuses, FuseV1Options, FuseVersion } = fuses
  const { build } = require('esbuild')
  const metadata = desktopMetadata()
  const arch = parseArchArg()
  const distribution = process.argv.includes('--distribution')
  const allowDirty = process.argv.includes('--allow-dirty')
  const allowNoUpdates = process.argv.includes('--allow-no-updates')
  const identity = distribution ? process.env.IIPARK_DISTRIBUTION_IDENTITY : '-'
  if (distribution && !identity?.startsWith('Developer ID Application: ')) {
    throw new Error('Set IIPARK_DISTRIBUTION_IDENTITY to the Developer ID Application identity for distribution.')
  }

  const sources = { app: sourceVersion(repoRoot, { generated }), ...sourceDependencies }
  if (distribution) assertCleanSources(sources, { allowDirty })

  const { releaseBase: configuredReleaseBase } = resolveUpdateReleaseConfig(metadata, process.env, { releaseBase })
  if (!configuredReleaseBase) {
    if (distribution && !allowNoUpdates) {
      throw new Error(
        'No update release destination configured for --distribution (set IIPARK_UPDATE_RELEASES_URL or IIPARK_UPDATE_GITHUB_REPO=owner/repo, or pass --allow-no-updates to build without auto-updates).'
      )
    }
    console.warn(
      'Notice: No update release destination configured (set IIPARK_UPDATE_RELEASES_URL or IIPARK_UPDATE_GITHUB_REPO=owner/repo); embedding empty update feed.'
    )
  }
  const feed = distribution && configuredReleaseBase
    ? updateChannel(appId, arch, metadata.version, { productName: metadata.productName, releaseBase: configuredReleaseBase }).feed
    : ''

  const output = path.resolve('build', distribution ? 'distribution' : 'local-preview')
  mkdirSync(output, { recursive: true })
  const stage = mkdtempSync(path.join(output, metadata.version + '-'))
  const bundle = path.join(stage, metadata.productName + '.app')
  const { app, resources, contents } = stageMacBundle(bundle, { appId, arch, release: true, addResources })
  const src = path.resolve('apps/desktop/dist')
  const srcMain = path.join(src, 'main')
  const dist = path.join(app, 'dist')
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
  const options = {
    platform: 'node', target: 'node22', minify: true, sourcemap: false,
    charset: 'utf8', legalComments: 'inline', packages: 'external', bundle: true
  }
  const define = {
    ...extraDefine,
    ...createReleaseDefine(feed, { signed: distribution })
  }

  // Keep module-relative resources anchored at their original directory when
  // esbuild moves the code into dist/main/index.js or worker/preload entries.
  const mainEntry = path.join(src, 'main/index.js')
  await build({
    ...options,
    entryPoints: [mainEntry],
    outfile: path.join(dist, 'main/index.js'),
    format: 'esm',
    plugins: [createReleaseModulesPlugin({ srcMainDir: srcMain, entryAbsPath: mainEntry, transform })],
    define
  })
  await emitMainLocaleJson(srcMain, path.join(dist, 'main'))
  for (const entry of ['main/browser/cli.mjs', 'preload.cjs', ...extraEntries]) {
    const entryAbsPath = path.join(src, entry)
    const isCjs = entry.endsWith('.cjs')
    await build({
      ...options,
      entryPoints: [entryAbsPath],
      outfile: path.join(dist, entry),
      format: isCjs ? 'cjs' : 'esm',
      define,
      plugins: [createReleaseModulesPlugin({ srcMainDir: srcMain, entryAbsPath, isCjs, transform })]
    })
  }
  copyDist(path.join(src, 'renderer'), path.join(dist, 'renderer'))
  writeFileSync(path.join(app, 'package.json'), JSON.stringify(createPackagedPackageJson(metadata)))

  const archive = path.join(resources, 'app.asar')
  const unpack = ['*.node', ...unpackFiles]
  const dirs = ['node_modules/@agent-browser', 'node_modules/@iipark/protocol', 'node_modules/zod', ...unpackDirs]
  await createPackageWithOptions(app, archive, {
    // Native libraries and external Node helpers need real filesystem paths.
    unpackDir: '{' + dirs.join(',') + '}',
    unpack: unpack.length === 1 ? unpack[0] : '{' + unpack.join(',') + '}'
  })
  assertCleanAsar(archive, listPackage)
  rmSync(app, { recursive: true })
  const hash = createHash('sha256').update(getRawHeader(archive).headerString).digest('hex')
  run('/usr/bin/plutil', '-replace', 'ElectronAsarIntegrity', '-json',
    JSON.stringify({ 'Resources/app.asar': { algorithm: 'SHA256', hash } }), path.join(contents, 'Info.plist'))
  if (distribution) {
    run('/usr/bin/plutil', '-replace', 'ElectronSquirrelPreventDowngrades', '-bool', 'YES', path.join(contents, 'Info.plist'))
  }
  await flipFuses(bundle, buildFlipFusesConfig(FuseVersion, FuseV1Options, 'darwin'))
  await verifyBinaryFuses(bundle, fuses, { platform: 'darwin' })

  // Ad-hoc previews have no Team ID. Only the Developer ID build can use
  // hardened runtime with the same-team library validation required here.
  signMacBundle(bundle, identity, { arch, archived: true, distribution, signResources })
  if (distribution) {
    run('/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', bundle, path.join(stage, metadata.productName + '.zip'))
  }
  writeFileSync(path.join(stage, 'sources.json'), JSON.stringify({ appId, arch, version: metadata.version, sources }, null, 2) + '\n')
  console.log(distribution ? 'Developer ID signed, pending notarization:' : 'Local preview only:', bundle)
}
