/**
 * Whose model call it is among the helpers of a job. Under a spending limit one of them calls at a time: each looks at what was
 * spent only when the call before it is paid, so together they pass the limit by one call at most. Without a limit nobody
 * waits. Who has the turn never waits for a place or for the person, so the others don't wait for ever.
 */
export class CallTurns {
  private readonly calling = new Map<string, Set<string>>()
  private waiting: (() => void)[] = []

  /** Resolves when the helper may look and call, or when the signal ended the wait. `limited` is asked each time anew. */
  async enter(
    jobId: string,
    helperId: string,
    limited: () => boolean,
    signal: AbortSignal,
  ): Promise<void> {
    // Who asks again makes no call now. Two that kept theirs would wait for each other once a limit is set.
    this.leave(jobId, helperId)
    while (!signal.aborted) {
      const others = this.calling.get(jobId) ?? new Set<string>()
      if (others.size === 0 || !limited()) {
        this.calling.set(jobId, others.add(helperId))
        return
      }
      await new Promise<void>((resolve) => {
        const go = () => {
          signal.removeEventListener('abort', go)
          resolve()
        }
        signal.addEventListener('abort', go, { once: true })
        this.waiting.push(go)
      })
    }
  }
  leave(jobId: string, helperId: string): void {
    const calling = this.calling.get(jobId)
    if (!calling?.delete(helperId)) return
    if (calling.size === 0) this.calling.delete(jobId)
    // All look again, in the order they came.
    for (const go of this.waiting.splice(0)) go()
  }
}
