import { MessagePageSchema, type Message, type StreamEvent } from '@score/contract'
import { ApiError, apiFetch } from '../../data/api.ts'
import { defineStreamQuery, type StreamSnapshot } from '../../data/resync.ts'
import { edgeOf, placeOf } from '../../routes/chat/page-bound.ts'
import { reduceMessages, type MessagePageData } from '../../routes/chat/queries.ts'
import { keptPlace, type KeptPlace } from './kept-place.ts'

const TYPES: StreamEvent['type'][] = [
  'message.created',
  'message.delta',
  'message.completed',
  'message.deleted',
  'message.updated',
  'message.progressed',
  'typing',
  'lane.upserted',
  'job.deleted',
  'job.upserted',
]

/** `latest`: the page that takes the new messages. One without a job belongs to the room's default job. */
function reduceChat<T extends MessagePageData>(
  data: T,
  event: StreamEvent,
  roomId: string,
  latest: boolean,
  defaultJobId: string | null,
): T {
  if (event.type === 'job.deleted') {
    if (event.data.roomId !== roomId) return data
    return {
      ...data,
      items: data.items.filter((message) => message.jobId !== event.data.id),
      goneJobs: [...(data.goneJobs ?? []), event.data.id],
    }
  }
  // Undoing it brings the messages back without saying which they are.
  if (event.type === 'job.upserted')
    return data.goneJobs?.includes(event.data.id) ? { ...data, stale: true } : data
  const placed =
    event.type === 'message.created' && event.data.jobId == null && defaultJobId !== null
      ? { ...event, data: { ...event.data, jobId: defaultJobId } }
      : event
  return reduceMessages(data, placed, roomId, latest) as T
}

async function readChat(
  roomId: string,
  at: { before?: string; from?: string },
  signal: AbortSignal | undefined,
): Promise<StreamSnapshot<MessagePageData>> {
  const { asOfSeq, later, ...page } = MessagePageSchema.parse(
    await apiFetch(
      `rooms/${encodeURIComponent(roomId)}/messages?${new URLSearchParams({ limit: '50', all: '1', ...at })}`,
      { signal },
    ),
  )
  const [newest, oldest] = [edgeOf(page.items), edgeOf(page.items, true)]
  return {
    asOfSeq,
    data: {
      ...page,
      typing: {},
      ...(oldest && page.nextCursor !== null ? { start: placeOf(oldest) } : {}),
      ...(later && newest ? { later: placeOf(newest) } : {}),
    },
  }
}

/** Undefined when the message it began with is gone for good: then there is no such place any more. */
async function readKept(
  roomId: string,
  { start, cursor }: KeptPlace,
  at: { before?: string },
  signal: AbortSignal | undefined,
) {
  try {
    const { asOfSeq, data } = await readChat(roomId, { ...at, from: start.id }, signal)
    // The pages before it go on from its own cursor, whatever was deleted since.
    const more = data.nextCursor === null ? {} : { start, nextCursor: cursor ?? data.nextCursor }
    return { asOfSeq, data: { ...data, ...more } }
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) return undefined
    throw error
  }
}

/**
 * 3.22.0: a chat is one conversation. This page reads the messages of every non-deleted job of the room, newest first
 * (`?all=1`), and `before` pages backwards through that one list. A created message without a job belongs to the
 * room's default job; every other event is handled as for one job's page.
 */
export function roomChatMessagesQuery(
  roomId: string,
  before: string | null = null,
  defaultJobId: string | null = null,
) {
  return defineStreamQuery<MessagePageData>({
    key: ['bold', 'room-messages-all', roomId, before],
    async fetch(signal) {
      const at = before === null ? {} : { before }
      // Whoever is reading further up gets back what they hold, and as much of what is newer as fits (RT.U1-33). They can
      // have scrolled up while the messages were on their way, so it is asked again then.
      let kept = keptPlace(roomId, before)
      let page = kept ? undefined : await readChat(roomId, at, signal)
      kept ??= keptPlace(roomId, before)
      if (kept) page = await readKept(roomId, kept, at, signal)
      return page ?? readChat(roomId, at, signal)
    },
    types: TYPES,
    reduce: (data, event) => reduceChat(data, event, roomId, before === null, defaultJobId),
  })
}

export type MessageSeekData = MessagePageData & { found: boolean }

/**
 * A search target (`?message=`) may be older than the first page. Walk backwards through the chat in one fetch until it
 * appears (or the chat begins), so seeking needs no state update from an effect. The cap keeps a bad cursor chain from
 * reading forever. What was read stays on the screen after the target was shown, so it is kept live as any page.
 */
export function roomSeekQuery(roomId: string, seek: string) {
  return defineStreamQuery<MessageSeekData>({
    key: ['bold', 'room-messages-seek', roomId, '*', seek],
    async fetch(signal) {
      const items = new Map<string, Message>()
      const cursors = new Set<string>()
      const first = await readChat(roomId, {}, signal)
      let last = first.data
      for (let page = 1; ; page += 1) {
        for (const message of last.items) items.set(message.id, message)
        const next = last.nextCursor
        if (items.has(seek) || !next || cursors.has(next) || page === 40) break
        cursors.add(next)
        last = (await readChat(roomId, { before: next }, signal)).data
      }
      return {
        // What happened while the pages were read is applied to all of them, from the first on.
        asOfSeq: first.asOfSeq,
        data: { ...last, items: [...items.values()], found: items.has(seek) },
      }
    },
    types: TYPES,
    reduce: (data, event) => reduceChat(data, event, roomId, false, null),
  })
}
