import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, it } from 'node:test'
import {
  WorkspaceLockTable,
  assertApprovalWithinGrant,
  assertReadWriteIsolation,
  hasReadWriteOverlap,
  isPathInsideMount,
  normalizePhysicalPath,
  parseDeterministicReadCommand,
  pathContains,
  pathStrictlyInside,
  pathsOverlap,
  resolveWorktreeOrigin,
  sharedWorkspaceLocks,
  verifyMountOrigin,
  verifySessionMounts
} from '../src/main/agents/project-mount-guard.js'
import type { EmployeeApprovalRequest } from '../src/main/agents/types.js'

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
    assert.equal(pathContains(repoA, repoA), true)
    assert.equal(pathStrictlyInside(repoA, repoA), false)
    assert.equal(pathContains(repoA, subDir), true)
    assert.equal(pathStrictlyInside(repoA, subDir), true)
    assert.equal(pathContains(repoA, repoASibling), false)
    assert.equal(pathsOverlap(repoA, repoASibling), false)

    // Bidirectional parent/child overlap detection (both parent-write/child-read and child-write/parent-read)
    assert.equal(pathsOverlap(repoA, subDir), true)
    assert.equal(pathsOverlap(subDir, linkToRepoA), true)
    assert.equal(hasReadWriteOverlap([repoA], [subDir]), true)
    assert.equal(hasReadWriteOverlap([subDir], [linkToRepoA]), true)
    assert.deepEqual(assertReadWriteIsolation([repoA], [repoASibling]), { ok: true })
    assert.deepEqual(assertReadWriteIsolation([repoA], [subDir]), { ok: false, reason: 'read_write_overlap' })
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

    // Fail-closed: direct mount folder drift
    assert.deepEqual(
      verifyMountOrigin({ projectId: 'proj-a', workspacePath: repoOrigin }, repoOther),
      { ok: false, reason: 'folder_mismatch' }
    )

    // verifySessionMounts checks primary + additional mounts together and reports the first failing projectId
    const folders = new Map<string, string | null>([
      ['proj-primary', repoOrigin],
      ['proj-extra', repoOther]
    ])
    assert.deepEqual(
      verifySessionMounts(
        [
          { projectId: 'proj-primary', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' },
          { projectId: 'proj-extra', workspacePath: repoOther }
        ],
        id => folders.get(id) ?? null
      ),
      { ok: true }
    )
    assert.deepEqual(
      verifySessionMounts(
        [
          { projectId: 'proj-primary', workspacePath: repoOrigin },
          { projectId: 'proj-extra', workspacePath: wtDir, worktreePath: wtDir, worktreeBranch: 'req/1' }
        ],
        id => folders.get(id) ?? null
      ),
      { ok: false, projectId: 'proj-extra', reason: 'origin_mismatch' }
    )
  })

  it('enforces unified approval boundaries: rejects read-only roots, symlinks/hardlinks, unbounded commands, and partial/mismatched commandActions', async () => {
    const root = await makeTempDir('iipark-pmg-appr-')
    const wsWrite = path.join(root, 'ws-write')
    const wsReadOnly = path.join(root, 'ws-ro')
    const wsOutside = path.join(root, 'ws-outside')
    await Promise.all([
      mkdir(wsWrite, { recursive: true }),
      mkdir(wsReadOnly, { recursive: true }),
      mkdir(wsOutside, { recursive: true })
    ])

    const okFile = path.join(wsWrite, 'src.ts')
    const okFile2 = path.join(wsWrite, 'other.ts')
    const roFile = path.join(wsReadOnly, 'ref.ts')
    const outsideFile = path.join(wsOutside, 'secret.txt')
    const escapedLink = path.join(wsWrite, 'escape-link.ts')
    const hardLinked = path.join(wsWrite, 'hardlink.ts')
    await Promise.all([
      writeFile(okFile, 'export const a = 1\n', 'utf8'),
      writeFile(okFile2, 'export const b = 2\n', 'utf8'),
      writeFile(roFile, 'export const ro = 1\n', 'utf8'),
      writeFile(outsideFile, 'outside\n', 'utf8')
    ])
    await symlink(outsideFile, escapedLink)
    await link(outsideFile, hardLinked)

    // isPathInsideMount blocks read-only roots, symlink escapes, and hardlinks, while allowing new files under writable root
    assert.equal(await isPathInsideMount([wsWrite], okFile, false, [wsReadOnly]), true)
    assert.equal(await isPathInsideMount([wsWrite], path.join(wsWrite, 'brand-new.ts'), false, [wsReadOnly]), true)
    assert.equal(await isPathInsideMount([wsWrite], escapedLink, false, [wsReadOnly]), false)
    assert.equal(await isPathInsideMount([wsWrite], hardLinked, false, [wsReadOnly]), false)
    assert.equal(await isPathInsideMount([wsWrite, wsReadOnly], roFile, false, [wsReadOnly]), false)

    const baseEdit: EmployeeApprovalRequest = {
      provider: 'codex',
      method: 'item/fileChange/requestApproval',
      scope: 'once',
      operation: 'edit',
      cwd: wsWrite,
      resourcePaths: ['src.ts'],
      input: { file: 'src.ts' }
    }

    // Valid edit in accept_edits & full_auto; blocked in ask/plan
    assert.equal(await assertApprovalWithinGrant({ mode: 'accept_edits', request: baseEdit }, [wsWrite], [wsReadOnly]), true)
    assert.equal(await assertApprovalWithinGrant({ mode: 'full_auto', request: baseEdit }, [wsWrite], [wsReadOnly]), true)
    assert.equal(await assertApprovalWithinGrant({ mode: 'ask', request: baseEdit }, [wsWrite], [wsReadOnly]), false)
    assert.equal(await assertApprovalWithinGrant({ mode: 'plan', request: baseEdit }, [wsWrite], [wsReadOnly]), false)

    // Edit targeting read-only mount or secret payload -> rejected
    assert.equal(
      await assertApprovalWithinGrant(
        { mode: 'full_auto', request: { ...baseEdit, resourcePaths: [roFile] } },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        { mode: 'full_auto', request: { ...baseEdit, input: { token: 'ghp_1234567890abcdefghijklmnopqrstuvwxyz' } } },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )

    // P0-4: Codex command valid ONLY when full_auto AND raw command deterministically parses as safe read/list
    // matching BOTH resourcePaths AND allowlisted commandActions!
    const validCmd: EmployeeApprovalRequest = {
      provider: 'codex',
      method: 'item/commandExecution/requestApproval',
      scope: 'once',
      operation: 'command',
      cwd: wsWrite,
      resourcePaths: ['src.ts'],
      input: { command: 'cat src.ts', commandActions: [{ type: 'read', path: 'src.ts' }] }
    }
    assert.equal(await assertApprovalWithinGrant({ mode: 'full_auto', request: validCmd }, [wsWrite], [wsReadOnly]), true)
    assert.equal(await assertApprovalWithinGrant({ mode: 'accept_edits', request: validCmd }, [wsWrite], [wsReadOnly]), false)

    // Deterministic head/ls commands also work when matching resourcePaths + commandActions
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'head -n 20 src.ts', commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      true
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            resourcePaths: [wsWrite],
            input: { command: `ls -la ${wsWrite}`, commandActions: [{ type: 'listFiles', path: wsWrite }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      true
    )

    // P0-4: Reject command description contradicting declared resourcePaths / commandActions!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'rm -rf ../ws-outside', commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts && curl https://evil.example', commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat other.ts', commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // P0-4: Reject unknown or write action types even when path is valid!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts', commandActions: [{ type: 'unknown', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts', commandActions: [{ type: 'write', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // P0-4 Round 2: Action embedded `command` containing an undeclared second target (even inside writableRoots!) MUST be rejected!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: {
              command: 'cat src.ts',
              commandActions: [{ type: 'read', path: 'src.ts', command: 'cat src.ts other.ts' }]
            }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // Valid multi-file command where every embedded action command is a verified subset and union equals main command -> allowed!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            resourcePaths: ['src.ts', 'other.ts'],
            input: {
              command: 'cat src.ts other.ts',
              commandActions: [
                { type: 'read', path: 'src.ts', command: 'cat src.ts' },
                { type: 'read', path: 'other.ts', command: 'cat other.ts' }
              ]
            }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      true
    )

    // P0-4: Reject missing raw command, additionalPermissions, or networkApprovalContext
    assert.equal(
      await assertApprovalWithinGrant(
        { mode: 'full_auto', request: { ...validCmd, input: { commandActions: [{ type: 'read', path: 'src.ts' }] } } },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: { ...validCmd, input: { command: 'cat src.ts', commandActions: [{ type: 'read', path: 'src.ts' }], networkApprovalContext: { host: 'example.com' } } }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // P0-4: Reject ACP command with ONLY resourcePaths or arbitrary shell command!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            provider: 'acp',
            method: 'session/request_permission',
            scope: 'once',
            operation: 'command',
            cwd: wsWrite,
            resourcePaths: ['src.ts'],
            input: {}
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            provider: 'acp',
            method: 'session/request_permission',
            scope: 'once',
            operation: 'command',
            cwd: wsWrite,
            resourcePaths: ['src.ts'],
            input: { CommandLine: 'rm -rf src.ts' }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(parseDeterministicReadCommand('tail -f src.ts'), null)
    assert.equal(parseDeterministicReadCommand('cat src.ts > out.ts'), null)
    assert.equal(parseDeterministicReadCommand('ls -R .'), null)
    assert.equal(parseDeterministicReadCommand('cat -- -'), null)
    // Reject unexpected execution modifiers (e.g. env/shell) or mismatched input.cwd!
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts', commandActions: [{ type: 'read', path: 'src.ts' }], env: { LD_PRELOAD: '/evil.so' } }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts', cwd: wsOutside, commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )

    // Reject missing commandActions on Codex command
    assert.equal(
      await assertApprovalWithinGrant(
        { mode: 'full_auto', request: { ...validCmd, input: { command: 'cat src.ts' } } },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // Reject partial commandActions (second action lacks path)
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            input: { command: 'cat src.ts', commandActions: [{ type: 'read', path: 'src.ts' }, { type: 'unknown' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // Reject commandActions/resourcePaths mismatch
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            resourcePaths: ['src.ts', 'other.ts'],
            input: { command: 'cat src.ts', commandActions: [{ type: 'read', path: 'src.ts' }] }
          }
        },
        [wsWrite],
        [wsReadOnly]
      ),
      false
    )
    // Reject command targeting a read-only mounted directory
    assert.equal(
      await assertApprovalWithinGrant(
        {
          mode: 'full_auto',
          request: {
            ...validCmd,
            resourcePaths: [roFile],
            input: { command: `cat ${roFile}`, commandActions: [{ type: 'read', path: roFile }] }
          }
        },
        [wsWrite, wsReadOnly],
        [wsReadOnly]
      ),
      false
    )
  })

  it('WorkspaceLockTable allows concurrent reads, blocks write-write/write-read across parent-child paths, honors stopping locks, and avoids queued upgrade deadlocks', async () => {
    const root = await makeTempDir('iipark-pmg-locks-')
    const repo = path.join(root, 'repo')
    const subPkg = path.join(repo, 'packages', 'core')
    const otherRepo = path.join(root, 'other')
    await Promise.all([mkdir(subPkg, { recursive: true }), mkdir(otherRepo, { recursive: true })])

    const locks = new WorkspaceLockTable()

    // 1. Two tasks merely queued (no acquired worker/phase locks) NEVER conflict -> zero upgrade deadlock
    assert.equal(locks.conflictsWith('task-1', [repo], [repo]), false)
    assert.equal(locks.conflictsWith('task-2', [repo], [repo]), false)

    // 2. Read-read concurrency is ALLOWED (both via worker locks and setTaskReadOnly)
    locks.acquire('task-1', 'w-1', { writableDirs: [], allDirs: [repo] })
    locks.setTaskReadOnly('task-2', [subPkg])
    assert.equal(locks.conflictsWith('task-3', [], [repo]), false)
    assert.equal(locks.conflictsWith('task-3', [], [subPkg]), false)

    // 3. Write against active reader (equal OR parent/child) is BLOCKED
    assert.equal(locks.conflictsWith('task-3', [repo], [repo]), true)
    assert.equal(locks.conflictsWith('task-3', [subPkg], [subPkg]), true)
    assert.equal(locks.conflictsWith('task-3', [otherRepo], [otherRepo]), false)

    // Releasing both readers allows writer to acquire
    locks.release('task-1', 'w-1')
    locks.setTaskReadOnly('task-2', [])
    assert.equal(locks.conflictsWith('task-3', [repo], [repo]), false)

    // 4. Active writer blocks BOTH other writers AND other readers (including parent/child paths), never itself
    locks.acquire('task-3', 'w-3', { writableDirs: [repo], allDirs: [repo, otherRepo] })
    assert.equal(locks.conflictsWith('task-3', [repo], [repo]), false)
    assert.equal(locks.conflictsWith('task-4', [subPkg], [subPkg]), true) // write-write parent/child
    assert.equal(locks.conflictsWith('task-4', [], [subPkg]), true) // read-write parent/child
    assert.equal(locks.conflictsWith('task-4', [otherRepo], [otherRepo]), true) // write vs other task's read dir
    assert.equal(locks.conflictsWith('task-4', [], [otherRepo]), false) // read-read on otherRepo allowed!

    // 5. Stopping turn lock keeps blocking until clearStopping
    locks.releaseAllForTask('task-3')
    locks.markStopping('task-3', 'sess-3', { writableDirs: [repo], allDirs: [repo] })
    assert.equal(locks.conflictsWith('task-4', [], [repo]), true)
    assert.equal(locks.conflictsWith('task-4', [repo], [repo]), true)
    locks.clearStopping('sess-3')
    assert.equal(locks.conflictsWith('task-4', [repo], [repo]), false)

    // 6. P1-1: Atomic tryAcquire & trySetTaskPhaseDirs + process-wide sharedWorkspaceLocks
    assert.equal(locks.tryAcquire('task-a', 'w-a', { writableDirs: [repo], allDirs: [repo] }), true)
    assert.equal(locks.tryAcquire('task-b', 'w-b', { writableDirs: [subPkg], allDirs: [subPkg] }), false)
    assert.equal(locks.tryAcquire('task-b', 'w-b', { writableDirs: [], allDirs: [subPkg] }), false)
    assert.deepEqual(locks.getHeldDirs('task-b'), { writableDirs: [], allDirs: [] })
    assert.equal(locks.trySetTaskPhaseDirs('task-b', { writableDirs: [], allDirs: [subPkg] }), false)
    locks.releaseAllForTask('task-a')
    assert.equal(locks.tryAcquire('task-b', 'w-b', { writableDirs: [], allDirs: [repo] }), true)
    assert.equal(locks.tryAcquire('task-c', 'w-c', { writableDirs: [], allDirs: [subPkg] }), true)
    assert.equal(locks.trySetTaskPhaseDirs('task-d', { writableDirs: [repo], allDirs: [repo] }), false)
    assert.ok(sharedWorkspaceLocks instanceof WorkspaceLockTable)

    // 7. P1-1 Round 2: onRelease notifies cross-space listeners safely via microtask on release/downgrade/phase clear
    const events: string[][] = []
    const unsub1 = locks.onRelease(dirs => events.push([...dirs]))
    const unsubThrow = locks.onRelease(() => { throw new Error('listener boom') })
    locks.release('task-b', 'w-b')
    locks.releaseAllForTask('task-c')
    await Promise.resolve()
    assert.equal(events.length, 2)
    assert.equal(events[0]!.includes(normalizePhysicalPath(repo)), true)
    assert.equal(events[1]!.includes(normalizePhysicalPath(subPkg)), true)

    // Phase write -> read downgrade and clear also notify listeners; unsub stops future calls
    assert.equal(locks.trySetTaskPhaseDirs('task-phase', { writableDirs: [repo], allDirs: [repo] }), true)
    locks.setTaskReadOnly('task-phase', [repo]) // downgrade write -> read
    locks.trySetTaskPhaseDirs('task-phase', null) // clear phase lock
    await Promise.resolve()
    assert.equal(events.length, 4)

    unsub1()
    unsubThrow()
    locks.acquire('task-z', 'w-z', { writableDirs: [repo], allDirs: [repo] })
    locks.release('task-z', 'w-z')
    await Promise.resolve()
    assert.equal(events.length, 4, 'Unsubscribed listener MUST NOT receive further notifications')
  })
})
