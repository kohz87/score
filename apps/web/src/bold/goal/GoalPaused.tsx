import type { AgentSummary, GoalView } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { useTouchPhone } from '../../data/use-media.ts'
import { requestPlace } from '../room/press-guard.ts'
import { GoalAnswer } from './GoalAnswer.tsx'
import { GoalClean } from './GoalClean.tsx'
import { GoalGit } from './GoalGit.tsx'
import { GoalNamed } from './GoalNamed.tsx'
import { actOnGoal } from './goal-queries.ts'
import { toMessageBox } from './use-goal-form.ts'
import { GoalTree } from './GoalTree.tsx'
import { clock, PAUSED, PAUSED_THEN } from './goal-words.ts'
import { useGoalWork } from './goal-work-queries.ts'
import { useGoalGit } from './use-goal-git.ts'

/** A goal that stands still: why, and what the person can do about it. */
export function GoalPaused({
  goal,
  agents,
  onChange,
}: {
  goal: GoalView
  agents: readonly AgentSummary[]
  onChange: () => void
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { reason, note } = goal.paused!
  const [opened] = useState(() => Date.now())
  const work = useGoalWork(
    reason === 'limit' || reason === 'problem' || reason === 'asks' ? goal.id : null,
  )
  /** There the row under it says what to do, and the note names a button that isn't there. */
  const phone = useTouchPhone()
  /** Without a copy it may be the folder's Git that is missing. */
  const git = useGoalGit(
    goal,
    goal.orders.starts,
    reason === 'problem' && work !== null && work.copy === null,
  )
  const then = git.missing || git.done ? null : PAUSED_THEN[reason]
  const resets = reason === 'limit' ? work?.waitsUntil : null
  const act = (what: 'go-on' | 'end') => {
    setBusy(true)
    setError(null)
    actOnGoal(goal.id, what)
      .then(toMessageBox)
      .catch((failure: unknown) =>
        setError(failure instanceof ApiError ? failure.message : 'That didn’t work. Try again.'),
      )
      .finally(() => setBusy(false))
  }
  return (
    <section
      className="goal-paused"
      data-protected="flex"
      data-decision
      aria-labelledby={`${id}-title`}
    >
      <h2 id={`${id}-title`} tabIndex={-1} data-goal-title>
        {PAUSED[reason]}
      </h2>
      {resets && Date.parse(resets) > opened && <p>It resets at {clock(resets)}.</p>}
      {note &&
        !(phone && git.missing) &&
        (git.done ? (
          <p className="goal-instead" data-was={note}>
            <span>“Go on” begins the goal.</span>
          </p>
        ) : (
          <p className="goal-words">{note}</p>
        ))}
      {(git.done || git.missing || git.wasShown) && <GoalGit goalId={goal.id} state={git} />}
      {/* The question may speak of what only stands there. */}
      {reason === 'asks' && work && (
        <GoalAnswer goalId={goal.id} answer={null} title={null} chat={work.chat} />
      )}
      <GoalNamed goalId={goal.id} files={work?.held ?? []} held />
      {goal.parts.length > 0 && <GoalTree parts={goal.parts} agents={agents} on={goal} paused />}
      {then && <p className="goal-paused-sub">{then}</p>}
      {goal.offers.noStart && <p>{goal.offers.noStart}</p>}
      <div className="goal-acts" ref={requestPlace(`goal-paused:${goal.id}:${goal.paused!.at}`)}>
        {!goal.offers.noStart && (
          <button
            type="button"
            className="btn goal-go"
            disabled={busy || git.missing}
            onClick={() => act('go-on')}
          >
            Go on
          </button>
        )}
        <button type="button" className="btn ghost" onClick={onChange}>
          Change the goal
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => act('end')}>
          End the goal
        </button>
      </div>
      <GoalClean goalId={goal.id} copy={work?.copy ?? null} paused />
      {error && (
        <p className="goal-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
