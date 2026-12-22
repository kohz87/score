import { useLayoutEffect } from 'react'
import { createPortal } from 'react-dom'
import { FOLLOW_SLACK } from './follow-end.ts'
import { goToCard } from './needs-jump-dom.ts'
import { slotIds, useNeedsSlotsOuter } from './needs-slots.tsx'
import { useNeedsJump } from './use-needs-jump.ts'

/**
 * 3.24.0: the chip above the composer that says a card needs you out of view and takes you to the nearest one.
 * It lives in the `chip` slot under the stream (nothing is drawn where no conversation is, the cards are then in plain view).
 */
export function NeedsJumpChip({ cardKeys }: { cardKeys: string[] }) {
  const slots = useNeedsSlotsOuter()
  const slot = slots?.elements.get(slotIds.chip) ?? null
  const { scroller, jump } = useNeedsJump(cardKeys.length)
  // The chip's row is drawn while any card waits, chip or not (see bold-room-needs.css).
  const pending = cardKeys.length > 0 && slot !== null && scroller !== null
  // The row takes its height from the conversation with nothing inside the conversation changing (follow-end never
  // sees it): a reader at the end is kept there; one who scrolled up is left where they are.
  useLayoutEffect(() => {
    // Looked up, not taken from above: what a render derived is not ours to write to.
    const element = document.getElementById('bold-room-stream')
    if (!element || !pending) return
    if (element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_SLACK)
      element.scrollTop = element.scrollHeight
  }, [pending])
  if (!pending) return null
  const go = () => jump && void goToCard(jump.key)
  return createPortal(
    <div className="bold-needs-chip-row">
      {jump && (
        <button
          type="button"
          className="bold-needs-jump"
          data-protected="inline-flex"
          aria-label={`${jump.count} ${jump.count === 1 ? 'card needs' : 'cards need'} you, ${jump.direction === 'up' ? 'above' : 'below'}. Go to the nearest.`}
          onClick={go}
        >
          {jump.count} {jump.count === 1 ? 'needs' : 'need'} you{' '}
          {jump.direction === 'up' ? '↑' : '↓'}
        </button>
      )}
    </div>,
    slot,
  )
}
