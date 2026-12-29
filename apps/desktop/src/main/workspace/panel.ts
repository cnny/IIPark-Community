import { uiError, uiText } from '../ui-error.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { IpcMain } from 'electron'
import type { IIParkRuntime } from '../runtime.js'
import type { LocalSession, NativeSubagent } from '../../shared/types.js'
import type { WorkspacePanelAPI, WorkspaceRoot, WorkspaceScope } from '../../shared/workspace-panel.js'
import { RESPONSE_MEDIA_TYPES } from '../../shared/attachments.js'
import { IIPARK_IPC } from '../../shared/iipark-api.js'
import { containsPath, systemPath, verifiedPath } from '../agents/project-mount-guard.js'
import { readRobotTrace } from '../company/robot-trace.js'
import { listWorkspaceFiles, searchWorkspaceFiles } from './inspector.js'
import { generateCommitMessage } from './commit-message.js'
import {
  applyReviewAction, commitSelection, getReviewDiff, getSessionWorkspaceChanges, gitRemote,
  reviewHistory, reviewHistoryDiff
} from './git-review.js'
import { previewFile, releasePreview } from './preview.js'
import { resolveMainFrameGuard } from '../ipc-guard.js'

const unavailable = () => uiError('directory', new Error('项目目录不可用或权限已变更，请重新打开。'))

type Binding = { root: WorkspaceRoot; owner?: LocalSession }
type Turn = Pick<NativeSubagent, 'blocks' | 'turnDiff'>

// Only structured file-change events and unified diff paths locate related files.
// These paths are hints for review, never a grant or an automatic commit selection.
function collectFiles(roots: WorkspaceRoot[], turns: Turn[], outputs?: string[]) {
  const add = (raw: string, output = false) => {
    if (!raw || !roots.length) return
    const file = path.resolve(roots[0].path, systemPath(raw))
    const root = roots.find(entry => containsPath(entry.path, file))
    if (!root) return
    const relative = path.relative(root.path, file)
    if (!relative || relative.split(path.sep).includes('.git')) return
    if (!root.related.includes(relative)) root.related.push(relative)
    if (output && verifiedPath(root.path, file, 'file')) {
      const files = root.outputs ??= []
      if (!files.includes(relative)) files.push(relative)
    }
  }
  for (const turn of turns) {
    for (const block of turn.blocks ?? []) {
      if (block.type === 'file_change') add(block.path)
    }
    for (const [, file] of turn.turnDiff?.matchAll(/^(?:--- a|\+\+\+ b)\/([^\t\r\n]+)/gm) ?? []) add(file)
  }
  for (const file of outputs ?? []) add(file, true)
}

