import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { sourceVersion } from './source-version.mjs'
import { desktopMetadata, stageMacBundle, signMacBundle } from './macos-bundle.mjs'
import { updateChannel } from './macos-updates.mjs'

export async function packageMac({ appId, sourceDependencies = {}, generated, addResources, signResources, transform, extraEntries = [], unpackDirs = [], unpackFiles = [] }) {
  if (process.platform !== 'darwin') throw new Error('macOS packaging requires macOS')
  const require = createRequire(path.resolve('apps/desktop/scripts/package-macos.mjs'))
  const { createPackageWithOptions, getRawHeader, listPackage } = require('@electron/asar')
  const { flipFuses, FuseV1Options, FuseVersion } = require('@electron/fuses')
  const { build } = require('esbuild')
  const metadata = desktopMetadata()
  const distribution = process.argv.includes('--distribution')
  const identity = distribution ? process.env.IIPARK_DISTRIBUTION_IDENTITY : '-'
  if (distribution && !identity?.startsWith('Developer ID Application: ')) {
    throw new Error('Set IIPARK_DISTRIBUTION_IDENTITY to the Developer ID Application identity for distribution.')
  }
  const feed = distribution ? updateChannel(appId, process.arch, metadata.version).feed : ''

  const sources = { app: sourceVersion(process.cwd(), { generated }), ...sourceDependencies }
  const output = path.resolve('build', distribution ? 'distribution' : 'local-preview')
  mkdirSync(output, { recursive: true })
  const stage = mkdtempSync(path.join(output, metadata.version + '-'))
  const bundle = path.join(stage, metadata.productName + '.app')
  const { app, resources, contents } = stageMacBundle(bundle, { appId, release: true, addResources })
  const src = 'apps/desktop/dist'
  const dist = path.join(app, 'dist')
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: 'inherit' })
  const options = {
    platform: 'node', target: 'node22', minify: true, sourcemap: false,
    legalComments: 'inline', packages: 'external', bundle: true
  }

  // Keep module-relative resources anchored at their original directory when
  // esbuild moves the code into dist/main/index.js. CLI and worker entry points stay separate.
  const releaseModules = {
    name: 'desktop-release',
    setup(builder) {
      builder.onLoad({ filter: /\.js$/ }, ({ path: file }) => {
        let contents = readFileSync(file, 'utf8')
        const relative = path.relative(path.resolve(src, 'main'), file)
        if (relative !== 'index.js' && contents.includes('import.meta.url')) {
          contents = contents.replaceAll('import.meta.url', 'new URL(' + JSON.stringify('./' + relative) + ',import.meta.url).href')
        }
        if (transform) contents = transform(relative, contents)
        return { contents, loader: 'js' }
      })
    }
  }

  await build({
    ...options, entryPoints: [src + '/main/index.js'], outfile: path.join(dist, 'main/index.js'),
    format: 'esm', plugins: [releaseModules],
    define: {
      __IIPARK_UPDATE_FEED__: JSON.stringify(feed),
      'process.env.IIPARK_DEV_SERVER_URL': 'undefined', 'process.env.VITE_DEV_SERVER_URL': 'undefined',
      'process.env.IIPARK_MOCK': 'undefined', 'process.env.IIPARK_COMPANY_MOCK': 'undefined'
    }
  })
  for (const entry of ['main/browser/cli.mjs', 'preload.cjs', ...extraEntries]) {
    await build({ ...options, entryPoints: [path.join(src, entry)], outfile: path.join(dist, entry),
      format: entry.endsWith('.cjs') ? 'cjs' : 'esm' })
  }
  cpSync(path.join(src, 'renderer'), path.join(dist, 'renderer'), { recursive: true })
  const { name, productName, version, main, type, license } = metadata
  writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name, productName, version, main, type, license }))

  const archive = path.join(resources, 'app.asar')
  const unpack = ['*.node', ...unpackFiles]
  const dirs = ['node_modules/@agent-browser', 'node_modules/@iipark/connector', 'node_modules/@iipark/protocol', 'node_modules/zod', ...unpackDirs]
  await createPackageWithOptions(app, archive, {
    // Native libraries and external Node helpers need real filesystem paths.
    unpackDir: '{' + dirs.join(',') + '}',
    unpack: unpack.length === 1 ? unpack[0] : '{' + unpack.join(',') + '}'
  })
  const leaked = listPackage(archive).find(name => /\.(?:map|[cm]?ts|tsx|rs|patch)$|\/(?:\.env[^/]*|test|fixtures|src)(?:\/|$)/.test(name))
  if (leaked) throw new Error('Development file in release: ' + leaked)
  rmSync(app, { recursive: true })
  const hash = createHash('sha256').update(getRawHeader(archive).headerString).digest('hex')
  run('/usr/bin/plutil', '-replace', 'ElectronAsarIntegrity', '-json',
    JSON.stringify({ 'Resources/app.asar': { algorithm: 'SHA256', hash } }), path.join(contents, 'Info.plist'))
  if (distribution) {
    run('/usr/bin/plutil', '-replace', 'ElectronSquirrelPreventDowngrades', '-bool', 'YES', path.join(contents, 'Info.plist'))
  }
  await flipFuses(bundle, {
    version: FuseVersion.V1,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true
  })
  // Ad-hoc previews have no Team ID. Only the Developer ID build can use
  // hardened runtime with the same-team library validation required here.
  signMacBundle(bundle, identity, { archived: true, distribution, signResources })
  if (distribution) {
    run('/usr/bin/ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', bundle, path.join(stage, productName + '.zip'))
  }
  writeFileSync(path.join(stage, 'sources.json'), JSON.stringify({ appId, version, sources }, null, 2) + '\n')
  console.log(distribution ? 'Developer ID signed, pending notarization:' : 'Local preview only:', bundle)
}
