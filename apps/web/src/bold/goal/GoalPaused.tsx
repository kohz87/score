import type { AgentSummary, GoalView } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { actOnGoal } from './goal-queries.ts'
import { toMessageBox } from './use-goal-form.ts'
import { GoalTree } from './GoalTree.tsx'
import { PAUSED } from './goal-words.ts'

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
      {note && <p className="goal-words">{note}</p>}
      {goal.parts.length > 0 && <GoalTree parts={goal.parts} agents={agents} paused />}
      {reason === 'brake' && (
        <p className="goal-paused-sub">You can write below what it should try.</p>
      )}
      {goal.offers.noStart && <p>{goal.offers.noStart}</p>}
      <div className="goal-acts">
        {!goal.offers.noStart && (
          <button
            type="button"
            className="btn goal-go"
            disabled={busy}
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
      {error && (
        <p className="goal-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
