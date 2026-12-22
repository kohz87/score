interface Waiting {
  runId: string
  signal: AbortSignal
  come(): void
  leave(): void
}

/**
 * How many Score turns run at once. A run has at most one place, so taking or giving one twice changes nothing. A turn that
 * gave its place back while a person was asked takes one again before any new turn does: a free place is always handed on to
 * the one that waits longest, so while somebody waits none is free.
 */
export class Places {
  private readonly held = new Set<string>()
  private queue: Waiting[] = []
  constructor(private readonly size: number) {}

  free(): number {
    return this.size - this.held.size
  }
  take(runId: string): boolean {
    if (this.held.has(runId)) return true
    if (this.free() <= 0) return false
    this.held.add(runId)
    return true
  }
  /** Gives the place back, and ends the wait for one. */
  give(runId: string): void {
    for (const each of this.queue.filter((waiting) => waiting.runId === runId)) each.leave()
    if (!this.held.delete(runId)) return
    const next = this.queue.shift()
    if (!next) return
    this.held.add(next.runId)
    next.come()
  }
  /** Resolves when the run has a place again; rejects with the signal's reason, and then it has none. */
  again(runId: string, signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(signal.reason as Error)
    if (this.take(runId)) return Promise.resolve()
    return new Promise((resolve, reject) => {
      const over = () => {
        signal.removeEventListener('abort', leave)
        this.queue = this.queue.filter((each) => each !== waiting)
      }
      const leave = () => {
        over()
        reject(signal.reason instanceof Error ? signal.reason : new Error('This turn is over'))
      }
      const come = () => {
        over()
        resolve()
      }
      const waiting: Waiting = { runId, signal, come, leave }
      signal.addEventListener('abort', leave, { once: true })
      this.queue.push(waiting)
    })
  }
}
