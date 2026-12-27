import type { IpcMain } from 'electron'
import { displayMainMessage, uiError, getNotice, mainErrorName, mainNoticeText } from '../shared/main-display.js'
import type { MainNotice } from '../shared/messages/main.js'
import { getMainLocale, tMain } from './i18n.js'

export { uiError, getNotice }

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

export function liveError(session: Session) {
  const current = activeErrors.get(session)
  if (!current || current.error !== session.lastError) return {}
  return {
    lastError: displayMainMessage(getMainLocale(), current.mainNotice),
    lastErrorNotice: current.mainNotice
  }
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

export function subagentLabel(tool: string): string | undefined {
  switch (tool) {
    case 'subagent_list_engines': return uiText('engines')
    case 'subagent_spawn': return tMain('adapter.tool.subagentCollab.spawnPlain')
    case 'subagent_list': return uiText('agents')
    case 'subagent_status': return uiText('agentStatus')
    case 'subagent_wait': return tMain('adapter.tool.subagentCollab.waitPlain')
    case 'subagent_read': return uiText('output')
    case 'subagent_send': return tMain('adapter.tool.subagentCollab.sendInputPlain')
    case 'subagent_stop': return tMain('adapter.tool.subagentCollab.closeAgentPlain')
    case 'subagent_reply': return tMain('adapter.tool.subagentCollab.followupTaskPlain')
    case 'subagent_ask_parent': return uiText('askParent')
    case 'subagent_report_done': return tMain('adapter.tool.subagentCollab.completedPlain')
    case 'subagent_deny_approval': return uiText('subagent') + ' · ' + tMain('adapter.approval.deny')
    case 'subagent_approve_once': return uiText('subagent') + ' · ' + tMain('adapter.approval.allowOnce')
    case 'subagent_keep_open': return uiText('keep')
  }
}
