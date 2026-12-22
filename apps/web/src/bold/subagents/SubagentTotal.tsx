import { SUBAGENT_LIMITS, type Job } from '@score/contract'
import { useState } from 'react'
import { useSetJobSubagents } from './subagent-queries.ts'

/** Decision 197: a job's total of subagents, set, changed or taken off by the person while it runs. */
export function SubagentTotal({ job, total }: { job: Job; total: number | null }) {
  const save = useSetJobSubagents(job.id)
  const [draft, setDraft] = useState<string | null>(null)
  if (job.state === 'closed' || job.state === 'done') return null
  const number = Number(draft)
  const valid = Number.isInteger(number) && number >= 1 && number <= SUBAGENT_LIMITS.maxTotal
  const set = (maxTotal: number | null) =>
    save.mutate({ maxTotal }, { onSuccess: () => setDraft(null) })
  return (
    <div className="bold-thread-recipe-actions" role="group" aria-label="Subagents in total">
      {draft === null ? (
        <>
          <button
            type="button"
            className="btn sm ghost"
            disabled={save.isPending}
            onClick={() => setDraft(total === null ? '' : String(total))}
          >
            {total === null ? 'Set a total' : 'Change the total'}
          </button>
          {total !== null && (
            <button
              type="button"
              className="btn sm ghost"
              disabled={save.isPending}
              onClick={() => set(null)}
            >
              No limit
            </button>
          )}
        </>
      ) : (
        <>
          <label className="small">
            Pause at this many in the whole job{' '}
            <input
              className="field"
              inputMode="numeric"
              value={draft}
              aria-invalid={draft !== '' && !valid}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn sm"
            disabled={save.isPending || !valid}
            onClick={() => set(number)}
          >
            {save.isPending ? 'Saving…' : 'Set the total'}
          </button>
          <button
            type="button"
            className="btn sm ghost"
            disabled={save.isPending}
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </>
      )}
      {save.error && (
        <span className="small" role="alert">
          Couldn’t change the total. Try again.
        </span>
      )}
    </div>
  )
}
