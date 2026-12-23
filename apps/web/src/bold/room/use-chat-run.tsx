import type { Job } from '@score/contract'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { StreamContext } from '../../data/query-client.ts'
import { useReportOlder } from '../chats/loaded-pages.ts'
import { roomChatMessagesQuery } from './chat-page-queries.ts'
import type { Gap } from './chat-run.ts'
import {
  MessagePageCollector,
  MessageSeekCollector,
  pageKey,
  seekMarker,
} from './room-message-pages.tsx'
import { ScrollHold } from './ScrollHold.tsx'
import { useBoundedStream } from './use-bounded-stream.ts'
import { useMessagePages } from './use-message-pages.ts'

/**
 * The messages of an open chat: which pages are read, and what they are together (chat-run.ts). `readers` reads them and
 * keeps the reader's place; it is drawn inside the stream.
 */
export function useChatRun(roomId: string, jobs: Job[], seek: string | null) {
  const defaultJobId = jobs.find((job) => job.isDefault)?.id ?? null
  const [older, setOlder] = useState<readonly string[]>([])
  useReportOlder(roomId, older)
  // What was read on the way to a message stays when it was shown, until the reader goes to the end.
  const [sought, setSought] = useState(seek)
  if (seek && seek !== sought) setSought(seek)

  const refs = useMemo(
    () => [null, ...older, ...(sought ? [seekMarker(sought)] : [])],
    [older, sought],
  )
  const { pages, onPage, allItems, items, gaps, cursor } = useMessagePages(refs)
  const states = refs.map((ref) => pages[pageKey(ref)])
  // Read again after a lost connection, a page keeps what it has: the chat never goes blank under its reader.
  const status = states.some((state) => state?.data)
    ? 'success'
    : states.some((state) => state?.status === 'error')
      ? 'error'
      : 'pending'

  const queries = useContext(StreamContext)?.queries
  const readAgain = useCallback(
    (ref: string | null) =>
      void queries?.register(roomChatMessagesQuery(roomId, ref, defaultJobId)).refetch(),
    [defaultJobId, queries, roomId],
  )
  const loadGap = useCallback(
    (gap: Gap) => {
      if (older.includes(gap.cursor)) readAgain(gap.cursor)
      else setOlder(older.toSpliced(gap.index - 1, 0, gap.cursor))
    },
    [older, readAgain],
  )
  const waiting = states.at(-1)?.data === undefined
  const loadEarlier = useMemo(
    () =>
      cursor === null || waiting || older.includes(cursor)
        ? null
        : () => setOlder((current) => (current.includes(cursor) ? current : [...current, cursor])),
    [cursor, older, waiting],
  )

  const letGo = useCallback(() => {
    setOlder([])
    setSought(null)
  }, [])
  const definition = useMemo(
    () => roomChatMessagesQuery(roomId, null, defaultJobId),
    [defaultJobId, roomId],
  )
  const { root, later, showNewest } = useBoundedStream({
    ...{ roomId, definition, letGo, loadEarlier },
    newest: pages[pageKey(null)],
    count: allItems.length,
    broken: gaps.length > 0,
    seeking: seek !== null,
  })

  // A topic whose deletion was undone brings its messages back without saying which they are: deleted while this was
  // open (`stale`), or before, when it is a topic that wasn't there and has messages.
  const stale = pages[pageKey(null)]?.data?.stale === true
  const known = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    const before = known.current
    known.current = new Set(jobs.map((job) => job.id))
    const back = jobs.some((job) => !before.has(job.id) && job.messageCount > 0)
    if (stale || (back && before.size > 0)) [null, ...older].forEach(readAgain)
  }, [jobs, older, readAgain, stale])

  const readers = (
    <>
      {[null, ...older].map((ref) => (
        <MessagePageCollector
          key={pageKey(ref)}
          roomId={roomId}
          before={ref}
          defaultJobId={defaultJobId}
          onPage={onPage}
        />
      ))}
      {sought && <MessageSeekCollector roomId={roomId} seek={sought} onPage={onPage} />}
      <ScrollHold of={[allItems[0]?.id, ...gaps.map((gap) => gap.cursor)].join()} />
    </>
  )
  return {
    ...{ root, readers, status, states, items, allItems, defaultJobId },
    ...{ gaps, loadGap, later, showNewest, loadEarlier },
    /** There are older messages than these. */
    more: cursor !== null,
    sought: seek ? pages[pageKey(seekMarker(seek))] : undefined,
  }
}
