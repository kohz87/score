import { useCopyOffered } from './move-queries.ts'

export const MOVE_BUTTON = 'agent-move-open'

/** The row "Engine" of a Hermes agent; the move to Score only while the server offers it. */
export function MoveOffer({ agentId, onMove }: { agentId: string; onMove: () => void }) {
  const offered = useCopyOffered(agentId)
  return (
    <div className="bold-model-row">
      <span className="bold-model-label">Engine</span>
      <span className="bold-model-value">
        <b>Hermes</b>
        {offered.data && (
          <span className="small muted bold-model-note">
            Its chats, texts, notes and jobs can go on without it.
          </span>
        )}
        {offered.isError && (
          <p role="alert" className="small">
            Couldn’t check whether this agent can move to Score.{' '}
            <button type="button" className="link" onClick={() => void offered.refetch()}>
              Try again
            </button>
          </p>
        )}
      </span>
      {offered.data && (
        <button type="button" id={MOVE_BUTTON} className="btn sm bold-model-btn" onClick={onMove}>
          Move to Score
        </button>
      )}
    </div>
  )
}
