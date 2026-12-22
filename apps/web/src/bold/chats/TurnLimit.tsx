import { JobSchema, type Job } from '@score/contract'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { apiFetch } from '../../data/api.ts'
import { changeCachedJob } from '../room/room-queries.ts'

const START = '40'
const MAX = 1000

/** "No turn limit", or the limit the person chose with what is used of it. */
export function turnLimitText(job: Pick<Job, 'jobTurnLimit' | 'exchangeBudget' | 'turnsUsed'>) {
  if (job.jobTurnLimit !== null)
    return `Turn limit: ${job.turnsUsed ?? 0} of ${job.jobTurnLimit} used`
  if (job.exchangeBudget !== null)
    return `Turn limit: ${job.exchangeBudget} for each back-and-forth`
  return 'No turn limit'
}

/** Decision 197: a running job's turn limit, set, changed or taken off. A new limit counts from the moment it is set. */
export function TurnLimit({ job }: { job: Job }) {
  const client = useQueryClient()
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (job.state === 'closed' || job.state === 'done') return null
  const limited = job.jobTurnLimit !== null || job.exchangeBudget !== null
  const turns = Number(draft)
  const valid = Number.isInteger(turns) && turns >= 1 && turns <= MAX

  async function save(jobTurnLimit: number | null) {
    setBusy(true)
    setError(null)
    try {
      const changed = JobSchema.parse(
        await apiFetch(`jobs/${encodeURIComponent(job.id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ jobTurnLimit }),
        }),
      )
      changeCachedJob(client, changed, 'upsert')
      setDraft(null)
    } catch {
      setError('Couldn’t change the turn limit. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="bold-thread-recipe-actions" role="group" aria-label="Turn limit">
      <span className="small">{turnLimitText(job)}</span>
      {draft === null ? (
        <>
          <button
            type="button"
            className="btn sm ghost"
            disabled={busy}
            onClick={() => setDraft(START)}
          >
            {limited ? 'Change the limit' : 'Set a limit'}
          </button>
          {limited && (
            <button
              type="button"
              className="btn sm ghost"
              disabled={busy}
              onClick={() => void save(null)}
            >
              Take it off
            </button>
          )}
        </>
      ) : (
        <>
          <label className="small">
            Pause after this many more turns{' '}
            <input
              type="number"
              className="field"
              min={1}
              max={MAX}
              value={draft}
              aria-invalid={!valid}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn sm"
            disabled={busy || !valid}
            onClick={() => void save(turns)}
          >
            {busy ? 'Saving…' : 'Set the limit'}
          </button>
          <button
            type="button"
            className="btn sm ghost"
            disabled={busy}
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </>
      )}
      {error && (
        <span className="small" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
