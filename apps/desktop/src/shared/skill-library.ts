export interface SkillLibraryItem {
  id: string
  name: string
  description: string
  scope: 'builtin' | 'global' | 'company' | 'employee' | 'project' | 'provider'
  path: string
  botId?: string
  projectId?: string
  manualOnly?: boolean
  hasNestedSkills?: boolean
  provider?: string
  projectName?: string
  revision?: string
}

export interface SkillLibrarySnapshot {
  skills: SkillLibraryItem[]
  /** Extra links only. Each conversation also gets the projects it is working on. */
  links: Record<string, string[]>
  disabled: Record<string, string[]>
  /** Unique declared names across sources, including the built-in skill. */
  count: number
}

export type SkillLibraryAction =
  | { action: 'import'; botId?: string; replaceId?: string }
  | { action: 'copyToPark' | 'remove' | 'reveal'; id: string }
  | { action: 'toggle'; projectId: string; name: string; disabled: boolean }
  | { action: 'link'; botId: string; projectId: string; linked: boolean }
  | { action: 'open'; botId?: string }

export interface SkillLibraryApi {
  installs(spaceKey: string, action: SkillInstallAction): Promise<SkillInstallResult>
  list(spaceKey: string): Promise<SkillLibrarySnapshot>
  change(spaceKey: string, action: SkillLibraryAction): Promise<SkillLibrarySnapshot>
}

export interface SkillUpdate {
  version: number
  digest: string
  description: string
  files: { path: string; sha256: string; size: number; executable: boolean; binary: boolean }[]
}

export interface SkillInstall {
  id: string
  name: string
  path: string
  version: number
  previous?: number
  modified: boolean
  currentDigest: string
  update?: SkillUpdate
  unavailable?: boolean
  missing?: boolean
  hasSource: boolean
}

export type SkillInstallAction =
  | { action: 'updates' }
  | { action: 'upgrade' | 'rollback' | 'uninstall'; id: string; currentDigest: string; digest?: string; replace?: boolean }

export interface SkillInstallResult {
  installs?: SkillInstall[]
  message?: string
}
