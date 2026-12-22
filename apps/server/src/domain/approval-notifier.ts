/** Wakes the bridge's long-polls when a decision for their producer is ready. */
export class ApprovalNotifier {
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly revisions = new Map<string, number>()
  private closed = false
  revision(producerId: string): number {
    return this.revisions.get(producerId) ?? 0
  }
  wake(producerId: string): void {
    this.revisions.set(producerId, this.revision(producerId) + 1)
    for (const listener of this.listeners.get(producerId) ?? []) listener()
  }
  wait(
    producerId: string,
    revision: number,
    milliseconds: number,
    signal: AbortSignal,
  ): Promise<void> {
    if (this.closed || signal.aborted || this.revision(producerId) !== revision)
      return Promise.resolve()
    return new Promise((resolve) => {
      const set = this.listeners.get(producerId) ?? new Set()
      this.listeners.set(producerId, set)
      const finish = () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        set.delete(finish)
        if (!set.size) this.listeners.delete(producerId)
        resolve()
      }
      const timer = setTimeout(finish, milliseconds)
      set.add(finish)
      signal.addEventListener('abort', finish, { once: true })
    })
  }
  close(): void {
    this.closed = true
    for (const set of this.listeners.values()) for (const finish of [...set]) finish()
  }
  /** After close, waits return at once: long-polls must stop instead of claiming in a loop. */
  get isClosed(): boolean {
    return this.closed
  }
}
