import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const releases = 'https://github.com/cnny/IIPark-Community/releases'

export function updateChannel(appId, arch, version) {
  if (!['arm64', 'x86_64', 'x64'].includes(arch) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Expected a single macOS architecture and a numeric major.minor.patch version.')
  }
  const cpu = arch === 'x86_64' ? 'x64' : arch
  const directory = `updates/${appId}/darwin-${cpu}`
  const product = appId === 'com.iipark.desktop' ? 'IIPark' : 'IIPark-Community'
  const manifestName = `${product}-mac-${cpu}.json`
  const file = `${product}-${version}-mac-${cpu}.zip`
  const feed = `${releases}/latest/download/${manifestName}`
  const url = `${releases}/download/v${version}/${file}`
  return { directory, feed, manifestName, file, url }
}

// Re-archive the stapled app. The original ZIP was submitted for notarization
// and does not contain the ticket.
export async function archiveUpdate(bundle, appId, arch, version) {
  const { directory, manifestName, file, url } = updateChannel(appId, arch, version)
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
