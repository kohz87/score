import { MAX_ATTACHMENTS } from '../media/store.ts'
import { commandOf } from './commands.ts'
import type { InboxMessage } from './store.ts'

// Which messages there are one message here (RT.U5-2, 6 and 7): an album, and what the person passes on right after their own
// words. Telegram sends each part by itself and doesn't say how many there are, so a moment is waited for the next one.

const SETTLE_MS = 1200
/** Telegram's clock counts whole seconds. */
const RIGHT_AFTER_MS = 2000
/** More than this passed on at once is no question with a quote any more. */
const STRANGERS_MAX = 8000

export interface Bundle {
  rows: InboxMessage[]
  /** The person's own words. */
  text: string
  /** What others said. */
  strangers: string
  files: InboxMessage['what']['files']
  /** Any part of it that others wrote, a document too: nobody knows who wrote what is in one. */
  fromStrangers: boolean
  unread: boolean
}

const joins = (first: InboxMessage, last: InboxMessage, next: InboxMessage, size: number) =>
  next.state === first.state &&
  ((next.album !== null && next.album === last.album) ||
    (first.what.text !== '' &&
      commandOf(first.what.text) === null &&
      next.what.passedOn &&
      next.sentAt - last.sentAt <= RIGHT_AFTER_MS &&
      size + next.what.strangers.length <= STRANGERS_MAX))

/** The first message that waits, with all of its parts; or until when to wait for more of it. */
export function nextBundle(
  rows: readonly InboxMessage[],
  now: number,
): Bundle | { until: number } | null {
  const waiting = rows.filter(({ state }) => state !== 'asks')
  const [first] = waiting
  if (!first) return null
  if (first.nextAt > now) return { until: first.nextAt }
  const parts = [first]
  let size = first.what.strangers.length
  for (const next of waiting.slice(1)) {
    if (!joins(first, parts.at(-1)!, next, size)) break
    size += next.what.strangers.length
    parts.push(next)
  }
  const last = parts.at(-1)!
  const settled = last.arrivedAt + SETTLE_MS
  // A clock that was set back must not hold a message up.
  const fresh = settled > now && last.arrivedAt <= now
  if (commandOf(first.what.text) === null && last === waiting.at(-1) && fresh)
    return { until: settled }
  const texts = (of: 'text' | 'strangers') =>
    parts
      .map(({ what }) => what[of])
      .filter(Boolean)
      .join('\n\n')
  const files = parts.flatMap(({ what }) => what.files)
  return {
    ...{ rows: parts, text: texts('text'), strangers: texts('strangers') },
    files,
    fromStrangers: parts.some(
      ({ what }) =>
        what.strangers !== '' || what.passedOn || what.files.some(({ photo }) => !photo),
    ),
    unread: parts.some(({ what }) => what.unread),
  }
}

export const tooMany = ({ files }: Bundle) => files.length > MAX_ATTACHMENTS
