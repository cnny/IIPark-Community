import type { LocalSession, ProjectMount, StageProjectBinding } from './types.js'

type SessionProjects = Pick<
  LocalSession,
  | 'projectId'
  | 'workspacePath'
  | 'worktreePath'
  | 'worktreeBranch'
  | 'worktreeSourcePath'
  | 'primaryAccess'
  | 'additionalProjects'
>

export function projectMounts(session: SessionProjects): ProjectMount[] {
  const {
    projectId,
    workspacePath,
    worktreePath,
    worktreeBranch,
    worktreeSourcePath,
    primaryAccess,
    additionalProjects
  } = session
  const extra = (additionalProjects ?? []).map(m => ({ ...m }))
  if (!projectId) return extra
  const primary: ProjectMount = {
    projectId,
    workspacePath,
    worktreePath: worktreePath ?? null,
    worktreeBranch: worktreeBranch ?? null,
    ...(worktreeSourcePath !== undefined ? { sourcePath: worktreeSourcePath } : {}),
    ...(primaryAccess ? { access: primaryAccess } : {})
  }
  return [primary, ...extra]
}

export function mountedSessionFields([primary, ...additionalProjects]: ProjectMount[]): SessionProjects {
  return {
    projectId: primary?.projectId ?? null,
    workspacePath: primary?.workspacePath ?? null,
    worktreePath: primary?.worktreePath ?? null,
    worktreeBranch: primary?.worktreeBranch ?? null,
    ...(primary?.sourcePath !== undefined ? { worktreeSourcePath: primary.sourcePath } : {}),
    ...(primary?.access ? { primaryAccess: primary.access } : {}),
    additionalProjects: additionalProjects.map(m => ({ ...m }))
  }
}

export function boundProjectIds(binding?: StageProjectBinding | null): string[] {
  return binding?.localProjectId ? [binding.localProjectId, ...(binding.additionalProjectIds ?? [])] : []
}

export function matchesStageProjects(session: SessionProjects, binding?: StageProjectBinding): boolean {
  if (!binding) return true
  const ids = boundProjectIds(binding)
  const mounts = projectMounts(session)
  return ids.length === mounts.length && mounts.every((m, index) => m.projectId === ids[index])
}
