import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { registerKnownSecret } from '../redact.ts'
import { HttpError } from '../errors.ts'
import { readCookie, SESSION_COOKIE, SESSION_MAX_AGE } from './cookies.ts'
import { doorKey, doorSession, hostOf, isDoorKey } from './door-passage.ts'
import { InMemorySessionStore, type SessionStore } from './session-store.ts'

export const PAIRING_TTL_MS = 15 * 60 * 1000
const SessionIdSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000
export const SESSION_ABSOLUTE_MS = SESSION_MAX_AGE * 1000

type Attempt = { count: number; until: number; window: number }

function hashSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest()
}

/** What the list of paired browsers shows: who asked, and for the network door also at which of its addresses. */
function seenAt(peer: string, door: string | undefined): string {
  return (door === undefined ? peer : `${peer} via ${hostOf(door)}`).slice(0, 100)
}

export class PairingService {
  /** One unused link for each address: '' is Score's own, the others are addresses of the network door. */
  readonly #tokens = new Map<string, { hash: Buffer; expiresAt: number; by?: string | undefined }>()
  readonly #attempts = new Map<string, Attempt>()
  #global: Attempt = { count: 0, until: 0, window: 0 }
  readonly #streams = new Map<string, Set<() => void>>()
  readonly #timers = new Map<string, NodeJS.Timeout>()
  /** When each session's cookie lifetime was last re-sent (in memory: a restart just re-sends once). */
  readonly #cookieSentAt = new Map<string, number>()
  readonly #freshAuthAt = new Map<string, number>()
  /** 3.14.2: Settings › Remote access and security is unlocked for this session until then (in memory, sliding). */
  readonly #unlockedUntil = new Map<string, number>()
  readonly #revoked = new Map<string, Set<() => void>>()

  constructor(
    private readonly sessions: SessionStore = new InMemorySessionStore(),
    private readonly clock: () => number = Date.now,
    readonly remote = false,
  ) {}

