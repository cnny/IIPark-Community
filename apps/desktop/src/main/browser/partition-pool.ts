import type { Session } from 'electron'

const pools = new Map<string, Set<number>>()

export interface EphemeralPartition {
  readonly name: string
  release(profile?: Session): Promise<void>
}

/**
 * Acquires a reusable non-persistent Electron partition slot under `prefix`.
 * Bounds the number of Chromium `BrowserContext` instances to peak concurrency
 * instead of leaking a fresh UUID partition on every worker lifecycle.
 *
 * The slot is only returned to the pool AFTER `closeAllConnections()` and
 * `clearStorageData()` finish, preventing cross-session storage leakage.
 */
export function acquireEphemeralPartition(prefix: string): EphemeralPartition {
  let active = pools.get(prefix)
  if (!active) {
    active = new Set<number>()
    pools.set(prefix, active)
  }
  let slot = 0
  while (active.has(slot)) slot += 1
  active.add(slot)
  let released = false
  return {
    name: `${prefix}-slot-${slot}`,
    async release(profile?: Session): Promise<void> {
      if (released) return
      released = true
      try {
        if (profile) {
          await profile.closeAllConnections().catch(() => undefined)
          await profile.clearStorageData().catch(() => undefined)
        }
      } finally {
        active!.delete(slot)
        if (active!.size === 0 && pools.get(prefix) === active) {
          pools.delete(prefix)
        }
      }
    }
  }
}

export function activeEphemeralPartitionCount(prefix: string): number {
  return pools.get(prefix)?.size ?? 0
}
