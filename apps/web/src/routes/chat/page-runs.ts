import { pictureQueue } from '../../bold/apps/picture-queue.ts'

// Pages in replies run without a press (decision 284). The browser keeps closed frames in one process: one that loops there stops
// all others until every one of them is gone. So they start one by one, and whoever is starting when something hangs did it. When nobody
// is, it may be any of those that run: these stay away, and no other.

const STARTING = 'score.page-starting'
const store = (run: (kept: Storage) => void) => {
  try {
    run(localStorage)
  } catch {
    // Without a store there is no mark; everything else works.
  }
}
type Runs = {
  /** Another number: every frame goes in the same step, and so does their process. */
  readonly round: number
  readonly still: ReadonlySet<string>
}

export function pageRuns() {
  let now: Runs = { round: 0, still: new Set() }
  let starting: string | null = null
  const live = new Set<string>()
  const listeners = new Set<() => void>()
  const set = (next: Partial<Runs>) => {
    now = { ...now, ...next }
    listeners.forEach((tell) => tell())
  }
  const unmark = () => store((kept) => kept.removeItem(STARTING))
  const started = (key: string) => {
    if (starting !== key) return
    starting = null
    unmark()
  }
  // In a browser that gives closed frames no process of their own a page can hang Score's whole tab. Its mark is still there then.
  store((kept) => {
    const last = kept.getItem(STARTING)
    if (last !== null) now = { round: 0, still: new Set([last]) }
  })
  unmark()
  // Leaving isn't hanging: a tab that hangs never says it.
  window.addEventListener('pagehide', unmark)
  return {
    queue: pictureQueue(1),
    get: () => now,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    starts(key: string) {
      starting = key
      live.add(key)
      store((kept) => kept.setItem(STARTING, key))
    },
    /** It has answered. */
    started,
    gone(key: string) {
      started(key)
      live.delete(key)
    },
    /** It did what a page that nobody pressed has no business to do. */
    stop(key: string) {
      if (!now.still.has(key)) set({ still: new Set([...now.still, key]) })
    },
    /** One that ran in this round answers no more, whoever it is that keeps it from that. */
    hangs(round: number) {
      if (round !== now.round) return
      const who = starting === null ? live : [starting]
      set({ round: round + 1, still: new Set([...now.still, ...who]) })
    },
    /** The person asks for it again. */
    again(key: string) {
      set({ still: new Set([...now.still].filter((one) => one !== key)) })
    },
  }
}
export const pages = pageRuns()