  /**
   * `door`, here and below: the address of the network door this is about. Without one it is Score's own port. `by` is the session
   * that asked for the link: the link ends with it, so a browser that was removed can't come back by one it made before.
   */
  createToken(door = '', by?: string): string {
    const token = randomBytes(32).toString('base64url')
    registerKnownSecret(token)
    this.#tokens.set(door, {
      ...{ hash: hashSecret(token), expiresAt: this.clock() + PAIRING_TTL_MS, by },
    })
    return token
  }

  pair(token: string, peer = '', label = 'Browser', door?: string): string {
    const wanted = this.#tokens.get(door ?? '')
    const matches = timingSafeEqual(hashSecret(token), wanted?.hash ?? Buffer.alloc(32))
    if (!wanted || this.clock() >= wanted.expiresAt || !matches) {
      // Only wrong ones count, and the right one is taken however many there were: 256 bits need no lock, and with one
      // somebody who guesses would keep everybody else from pairing.
      this.countFailure(peer, door)
      throw new HttpError(
        401,
        'pairing_failed',
        'This pairing link is invalid or has expired. Get a new one in the server terminal.',
      )
    }
    this.#tokens.delete(door ?? '')
    return this.createSession(peer, label, door)
  }

  /** One sign-in that failed. Refuses in other words when there were too many (remote mode and the network door). */
  countFailure(peer: string, door?: string): void {
    if (this.remote || door !== undefined) this.limitAttempts(peer)
  }

  /** Whether the rules of remote mode count for this session: how long it lasts, and that it is listed. */
  private strict(hash: string): boolean {
    return this.remote || isDoorKey(hash)
  }

  /**
   * A new paired-browser session with the same cookie id, limits and expiry as a pairing link. Callers have already
   * proven who is asking (a pairing token, a passkey assertion).
   */
  createSession(peer = '', label = 'Browser', door?: string): string {
    const id = randomBytes(32).toString('base64url')
    const hash = door === undefined ? hashSecret(id).toString('hex') : doorKey(door, id)
    if (this.strict(hash)) {
      this.sessions.createRemote({
        hash,
        id: randomUUID(),
        label: label.slice(0, 200),
        address: seenAt(peer, door),
        createdAt: this.clock(),
        lastSeenAt: this.clock(),
        expiresAt: this.clock() + SESSION_ABSOLUTE_MS,
      })
    } else this.sessions.create(hash, this.clock() + SESSION_MAX_AGE * 1000)
    return id
  }

  isPaired(cookie: string | undefined): boolean {
    const hash = this.sessionHash(cookie)
    return hash !== undefined && this.isHashPaired(hash)
  }

  /** `isPaired` for a session already named by its hash (sessionKey in http/session.ts); long-lived holders re-check it. */
  isHashPaired(hash: string): boolean {
    if (!this.strict(hash)) return this.sessions.has(hash, this.clock())
    const session = this.sessions.getRemote(hash)
    if (session && this.clock() < Math.min(session.expiresAt, session.lastSeenAt + SESSION_IDLE_MS))
      return true
    this.revokeHash(hash)
    return false
  }

  /** The session hash for a cookie that is paired right now (the terminal binds tickets and processes to it). */
  pairedSession(cookie: string | undefined): string | undefined {
    const hash = this.sessionHash(cookie)
    return hash !== undefined && this.isHashPaired(hash) ? hash : undefined
  }

  /**
   * Records that this session just proved the security password or a passkey (server side: a cookie alone can't set
   * it). In memory on purpose: a restart asks again, and it only ever gates short-lived tickets.
   */
  markFresh(cookie: string | undefined): void {
    const hash = this.pairedSession(cookie)
    if (hash !== undefined) this.#freshAuthAt.set(hash, this.clock())
  }

  /**
   * 3.14.2 (owner): unlocks Remote access and security for this paired session for `ttlMs` after a correct security
   * password. In memory on purpose, like the fresh check: a restart, a sign-out or a revoke locks it again.
   */
  unlock(cookie: string | undefined, ttlMs: number): number | undefined {
    const hash = this.pairedSession(cookie)
    if (hash === undefined) return undefined
    const now = this.clock()
    // Ended unlocks of sessions that expired without a revoke are dropped here (review: keep the map bounded).
    for (const [key, at] of this.#unlockedUntil) if (at <= now) this.#unlockedUntil.delete(key)
    const until = now + ttlMs
    this.#unlockedUntil.set(hash, until)
    return until
  }

  /** The server's time, for a countdown that must not trust the browser's clock. */
  now(): number {
    return this.clock()
  }

  /** When this session's unlock ends, or null when it is locked (an ended unlock is forgotten). */
  unlockedUntil(cookie: string | undefined): number | null {
    const hash = this.pairedSession(cookie)
    if (hash === undefined) return null
    const until = this.#unlockedUntil.get(hash)
    if (until === undefined) return null
    if (until <= this.clock()) {
      this.#unlockedUntil.delete(hash)
      return null
    }
    return until
  }

  /** True while unlocked, and then pushes the end out by `ttlMs` (each use keeps it open). */
  touchUnlock(cookie: string | undefined, ttlMs: number): boolean {
    if (this.unlockedUntil(cookie) === null) return false
    return this.unlock(cookie, ttlMs) !== undefined
  }

  lock(cookie: string | undefined): void {
    const hash = this.sessionHash(cookie)
    if (hash !== undefined) this.#unlockedUntil.delete(hash)
  }

  /**
   * True if this session proved the password or a passkey no more than `maxAgeMs` ago, and uses that proof up: one
   * second-factor check opens one terminal.
   */
  takeFresh(hash: string, maxAgeMs: number): boolean {
    const at = this.#freshAuthAt.get(hash)
    this.#freshAuthAt.delete(hash)
    return at !== undefined && this.clock() - at <= maxAgeMs
  }

  /** Calls `callback` once when this session is revoked or expires (revoke, sign out, terminate). */
  onRevoked(hash: string, callback: () => void): () => void {
    const listeners = this.#revoked.get(hash) ?? new Set<() => void>()
    listeners.add(callback)
    this.#revoked.set(hash, listeners)
    this.scheduleExpiry(hash)
    return () => {
      listeners.delete(callback)
      if (listeners.size) return
      this.#revoked.delete(hash)
      this.scheduleExpiry(hash)
    }
  }

  /** The token's expiry, for a link minted from a paired browser ("Pair another device"). */
  tokenExpiresAt(door = ''): number {
    return this.#tokens.get(door)?.expiresAt ?? 0
  }

  /** Gives one paired browser a fresh lifetime (Settings › Remote access › Renew). Not for browsers of this computer. */
  renewBrowser(id: string) {
    const session = this.sessions.listRemote().find((candidate) => candidate.id === id)
    if (
      !session ||
      !this.strict(session.hash) ||
      this.clock() >= Math.min(session.expiresAt, session.lastSeenAt + SESSION_IDLE_MS)
    )
      throw new HttpError(404, 'not_found', 'That paired browser is no longer listed.')
    this.sessions.renewRemote(session.hash, this.clock(), this.clock() + SESSION_ABSOLUTE_MS)
    // That browser's cookie still has its old Max-Age: re-send it on its next request.
    this.#cookieSentAt.delete(session.hash)
    this.scheduleExpiry(session.hash)
    return this.browsers(undefined).find((browser) => browser.id === id)!
  }

  /**
   * Seconds left on this browser's session when its cookie should be re-sent (at most hourly, or right after a
   * renewal), so the cookie never expires before the server-side session does. Undefined otherwise.
   */
  cookieRefresh(cookie: string | undefined): number | undefined {
    const hash = this.sessionHash(cookie)
    if (hash === undefined || !this.strict(hash)) return undefined
    const session = hash === undefined ? undefined : this.sessions.getRemote(hash)
    if (!hash || !session) return undefined
    const sent = this.#cookieSentAt.get(hash)
    if (sent !== undefined && this.clock() - sent < 60 * 60 * 1000) return undefined
    this.#cookieSentAt.set(hash, this.clock())
    return Math.max(0, Math.floor((session.expiresAt - this.clock()) / 1000))
  }

  touch(cookie: string | undefined, address: string, door?: string): void {
    const hash = this.sessionHash(cookie)
    if (hash === undefined || !this.strict(hash) || !this.isHashPaired(hash)) return
    this.sessions.touchRemote(hash, this.clock(), seenAt(address, door))
    this.scheduleExpiry(hash)
  }

  browsers(cookie: string | undefined) {
    const current = this.sessionHash(cookie)
    return this.sessions.listRemote().flatMap((session) => {
      if (this.clock() >= Math.min(session.expiresAt, session.lastSeenAt + SESSION_IDLE_MS)) {
        this.revokeHash(session.hash)
        return []
      }
      return [
        {
          id: session.id,
          label: session.label,
          address: session.address,
          createdAt: new Date(session.createdAt).toISOString(),
          lastSeenAt: new Date(session.lastSeenAt).toISOString(),
          expiresAt: new Date(
            Math.min(session.expiresAt, session.lastSeenAt + SESSION_IDLE_MS),
          ).toISOString(),
          current: session.hash === current,
        },
      ]
    })
  }

  /** Terminates every paired browser except the caller's; returns how many. */
  revokeOthers(cookie: string | undefined): number {
    const current = this.sessionHash(cookie)
    const others = this.sessions.listRemote().filter((session) => session.hash !== current)
    for (const session of others) this.revokeHash(session.hash)
    return others.length
  }

  revokeBrowser(id: string): void {
    const session = this.sessions.listRemote().find((session) => session.id === id)
    if (session) this.revokeHash(session.hash)
  }

  watch(cookie: string | undefined, close: () => void): () => void {
    const hash = this.sessionHash(cookie)
    if (!hash || !this.isPaired(cookie)) {
      close()
      return () => {}
    }
    const streams = this.#streams.get(hash) ?? new Set<() => void>()
    streams.add(close)
    this.#streams.set(hash, streams)
    this.scheduleExpiry(hash)
    return () => {
      streams.delete(close)
      if (!streams.size) {
        this.#streams.delete(hash)
        this.scheduleExpiry(hash)
      }
    }
  }

  close(): void {
    for (const timer of this.#timers.values()) clearTimeout(timer)
    for (const streams of this.#streams.values()) for (const close of streams) close()
    this.#streams.clear()
    this.#timers.clear()
  }

  revoke(cookie: string | undefined): void {
    const hash = this.sessionHash(cookie)
    if (hash !== undefined) this.revokeHash(hash)
  }

  private revokeHash(hash: string): void {
    this.#cookieSentAt.delete(hash)
    this.#freshAuthAt.delete(hash)
    this.#unlockedUntil.delete(hash)
    for (const [door, { by }] of this.#tokens) if (by === hash) this.#tokens.delete(door)
    const listeners = this.#revoked.get(hash)
    this.#revoked.delete(hash)
    if (listeners) for (const callback of listeners) callback()
    this.sessions.revokeRemote(hash)
    if (!this.strict(hash)) this.sessions.revoke(hash)
    clearTimeout(this.#timers.get(hash))
    this.#timers.delete(hash)
    const streams = this.#streams.get(hash)
    this.#streams.delete(hash)
    if (streams) for (const close of streams) close()
  }

  private scheduleExpiry(hash: string): void {
    clearTimeout(this.#timers.get(hash))
    this.#timers.delete(hash)
    // Without anybody who waits for its end, the next request finds out.
    if (!this.#streams.has(hash) && !this.#revoked.has(hash)) return
    const remaining = this.untilExpiry(hash)
    if (remaining <= 0) {
      this.revokeHash(hash)
      return
    }
    const timer = setTimeout(() => this.scheduleExpiry(hash), Math.min(remaining, 2_147_483_647))
    timer.unref()
    this.#timers.set(hash, timer)
  }

  /** Milliseconds a watched session may go on before it is looked at again; 0 or less when it has ended. */
  private untilExpiry(hash: string): number {
    // This computer's sessions have one far end and no last use, so an hourly look is enough.
    if (!this.strict(hash)) return this.sessions.has(hash, this.clock()) ? 60 * 60 * 1000 : 0
    const session = this.sessions.getRemote(hash)
    if (!session) return 0
    return Math.min(session.expiresAt, session.lastSeenAt + SESSION_IDLE_MS) - this.clock()
  }

  private limitAttempts(peer: string): void {
    const now = this.clock()
    for (const [key, value] of this.#attempts)
      if (now >= value.window + 60_000) this.#attempts.delete(key)
    if (now >= this.#global.window + 60_000) this.#global = { count: 0, until: 0, window: now }
    let attempt = this.#attempts.get(peer)
    if (!attempt) {
      if (this.#attempts.size >= 1024)
        throw new HttpError(
          429,
          'pairing_limited',
          'Too many pairing attempts. Wait a minute and try again.',
        )
      attempt = { count: 0, until: 0, window: now }
      this.#attempts.set(peer, attempt)
    }
    if (this.#global.count >= 60 || now < attempt.until)
      throw new HttpError(
        429,
        'pairing_limited',
        'Too many pairing attempts. Wait a minute and try again.',
      )
    this.#global.count++
    attempt.count++
    if (attempt.count >= 5)
      attempt.until = now + Math.min(60_000, 250 * 2 ** Math.min(attempt.count - 5, 8))
  }

  private sessionHash(cookie: string | undefined): string | undefined {
    const atDoor = doorSession(cookie)
    if (atDoor !== undefined) return atDoor
    const result = SessionIdSchema.safeParse(readCookie(cookie, SESSION_COOKIE))
    return result.success ? hashSecret(result.data).toString('hex') : undefined
  }
}
