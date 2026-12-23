import { APP_STATE_MAX_BYTES, AppMessageInSchema, type AppMessageIn } from '@score/contract'

// What an app may say, and how often (RT.U3-4; contract section 29). Pure: the clock is handed in, and the budget goes in and
// comes out. Everything here comes from a page that nobody trusts.

/** So many messages in so long a time. */
export const MESSAGES_MAX = 20
export const MESSAGES_WITHIN_MS = 10_000
export const SAVE_EVERY_MS = 2_000
export const QUESTIONS_WAITING_MAX = 10
/** So many that Score doesn't know, and the app is stopped. */
export const BAD_MAX = 200
/** So many of any kind within `MESSAGES_WITHIN_MS`, and the app is stopped: reading them is work for Score's own page. */
export const FLOOD_MAX = 1_000
/** The state may have 64 KB; the rest is for the words around it. */
const MESSAGE_MAX = APP_STATE_MAX_BYTES + 1024

/** What an app can make Score do, on that app alone. */
export type Act = Exclude<AppMessageIn, { type: 'pong' }>
export type StoppedFor = 'unknown' | 'flood'
export type Found =
  | { is: 'act'; act: Act }
  /** The answer to the ping that is out. */
  | { is: 'alive' }
  /** A question over the limit. */
  | { is: 'refused'; id: string }
  | { is: 'dropped' }
  | { is: 'stopped'; for: StoppedFor }

export interface Budget {
  /** When the messages that count against the limit came, at most `MESSAGES_MAX` of them. */
  readonly times: readonly number[]
  readonly bad: number
  /** All messages since `from`. */
  readonly flood: { readonly from: number; readonly count: number }
  /** The number of the ping that is out. */
  readonly ping: number | null
}
export const freshBudget = (now: number): Budget => ({
  times: [],
  bad: 0,
  flood: { from: now, count: 0 },
  ping: null,
})

/**
 * Whether the message is made of plain values and small enough to be read. It counts at most what the JSON of it would have,
 * and ends as soon as that is too much: a loop, or a list of four billion holes, is tiny to send and endless to write out.
 */
function isSmallAndPlain(raw: unknown): boolean {
  let left = MESSAGE_MAX
  const open: unknown[] = [raw]
  while (open.length > 0) {
    const value = open.pop()
    left -= typeof value === 'string' ? value.length + 2 : 1
    if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint')
      return false
    if (typeof value === 'object' && value !== null) {
      const kind = Object.prototype.toString.call(value)
      if (kind === '[object Array]') {
        const { length } = value as unknown[]
        left -= length
        if (left < 0) return false
        for (let at = 0; at < length; at++) open.push((value as unknown[])[at])
      } else if (kind === '[object Object]') {
        for (const [key, one] of Object.entries(value)) {
          left -= key.length + 3
          if (left < 0) return false
          open.push(one)
        }
        // A date becomes its text in JSON. A buffer, a port, a map or a file has no place here.
      } else if (kind !== '[object Date]') return false
    }
    if (left < 0) return false
  }
  return true
}

function read(raw: unknown): AppMessageIn | null {
  try {
    if (!isSmallAndPlain(raw)) return null
    return AppMessageInSchema.safeParse(raw).data ?? null
  } catch {
    return null
  }
}

/** `raw` is what came, or undefined for what can't be read or brought a port with it. */
export function checkMessage(
  raw: unknown,
  before: Budget,
  now: number,
): { budget: Budget; found: Found } {
  const anew = now - before.flood.from >= MESSAGES_WITHIN_MS
  const flood = anew ? { from: now, count: 1 } : { ...before.flood, count: before.flood.count + 1 }
  const budget = { ...before, flood }
  if (flood.count > FLOOD_MAX) return { budget, found: { is: 'stopped', for: 'flood' } }

  const message = read(raw)
  if (message?.type === 'pong' && message.n === before.ping)
    return { budget: { ...budget, ping: null }, found: { is: 'alive' } }
  if (message === null || message.type === 'pong') {
    const bad = before.bad + 1
    return {
      budget: { ...budget, bad },
      found: bad >= BAD_MAX ? { is: 'stopped', for: 'unknown' } : { is: 'dropped' },
    }
  }

  const times = before.times.filter((at) => now - at < MESSAGES_WITHIN_MS)
  const room = times.length < MESSAGES_MAX
  const counted = { ...budget, times: room ? [...times, now] : times }
  // A state is never refused: only the last one is kept, and it is written once in two seconds however many there are.
  // Dropping it would lose, without a word, what the person did last.
  if (room || message.type === 'save')
    return { budget: counted, found: { is: 'act', act: message } }
  return {
    budget: counted,
    found: message.type === 'ask' ? { is: 'refused', id: message.id } : { is: 'dropped' },
  }
}
