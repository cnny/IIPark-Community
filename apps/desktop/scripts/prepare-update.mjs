#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { desktopMetadata } from './macos-bundle.mjs'
import { archiveUpdate } from './macos-updates.mjs'
import { resolveUpdateReleaseConfig } from './release-security.mjs'

if (!process.argv[2]) throw new Error('Usage: npm run update:macos -- "/path/to/stapled.app"')
const bundle = path.resolve(process.argv[2])
const metadata = desktopMetadata()
const { appId, productName, version } = metadata
const { releaseBase } = resolveUpdateReleaseConfig(metadata, process.env)
const contents = path.join(bundle, 'Contents')
const plist = key => execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', path.join(contents, 'Info.plist')], { encoding: 'utf8' }).trim()
if (plist('CFBundleIdentifier') !== appId || plist('CFBundleShortVersionString') !== version || plist('CFBundleVersion') !== version) {
  throw new Error('The selected app does not match this edition and version.')
}
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' })
execFileSync('/usr/bin/xcrun', ['stapler', 'validate', bundle], { stdio: 'inherit' })
const arch = execFileSync('/usr/bin/lipo', ['-archs', path.join(contents, 'MacOS', productName)], { encoding: 'utf8' }).trim()
const output = await archiveUpdate(bundle, appId, arch, version, { productName, releaseBase })
console.log('Attach both the ZIP and the JSON feed to the same release:', output)
