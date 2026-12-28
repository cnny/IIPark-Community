import { ipcError, noticeText, subscribeWorkSession, useLocalizedError } from './useLocalizedError.js'
import { getLanguage, t, useLanguage, type Locale } from './i18n.js'
import { useEffect, useRef, useState } from 'react'
import type { EscalationItem, TaskDetail, RobotTraceEntry } from '../../shared/company.js'
import type { EmployeeState } from '../../shared/employees.js'
import { displayMainMessage } from '../../shared/main-display.js'
import { affectsStudioDetail } from './logic.js'
import { useIIParkStore } from './store.js'

export const STATE_TEXT: Record<EmployeeState, string> = {
  get idle() { return t('common.idle') },
  get cancelled() { return t('common.cancelled') },
  get queued() { return t('common.queued') },
  get running() { return t('common.working') },
  get waiting() { return t('common.waiting') },
  get approval() { return t('common.pending') },
  get interrupted() { return t('common.interrupted') },
  get delivered() { return t('common.delivered') },
  get completed() { return t('common.done') }
}

export function audienceLabel(item: EscalationItem) {
  if (item.prompt?.type === 'approval') return t('common.approval')
  if (item.prompt) return item.workItemId ? t('app.decision') : t('common.reply')
  return item.tone === 'gold' ? t('common.attention') : t('common.report')
}

// Permission kinds and option IDs control actions. Only a dedicated notice
// identifies application copy, including when an external label is identical.
function promptText(locale: Locale, notice?: string) {
  if (typeof notice !== 'string') return
  // Composite permission headings can also contain literal paths or URLs.
  // The shared validator returns unknown/malformed notices unchanged.
  const text = displayMainMessage(locale, notice)
  return text && text !== notice ? text : undefined
}

export function approvalTitle(item: { title: string; titleNotice?: string }, locale: Locale = getLanguage().locale) {
  return promptText(locale, item.titleNotice) ?? item.title
}

export function approvalSummary(item: ({ summary: string } | { question: string }) & { summaryNotice?: string },
  locale: Locale = getLanguage().locale) {
  return promptText(locale, item.summaryNotice) ?? ('question' in item ? item.question : item.summary)
}

type OptionCopy = { label: string; labelNotice?: string; description?: string; descriptionNotice?: string }

export function approvalLabel(option: OptionCopy, locale: Locale = getLanguage().locale) {
  return noticeText(locale, option.labelNotice) ?? option.label
}

export function approvalDescription(option: OptionCopy, locale: Locale = getLanguage().locale) {
  return noticeText(locale, option.descriptionNotice) ?? option.description
}

export function audienceTopic(item: EscalationItem, locale: Locale = getLanguage().locale) {
  if (item.prompt) return approvalSummary(item.prompt, locale) || approvalTitle(item, locale)
  return approvalTitle(item, locale)
}

export function stateToneClass(state: EmployeeState): string {
  if (state === 'running') return 'session-running'
  if (state === 'approval') return 'session-attention'
  if (state === 'interrupted') return 'session-error'
  if (state === 'delivered' || state === 'completed') return 'session-done'
  return 'session-muted'
}

export const ROBOT_STATE: Record<RobotTraceEntry['state'], string> = {
  get queued() { return t('common.queued') }, get running() { return t('common.working') }, get asking() { return t('common.pending') }, get done() { return t('common.done') }, get failed() { return t('common.failed') }
}

export function useTaskDetail(activeTaskId: string | undefined, botId: string) {
  useLanguage()
  const store = useIIParkStore()
  const [taskDetail, setDetail] = useState<TaskDetail | null>(null)
  const detail = taskDetail?.summary.taskId === activeTaskId ? taskDetail : null
  const [detailError, setDetailError] = useLocalizedError()
  const detailRequest = useRef<{ taskId: string; load: () => void } | null>(null)

  useEffect(() => {
    setDetailError('')
    if (!activeTaskId) {
      setDetail(null)
      return
    }
    const sessionIds = new Set<string>()
    let cancelled = false
    let loading = false
    let dirty = false
    let timer: ReturnType<typeof setTimeout> | undefined

    // A slow read should still paint while live updates continue. Keep at most one follow-up.
    const load = async () => {
      if (loading) {
        dirty = true
        return
      }
      clearTimeout(timer)
      timer = undefined
      loading = true
      try {
        const next = await store.taskDetail(activeTaskId)
        if (cancelled) return
        sessionIds.clear()
        sessionIds.add(next.summary.sessionId)
        for (const robot of next.robots) if (robot.sessionId) sessionIds.add(robot.sessionId)
        setDetail(next)
        setDetailError('')
      } catch (err) {
        if (!cancelled) setDetailError(err instanceof Error ? ipcError(err) : translate => translate('app.chat') + ' · ' + translate('common.failed'))
      } finally {
        loading = false
        if (dirty && !cancelled) {
          dirty = false
          void load()
        }
      }
    }

    detailRequest.current = { taskId: activeTaskId, load }
    void load()
    const schedule = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = undefined
        void load()
      }, 240)
    }
    const off = store.onEvent((event) => {
      if (affectsStudioDetail(event, activeTaskId, botId) ||
          (event.type === 'tasks' && event.goneTasks?.includes(activeTaskId))) schedule()
    })
    // Public progress can stream without a change to the campus animation.
    const offSession = subscribeWorkSession((event) => {
      if (sessionIds.has(event.sessionId)) schedule()
    })
    return () => {
      cancelled = true
      offSession()
      detailRequest.current = null
      off()
      clearTimeout(timer)
    }
  }, [store, activeTaskId, botId])

  const reloadDetail = () => {
    if (detailRequest.current?.taskId === activeTaskId) detailRequest.current?.load()
  }

  return { detail, detailError, reloadDetail }
}
