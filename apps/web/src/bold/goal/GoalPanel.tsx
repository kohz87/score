import { useOpenGoal } from './goal-queries.ts'
import { useGoalWork } from './goal-work-queries.ts'
import { GoalLines } from './GoalLines.tsx'
import { GoalFiles } from './GoalNote.tsx'

/** In the panel beside the chat: what is met, and the files that the goal has changed. */
export function GoalPanel({ roomId, jobId }: { roomId: string; jobId: string | null }) {
  const goal = useOpenGoal(roomId, jobId, true)
  const started = goal && goal.state !== 'filling' ? goal : null
  const work = useGoalWork(started?.id ?? null)
  if (!started) return null
  return (
    <>
      {started.lines.length > 0 && (
        <section className="bold-panel-card" aria-label="Done when">
          <h3>Done when</h3>
          <GoalLines lines={started.lines} />
        </section>
      )}
      {work?.copy && (
        <section className="bold-panel-card" aria-label="Files the goal changed">
          <h3>Changed files</h3>
          {work.files.length > 0 ? (
            <GoalFiles files={work.files} left={work.filesLeft} />
          ) : (
            <p className="goal-quiet">Nothing changed yet</p>
          )}
          <p className="goal-quiet">
            On its own branch, <span className="goal-mono">{work.copy.branch}</span>
          </p>
        </section>
      )}
    </>
  )
}
