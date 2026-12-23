import type { Message } from '@score/contract'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useStreamQueryRefetch } from '../../data/query-client.ts'
import type { StreamSnapshot } from '../../data/resync.ts'
import { PAGE_KEEP, PAGE_TRIM, trimPage } from '../../routes/chat/page-bound.ts'
import type { MessagePageData } from '../../routes/chat/queries.ts'
import { FOLLOW_SLACK } from './follow-end.ts'
import type { PageState } from './room-message-pages.tsx'
import { roomChatMessagesQuery } from './room-queries.ts'

/** This close to the top, what a trim gave back is read again. */
const NEAR_TOP = 300

const atEnd = (scroller: HTMLElement) =>
  scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < FOLLOW_SLACK

const firstMessage = (scroller: HTMLElement) =>
  scroller.querySelector<HTMLElement>('[id^="message-"]')

/**
 * NT-7: an open chat holds a bounded number of messages. Only at its end does it give the oldest back, so nobody loses
 * their place; scrolling up reads them again, with the message under the reader's eyes held where it is.
 */
export function useBoundedStream({
  roomId,
  defaultJobId,
  newest,
  older,
  setOlder,
  items,
  historyCursor,
  seeking,
}: {
  roomId: string
  defaultJobId: string | null
  newest: PageState | undefined
  older: readonly string[]
  setOlder: (older: string[]) => void
  items: readonly Message[]
  /** Where "Load earlier" goes on; null while a page is on its way. */
  historyCursor: string | null
  seeking: boolean
}) {
  const root = useRef<HTMLDivElement>(null)
  const queryClient = useQueryClient()
  const definition = useMemo(
    () => roomChatMessagesQuery(roomId, null, defaultJobId),
    [defaultJobId, roomId],
  )
  const refetch = useStreamQueryRefetch(definition)
  const [trimmed, setTrimmed] = useState(false)
  const later = newest?.data?.later === true
  const sentLater = newest?.data?.sentLater === true
  // A page read anew after a lost connection no longer reaches the older ones: at the end they are let go as well.
  const cursor = newest?.status === 'success' ? newest.data?.nextCursor : undefined
  const broken = older.length > 0 && cursor !== undefined && cursor !== older[0]
  const tooMany = items.length > PAGE_TRIM || broken

  const scrollerOf = () => root.current?.closest<HTMLElement>('.stream') ?? null

  const showNewest = useCallback(() => {
    setOlder([])
    setTrimmed(true)
    void refetch().then(() => {
      const scroller = scrollerOf()
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  }, [refetch, setOlder])

  useEffect(() => {
    if (seeking || newest?.status !== 'success' || !(tooMany || later)) return
    const settle = () => {
      const scroller = scrollerOf()
      // Text being edited stays where it is, whatever else happens.
      if (!scroller || scroller.querySelector('.bold-edit')) return
      if (!sentLater && !atEnd(scroller)) return
      if (later) {
        showNewest()
        return
      }
      setOlder([])
      setTrimmed(true)
      queryClient.setQueryData<StreamSnapshot<MessagePageData>>(definition.key, (snapshot) =>
        snapshot ? { ...snapshot, data: trimPage(snapshot.data, PAGE_KEEP) } : snapshot,
      )
    }
    // After the stream followed what just came in; a timer, because a hidden tab gets no frames.
    const timer = setTimeout(settle, 50)
    const scroller = scrollerOf()
    scroller?.addEventListener('scroll', settle, { passive: true })
    return () => {
      clearTimeout(timer)
      scroller?.removeEventListener('scroll', settle)
    }
  }, [
    definition,
    items,
    later,
    newest?.status,
    queryClient,
    seeking,
    sentLater,
    setOlder,
    showNewest,
    tooMany,
  ])

  // The first message on screen and where it stood, while the page before it is on its way.
  const held = useRef<{ element: HTMLElement; top: number } | null>(null)
  useEffect(() => {
    const scroller = scrollerOf()
    if (!scroller || !trimmed || seeking) return
    const onScroll = () => {
      if (held.current) held.current.top = held.current.element.getBoundingClientRect().top
      else if (historyCursor && scroller.scrollTop < NEAR_TOP && !atEnd(scroller)) {
        const element = firstMessage(scroller)
        if (element) held.current = { element, top: element.getBoundingClientRect().top }
        setOlder([...older, historyCursor])
      }
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [historyCursor, older, seeking, setOlder, trimmed])
  useLayoutEffect(() => {
    const place = held.current
    const scroller = scrollerOf()
    if (!place || !scroller || firstMessage(scroller) === place.element) return
    held.current = null
    if (place.element.isConnected)
      scroller.scrollTop += place.element.getBoundingClientRect().top - place.top
  }, [items])

  return { root, later, showNewest }
}
