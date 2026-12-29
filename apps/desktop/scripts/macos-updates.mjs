import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { resolveUpdateReleaseConfig } from './release-security.mjs'

function sanitizeProduct(productName, appId) {
  const raw = (productName || appId || '').trim()
  const sanitized = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')
  if (!sanitized) throw new Error('Expected a non-empty productName or appId for update channel naming.')
  return sanitized
}

export function updateChannel(appId, arch, version, { productName, releaseBase, metadata, env } = {}) {
  if (!['arm64', 'x86_64', 'x64'].includes(arch) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Expected a single macOS architecture and a numeric major.minor.patch version.')
  }
  const cpu = arch === 'x86_64' ? 'x64' : arch
  const directory = `updates/${appId}/darwin-${cpu}`
  const product = sanitizeProduct(productName, appId)
  const manifestName = `${product}-mac-${cpu}.json`
  const file = `${product}-${version}-mac-${cpu}.zip`
  const { releaseBase: base } = resolveUpdateReleaseConfig(metadata, env, { releaseBase })
  const feed = base ? `${base}/latest/download/${manifestName}` : ''
  const url = base ? `${base}/download/v${version}/${file}` : ''
  return { directory, feed, manifestName, file, url }
}

// Re-archive the stapled app. The original ZIP was submitted for notarization
// and does not contain the ticket.
export async function archiveUpdate(bundle, appId, arch, version, options = {}) {
  const { directory, manifestName, file, url } = updateChannel(appId, arch, version, options)
  if (!url) {
    throw new Error(
      'Set IIPARK_UPDATE_RELEASES_URL or IIPARK_UPDATE_GITHUB_REPO=owner/repo (or package.json updateReleasesUrl) to generate update manifests.'
    )
  }
  const output = path.join(path.dirname(bundle), directory)
  mkdirSync(output, { recursive: true })
  const archive = path.join(output, file)
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, archive])
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(archive)) {
    hash.update(chunk)
    size += chunk.length
  }
  const updateTo = {
    version, name: version, url, pub_date: new Date().toISOString(),
    size, sha256: hash.digest('hex')
  }
  const manifest = { currentRelease: version, releases: [{ version, updateTo }] }
  writeFileSync(path.join(output, manifestName), JSON.stringify(manifest, null, 2) + '\n')
  return output
}
