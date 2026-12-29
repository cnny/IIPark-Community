import type { PowerMonitor } from 'electron'

export type TimeoutReason = 'idle' | 'activeLimit'

/** Maximum 32-bit signed timeout delay accepted by Node/V8 timers (~24.8 days). */
export const MAX_ACTIVE_TIMEOUT_STEP_MS = 2_147_483_647

/** An inactivity deadline measured in awake time. Progress moves the idle
 * deadline only. Do not allocate a new timer on every token. */
export function activeTimeout(idleMs: number, expired: (reason: TimeoutReason) => void,
  monitor?: PowerMonitor, maxActiveMs = Infinity) {
  const start = performance.now()
  let idleAt = start + idleMs
  let stopAt = start + maxActiveMs
  let suspendedAt: number | undefined
  let timer: NodeJS.Timeout | undefined
  let closed = false

  function check() {
    if (closed || suspendedAt !== undefined) return
    const now = performance.now()
    const deadline = Math.min(idleAt, stopAt)
    if (!Number.isFinite(deadline)) {
      timer = undefined
      return
    }
    const remaining = deadline - now
    if (remaining > 0) {
      const delay = Math.max(1, Math.min(MAX_ACTIVE_TIMEOUT_STEP_MS, Math.ceil(remaining)))
      timer = setTimeout(check, delay).unref()
      return
    }
    dispose()
    expired(now >= stopAt ? 'activeLimit' : 'idle')
  }
  function suspend() {
    if (closed || suspendedAt !== undefined) return
    suspendedAt = performance.now()
    if (timer) clearTimeout(timer)
    timer = undefined
  }
  function resume() {
    if (closed || suspendedAt === undefined) return
    // Some platforms already exclude sleep from their monotonic clock.
    const elapsed = performance.now() - suspendedAt
    idleAt += elapsed
    stopAt += elapsed
    suspendedAt = undefined
    check()
  }
  function dispose() {
    if (closed) return
    closed = true
    if (timer) clearTimeout(timer)
    timer = undefined
    monitor?.off('suspend', suspend)
    monitor?.off('resume', resume)
  }

  monitor?.on('suspend', suspend)
  monitor?.on('resume', resume)
  check()
  return {
    dispose,
    refresh() {
      idleAt = (suspendedAt ?? performance.now()) + idleMs
      if (!closed && suspendedAt === undefined && !timer) check()
    }
  }
}
