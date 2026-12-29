import { homedir } from 'node:os'
import path from 'node:path'
import { agentName } from '@iipark/protocol'
import type { SkillLibraryAction, SkillLibraryItem, SkillLibrarySnapshot } from '../shared/skill-library.js'
import type { AgentProvider, Project } from '../shared/types.js'
import type { PeopleRegistryBase } from './company/people-registry-base.js'
import type { RegisterIIParkIpcDeps } from './runtime.js'
import type { ProjectStore } from './projects/store.js'
import type { SpaceManager } from './spaces/manager.js'
import { ORCHESTRATION_SKILL } from './agents/orchestration.js'
import { directoryExists } from './agents/orca-accounts/private-path.js'
import { containsPath, stableDirectory, systemPath } from './agents/project-mount-guard.js'
import { managedFolder, projectSkills, scanSkills, installCopy, retireCopy, hasNestedSkills, invalidateSkillCaches } from './skill-files.js'

type Dependencies = {
  spaceManager: SpaceManager
  projectStore: ProjectStore
  peopleFor: (space: string) => PeopleRegistryBase
  canUse: (space: string) => boolean
  providerHome?: (kind: AgentProvider) => string | undefined
  onInstalled?: (root: string, source: string | undefined, installed: SkillLibraryItem, previous?: string) => Promise<void>
  onRemoved?: (root: string, item: SkillLibraryItem) => Promise<void>
}

// Orca 1.4.322 · skill-discovery-sources.ts and skill-install-providers.ts.
// A provider's home is display-only. Native discovery is still account scoped.
const agentFolders: Record<AgentProvider, string[]> = {
  codex: ['.codex/skills', '.codex/plugins/cache'],
  claude: ['.claude/skills'],
  antigravity: ['.gemini/config/skills', '.gemini/antigravity-cli/skills', '.gemini/skills'],
  cursor: ['.cursor/skills', '.cursor/skills-cursor'],
  opencode: ['.config/opencode/skills'],
  copilot: ['.copilot/skills'],
  hermes: ['.hermes/skills'],
  qoder: ['.qoder/skills'],
  workbuddy: ['.codebuddy/skills'],
  kiro: ['.kiro/skills'],
  kimi: ['.kimi-code/skills']
}
const additionalHomes = {
  OMP: '.omp/agent', Pi: '.pi/agent', 'Prime Agent': '.prime/agent', 'DeepSeek Harness': '.dsh',
  Droid: '.factory', Continue: '.continue', Trae: '.trae-cn', Grok: '.grok', Augment: '.augment',
  ZCode: '.zcode', OpenClaude: '.openclaude', 'Qwen Code': '.qwen', Muse: '.config/muse'
}
const nativeRoots = new Set([...Object.values(agentFolders).flat(), ...Object.values(additionalHomes)]
  .map(subdir => subdir.split('/')[0]))

function disabledNames(project?: Project) {
  return Object.entries(project?.disabledSkills ?? {}).filter(([, disabled]) => disabled === true).map(([name]) => name)
}

export class SkillLibrary {
  constructor(private deps: Dependencies) {}

  active(space: string) {
    if (space !== this.deps.spaceManager.getActiveSpaceKey() || !this.deps.canUse(space)) {
      throw new Error('工作空间不可用。')
    }
    // Installation records and the scanner both use physical paths, including macOS /tmp and /var aliases.
    return systemPath(this.deps.spaceManager.getPaths(space).skillsDir)
  }

  // Resolve directory links, including links to team checkouts outside a repo.
  // A link must never turn a private provider home or a different bot's skills
  // into a grant for all the agents that use the project.
  private sharedDirectory = (folder: string) =>
    !containsPath(systemPath(this.deps.spaceManager.getUserDataPath()), folder) &&
    !nativeRoots.has(path.relative(systemPath(homedir()), folder).split(path.sep)[0].toLowerCase())

  private commonSkills(root: string) {
    return [
      scanSkills(managedFolder(root), { scope: 'company' }),
      scanSkills(path.join(homedir(), '.agents', 'skills'), { scope: 'global' }, this.sharedDirectory)
    ]
  }

