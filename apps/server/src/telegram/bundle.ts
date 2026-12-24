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
  // What was tried already is whole.
  next.tries === first.tries &&
  ((next.album !== null && next.album === last.album) ||
    (first.what.text !== '' &&
      commandOf(first.what.text) === null &&
      next.what.passedOn &&
      next.sentAt - last.sentAt <= RIGHT_AFTER_MS &&
      size + next.what.strangers.length <= STRANGERS_MAX))

const whole = (parts: InboxMessage[]): Bundle => {
  const texts = (of: 'text' | 'strangers') =>
    parts
      .map(({ what }) => what[of])
      .filter(Boolean)
      .join('\n\n')
  return {
    ...{ rows: parts, text: texts('text'), strangers: texts('strangers') },
    files: parts.flatMap(({ what }) => what.files),
    fromStrangers: parts.some(
      ({ what }) =>
        what.strangers !== '' || what.passedOn || what.files.some(({ photo }) => !photo),
    ),
    unread: parts.some(({ what }) => what.unread),
  }
}

/** The messages in these rows, each with all of its parts. */
export function bundlesOf(rows: readonly InboxMessage[]): Bundle[] {
  const all: InboxMessage[][] = []
  let size = 0
  for (const next of rows) {
    const parts = all.at(-1)
    if (parts && joins(parts[0]!, parts.at(-1)!, next, size)) {
      parts.push(next)
      size += next.what.strangers.length
    } else {
      all.push([next])
      size = next.what.strangers.length
    }
  }
  return all.map(whole)
}

/** The first message that can be dealt with; or until when to wait for more of the last one. */
export function nextBundle(
  rows: readonly InboxMessage[],
  now: number,
  /** Not now: the next one goes first. */
  skip: (bundle: Bundle) => boolean = () => false,
): Bundle | { until: number } | null {
  const bundles = bundlesOf(rows)
  for (const bundle of bundles) {
    const last = bundle.rows.at(-1)!
    const settled = last.arrivedAt + SETTLE_MS
    // A clock that was set back must not hold a message up.
    const fresh = settled > now && last.arrivedAt <= now
    if (commandOf(bundle.rows[0]!.what.text) === null && last === rows.at(-1) && fresh)
      return { until: settled }
    if (!skip(bundle)) return bundle
  }
  return null
}

export const tooMany = ({ files }: Bundle) => files.length > MAX_ATTACHMENTS
