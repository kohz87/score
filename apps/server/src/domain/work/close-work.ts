import type { DatabaseSync } from 'node:sqlite'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { closeJobNow } from '../exchanges/job-life.ts'
import { OPEN_EXCHANGE } from '../exchanges/row-reads.ts'
import { goalAtWork } from '../goals/at-work.ts'

/**
 * Whether anything of the job still runs or waits: an exchange, a question to the person, a goal, or another turn than
 * `settling` (a summary included). A card needs no look of its own: its turn is active for as long as it waits.
 */
export function somethingOpen(sqlite: DatabaseSync, jobId: string, settling: string): boolean {
  if (goalAtWork(sqlite, jobId)) return true
  return Boolean(
    sqlite
      .prepare(
        `SELECT 1 FROM exchanges WHERE job_id = ? AND ${OPEN_EXCHANGE}
         UNION ALL SELECT 1 FROM agent_questions WHERE job_id = ? AND status = 'pending'
         UNION ALL SELECT 1 FROM message_runs WHERE job_id = ? AND turn_id != ? AND state IN ('pending', 'active')
         LIMIT 1`,
      )
      .get(jobId, jobId, jobId, settling),
  )
}

/**
 * Closes the job of a schedule or a task once nothing of it is open, however it ended, so the chat's next call starts
 * (RT.R5-2): nobody may be there to close it. Called after its result or reason is stored, in the same transaction. A
 * Direct chat's thread, a trigger's job and a person's are never closed here. `settling`: the turn that is ending, when
 * it still counts as running.
 */
export function closeWork(
  sqlite: DatabaseSync,
  jobId: string,
  now: string,
  settling = '',
): DomainEventDraft[] {
  const ours = sqlite
    .prepare(
      `SELECT 1 FROM jobs WHERE id = ? AND is_default = 0 AND deleted_at IS NULL AND state NOT IN ('done', 'closed')
         AND json_extract(source, '$.kind') IN ('schedule', 'task')`,
    )
    .get(jobId)
  if (!ours || somethingOpen(sqlite, jobId, settling)) return []
  return closeJobNow(sqlite, jobId, now)
}
