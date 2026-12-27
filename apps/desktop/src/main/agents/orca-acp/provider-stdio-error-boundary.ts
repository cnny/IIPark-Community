// Orca 1.4.321 · src/main/provider-process/provider-stdio-error-boundary.ts · MIT (ORCA-LICENSE)
import type { Readable, Writable } from 'node:stream'

function ignoreLateError(): void {}

export function detachProviderStreamErrorHandler(
  stream: Readable | Writable,
  handler: (error: Error) => void
): void {
  stream.removeListener('error', handler)
  if (stream.closed) {
    return
  }
  // Node may emit the write error after its callback has already closed the peer.
  stream.on('error', ignoreLateError)
  stream.once('close', () => stream.removeListener('error', ignoreLateError))
}
