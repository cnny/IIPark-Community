import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import path from 'node:path'

// Hash build inputs even when packaging an export with no .git directory.
// A linked dependency gets its own revision instead of following links outside the checkout.
export function sourceVersion(root, { generated = [] } = {}) {
  const hash = createHash('sha256')
  const excluded = new Set(['dist', 'node_modules', 'build', 'target', 'test'])
  function visit(file) {
    const absolute = path.join(root, file)
    const stat = lstatSync(absolute)
    if (stat.isDirectory()) {
      for (const entry of readdirSync(absolute).sort()) {
        const child = file + '/' + entry
        if (entry.startsWith('.') || excluded.has(entry) || entry.endsWith('.tsbuildinfo') || generated.includes(child)) continue
        visit(child)
      }
    } else {
      const link = stat.isSymbolicLink()
      const data = link ? readlinkSync(absolute) : readFileSync(absolute)
      hash.update(JSON.stringify([file, link, createHash('sha256').update(data).digest('hex')]))
    }
  }
  for (const file of ['package.json', 'package-lock.json', 'tsconfig.base.json', 'packages', 'apps/desktop', 'LICENSE']) {
    if (existsSync(path.join(root, file))) visit(file)
  }
  let commit = null
  let dirty = null
  if (existsSync(path.join(root, '.git'))) {
    const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' }).trim()
    // HEAD can be unborn in a newly initialized checkout.
    if (git('rev-parse', '--revs-only', 'HEAD')) commit = git('rev-parse', '--verify', 'HEAD')
    dirty = !!git('status', '--porcelain')
  }
  return { commit, dirty, sha256: hash.digest('hex') }
}
