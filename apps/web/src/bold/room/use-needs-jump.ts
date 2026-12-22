import { useCallback, useEffect, useState } from 'react'
import { waitingCards } from './needs-jump-dom.ts'
import { coversAll, jumpTarget, type Jump } from './needs-jump.ts'
import { slotIds, useNeedsSlotsOuter } from './needs-slots.tsx'

/**
 * The nearest needs-you card that is out of the conversation's view (null when none is). Shared by the jump chip above
 * the composer (all cards) and the job line's "Show what waits" (`jobId`: that job's cards only). `others`: a card that
 * is not that job's is out of view too, so the link alone does not lead to everything. With nothing waiting (`cards` 0)
 * nothing is measured or watched.
 */
export function useNeedsJump(
  cards: number,
  jobId?: string,
): { scroller: HTMLElement | null; jump: Jump | null; others: boolean } {
  const slots = useNeedsSlotsOuter()
  // The conversation, found through a slot the stream itself draws: on a phone the stream mounts after the rows that
  // read this, and the listeners below must follow it.
  const scroller =
    slots?.elements.get(slotIds.end)?.closest<HTMLElement>('#bold-room-stream') ?? null
  const chip = slots?.elements.get(slotIds.chip) ?? null
  const [jump, setJump] = useState<Jump | null>(null)
  const [others, setOthers] = useState(false)
  const measure = useCallback(() => {
    if (!scroller) return
    const rect = scroller.getBoundingClientRect()
    const view = { top: rect.top, bottom: rect.bottom }
    const own = waitingCards(scroller, jobId)
    const next = jumpTarget(view, own)
    if (jobId !== undefined) setOthers(!coversAll(view, waitingCards(scroller), own))
    setJump((previous) =>
      previous?.key === next?.key &&
      previous?.count === next?.count &&
      previous?.direction === next?.direction
        ? previous
        : next,
    )
  }, [jobId, scroller])
  useEffect(() => {
    if (!scroller || cards === 0) return
    // A streamed answer changes the conversation many times a frame: one measurement does for all of them.
    let frame = 0
    const soon = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        measure()
      })
    }
    soon()
    scroller.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(scroller)
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(soon)
    mutations?.observe(scroller, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      scroller.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
      mutations?.disconnect()
    }
  }, [cards, measure, scroller, chip])
  // What was measured before the last card went says nothing now.
  return cards === 0 || !scroller
    ? { scroller, jump: null, others: false }
    : { scroller, jump, others }
}
