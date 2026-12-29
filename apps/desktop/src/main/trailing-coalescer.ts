export interface TrailingCoalescer {
  /** Arms a trailing flush after `delayMs` if one is not already pending. */
  schedule(): void
  /** Cancels any armed timer and invokes the callback immediately. */
  flushNow(): void
  /** Cancels any armed timer and invokes the callback only if a flush was pending. */
  flushIfPending(): void
  /** Cancels any armed timer without invoking the callback. */
  cancel(): void
  readonly pending: boolean
}

/**
 * Coalesces bursty events onto a trailing edge timer (`.unref()`ed so it never
 * keeps the Node/Electron event loop alive on shutdown), with explicit flush
 * support for synchronous user mutations and snapshot reads.
 */
export function createTrailingCoalescer(delayMs: number, run: () => void): TrailingCoalescer {
  let timer: ReturnType<typeof setTimeout> | null = null
  const clear = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  return {
    get pending(): boolean {
      return timer !== null
    },
    schedule(): void {
      if (timer !== null) return
      timer = setTimeout(() => {
        timer = null
        run()
      }, delayMs)
      timer.unref?.()
    },
    flushNow(): void {
      clear()
      run()
    },
    flushIfPending(): void {
      if (timer === null) return
      clear()
      run()
    },
    cancel(): void {
      clear()
    }
  }
}
