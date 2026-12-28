import { actionError, errorText, ipcError, readWorkSession, subscribeWorkSession, useWorkError } from './useLocalizedError.js'
import { useEffect, useRef, useState } from 'react'
import type { ActorActivity, PersonActivity, RobotTraceResult } from '../../shared/company.js'
import { messageHasBlockingPrompt } from '../../shared/turn-blocks.js'
import type { LocalSession } from '../../shared/types.js'
import { useIIParkStore, type IIParkStore } from './store.js'

export function employeeActivity(activity?: ActorActivity): PersonActivity | undefined {
  switch (activity) {
    case 'planning':
    case 'reviewing':
    case 'reflecting':
    case 'thinking': return 'thinking'
    case 'talking': return 'speaking'
    case 'knocking': return 'waiting'
  }
}

// A chat belongs to one session. Another conversation with the same employee
// must not animate this portrait or expose what that employee is saying.
function conversationActivity(session: LocalSession | null): PersonActivity | undefined {
  if (!session) return
  const message = session.messages.at(-1)
  if (session.status === 'waiting_approval' || (message && messageHasBlockingPrompt(message))) return 'waiting'
  if (session.status !== 'running' || session.backgroundTaskCount) return
  const block = message?.role === 'assistant' ? message.blocks.at(-1) : undefined
  if (block?.type === 'text' && !block.commentary && block.text.trim()) return 'speaking'
  if (block?.type === 'file_change') return 'writing'
  if (!block || block.type === 'thinking' || block.type === 'text') return 'thinking'
}

interface RobotLink {
  parentId: string
  messageId: string
  agentId: string
}

// The company trace resolves an ID across a whole employee branch, with the
// last matching mirror winning. Never substitute a sibling or a newer turn.
export function matchesTrace(trace: RobotTraceResult, link: RobotLink, childId?: string) {
  return !!trace && trace.robotId === 's:' + link.agentId &&
    trace.source === (childId ? 'subagent' : 'native') &&
    trace.sessionId === (childId ?? link.parentId) &&
    (trace.parentSessionId == null || trace.parentSessionId === link.parentId) &&
    (trace.parentMessageId == null || trace.parentMessageId === link.messageId)
}

interface ChildLink extends RobotLink {
  spaceKey: string
}

// A copied or handed-over turn can still point at a worker owned by another chat.
export function matchesChild(session: LocalSession | null, id: string, link: ChildLink): session is LocalSession {
  const meta = session?.subagentMeta
  return !!session && session.id === id && session.spaceKey === link.spaceKey &&
    session.sessionRole === 'subagent' && meta?.parentSessionId === link.parentId &&
    (meta.subagentId || session.id) === link.agentId &&
    (meta.parentMessageId == null || meta.parentMessageId === link.messageId)
}

// Parent and expanded worker conversations both read fresh snapshots. Serialize reads
// so a slow result cannot replace a newer one, and coalesce bursts of token events.
export function watchSession(
  id: string, receive: (session: LocalSession | null) => void, fail: (error: unknown) => void,
  link?: ChildLink & { chatId: string; robotTrace: IIParkStore['robotTrace'] }
) {
  let closed = false
  let reading = false
  let again = false
  let frame = 0
  let verifyBranch = true
  const read = async () => {
    if (closed) return
    if (reading) { again = true; return }
    reading = true
    try {
      // Resolve the visible branch before using a possibly stale childSessionId.
      // Subsequent stream events carrying the verified root and parent can
      // refresh the transcript without copying the whole trace for each token.
      if (link && verifyBranch) {
        verifyBranch = false
        const trace = await link.robotTrace(link.chatId, 's:' + link.agentId)
        if (closed) return
        if (!matchesTrace(trace, link, id)) {
          verifyBranch = true
          receive(null)
          return
        }
      }
      const next = await readWorkSession(id)
      if (closed) return
      if (link && !matchesChild(next, id, link)) {
        verifyBranch = true
        receive(null)
      } else receive(next)
    } catch (e) {
      verifyBranch = true
      if (!closed) fail(e)
    } finally {
      reading = false
      if (again && !closed) { again = false; void read() }
    }
  }
  const close = () => {
    if (closed) return
    closed = true
    cancelAnimationFrame(frame)
    off()
  }
  const off = subscribeWorkSession(e => {
    if (e.sessionId !== id) {
      if (!link || e.sessionId !== link.parentId || e.type !== 'subagent_updated' ||
        e.messageId !== link.messageId || e.agent.id !== link.agentId) return
      if (e.agent.source === 'native' || (e.agent.childSessionId && e.agent.childSessionId !== id)) {
        close()
        receive(null)
        return
      }
      verifyBranch = true
    } else if (link) {
      if ((e.rootSessionId && e.rootSessionId !== link.chatId) ||
          (e.parentSessionId && e.parentSessionId !== link.parentId)) {
        close()
        receive(null)
        return
      }
      if (!e.rootSessionId || !e.parentSessionId) verifyBranch = true
    }
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; void read() })
  })
  void read()
  return { read, close }
}

/** Both the studio and reception read the same employee conversation. */
export function useEmployeeSession(id: string | undefined, botId: string | undefined) {
  return useChatSession(id, { botId })
}

export function useChatSession(id: string | undefined, owner: { botId?: string } | 'boss') {
  const boss = owner === 'boss'
  const botId = boss ? undefined : owner.botId
  const store = useIIParkStore()
  const [session, setSession] = useState<LocalSession | null>(null)
  // A successful refresh clears only this read's failure, never an unrelated action.
  const [failure, setFailure] = useState<{ id: string; message: ReturnType<typeof ipcError> }>()
  const reload = useRef<() => void>(() => {})
  useEffect(() => {
    setSession(null)
    setFailure(undefined)
    if (!id) return
    const watcher = watchSession(id, next => {
      if (!next || next.id !== id || next.spaceKey !== store.spaceKey || (boss ? !next.bossChat : next.employeeChatBotId !== botId)) {
        setSession(null)
        throw actionError(t => (boss ? t('app.computer') : t('app.chat')) + ' · ' + t('common.unavailable'))
      }
      setFailure(undefined)
      setSession(next)
    }, e => setFailure({ id, message: ipcError(e) }))
    reload.current = watcher.read
    return () => { watcher.close(); reload.current = () => {} }
  }, [id, botId, boss, store])

  const native = session?.id === id ? session : null
  const sessionError = useWorkError(native, id)
  const readError = failure && failure.id === id ? errorText(failure.message) : ''
  return { native, reload, activity: conversationActivity(native), sessionError, readError }
}
