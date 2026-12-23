import type { Readable, Writable, Duplex } from 'node:stream'

/** One connection of a desk's browser, with the one to the web that belongs to it. */
export class Link {
  /** One request per connection: set by the first, and a second one ends the link. */
  used = false
  host: string | null = null
  bytes = 0
  readonly client: Duplex
  readonly #ended = new AbortController()
  readonly #silence: NodeJS.Timeout
  readonly #mayMove: (bytes: number) => boolean
  readonly #gone: () => void
  #open = 0

  constructor(
    client: Duplex,
    deps: { silenceMs: number; mayMove: (bytes: number) => boolean; gone: () => void },
  ) {
    this.client = client
    this.#mayMove = deps.mayMove
    this.#gone = deps.gone
    this.#silence = setTimeout(() => this.end(), deps.silenceMs)
    this.hold(client)
  }

  get signal(): AbortSignal {
    return this.#ended.signal
  }

  /** The link is over when every socket it holds has closed. */
  hold(socket: Duplex): void {
    socket.on('error', () => {})
    // Its `close` may have been and gone, and would never be counted.
    if (socket.destroyed) return this.end()
    this.#open += 1
    socket.once('close', () => {
      this.#open -= 1
      if (this.#open > 0) return
      clearTimeout(this.#silence)
      this.#gone()
    })
  }

  /** Closes both sides, and whatever is still being connected. */
  end(): void {
    this.#ended.abort()
    this.client.destroy()
  }

  /** Counts what goes through. False: it was one byte too many for today, and the link has ended. */
  move(bytes: number): boolean {
    this.bytes += bytes
    this.#silence.refresh()
    if (this.#mayMove(bytes)) return true
    this.end()
    return false
  }

  /** Bytes one way. The reader waits for the writer, so nothing piles up here. */
  pass(from: Readable, to: Writable): void {
    from.on('data', (piece: Buffer) => {
      if (!this.move(piece.length) || to.write(piece)) return
      from.pause()
      to.once('drain', () => from.resume())
    })
    from.once('end', () => to.end())
  }

  /** Bytes both ways. What a side said before it closed in good order still arrives at the other. */
  join(far: Duplex): void {
    const follow = (closing: Duplex, other: Duplex) =>
      closing.once('close', () => {
        if (!closing.readableEnded || other.writableFinished) other.destroy()
        else other.once('finish', () => other.destroy())
      })
    follow(this.client, far)
    follow(far, this.client)
    this.pass(this.client, far)
    this.pass(far, this.client)
  }
}
