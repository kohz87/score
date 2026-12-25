import type { Approval, ApprovalList, ListAnswer } from '@score/contract'
import { clock } from '../../live/resolved.ts'

// What the card of a connector's calls decides without drawing (RT.R3-31).

/** What an answer on a card holds. The password goes with the answer and is kept nowhere. */
export type ListPress = ListAnswer & { password?: string }

/** The lines that were ticked when an answer didn't get through: the card comes back with exactly these. */
export const unsentTicks = new Map<string, readonly number[]>()

/** The name of an open place, as a person says it. */
export function placeName(open: string): string {
  const [, part, n] = /^(what|who|when)(?: (\d+))?$/.exec(open) ?? []
  if (!part) return open
  const name = { what: 'the name or subject', who: 'the sender', when: 'the date' }[part]!
  return n ? `${name} of number ${n}` : name
}

/** What the gate gives as its reason for every call of a connector. The card's own two sentences say it; any other stays. */
const SAID_ALREADY = new Set([
  'This tool of an outside server asks first.',
  'The connector itself asks before it goes on. What it says are its own words.',
])
export const otherReasons = (reasons: readonly string[]) =>
  reasons.filter((reason) => !SAID_ALREADY.has(reason))

/** Whose words these are, that it goes outside Score, and until when it waits (null: it doesn't): two sentences at most. */
export function listFacts(
  { asks, server, calls }: Pick<ApprovalList, 'asks' | 'server' | 'calls'>,
  expiresAt: string | null,
): string {
  const words =
    asks === 'server'
      ? `${server} asks this itself; the names, words and choices are its own. `
      : calls.some(({ names }) => names.length > 0)
        ? `The names are what ${server} told the agent. `
        : ''
  const until = expiresAt === null ? '' : `, and waits until ${clock(expiresAt)}`
  return `${words}This goes to ${server}, outside Score${until}.`
}

const ONLY_A_DAY = /^(\d{4})-(\d\d)-(\d\d)$/
/** As programs write a moment: ISO, or the head of a mail. Anything else stays as it was told. */
const MOMENT =
  /^(?:\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?|(?:[A-Z][a-z]{2}, )?\d{1,2} [A-Z][a-z]{2} \d{4} \d\d:\d\d(?::\d\d)?(?: (?:[+-]\d{4}|GMT|UTC))?(?: \([A-Z]{1,5}\))?)$/
/** The short form of a date, as the list of chats writes it; null: this isn't one for certain. */
export function shortDay(text: string, now = new Date()): string | null {
  const day = ONLY_A_DAY.exec(text)
  // A day has no hour: read as a moment it would be the day before, west of Greenwich.
  const at = day
    ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]))
    : MOMENT.test(text)
      ? new Date(text)
      : null
  if (!at || Number.isNaN(at.getTime())) return null
  if (day && at.getDate() !== Number(day[3])) return null
  return at.toLocaleDateString([], {
    ...{ month: 'short', day: 'numeric' },
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  })
}

/**
 * What a yes says of a card with a list, for a place that has drawn every call of it with `CallWords`: which ones it showed. The
 * server takes no yes without that where a call has names, so a place that doesn't draw them can't answer (decision 228).
 */
export const shownCalls = ({ list }: Pick<Approval, 'list'>): ListPress =>
  list ? { ticked: list.calls.flatMap((call) => (call.state === 'waiting' ? [call.n] : [])) } : {}

/** Whether the card needs more than one press on "Approve": then no list of requests may answer it in passing. */
export const needsItsCard = ({ list }: Pick<Approval, 'list'>): boolean =>
  list !== undefined && (list.asks === 'server' || list.calls.length > 1)

/** An allowed list goes on being told: how far it is, and why something wasn't done. */
export const tellsProgress = ({ list }: Pick<Approval, 'list'>): boolean =>
  list !== undefined &&
  (list.calls.length > 1 ||
    list.calls.some(({ state }) => ['refused', 'failed', 'unknown'].includes(state)))
