import type { Clock } from '../types.ts'
import { waited } from './docker-client.ts'

// Ending what a run started, and going on until it is known to be gone: a container or a local process.

const RETRY_MS = [1000, 5000, 30_000]
const RETRY_LATER_MS = 60_000

/** How long to wait after try number `n`, counted from 0. */
export const retryMs = (n: number): number => RETRY_MS[n] ?? RETRY_LATER_MS

/** Whose it is: a run's, or a command's that a person started in Code. */
export type OwnerField = 'runId' | 'codeCommandId'

export interface UntilGone<T> {
  /** One try. False: not known to be gone, and it is tried again until it is. Never throws. */
  end(target: T): Promise<boolean>
  /** Those of a run, or of a person's command, that aren't known to be gone. */
  openOf(id: string, of?: OwnerField): T[]
  /** Of those, the ones that were still there after a try. Not one that is being ended for the first time. */
  leftOf(id: string, of?: OwnerField): T[]
  /** Ends the tries to come. The rows stay open for the next start. */
  close(): void
}

export function createUntilGone<
  T extends { runId: string | null; codeCommandId?: string | undefined },
>(
  clock: Clock,
  closed: AbortController,
  parts: {
    key(target: T): string
    /** Ends it, and answers whether it is known to be gone. */
    attempt(target: T): Promise<boolean>
    /** Writes down that it is. */
    gone(target: T): void
  },
): UntilGone<T> {
  const open = new Map<string, T>()
  const retried = new Set<string>()

  async function attempt(target: T): Promise<boolean> {
    try {
      if (!(await parts.attempt(target))) return false
      if (open.has(parts.key(target))) parts.gone(target)
    } catch {
      return false
    }
    open.delete(parts.key(target))
    return true
  }

  async function retry(target: T): Promise<void> {
    const key = parts.key(target)
    if (retried.has(key)) return
    retried.add(key)
    for (let n = 0; open.has(key); n += 1) {
      if (!(await waited(clock, retryMs(n), closed.signal))) break
      if (open.has(key)) await attempt(target)
    }
    // After `close` it stays: nobody has seen it gone.
    if (!open.has(key)) retried.delete(key)
  }

  return {
    async end(target) {
      open.set(parts.key(target), target)
      if (await attempt(target)) return true
      void retry(target)
      return false
    },
    openOf: (id, of = 'runId') => [...open.values()].filter((target) => target[of] === id),
    leftOf: (id, of = 'runId') =>
      [...open].flatMap(([key, target]) => (target[of] === id && retried.has(key) ? [target] : [])),
    close: () => closed.abort(),
  }
}
