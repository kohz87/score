import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { StreamQueryDefinition, StreamSnapshot } from '../../data/resync.ts'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import { PAGE_KEEP, PAGE_TRIM, edgeOf, placeOf, trimPage } from '../../routes/chat/page-bound.ts'
import type { MessagePageData } from '../../routes/chat/queries.ts'
import { roomChatMessagesQuery } from './chat-page-queries.ts'
import { keepsEnd } from './follow-end.ts'
import { keepPlace } from './kept-place.ts'
import type { PageState } from './room-message-pages.tsx'

/** This close to the top, what a trim gave back is read again. */
const NEAR_TOP = 300

/**
 * NT-7: an open chat holds a bounded number of messages. Only at its end does it give the oldest back, so nobody loses
 * their place; scrolling up reads them again. A reader who is further up keeps what they hold through a lost connection.
 */
export function useBoundedStream({
  roomId,
  definition,
  newest,
  count,
  broken,
  letGo,
  loadEarlier,
  seeking,
}: {
  roomId: string
  /** The query of the newest page. */
  definition: StreamQueryDefinition<MessagePageData>
  newest: PageState | undefined
  /** How many messages are on the screen. */
  count: number
  /** Messages are missing in between: at the end the older pages are let go as well. */
  broken: boolean
  /** Forgets every page but the newest. */
  letGo: () => void
  /** Null while there is nothing more to read, or a page is on its way. */
  loadEarlier: (() => void) | null
  seeking: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()
  const refetch = useStreamQueryRefetch(definition)
  const [trimmed, setTrimmed] = useState(false)
  const later = newest?.data?.later !== undefined
  const sentLater = newest?.data?.sentLater === true
  const tooMany = count > PAGE_TRIM || broken

  const scrollerOf = () => root.current?.closest<HTMLElement>('.stream') ?? null

  // The way to the end: what is held isn't kept then.
  const leaving = useRef(false)
  useEffect(
    () =>
      keepPlace(roomId, (ref) => {
        const scroller = scrollerOf()
        if (!scroller || leaving.current) return null
        if (!seeking && keepsEnd(scroller) && !scroller.querySelector('.bold-edit')) return null
        const data = queryClient.getQueryData<StreamSnapshot<MessagePageData>>(
          roomChatMessagesQuery(roomId, ref).key,
        )?.data
        const oldest = data && (data.start ?? edgeOf(data.items, true))
        return oldest ? { start: placeOf(oldest), cursor: data.nextCursor } : null
      }),
    [queryClient, roomId, seeking],
  )

  const showNewest = useCallback(() => {
    letGo()
    setTrimmed(true)
    leaving.current = true
    void refetch().then(() => {
      leaving.current = false
      const scroller = scrollerOf()
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  }, [letGo, refetch])

  useEffect(() => {
    if (seeking || newest?.status !== 'success' || !(tooMany || later)) return
    const settle = () => {
      const scroller = scrollerOf()
      // Text being edited stays where it is, whatever else happens.
      if (!scroller || scroller.querySelector('.bold-edit')) return
      if (!sentLater && !keepsEnd(scroller)) return
      if (later) {
        showNewest()
        return
      }
      letGo()
      setTrimmed(true)
      queryClient.setQueryData<StreamSnapshot<MessagePageData>>(definition.key, (snapshot) =>
        snapshot ? { ...snapshot, data: trimPage(snapshot.data, PAGE_KEEP) } : snapshot,
      )
    }
    // After the stream followed what just came in; a timer, because a hidden tab gets no frames.
    const timer = setTimeout(settle, 50)
    // The stream learns from the same scroll whether its reader is at the end, and may be told after this.
    let scrolled: ReturnType<typeof setTimeout> | undefined
    const onScroll = () => {
      clearTimeout(scrolled)
      scrolled = setTimeout(settle)
    }
    const scroller = scrollerOf()
    scroller?.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      clearTimeout(timer)
      clearTimeout(scrolled)
      scroller?.removeEventListener('scroll', onScroll)
    }
  }, [
    count,
    definition,
    later,
    letGo,
    newest?.status,
    queryClient,
    seeking,
    sentLater,
    showNewest,
    tooMany,
  ])

  useEffect(() => {
    const scroller = scrollerOf()
    if (!scroller || !trimmed || seeking || !loadEarlier) return
    const onScroll = () => {
      if (scroller.scrollTop < NEAR_TOP && !keepsEnd(scroller)) loadEarlier()
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [loadEarlier, seeking, trimmed])

  return { root, later: newest?.data?.later, showNewest }
}
