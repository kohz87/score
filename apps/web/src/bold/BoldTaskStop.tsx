import type { TaskSummary } from '@score/contract'
import { placeTitle, type TaskMove } from './bold-tasks-model.ts'
import { useDialogFocus } from './use-task-dialog-focus.ts'

/** Before a task that is being worked on is moved: its work has to end first, and only the person ends it. */
export function StopTaskDialog({
  task,
  move,
  onAnswer,
}: {
  task: TaskSummary
  move: TaskMove
  onAnswer: (stop: boolean) => void
}) {
  const ref = useDialogFocus(() => onAnswer(false))
  return (
    <dialog
      ref={ref}
      className="bold-tb-dialog bold-tb-stop"
      data-protected="block"
      open={typeof HTMLDialogElement.prototype.showModal !== 'function'}
      aria-label="Stop the work"
      onCancel={(event) => {
        event.preventDefault()
        onAnswer(false)
      }}
    >
      <h2>Stop the work and move it to {placeTitle(move.to!)}?</h2>
      <p>
        {task.key} {task.title}
      </p>
      <div className="bold-tb-dialog-foot">
        <button type="button" className="btn ghost" onClick={() => onAnswer(false)}>
          Keep working
        </button>
        <button type="button" className="btn primary" onClick={() => onAnswer(true)}>
          Stop and move
        </button>
      </div>
    </dialog>
  )
}
