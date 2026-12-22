import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { closeJobNow } from '../exchanges/job-life.ts'
import { OPEN_EXCHANGE } from '../exchanges/row-reads.ts'

// 3.39.0 (decision 187): a trigger set to "close the job when the lead has answered" closes its job once a turn leaves it
// waiting on the person with nothing else open, so the team room's next queued call starts (the queue listens for a job
// that closed). Only a clean finish closes it: a failed or stopped turn, a hand-off or review still going, a question
// waiting for the person, any other run of the job (a summary included), a plan waiting for Start plan or a report-back
// keep the job open for the person, as every other job is.

const JobSchema = z.object({
  state: z.string(),
  report_back: z.string().nullable(),
  close_when_answered: z.number().int(),
  mode: z.string(),
})

/**
 * Called after a completed turn (`settling`, still counted as running until it settles) has set the job's state;
 * returns the close's events, or nothing. A trigger deleted after its call keeps its setting for the job it started.
 */
export function closeIfAnswered(
  sqlite: DatabaseSync,
  jobId: string,
  settling: string,
  now: string,
): DomainEventDraft[] {
  const found = sqlite
    .prepare(
      `SELECT j.state, j.report_back, t.close_when_answered, t.report_back AS mode FROM jobs j
         JOIN triggers t ON t.id = json_extract(j.source, '$.triggerId')
       WHERE j.id = ? AND j.is_default = 0 AND j.deleted_at IS NULL AND j.closed_at IS NULL`,
    )
    .get(jobId)
  if (found === undefined) return []
  const job = JobSchema.parse(found)
  if (job.close_when_answered !== 1 || job.state !== 'waiting_on_you') return []
  // Report-back needs the job (it is a turn of its own, started from the job): such a trigger's jobs stay open.
  const mode = z.object({ mode: z.string() }).safeParse(JSON.parse(job.mode))
  if (!mode.success || mode.data.mode !== 'off' || job.report_back !== null) return []
  const open = sqlite
    .prepare(
      `SELECT 1 FROM exchanges WHERE job_id = ? AND ${OPEN_EXCHANGE}
       UNION ALL SELECT 1 FROM agent_questions WHERE job_id = ? AND status = 'pending'
       UNION ALL SELECT 1 FROM message_runs WHERE job_id = ? AND turn_id != ? AND state IN ('pending', 'active')
       LIMIT 1`,
    )
    .get(jobId, jobId, jobId, settling)
  if (open) return []
  return closeJobNow(sqlite, jobId, now)
}
