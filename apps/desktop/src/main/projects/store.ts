import { uiError } from '../ui-error.js'
import { directory, runGit } from '../worktrees/helper.js'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type {
  CreateProjectInput,
  Project,
  ProjectGitInfo,
  ProjectWorktreeSetup,
  SpaceTransferMode,
  UpdateProjectPatch
} from '../../shared/types.js'
import { resolvePermissionMode } from '../../shared/types.js'
import { getMainLocale } from '../i18n.js'
import { normalizeSpaceKey, PERSONAL_SPACE_KEY, SpaceManager } from '../spaces/manager.js'

async function isGitDirectory(dirPath: string): Promise<boolean> {
  try {
    await stat(path.join(dirPath, '.git'))
    return true
  } catch {
    return false
  }
}

function normalizeDescription(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim().slice(0, 200)
  return trimmed || undefined
}

async function normalizeValidatedFolderPath(raw: string | null | undefined): Promise<string | null> {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') {
    throw uiError('path', new Error(getMainLocale().startsWith('zh') ? '项目目录路径无效。' : 'Invalid project folder path.'))
  }
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.includes('\0')) {
    throw uiError('path', new Error(getMainLocale().startsWith('zh') ? '项目目录路径无效。' : 'Invalid project folder path.'))
  }
  const resolved = path.resolve(trimmed)
  const st = await stat(resolved).catch(() => null)
  if (!st?.isDirectory()) {
    throw uiError('folder', new Error(
      getMainLocale().startsWith('zh')
        ? '项目本地目录不存在或不是文件夹。'
        : 'Project folder does not exist or is not a directory.'
    ))
  }
  return directory(resolved)
}

function normalizeWorktreeSetup(
  raw: ProjectWorktreeSetup | null | undefined
): ProjectWorktreeSetup | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const copyFiles = Array.isArray(raw.copyFiles)
    ? Array.from(
        new Set(
          raw.copyFiles
            .map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
            .filter(Boolean)
        )
      )
    : []
  const setupCommand =
    typeof raw.setupCommand === 'string' && raw.setupCommand.trim()
      ? raw.setupCommand.trim()
      : null
  if (copyFiles.length === 0 && !setupCommand) return undefined
  return { copyFiles, setupCommand }
}

export class ProjectListReadError extends Error {}

export class ProjectStore {
  private pendingEdit = Promise.resolve()

  // Build each edit from the last committed list, even when two IPC calls overlap.
  private edit<T>(work: () => Promise<T>): Promise<T> {
    const result = this.pendingEdit.then(work)
    this.pendingEdit = result.then(() => undefined, () => undefined)
    return result
  }

  private readonly spaceManager: SpaceManager
  private readonly projectsBySpace = new Map<string, Project[]>()
  // Match the file we actually loaded before replacing it, including a missing first-run file.
  private readonly projectSources = new Map<string, string | null>()

  constructor(spaceManagerOrUserDataPath: SpaceManager | string) {
    this.spaceManager =
      typeof spaceManagerOrUserDataPath === 'string'
        ? new SpaceManager(spaceManagerOrUserDataPath)
        : spaceManagerOrUserDataPath
    this.spaceManager.onChange(() => {
      // Team projects share a file, but their in-memory space keys identify the
      // signed-in employee. Never reuse another employee's stale project list.
      for (const key of this.projectSources.keys()) {
        if (key === PERSONAL_SPACE_KEY || key === this.spaceManager.getEnterpriseSpaceKey()) continue
        this.projectSources.delete(key)
        this.projectsBySpace.delete(key)
      }
    })
  }

  public async init(): Promise<void> {
    await this.spaceManager.init()
    await this.ensureSpaceLoaded(PERSONAL_SPACE_KEY)
    const active = this.spaceManager.getActiveSpaceKey()
    if (active !== PERSONAL_SPACE_KEY) {
      await this.ensureSpaceLoaded(active)
    }
  }