async function bindings(runtime: IIParkRuntime, scope: WorkspaceScope, evidence = false) {
  const { agentEngine, spaceManager, projectStore } = runtime
  const space = spaceManager.getActiveSpaceKey()
  const entries = new Map<string, Binding>()
  function add(dir: string, projectId?: string, owner?: LocalSession, readOnly = false, branch?: string) {
    const existing = entries.get(dir)
    if (existing) {
      // A worker's earlier read-only grant cannot restrict the chat's own project.
      const chatMount = existing.root.projectId && existing.owner?.id === scope.sessionId
      if (!chatMount || !owner || owner.id === scope.sessionId) existing.root.readOnly ||= readOnly
      return existing.root
    }
    const project = projectStore.getSync(projectId, space)
    const copy = owner?.personalWorktree
    const isolated = !!copy && copy.workspacePath === dir
    const root: WorkspaceRoot = {
      scope, id: JSON.stringify([space, projectId, dir, branch]), path: dir, projectId,
      name: project?.name || (owner?.employeeChatBotId ? uiText('chatFiles') : path.basename(dir)),
      ...(!project?.name && owner?.employeeChatBotId ? { nameKey: 'main.chatFiles' as const } : {}),
      git: existsSync(path.join(dir, '.git')), canMention: !!scope.sessionId && owner?.id === scope.sessionId,
      readOnly, isolated, sourcePath: isolated ? copy.sourcePath : undefined, branch,
      sessionId: owner?.id, related: []
    }
    entries.set(dir, { root, owner })
    return root
  }
  if (!scope.sessionId) {
    if (!scope.projectId || scope.robotId || scope.workItemId) throw unavailable()
    const dir = agentEngine.panelProjectRoot(scope.projectId)
    if (dir) add(dir, scope.projectId)
  } else {
    const sessions = agentEngine.panelSessions(scope.sessionId)
    const [head] = sessions
    const item = scope.workItemId ? head.workItems?.find(i => i.id === scope.workItemId) : undefined
    if (scope.workItemId && !item) throw unavailable()
    const robot = scope.robotId ? await readRobotTrace(sessions, scope.robotId) : undefined
    const selected = new Set(item?.workerIds)
    const itemAttachments = item
      ? [
          ...(item.attachments ?? []),
          ...item.comments.flatMap(c => c.attachments ?? [])
        ]
      : (head.workItems ?? []).flatMap(w => [
          ...(w.attachments ?? []),
          ...w.comments.flatMap(c => c.attachments ?? [])
        ])
    for (const session of sessions) {
      if (item && session !== head && !selected.has(session.id)) continue
      if (robot && session.id !== robot.sessionId && session !== head) continue
      let paths: string[]
      try { paths = agentEngine.panelSessionRoots(session) }
      catch (error) {
        // Removed worker checkouts do not invalidate a separate live parent.
        if (session === head) throw error
        continue
      }
      const mounts = session.additionalProjects?.filter(m => m.workspacePath) ?? []
      const local = paths.map((dir, index) => {
        if (!index) return add(dir, session.projectId ?? undefined, session, session.primaryAccess === 'read', session.worktreeBranch ?? undefined)
        const mount = mounts[index - 1]
        return add(dir, mount?.projectId, session, !mount || mount.access === 'read', mount?.worktreeBranch ?? undefined)
      })
      if (!evidence) continue
      if (robot) {
        if (robot.sessionId === session.id) collectFiles(local, [robot], robot.source === 'subagent' ? session.subagentReportDone?.filesModified : undefined)
      } else if (!item || selected.has(session.id)) {
        const outputs = [
          ...(session.subagentReportDone?.filesModified ?? []),
          ...itemAttachments
        ]
        collectFiles(local, session.messages.filter(m => m.role === 'assistant'), outputs)
      } else if (session === head && itemAttachments.length > 0) {
        collectFiles(local, [], itemAttachments)
      }
    }
  }
  // A worker may have started from a different mounted project. Keep its original
  // checkout available after adoption, without copying the worker’s evidence into it.
  for (const { root } of entries.values()) {
    if (!root.isolated || !root.projectId || !root.sourcePath) continue
    const source = agentEngine.panelProjectRoot(root.projectId)
    if (!source) continue
    const original = add(source, root.projectId, undefined, root.readOnly)
    root.sourcePath = source
    root.readOnly ||= original.readOnly
  }
  return [...entries.values()]
}

