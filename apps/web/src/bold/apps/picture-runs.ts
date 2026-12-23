/**
 * Which small pictures of apps may run (RT.U3-9). The browser keeps all closed frames in one process of their own: an app that loops
 * there stops every other one, also those that come after it, until all of them are gone. Pictures start one after the other,
 * so whoever is starting when something hangs did it. With nobody starting it could be any, and then all stand still.
 */
export interface PictureRuns {
  /** Another number: every frame goes in the same step, and so does their process. */
  readonly round: number
  readonly still: ReadonlySet<string>
  readonly allStill: boolean
}

export function pictureRuns() {
  let now: PictureRuns = { round: 0, still: new Set(), allStill: false }
  let starting: string | null = null
  const listeners = new Set<() => void>()
  const set = (next: Partial<PictureRuns>) => {
    now = { ...now, ...next }
    listeners.forEach((tell) => tell())
  }
  const withStill = (key: string) => ({ still: new Set([...now.still, key]) })
  return {
    get: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    starts: (key: string) => void (starting = key),
    /** It has answered, or is gone. */
    started(key: string) {
      if (starting === key) starting = null
    },
    /** It did what a picture has no business to do. */
    stop(key: string) {
      if (!now.still.has(key)) set(withStill(key))
    },
    /** One that ran in this round answers no more, whoever it is that keeps it from that. */
    hangs(round: number) {
      if (round !== now.round || now.allStill) return
      const who = starting
      starting = null
      set({ round: round + 1, ...(who === null ? { allStill: true } : withStill(who)) })
    },
    stopAll() {
      if (!now.allStill) set({ allStill: true, round: now.round + 1 })
    },
  }
}
