import { actionError, errorText, ipcError, readWorkSession, stampWorkSession, subscribeWorkSession, useWorkError } from './useLocalizedError.js'
import { useEffect, useRef, useState } from 'react'
import type { ActorActivity, PersonActivity, RobotTraceResult } from '../../shared/company.js'
import { messageHasBlockingPrompt } from '../../shared/turn-blocks.js'
import type { AgentStreamEvent, LocalSession } from '../../shared/types.js'
import { applySessionEventDelta } from './sessionPatch.js'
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

// Parent and expanded worker conversations read authoritative snapshots on open/resync
// and apply contiguous incremental stream deltas in place without IPC roundtrips.
export function watchSession(
  id: string, receive: (session: LocalSession | null) => void, fail: (error: unknown) => void,
  link?: ChildLink & { chatId: string; robotTrace: IIParkStore['robotTrace'] }
) {
  const MAX_BUFFERED_DELTAS = 64
  let closed = false
  let reading = false
  let again = false
  let frame = 0
  let patchFrame = 0
  let verifyBranch = Boolean(link)
  let current: LocalSession | null = null
  let buffered: AgentStreamEvent[] = []

  const schedulePatchDeliver = () => {
    if (patchFrame || closed) return
    patchFrame = requestAnimationFrame(() => {
      patchFrame = 0
      if (!closed && current) receive(current)
    })
  }

  const scheduleRead = () => {
    if (frame || closed) return
    frame = requestAnimationFrame(() => {
      frame = 0
      void read()
    })
  }

  const read = async () => {
    if (closed) return
    if (reading) { again = true; return }
    reading = true
    buffered = []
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
          current = null
          receive(null)
          return
        }
      }
      const next = await readWorkSession(id)
      if (closed) return
      if (link && !matchesChild(next, id, link)) {
        verifyBranch = true
        current = null
        receive(null)
      } else {
        let resolved = next
        // Replay any contiguous deltas that arrived while the snapshot IPC was in flight.
        if (resolved && buffered.length > 0 && !again) {
          for (const queued of buffered) {
            const applied = applySessionEventDelta(resolved, queued)
            if (applied.status === 'patched') {
              resolved = applied.session
              stampWorkSession(resolved)
            } else if (applied.status === 'resync') {
              again = true
              break
            }
          }
        }
        buffered = []
        current = resolved
        if (patchFrame) {
          cancelAnimationFrame(patchFrame)
          patchFrame = 0
        }
        receive(resolved)
      }
    } catch (e) {
      verifyBranch = Boolean(link)
      buffered = []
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
    cancelAnimationFrame(patchFrame)
    frame = 0
    patchFrame = 0
    buffered = []
    off()
  }
  const off = subscribeWorkSession(e => {
    if (e.sessionId !== id) {
      if (!link || e.sessionId !== link.parentId || e.type !== 'subagent_updated' ||
        e.messageId !== link.messageId || e.agent.id !== link.agentId) return
      if (e.agent.source === 'native' || (e.agent.childSessionId && e.agent.childSessionId !== id)) {
        close()
        current = null
        receive(null)
        return
      }
      verifyBranch = true
      scheduleRead()
      return
    }
    if (link) {
      if ((e.rootSessionId && e.rootSessionId !== link.chatId) ||
          (e.parentSessionId && e.parentSessionId !== link.parentId)) {
        close()
        current = null
        receive(null)
        return
      }
      if (!e.rootSessionId || !e.parentSessionId) {
        verifyBranch = true
        scheduleRead()
        return
      }
    }

    // While an authoritative read is in flight, buffer stamped deltas to replay
    // on top of the returned snapshot (or schedule a follow-up read for unstamped/structural events).
    if (reading || !current || (link && verifyBranch)) {
      if (reading && e.revision !== undefined && buffered.length < MAX_BUFFERED_DELTAS) {
        buffered.push(e)
        return
      }
      scheduleRead()
      return
    }

    const result = applySessionEventDelta(current, e)
    if (result.status === 'ignored') return
    if (result.status === 'patched') {
      current = result.session
      stampWorkSession(current)
      schedulePatchDeliver()
      return
    }
    scheduleRead()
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
