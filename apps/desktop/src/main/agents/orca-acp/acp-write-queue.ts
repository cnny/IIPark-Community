// Orca 1.4.321 · src/main/acp/transport/acp-write-queue.ts · MIT (ORCA-LICENSE)
import type { Writable } from 'node:stream'
import { ProviderStdioWriteQueue } from './provider-stdio-write-queue.js'
import { AcpConnectionClosedError } from './acp-errors.js'

export class AcpWriteQueue extends ProviderStdioWriteQueue {
  constructor(output: Writable, maxBytes: number, onFailure: (error: Error) => void) {
    super(output, maxBytes, onFailure, {
      capacity: () => new Error('ACP write queue capacity exceeded'),
      closed: () => new AcpConnectionClosedError('ACP output is not writable')
    })
  }
}
