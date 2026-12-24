import type { TaskSummary } from '@score/contract'
import { inNeedsBlock, taskMoves } from './bold-tasks-model.ts'
import type { TaskMover } from './use-task-mover.ts'

/** The moves of the task now, as buttons in its details. Unblock of a blocked task, and Done and Ask for changes of a
 *  finished one, stand in the block above. */
export function TaskMoves({ task, mover }: { task: TaskSummary; mover: TaskMover }) {
  const moves = taskMoves(task).filter((move) => !inNeedsBlock(task, move))
  const { busy, stopping, error } = mover.stateOf(task)
  if (moves.length === 0) return null
  return (
    <section className="bold-tb-section bold-tb-moves" aria-label="Move it">
      <h3>Move it</h3>
      <span className="bold-tb-actions">
        {moves.map((move) => (
          <button
            key={move.action}
            type="button"
            className="btn sm"
            disabled={busy !== null}
            onClick={() => mover.choose(task, move)}
          >
            {busy?.action === move.action ? (stopping ? 'Stopping…' : 'Sending…') : move.label}
          </button>
        ))}
      </span>
      {error && (
        <span className="bold-request-error" role="alert">
          {error}
        </span>
      )}
    </section>
  )
}
