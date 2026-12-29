import { uiError } from './main-display.js'
import type { LocalMessageBlock, LocalSession, RespondAskQuestionInput, SendMessageInput } from './types.js'

export type PromptSelection = Pick<SendMessageInput, 'nativeCommand' | 'skills' | 'mentions'>

/** Office conversations can invoke skills, but cannot control the underlying session. */
export function officePromptSelection(input?: PromptSelection): PromptSelection | undefined {
  if (!input) return
  const { nativeCommand, skills, mentions } = input
  if (nativeCommand && nativeCommand.kind !== 'skill') throw uiError('office', new Error('当前对话仅支持代理技能和引用。'))
  if (!nativeCommand && !skills?.length && !mentions?.length) return
  return {
    ...(nativeCommand ? { nativeCommand } : {}),
    ...(skills?.length ? { skills } : {}),
    ...(mentions?.length ? { mentions } : {})
  }
}

export const OFFICE_TOOLS = {
  models: 'office_models',
  history: 'office_history',
  item: 'office_item',
  praise: 'office_praise',
  criticize: 'office_criticize',
  acceptDelivery: 'office_accept_delivery',
  returnDelivery: 'office_return_delivery',
  learn: 'office_learn',
  readTopic: 'office_read_topic',
  watchPr: 'office_watch_pr',
  lookAround: 'office_look_around',
  suggest: 'office_suggest',
  colleagues: 'office_colleagues',
  reassignItem: 'office_reassign_item',
} as const

/** Steering adds an owner message to the current assistant turn, not a new top-level turn. */
export function latestEmployeeInstruction(session: Pick<LocalSession, 'messages'>) {
  for (let i = session.messages.length - 1; i >= 0; i--) {
    const message = session.messages[i]!
    const correction = message.corrections?.at(-1)
    if (correction?.role === 'user') return correction
    if (message.role === 'user') return message
  }
}

/** A bot's configured provider, model and permission settings. */
export type EmployeeConfig = Pick<
  LocalSession,
  'agentType' | 'modelId' | 'reasoningEffort' | 'serviceTier' | 'permissionMode'
>

export const DEFAULT_EMPLOYEE_PERMISSION: EmployeeConfig['permissionMode'] = 'accept_edits'
export const DEFAULT_CHAT_AUTO_ARCHIVE_DAYS = 3

export function isChatAutoArchiveDays(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

// A permission choice must not pin the current park model when the employee follows the default.
export function employeeHireSettings(model: Omit<EmployeeConfig, 'permissionMode'> | null, permissionMode: EmployeeConfig['permissionMode']) {
  if (model) return { config: { ...model, permissionMode } }
  return { config: null, ...(permissionMode !== DEFAULT_EMPLOYEE_PERMISSION && { inheritedPermissionMode: permissionMode }) }
}

export function employeeModelSettings(
  current: { config?: EmployeeConfig; inheritedPermissionMode?: EmployeeConfig['permissionMode'] },
  model: Omit<EmployeeConfig, 'permissionMode'> | null
): { config: EmployeeConfig | null; inheritedPermissionMode?: EmployeeConfig['permissionMode'] } {
  return employeeHireSettings(model, current.config?.permissionMode ?? current.inheritedPermissionMode ?? DEFAULT_EMPLOYEE_PERMISSION)
}

// Explicitly omit permissionMode. Reapplying full_auto to a session would upgrade read-only mounts.
export function employeeModelSelection({ agentType, modelId, reasoningEffort, serviceTier }: Omit<EmployeeConfig, 'permissionMode'>) {
  return { agentType, modelId, reasoningEffort, serviceTier }
}

export function employeeSessionConfig(session: EmployeeConfig | undefined, inheritedPermissionMode: EmployeeConfig['permissionMode'] = DEFAULT_EMPLOYEE_PERMISSION) {
  if (!session) return { permissionMode: inheritedPermissionMode }
  return { ...employeeModelSelection(session), permissionMode: session.permissionMode }
}

export type EmployeeState = 'idle' | 'cancelled' | 'queued' | 'running' | 'waiting' | 'approval' | 'interrupted' | 'delivered' | 'completed'

export const isDeliveryState = (state: EmployeeState) => state === 'delivered' || state === 'completed'

export type EmployeeWorkItemStatus = 'planned' | 'in_progress' | 'waiting' | 'needs_you' | 'done' | 'cancelled'

export interface WorkItemComment {
  at: string
  author: 'owner' | 'bot'
  text: string
  attachments?: string[]
}

export interface WorkItemReassignedFrom {
  botId: string
  botName?: string
  chatId: string
  at: string
  note?: string
}

export interface WorkItemReassignmentEntry {
  fromBotId: string
  toBotId?: string
  toOwner?: boolean
  fromChatId: string
  toChatId?: string
  at: string
  note?: string
  actor: 'owner' | 'secretary' | 'bot'
}

/** A deliverable belongs to one chat. Reading a report never changes its outcome. */
export interface EmployeeWorkItem {
  id: string
  title: string
  doneMeans: string
  status: EmployeeWorkItemStatus
  note?: string
  workerIds: string[]
  links: string[]
  attachments?: string[]
  questions: Extract<LocalMessageBlock, { type: 'ask_question' }>[]
  comments: WorkItemComment[]
  assignedTo?: 'bot' | 'owner'
  reassignedFrom?: WorkItemReassignedFrom
  reassignmentHistory?: WorkItemReassignmentEntry[]
  createdAt: string
  updatedAt: string
  version: number
  /** Unlike the read receipt and item version, this changes only on delivery. */
  delivery?: { count: number; at: string }
  /** An explicit acceptance applies to this delivery only. Reading is independent. */
  acceptedAt?: string
  archivedAt?: string
  wakeAt?: string
  askedAt?: string
  noticeId?: string
  anchorMessageId?: string
}

export type DeliveryAction = 'accept' | 'archive' | 'restore'

export function nextDeliveryAction(item: Pick<EmployeeWorkItem, 'acceptedAt' | 'archivedAt'>): DeliveryAction {
  return item.archivedAt ? 'restore' : item.acceptedAt ? 'archive' : 'accept'
}

export interface OfficeWorkItem extends Pick<EmployeeWorkItem, 'id' | 'title' | 'status' | 'version' | 'wakeAt' | 'acceptedAt' | 'archivedAt' | 'assignedTo' | 'createdAt' | 'updatedAt'> {
  sessionId: string
  botId: string
  lastActiveAt: string
  deliveredAt?: string
  preview: string
  questionCount: number
}

export type ProjectMountAccess = 'read' | 'write'

/** Project access requested for a Bot conversation. */
export interface DispatchMountSpec {
  projectId: string
  access: ProjectMountAccess
}

export function isValidMultiSelection(
  question: Extract<LocalMessageBlock, { type: 'ask_question' }>,
  input: RespondAskQuestionInput
): boolean {
  const ids = input.optionIds
  return question.allowMultiple === true && question.status === 'pending' &&
    !input.cancelled && input.optionId === undefined && input.freeText === undefined &&
    Array.isArray(ids) && ids.length > 0 && ids.length <= question.options.length &&
    new Set(ids).size === ids.length && ids.every(id => question.options.some(o => o.optionId === id))
}
