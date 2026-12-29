import type { IpcMain } from 'electron'
import { redactSecretsInText } from '@iipark/protocol'
import { promptNotice, renderToolTitle, systemReason, type ToolTitlePart, type ToolTitleNotice } from '../shared/main-display.js'
import { displayMainMessage, errorFromMainResult, uiError, getNotice, mainErrorName, mainNoticeText } from '../shared/main-display.js'
import type { MainNotice } from '../shared/messages/main.js'
import { getMainLocale } from './i18n.js'

export { uiError, getNotice }

export type FailureNotice = NonNullable<ReturnType<typeof getNotice>>

// Persist only known app reasons, never the diagnostic, stack or arbitrary
// utility parameters. The timeout's display value adds a space before "ms".
export function reasonFields(error: string | undefined, notice?: FailureNotice) {
  if (!notice || !error || redactSecretsInText(error) !== error) return {}
  const { key, value } = notice
  if (value !== undefined && key !== 'utilityTimeout' && !error.includes(String(value))) return {}
  const reasonNotice = uiFailure(key, value).mainNotice
  return systemReason(reasonNotice) ? { reasonNotice } : {}
}

// Internal utility calls also feed background work. Carry the original error
// unchanged until a draft, recruitment or commit request is returned to the UI.
export function utilityError(result: { error?: string; failureNotice?: ReturnType<typeof getNotice> }) {
  const error = new Error(result.error)
  const notice = result.failureNotice
  return notice ? uiError(notice.key, error, notice.value) : error
}

export function uiText(key: MainNotice, value?: string | number) {
  return mainNoticeText(getMainLocale(), key, value)
}

// Result objects have no Error.name. Keep a separate, optional display handle so
// callers that persist the error can redraw it without altering the human text.
export function uiFailure(key: MainNotice, value?: string | number) {
  const error = uiText(key, value)
  return { error, mainNotice: mainErrorName(key, getMainLocale()) + ': ' + error }
}

export function promptLabel(key: 'allowOnce' | 'allowSession' | 'deny' | 'denyAlways' | 'submit' | 'numberedOption', index?: number) {
  const { error: label, mainNotice: labelNotice } = uiFailure(key, index)
  return { label, labelNotice }
}

export function promptHeading(heading: ToolHeading): { title: string; titleNotice?: string } {
  const titleNotice = heading.titleNotice && promptNotice(heading.titleNotice)
  return { title: heading.title, ...(titleNotice && { titleNotice }) }
}

export function manualReason(key: MainNotice, value?: string) {
  const { error, mainNotice } = uiFailure(key, value)
  return { manualReason: error, mainNotice }
}

export function cliFailure(status: { cliError?: string; cliNotice?: string } | undefined, fallback: MainNotice) {
  if (status?.cliError == null) return uiFailure(fallback)
  return { error: status.cliError, ...(status.cliNotice && { mainNotice: status.cliNotice }) }
}

export function installFailure(error: unknown) {
  const notice = getNotice(error)
  if (notice) return uiFailure(notice.key, notice.value)
  return error instanceof Error && error.message ? { error: error.message } : uiFailure('install')
}

export function uiException(key: MainNotice, value?: string | number) {
  return uiError(key, new Error(uiText(key, value)), value)
}

export function turnFailure(error: unknown): { error: string; mainNotice?: string } {
  const notice = getNotice(error)
  if (notice) return uiFailure(notice.key, notice.value)
  return { error: error instanceof Error ? error.message : String(error) }
}

// Keep the identity of a live error off the persisted session and out of conversation text.
type Session = { lastError?: string | null }
const activeErrors = new WeakMap<Session, { error: string; mainNotice: string }>()

export function noteTurnError(session: Session, event?: { error: string; mainNotice?: string }) {
  if (event?.mainNotice) activeErrors.set(session, { error: event.error, mainNotice: event.mainNotice })
  else activeErrors.delete(session)
}

// Company reads both live sessions and shallow snapshots. Never parse the diagnostic itself.
export function liveErrorNotice(session: Session & { lastErrorNotice?: string }) {
  if (!session.lastError) return
  const current = activeErrors.get(session)
  if (current) return current.error === session.lastError ? current.mainNotice : undefined
  const notice = session.lastErrorNotice
  if (notice && getNotice(errorFromMainResult(session.lastError, notice))) return notice
}

export function liveError(session: Session) {
  const lastErrorNotice = liveErrorNotice(session)
  if (!lastErrorNotice) return {}
  return {
    lastError: displayMainMessage(getMainLocale(), lastErrorNotice),
    lastErrorNotice
  }
}

