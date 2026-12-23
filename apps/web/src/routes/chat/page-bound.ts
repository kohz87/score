import type { Message } from '@score/contract'
import type { MessagePageData } from './queries.ts'

/** A chat that holds more than this gives the oldest back once the reader is at its end. */
export const PAGE_TRIM = 200
/** What stays then. */
export const PAGE_KEEP = 100
/** The newest page never holds more: a reader far up keeps their place, and what comes in meanwhile waits on the server. */
export const PAGE_HOLD = 500

/** The place "just before this message", for `?before=`: a page cut in the browser goes on from there. */
export const beforeMessage = (id: string) => `id:${id}`

/** Where a message stands in its chat: by time, then id, both as plain text, as the server pages. */
export type Place = Pick<Message, 'createdAt' | 'id'>

export const placeOf = ({ createdAt, id }: Place): Place => ({ createdAt, id })

export const isSending = (message: Pick<Message, 'id'>) => message.id.startsWith('pending-')

export const isNewer = (a: Place, b: Place) =>
  a.createdAt === b.createdAt ? a.id > b.id : a.createdAt > b.createdAt

/** The newest, or with `oldest` the oldest, message that the server has too. */
export function edgeOf(items: readonly Message[], oldest = false): Message | undefined {
  let edge: Message | undefined
  for (const item of items)
    if (!isSending(item) && (!edge || isNewer(item, edge) !== oldest)) edge = item
  return edge
}

/**
 * The page with its newest `keep` messages. All that leaves is older than the new cursor, so "Load earlier" brings it
 * back; a message still being sent has no place on the server yet and always stays.
 */
export function trimPage(data: MessagePageData, keep: number): MessagePageData {
  const sent = data.items.filter((message) => !isSending(message))
  if (sent.length <= keep) return data
  const kept = sent.sort((a, b) => (isNewer(a, b) ? -1 : 1)).slice(0, keep)
  const oldest = kept.at(-1)
  if (!oldest) return data
  const ids = new Set(kept.map((message) => message.id))
  return {
    ...data,
    items: data.items.filter((message) => ids.has(message.id) || isSending(message)),
    nextCursor: beforeMessage(oldest.id),
    start: placeOf(oldest),
  }
}

/**
 * The page with a message that just came in, or, when it is full, with the word that newer ones wait on the server. One
 * that belongs between those it holds is taken even then: what is on the screen has no holes.
 */
export function withNewest(
  data: MessagePageData,
  message: Message,
  sending?: Message,
): MessagePageData {
  const known = sending !== undefined || data.items.some((item) => item.id === message.id)
  if (!known) {
    const last = data.later ?? (data.items.length >= PAGE_HOLD ? edgeOf(data.items) : undefined)
    if (last && isNewer(message, last)) return data.later ? data : { ...data, later: placeOf(last) }
  }
  const mine = known && message.author.kind === 'you'
  return {
    ...data,
    // Your own message, sent while newer ones wait: the chat has to go to its end.
    ...(mine && data.later && isNewer(message, data.later) ? { sentLater: true } : {}),
    items: [message, ...data.items.filter((item) => item.id !== message.id && item !== sending)],
  }
}
