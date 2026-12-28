/** All the waiting for the person in one turn. After that it asks no more, so a forgotten turn ends. */
export const TURN_WAIT_MS = 4 * 3_600_000

/** What a question needs of the time of its turn. */
export interface AskClock {
  pause(): void
  resume(): void
  readonly waits: boolean
  readonly mayWait: number
  stop(): void
}

/** Long work: the clock never ends the turn, and all its waiting together has no limit. It only knows whether one waits. */
export class NoClock implements AskClock {
  private open = 0
  readonly mayWait = Infinity
  get waits(): boolean {
    return this.open > 0
  }
  pause(): void {
    this.open += 1
  }
  resume(): void {
    this.open -= 1
  }
  stop(): void {}
}

/** It counts in steps, so no long timer stands behind a turn (FV #3 holds that of every run). */
const STEP_MS = 60_000

/**
 * The time of a turn that may ask (RT.CC-11): it stands still while a question waits for the person. What started the
 * program holds a later limit (`hardMs`), which counts even when Score doesn't.
 */
export class TurnClock implements AskClock {
  private left: number
  private waitLeft: number
  private open = 0
  private since: number
  private timer: NodeJS.Timeout | null = null
  private over = false

  constructor(
    turnMs: number,
    private readonly onTime: () => void,
    waitMs: number = TURN_WAIT_MS,
    /** Only goes forward: the computer's clock may be set in the middle of a turn. */
    private readonly now: () => number = () => performance.now(),
  ) {
    this.left = turnMs
    this.waitLeft = waitMs
    this.since = now()
    this.run()
  }

  /** The latest end of such a turn, a minute more than its own time and all its waiting. */
  static hardMs(turnMs: number, waitMs: number = TURN_WAIT_MS): number {
    return turnMs + waitMs + 60_000
  }

  /** A question began to wait. */
  pause(): void {
    this.open += 1
    if (this.open > 1 || this.over) return
    this.left -= this.passed()
    if (this.timer) clearTimeout(this.timer)
  }

  /** One is over; time goes on once none waits. */
  resume(): void {
    this.open -= 1
    if (this.open > 0 || this.over) return
    this.waitLeft -= this.passed()
    this.run()
  }

  /** Whether a question waits now. */
  get waits(): boolean {
    return this.open > 0
  }

  /** How long a question may still wait in this turn. */
  get mayWait(): number {
    return Math.max(0, this.waitLeft - (this.open > 0 ? this.now() - this.since : 0))
  }

  stop(): void {
    this.over = true
    if (this.timer) clearTimeout(this.timer)
  }

  private passed(): number {
    const now = this.now()
    const passed = now - this.since
    this.since = now
    return passed
  }

  private run(): void {
    this.timer = setTimeout(
      () => {
        if (this.over) return
        this.left -= this.passed()
        if (this.left > 0) this.run()
        else this.onTime()
      },
      Math.min(STEP_MS, Math.max(1, Math.ceil(this.left))),
    )
    this.timer.unref()
  }
}
