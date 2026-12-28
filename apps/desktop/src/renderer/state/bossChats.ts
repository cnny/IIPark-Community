import { t, useLanguage } from './i18n.js'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { LocalSessionSummary } from '../../shared/types.js'
import { ipcError, subscribeWorkSession, useLocalizedError } from './useLocalizedError.js'
import { useIIParkStore } from './store.js'

export function bossChatStatus(s: LocalSessionSummary) {
  if (s.status === 'waiting_approval' || s.hasPendingPrompt) return { kind: 'waiting', label: t('common.pending') } as const
  if (s.status === 'running') return { kind: 'working', label: t('common.working') } as const
  if (!s.bossUnread || s.interrupted) return
  if (s.status === 'error') return { kind: 'error', label: t('common.failed') } as const
  return { kind: 'unread', label: t('common.unread') } as const
}

// The office stays live even while the chat window is closed. Only the open
// conversation needs to read streamed text and tool results.
export function useBossChats() {
  useLanguage()
  const { spaceKey } = useIIParkStore()
  const [sessions, setSessions] = useState<LocalSessionSummary[]>()
  const [listError, setError] = useLocalizedError()
  const request = useRef(0)
  const refresh = useCallback(async () => {
    const current = ++request.current
    try {
      const all = await window.iipark.sessions.list(spaceKey)
      if (current !== request.current) return
      setSessions(all.filter(s => s.bossChat && s.spaceKey === spaceKey))
      setError('')
    } catch (err) {
      if (current === request.current) setError(ipcError(err))
    }
  }, [spaceKey, setError])

  useEffect(() => {
    if (!window.iipark?.sessions) return
    const off = subscribeWorkSession(event => {
      if (!event.bossChat) return
      switch (event.type) {
        case 'turn_preparing': case 'turn_started': case 'turn_completed': case 'turn_failed':
        case 'queue_updated': case 'approval_requested': case 'approval_resolved':
        case 'ask_question_requested': case 'ask_question_resolved':
        case 'subagent_updated': case 'compaction_updated': case 'session_config_updated': case 'session_title_updated':
          void refresh()
      }
    })
    void refresh()
    return () => { request.current++; off() }
  }, [refresh])
  return { sessions, listError, refresh }
}
