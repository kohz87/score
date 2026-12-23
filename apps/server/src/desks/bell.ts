import { waited } from '../runtimes/score/sandbox/docker-client.ts'
import type { Clock } from '../runtimes/score/types.ts'

export interface Bell {
  ring(): void
  /** Until it rings or `ms` have passed. Throws the signal's reason when that ends the wait. */
  heard(ms: number, signal: AbortSignal): Promise<void>
}

/** For those who wait until something changes. They look again when it rings, and after a while anyway. */
export function createBell(clock: Clock): Bell {
  let next = Promise.withResolvers<void>()
  return {
    ring() {
      const { resolve } = next
      next = Promise.withResolvers()
      resolve()
    },
    async heard(ms, signal) {
      signal.throwIfAborted()
      const over = new AbortController()
      try {
        await Promise.race([
          next.promise,
          waited(clock, ms, AbortSignal.any([signal, over.signal])),
        ])
      } finally {
        over.abort()
      }
      signal.throwIfAborted()
    },
  }
}