  private async projectSource(filePath: string): Promise<string | null> {
    try {
      return await readFile(filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  private async ensureSpaceLoaded(spaceKey: string): Promise<Project[]> {
    const normalized = normalizeSpaceKey(spaceKey)
    if (this.projectSources.has(normalized)) {
      return this.projectsBySpace.get(normalized) ?? []
    }
    await this.spaceManager.init()
    const filePath = this.spaceManager.getPaths(normalized).projectsFile
    let list: Project[]
    let raw: string | null
    try {
      raw = await this.projectSource(filePath)
      const parsed: unknown = JSON.parse(raw ?? '[]')
      if (!Array.isArray(parsed) || !parsed.every(p => p && typeof p.id === 'string' &&
          typeof p.name === 'string' && typeof p.updatedAt === 'string')) {
        throw new Error('Invalid project list')
      }
      list = parsed.map(p => {
        const entry: Project = { ...p, spaceKey: normalized }
        if (p.defaultPermissionMode !== undefined) entry.defaultPermissionMode = resolvePermissionMode(p.defaultPermissionMode)
        const description = normalizeDescription(p.description)
        if (description) entry.description = description
        else delete entry.description
        return entry
      })
    } catch (cause) {
      throw uiError('listRead', new ProjectListReadError(
        getMainLocale().startsWith('zh')
          ? `无法读取项目清单，已保留原文件。请检查文件内容和读取权限后重试。\n${filePath}`
          : `Unable to read the project list. The file is unchanged. Check its contents and permissions, then retry.\n${filePath}`,
        { cause }
      ), filePath)
    }
    if (this.projectSources.has(normalized)) return this.projectsBySpace.get(normalized)!
    this.projectsBySpace.set(normalized, list)
    this.projectSources.set(normalized, raw)
    return list
  }

  public async list(spaceKey?: string): Promise<Project[]> {
    await this.spaceManager.init()
    const targetSpace = normalizeSpaceKey(spaceKey ?? this.spaceManager.getActiveSpaceKey())
    const list = await this.ensureSpaceLoaded(targetSpace)
    return list
      .slice()
      .sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
        return b.updatedAt.localeCompare(a.updatedAt)
      })
      .map((p) => ({ ...p }))
  }

  public async get(id: string): Promise<Project | null> {
    await this.init()
    return this.getSync(id)
  }

  public getSync(id: string | null | undefined, spaceKey = this.spaceManager.getActiveSpaceKey()): Project | null {
    if (!id) return null
    const project = this.projectsBySpace.get(normalizeSpaceKey(spaceKey))?.find(p => p.id === id)
    return project ? { ...project } : null
  }

  public listSync(spaceKey?: string): Project[] {
    const targetSpace = normalizeSpaceKey(spaceKey ?? this.spaceManager.getActiveSpaceKey())
    return (this.projectsBySpace.get(targetSpace) ?? []).map((p) => ({ ...p }))
  }

  create(input: CreateProjectInput) {
    return this.edit(() => this.createProject(input))
  }

  private async createProject(input: CreateProjectInput): Promise<Project> {
    await this.spaceManager.init()
    const targetSpace = normalizeSpaceKey(input.spaceKey ?? this.spaceManager.getActiveSpaceKey())
    const list = await this.ensureSpaceLoaded(targetSpace)
    const now = new Date().toISOString()
    const folderPath = await normalizeValidatedFolderPath(input.folderPath)
    const rawName = typeof input.name === 'string' ? input.name.trim() : ''
    const name = rawName || (folderPath ? path.basename(folderPath) : '')
    if (!name) {
      throw uiError('projectName', new Error(getMainLocale().startsWith('zh') ? '项目名称不能为空。' : 'Project name cannot be empty.'))
    }

    const description = normalizeDescription(input.description)
    const project: Project = {
      id: randomUUID(),
      spaceKey: targetSpace,
      name,
      ...(description ? { description } : {}),
      folderPath,
      icon: input.icon?.trim() || 'folder',
      color: input.color?.trim() || '#2563EB',
      instructions: input.instructions ?? '',
      worktreeSetup: normalizeWorktreeSetup(input.worktreeSetup),
      defaultAgentType: input.defaultAgentType,
      defaultModelId: input.defaultModelId ?? null,
      defaultReasoningEffort: input.defaultReasoningEffort ?? null,
      defaultPermissionMode: resolvePermissionMode(input.defaultPermissionMode),
      pinned: Boolean(input.pinned),
      archived: false,
      createdAt: now,
      updatedAt: now
    }
    await this.persistSpace(targetSpace, [...list, project])
    return { ...project }
  }

  update(id: string, patch: UpdateProjectPatch) {
    return this.edit(() => this.updateProject(id, patch))
  }

  setSkillDisabled(space: string, id: string, folder: string, name: string, disabled: boolean) {
    return this.edit(async () => {
      const projects = await this.ensureSpaceLoaded(space)
      const current = projects.find(project => project.id === id)
      if (space !== this.spaceManager.getActiveSpaceKey() || !current || current.archived || current.folderPath !== folder) {
        throw uiError('projectChanged', new Error('项目已变化，请重新选择。'))
      }
      const target = { ...current }
      const settings = { ...current.disabledSkills, [name]: disabled }
      if (!disabled) delete settings[name]
      if (Object.keys(settings).length) target.disabledSkills = settings
      else delete target.disabledSkills
      await this.persistSpace(space, projects.map(project => project === current ? target : project))
    })
  }

  private async updateProject(id: string, patch: UpdateProjectPatch): Promise<Project | null> {
    await this.spaceManager.init()
    const spaceKey = this.spaceManager.getActiveSpaceKey()
    const list = await this.ensureSpaceLoaded(spaceKey)
    const current = list.find((p) => p.id === id)
    if (!current) return null
    const target = { ...current }

    if (patch.name !== undefined) {
      if (typeof patch.name !== 'string' || !patch.name.trim()) {
        throw uiError('projectName', new Error(getMainLocale().startsWith('zh') ? '项目名称不能为空。' : 'Project name cannot be empty.'))
      }
      target.name = patch.name.trim()
    }
    if (typeof patch.description === 'string') {
      const description = normalizeDescription(patch.description)
      if (description) target.description = description
      else delete target.description
    }
    if (patch.folderPath !== undefined) {
      target.folderPath = await normalizeValidatedFolderPath(patch.folderPath)
    }
    if (typeof patch.icon === 'string' && patch.icon.trim()) target.icon = patch.icon.trim()
    if (typeof patch.color === 'string' && patch.color.trim()) target.color = patch.color.trim()
    if (typeof patch.instructions === 'string') target.instructions = patch.instructions
    if (patch.worktreeSetup !== undefined) {
      target.worktreeSetup = normalizeWorktreeSetup(patch.worktreeSetup)
    }
    if (patch.defaultAgentType !== undefined) target.defaultAgentType = patch.defaultAgentType
    if (patch.defaultModelId !== undefined) target.defaultModelId = patch.defaultModelId
    if (patch.defaultReasoningEffort !== undefined) {
      target.defaultReasoningEffort = patch.defaultReasoningEffort
    }
    if (patch.defaultPermissionMode !== undefined) {
      target.defaultPermissionMode = resolvePermissionMode(patch.defaultPermissionMode)
    }
    if (typeof patch.pinned === 'boolean') target.pinned = patch.pinned
    if (typeof patch.archived === 'boolean') target.archived = patch.archived
    target.updatedAt = new Date().toISOString()

    await this.persistSpace(spaceKey, list.map(p => p === current ? target : p))
    return { ...target }
  }

  delete(id: string) {
    return this.edit(() => this.deleteProject(id))
  }

  private async deleteProject(id: string): Promise<{ ok: boolean }> {
    await this.spaceManager.init()
    const spaceKey = this.spaceManager.getActiveSpaceKey()
    const list = await this.ensureSpaceLoaded(spaceKey)
    const filtered = list.filter((p) => p.id !== id)
    if (filtered.length === list.length) return { ok: false }
    await this.persistSpace(spaceKey, filtered)
    return { ok: true }
  }

  public async transferProject(
    id: string,
    targetSpaceKey: string,
    mode: SpaceTransferMode = 'move'
  ): Promise<{
    project: Project
    sourceSpaceKey: string
    targetSpaceKey: string
  } | null> {
    await this.init()
    const normalizedTarget = normalizeSpaceKey(targetSpaceKey)
    if (normalizedTarget !== this.spaceManager.getEnterpriseSpaceKey()) return null
    const sourceSpaceKey = PERSONAL_SPACE_KEY
    const sourceProject = this.getSync(id, sourceSpaceKey)
    if (!sourceProject) return null

    const targetList = await this.ensureSpaceLoaded(normalizedTarget)
    const now = new Date().toISOString()
    const transferred: Project = {
      ...sourceProject,
      id: mode === 'copy' ? randomUUID() : sourceProject.id,
      spaceKey: normalizedTarget,
      updatedAt: now
    }
    await this.persistSpace(normalizedTarget, [...targetList, transferred])

    if (mode === 'move') {
      const remaining = (this.projectsBySpace.get(sourceSpaceKey) ?? []).filter((p) => p.id !== id)
      await this.persistSpace(sourceSpaceKey, remaining)
    }

    return {
      project: { ...transferred },
      sourceSpaceKey,
      targetSpaceKey: normalizedTarget
    }
  }

  public async getGitInfo(folderPath: string | null): Promise<ProjectGitInfo> {
    if (!folderPath?.trim()) {
      return { isGitRepo: false, branch: null, dirtyCount: 0, stagedCount: 0 }
    }
    const resolved = path.resolve(folderPath.trim())
    if (!(await isGitDirectory(resolved))) {
      return { isGitRepo: false, branch: null, dirtyCount: 0, stagedCount: 0 }
    }

    try {
      const { stdout } = await runGit(resolved, ['status', '--porcelain=v1', '--branch'], 4000)
      const lines = stdout.split('\n')
      let branch: string | null = null
      let ahead: number | undefined
      let behind: number | undefined
      let dirtyCount = 0
      let stagedCount = 0

      for (const line of lines) {
        if (!line) continue
        if (line.startsWith('## ')) {
          const header = line.slice(3).trim()
          const branchPart = header.split('...')[0]?.replace(/^No commits yet on /, '').trim()
          if (branchPart && branchPart !== 'HEAD (no branch)') {
            branch = branchPart
          }
          const aheadMatch = header.match(/ahead (\d+)/)
          const behindMatch = header.match(/behind (\d+)/)
          if (aheadMatch) ahead = Number(aheadMatch[1])
          if (behindMatch) behind = Number(behindMatch[1])
          continue
        }
        if (line.length >= 2) {
          const x = line[0]!
          const y = line[1]!
          if (x !== ' ' && x !== '?') stagedCount++
          if (y !== ' ' || x === '?') dirtyCount++
        }
      }

      if (!branch) {
        try {
          const { stdout: revOut } = await runGit(resolved, ['rev-parse', '--abbrev-ref', 'HEAD'], 2500)
          branch = revOut.trim() || null
        } catch {
          branch = null
        }
      }

      return { isGitRepo: true, branch, ahead, behind, dirtyCount, stagedCount }
    } catch {
      return { isGitRepo: true, branch: null, dirtyCount: 0, stagedCount: 0 }
    }
  }

  private async persistSpace(spaceKey: string, list: Project[]): Promise<void> {
    const normalized = normalizeSpaceKey(spaceKey)
    const filePath = this.spaceManager.getPaths(normalized).projectsFile
    await mkdir(path.dirname(filePath), { recursive: true })
    const tmp = path.join(
      path.dirname(filePath),
      `.projects.tmp.${process.pid}.${randomBytes(4).toString('hex')}`
    )
    try {
      const data = `${JSON.stringify(list, null, 2)}\n`
      await writeFile(tmp, data, 'utf8')
      const current = await this.projectSource(filePath).catch(() => undefined)
      if (!this.projectSources.has(normalized) || current !== this.projectSources.get(normalized)) {
        throw uiError('listSave', new ProjectListReadError(getMainLocale().startsWith('zh')
          ? `项目清单已在外部更改或无法读取，本次修改未保存。请检查文件后重启园区。\n${filePath}`
          : `The project list changed or is unreadable. Changes were not saved. Check the file and restart.\n${filePath}`), filePath)
      }
      await rename(tmp, filePath)
      this.projectSources.set(normalized, data)
      this.projectsBySpace.set(normalized, list)
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined)
      throw error
    }
  }
}
