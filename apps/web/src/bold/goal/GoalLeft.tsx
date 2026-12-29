import type { AgentSummary, GoalView } from '@score/contract'
import { useId, useState } from 'react'
import { ApiError } from '../../data/api.ts'
import { requestPlace } from '../room/press-guard.ts'
import { actOnGoal, takeOver } from './goal-queries.ts'
import { GoalTree } from './GoalTree.tsx'
import { toMessageBox } from './use-goal-form.ts'

const LEFT = { room: 'left the room', team: 'was removed from the team' } as const

/** Whoever started a room's goal has left, so it stands still until the person says who has it now (decision 257). */
export function GoalLeft({
  goal,
  left,
  agents,
  onChange,
}: {
  goal: GoalView
  left: NonNullable<NonNullable<GoalView['room']>['left']>
  agents: readonly AgentSummary[]
  onChange: () => void
}) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (run: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    run()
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
        {left.name} {LEFT[left.from]}, so the goal paused
      </h2>
      <p>
        {goal.agents.length > 0
          ? 'It had the goal first. Who takes over?'
          : 'It had the goal first, and nobody else is on the card. Add somebody there, or end the goal.'}
      </p>
      {goal.parts.length > 0 && <GoalTree parts={goal.parts} agents={agents} on={goal} paused />}
      <p className="goal-paused-sub">What is saved so far stays.</p>
      <div className="goal-acts" ref={requestPlace(`goal-left:${goal.id}:${left.agentId}`)}>
        {goal.agents.map(({ agentId, name }, index) => (
          <button
            key={agentId}
            type="button"
            className={index === 0 ? 'btn goal-go' : 'btn ghost'}
            disabled={busy}
            onClick={() => act(() => takeOver(goal.id, agentId))}
          >
            Let {name} go on
          </button>
        ))}
        {goal.agents.length === 0 && (
          <button type="button" className="btn ghost" onClick={onChange}>
            Change the goal
          </button>
        )}
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => act(() => actOnGoal(goal.id, 'end'))}
        >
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
