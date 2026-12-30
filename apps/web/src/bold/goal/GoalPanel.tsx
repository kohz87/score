import { useGoal, useLastGoal } from './goal-queries.ts'
import { useGoalWork } from './goal-work-queries.ts'
import { GoalLines } from './GoalLines.tsx'
import { GoalFindings } from './GoalFindings.tsx'
import { foundWords } from './goal-findings-model.ts'
import { GoalScreens } from './GoalScreens.tsx'
import { GoalFiles, LeftBehind } from './GoalNote.tsx'

/** In the panel beside the chat: what is met, and the files that the goal has changed. It stays after the end, until the next one. */
export function GoalPanel({ roomId, jobId }: { roomId: string; jobId: string | null }) {
  const id = useLastGoal(roomId, jobId)
  return id === null ? null : <OfGoal id={id} />
}

function OfGoal({ id }: { id: string }) {
  const { data: goal } = useGoal(id)
  const work = useGoalWork(id)
  if (!goal) return null
  return (
    <>
      {goal.lines.length > 0 && (
        <section className="bold-panel-card" aria-label="Done when">
          <h3>Done when</h3>
          <GoalLines lines={goal.lines} />
        </section>
      )}
      {work && work.findings.length > 0 && (
        <section className="bold-panel-card" aria-label="Found in the app">
          <h3>{foundWords(work.findings)}</h3>
          <GoalFindings findings={work.findings} over={goal.state === 'ended'} />
        </section>
      )}
      <GoalScreens agents={goal.agents.filter(({ screen }) => screen !== null)} />
      {work?.app && goal.state !== 'ended' && (
        <section className="bold-panel-card" aria-label="Run by Score">
          <h3>Run by Score</h3>
          <p className="goal-app">
            <span>The work’s copy of the app</span>
            <span className="goal-quiet">{work.app === 'running' ? 'Running' : 'Stopped'}</span>
          </p>
        </section>
      )}
      {work?.copy && (
        <section className="bold-panel-card" aria-label="Files the goal changed">
          <h3>Changed files</h3>
          {work.files.length > 0 ? (
            <GoalFiles files={work.files} left={work.filesLeft} />
          ) : (
            <p className="goal-quiet">
              {goal.state === 'ended' ? 'Nothing was changed' : 'Nothing changed yet'}
            </p>
          )}
          <LeftBehind names={work.leftBehind} />
          <p className="goal-quiet">
            On its own branch, <span className="goal-mono">{work.copy.branch}</span>
          </p>
          {work.copy.ready.map((note) => (
            <p key={note} className="goal-quiet">
              {note}
            </p>
          ))}
        </section>
      )}
    </>
  )
}
