/** Public state only. The agent's RPC credentials and debugger endpoint stay in main. */
export interface BrowserPage {
  id: string
  partition: string
  sessionId: string
  taskId: string
  spaceKey: string
  title: string
  url: string
  loading: boolean
  owner: boolean
  canGoBack: boolean
  canGoForward: boolean
  error?: string
}

export type BrowserAction = 'take' | 'release' | 'back' | 'forward' | 'reload' | 'close' | 'navigate'
export interface EmployeeBrowserApi {
  pages(): Promise<BrowserPage[]>
  open(taskId: string, url: string): Promise<string>
  onChange(cb: (pages: BrowserPage[]) => void): () => void
  action(id: string, action: BrowserAction, url?: string): Promise<void>
}
