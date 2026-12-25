import { kernelGroupExists } from '../proc.ts'

/** Places for searches, for the whole of Score: the others wait in the order they came. */
export class SearchPlaces {
  #taken = 0
  readonly #waiting: (() => void)[] = []
  /** Process groups nobody could end. Each keeps its place while it lives. */
  readonly #held = new Set<number>()

  constructor(
    private readonly limit: number,
    private readonly exists: typeof kernelGroupExists = kernelGroupExists,
  ) {}

  /** Resolves with a place, or rejects with the reason of the signal. */
  take(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason as Error)
      const go = () => {
        signal.removeEventListener('abort', gaveUp)
        resolve()
      }
      const gaveUp = () => {
        this.#waiting.splice(this.#waiting.indexOf(go), 1)
        reject(signal.reason as Error)
      }
      signal.addEventListener('abort', gaveUp, { once: true })
      this.#waiting.push(go)
      this.#look()
    })
  }

  /** `left`: the group of the program when it could not be ended. */
  free(left: number | null = null): void {
    this.#taken -= 1
    if (left !== null) this.#held.add(left)
    this.#look()
  }

  #look(): void {
    for (const group of this.#held) if (this.exists(group) === 'none') this.#held.delete(group)
    while (this.#waiting.length > 0 && this.#taken + this.#held.size < this.limit) {
      this.#taken += 1
      this.#waiting.shift()!()
    }
  }
}