  private async providerSkills() {
    const publicRoot = systemPath(homedir())
    const dataRoot = systemPath(this.deps.spaceManager.getUserDataPath())
    const outsideApp = (dir: string) => !containsPath(dataRoot, dir)
    const scan = (home: string, subdir: string, provider: string, allowed: (dir: string) => boolean) =>
      scanSkills(path.join(home, subdir), { scope: 'provider', provider }, allowed,
        subdir === '.codex/plugins/cache' ? 9 : 4)
    const scans = Object.entries(additionalHomes).map(([name, dir]) =>
      scan(publicRoot, dir + '/skills', name + ' · 本机', outsideApp))
    for (const kind of Object.keys(agentFolders) as AgentProvider[]) {
      const label = agentName(kind)
      for (const dir of agentFolders[kind]) scans.push(scan(publicRoot, dir, label + ' · 本机', outsideApp))
      const selected = this.deps.providerHome?.(kind)
      const home = selected && stableDirectory(selected)
      if (!home) continue
      const account = ['.agents/skills', ...agentFolders[kind]].map(dir =>
        scan(home, dir, label + ' · 园区账号', candidate => containsPath(home, candidate)))
      scans.push(Promise.all(account).then(groups =>
        this.deps.providerHome?.(kind) === selected ? groups.flat() : []))
    }
    return (await Promise.all(scans)).flat()
  }

  /** Resolve the same grants for the picker and the actual turn. A project
   *  linked for its skills does not become a mounted working directory. */
  async resolve(space: string, botId?: string, projectIds: string[] = []) {
    const root = this.active(space)
    const sources: Promise<SkillLibraryItem[]>[] = []
    const ids = new Set(projectIds)
    let employeeDir: string | undefined
    if (botId) {
      const people = this.deps.peopleFor(space)
      await people.ensureLoaded()
      const employee = people.getEmployee(botId)
      if (employee && !employee.retired) {
        this.active(space)
        employeeDir = managedFolder(root, botId)
        directoryExists(employeeDir, true)
        sources.push(scanSkills(employeeDir, { scope: 'employee', botId }))
        for (const id of employee.skillProjects ?? []) ids.add(id)
      }
    }
    const primary = projectIds.length ? this.deps.projectStore.getSync(projectIds[0], space) : null
    const disabled = new Set(disabledNames(primary && !primary.archived ? primary : undefined))
    const disabledPaths = new Set<string>()
    for (const id of ids) {
      const project = this.deps.projectStore.getSync(id, space)
      if (!project?.folderPath || project.archived) continue
      sources.push(projectSkills(project, this.sharedDirectory).then(items => items.filter(item => {
        if (!disabled.has(item.name) && project.disabledSkills?.[item.name] !== true) return true
        disabledPaths.add(item.path)
        return false
      })))
    }
    sources.push(...this.commonSkills(root))
    const items = (await Promise.all(sources)).flat()
    this.active(space)
    // A machine may also have Orca's original /orchestration stub. The
    // built-in implementation is the only one bound to this app's tools.
    const paths = new Set<string>()
    const skills = items.filter(item => {
      if (item.name === ORCHESTRATION_SKILL.slug || disabled.has(item.name) || paths.has(item.path)) return false
      paths.add(item.path)
      return true
    })
    await Promise.all(skills.map(async skill => {
      if (!skill.manualOnly && await hasNestedSkills(path.dirname(skill.path))) skill.hasNestedSkills = true
    }))
    this.active(space)
    return {
      skills, employeeDir, disabledNames: [...disabled],
      disabledPaths: [...disabledPaths].filter(file => !paths.has(file))
    }
  }

  async list(space: string): Promise<SkillLibrarySnapshot> {
    const root = this.active(space)
    const people = this.deps.peopleFor(space)
    const [allProjects] = await Promise.all([this.deps.projectStore.list(space), people.ensureLoaded()])
    this.active(space)
    const projects = allProjects.filter(project => project.folderPath && !project.archived)
    const employees = people.listEmployees().filter(e => !e.retired)
    const projectIds = new Set(projects.map(p => p.id))
    const disabled = Object.fromEntries(projects.map(p => [p.id, disabledNames(p)]))
    const links = Object.fromEntries(employees.map(employee => [
      employee.botId, (employee.skillProjects ?? []).filter(id => projectIds.has(id))
    ]))
    const groups = await Promise.all([
      ...this.commonSkills(root),
      ...employees.map(({ botId }) => scanSkills(managedFolder(root, botId), { scope: 'employee', botId })),
      ...projects.map(project => projectSkills(project, this.sharedDirectory)),
      this.providerSkills()
    ])
    this.active(space)
    const { slug, name, path: file, description } = ORCHESTRATION_SKILL
    // Preserve project ownership (including two projects that link one file).
    // Installation links into several agent homes add no new library entry.
    const seen = new Set<string>()
    const skills = groups.flat().filter(item => {
      if (item.name === slug || (item.scope === 'provider' && seen.has(item.path))) return false
      seen.add(item.path)
      return true
    })
    const count = new Set([slug, ...skills.map(skill => skill.name)]).size
    skills.push({ id: slug, scope: 'builtin', name, path: file, description })
    return { skills, links, disabled, count }
  }

