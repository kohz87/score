import type { Message } from '@score/contract'
import { edgeOf, isNewer, isSending, placeOf, type Place } from '../../routes/chat/page-bound.ts'
import type { MessagePageData } from '../../routes/chat/queries.ts'

/** Messages that aren't there, between two that are. */
export type Gap = {
  /** Where to read on: the messages before this. */
  cursor: string
  /** The page that comes after the missing ones in the chain: what is read goes before it. */
  index: number
  /** The first message after them stands here or later. */
  above: Place
  /** What is missing is being read. */
  loading: boolean
}

export type ChatRun = {
  /** Each message once, oldest first. Between two of them nothing is missing, except where a gap stands. */
  items: Message[]
  /** Oldest first. */
  gaps: Gap[]
  /** Where "Load earlier" goes on; null at the chat's beginning. */
  cursor: string | null
}

const byPlace = (a: Message, b: Message) => (a.id === b.id ? 0 : isNewer(a, b) ? 1 : -1)

/** The pages as one conversation: each message once (the later page wins), oldest first. */
export function mergePages(
  pages: readonly ({ data?: Pick<MessagePageData, 'items'> | undefined } | undefined)[],
): Message[] {
  const byId = new Map<string, Message>()
  for (const page of pages)
    for (const message of page?.data?.items ?? []) byId.set(message.id, message)
  return [...byId.values()].sort(byPlace)
}

/** A page reaches from `from` (null: the chat's beginning) up to `to` (null: its end). */
type Stretch = { from: Place | null; to: Place | null }

const startOf = (data: MessagePageData): Place | null => {
  if (data.nextCursor === null) return null
  const oldest = data.start ?? edgeOf(data.items, true)
  return oldest ? placeOf(oldest) : null
}

/**
 * RT.U1-33: the chat as its pages have it. `chain`: the newest page, then each page before it, named by the cursor it was
 * read with; a page without data is on its way. The pages are read again one by one after a lost connection, so they need
 * not meet any more: whether they do is worked out from what they hold, each time.
 */
export function chatRun(
  chain: readonly { ref: string | null; data: MessagePageData | undefined }[],
): ChatRun {
  const stretches: Stretch[] = []
  const gaps: Gap[] = []
  let at: Stretch | undefined
  let cursor: string | null = null
  let waiting = false
  chain.forEach(({ ref, data }, index) => {
    if (!data) {
      waiting = true
      return
    }
    const from = startOf(data)
    const top = edgeOf(data.items)
    if (!at) {
      at = { from, to: null }
      stretches.push(at)
      cursor = data.nextCursor
    } else if (at.from) {
      const meets =
        (ref === cursor && !data.later) ||
        (top && !isNewer(at.from, top)) ||
        (from && !isNewer(at.from, from))
      if (!meets) {
        // An empty page says nothing of where it stands: the next one shows what is missing.
        if (!top) return
        gaps.unshift({ cursor: cursor!, index, above: at.from, loading: waiting })
        at = { from, to: placeOf(top) }
        stretches.push(at)
        cursor = data.nextCursor
      } else if (!from || isNewer(at.from, from)) {
        at.from = from
        cursor = data.nextCursor
      }
    }
    waiting = false
  })
  const isIn = (message: Message) =>
    isSending(message) ||
    stretches.some(
      ({ from, to }) => !(from && isNewer(from, message)) && !(to && isNewer(message, to)),
    )
  // One that came back from a deleted topic can belong where nothing is loaded: it is read with its own page.
  return { items: mergePages(chain).filter(isIn), gaps, cursor }
}
