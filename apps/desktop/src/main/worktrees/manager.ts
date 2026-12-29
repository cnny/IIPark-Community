import { directory, legacyRoot, privateDirectory, regular, repository, runGit, runWorktreeSetupCommand, verifiedTree } from './helper.js'
export { runGit } from './helper.js'
import { createHash } from 'node:crypto'
import { copyFile, lstat, realpath, mkdir, readFile, rm, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import { systemPath } from '../agents/project-mount-guard.js'
import { readSafeJsonWithPresence, writeAtomicFile } from '../company/store-base.js'
import type {
  ProjectWorktreeSetup,
  StageProjectBinding,
  WorktreeCleanupResult,
  WorktreeDiffOptions,
  WorktreeDiffResult,
  WorktreeEnsureInput,
  WorktreeInfo,
  WorktreeStatusInfo
} from '../../shared/types.js'

interface TrustedSetupRecord {
  sha256: string
  approvedAt: string
}

export function computeWorktreeSetupHash(projectId: string, setupCommand: string): string {
  return createHash('sha256').update(`${projectId}\0${setupCommand.trim()}`, 'utf8').digest('hex')
}

export interface SpaceScopedStageProjectBinding extends StageProjectBinding {
  spaceKey?: string | null
}

export interface StageProjectSuggestion {
  stageId: string
  requirementId: string
  spaceKey?: string | null
  recommendedProjectId: string | null
  recommendedProjectName?: string | null
  candidateProjectIds: string[]
  confidence: 'medium' | 'low'
  reason: string
  noLocalRepoReason?: string | null
  fallbackReason?: string | null
  source: 'heuristic' | 'fast_model'
  updatedAt: string
}

const MAX_DIFF_CHARS = 60_000
const MAX_UNTRACKED_PREVIEW_BYTES = 16 * 1024
const MAX_UNTRACKED_TOTAL_CHARS = 12_000

const NOISE_LOCKFILES = new Set([
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lock',
  'bun.lockb',
  'cargo.lock',
  'gemfile.lock',
  'poetry.lock',
  'composer.lock',
  'podfile.lock',
  'go.sum'
])

const NOISE_DIRS = new Set([
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'coverage',
  'node_modules',
  'vendor',
  '.turbo'
])

const NOISE_FILE_SUFFIXES = [
  '.min.js',
  '.min.css',
  '.map',
  '.snap',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.pdf',
  '.ttf',
  '.eot',
  '.zip'
]

const NOISE_FILE_PATTERNS = [/\.woff[^/]*$/i, /\.tar[^/]*$/i]

const GIT_NOISE_EXCLUDE_PATHSPECS: string[] = [
  ':(exclude)package-lock.json',
  ':(glob,exclude)**/package-lock.json',
  ':(exclude)yarn.lock',
  ':(glob,exclude)**/yarn.lock',
  ':(exclude)pnpm-lock.yaml',
  ':(glob,exclude)**/pnpm-lock.yaml',
  ':(exclude)bun.lock',
  ':(glob,exclude)**/bun.lock',
  ':(exclude)bun.lockb',
  ':(glob,exclude)**/bun.lockb',
  ':(exclude)Cargo.lock',
  ':(glob,exclude)**/Cargo.lock',
  ':(exclude)Gemfile.lock',
  ':(glob,exclude)**/Gemfile.lock',
  ':(exclude)poetry.lock',
  ':(glob,exclude)**/poetry.lock',
  ':(exclude)composer.lock',
  ':(glob,exclude)**/composer.lock',
  ':(exclude)Podfile.lock',
  ':(glob,exclude)**/Podfile.lock',
  ':(exclude)go.sum',
  ':(glob,exclude)**/go.sum',
  ':(exclude)dist/',
  ':(glob,exclude)**/dist/**',
  ':(exclude)build/',
  ':(glob,exclude)**/build/**',
  ':(exclude)out/',
  ':(glob,exclude)**/out/**',
  ':(exclude).next/',
  ':(glob,exclude)**/.next/**',
  ':(exclude).nuxt/',
  ':(glob,exclude)**/.nuxt/**',
  ':(exclude)coverage/',
  ':(glob,exclude)**/coverage/**',
  ':(exclude)node_modules/',
  ':(glob,exclude)**/node_modules/**',
  ':(exclude)vendor/',
  ':(glob,exclude)**/vendor/**',
  ':(exclude).turbo/',
  ':(glob,exclude)**/.turbo/**',
  ':(glob,exclude)**/*.min.js',
  ':(glob,exclude)**/*.min.css',
  ':(glob,exclude)**/*.map',
  ':(glob,exclude)**/*.snap',
  ':(glob,exclude)**/*.svg',
  ':(glob,exclude)**/*.png',
  ':(glob,exclude)**/*.jpg',
  ':(glob,exclude)**/*.jpeg',
  ':(glob,exclude)**/*.webp',
  ':(glob,exclude)**/*.gif',
  ':(glob,exclude)**/*.ico',
  ':(glob,exclude)**/*.pdf',
  ':(glob,exclude)**/*.woff*',
  ':(glob,exclude)**/*.ttf',
  ':(glob,exclude)**/*.eot',
  ':(glob,exclude)**/*.zip',
  ':(glob,exclude)**/*.tar*'
]

export function isNoiseDiffPath(relPath: string): boolean {
  const normalized = relPath
    .trim()
    .replace(/^"+|"+$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
  if (!normalized) return false

  const isDirEntry = normalized.endsWith('/')
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0) return false

  const dirSegments = isDirEntry ? segments : segments.slice(0, -1)
  for (const seg of dirSegments) {
    if (NOISE_DIRS.has(seg.toLowerCase())) return true
  }
  if (isDirEntry) return false

  const base = segments[segments.length - 1]!.toLowerCase()
  if (NOISE_LOCKFILES.has(base)) return true
  for (const suffix of NOISE_FILE_SUFFIXES) {
    if (base.endsWith(suffix)) return true
  }
  for (const pattern of NOISE_FILE_PATTERNS) {
    if (pattern.test(base)) return true
  }
  return false
}

function parseStatusPath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const arrowIdx = trimmed.indexOf(' -> ')
  const target = arrowIdx >= 0 ? trimmed.slice(arrowIdx + 4).trim() : trimmed
  return target.replace(/^"+|"+$/g, '')
}

