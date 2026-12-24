import type { CodingRuntime } from '@score/contract'

interface Waiting {
  runId: string
  /** Its turn ends without running, so it needs no place. */
  gaveUp: () => boolean
  go: () => void
}

/**
 * How many turns of a program run at once, all its agents together (RT.CC-1). A turn keeps its place until it has ended; the
 * others wait in the order they came. While a turn waits for the person (RT.CC-11) its program only stands there: all but one
 * place may be held like that, and what waits beyond them gives its place to others. So once those are answered more turns than
 * places may work for a while, and nothing new starts until there are fewer; never are more than twice as many started.
 */
export class CodingPlaces {
  private readonly taken = new Map<CodingRuntime, Set<string>>()
  /** Those of them that wait for the person. */
  private readonly asking = new Set<string>()
  private readonly waiting = new Map<CodingRuntime, Waiting[]>()

  /** `limitOf`: null for a program that has no limit of its own. */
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
      this.asking.delete(runId)
      this.look()
    }
  }

  isWaiting(runtime: CodingRuntime, runId: string): boolean {
    return this.waiting.get(runtime)?.some((one) => one.runId === runId) ?? false
  }

  /** The turn began or ended to wait for the person. */
  asks(runtime: CodingRuntime, runId: string, waits: boolean): void {
    if (waits && this.taken.get(runtime)?.has(runId)) this.asking.add(runId)
    else this.asking.delete(runId)
    this.look()
  }

  private hasRoom(runtime: CodingRuntime, taken: ReadonlySet<string>): boolean {
    const limit = this.limitOf(runtime) ?? Infinity
    const asking = [...taken].filter((runId) => this.asking.has(runId)).length
    const held = taken.size - asking + Math.min(asking, limit - 1)
    return held < limit && taken.size < 2 * limit
  }

  /** Lets go on whoever can: after a turn ended or one was stopped. */
  look(): void {
    for (const [runtime, line] of this.waiting) {
      const taken = this.taken.get(runtime) ?? new Set<string>()
      this.taken.set(runtime, taken)
      const stay: Waiting[] = []
      for (const one of line) {
        if (one.gaveUp()) one.go()
        else if (this.hasRoom(runtime, taken)) {
          taken.add(one.runId)
          one.go()
        } else stay.push(one)
      }
      line.splice(0, line.length, ...stay)
    }
  }
}
