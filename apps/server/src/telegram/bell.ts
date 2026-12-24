/** Somebody waits, and somebody else says that there is something to do. A ring before the wait counts too. */
export function createBell() {
  let rung = false
  let wake: (() => void) | undefined
  return {
    ring(): void {
      rung = true
      wake?.()
    },
    /** Until it rings, `ms` are over (null: however long it takes) or the signal ends it. */
    async wait(ms: number | null, signal: AbortSignal): Promise<void> {
      if (!rung && !signal.aborted)
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer)
            signal.removeEventListener('abort', done)
            wake = undefined
            resolve()
          }
          const timer = ms === null ? undefined : setTimeout(done, Math.min(ms, 2 ** 31 - 1))
          signal.addEventListener('abort', done, { once: true })
          wake = done
        })
      rung = false
    },
  }
}
