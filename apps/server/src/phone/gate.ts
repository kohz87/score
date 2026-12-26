// Who may begin a TLS handshake (decision 232). Asked for each connection before a byte of it is read, for a handshake costs this
// computer about a thousand times what a refusal does. It knows numbers and a clock, no sockets.

export interface GateLimits {
  /** Handshakes that are under way: in all, for one address, and for one from which a linked phone came. */
  readonly under: number
  readonly underEach: number
  readonly underKnown: number
  /** Kept free for addresses from which a linked phone came. */
  readonly reserved: number
  /** So many at once, and so many again in each second. */
  readonly burst: number
  readonly perSecond: number
  readonly burstEach: number
  readonly perMinuteEach: number
  readonly burstKnown: number
  readonly perMinuteKnown: number
  /** Addresses that are remembered. */
  readonly addresses: number
  /** How long an address counts as one of a linked phone, and how many of each phone do. */
  readonly knownMs: number
  readonly knownEach: number
}
export const DOOR_LIMITS: GateLimits = {
  ...{ under: 32, underEach: 4, underKnown: 12, reserved: 12 },
  ...{ burst: 40, perSecond: 10, burstEach: 10, perMinuteEach: 20 },
  ...{ burstKnown: 60, perMinuteKnown: 120 },
  ...{ addresses: 1024, knownMs: 24 * 60 * 60_000, knownEach: 3 },
}

interface Bucket {
  left: number
  at: number
}
function take(bucket: Bucket, now: number, burst: number, perMs: number): boolean {
  // A clock that was put back gives nothing.
  bucket.left = Math.min(burst, bucket.left + Math.max(0, now - bucket.at) * perMs)
  bucket.at = now
  if (bucket.left < 1) return false
  bucket.left -= 1
  return true
}
interface Seen extends Bucket {
  under: number
  knownUntil: number
}
/** A handshake that is under way. */
export interface Ticket {
  readonly address: string
  /** Ends it, because another one needs its place. */
  readonly end: () => void
}

export class Gate {
  readonly #seen = new Map<string, Seen>()
  /** Of each linked phone the addresses it came from last, the newest at the end. */
  readonly #places = new Map<string, readonly string[]>()
  /** The oldest first. */
  readonly #under = new Set<Ticket>()
  readonly #all: Bucket
  constructor(
    private readonly limits: GateLimits,
    private readonly clock: () => number,
  ) {
    this.#all = { left: limits.burst, at: clock() }
  }

  /**
   * Null: refused. Otherwise it may shake hands, and `done` has to be called however that ends. When no place is free the oldest
   * handshake of a stranger ends: whoever only holds a place holds it for a moment, and a phone at a new address needs a second.
   */
  admit(address: string, end: () => void): Ticket | null {
    const now = this.clock()
    const { limits } = this
    const seen = this.#seen.get(address)
    const known = this.#isKnown(address, now)
    if (seen) {
      if (seen.under >= (known ? limits.underKnown : limits.underEach)) return null
      const [burst, perMinute] = known
        ? [limits.burstKnown, limits.perMinuteKnown]
        : [limits.burstEach, limits.perMinuteEach]
      // Its own share first: one address can't use up everybody's.
      if (!take(seen, now, burst, perMinute / 60_000)) return null
    }
    // Never one of an address from which a linked phone came. Looked for before the common share is touched.
    const isFull = this.#under.size >= limits.under - (known ? 0 : limits.reserved)
    const oldest = isFull ? [...this.#under].find((one) => !this.#isKnown(one.address, now)) : null
    if (oldest === undefined) return null
    // A flood from many addresses takes the common share, and a linked phone doesn't need it.
    if (!known && !take(this.#all, now, limits.burst, limits.perSecond / 1000)) return null
    const entry = seen ?? this.#remember(address, now)
    if (!entry) return null
    if (oldest) {
      this.done(oldest)
      oldest.end()
    }
    const ticket: Ticket = { address, end }
    entry.under += 1
    this.#under.add(ticket)
    return ticket
  }

  /** As often as one likes. */
  done(ticket: Ticket): void {
    if (this.#under.delete(ticket)) this.#seen.get(ticket.address)!.under -= 1
  }

  /** This linked phone came through with it. */
  known({ address }: Ticket, phoneId: string): void {
    const now = this.clock()
    const entry = this.#seen.get(address)
    if (!entry) return
    if (entry.knownUntil <= now) entry.left = this.limits.burstKnown
    entry.knownUntil = now + this.limits.knownMs
    const before = this.#places.get(phoneId) ?? []
    const places = [...before.filter((one) => one !== address), address].slice(-this.limits.knownEach) // prettier-ignore
    this.#places.set(phoneId, places)
    this.#release(before)
  }
  /** The person removed this phone: its addresses are those of strangers again, unless another phone is there. */
  forget(phoneId: string): void {
    const places = this.#places.get(phoneId) ?? []
    this.#places.delete(phoneId)
    this.#release(places)
  }

  /** For the tests: what it holds. */
  get size(): { addresses: number; under: number; known: number } {
    const now = this.clock()
    const known = [...this.#seen.keys()].filter((one) => this.#isKnown(one, now)).length
    return { addresses: this.#seen.size, under: this.#under.size, known }
  }

  #isKnown = (address: string, now: number) => (this.#seen.get(address)?.knownUntil ?? 0) > now
  #release(addresses: readonly string[]): void {
    const kept = new Set([...this.#places.values()].flat())
    for (const address of addresses) {
      const entry = this.#seen.get(address)
      if (entry && !kept.has(address)) entry.knownUntil = 0
    }
  }
  #remember(address: string, now: number): Seen | null {
    if (this.#seen.size >= this.limits.addresses) {
      // The one that has been there longest and holds nothing. Never one of a linked phone.
      const idle = [...this.#seen].find(([, one]) => one.under === 0 && one.knownUntil <= now)
      if (!idle) return null
      this.#seen.delete(idle[0])
    }
    const entry = { left: this.limits.burstEach - 1, at: now, under: 0, knownUntil: 0 }
    this.#seen.set(address, entry)
    return entry
  }
}
