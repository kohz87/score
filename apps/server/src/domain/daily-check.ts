const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const RETRY_MS = [HOUR, 6 * HOUR]

export interface DailyCheck<R> {
  start(): void
  /** Also works while the daily check is off. One at a time: a second caller gets the answer of the running one. */
  checkNow(): Promise<R>
  /** Resolves when a running check has ended, whose signal is aborted. */
  stop(): Promise<void>
}

/** Asks somebody outside once a day, at a minute of its own; after a failure again in 1 hour and 6 hours later. */
export function createDailyCheck<R extends { ok: boolean }>(options: {
  clock: () => number
  random: () => number
  /** How long after the start the first one comes; null: at its minute. */
  firstMs(): number | null
  isOn(): boolean
  check(signal: AbortSignal): Promise<R>
  /** The answer once it is stopped. */
  stopped: R
  /** After each daily turn, also while it is off. */
  after?(): void
  onError(error: unknown): void
}): DailyCheck<R> {
  const { clock, onError } = options
  // A random minute of the day (UTC), so that not every installation asks at once.
  const minute = Math.floor(options.random() * 24 * 60) * MINUTE
  let started = false
  let stopped = false
  let failures = 0
  let timer: NodeJS.Timeout | undefined
  let running: { done: Promise<R>; abort: AbortController } | null = null

  function plan(ms: number): void {
    clearTimeout(timer)
    if (!started || stopped) return
    timer = setTimeout(() => void due(), ms)
    timer.unref()
  }
  function untilDaily(): number {
    const now = clock()
    const today = now - (now % DAY) + minute
    return (today > now ? today : today + DAY) - now
  }
  async function due(): Promise<void> {
    // Planned first, so that no error ends the daily check. A check plans again when it is done.
    plan(untilDaily())
    try {
      if (options.isOn()) await checkNow()
      if (!stopped) options.after?.()
    } catch (error) {
      onError(error)
    }
  }
  async function checkNow(): Promise<R> {
    if (stopped) return options.stopped
    if (running) return running.done
    const abort = new AbortController()
    const done = (async () => {
      let ok = false
      try {
        const result = await options.check(abort.signal)
        ok = result.ok
        return result
      } finally {
        running = null
        const retry = ok ? undefined : RETRY_MS[failures]
        failures = retry === undefined ? 0 : failures + 1
        plan(retry ?? untilDaily())
      }
    })()
    running = { done, abort }
    return done
  }

  return {
    start() {
      if (started || stopped) return
      started = true
      const first = options.firstMs()
      if (first === 0) void due()
      else plan(first ?? untilDaily())
    },
    checkNow,
    async stop() {
      stopped = true
      clearTimeout(timer)
      running?.abort.abort()
      await running?.done.catch(() => {})
    },
  }
}