  async change(space: string, action: SkillLibraryAction, io: RegisterIIParkIpcDeps) {
    const root = this.active(space)
    const people = this.deps.peopleFor(space)
    await people.ensureLoaded()
    const check = () => {
      this.active(space)
      if ('botId' in action && action.botId !== undefined) {
        const employee = people.getEmployee(action.botId)
        if (!employee || employee.retired) throw new Error('找不到在职员工。')
      }
    }
    check()
    if (action.action === 'toggle') {
      const project = this.deps.projectStore.getSync(action.projectId, space)
      if (!project?.folderPath || project.archived || typeof action.disabled !== 'boolean' ||
          !(await projectSkills(project, this.sharedDirectory)).some(item => item.name === action.name)) {
        throw new Error('请先选择此空间中的项目技能。')
      }
      check()
      await this.deps.projectStore.setSkillDisabled(space, project.id, project.folderPath, action.name, action.disabled)
    } else if (action.action === 'link') {
      const project = this.deps.projectStore.getSync(action.projectId, space)
      if (!project?.folderPath || project.archived || typeof action.linked !== 'boolean') {
        throw new Error('请先选择此空间中的本地项目。')
      }
      await people.setSkillProject(action.botId, action.projectId, action.linked)
    } else if (action.action === 'open') {
      const folder = managedFolder(root, action.botId)
      directoryExists(folder, true)
      if (!(await io.revealInFinder(folder)).ok) throw new Error('无法打开技能文件夹。')
      invalidateSkillCaches(folder)
    } else if (action.action === 'import') {
      const choice = await io.pickFolder()
      check()
      if (choice.canceled || !choice.path) return this.list(space)
      const managed = await scanSkills(
        managedFolder(root, action.botId),
        action.botId ? { scope: 'employee', botId: action.botId } : { scope: 'company' }
      )
      const replace = managed.find(item => item.id === action.replaceId)
      if (action.replaceId !== undefined && !replace) throw new Error('待更新的技能已不存在。')
      const source = choice.path
      await installCopy(root, source, action.botId, managed, replace, check,
        (installed, previous) => this.deps.onInstalled?.(root, source, installed, previous))
      invalidateSkillCaches(managedFolder(root, action.botId))
    } else if (action.action === 'reveal') {
      const current = await this.list(space)
      const item = current.skills.find(entry => entry.id === action.id)
      if (!item || item.scope === 'builtin') throw new Error('未找到可以操作的本地技能。')
      check()
      if (!(await io.revealInFinder(item.path)).ok) throw new Error('无法定位技能。')
      return current
    } else {
      const employees = people.listEmployees().filter(e => !e.retired)
      const managedGroups = await Promise.all([
        scanSkills(managedFolder(root), { scope: 'company' }),
        ...employees.map(({ botId }) => scanSkills(managedFolder(root, botId), { scope: 'employee', botId }))
      ])
      const managed = managedGroups.flat()
      const item = managed.find(entry => entry.id === action.id)
      if (!item) throw new Error('未找到可以操作的本地技能。')
      check()
      if (action.action === 'remove') {
        await retireCopy(root, item, this.deps.onRemoved)
        invalidateSkillCaches(managedFolder(root, item.botId))
      } else if (action.action === 'copyToPark' && item.scope === 'employee') {
        // The park copy stays independent of the employee's private folder.
        await installCopy(root, path.dirname(item.path), undefined, managed, undefined, check,
          installed => this.deps.onInstalled?.(root, undefined, installed))
        invalidateSkillCaches(managedFolder(root))
      } else throw new Error('此技能不支持该操作。')
    }
    return this.list(space)
  }
}
