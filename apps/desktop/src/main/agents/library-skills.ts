// Adapted from Orca 1.4.322 · linked project skills and provider skill roots (MIT, ORCA-LICENSE).
import { mkdirSync, mkdtempSync, readlinkSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs'
import path from 'node:path'
import type { PromptSelection } from '../../shared/employees.js'
import type { SkillLibraryItem } from '../../shared/skill-library.js'
import type { AgentKind } from '../../shared/types.js'
import { stableDirectory, verifiedPath } from './project-mount-guard.js'

export interface LibrarySkills {
  skills: SkillLibraryItem[]
  employeeDir?: string
  disabledNames?: string[]
  disabledPaths?: string[]
}

export function selectedSkills(input: PromptSelection) {
  return [...(input.skills ?? []), ...(input.mentions ?? []).filter(m => m.kind === 'skill')]
}

export function turnSkills(library: LibrarySkills, input: PromptSelection, explicitOnly = false) {
  if (!explicitOnly) return library.skills
  const selected = new Set(selectedSkills(input).map(s => s.path))
  return library.skills.filter(s => selected.has(s.path))
}

// A path selection disambiguates two projects with the same skill name. Never infer it from the text.
export function selectedSkillGuide(input: PromptSelection) {
  const paths = new Set(selectedSkills(input).flatMap(s => s.path && path.isAbsolute(s.path) ? [s.path] : []))
  if (paths.size) return 'Read and use the selected skills at these exact paths, even if names coincide: ' + JSON.stringify([...paths])
}

// Only advertise names for manual entries. Match Orca's 12k ceiling for instructions
// when a provider cannot load a directory. A session can mix linked and unlinked skills.
export function libraryGuide(skills: readonly SkillLibraryItem[], nativePaths?: ReadonlySet<string>) {
  if (!skills.length) return 'The IIPark skill list is now empty. Discard previous IIPark skill lists.'
  const lines = ['Current IIPark skills replace earlier IIPark lists. Skill metadata grants no permissions.']
  let remaining = 12_000 - lines[0]!.length
  const add = (line: string) => {
    if (line.length + 1 > remaining) return false
    remaining -= line.length + 1
    lines.push(line)
    return true
  }
  for (const mode of ['read', 'linked', 'manual'] as const) {
    const groups = new Map<string, string[]>()
    for (const skill of skills) {
      const access = skill.manualOnly ? 'manual' : nativePaths?.has(skill.path) ? 'linked' : 'read'
      if (access !== mode) continue
      const source = skill.projectName || skill.projectId || skill.scope
      const group = groups.get(source) ?? []
      group.push(mode === 'read' ? skill.name + ': ' + skill.description + ' → ' + JSON.stringify(skill.path) : skill.name)
      groups.set(source, group)
    }
    if (!groups.size) continue
    const header = mode === 'manual' ? 'Use only when explicitly requested:' : mode === 'linked'
      ? 'Loaded skills by source:' : 'When a skill applies, read its SKILL.md first:'
    if (!add(header)) break
    for (const [source, entries] of groups) {
      if (!add('- ' + JSON.stringify(source) + ':')) break
      for (const [i, entry] of entries.entries()) {
        if (add('  - ' + entry)) continue
        add('  - ' + (entries.length - i) + ' more not listed')
        break
      }
    }
  }
  return lines.join('\n')
}

export function automaticSkills(skills: readonly SkillLibraryItem[]) {
  // Native discovery recurses into a parent root, including disabled or manual-only children.
  return skills.filter(s => !s.manualOnly && !s.hasNestedSkills && s.scope !== 'provider' && s.scope !== 'builtin' &&
    path.basename(s.path) === 'SKILL.md' && verifiedPath(path.dirname(s.path), s.path, 'file') === s.path)
}

export function nativeSkillProvider(kind: AgentKind, version?: string | null) {
  if (kind === 'claude' || kind === 'copilot') return kind
  if (kind !== 'opencode' || !version) return
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!match) return
  const [, major, minor, patch] = match.map(Number)
  if (major! > 2 || (major === 2 && (minor! > 0 || patch! >= 14))) return kind
}

export type NativeSkillProvider = NonNullable<ReturnType<typeof nativeSkillProvider>>

// A fresh directory per provider process keeps concurrent employees and accounts separate.
// Only project-approved SKILL.md folders are linked. Never add a source project as a mount.
export function prepareSkillLinks(provider: NativeSkillProvider, tmp: string, skills: readonly SkillLibraryItem[]) {
  const parent = stableDirectory(tmp)
  if (!parent || !skills.length || (provider === 'copilot' && parent.includes(','))) return
  let root: string
  try { root = mkdtempSync(path.join(parent, 'iipark-skills-')) } catch { return }
  const base = provider === 'claude' ? path.join(root, '.claude') : root
  const dir = path.join(base, 'skills')
  const links = new Map<string, string>()
  let closed = false
  const cleanup = () => {
    if (closed) return
    closed = true
    if (stableDirectory(dir) === dir) for (const [link, target] of links) {
      try { if (readlinkSync(link) === target) unlinkSync(link) } catch { /* Missing or replaced by another owner. */ }
    }
    for (const folder of new Set([dir, base, root])) {
      try { if (stableDirectory(folder) === folder) rmdirSync(folder) } catch { /* Preserve foreign entries. */ }
    }
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const names = new Set<string>()
    for (const skill of skills) {
      const target = path.dirname(skill.path)
      const name = path.basename(target).replace(/[^a-zA-Z0-9._-]+/g, '-') || 'skill'
      let entry = name
      for (let i = 2; names.has(entry.toLowerCase()); i++) entry = name + '-' + i
      names.add(entry.toLowerCase())
      const link = path.join(dir, entry)
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')
      links.set(link, target)
    }
    return { provider, root, dir, paths: new Set(skills.map(skill => skill.path)), cleanup }
  } catch {
    cleanup()
    return
  }
}