// Native mirrors are stored in the conversation. Only track provenance on live object identities.
type Mirror = { error?: string | null }
const nativeErrors = new WeakMap<Mirror, { error: string; notice: string }>()

export function withNativeErrorNotice<T extends Mirror>(agent: T, notice?: string): T {
  if (agent.error && notice) nativeErrors.set(agent, { error: agent.error, notice })
  else nativeErrors.delete(agent)
  return agent
}

export function nativeErrorNotice(agent: Mirror) {
  const entry = nativeErrors.get(agent)
  return entry && entry.error === agent.error ? entry.notice : undefined
}

export function uiErrorText(error: unknown): string {
  const notice = getNotice(error)
  return notice ? uiText(notice.key, notice.value) : error instanceof Error ? error.message : String(error)
}

export function ipcError(error: unknown): unknown {
  const notice = getNotice(error)
  if (!notice) return error
  const locale = getMainLocale()
  const result = new Error(mainNoticeText(locale, notice.key, notice.value))
  result.name = mainErrorName(notice.key, locale)
  return result
}

export function uiHandlers(ipc: Pick<IpcMain, 'handle'>): Pick<IpcMain, 'handle'> {
  return {
    handle(channel, handler) {
      ipc.handle(channel, (event, ...args) => {
        try {
          const result = handler(event, ...args)
          return result instanceof Promise ? result.catch(error => { throw ipcError(error) }) : result
        } catch (error) {
          throw ipcError(error)
        }
      })
    }
  }
}

export function subagentTitleParts(tool: string): ToolTitlePart[] | undefined {
  switch (tool) {
    case 'subagent_list_engines': return [{ label: 'engines' }]
    case 'subagent_spawn': return [{ template: 'adapter.tool.subagentCollab.spawnPlain' }]
    case 'subagent_list': return [{ label: 'agents' }]
    case 'subagent_status': return [{ label: 'agentStatus' }]
    case 'subagent_wait': return [{ template: 'adapter.tool.subagentCollab.waitPlain' }]
    case 'subagent_read': return [{ label: 'output' }]
    case 'subagent_send': return [{ template: 'adapter.tool.subagentCollab.sendInputPlain' }]
    case 'subagent_stop': return [{ template: 'adapter.tool.subagentCollab.closeAgentPlain' }]
    case 'subagent_reply': return [{ template: 'adapter.tool.subagentCollab.followupTaskPlain' }]
    case 'subagent_ask_parent': return [{ label: 'askParent' }]
    case 'subagent_report_done': return [{ template: 'adapter.tool.subagentCollab.completedPlain' }]
    case 'subagent_deny_approval': return [{ label: 'subagent' }, ' · ', { template: 'adapter.approval.deny' }]
    case 'subagent_approve_once': return [{ label: 'subagent' }, ' · ', { template: 'adapter.approval.allowOnce' }]
    case 'subagent_keep_open': return [{ label: 'keep' }]
    case 'subagent_release': return [{ template: 'adapter.tool.subagentCollab.closeAgentPlain' }]
  }
}

export function subagentLabel(tool: string) {
  const parts = subagentTitleParts(tool)
  return parts && renderToolTitle(getMainLocale(), parts)
}

export function officeToolTitleParts(tool: string): ToolTitlePart[] | undefined {
  switch (tool) {
    case 'office_item': return [{ label: 'steps' }]
    case 'office_models': return [{ label: 'engines' }]
    case 'office_history': return [{ label: 'searchMemory' }]
    case 'office_watch_pr': return [{ label: 'status' }, ' · ', 'PR']
    case 'office_look_around': return [{ label: 'reload' }]
    case 'office_suggest': return [{ label: 'question' }]
    case 'office_colleagues': return [{ label: 'agents' }]
    case 'office_reassign_item': return [{ template: 'adapter.tool.subagentCollab.followupTaskPlain' }]
    case 'office_learn': return [{ label: 'updateMemory' }]
    case 'office_read_topic': return [{ label: 'readMemory' }]
    case 'office_praise': return [{ label: 'status' }]
    case 'office_criticize': return [{ label: 'status' }]
    case 'office_accept_delivery': return [{ template: 'adapter.tool.subagentCollab.completedPlain' }]
    case 'office_return_delivery': return [{ label: 'reload' }]
  }
}

export function officeToolLabel(tool: string) {
  const parts = officeToolTitleParts(tool)
  return parts && renderToolTitle(getMainLocale(), parts)
}

export interface ToolHeading { title: string; titleNotice?: ToolTitleNotice }

export function toolHeading(...parts: ToolTitlePart[]): ToolHeading {
  const source = getMainLocale()
  return { title: renderToolTitle(source, parts), titleNotice: { source, parts } }
}
