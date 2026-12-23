import { useEffect, useState } from 'react'
import { waitingCards } from '../room/needs-jump-dom.ts'

/** How many cards wait in the conversation, also while full screen keeps it mounted but out of sight. */
function countWaiting(): number {
  const stream = document.getElementById('bold-room-stream')
  if (!stream) return 0
  return stream.closest('[hidden]')
    ? stream.querySelectorAll('[data-pin-key]').length
    : waitingCards(stream).length
}

/** Over the chat an open file hides the cards that wait in it: its bar says so and takes the person back to them. */
export function WaitingCue({ onBack }: { onBack: () => void }) {
  const [needing, setNeeding] = useState(0)
  useEffect(() => {
    const root = document.querySelector('.roomgrid')
    if (!root) return
    let frame = 0
    const count = () => {
      frame = 0
      setNeeding(countWaiting())
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(count)
    }
    schedule()
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule)
    observer?.observe(root, { childList: true, subtree: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
    }
  }, [])
  if (needing === 0) return null
  return (
    <button
      type="button"
      className="bold-viewer-needs"
      data-protected="inline-flex"
      onClick={onBack}
    >
      {needing} {needing === 1 ? 'needs' : 'need'} you · Back to the chat
    </button>
  )
}
