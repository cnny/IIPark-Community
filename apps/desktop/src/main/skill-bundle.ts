import { isUtf8 } from 'node:buffer'
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { SkillUpdate } from '../shared/skill-library.js'
import { stableDirectory } from './agents/project-mount-guard.js'
import { readSkill } from './skill-files.js'

const invalid = () => new Error('无法安全读取技能文件。')
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')

export async function snapshotSkill(folder: string, installedName?: string) {
  if (stableDirectory(folder) !== folder) throw invalid()
  // A locally edited or missing guide must still have a verifiable file snapshot for repair.
  const entry = await readSkill(folder, { scope: 'company' }) ?? (installedName && { name: installedName, description: '' })
  if (!entry) throw new Error('未找到有效的 SKILL.md。')
  const files: SkillUpdate['files'] = []
  async function visit(dir: string) {
    if (stableDirectory(dir) !== dir) throw invalid()
    const entries = await readdir(dir, { withFileTypes: true })
    entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    for (const item of entries) {
      if (item.name === '.git' && item.isDirectory()) continue
      const file = path.join(dir, item.name)
      if (item.isDirectory()) { await visit(file); continue }
      if (!item.isFile()) throw new Error('技能中存在链接或特殊文件，无法检查文件。')
      const fd = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
      try {
        const stat = await fd.stat()
        if (!stat.isFile() || stat.nlink !== 1) throw invalid()
        const bytes = await fd.readFile()
        files.push({ path: path.relative(folder, file).split(path.sep).join('/'), size: bytes.length,
          executable: !!(stat.mode & 0o111), binary: !isUtf8(bytes) || bytes.includes(0), sha256: hash(bytes) })
      } finally { await fd.close() }
    }
  }
  await visit(folder)
  const { name, description } = entry
  // Keep the existing local installation fingerprint format.
  const digest = hash(JSON.stringify(['', [[name, description, files.map(f => [f.path, f.executable, f.sha256])]]]))
  return { name, description, files, digest }
}
