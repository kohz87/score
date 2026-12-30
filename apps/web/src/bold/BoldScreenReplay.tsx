import type { WatchMarker } from '@score/contract'
import type { KeyboardEvent } from 'react'
import { clockSeconds, markerLabels } from '../routes/watch/watch-model.ts'

/**
 * Under the desktop (prototype `.replay`): ● Live, the slider through the recorded steps, and where it stands. When its screen
 * is off and the agent doesn't work, the end is only the last step (DT-30, DT-31), in words as wide as those, so that nothing moves.
 */
export function BoldScreenReplay({
  markers,
  cursor,
  locked,
  ended = false,
  desktop = false,
  onSelect,
  onLive,
}: {
  markers: WatchMarker[]
  /** Index into `markers` of the replayed step; null while live. */
  cursor: number | null
  /** In control: the past would take the picture away from under the person's keys. */
  locked: boolean
  /** The screen is off and the agent doesn't work, so nothing on this page is live. */
  ended?: boolean
  /** The replayed step was on a Linux desktop. */
  desktop?: boolean
  onSelect: (index: number) => void
  onLive: () => void
}) {
  const live = cursor === null
  const count = markers.length
  const step = live ? count : cursor + 1
  const marker = live ? null : markers[cursor]
  const what =
    marker && (desktop && marker.kind === 'browser' ? 'Desktop' : markerLabels[marker.kind])
  // Past the last step is live, as End is.
  const onKeyDown = (event: KeyboardEvent) => {
    const forward = event.key === 'ArrowRight' || event.key === 'ArrowUp'
    if (event.key !== 'End' && !(forward && step === count)) return
    event.preventDefault()
    if (!live) onLive()
  }
  return (
    <div className="bold-screen-replay" role="group" aria-label="Replay">
      <button
        type="button"
        className={`bold-screen-live${live ? ' on' : ''}`}
        aria-label={ended ? 'Back to the last step' : 'Back to live'}
        aria-pressed={live}
        onClick={onLive}
      >
        <span aria-hidden="true">●</span> {ended ? 'Last' : 'Live'}
      </button>
      <input
        type="range"
        aria-label="Recorded steps"
        min={1}
        max={Math.max(1, count)}
        value={Math.max(1, step)}
        disabled={locked || count === 0}
        aria-valuetext={
          marker
            ? `Step ${step} of ${count}: ${what} at ${clockSeconds(marker.at)}`
            : ended
              ? 'Last step'
              : 'Live'
        }
        onKeyDown={onKeyDown}
        onChange={(event) => onSelect(Number(event.target.value) - 1)}
      />
      <span
        className="bold-screen-where"
        title={marker ? `${what} at ${clockSeconds(marker.at)}` : undefined}
      >
        {live ? (ended ? 'last' : 'live') : `replay · step ${step} of ${count}`}
      </span>
    </div>
  )
}
