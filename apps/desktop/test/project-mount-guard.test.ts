import assert from 'node:assert/strict'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  anyPathsOverlap,
  assertReadWriteIsolation,
  containsPath,
  hasReadWriteOverlap,
  normalizePhysicalPath,
  pathContains,
  pathStrictlyInside,
  pathsOverlap,
  resolveWorktreeOrigin,
  stableDirectory,
  verifiedPath,
  verifyMountOrigin
} from '../src/main/agents/project-mount-guard.js'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('agents/project-mount-guard', () => {
  it('normalizes physical paths through symlinks, trailing slashes, and non-existent leaf paths without sibling false positives', async () => {
    const root = await makeTempDir('iipark-pmg-paths-')
    const repoA = path.join(root, 'app')
    const repoASibling = path.join(root, 'app-2')
    const subDir = path.join(repoA, 'packages', 'ui')
    const linkToRepoA = path.join(root, 'app-symlink')
    await Promise.all([mkdir(subDir, { recursive: true }), mkdir(repoASibling, { recursive: true })])
    await symlink(repoA, linkToRepoA)

    // Symlink + trailing slash + non-existent nested file resolve to the same physical prefix
    assert.equal(normalizePhysicalPath(linkToRepoA + path.sep), normalizePhysicalPath(repoA))
    assert.equal(
      normalizePhysicalPath(path.join(linkToRepoA, 'packages', 'ui', 'new-file.ts')),
      normalizePhysicalPath(path.join(subDir, 'new-file.ts'))
    )

    // Containment and strict containment
    assert.equal(containsPath(repoA, repoA), true)
    assert.equal(containsPath(repoA, subDir), true)
    assert.equal(containsPath(repoA, repoASibling), false)
    assert.equal(pathContains(repoA, repoA), true)
    assert.equal(pathStrictlyInside(repoA, repoA), false)
    assert.equal(pathContains(repoA, subDir), true)
    assert.equal(pathStrictlyInside(repoA, subDir), true)
    assert.equal(pathContains(repoA, repoASibling), false)
    assert.equal(pathsOverlap(repoA, repoASibling), false)

    // Bidirectional parent/child overlap detection (both parent-write/child-read and child-write/parent-read)
    assert.equal(pathsOverlap(repoA, subDir), true)
    assert.equal(pathsOverlap(subDir, linkToRepoA), true)
    assert.equal(anyPathsOverlap([repoA], [repoASibling]), false)
    assert.equal(anyPathsOverlap([repoA], [subDir]), true)
    assert.equal(hasReadWriteOverlap([repoA], [subDir]), true)
    assert.equal(hasReadWriteOverlap([subDir], [linkToRepoA]), true)
    assert.deepEqual(assertReadWriteIsolation([repoA], [repoASibling]), { ok: true })
    assert.deepEqual(assertReadWriteIsolation([repoA], [subDir]), { ok: false, reason: 'read_write_overlap' })
  })

  it('stableDirectory and verifiedPath reject symlink escapes and non-regular kinds', async () => {
    const root = await makeTempDir('iipark-pmg-verified-')
    const physicalRoot = realpathSync.native(root)
    const dirA = path.join(physicalRoot, 'dir-a')
    const outside = path.join(physicalRoot, 'outside')
    await Promise.all([mkdir(dirA, { recursive: true }), mkdir(outside, { recursive: true })])

    const okFile = path.join(dirA, 'note.txt')
    const outFile = path.join(outside, 'secret.txt')
    await Promise.all([
      writeFile(okFile, 'ok\n', 'utf8'),
      writeFile(outFile, 'secret\n', 'utf8')
    ])
    const linkDir = path.join(dirA, 'link-dir')
    const linkFile = path.join(dirA, 'link-file.txt')
    await symlink(outside, linkDir)
    await symlink(outFile, linkFile)

    assert.equal(stableDirectory(dirA), dirA)
    assert.equal(stableDirectory(linkDir), null)
    assert.equal(stableDirectory(okFile), null)

    assert.equal(verifiedPath(dirA, okFile, 'file'), okFile)
    assert.equal(verifiedPath(dirA, okFile, 'dir'), null)
    assert.equal(verifiedPath(dirA, dirA, 'dir'), dirA)
    assert.equal(verifiedPath(dirA, linkFile, 'file'), null)
    assert.equal(verifiedPath(dirA, linkDir, 'dir'), null)
    assert.equal(verifiedPath(dirA, outFile, 'either'), null)
  })

  it('verifies direct and Git worktree mount origins strictly fail-closed on cleared folder, unverifiable origin, or drift', async () => {
    const root = await makeTempDir('iipark-pmg-wt-')
    const repoOrigin = path.join(root, 'repo-origin')
    const repoOther = path.join(root, 'repo-other')
    const wtDir = path.join(root, 'worktree-1')
    const fakeWtNoGit = path.join(root, 'worktree-no-git')
    await Promise.all([
      mkdir(path.join(repoOrigin, '.git', 'worktrees', 'wt-1'), { recursive: true }),
      mkdir(repoOther, { recursive: true }),
      mkdir(wtDir, { recursive: true }),
      mkdir(fakeWtNoGit, { recursive: true })
    ])
    await writeFile(
      path.join(wtDir, '.git'),
      `gitdir: ${path.join(repoOrigin, '.git', 'worktrees', 'wt-1')}\n`,
      'utf8'
    )
    await writeFile(
      path.join(repoOrigin, '.git', 'worktrees', 'wt-1', 'gitdir'),
      `${path.join(wtDir, '.git')}\n`,
      'utf8'
    )

    // resolveWorktreeOrigin extracts physical repo root; returns null when .git missing or invalid
    assert.equal(resolveWorktreeOrigin(wtDir), normalizePhysicalPath(repoOrigin))
    assert.equal(resolveWorktreeOrigin(fakeWtNoGit), null)

    // P0-3 Anti-forgery: forged `.git` pointing to valid repo worktree dir WITHOUT matching back-pointer MUST fail!
    const forgedWt = path.join(root, 'forged-worktree')
    await mkdir(forgedWt, { recursive: true })
    await writeFile(
      path.join(forgedWt, '.git'),
      `gitdir: ${path.join(repoOrigin, '.git', 'worktrees', 'wt-1')}\n`,
      'utf8'
    )
    assert.equal(resolveWorktreeOrigin(forgedWt), null)
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: forgedWt, worktreePath: forgedWt, worktreeBranch: 'req/1', sourcePath: repoOrigin },
        repoOrigin,
        { registryOrigin: repoOrigin }
      ),
      { ok: false, reason: 'unverifiable_worktree_origin' }
    )

    // P0-3 Anti-forgery: symlinked `.git` pointing to a real worktree's `.git` file MUST fail!
    const symlinkDotGitWt = path.join(root, 'forged-symlink-dotgit')
    await mkdir(symlinkDotGitWt, { recursive: true })
    await symlink(path.join(wtDir, '.git'), path.join(symlinkDotGitWt, '.git'))
    assert.equal(resolveWorktreeOrigin(symlinkDotGitWt), null)
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: symlinkDotGitWt, worktreePath: symlinkDotGitWt, worktreeBranch: 'req/1', sourcePath: repoOrigin },
        repoOrigin
      ),
      { ok: false, reason: 'unverifiable_worktree_origin' }
    )

    // Valid worktree mount (verified bidirectionally via .git even without stamped sourcePath)
    const okWt = verifyMountOrigin(
      { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' },
      repoOrigin
    )
    assert.deepEqual(okWt, { ok: true, kind: 'worktree', origin: normalizePhysicalPath(repoOrigin) })

    // P0-3: worktree mount with valid worktreePath but workspacePath: null MUST fail!
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: null, worktreePath: wtDir, worktreeBranch: 'req/1', sourcePath: repoOrigin },
        repoOrigin
      ),
      { ok: false, reason: 'missing_workspace_path' }
    )

    // P0-3: workspacePath / worktreePath mismatch MUST fail even when worktreePath itself is valid!
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: repoOther, worktreePath: wtDir, worktreeBranch: 'req/1', sourcePath: repoOrigin },
        repoOrigin
      ),
      { ok: false, reason: 'workspace_worktree_mismatch' }
    )

    // P0-3: persisted sourcePath or registryOrigin conflict MUST fail even when live `.git` matches!
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1', sourcePath: repoOther },
        repoOrigin
      ),
      { ok: false, reason: 'origin_mismatch' }
    )
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' },
        repoOrigin,
        { registryOrigin: repoOther }
      ),
      { ok: false, reason: 'origin_mismatch' }
    )

    // P0-3: Deleted worktree directory MUST fail even if persisted sourcePath and registryOrigin are valid!
    const deletedWt = path.join(root, 'worktree-deleted')
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: deletedWt, worktreePath: deletedWt, worktreeBranch: 'req/gone', sourcePath: repoOrigin },
        repoOrigin,
        { registryOrigin: repoOrigin }
      ),
      { ok: false, reason: 'workspace_not_found' }
    )

    // P0-3: Missing project folder on disk MUST fail
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' },
        path.join(root, 'does-not-exist')
      ),
      { ok: false, reason: 'missing_project_folder' }
    )

    // Fail-closed: worktree origin drifted to another project folder
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' },
        repoOther
      ),
      { ok: false, reason: 'origin_mismatch' }
    )

    // Fail-closed: worktree with NO sourcePath, NO registryOrigin, and NO valid .git (origin === null)
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: fakeWtNoGit, worktreePath: fakeWtNoGit, worktreeBranch: 'req/old' },
        repoOrigin
      ),
      { ok: false, reason: 'unverifiable_worktree_origin' }
    )

    // Fail-closed: project folder cleared (null) MUST reject both direct and worktree mounts
    assert.deepEqual(
      verifyMountOrigin({ projectId: 'proj-a', workspacePath: repoOrigin }, null),
      { ok: false, reason: 'missing_project_folder' }
    )
    assert.deepEqual(
      verifyMountOrigin(
        { projectId: 'proj-a', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1', sourcePath: repoOrigin },
        null
      ),
      { ok: false, reason: 'missing_project_folder' }
    )

    // Fail-closed: direct mount folder drift and valid direct mount
    assert.deepEqual(
      verifyMountOrigin({ projectId: 'proj-a', workspacePath: repoOrigin }, repoOther),
      { ok: false, reason: 'folder_mismatch' }
    )
    assert.deepEqual(
      verifyMountOrigin({ projectId: 'proj-a', workspacePath: repoOrigin }, repoOrigin),
      { ok: true, kind: 'direct', origin: normalizePhysicalPath(repoOrigin) }
    )
  })
})
