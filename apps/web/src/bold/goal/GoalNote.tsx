import type { GoalFile, GoalView } from '@score/contract'
import { useId, useState } from 'react'
import { useGoal } from './goal-queries.ts'
import { useGoalRound, useGoalWork } from './goal-work-queries.ts'
import { GoalLines } from './GoalLines.tsx'
import { Chevron } from './goal-parts.tsx'
import { filesWords, lasted } from './goal-words.ts'
import './goal.css'
import './goal-form.css'
import './goal-work.css'

/** What Score puts into the chat while a goal is worked on: a line for each round, and a card at the end. */
export const GoalNote = ({ goalId, round }: { goalId: string; round: number | null }) =>
  round === null ? <GoalEnd goalId={goalId} /> : <GoalRoundLine goalId={goalId} round={round} />

function GoalRoundLine({ goalId, round }: { goalId: string; round: number }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { round: done, failed } = useGoalRound(goalId, round)
  if (!done)
    return (
      <p className="goal-quiet">
        Round {round}
        {failed && ': couldn’t load what was done.'}
      </p>
    )
  const took = done.endedAt === null ? null : lasted(done.startedAt, done.endedAt)
  return (
    <div className="goal-round">
      <button
        type="button"
        className="goal-round-head"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <b>Round {round}</b>{' '}
        <span className="goal-round-line">{open ? '' : done.words.trim().split('\n')[0]}</span>
        <Chevron />
      </button>
      {open && (
        <div id={id}>
          <p className="goal-words">{done.words || 'It said nothing about this round.'}</p>
          <p className="goal-quiet">{[took, filesWords(done.files)].filter(Boolean).join(' · ')}</p>
        </div>
      )}
    </div>
  )
}

function GoalEnd({ goalId }: { goalId: string }) {
  const { data: goal } = useGoal(goalId)
  const work = useGoalWork(goalId)
  if (!goal?.ended) return <p className="goal-quiet">Opening the goal…</p>
  return (
    <GoalEnded
      goal={goal}
      files={work?.files ?? []}
      left={work?.filesLeft ?? 0}
      branch={work?.copy?.branch ?? null}
    />
  )
}

const titleOf = ({ lines, ended }: GoalView): string => {
  const met = ended!.outcome === 'met'
  if (lines.length === 0) return met ? 'Done' : 'Ended'
  const count = lines.filter(({ state }) => state === 'met').length
  return met ? 'Goal met' : `Ended, ${count} of ${lines.length} met`
}

export function GoalEnded({
  goal,
  files,
  left,
  branch,
}: {
  goal: GoalView
  files: readonly GoalFile[]
  left: number
  branch: string | null
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const { ended, startedAt, round, lines } = goal
  const ran = lines.some(({ kind, state }) => kind === 'command' && state === 'met')
  const count = files.length + left
  return (
    <section className="goal-card" aria-label={titleOf(goal)}>
      <div>
        <div className="goal-head">
          <h2>{titleOf(goal)}</h2>
          <span className="goal-quiet">
            {round} {round === 1 ? 'round' : 'rounds'}
            {startedAt && ` · ${lasted(startedAt, ended!.at)}`}
          </span>
        </div>
        {ended!.note && <p className="goal-words">{ended!.note}</p>}
      </div>
      {lines.length > 0 && (
        <div>
          <h3>Done when</h3>
          {ran && <p className="goal-quiet">Score ran the commands after the last change.</p>}
          <GoalLines lines={lines} />
        </div>
      )}
      {count > 0 && (
        <div className="goal-folds">
          <button
            type="button"
            className="goal-fold-head"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen(!open)}
          >
            <span className="goal-fold-label">{filesWords(count)}</span>
            <Chevron />
          </button>
          {open && (
            <div id={id}>
              <GoalFiles files={files} left={left} />
            </div>
          )}
        </div>
      )}
      {branch && count > 0 && (
        <p className="goal-quiet">
          The work is kept on its own branch, <span className="goal-mono">{branch}</span>.
        </p>
      )}
    </section>
  )
}

export function GoalFiles({ files, left }: { files: readonly GoalFile[]; left: number }) {
  return (
    <ul className="goal-files">
      {files.map(({ path, added, removed }) => (
        <li key={path}>
          <span className="goal-mono">{path}</span>
          <span className="goal-quiet">
            {added === null || removed === null
              ? 'not a text'
              : [`+${added}`, removed ? `−${removed}` : ''].filter(Boolean).join(' ')}
          </span>
        </li>
      ))}
      {left > 0 && (
        <li className="goal-quiet">
          {left} more {left === 1 ? 'file' : 'files'}
        </li>
      )}
    </ul>
  )
}
