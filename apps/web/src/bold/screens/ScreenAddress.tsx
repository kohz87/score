import type { ReactNode } from 'react'
import { addressParts } from './screen-state.ts'
import { liveView, type LiveScreen } from './use-live-screen.ts'
import './screen-address.css'

/**
 * Which page stands on the picture, in the browser's own word and never read from the picture, which a page draws as it
 * likes (invariant R6-9b). Text, not a field: only who drives goes anywhere.
 */
export function ScreenAddress({ live }: { live: LiveScreen }) {
  const view = liveView(live)
  if (view !== 'picture' && view !== 'control') return null
  const parts =
    view === 'picture' && live.status?.address ? addressParts(live.status.address) : null
  let words: ReactNode = 'No site yet, or the page is still loading.'
  if (view === 'control') words = 'You choose where to go. Score doesn’t read the page meanwhile.'
  if (parts)
    words = (
      <bdi dir="ltr">
        <b>{parts.host}</b>
        {parts.path}
      </bdi>
    )
  return (
    <p className="bold-screen-address" data-protected="block" data-known={parts ? '' : undefined}>
      <span className="sr-only">Page on the screen: </span>
      {words}
    </p>
  )
}
