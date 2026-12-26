// A clock that a test moves itself: nothing waits for real time.

export const schedulerStart = Date.parse('2026-01-01T12:00:00.000Z')

const macrotask = () => new Promise<void>((resolve) => setImmediate(resolve))
/** How often it looks again before it says that nothing is due: what just ended may have begun something that sets a timer. */
const LOOKS = 8

export class FakeScheduler {
  private time = schedulerStart
  private nextId = 0
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  now(): number {
    return this.time
  }

  setTimeout(callback: () => void, delayMs: number): number {
    const id = this.nextId++
    this.timers.set(id, { at: this.time + delayMs, callback })
    return id
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') this.timers.delete(handle)
  }

  /** For Score's own engine, which waits by its clock. */
  sleep = (ms: number, signal: AbortSignal): Promise<void> =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted()
      const stop = () => {
        this.clearTimeout(timer)
        reject(signal.reason as Error)
      }
      const timer = this.setTimeout(() => {
        signal.removeEventListener('abort', stop)
        resolve()
      }, ms)
      signal.addEventListener('abort', stop, { once: true })
    })

  get pending(): number {
    return this.timers.size
  }

  async advance(ms: number, overdue = false): Promise<void> {
    const target = this.time + ms
    if (overdue) this.time = target
    for (let looks = 0; looks < LOOKS;) {
      const next = [...this.timers.entries()].sort(
        ([leftId, left], [rightId, right]) =>
          (overdue ? right.at - left.at : left.at - right.at) || leftId - rightId,
      )[0]
      if (!next || next[1].at > target) {
        looks += 1
        await macrotask()
        continue
      }
      looks = 0
      const [id, timer] = next
      if (!overdue) this.time = timer.at
      this.timers.delete(id)
      timer.callback()
      await macrotask()
    }
    this.time = target
    await macrotask()
  }
}
