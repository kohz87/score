import type { AgentQuestion, AgentSummary } from '@score/contract'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { PinCardMeta } from '../room/PinCards.tsx'
import { useQuestionAnnouncement } from '../room/QuestionCard.tsx'

/** The page's cards in the order a person sees them: by section, then by their rank inside it. */
function onPage(page: HTMLElement): HTMLElement[] {
  return [...page.querySelectorAll<HTMLElement>('.bold-needs-cards')].flatMap((group) =>
    [...group.querySelectorAll<HTMLElement>('[data-pin-key]')].sort(
      (a, b) => Number(a.dataset.pinRank ?? 0) - Number(b.dataset.pinRank ?? 0),
    ),
  )
}

/**
 * The same two announcements and focus hand-off as the room's strip (RoomRequests.tsx), for a page of cards: a card
 * that goes takes the focus to the next one, else to the page's title.
 */
export function useNeedsAnnounce({
  cards,
  total,
  ready,
  questions,
  agents,
  page,
  title,
}: {
  cards: readonly PinCardMeta[]
  total: number
  ready: boolean
  questions: AgentQuestion[]
  agents: AgentSummary[]
  page: RefObject<HTMLElement | null>
  title: RefObject<HTMLElement | null>
}) {
  const questionAnnouncement = useQuestionAnnouncement(questions, ready, agents)
  const counted = total - questions.length
  const lastTotal = useRef<number | null>(null)
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => {
    if (!ready) return
    if (lastTotal.current !== null) {
      // A status region only announces text that changes: clear it when the count falls.
      if (counted < lastTotal.current) setAnnouncement('')
      else if (counted > lastTotal.current) setAnnouncement(`${total} need you`)
    }
    lastTotal.current = counted
  }, [ready, counted, total])

  const focused = useRef<string | null>(null)
  const lastOrder = useRef<string[]>([])
  const onFocusKey = useCallback((key: string) => {
    focused.current = key
  }, [])
  useEffect(() => {
    if (!page.current) return
    const elements = onPage(page.current)
    const order = elements.map((element) => element.dataset.pinKey ?? '')
    const lost = focused.current
    if (lost && lastOrder.current.includes(lost) && !order.includes(lost)) {
      const active = document.activeElement
      const elsewhere = active?.closest('[data-pin-key]')?.getAttribute('data-pin-key')
      if (!elsewhere || elsewhere === lost) {
        const index = lastOrder.current.indexOf(lost)
        const next = elements[Math.min(index, elements.length - 1)]
        ;(next ?? title.current)?.focus()
        focused.current = null
      }
    }
    lastOrder.current = order
  }, [cards, page, title])

  return { announcement, questionAnnouncement, onFocusKey }
}
