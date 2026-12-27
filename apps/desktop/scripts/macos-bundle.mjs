import { execFileSync } from 'node:child_process'
import { constants, cpSync, existsSync, globSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Shared packaging always stages the invoking project's build, including when
// this module is installed as a file dependency of a different app.
export const desktopMetadata = () => JSON.parse(readFileSync('apps/desktop/package.json', 'utf8'))
const run = (command, ...args) => execFileSync(command, args, { stdio: 'inherit' })
const browserHelper = `@agent-browser/cli-darwin-${process.arch}`

export function stageMacBundle(bundle, { appId, release = false, addResources }) {
  const { productName, version } = desktopMetadata()
  const contents = path.join(bundle, 'Contents')
  const resources = path.join(contents, 'Resources')
  const app = path.join(resources, 'app')
  const modules = path.join(app, 'node_modules')
  // Follow repository links when copying assets into the standalone app.
  // Only Electron's frameworks require their own version-directory symlinks.
  const copy = (from, to) => cpSync(from, to, { recursive: true, dereference: true, mode: constants.COPYFILE_FICLONE })
  const copyDist = (from, to) =>
    cpSync(from, to, {
      recursive: true,
      dereference: true,
      filter: (src) => !/\.map$|\.[cm]?ts$|\.tsx?$|\/src$|\/test$/.test(src)
    })

  // The development bundle links Resources/app to the checkout. Ship a standalone copy.
  const dev = `build/${productName}.app/Contents`
  cpSync(path.join(dev, 'Frameworks'), path.join(contents, 'Frameworks'), {
    recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE
  })
  for (const name of ['MacOS', 'Info.plist']) copy(`${dev}/${name}`, path.join(contents, name))
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: appId,
    CFBundleShortVersionString: version,
    CFBundleVersion: version
  })) {
    run('/usr/bin/plutil', '-replace', key, '-string', value, path.join(contents, 'Info.plist'))
  }
  copy(`${dev}/Resources/${productName}.icns`, path.join(resources, `${productName}.icns`))
  for (const file of ['LICENSE', 'LICENSES.chromium.html']) {
    copy(`node_modules/electron/dist/${file}`, path.join(resources, file))
  }
  copy('apps/desktop/ORCA-LICENSE', path.join(app, 'ORCA-LICENSE'))
  copy('apps/desktop/skills/orchestration', path.join(app, 'skills/orchestration'))
  copy('apps/desktop/build/icon.png', path.join(app, 'build/icon.png'))
  copy('apps/desktop/build/location.node', path.join(app, 'build/location.node'))
  if (existsSync('apps/desktop/build/dock-icon.png')) {
    copy('apps/desktop/build/dock-icon.png', path.join(app, 'build/dock-icon.png'))
  }

  for (const [source, dest] of [
    ...(!release ? [['apps/desktop', app]] : []),
    ['packages/connector', path.join(modules, '@iipark/connector')],
    ['packages/protocol', path.join(modules, '@iipark/protocol')]
  ]) {
    copy(`${source}/package.json`, path.join(dest, 'package.json'))
    copyDist(`${source}/dist`, path.join(dest, 'dist'))
    if (source.startsWith('packages/')) copy(source + '/LICENSE', path.join(dest, 'LICENSE'))
  }
  for (const name of ['zod', 'zod-to-json-schema', 'ws', browserHelper]) copyDist(`node_modules/${name}`, path.join(modules, name))
  copy('apps/desktop/AGENT-BROWSER-LICENSE', path.join(modules, browserHelper, 'LICENSE'))

  addResources({ app, modules, copy, copyDist })
  return { app, contents, resources }
}

export function signMacBundle(bundle, identity, { archived = false, distribution = false, signResources } = {}) {
  // Inside-out signing: nested Electron binaries first, then frameworks, helpers, and outer app.
  const frameworks = path.join(bundle, 'Contents', 'Frameworks')
  const resources = path.join(bundle, 'Contents', 'Resources')
  const app = path.join(resources, archived ? 'app.asar.unpacked' : 'app')
  const modules = path.join(app, 'node_modules')
  function sign(file) {
    const flags = distribution ? ['--options', 'runtime'] : []
    if (distribution && file.endsWith('.app')) flags.push('--entitlements', path.join(import.meta.dirname, 'electron.plist'))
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
  signResources?.({ app, modules, sign })
  sign(bundle)
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', bundle)
}