interface PersistedWorktreeEntry {
  key: string
  requirementId: string
  requirementCode: string
  projectId: string
  projectFolderPath: string
  worktreePath: string
  branch: string
  baseBranch: string | null
  createdAt: string
  updatedAt: string
}

interface WorktreeManagerOptions {
  userDataPath: string
  worktreesRoot?: string
}

function slugifySegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return cleaned && !/^\.+$/.test(cleaned) ? cleaned : fallback.replace(/[^a-zA-Z0-9_-]/g, '-')
}

async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await stat(targetPath)
    return true
  } catch {
    return false
  }
}

async function tryGit(
  cwd: string,
  args: string[],
  timeout = 10_000,
  options?: { literal?: boolean }
): Promise<string | null> {
  try {
    const { stdout } = await runGit(cwd, args, timeout, options)
    return stdout.trim()
  } catch {
    return null
  }
}

async function atomicWriteJson(filePath: string, data: unknown, rootDir?: string): Promise<void> {
  privateDirectory(path.dirname(filePath))
  regular(filePath)
  await writeAtomicFile(filePath, `${JSON.stringify(data, null, 2)}\n`, rootDir ? { rootDir } : undefined)
}

export class WorktreeManager {
  private readonly stateDir: string
  private readonly worktreesRoot: string
  private readonly registryFile: string
  private readonly bindingsFile: string
  private readonly suggestionsFile: string
  private readonly trustedSetupsFile: string

  private initialized = false
  private initPromise: Promise<void> | null = null
  private stateQueue: Promise<unknown> = Promise.resolve()
  private registry = new Map<string, PersistedWorktreeEntry>()
  private stageBindings: Record<string, SpaceScopedStageProjectBinding> = {}
  private stageSuggestions: Record<string, StageProjectSuggestion> = {}
  private trustedSetups: Record<string, TrustedSetupRecord> = {}
  private readonly pendingEnsure = new Map<string, Promise<WorktreeInfo>>()

  constructor(options: WorktreeManagerOptions | string) {
    if (typeof options === 'string') {
      this.stateDir = systemPath(path.resolve(options))
      this.worktreesRoot = path.join(this.stateDir, 'worktrees')
    } else {
      this.stateDir = systemPath(path.resolve(options.userDataPath))
      this.worktreesRoot = options.worktreesRoot
        ? systemPath(path.resolve(options.worktreesRoot))
        : path.join(this.stateDir, 'worktrees')
    }
    this.registryFile = path.join(this.stateDir, 'worktree-registry.json')
    this.bindingsFile = path.join(this.stateDir, 'stage-project-bindings.json')
    this.suggestionsFile = path.join(this.stateDir, 'stage-project-suggestions.json')
    this.trustedSetupsFile = path.join(this.stateDir, 'trusted-worktree-setups.json')
  }

  public getWorktreesRoot(): string {
    return this.worktreesRoot
  }

  private withStateLock<T>(work: () => Promise<T>): Promise<T> {
    const next = this.stateQueue.then(work, work)
    this.stateQueue = next.then(() => undefined, () => undefined)
    return next
  }

