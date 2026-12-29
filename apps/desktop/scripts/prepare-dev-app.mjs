#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { constants, copyFileSync, cpSync, existsSync, mkdirSync, realpathSync, utimesSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { hardenMacPlists } from './macos-bundle.mjs'
import metadata from '../package.json' with { type: 'json' }

function findNodeIncludeDir() {
  const candidates = []
  if (process.env.IIPARK_NODE_INCLUDE_DIR) candidates.push(process.env.IIPARK_NODE_INCLUDE_DIR)
  try {
    const req = createRequire(import.meta.url)
    const headersPkg = req('node-api-headers')
    if (headersPkg?.include_dir) candidates.push(headersPkg.include_dir)
  } catch {
    // Optional dependency; fall through to Node installation headers.
  }
  candidates.push(path.resolve(path.dirname(process.execPath), '../include/node'))
  try {
    candidates.push(path.resolve(path.dirname(realpathSync(process.execPath)), '../include/node'))
  } catch {
    // Ignore realpath failure on exotic launchers.
  }
  const nodePrefix = process.config?.variables?.node_prefix
  if (nodePrefix) candidates.push(path.join(nodePrefix, 'include/node'))
  candidates.push('/usr/local/include/node', '/opt/homebrew/include/node')

  for (const dir of candidates) {
    if (dir && existsSync(path.join(dir, 'node_api.h'))) return dir
  }
  throw new Error(
    `Could not locate node_api.h (checked: ${[...new Set(candidates)].join(', ')}). Set IIPARK_NODE_INCLUDE_DIR to your Node headers directory.`
  )
}

// The Dock looks up the bundle on disk for the label and minimized-window badge.
// Electron needs its frameworks inside that bundle. Only the live app code is linked.
if (process.platform === 'darwin') {
  const { default: electron } = await import('electron')
  const { productName } = metadata
  const iconFileName = `${productName}.icns`
  const desktop = path.resolve(import.meta.dirname, '..')
  const source = path.resolve(electron, '../..')
  const contents = path.resolve(desktop, '../../build', productName + '.app', 'Contents')
  const executable = path.join(contents, 'MacOS', productName)
  const resources = path.join(contents, 'Resources')

  const nodeIncludeDir = findNodeIncludeDir()
  execFileSync('/usr/bin/xcrun', [
    'clang', '-fobjc-arc', '-bundle', '-undefined', 'dynamic_lookup',
    '-framework', 'Foundation', '-framework', 'CoreLocation',
    '-I', nodeIncludeDir,
    path.join(desktop, 'native/location.m'), '-o', path.join(desktop, 'build/location.node')
  ])

  mkdirSync(path.dirname(executable), { recursive: true })
  mkdirSync(resources, { recursive: true })
  copyFileSync(electron, executable)
  cpSync(path.join(source, 'Frameworks'), path.join(contents, 'Frameworks'), {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE
  })
  execFileSync('/bin/ln', ['-sfn', desktop, path.join(resources, 'app')])
  copyFileSync(path.join(desktop, 'build/icon.icns'), path.join(resources, iconFileName))

  const plist = path.join(contents, 'Info.plist')
  copyFileSync(path.join(source, 'Info.plist'), plist)
  const locationUsage = '根据所在地区同步园区的当地时间、日照和天气。也可以在园区设置中手动选择城市。'
  for (const [key, value] of Object.entries({
    CFBundleName: productName,
    CFBundleDisplayName: productName,
    CFBundleExecutable: productName,
    NSLocationUsageDescription: locationUsage,
    NSLocationWhenInUseUsageDescription: locationUsage,
    CFBundleIconFile: iconFileName
  })) {
    execFileSync('/usr/bin/plutil', ['-replace', key, '-string', value, plist])
  }
  hardenMacPlists(contents, { appId: metadata.appId + '.dev' })

  // Launch Services checks the outer bundle's modification time for icon changes.
  const now = new Date()
  utimesSync(path.dirname(contents), now, now)
}
