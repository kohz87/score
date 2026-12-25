import type { TaskSummary } from '@score/contract'
import { ApiError } from '../data/api.ts'
import { LoadProblem } from '../components/LoadProblem.tsx'

/** In the place of the details: the address names a task that the board doesn't have. */
export function TaskGone({
  archived,
  title,
  error,
  onRetry,
  onClose,
}: {
  archived: boolean
  title: TaskSummary['title'] | undefined
  /** Why it couldn't be read; null: it is being read. */
  error: unknown
  onRetry: () => void
  onClose: () => void
}) {
  const unknown = error instanceof ApiError && error.status === 404
  return (
    <div className="bold-tb-panel-body">
      <span className="bold-tb-panel-top">
        <span>Task</span>
        <button
          type="button"
          className="bold-tb-close"
          aria-label="Close task details"
          onClick={onClose}
        >
          ×
        </button>
      </span>
      {archived || unknown ? (
        <>
          <h2>This task isn’t here any more</h2>
          <p role="status">
            {archived
              ? `${title ? `“${title}”` : 'It'} was archived, so it left the board.`
              : 'It was deleted, or the link isn’t whole. What is still to do stands on the board.'}
          </p>
          <span className="bold-tb-actions">
            <button type="button" className="btn sm" onClick={onClose}>
              Show the board
            </button>
          </span>
        </>
      ) : error ? (
        <LoadProblem error={error} what="this task" onRetry={onRetry} />
      ) : (
        <p role="status">Reading the task…</p>
      )}
    </div>
  )
}
