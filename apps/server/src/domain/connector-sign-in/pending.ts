import { createHash, randomBytes } from 'node:crypto'

// Sign-ins that a person began and hasn't come back from (RT.R3-10). Kept in memory only: a restart ends them, and no
// verifier is ever on disk.

export const PENDING_MS = 10 * 60_000

export interface PendingKey {
  /** The paired browser that began it. */
  browser: string
  /** The sign-in it is for. */
  signInId: string
  /** Where the service sends the person back to. */
  returnTo: string
}

const hashOf = (state: string) => createHash('sha256').update(state).digest('hex')

export function createPending<T extends PendingKey>(now: () => number) {
  const waiting = new Map<string, T & { until: number }>()
  const forget = (signInId: string) => {
    for (const [key, one] of waiting) if (one.signInId === signInId) waiting.delete(key)
  }
  return {
    newState: () => randomBytes(32).toString('base64url'),
    /** The newest start of a sign-in is the only one that counts. */
    put(state: string, value: T): void {
      for (const [key, one] of waiting) if (one.until <= now()) waiting.delete(key)
      forget(value.signInId)
      waiting.set(hashOf(state), { ...value, until: now() + PENDING_MS })
    },
    /** Whoever comes with a state uses it up, the wrong browser and the wrong address too. Null: it isn't theirs, or over. */
    take(state: string, { browser, returnTo }: Pick<PendingKey, 'browser' | 'returnTo'>): T | null {
      const key = hashOf(state)
      const one = waiting.get(key)
      waiting.delete(key)
      if (!one || one.until <= now()) return null
      return one.browser === browser && one.returnTo === returnTo ? one : null
    },
    /** The start of this sign-in that hasn't come back, for whoever began it. */
    find(
      signInId: string,
      { browser, returnTo }: Pick<PendingKey, 'browser' | 'returnTo'>,
    ): T | null {
      for (const one of waiting.values())
        if (one.signInId === signInId && one.until > now())
          return one.browser === browser && one.returnTo === returnTo ? one : null
      return null
    },
    forget,
  }
}
