import { uiError } from '../ui-error.js'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { IpcMain } from 'electron'
import type {
  CompanyCommandResult,
  CompanyQuery,
  CompanyRuntimeSnapshot,
  CompanyStreamEvent,
  RobotTraceResult,
  TaskDetail
} from '../../shared/company.js'
import { IPC_CHANNELS } from '../../shared/types.js'
import { createTrustedIpc, resolveMainFrameGuard, type MainFrameGuard } from '../ipc-guard.js'

export interface CompanyIpcService {
  snapshot(): Promise<CompanyRuntimeSnapshot>
  command(cmd: CompanyQuery): Promise<CompanyCommandResult>
  taskDetail(taskId: string): Promise<TaskDetail>
  robotTrace(taskId: string, robotId: string): Promise<RobotTraceResult>
}

export interface RegisterCompanyIpcDeps {
  companyFor: (spaceKey: string) => CompanyIpcService
  canUseActiveAgentSpace: (spaceKey: string | undefined) => boolean
  isMainFrame?: MainFrameGuard
  unavailableMessage?: () => string
  broadcast?: (event: CompanyStreamEvent) => void
  mockFixturesDir?: string
}

const DEFAULT_MOCK_FIXTURES_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../test/fixtures'
)

export function registerCompanyIpc(ipcMain: Pick<IpcMain, 'handle'>, deps: RegisterCompanyIpcDeps): void {
  const unavailable = () => uiError('space', new Error(deps.unavailableMessage?.() ?? 'Workspace space is not active.'))
  const ipc = createTrustedIpc(
    ipcMain,
    resolveMainFrameGuard(deps.isMainFrame),
    unavailable,
    { wrapUiHandlers: false }
  )
  const mockMode = process.env.IIPARK_MOCK === '1' || process.env.IIPARK_COMPANY_MOCK === '1'
  const mockFixturesDir = deps.mockFixturesDir ?? DEFAULT_MOCK_FIXTURES_DIR
  const mocks = new Map<string, Promise<CompanyIpcService>>()

  const mockFor = (spaceKey: string): Promise<CompanyIpcService> => {
    let pending = mocks.get(spaceKey)
    if (!pending) {
      pending = import('./mock.js').then(({ createMockCompanyService }) =>
        createMockCompanyService(spaceKey, mockFixturesDir, deps.broadcast)
      )
      mocks.set(spaceKey, pending)
    }
    return pending
  }

  const serviceFor = async (spaceKey: string): Promise<CompanyIpcService> =>
    mockMode ? mockFor(spaceKey) : deps.companyFor(spaceKey)

  ipc.handle(IPC_CHANNELS.COMPANY_SNAPSHOT, async (_e, spaceKey: string) => {
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    const result = await (await serviceFor(spaceKey)).snapshot()
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    return result
  })

  ipc.handle(IPC_CHANNELS.COMPANY_COMMAND, async (_e, input: CompanyQuery) => {
    if (!input || !deps.canUseActiveAgentSpace(input.spaceKey)) throw unavailable()
    const result = await (await serviceFor(input.spaceKey)).command(input)
    if (!result) throw uiError('companyAction', new Error('Unsupported company command.'))
    if (!deps.canUseActiveAgentSpace(input.spaceKey)) throw unavailable()
    return result
  })

  ipc.handle(IPC_CHANNELS.COMPANY_TASK_DETAIL, async (_e, spaceKey: string, taskId: string) => {
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    const result = await (await serviceFor(spaceKey)).taskDetail(taskId)
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    return result
  })

  ipc.handle(IPC_CHANNELS.COMPANY_ROBOT_TRACE, async (_e, spaceKey: string, taskId: string, robotId: string) => {
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    const result = await (await serviceFor(spaceKey)).robotTrace(taskId, robotId)
    if (!deps.canUseActiveAgentSpace(spaceKey)) throw unavailable()
    return result
  })
}
