import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import path from 'node:path'

const CASE_INSENSITIVE_FS = process.platform === 'darwin' || process.platform === 'win32'

// ─── 1. Physical Path Normalization & Overlap ──────────────────────────────

/**
 * Resolves a path to its normalized physical path (following symlinks up to
 * the nearest existing ancestor for not-yet-created leaf targets, stripping
 * trailing separators, and normalizing case on case-insensitive filesystems).
 */
export function normalizePhysicalPath(raw: string): string {
  const resolved = path.resolve(raw)
  let physical = resolved
  try {
    physical = realpathSync.native(resolved)
  } catch {
    const tail: string[] = []
    let cur = resolved
    while (true) {
      const parent = path.dirname(cur)
      if (parent === cur) break
      tail.push(path.basename(cur))
      cur = parent
      try {
        physical = path.join(realpathSync.native(cur), ...tail.reverse())
        break
      } catch {
        // Walk up to the nearest existing ancestor.
      }
    }
  }
  const clean = path.normalize(physical).replace(/[\\/]+$/, '') || path.parse(physical).root
  return CASE_INSENSITIVE_FS ? clean.toLowerCase() : clean
}

// Authorization needs an existing destination and exact physical names.
export function containsPath(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

export function systemPath(dir: string): string {
  return process.platform === 'darwin' && /^\/(tmp|var|etc)(\/|$)/.test(dir)
    ? '/private' + dir : dir
}

function isSafeRelativeOrAbsPath(raw: string): boolean {
  if (!raw || !raw.trim() || raw.includes('\0')) return false
  return !raw.split(/[\\/]/).includes('..')
}

export function verifiedPath(root: string, target: string, kind: 'file' | 'dir' | 'either'): string | null {
  if (!path.isAbsolute(root) || !path.isAbsolute(target) || !isSafeRelativeOrAbsPath(target)) return null
  try {
    const base = stableDirectory(root)
    if (!base) return null
    if (!containsPath(root, target) && !containsPath(base, systemPath(target))) return null
    const actual = realpathSync.native(target)
    if (!containsPath(base, actual)) return null
    const entry = lstatSync(actual)
    if (kind !== 'file' && entry.isDirectory()) return actual
    if (kind !== 'dir' && entry.isFile() && entry.nlink === 1) return actual
  } catch {
    // Missing, dangling and inaccessible paths grant nothing.
  }
  return null
}

// A root is itself a grant. Never follow a replacement symlink into a new grant.
export function stableDirectory(dir: string): string | null {
  if (!path.isAbsolute(dir)) return null
  try {
    const actual = realpathSync.native(dir)
    const expected = systemPath(dir)
    return path.relative(expected, actual) === '' && lstatSync(actual).isDirectory() ? actual : null
  } catch {
    return null
  }
}

export function pathContains(parent: string, child: string): boolean {
  const a = normalizePhysicalPath(parent)
  const b = normalizePhysicalPath(child)
  if (a === b) return true
  const rel = path.relative(a, b)
  return Boolean(rel) && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

export function pathStrictlyInside(parent: string, child: string): boolean {
  const a = normalizePhysicalPath(parent)
  const b = normalizePhysicalPath(child)
  if (a === b) return false
  const rel = path.relative(a, b)
  return Boolean(rel) && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}

export function pathsOverlap(a: string, b: string): boolean {
  return pathContains(a, b) || pathContains(b, a)
}

export function anyPathsOverlap(xs: readonly string[], ys: readonly string[]): boolean {
  return xs.some(x => ys.some(y => pathsOverlap(x, y)))
}

export function hasReadWriteOverlap(
  writableRoots: readonly string[],
  readOnlyRoots: readonly string[]
): boolean {
  return anyPathsOverlap(writableRoots, readOnlyRoots)
}

export function assertReadWriteIsolation(
  writableRoots: readonly string[],
  readOnlyRoots: readonly string[]
): { ok: true } | { ok: false; reason: 'read_write_overlap' } {
  return hasReadWriteOverlap(writableRoots, readOnlyRoots)
    ? { ok: false, reason: 'read_write_overlap' }
    : { ok: true }
}

// ─── 2. Fail-Closed Worktree Origin & Mount Verification ───────────────────

export interface MountOriginCandidate {
  projectId: string
  workspacePath: string | null
  worktreePath?: string | null
  worktreeBranch?: string | null
  access?: 'read' | 'write'
  sourcePath?: string | null
}

export type MountOriginFailureReason =
  | 'missing_project_folder'
  | 'missing_workspace_path'
  | 'workspace_not_found'
  | 'workspace_worktree_mismatch'
  | 'unverifiable_worktree_origin'
  | 'origin_mismatch'
  | 'folder_mismatch'

export type VerifyMountOriginResult =
  | { ok: true; kind: 'direct' | 'worktree'; origin: string }
  | { ok: false; reason: MountOriginFailureReason }

function isExistingDirectory(dirPath: string): boolean {
  try {
    return statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

function isNonSymlinkRegularFile(filePath: string): boolean {
  try {
    return lstatSync(filePath).isFile()
  } catch {
    return false
  }
}

/**
 * Resolves and bidirectionally verifies the physical source repository root of a
 * linked Git worktree:
 * 1. `<worktreePath>` must exist on disk as a directory;
 * 2. `<worktreePath>/.git` must be a genuine non-symlink regular file with `gitdir: <origin>/.git/worktrees/<name>`;
 * 3. `<gitDir>` and `<origin>/.git` must exist as directories;
 * 4. `<gitDir>/gitdir` must be a non-symlink regular file pointing back to `<worktreePath>/.git` (anti-forgery).
 *
 * Returns `null` if the directory is missing, forged, or cannot be verified.
 */
export function resolveWorktreeOrigin(worktreePath: string): string | null {
  try {
    if (!isExistingDirectory(worktreePath)) return null
    const dotGitPath = path.join(worktreePath, '.git')
    if (!isNonSymlinkRegularFile(dotGitPath)) return null

    const dotGit = readFileSync(dotGitPath, 'utf8')
    const match = /^\s*gitdir:\s*(.+?)\s*$/m.exec(dotGit)
    if (!match?.[1]) return null

    const gitDir = path.resolve(worktreePath, match[1])
    if (!isExistingDirectory(gitDir)) return null

    const realGitDir = realpathSync.native(gitDir)
    const originMatch = /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(realGitDir)
    if (!originMatch?.[1]) return null

    const originRepo = originMatch[1]
    if (!isExistingDirectory(originRepo) || !isExistingDirectory(path.join(originRepo, '.git'))) {
      return null
    }

    // Bidirectional worktree verification: `<gitDir>/gitdir` MUST point back to `<worktreePath>/.git`.
    const backPointerPath = path.join(realGitDir, 'gitdir')
    if (!isNonSymlinkRegularFile(backPointerPath)) return null
    const rawBackPointer = readFileSync(backPointerPath, 'utf8').trim()
    if (!rawBackPointer) return null
    const resolvedBackPointer = path.isAbsolute(rawBackPointer)
      ? path.resolve(rawBackPointer)
      : path.resolve(realGitDir, rawBackPointer)
    if (
      normalizePhysicalPath(resolvedBackPointer) !== normalizePhysicalPath(dotGitPath) ||
      normalizePhysicalPath(path.dirname(resolvedBackPointer)) !== normalizePhysicalPath(worktreePath)
    ) {
      return null
    }

    return normalizePhysicalPath(originRepo)
  } catch {
    return null
  }
}

/**
 * Single authoritative fail-closed verifier for BOTH primary and additional
 * project mounts (direct folders and linked Git worktrees).
 *
 * Refuses reuse or dispatch whenever:
 * - the registered project's `folderPath` is null/empty or missing on disk;
 * - the mount has no workspace/worktree path or the directory does not exist;
 * - a worktree mount's `workspacePath` and `worktreePath` physically diverge;
 * - a worktree mount cannot prove live bidirectional `.git` origin matching `projectFolderPath`;
 * - persisted `sourcePath` or `registryOrigin` (baseline checks only, never bypasses) conflicts.
 */
export function verifyMountOrigin(
  mount: MountOriginCandidate,
  projectFolderPath: string | null | undefined,
  options?: { registryOrigin?: string | null }
): VerifyMountOriginResult {
  if (!projectFolderPath?.trim() || !isExistingDirectory(projectFolderPath)) {
    return { ok: false, reason: 'missing_project_folder' }
  }
  const expectedPhysical = normalizePhysicalPath(projectFolderPath)

  if (mount.worktreePath || mount.worktreeBranch) {
    // Worktree mounts MUST always supply a valid existing workspacePath physically matching worktreePath.
    const wsRaw = mount.workspacePath?.trim()
    if (!wsRaw) {
      return { ok: false, reason: 'missing_workspace_path' }
    }
    if (!isExistingDirectory(wsRaw)) {
      return { ok: false, reason: 'workspace_not_found' }
    }
    const wtRaw = mount.worktreePath?.trim()
    if (wtRaw) {
      if (!isExistingDirectory(wtRaw)) {
        return { ok: false, reason: 'workspace_not_found' }
      }
      if (normalizePhysicalPath(wsRaw) !== normalizePhysicalPath(wtRaw)) {
        return { ok: false, reason: 'workspace_worktree_mismatch' }
      }
    }
    const wtCheckPath = wtRaw || wsRaw

    // Live filesystem `.git` bidirectional verification is ALWAYS primary and mandatory.
    const liveOrigin = resolveWorktreeOrigin(wtCheckPath)
    if (!liveOrigin) {
      return { ok: false, reason: 'unverifiable_worktree_origin' }
    }
    if (liveOrigin !== expectedPhysical) {
      return { ok: false, reason: 'origin_mismatch' }
    }

    // Persisted sourcePath and registryOrigin act strictly as additional baseline cross-checks.
    if (mount.sourcePath?.trim() && normalizePhysicalPath(mount.sourcePath) !== expectedPhysical) {
      return { ok: false, reason: 'origin_mismatch' }
    }
    if (options?.registryOrigin?.trim() && normalizePhysicalPath(options.registryOrigin) !== expectedPhysical) {
      return { ok: false, reason: 'origin_mismatch' }
    }
    return { ok: true, kind: 'worktree', origin: liveOrigin }
  }

  if (!mount.workspacePath?.trim()) {
    return { ok: false, reason: 'missing_workspace_path' }
  }
  if (!isExistingDirectory(mount.workspacePath)) {
    return { ok: false, reason: 'workspace_not_found' }
  }
  const wsPhysical = normalizePhysicalPath(mount.workspacePath)
  if (wsPhysical !== expectedPhysical) {
    return { ok: false, reason: 'folder_mismatch' }
  }
  if (mount.sourcePath?.trim() && normalizePhysicalPath(mount.sourcePath) !== expectedPhysical) {
    return { ok: false, reason: 'origin_mismatch' }
  }
  return { ok: true, kind: 'direct', origin: wsPhysical }
}
