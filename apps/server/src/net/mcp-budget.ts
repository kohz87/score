import { McpError } from './mcp-errors.ts'

/** The time one call may take. It stands still while a person is asked, and only then. */
export class Budget {
  readonly #late = new AbortController()
  /** Aborted with a `McpError` once the time is over. */
  readonly signal = this.#late.signal
  #left: number
  #since: number | null = null
  #timer: NodeJS.Timeout | undefined
  #holds = 0

  constructor(ms: number) {
    this.#left = ms
    this.#go()
  }
  #go(): void {
    this.#since = performance.now()
    this.#timer = setTimeout(() => this.#late.abort(new McpError('timeout')), this.left())
  }
  left(): number {
    return this.#left - (this.#since === null ? 0 : performance.now() - this.#since)
  }
  /** The time stands still until the answer to `asked` is there. */
  async during<T>(asked: () => Promise<T>): Promise<T> {
    if (this.#holds++ === 0) this.stop()
    try {
      return await asked()
    } finally {
      if (--this.#holds === 0 && !this.#ended) this.#go()
    }
  }
  #ended = false
  end(): void {
    this.#ended = true
    this.stop()
  }
  private stop(): void {
    this.#left = this.left()
    this.#since = null
    clearTimeout(this.#timer)
  }
}
