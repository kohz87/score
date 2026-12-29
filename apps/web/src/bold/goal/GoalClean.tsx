import type { GoalWork } from '@score/contract'
import { useState } from 'react'
import { ApiError, apiFetch } from '../../data/api.ts'
import { GoalOldCopy } from './GoalOldCopy.tsx'
import { requestPlace } from '../room/press-guard.ts'
import './goal-work.css'

/**
 * A new copy for the chat's next goal, when a commit of this one holds what may not go on (decision 247), and the way to a copy that a
 * later goal couldn't go on in.
 */
export function GoalClean({
  goalId,
  copy,
  paused = false,
}: {
  goalId: string
  copy: GoalWork['copy']
  /** It hasn't ended yet, and would with this. */
  paused?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  if (!copy?.startClean) return null
  if (copy.replaced)
    return (
      <div className="goal-home" role="group" aria-label="Old copy">
        <div>
          <b>Old copy</b>
          <p className="goal-quiet">
            A later goal in this chat has a new copy, as the project folder or its main branch is
            another one now.
          </p>
          <GoalOldCopy goalId={goalId} />
        </div>
      </div>
    )
  const start = () => {
    setBusy(true)
    setProblem(null)
    apiFetch(`goals/${encodeURIComponent(goalId)}/start-clean`, { method: 'POST', body: '{}' })
      .catch((error: unknown) =>
        setProblem(error instanceof ApiError ? error.message : 'That didn’t work. Try again.'),
      )
      .finally(() => setBusy(false))
  }
  return (
    <div className="goal-home" role="group" aria-label="Start clean">
      <div>
        <b>Start clean</b>
        {copy.startClean === 'done' ? (
          <>
            <p className="goal-quiet" role="status">
              The next goal in this chat begins in a new copy.
            </p>
            <GoalOldCopy goalId={goalId} />
          </>
        ) : (
          <p className={paused ? 'goal-paused-sub' : 'goal-quiet'}>
            {paused && 'Ends this goal. '}The next one in this chat begins in a new copy without
            these commits. The old copy is kept.
          </p>
        )}
        {problem !== null && (
          <p className="goal-error" role="alert">
            {problem}
          </p>
        )}
      </div>
      {copy.startClean === 'offered' && (
        <div className="goal-home-acts" ref={requestPlace(`goal-clean:${goalId}`)}>
          <button type="button" className="btn sm" disabled={busy} onClick={start}>
            Start clean
          </button>
        </div>
      )}
    </div>
  )
}
