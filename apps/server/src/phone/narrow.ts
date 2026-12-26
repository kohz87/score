import type { Socket } from 'node:net'
import { Duplex } from 'node:stream'

// What a connection may send before its handshake is done (decision 232). OpenSSL checks every signature of the certificates it is
// handed before Score may say who that is, and one of them can cost milliseconds. So the bytes are counted on their way to it.

/** A phone's first message: up to 1,800 bytes when it brings a key against quantum computers, 250 to 550 otherwise. */
export const HELLO_MAX = 4096
/**
 * Everything from Score's answer to it until the handshake is done: one certificate and about 200 bytes more. The one that Android's
 * Keystore makes for a P-256 key signs itself and has 300 to 500 bytes; 1 KB is promised in docs/APP-API.md, and this leaves room for 1,700.
 */
export const REST_MAX = 2048

/**
 * What came beyond that waits in the socket's own buffer, and while something is there nothing more is read from the network: at most
 * one read, which is 64 KB. The gate lets 32 connections shake hands at once, so all strangers together hold 2 MB at the most.
 */
export const ONE_READ = { highWaterMark: 1 }

/** Of all connections together one piece in each round of the event loop, so that many at once can't add up to one long halt. */
const waiting = new Set<() => void>()
let isTurning = false
function inTurn(work: () => void): void {
  waiting.add(work)
  if (isTurning) return
  isTurning = true
  setImmediate(turn)
}
function turn(): void {
  // Asked for before the work is done: an error in it holds up nobody else.
  if (waiting.size > 1) setImmediate(turn)
  else isTurning = false
  for (const work of waiting) {
    waiting.delete(work)
    return work()
  }
}

/** Between a socket of a server with `ONE_READ` and TLS. `widen` ends the counting. */
export class Narrow extends Duplex {
  #left: number
  #isWide = false
  /** What the last `push` said; asked for again by `_read`. */
  #hasRoom = true
  constructor(
    private readonly raw: Socket,
    private readonly limits: Readonly<{ hello: number; rest: number }> = {
      hello: HELLO_MAX,
      rest: REST_MAX,
    },
  ) {
    super()
    this.#left = limits.hello
    this.on('error', () => undefined)
    raw.on('readable', () => (this.#isWide ? this.#pass() : inTurn(this.#count)))
    raw.on('end', () => this.push(null))
    raw.on('close', () => this.destroy())
  }
  /** The handshake is done and the key is one that may come in. Called while TLS reads the piece that brought the end. */
  widen(): void {
    this.#isWide = true
  }
  #count = (): void => {
    const part = this.raw.read() as Buffer | null
    if (part === null || this.destroyed) return
    const now = part.subarray(0, this.#left)
    // Before the push: what Score answers to it changes how much may follow.
    this.#left -= now.length
    // OpenSSL has read it when this returns, and `widen` was called if that was the end of the handshake.
    if (now.length > 0) this.push(now)
    const rest = part.subarray(now.length)
    // The first request may come in one piece with the end of the handshake. Anything else is too much.
    if (!this.#isWide) return void (rest.length > 0 && this.destroy())
    this.#hasRoom = rest.length === 0 || this.push(rest)
    this.#pass()
  }
  #pass(): void {
    while (this.#hasRoom) {
      const part = this.raw.read() as Buffer | null
      if (part === null) return
      this.#hasRoom = this.push(part)
    }
  }
  override _read(): void {
    this.#hasRoom = true
    if (this.#isWide) this.#pass()
  }
  override _write(part: Buffer, _encoding: string, done: (error?: Error | null) => void): void {
    // Score speaks for the first time when it has read the first message.
    this.#left = Math.min(this.#left, this.limits.rest)
    this.raw.write(part, done)
  }
  override _final(done: () => void): void {
    this.raw.end(done)
  }
  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    waiting.delete(this.#count)
    this.raw.destroy()
    done(error)
  }
}
