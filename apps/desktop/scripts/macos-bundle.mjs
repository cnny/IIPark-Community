import { execFileSync } from 'node:child_process'
import { constants, cpSync, existsSync, globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { isAllowedDistFile } from './release-security.mjs'
import { isAllowedZodFile, pruneMacFrameworksLocales } from './release-locales.mjs'

// Shared packaging always stages the invoking project's build, including when
// this module is installed as a file dependency of a different app.
export const desktopMetadata = () => JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'))
export const copyDist = (from, to, { filter } = {}) => {
  const root = path.resolve(from)
  cpSync(from, to, {
    recursive: true,
    dereference: true,
    filter: filePath => {
      const rel = path.relative(root, path.resolve(filePath))
      const allowed = rel ? isAllowedDistFile(rel) : isAllowedDistFile(path.basename(root))
      return allowed && (!filter || filter(rel, filePath))
    }
  })
}
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
const browserHelperFor = (arch = process.arch) => `@agent-browser/cli-darwin-${arch}`

const STRIPPED_PLIST_KEYS = [
  'NSAppTransportSecurity',
  'NSCameraUsageDescription',
  'NSMicrophoneUsageDescription',
  'NSAudioCaptureUsageDescription',
  'NSBluetoothAlwaysUsageDescription',
  'NSBluetoothPeripheralUsageDescription'
]

const HELPER_BUNDLE_SUFFIXES = new Map([
  ['Electron Helper.app', 'helper'],
  ['Electron Helper (Renderer).app', 'helper.renderer'],
  ['Electron Helper (GPU).app', 'helper.gpu'],
  ['Electron Helper (Plugin).app', 'helper.plugin']
])

function readPlistJson(plistPath) {
  const raw = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], { encoding: 'utf8' })
  return JSON.parse(raw)
}

/**
 * Strip unsafe ATS overrides and unused stock Electron permission descriptions,
 * and assign edition-scoped CFBundleIdentifiers to all macOS Helper bundles (F-04).
 */
export function hardenMacPlists(contents, { appId, version } = {}) {
  const outerPlist = path.join(contents, 'Info.plist')
  const existing = readPlistJson(outerPlist)
  for (const key of STRIPPED_PLIST_KEYS) {
    if (Object.hasOwn(existing, key)) {
      run('/usr/bin/plutil', '-remove', key, outerPlist)
    }
  }
  const updates = {}
  if (appId) updates.CFBundleIdentifier = appId
  if (version) {
    updates.CFBundleShortVersionString = version
    updates.CFBundleVersion = version
  }
  for (const [key, value] of Object.entries(updates)) {
    run('/usr/bin/plutil', '-replace', key, '-string', value, outerPlist)
  }

  if (appId) {
    const frameworks = path.join(contents, 'Frameworks')
    const helpers = globSync('Electron Helper*.app', { cwd: frameworks })
    for (const helper of helpers) {
      let suffix = HELPER_BUNDLE_SUFFIXES.get(helper)
      if (!suffix) {
        const slug = helper
          .replace(/^Electron Helper\s*/i, '')
          .replace(/\.app$/i, '')
          .replace(/[^a-zA-Z0-9]+/g, '.')
          .replace(/^\.+|\.+$/g, '')
          .toLowerCase()
        suffix = slug ? `helper.${slug}` : 'helper'
      }
      const helperPlist = path.join(frameworks, helper, 'Contents', 'Info.plist')
      if (existsSync(helperPlist)) {
        run('/usr/bin/plutil', '-replace', 'CFBundleIdentifier', '-string', `${appId}.${suffix}`, helperPlist)
      }
    }
  }
}

