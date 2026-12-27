import { createContext, useContext, type RefObject } from 'react'
import type { WorkspaceScope } from '../../shared/workspace-panel.js'

export type WorkspaceTab = 'files' | 'changes' | 'history'
export type ComposerReference = { path?: string; text?: string }
export interface WorkspaceRequest {
  scope?: WorkspaceScope
  tab: WorkspaceTab
  file?: { path: string; line?: number; sessionId?: string }
}
interface WorkspaceContextValue {
  openFile: (path: string, line?: number, sessionId?: string) => void
  open: (request: WorkspaceRequest) => void
  close: () => void
  active?: WorkspaceRequest
  view?: { tab: WorkspaceTab; branch: string; count: number }
  composer: RefObject<((value: ComposerReference) => void) | null>
}
export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)
export const useWorkspacePanel = () => useContext(WorkspaceContext)
