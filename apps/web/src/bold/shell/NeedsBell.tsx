import type { RefObject } from 'react'
import { RailIcon } from './RailIcon.tsx'

export type BellProps = {
  /** The number beside the bell, or null when nothing waits. */
  badge: string | null
  /** What the bell is called: "Needs you, 3 waiting". */
  needsLabel: string
  needsOpen: boolean
  onNeeds: () => void
  bellRef: RefObject<HTMLButtonElement | null>
}

/** RT.U1-30: opens and closes the panel of everything that waits for an answer. In the rail's head, and in the phone's bar. */
export function NeedsBell({ place, props }: { place: 'rail' | 'tab'; props: BellProps }) {
  const { badge, needsLabel, needsOpen, onNeeds, bellRef } = props
  return (
    <button
      type="button"
      ref={bellRef}
      className={`bold-bell ${place === 'rail' ? 'bold-rail-item' : 'bold-tab-item'}${needsOpen ? ' on' : ''}`}
      aria-label={needsLabel}
      aria-haspopup="dialog"
      aria-expanded={needsOpen}
      data-protected="raised"
      onClick={onNeeds}
    >
      <span className="bold-rail-ico">
        <RailIcon view="bell" size={20} />
      </span>
      {badge !== null && (
        <span
          className={place === 'rail' ? 'bold-nav-count' : 'bold-tab-count'}
          data-protected="inline-flex"
        >
          {badge}
        </span>
      )}
    </button>
  )
}
