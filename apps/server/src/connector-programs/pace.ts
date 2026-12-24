import type { Clock } from '../runtimes/score/types.ts'

// How much a program may say in a while (RT.R3-11). Score reads all of it on the thread that does everything else, so one that
// never stops would hold up the whole app. It counts for a while and then anew: one that talks for days is no worse for it.

export const PACE = { ms: 10_000, bytes: 50_000_000, messages: 20_000, asks: 32 } as const
type Kind = Exclude<keyof typeof PACE, 'ms'>

/** Counts what came; false: that is too much for this while. */
export type Pace = (kind: Kind, count: number) => boolean

export function createPace(clock: Pick<Clock, 'now'>): Pace {
  let since = clock.now()
  let seen = { bytes: 0, messages: 0, asks: 0 }
  return (kind, count) => {
    const now = clock.now()
    // A clock that was set back begins anew too.
    if (now - since >= PACE.ms || now < since) {
      since = now
      seen = { bytes: 0, messages: 0, asks: 0 }
    }
    seen[kind] += count
    return seen[kind] <= PACE[kind]
  }
}
