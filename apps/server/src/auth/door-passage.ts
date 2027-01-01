import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { DOOR_COOKIE, readCookie } from './cookies.ts'

// Which door a request came through (decision 280). The listener of the network door says it, before any code of a route runs;
// nothing in a request can: no address, no Host and no forwarded header is asked. Without a passage it came to Score's own port.

const SESSION_ID = /^[A-Za-z0-9_-]{43}$/
/** Begins the key of every browser paired at the door, so that its rules are known by the key alone. */
const MARK = 'd00d00d00d00d00d'
/** What a browser of the door has in place of its cookie inside Score. Made at each start, so nobody outside can send it. */
const INSIDE = `door_${randomBytes(16).toString('hex')}`

export interface Passage {
  /** The one address of this door, e.g. https://192.168.1.20:8798 */
  origin: string
  /** What the browser sent as its session, for renewing its cookie. Worth nothing until the pairing service knows it. */
  sessionId: string | undefined
}

const passages = new WeakMap<object, Passage>()

/** The key a session of the door is stored under. The address is in it, so a cookie counts only where it was given. */
export function doorKey(origin: string, sessionId: string): string {
  const hash = createHash('sha256').update(`door\0${origin}\0${sessionId}`).digest('hex')
  return `${MARK}${hash.slice(0, 64 - MARK.length)}`
}
export const isDoorKey = (key: string): boolean => key.startsWith(MARK)

/** Called by the door's listener alone. From here on no other cookie of this request is seen by anybody. */
export function enterThroughDoor(raw: IncomingMessage, origin: string): void {
  const cookie = readCookie(raw.headers.cookie, DOOR_COOKIE)
  const sessionId = cookie !== undefined && SESSION_ID.test(cookie) ? cookie : undefined
  if (sessionId === undefined) delete raw.headers.cookie
  else raw.headers.cookie = `${INSIDE}=${doorKey(origin, sessionId)}`
  passages.set(raw, { origin, sessionId })
}

export function passageOf(request: { raw: object }): Passage | null {
  return passages.get(request.raw) ?? null
}

/** The stored key of a browser of the door, or undefined for every cookie that came from outside. */
export function doorSession(cookie: string | undefined): string | undefined {
  return readCookie(cookie, INSIDE)
}

export const hostOf = (origin: string): string => new URL(origin).host
