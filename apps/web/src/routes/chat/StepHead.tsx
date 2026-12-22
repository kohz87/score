import type { StepPlace } from './step-model.ts'

/** The line drawn once above a run of consecutive steps (RT.U1-2): agent name, working or done, and the count. */
export function StepHead(props: {
  name: string
  color: string
  place: StepPlace
  /** The cap cut this run's tail: its count is a floor, and it may still be working while the reply streams. */
  cut?: boolean
  live?: boolean
}) {
  const { name, color, place, cut = false, live = false } = props
  const noun = place.count === 1 && !cut ? 'step' : 'steps'
  return (
    // Not announced: it sits in the reply's live region and changes with every call, on top of the step itself.
    <div className="chat-step-head" aria-live="off">
      <b style={{ color }}>{name}</b>{' '}
      {place.running || (cut && live) ? (
        <>
          <span className="chat-step-spin" aria-hidden /> working
        </>
      ) : (
        'done'
      )}
      {` · ${place.count}${cut ? '+' : ''} ${noun}`}
    </div>
  )
}