export function registerWorkspacePanel(ipcMain: Pick<IpcMain, 'handle'>, runtime: IIParkRuntime) {
  async function resolve(target: WorkspaceRoot, write = false) {
    const entry = (await bindings(runtime, target.scope)).find(item => item.root.id === target.id)
    if (!entry) throw unavailable()
    const { owner, root } = entry
    if (write && root.readOnly) throw uiError('readOnly', new Error('当前工作区只读。'))
    const workspace = { workspacePath: root.path, primaryAccess: root.readOnly ? 'read' as const : 'write' as const, changedFiles: [] }
    return { root, owner, workspace }
  }
  async function copy(target: WorkspaceRoot, write = false) {
    const { owner, root } = await resolve(target, write)
    if (!root.isolated || !owner?.personalWorktree) throw unavailable()
    if (write && (owner.status === 'running' || owner.status === 'waiting_approval')) throw uiError('wait', new Error('请先等待执行结束。'))
    return owner.personalWorktree
  }
  const panel: WorkspacePanelAPI = {
    async roots(scope) {
      return (await bindings(runtime, scope, true)).map(item => item.root)
    },
    async list(target, dir) {
      const { root } = await resolve(target)
      const folder = verifiedPath(root.path, path.resolve(root.path, dir), 'dir')
      if (!folder || path.relative(root.path, folder).split(path.sep).includes('.git')) throw unavailable()
      return (await listWorkspaceFiles(root.path, folder)).filter(item => verifiedPath(root.path, item.path, 'either'))
    },
    async search(target, query) {
      const { root } = await resolve(target)
      return (await searchWorkspaceFiles(root.path, query, 100, true)).filter(item => verifiedPath(root.path, item.path, 'either'))
    },
    async preview(target, file) {
      const { root, owner } = await resolve(target)
      // An attached file is a grant to that file only, never its containing folder.
      if (owner && path.isAbsolute(file) && !containsPath(root.path, systemPath(file))) {
        const authorize = async () => {
          const { owner: session } = await resolve(root)
          if (!session) throw unavailable()
          const attachments = runtime.spaceManager.getPaths(session.spaceKey).attachmentsDir
          if (session.messages.some(m => m.attachments?.some(a => a.path === file)) &&
              verifiedPath(attachments, file, 'file') === file) return
          if (RESPONSE_MEDIA_TYPES[path.extname(file).toLowerCase()] &&
              await runtime.agentEngine.responseMediaPath(session.id, file) === file) return
          throw unavailable()
        }
        await authorize()
        return previewFile(path.dirname(file), file, authorize, false)
      }
      return previewFile(root.path, file, async () => { await resolve(root) })
    },
    async release(url) { releasePreview(url) },
    async changes(target, base) { return getSessionWorkspaceChanges((await resolve(target)).workspace, base) },
    async diff(target, input) { return getReviewDiff((await resolve(target)).workspace, input) },
    async action(target, input) {
      if (input.action !== 'stage' && input.action !== 'unstage') throw unavailable()
      return applyReviewAction((await resolve(target, true)).workspace, input)
    },
    async commit(target, input) {
      const { workspace, owner } = await resolve(target, true)
      return commitSelection(workspace, { ...input, sessionId: owner?.id ?? '' })
    },
    async message(target, input) {
      const { workspace, owner, root } = await resolve(target)
      const settings = runtime.providerManager.effectiveSettings()
      const project = runtime.projectStore.getSync(root.projectId)
      const agentType = owner?.agentType ?? project?.defaultAgentType ?? settings.defaultAgentType
      return generateCommitMessage(runtime.agentEngine, {
        ...workspace, agentType, spaceKey: runtime.spaceManager.getActiveSpaceKey(),
        modelId: owner?.modelId ?? project?.defaultModelId ?? settings.defaultModelByAgent[agentType] ?? null,
        serviceTier: owner?.serviceTier ?? 'default', requirementId: owner?.requirementId
      }, { ...input, sessionId: owner?.id ?? '' })
    },
    async remote(target, input) { return gitRemote((await resolve(target, input.action === 'push')).workspace, input) },
    async history(target, branch, file) { return reviewHistory((await resolve(target)).workspace, branch, file) },
    async historyDiff(target, hash, file) { return reviewHistoryDiff((await resolve(target)).workspace, hash, file) },
    async compare(target, peer) {
      const item = await copy(target)
      const other = peer && peer !== 'source' ? await copy(peer) : peer
      if (other && other !== 'source' && other.sourcePath !== item.sourcePath) throw unavailable()
      const view = await runtime.personalWorktrees.compare(item, other)
      if (item.root !== item.workspacePath && [...view.paths, ...view.dirty, ...view.excluded].some(file =>
        !containsPath(item.workspacePath, path.resolve(item.root, file)))) {
        throw uiError('outside', new Error('副本还有项目目录外的改动，无法比较或带回。'))
      }
      return view
    },
    async apply(target, revision) {
      await runtime.personalWorktrees.finish(await copy(target, true), 'apply', revision)
    }
  }
  const isMainFrame = resolveMainFrameGuard(undefined, () => runtime.getMainWindow?.())
  ipcMain.handle(IIPARK_IPC.WORKSPACE_PANEL, (event, name: keyof WorkspacePanelAPI, ...args: unknown[]) => {
    if (!isMainFrame(event) || typeof name !== 'string' || !Object.hasOwn(panel, name)) throw unavailable()
    return Reflect.apply(panel[name], panel, args)
  })
}
