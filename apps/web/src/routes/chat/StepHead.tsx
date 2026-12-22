import type { StepPlace } from './step-model.ts'

/** The line drawn once above a run of consecutive steps (RT.U1-2): agent name, working or done, and the count. */
export function StepHead(props: { name: string; color: string; place: StepPlace }) {
  const { name, color, place } = props
  const noun = place.count === 1 ? 'step' : 'steps'
  return (
    <div className="chat-step-head">
      <b style={{ color }}>{name}</b>{' '}
      {place.running ? (
        <>
          <span className="chat-step-spin" aria-hidden /> working
        </>
      ) : (
        'done'
      )}
      {` · ${place.count} ${noun}`}
    </div>
  )
}
