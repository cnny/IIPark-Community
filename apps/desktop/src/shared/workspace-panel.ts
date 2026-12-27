import type { ReviewAction, ReviewDiff, ReviewFileInput, ReviewRemoteInput, ReviewRemoteResult } from './git-review.js'
import type {
  FilePreviewResult, GitCommitInput, GitCommitMessageInput, GitCommitResult, PersonalWorktreePreview,
  WorkspaceChangesResult, WorkspaceFileEntry
} from './types.js'

export interface WorkspaceScope {
  sessionId?: string
  projectId?: string
  workItemId?: string
  robotId?: string
}

export interface WorkspaceRoot {
  nameKey?: 'main.chatFiles'
  scope: WorkspaceScope
  id: string
  name: string
  path: string
  readOnly: boolean
  canMention: boolean
  git: boolean
  isolated: boolean
  sourcePath?: string
  related: string[]
  branch?: string
  sessionId?: string
  projectId?: string
  outputs?: string[]
}

export interface WorkspaceHistory {
  branches: string[]
  commits: { hash: string; title: string; author: string; date: string }[]
}

export interface WorkspacePreview extends FilePreviewResult {
  mainNotice?: string
  /** Local media stream, or base URL for document assets. Never use as a top-level navigation. */
  url?: string
  mimeType?: string
  /** Must be rendered as srcDoc in an opaque, sandboxed iframe. */
  document?: string
}

export interface WorkspacePanelAPI {
  roots(scope: WorkspaceScope): Promise<WorkspaceRoot[]>
  list(root: WorkspaceRoot, relDir: string): Promise<WorkspaceFileEntry[]>
  search(root: WorkspaceRoot, query: string): Promise<WorkspaceFileEntry[]>
  preview(root: WorkspaceRoot, path: string): Promise<WorkspacePreview>
  release(url: string): Promise<void>
  changes(root: WorkspaceRoot, base?: string): Promise<WorkspaceChangesResult>
  diff(root: WorkspaceRoot, input: ReviewFileInput): Promise<ReviewDiff>
  action(root: WorkspaceRoot, input: ReviewAction): Promise<void>
  commit(root: WorkspaceRoot, input: Omit<GitCommitInput, 'sessionId'>): Promise<GitCommitResult>
  message(root: WorkspaceRoot, input: Omit<GitCommitMessageInput, 'sessionId'>): Promise<string>
  remote(root: WorkspaceRoot, input: ReviewRemoteInput): Promise<ReviewRemoteResult>
  history(root: WorkspaceRoot, branch?: string, file?: string): Promise<WorkspaceHistory>
  historyDiff(root: WorkspaceRoot, hash: string, file?: string): Promise<string>
  compare(root: WorkspaceRoot, peer?: WorkspaceRoot | 'source'): Promise<PersonalWorktreePreview>
  apply(root: WorkspaceRoot, revision: string): Promise<void>
}
