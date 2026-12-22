/** How many Score turns run at once. A run has at most one place, so taking or giving one twice changes nothing. */
export class Places {
  private readonly held = new Set<string>()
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
  give(runId: string): void {
    this.held.delete(runId)
  }
}
