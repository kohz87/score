import { useCopyOffered } from './move-queries.ts'

export const MOVE_BUTTON = 'agent-move-open'

/** The row "Engine" of an agent that Score can copy from Hermes. Nothing while the server doesn't offer it. */
export function MoveOffer({ agentId, onMove }: { agentId: string; onMove: () => void }) {
  const offered = useCopyOffered(agentId)
  if (offered.isError)
    return (
      <p role="alert" className="small">
        Couldn’t check whether this agent can move to Score.{' '}
        <button type="button" className="link" onClick={() => void offered.refetch()}>
          Try again
        </button>
      </p>
    )
  if (offered.data !== true) return null
  return (
    <div className="bold-model-row">
      <span className="bold-model-label">Engine</span>
      <span className="bold-model-value">
        <b>Hermes</b>
        <span className="small muted bold-model-note">
          Its chats, texts, notes and jobs can go on without it.
        </span>
      </span>
      <button type="button" id={MOVE_BUTTON} className="btn sm bold-model-btn" onClick={onMove}>
        Move to Score
      </button>
    </div>
  )
}
