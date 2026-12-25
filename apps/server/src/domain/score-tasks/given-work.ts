import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { TaskRow } from './rows.ts'

// The work a task gave to others (RT.U5-6): it ends only after that work has come back, or was left, unless its agent said that
// it doesn't wait. Read from what is stored, so it doesn't matter who asks or when.

/** The endings the giver hears of; `tell.ts` tells them. */
export const NEWS_KINDS =
  "('finish', 'fail', 'block', 'stop', 'leave', 'skipped', 'complete', 'archive', 'request_review')"
/** SQL: this task (`t`) rests: nothing of it runs, and nothing starts it but a person. */
export const RESTS = `(t.status IN ('review', 'blocked', 'done', 'archived')
  OR (t.status IN ('todo', 'scheduled') AND t.wanted = 0 AND t.asks_start IS NULL))`

const Keys = z.array(z.object({ n: z.int() }))

/** The tasks this one's job gave out in its newest try that haven't come back yet, as people see them (`T-4`). */
export function outstanding(
  sqlite: DatabaseSync,
  { job_id: job, started_at: since }: Pick<TaskRow, 'job_id' | 'started_at'>,
): string[] {
  if (job === null) return []
  return Keys.parse(
    sqlite
      .prepare(
        `SELECT t.n FROM passed_tasks p JOIN score_tasks t ON t.id = p.task_id
         WHERE p.job_id = ? AND t.created_at >= ? AND (NOT ${RESTS} OR t.asks_giver = 1 OR p.told < coalesce(
           (SELECT max(n) FROM score_task_activity WHERE task_id = t.id AND kind IN ${NEWS_KINDS}), 0))
         ORDER BY t.n`,
      )
      .all(job, since ?? ''),
  ).map(({ n }) => `T-${n}`)
}
