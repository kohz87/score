import { useCallback, useEffect, useState } from 'react'
import { waitingCards } from './needs-jump-dom.ts'
import { jumpTarget, type Jump } from './needs-jump.ts'
import { slotIds, useNeedsSlotsOuter } from './needs-slots.tsx'

/**
 * The nearest needs-you card that is out of the conversation's view (null when none is). Shared by the jump chip above
 * the composer (all cards) and the job line's "Show what waits" (`jobId`: that job's cards only).
 */
export function useNeedsJump(
  cards: number,
  jobId?: string,
): { scroller: HTMLElement | null; jump: Jump | null } {
  const slots = useNeedsSlotsOuter()
  // The conversation, found through a slot the stream itself draws: on a phone the stream mounts after the rows that
  // read this, and the listeners below must follow it.
  const scroller =
    slots?.elements.get(slotIds.end)?.closest<HTMLElement>('#bold-room-stream') ?? null
  const chip = slots?.elements.get(slotIds.chip) ?? null
  const [jump, setJump] = useState<Jump | null>(null)
  const measure = useCallback(() => {
    if (!scroller) return setJump(null)
    const view = scroller.getBoundingClientRect()
    const next = jumpTarget({ top: view.top, bottom: view.bottom }, waitingCards(scroller, jobId))
    setJump((previous) =>
      previous?.key === next?.key &&
      previous?.count === next?.count &&
      previous?.direction === next?.direction
        ? previous
        : next,
    )
  }, [jobId, scroller])
  useEffect(() => {
    if (!scroller) return
    const first = requestAnimationFrame(measure)
    scroller.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(scroller)
    const mutations =
      typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => measure())
    mutations?.observe(scroller, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(first)
      scroller.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
      observer?.disconnect()
      mutations?.disconnect()
    }
  }, [cards, measure, scroller, chip])
  return { scroller, jump }
}
