import type { CodingRuntime } from '@score/contract'

interface Waiting {
  runId: string
  /** Its turn ends without running, so it needs no place. */
  gaveUp: () => boolean
  go: () => void
}

/**
 * How many turns of a program run at once, all its agents together (RT.CC-1). A turn keeps its place until it has ended; the
 * others wait in the order they came. Nothing here launches: `has` is what a launch asks.
 */
export class CodingPlaces {
  private readonly taken = new Map<CodingRuntime, Set<string>>()
  private readonly waiting = new Map<CodingRuntime, Waiting[]>()

  /** `limitOf`: null for a program that has no limit of its own. Read every time, so a changed setting counts at once. */
  constructor(private readonly limitOf: (runtime: CodingRuntime) => number | null) {}

  /** Runs `turn` once it has a place, or without one when it gave up meanwhile. */
  async hold(
    runtime: CodingRuntime,
    runId: string,
    gaveUp: () => boolean,
    turn: () => Promise<void>,
  ): Promise<void> {
    if (this.limitOf(runtime) === null) return turn()
    const line = this.waiting.get(runtime) ?? []
    this.waiting.set(runtime, line)
    await new Promise<void>((go) => {
      line.push({ runId, gaveUp, go })
      this.look()
    })
    try {
      await turn()
    } finally {
      this.taken.get(runtime)?.delete(runId)
      this.look()
    }
  }

  /** Whether the run may start its program as far as places go. */
  has(runtime: CodingRuntime, runId: string): boolean {
    return this.limitOf(runtime) === null || this.taken.get(runtime)?.has(runId) === true
  }

  isWaiting(runtime: CodingRuntime, runId: string): boolean {
    return this.waiting.get(runtime)?.some((one) => one.runId === runId) ?? false
  }

  /** Lets go on whoever can: after a turn ended, one was stopped, or the setting changed. */
  look(): void {
    for (const [runtime, line] of this.waiting) {
      const taken = this.taken.get(runtime) ?? new Set<string>()
      this.taken.set(runtime, taken)
      const stay: Waiting[] = []
      for (const one of line) {
        if (one.gaveUp()) one.go()
        else if (taken.size < (this.limitOf(runtime) ?? Infinity)) {
          taken.add(one.runId)
          one.go()
        } else stay.push(one)
      }
      line.splice(0, line.length, ...stay)
    }
  }
}
