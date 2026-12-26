const HOUR = 60 * 60_000
/** One lost phone or one search robot isn't worth a line. */
const MANY = 50

/**
 * How often somebody without a known key came, in the last 24 hours (decision 232). Only a number for each hour: whatever they
 * send, no more than 24 numbers are held, and no address.
 */
export class Strangers {
  readonly #hours = new Map<number, number>()
  constructor(
    private readonly clock: () => number,
    /** At most once an hour, and only when they are many. */
    private readonly onMany: (count: number) => void = () => undefined,
  ) {}

  came(): void {
    const hour = Math.floor(this.clock() / HOUR)
    const count = (this.#hours.get(hour) ?? 0) + 1
    this.#hours.set(hour, count)
    for (const old of this.#hours.keys()) if (old <= hour - 24 || old > hour) this.#hours.delete(old) // prettier-ignore
    if (count === MANY) this.onMany(count)
  }
  /** Null: too few to tell. */
  get many(): number | null {
    const hour = Math.floor(this.clock() / HOUR)
    let all = 0
    for (const [at, count] of this.#hours) if (at > hour - 24 && at <= hour) all += count
    return all >= MANY ? all : null
  }
}
