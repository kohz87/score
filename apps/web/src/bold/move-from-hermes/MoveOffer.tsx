import { PartRow } from '../parts/PartRow.tsx'
import { useCopyOffered } from './move-queries.ts'

export const MOVE_BUTTON = 'agent-move-open'

/** The row "Engine" of a Hermes agent; the move to Score only while the server offers it. */
export function MoveOffer({ agentId, onMove }: { agentId: string; onMove: () => void }) {
  const offered = useCopyOffered(agentId)
  return (
    <PartRow
      label="Engine"
      end={
        offered.data && (
          <button type="button" id={MOVE_BUTTON} className="btn sm" onClick={onMove}>
            Move to Score
          </button>
        )
      }
    >
      <b>Hermes</b>
      {offered.data && (
        <span className="small muted bold-row-note">
          Its chats, texts, notes and jobs can go on without it.
        </span>
      )}
      {offered.isError && (
        <p role="alert" className="small bold-row-note">
          Couldn’t check whether this agent can move to Score.{' '}
          <button type="button" className="link" onClick={() => void offered.refetch()}>
            Try again
          </button>
        </p>
      )}
    </PartRow>
  )
}