  public async init(): Promise<void> {
    if (this.initialized) return
    if (!this.initPromise) {
      this.initPromise = this.doInit().catch(err => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  private async doInit(): Promise<void> {
    privateDirectory(this.stateDir)
    for (const file of [this.registryFile, this.bindingsFile, this.suggestionsFile, this.trustedSetupsFile]) {
      regular(file)
    }

    const regRes = await readSafeJsonWithPresence<unknown>(this.registryFile, { rootDir: this.stateDir })
    if (regRes.exists) {
      const parsed = regRes.value
      if (!Array.isArray(parsed)) throw new Error('Invalid worktree registry')
      for (const item of parsed) {
        if (!item || typeof item !== 'object' || typeof (item as { key?: unknown }).key !== 'string' || typeof (item as { worktreePath?: unknown }).worktreePath !== 'string') {
          throw new Error('Invalid worktree entry')
        }
        this.registry.set((item as PersistedWorktreeEntry).key, item as PersistedWorktreeEntry)
      }
    }

    try {
      const res = await readSafeJsonWithPresence<unknown>(this.bindingsFile, { rootDir: this.stateDir })
      if (res.exists && res.value && typeof res.value === 'object' && !Array.isArray(res.value)) {
        this.stageBindings = res.value as Record<string, SpaceScopedStageProjectBinding>
      }
    } catch {
      this.stageBindings = {}
    }

    try {
      const res = await readSafeJsonWithPresence<unknown>(this.suggestionsFile, { rootDir: this.stateDir })
      if (res.exists && res.value && typeof res.value === 'object' && !Array.isArray(res.value)) {
        this.stageSuggestions = res.value as Record<string, StageProjectSuggestion>
      }
    } catch {
      this.stageSuggestions = {}
    }

    try {
      const res = await readSafeJsonWithPresence<unknown>(this.trustedSetupsFile, { rootDir: this.stateDir })
      if (res.exists && res.value && typeof res.value === 'object' && !Array.isArray(res.value)) {
        const sanitized: Record<string, TrustedSetupRecord> = {}
        for (const [k, v] of Object.entries(res.value as Record<string, unknown>)) {
          if (!v || typeof v !== 'object' || Array.isArray(v)) continue
          const rec = v as Record<string, unknown>
          if (typeof rec.sha256 === 'string' && /^[a-f0-9]{64}$/.test(rec.sha256) && typeof rec.approvedAt === 'string') {
            sanitized[k] = { sha256: rec.sha256, approvedAt: rec.approvedAt }
          }
        }
        this.trustedSetups = sanitized
      }
    } catch {
      this.trustedSetups = {}
    }

    this.initialized = true
  }

  public async approveWorktreeSetup(projectId: string, setupCommand: string): Promise<string> {
    await this.init()
    const trimmedProjectId = projectId.trim()
    const trimmedCmd = setupCommand.trim()
    if (!trimmedProjectId || !trimmedCmd || trimmedCmd.includes('\0') || trimmedCmd.length > 4000) {
      throw new Error('Project ID and setup command are required for approval')
    }
    const digest = computeWorktreeSetupHash(trimmedProjectId, trimmedCmd)
    await this.withStateLock(async () => {
      const next: Record<string, TrustedSetupRecord> = {
        ...this.trustedSetups,
        [trimmedProjectId]: {
          sha256: digest,
          approvedAt: new Date().toISOString()
        }
      }
      await atomicWriteJson(this.trustedSetupsFile, next, this.stateDir)
      this.trustedSetups = next
    })
    return digest
  }

  public async revokeWorktreeSetup(projectId: string): Promise<void> {
    await this.init()
    const trimmedProjectId = projectId.trim()
    if (!trimmedProjectId) return
    await this.withStateLock(async () => {
      if (Object.hasOwn(this.trustedSetups, trimmedProjectId)) {
        const next = { ...this.trustedSetups }
        delete next[trimmedProjectId]
        await atomicWriteJson(this.trustedSetupsFile, next, this.stateDir)
        this.trustedSetups = next
      }
    })
  }

  public async isWorktreeSetupTrusted(projectId: string, setupCommand: string): Promise<boolean> {
    await this.init()
    const trimmedProjectId = projectId.trim()
    const trimmedCmd = setupCommand.trim()
    if (!trimmedProjectId || !trimmedCmd) return false
    const record = Object.hasOwn(this.trustedSetups, trimmedProjectId)
      ? this.trustedSetups[trimmedProjectId]
      : undefined
    if (!record) return false
    return record.sha256 === computeWorktreeSetupHash(trimmedProjectId, trimmedCmd)
  }

  private matchesSpaceKey(entrySpaceKey: string | null | undefined, requestedSpaceKey?: string | null): boolean {
    const requested = requestedSpaceKey?.trim()
    if (!requested) return true
    const entry = entrySpaceKey?.trim()
    // Backward-compatible: legacy records without spaceKey remain visible until overwritten.
    if (!entry) return true
    return entry === requested
  }

  public async getStageBindings(spaceKey?: string | null): Promise<Record<string, SpaceScopedStageProjectBinding>> {
    await this.init()
    const normalizedSpace = spaceKey?.trim() || null
    if (!normalizedSpace) {
      return structuredClone(this.stageBindings)
    }
    const filtered: Record<string, SpaceScopedStageProjectBinding> = {}
    for (const [stageId, binding] of Object.entries(this.stageBindings)) {
      if (this.matchesSpaceKey(binding.spaceKey, normalizedSpace)) {
        filtered[stageId] = structuredClone(binding)
      }
    }
    return filtered
  }

  public async setStageBinding(
    requirementStageId: string,
    requirementId: string,
    localProjectId: string | null,
    meta?: {
      source?: 'manual' | 'auto' | 'agent'
      matchConfidence?: 'high' | 'medium' | 'low'
      matchReason?: string | null
      additionalProjectIds?: string[]
      expectedBinding?: StageProjectBinding | null
      spaceKey?: string | null
    }
  ): Promise<Record<string, SpaceScopedStageProjectBinding>> {
    await this.init()
    const stageId = requirementStageId.trim()
    const normalizedSpace = meta?.spaceKey?.trim() || null
    if (!stageId) return this.getStageBindings(normalizedSpace)

    return this.withStateLock(async () => {
      const current = this.stageBindings[stageId]
      if (meta?.expectedBinding !== undefined && (current?.updatedAt !== meta.expectedBinding?.updatedAt ||
          current?.localProjectId !== meta.expectedBinding?.localProjectId || current?.source !== meta.expectedBinding?.source)) {
        return this.getStageBindings(normalizedSpace)
      }
      const source = meta?.source ?? 'manual'
      const normalizedProjectId =
        localProjectId === null ? null : localProjectId.trim() || null

      const nextBindings: Record<string, SpaceScopedStageProjectBinding> = {
        ...this.stageBindings,
        [stageId]: {
          requirementStageId: stageId,
          requirementId,
          localProjectId: normalizedProjectId,
          ...(normalizedProjectId && meta?.additionalProjectIds?.length
            ? { additionalProjectIds: meta.additionalProjectIds } : {}),
          ...(normalizedSpace ? { spaceKey: normalizedSpace } : {}),
          source,
          matchConfidence: source === 'auto' ? meta?.matchConfidence : undefined,
          matchReason: source === 'auto' ? (meta?.matchReason ?? null) : null,
          updatedAt: new Date().toISOString()
        }
      }

      await atomicWriteJson(this.bindingsFile, nextBindings, this.stateDir)
      this.stageBindings = nextBindings
      if (this.stageSuggestions[stageId]) {
        const nextSuggestions = { ...this.stageSuggestions }
        delete nextSuggestions[stageId]
        await atomicWriteJson(this.suggestionsFile, nextSuggestions, this.stateDir)
        this.stageSuggestions = nextSuggestions
      }
      return this.getStageBindings(normalizedSpace)
    })
  }

  public async getStageSuggestions(spaceKey?: string | null): Promise<Record<string, StageProjectSuggestion>> {
    await this.init()
    const normalizedSpace = spaceKey?.trim() || null
    const out: Record<string, StageProjectSuggestion> = {}
    for (const [stageId, suggestion] of Object.entries(this.stageSuggestions)) {
      if (!this.matchesSpaceKey(suggestion.spaceKey, normalizedSpace)) continue
      const existingBinding = this.stageBindings[stageId]
      if (
        existingBinding &&
        existingBinding.requirementId === suggestion.requirementId &&
        this.matchesSpaceKey(existingBinding.spaceKey, normalizedSpace)
      ) {
        continue
      }
      out[stageId] = structuredClone(suggestion)
    }
    return out
  }

  public async getStageSuggestion(
    requirementStageId: string,
    spaceKey?: string | null
  ): Promise<StageProjectSuggestion | null> {
    const stageId = requirementStageId.trim()
    if (!stageId) return null
    const all = await this.getStageSuggestions(spaceKey)
    return all[stageId] ?? null
  }

  public async setStageSuggestion(
    input: Omit<StageProjectSuggestion, 'updatedAt'> & { updatedAt?: string }
  ): Promise<Record<string, StageProjectSuggestion>> {
    await this.init()
    const stageId = input.stageId.trim()
    const normalizedSpace = input.spaceKey?.trim() || null
    if (!stageId) return this.getStageSuggestions(normalizedSpace)

    return this.withStateLock(async () => {
      const existingBinding = this.stageBindings[stageId]
      if (
        existingBinding &&
        existingBinding.requirementId === input.requirementId &&
        existingBinding.source !== 'auto' &&
        this.matchesSpaceKey(existingBinding.spaceKey, normalizedSpace)
      ) {
        return this.getStageSuggestions(normalizedSpace)
      }

      const candidateProjectIds = Array.from(
        new Set(
          (input.candidateProjectIds ?? [])
            .map((id) => id.trim())
            .filter(Boolean)
        )
      )
      const normalizedRecommendedId = input.recommendedProjectId?.trim() || null

      const nextSuggestions: Record<string, StageProjectSuggestion> = {
        ...this.stageSuggestions,
        [stageId]: {
          stageId,
          requirementId: input.requirementId,
          ...(normalizedSpace ? { spaceKey: normalizedSpace } : {}),
          recommendedProjectId: normalizedRecommendedId,
          ...(input.recommendedProjectName !== undefined
            ? { recommendedProjectName: input.recommendedProjectName }
            : {}),
          candidateProjectIds,
          confidence: input.confidence === 'medium' ? 'medium' : 'low',
          reason: input.reason.trim() || '未找到明确的项目匹配',
          ...(input.noLocalRepoReason ? { noLocalRepoReason: input.noLocalRepoReason.trim() } : {}),
          ...(input.fallbackReason ? { fallbackReason: input.fallbackReason.trim() } : {}),
          source: input.source,
          updatedAt: input.updatedAt ?? new Date().toISOString()
        }
      }

      await atomicWriteJson(this.suggestionsFile, nextSuggestions, this.stateDir)
      this.stageSuggestions = nextSuggestions
      return this.getStageSuggestions(normalizedSpace)
    })
  }

  public async clearStageSuggestion(
    requirementStageId: string,
    spaceKey?: string | null
  ): Promise<Record<string, StageProjectSuggestion>> {
    await this.init()
    const stageId = requirementStageId.trim()
    return this.withStateLock(async () => {
      if (stageId && this.stageSuggestions[stageId]) {
        const nextSuggestions = { ...this.stageSuggestions }
        delete nextSuggestions[stageId]
        await atomicWriteJson(this.suggestionsFile, nextSuggestions, this.stateDir)
        this.stageSuggestions = nextSuggestions
      }
      return this.getStageSuggestions(spaceKey)
    })
  }

  private validEntry(entry: PersistedWorktreeEntry): boolean {
    const tree = entry.worktreePath
    return typeof tree === 'string' && entry.key === entry.requirementId + '::' + entry.projectId &&
      [this.worktreesRoot, legacyRoot()].includes(path.dirname(path.dirname(tree))) &&
      entry.branch === 'iipark/' + path.basename(tree) &&
      verifiedTree(tree, entry.projectFolderPath, entry.branch)
  }

  public async listWorktrees(): Promise<WorktreeInfo[]> {
    await this.init()
    const out: WorktreeInfo[] = []
    for (const entry of this.registry.values()) {
      const exists = this.validEntry(entry)
      if (!exists) continue
      out.push({
        requirementId: entry.requirementId,
        requirementCode: entry.requirementCode,
        projectId: entry.projectId,
        projectFolderPath: entry.projectFolderPath,
        worktreePath: entry.worktreePath,
        branch: entry.branch,
        baseBranch: entry.baseBranch,
        isGitWorktree: true,
        created: false,
        copiedFiles: [],
        setupRan: false
      })
    }
    return out
  }

  public async ensureWorktree(
    input: WorktreeEnsureInput & { allowSetupCommand?: boolean }
  ): Promise<WorktreeInfo> {
    await this.init()
    const key = `${input.requirementId}::${input.projectId}`
    const existingPromise = this.pendingEnsure.get(key)
    if (existingPromise) {
      const result = await existingPromise
      if (result.projectId !== input.projectId || result.requirementId !== input.requirementId ||
          result.projectFolderPath !== directory(input.projectFolderPath) ||
          result.requirementCode !== input.requirementCode) throw new Error('Conflicting worktree binding')
      return result
    }

    const promise = this.ensureWorktreeInternal(key, input).finally(() => {
      this.pendingEnsure.delete(key)
    })
    this.pendingEnsure.set(key, promise)
    return promise
  }

  private async ensureWorktreeInternal(
    key: string,
    input: WorktreeEnsureInput & { allowSetupCommand?: boolean }
  ): Promise<WorktreeInfo> {
    const projectFolderPath = directory(input.projectFolderPath.trim())
    const reqSlug = slugifySegment(input.requirementCode, `req-${input.requirementId.slice(0, 8)}`)
    const branch = `iipark/${reqSlug}`

    // Verify source folder is a git repository with at least one commit
    const gitTopLevel = repository(projectFolderPath)?.root
    const registered = this.registry.get(key)
    if (registered) {
      if (registered.projectId !== input.projectId || registered.requirementId !== input.requirementId ||
          registered.projectFolderPath !== projectFolderPath || registered.branch !== branch ||
          registered.requirementCode !== input.requirementCode || !this.validEntry(registered)) {
        throw new Error('Worktree binding or Git origin changed')
      }
      await runGit(registered.worktreePath, ['rev-parse', '--verify', 'HEAD'])
      return { ...registered, isGitWorktree: true, created: false, copiedFiles: [], setupRan: false }
    }
    if (!gitTopLevel) {
      return {
        requirementId: input.requirementId,
        requirementCode: input.requirementCode,
        projectId: input.projectId,
        projectFolderPath,
        worktreePath: projectFolderPath,
        branch: '',
        baseBranch: null,
        isGitWorktree: false,
        created: false,
        copiedFiles: [],
        setupRan: false
      }
    }

    const repoRoot = gitTopLevel
    if (repoRoot !== projectFolderPath || input.baseBranch?.trim().startsWith('-')) throw new Error('Invalid project or base')
    await runGit(repoRoot, ['rev-parse', '--show-toplevel'])
    const headCommit = await tryGit(repoRoot, ['rev-parse', '--verify', 'HEAD'])
    if (!headCommit) {
      return {
        requirementId: input.requirementId,
        requirementCode: input.requirementCode,
        projectId: input.projectId,
        projectFolderPath: repoRoot,
        worktreePath: repoRoot,
        branch: '',
        baseBranch: null,
        isGitWorktree: false,
        created: false,
        copiedFiles: [],
        setupRan: false
      }
    }

    const detectedBaseBranch =
      (input.baseBranch?.trim() &&
      (await tryGit(repoRoot, ['rev-parse', '--verify', input.baseBranch.trim()]))
        ? input.baseBranch.trim()
        : null) ||
      (await tryGit(repoRoot, ['symbolic-ref', '--short', 'HEAD'])) ||
      (await this.detectDefaultBranch(repoRoot)) ||
      'HEAD'

    // A matching branch alone never authorizes adopting a checkout.
    const projectSlug = slugifySegment(input.projectName?.trim() || path.basename(repoRoot), 'project')
    const parent = privateDirectory(path.join(this.worktreesRoot, projectSlug))
    let worktreePath = path.join(parent, reqSlug)
    if (await pathExists(worktreePath)) {
      const collision = [...this.registry.values()].find(entry => entry.worktreePath === worktreePath)
      if (!collision || !this.validEntry(collision) || collision.projectFolderPath === repoRoot) {
        throw new Error('Worktree path already occupied')
      }
      const suffix = createHash('sha256').update(repoRoot).digest('hex').slice(0, 8)
      worktreePath = path.join(privateDirectory(path.join(this.worktreesRoot, projectSlug + '-' + suffix)), reqSlug)
    }
    if (await this.findWorktreeForBranch(repoRoot, branch)) throw new Error('Unregistered worktree branch')
    await mkdir(worktreePath, { mode: 0o700 })

    const branchExists = Boolean(
      await tryGit(repoRoot, ['show-ref', '--verify', `refs/heads/${branch}`])
    )
    let worktreeAdded = false
    const createdBranch = !branchExists
    try {
      if (branchExists) {
        await runGit(repoRoot, ['worktree', 'add', worktreePath, branch], 30_000, { target: worktreePath })
      } else {
        await runGit(
          repoRoot,
          ['worktree', 'add', '-b', branch, worktreePath, detectedBaseBranch],
          30_000, { target: worktreePath }
        )
      }
      worktreeAdded = true

      if (!verifiedTree(worktreePath, repoRoot, branch)) throw new Error('Invalid checkout')
      // Apply project worktreeSetup: copyFiles & explicitly user-trusted setupCommand
      const { copiedFiles, setupRan, setupError } = await this.applyWorktreeSetup(
        input.projectId,
        repoRoot,
        worktreePath,
        input.worktreeSetup,
        input.allowSetupCommand !== false
      )

      if (!verifiedTree(worktreePath, repoRoot, branch)) throw new Error('Setup changed repository')
      await this.upsertRegistryEntry(key, {
        requirementId: input.requirementId,
        requirementCode: input.requirementCode,
        projectId: input.projectId,
        projectFolderPath: repoRoot,
        worktreePath,
        branch,
        baseBranch: detectedBaseBranch
      })

      return {
        requirementId: input.requirementId,
        requirementCode: input.requirementCode,
        projectId: input.projectId,
        projectFolderPath: repoRoot,
        worktreePath,
        branch,
        baseBranch: detectedBaseBranch,
        isGitWorktree: true,
        created: true,
        copiedFiles,
        setupRan,
        setupError
      }
    } catch (err) {
      if (worktreeAdded) {
        await runGit(repoRoot, ['worktree', 'remove', '--force', worktreePath], 20_000, { target: worktreePath }).catch(() => undefined)
      }
      await rm(worktreePath, { recursive: true, force: true }).catch(() => undefined)
      if (createdBranch) {
        await runGit(repoRoot, ['branch', '-D', '--', branch]).catch(() => undefined)
      }
      throw err
    }
  }

  private async applyWorktreeSetup(
    projectId: string,
    repoRoot: string,
    worktreePath: string,
    setup: ProjectWorktreeSetup | null | undefined,
    allowSetupCommand: boolean
  ): Promise<{ copiedFiles: string[]; setupRan: boolean; setupError?: string | null }> {
    const copiedFiles: string[] = []
    const filesToCopy = Array.isArray(setup?.copyFiles)
      ? setup.copyFiles
      : []

    for (const rawRel of filesToCopy) {
      const trimmed = rawRel.trim()
      if (!trimmed) continue
      const normalizedRel = path.normalize(trimmed)
      if (path.isAbsolute(normalizedRel) || normalizedRel.startsWith('..')) {
        continue
      }
      const src = path.resolve(repoRoot, normalizedRel)
      const dest = path.resolve(worktreePath, normalizedRel)
      if (normalizedRel.split(path.sep).some(part => part.toLowerCase() === '.git')) continue
      try {
        const info = await lstat(src)
        if (!info.isFile() || info.nlink !== 1 || await realpath(src) !== src) continue
        privateDirectory(path.dirname(dest))
        await copyFile(src, dest, constants.COPYFILE_EXCL)
        copiedFiles.push(trimmed)
      } catch {
        // Ignore individual copy errors so worktree creation remains non-blocking
      }
    }

    let setupRan = false
    let setupError: string | null = null
    if (setup?.setupCommand?.trim()) {
      const cmd = setup.setupCommand.trim()
      const trusted = allowSetupCommand && await this.isWorktreeSetupTrusted(projectId, cmd)
      if (!trusted) {
        setupRan = false
        setupError = 'Worktree setup command requires explicit user approval before execution.'
      } else {
        try {
          await runWorktreeSetupCommand(worktreePath, cmd, 120_000)
          setupRan = true
        } catch (err) {
          setupRan = true
          const stderr = (err as { stderr?: string })?.stderr?.trim()
          setupError = stderr || (err instanceof Error ? err.message : String(err))
        }
      }
    }

    return { copiedFiles, setupRan, setupError }
  }

  public async getWorktreeStatus(worktreePath: string): Promise<WorktreeStatusInfo> {
    await this.init()
    const resolved = path.resolve(worktreePath)
    const binding = [...this.registry.values()].find(entry => entry.worktreePath === resolved)
    if (!binding || !this.validEntry(binding)) throw new Error('Unverified worktree')
    if (!(await pathExists(resolved))) {
      return {
        exists: false,
        isGitWorktree: false,
        worktreePath: resolved,
        branch: null,
        dirtyCount: 0,
        stagedCount: 0,
        untrackedCount: 0
      }
    }
    const inside = await tryGit(resolved, ['rev-parse', '--is-inside-work-tree'])
    if (inside !== 'true') {
      return {
        exists: true,
        isGitWorktree: false,
        worktreePath: resolved,
        branch: null,
        dirtyCount: 0,
        stagedCount: 0,
        untrackedCount: 0
      }
    }
    const branch = await tryGit(resolved, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const statusRaw = (await tryGit(resolved, ['status', '--porcelain=v1'])) ?? ''
    let dirtyCount = 0
    let stagedCount = 0
    let untrackedCount = 0
    for (const line of statusRaw.split('\n')) {
      if (!line || line.length < 2) continue
      const x = line[0]!
      const y = line[1]!
      if (x === '?' && y === '?') {
        untrackedCount++
        dirtyCount++
      } else {
        if (x !== ' ') stagedCount++
        if (y !== ' ' || x !== ' ') dirtyCount++
      }
    }
    return {
      exists: true,
      isGitWorktree: true,
      worktreePath: resolved,
      branch,
      dirtyCount,
      stagedCount,
      untrackedCount
    }
  }

  public async getWorktreeDiff(
    worktreePath: string,
    baseBranch?: string | null,
    options?: WorktreeDiffOptions
  ): Promise<WorktreeDiffResult> {
    await this.init()
    const resolved = path.resolve(worktreePath)
    const binding = [...this.registry.values()].find(entry => entry.worktreePath === resolved)
    if (!binding || !this.validEntry(binding)) throw new Error('Unverified worktree')
    if (!(await pathExists(resolved))) {
      return {
        ok: false,
        worktreePath: resolved,
        branch: null,
        baseBranch: baseBranch ?? null,
        commitSha: null,
        changedFiles: [],
        diffText: '',
        statsSummary: '',
        truncated: false,
        recentCommits: [],
        filteredNoiseCount: 0,
        error: 'Worktree path does not exist'
      }
    }

    const inside = await tryGit(resolved, ['rev-parse', '--is-inside-work-tree'])
    if (inside !== 'true') {
      return {
        ok: false,
        worktreePath: resolved,
        branch: null,
        baseBranch: baseBranch ?? null,
        commitSha: null,
        changedFiles: [],
        diffText: '',
        statsSummary: '',
        truncated: false,
        recentCommits: [],
        filteredNoiseCount: 0,
        error: 'Directory is not a Git repository'
      }
    }

    const excludeNoise = options?.excludeNoise !== false
    const statsOnly = Boolean(options?.statsOnly)
    const maxDiffChars =
      typeof options?.maxDiffChars === 'number' &&
      Number.isFinite(options.maxDiffChars) &&
      options.maxDiffChars > 0
        ? Math.floor(options.maxDiffChars)
        : MAX_DIFF_CHARS

    const branch = await tryGit(resolved, ['rev-parse', '--abbrev-ref', 'HEAD'])
    const commitSha = await tryGit(resolved, ['rev-parse', '--short', 'HEAD'])

    const candidateBase =
      baseBranch?.trim() ||
      binding.baseBranch ||
      (await this.detectDefaultBranch(resolved)) ||
      'HEAD'

    let mergeBase: string | null = null
    if (candidateBase && !candidateBase.startsWith('-') && candidateBase !== 'HEAD') {
      mergeBase = await tryGit(resolved, ['merge-base', 'HEAD', candidateBase])
    }
    const diffBase = mergeBase || 'HEAD'

    const [nameOnlyRaw, statusRaw, logRaw] = await Promise.all([
      tryGit(resolved, ['-c', 'core.quotepath=false', 'diff', '--name-only', diffBase]),
      tryGit(resolved, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1']),
      tryGit(resolved, ['log', '--oneline', '-n', '15', `${diffBase}..HEAD`])
    ])

    const recentCommits = (logRaw ?? '')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)

    const allTrackedSet = new Set<string>()
    for (const line of (nameOnlyRaw ?? '').split('\n')) {
      const f = line.trim().replace(/^"+|"+$/g, '')
      if (f) allTrackedSet.add(f)
    }

    const allChangedSet = new Set<string>(allTrackedSet)
    const allUntrackedFiles: string[] = []
    for (const line of (statusRaw ?? '').split('\n')) {
      if (!line || line.length < 4) continue
      const code = line.slice(0, 2)
      const rel = parseStatusPath(line.slice(3))
      if (!rel) continue
      allChangedSet.add(rel)
      if (code === '??') allUntrackedFiles.push(rel)
    }

    const allTrackedFiles = Array.from(allTrackedSet)
    const changedFiles = excludeNoise
      ? Array.from(allChangedSet).filter((f) => !isNoiseDiffPath(f))
      : Array.from(allChangedSet)
    const filteredNoiseCount = excludeNoise ? allChangedSet.size - changedFiles.length : 0
    const meaningfulTrackedFiles = excludeNoise
      ? allTrackedFiles.filter((f) => !isNoiseDiffPath(f))
      : allTrackedFiles
    const meaningfulUntrackedFiles = excludeNoise
      ? allUntrackedFiles.filter((f) => !isNoiseDiffPath(f))
      : allUntrackedFiles

    const buildDiffPathspecArgs = (): { args: string[]; literal: boolean } => {
      if (!excludeNoise || meaningfulTrackedFiles.length === allTrackedFiles.length) {
        return { args: [], literal: false }
      }
      if (meaningfulTrackedFiles.length <= 200) {
        return { args: ['--', ...meaningfulTrackedFiles], literal: true }
      }
      return { args: ['--', '.', ...GIT_NOISE_EXCLUDE_PATHSPECS], literal: false }
    }

    const pathspec = buildDiffPathspecArgs()
    const diffOpts = pathspec.literal ? { literal: true } : undefined

    if (statsOnly) {
      const statRaw =
        meaningfulTrackedFiles.length > 0
          ? await tryGit(resolved, ['diff', '--stat', diffBase, ...pathspec.args], 10_000, diffOpts)
          : ''
      return {
        ok: true,
        worktreePath: resolved,
        branch,
        baseBranch: candidateBase,
        commitSha,
        changedFiles,
        diffText: '',
        statsSummary: statRaw ?? '',
        truncated: false,
        recentCommits,
        filteredNoiseCount
      }
    }

    const [statRaw, diffRaw] =
      meaningfulTrackedFiles.length > 0
        ? await Promise.all([
            tryGit(resolved, ['diff', '--stat', diffBase, ...pathspec.args], 10_000, diffOpts),
            tryGit(resolved, ['diff', diffBase, ...pathspec.args], 20_000, diffOpts)
          ])
        : ['', '']

    let truncated = false
    let combinedDiff = diffRaw ?? ''
    if (meaningfulUntrackedFiles.length > 0) {
      let untrackedBudget = Math.min(MAX_UNTRACKED_TOTAL_CHARS, Math.floor(maxDiffChars / 3))
      const parts: string[] = []
      for (const rel of meaningfulUntrackedFiles.slice(0, 20)) {
        if (untrackedBudget <= 0) {
          truncated = true
          break
        }
        const abs = path.resolve(resolved, rel)
        if (!abs.startsWith(resolved + path.sep)) continue
        try {
          const st = await lstat(abs)
          if (st.nlink !== 1 || await realpath(abs) !== abs) continue
          if (!st.isFile() || st.size > MAX_UNTRACKED_PREVIEW_BYTES) {
            parts.push(`\n--- /dev/null\n+++ b/${rel}\n[new file, ${st.size} bytes]`)
            continue
          }
          const buf = await readFile(abs)
          if (buf.includes(0)) {
            parts.push(`\n--- /dev/null\n+++ b/${rel}\n[new binary file, ${st.size} bytes]`)
            continue
          }
          const rawText = buf.toString('utf8')
          const text = rawText.slice(0, untrackedBudget)
          if (rawText.length > untrackedBudget) {
            truncated = true
          }
          untrackedBudget -= text.length
          const addedLines = text
            .split('\n')
            .map((l) => `+${l}`)
            .join('\n')
          parts.push(`\ndiff --git a/${rel} b/${rel}\nnew file\n--- /dev/null\n+++ b/${rel}\n${addedLines}`)
        } catch {
          // ignore unreadable untracked file
        }
      }
      if (meaningfulUntrackedFiles.length > 20) {
        truncated = true
      }
      if (parts.length > 0) {
        combinedDiff = combinedDiff ? `${combinedDiff}\n${parts.join('\n')}` : parts.join('\n')
      }
    }

    if (combinedDiff.length > maxDiffChars) {
      combinedDiff = `${combinedDiff.slice(0, maxDiffChars)}\n\n... [diff truncated at ${maxDiffChars} chars]`
      truncated = true
    }

    return {
      ok: true,
      worktreePath: resolved,
      branch,
      baseBranch: candidateBase,
      commitSha,
      changedFiles,
      diffText: combinedDiff,
      statsSummary: statRaw ?? '',
      truncated,
      recentCommits,
      filteredNoiseCount
    }
  }

  public async cleanupWorktree(
    worktreePath: string,
    options?: { force?: boolean }
  ): Promise<WorktreeCleanupResult> {
    await this.init()
    const resolved = path.resolve(worktreePath)
    // Wait for any in-flight ensureWorktree targeting this path/key before checking or removing.
    const initialBinding = [...this.registry.values()].find(entry => entry.worktreePath === resolved)
    if (initialBinding) {
      const inFlight = this.pendingEnsure.get(initialBinding.key)
      if (inFlight) await inFlight.catch(() => undefined)
    } else if (this.pendingEnsure.size > 0) {
      await Promise.allSettled([...this.pendingEnsure.values()])
    }

    const binding = [...this.registry.values()].find(entry => entry.worktreePath === resolved)
    if (!binding || !this.validEntry(binding)) throw new Error('Unverified worktree')
    if (!(await pathExists(resolved))) {
      await this.removeRegistryByPath(resolved)
      return { ok: true, removed: true }
    }

    const statusRaw = (await runGit(resolved, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1'])).stdout
    const dirtyFiles = statusRaw
      .split('\n')
      .filter((line) => line.length >= 4)
      .map((line) => parseStatusPath(line.slice(3)) || line.slice(3).trim())
      .filter(Boolean)

    if (dirtyFiles.length > 0 && !options?.force) {
      return {
        ok: false,
        removed: false,
        blockedDirty: true,
        dirtyCount: dirtyFiles.length,
        dirtyFiles: dirtyFiles.slice(0, 20),
        error: `Worktree has ${dirtyFiles.length} uncommitted change(s); commit or pass force to remove.`
      }
    }

    const repoDir = binding.projectFolderPath
    try {
      const args = ['worktree', 'remove']
      if (options?.force) args.push('--force')
      args.push(resolved)
      await runGit(repoDir, args, 20_000, { target: resolved })
      await this.removeRegistryByPath(resolved)
      return { ok: true, removed: true }
    } catch (err) {
      const stderr = (err as { stderr?: string })?.stderr?.trim()
      return {
        ok: false,
        removed: false,
        error: stderr || (err instanceof Error ? err.message : String(err))
      }
    }
  }

  private async detectDefaultBranch(repoDir: string): Promise<string | null> {
    const originHead = await tryGit(repoDir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])
    if (originHead) return originHead.replace(/^origin\//, '')
    for (const candidate of ['main', 'master']) {
      if (await tryGit(repoDir, ['show-ref', '--verify', `refs/heads/${candidate}`])) {
        return candidate
      }
    }
    return null
  }

  private async findWorktreeForBranch(repoDir: string, branch: string): Promise<string | null> {
    const { stdout: out } = await runGit(repoDir, ['worktree', 'list', '--porcelain'])
    if (!out) return null
    let currentPath: string | null = null
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        currentPath = path.resolve(line.slice('worktree '.length).trim())
      } else if (line.startsWith('branch ')) {
        const ref = line.slice('branch '.length).trim()
        if (ref === `refs/heads/${branch}` && currentPath) {
          return currentPath
        }
      } else if (!line.trim()) {
        currentPath = null
      }
    }
    return null
  }

  private upsertRegistryEntry(
    key: string,
    data: Omit<PersistedWorktreeEntry, 'key' | 'createdAt' | 'updatedAt'>
  ): Promise<void> {
    return this.withStateLock(async () => {
      const now = new Date().toISOString()
      const existing = this.registry.get(key)
      const next = new Map(this.registry)
      next.set(key, {
        key,
        ...data,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now
      })
      await atomicWriteJson(this.registryFile, Array.from(next.values()), this.stateDir)
      this.registry = next
    })
  }

  private removeRegistryByPath(resolvedPath: string): Promise<void> {
    return this.withStateLock(async () => {
      const next = new Map(this.registry)
      let changed = false
      for (const [k, v] of next.entries()) {
        if (path.resolve(v.worktreePath) === resolvedPath) {
          next.delete(k)
          changed = true
        }
      }
      if (changed) {
        await atomicWriteJson(this.registryFile, Array.from(next.values()), this.stateDir)
        this.registry = next
      }
    })
  }
}