export function stageMacBundle(bundle, { appId, arch = process.arch, release = false, addResources }) {
  if (arch !== process.arch) {
    throw new Error(
      `Cross-architecture macOS bundle staging (arch=${arch} on ${process.arch} host) is not supported; build on a matching ${arch} macOS host.`
    )
  }
  const { productName, version } = desktopMetadata()
  const browserHelper = browserHelperFor(arch)
  const contents = path.join(bundle, 'Contents')
  const resources = path.join(contents, 'Resources')
  const app = path.join(resources, 'app')
  const modules = path.join(app, 'node_modules')
  // Follow repository links when copying assets into the standalone app.
  // Only Electron's frameworks require their own version-directory symlinks.
  const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE })

  // The development bundle links Resources/app to the checkout. Ship a standalone copy.
  const dev = `build/${productName}.app/Contents`
  cpSync(path.join(dev, 'Frameworks'), path.join(contents, 'Frameworks'), {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE
  })
  pruneMacFrameworksLocales(path.join(contents, 'Frameworks'))
  for (const name of ['MacOS', 'Info.plist']) copy(`${dev}/${name}`, path.join(contents, name))
  hardenMacPlists(contents, { appId, version })

  copy(`${dev}/Resources/${productName}.icns`, path.join(resources, `${productName}.icns`))
  for (const file of ['LICENSE', 'LICENSES.chromium.html']) {
    copy(`node_modules/electron/dist/${file}`, path.join(resources, file))
  }
  copy('apps/desktop/ORCA-LICENSE', path.join(app, 'ORCA-LICENSE'))
  copy('apps/desktop/skills/orchestration', path.join(app, 'skills/orchestration'))
  copy('apps/desktop/build/icon.png', path.join(app, 'build/icon.png'))
  copy('apps/desktop/build/location.node', path.join(app, 'build/location.node'))
  // Packaged macOS bundles use Contents/Resources/<productName>.icns; dock-icon.png is dev-only (!app.isPackaged).

  for (const [source, dest] of [
    ...(!release ? [['apps/desktop', app]] : []),
    ['packages/protocol', path.join(modules, '@iipark/protocol')]
  ]) {
    copy(`${source}/package.json`, path.join(dest, 'package.json'))
    copyDist(`${source}/dist`, path.join(dest, 'dist'))
    if (source.startsWith('packages/')) copy(source + '/LICENSE', path.join(dest, 'LICENSE'))
  }
  copyDist('node_modules/zod', path.join(modules, 'zod'), { filter: isAllowedZodFile })
  for (const name of ['zod-to-json-schema', 'ws', browserHelper]) copyDist(`node_modules/${name}`, path.join(modules, name))
  copy('apps/desktop/AGENT-BROWSER-LICENSE', path.join(modules, browserHelper, 'LICENSE'))

  addResources({ app, resources, modules, copy, copyDist, arch })
  return { app, contents, resources }
}

const NON_JS_HELPER_RE = /Electron Helper \((?:GPU|Plugin)\)\.app$/

export function signMacBundle(bundle, identity, { arch = process.arch, archived = false, distribution = false, signResources } = {}) {
  // Inside-out signing: nested Electron binaries first, then frameworks, helpers, and outer app.
  const browserHelper = browserHelperFor(arch)
  const frameworks = path.join(bundle, 'Contents', 'Frameworks')
  const resources = path.join(bundle, 'Contents', 'Resources')
  const app = path.join(resources, archived ? 'app.asar.unpacked' : 'app')
  const modules = path.join(app, 'node_modules')
  const jitEntitlements = path.join(import.meta.dirname, 'electron.plist')
  const minimalEntitlements = path.join(import.meta.dirname, 'electron-helper.plist')

  function sign(file) {
    const flags = distribution ? ['--options', 'runtime'] : []
    if (distribution && file.endsWith('.app')) {
      // GPU and Plugin helpers do not execute V8/Wasm JS and must not receive allow-jit (F-04).
      const entitlements = NON_JS_HELPER_RE.test(file) ? minimalEntitlements : jitEntitlements
      flags.push('--entitlements', entitlements)
    }
    run('/usr/bin/codesign', '--force', '--sign', identity, distribution ? '--timestamp' : '--timestamp=none', ...flags, file)
  }
  for (const pattern of [
    '*.framework/Versions/A/Helpers/*',
    '*.framework/Versions/A/Libraries/*.dylib',
    'Squirrel.framework/Versions/A/Resources/ShipIt',
    '*.framework',
    '*.app'
  ]) {
    for (const file of globSync(pattern, { cwd: frameworks })) sign(path.join(frameworks, file))
  }
  sign(path.join(app, 'build/location.node'))
  sign(path.join(modules, browserHelper, 'bin/agent-browser'))
  signResources?.({ app, modules, sign, arch })
  sign(bundle)
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', bundle)
}
