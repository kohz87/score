import type { TaskSummary } from '@score/contract'
import { isFinished, taskMoves } from './bold-tasks-model.ts'
import type { TaskMover } from './use-task-mover.ts'

/** The moves that make sense for the task now, as buttons in its details. A blocked task has Unblock above instead,
 *  a finished one Done and Ask for changes. */
export function TaskMoves({ task, mover }: { task: TaskSummary; mover: TaskMover }) {
  const moves = taskMoves(task).filter((move) => move.action !== 'unblock')
  const { busy, error } = mover.stateOf(task)
  if (moves.length === 0 || isFinished(task)) return null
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
            onClick={() => void mover.run(task, move)}
          >
            {busy?.action === move.action ? 'Sending…' : move.label}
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
