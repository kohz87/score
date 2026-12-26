import type { TaskGaveOut } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { waitingBehind } from './chain.ts'
import { parentsOf, readTaskRow, type TaskRow } from './rows.ts'

// The work a task gave to others (RT.U5-6): it ends only after that work has come back, or was left, unless its agent said that
// it doesn't wait. Work that needs the person hasn't come back: they have its card, and the giver waits on without a word.
// Read from what is stored, so it doesn't matter who asks or when.

/** The endings the giver hears of; `tell.ts` tells them. */
export const NEWS_KINDS =
  "('finish', 'fail', 'block', 'late', 'stop', 'leave', 'skipped', 'complete', 'archive', 'request_review', 'reopen')"
/** SQL: this task (`t`) is over, or somebody put it away. One with a time still to come isn't. */
const OVER = `(t.status IN ('done', 'archived')
  OR (t.status IN ('todo', 'scheduled') AND t.wanted = 0 AND t.asks_start IS NULL))`
/**
 * SQL: there is something to tell the giver of this task (`t`, given as `p`). A chat hears also that its work needs the person now; a
 * task that waits for it hears only the end, and a question that it may answer.
 */
export const TO_TELL = `(${OVER} OR t.asks_giver = 1 OR (t.status IN ('review', 'blocked') AND NOT EXISTS (
  SELECT 1 FROM score_tasks o JOIN jobs j ON j.id = o.job_id AND j.is_default = 0 WHERE o.job_id = p.job_id AND o.status = 'running')))`

const Ids = z.array(z.object({ id: z.string() }))

/** The tasks this one's job gave out that haven't come back yet. One that waits for this task itself is none: it would never. */
function out(sqlite: DatabaseSync, { id, job_id: job }: Pick<TaskRow, 'id' | 'job_id'>): TaskRow[] {
  if (job === null) return []
  const behind = new Set(waitingBehind(sqlite, id))
  return Ids.parse(
    sqlite
      .prepare(
        `SELECT t.id FROM passed_tasks p JOIN score_tasks t ON t.id = p.task_id
         WHERE p.job_id = ? AND (NOT ${OVER} OR t.asks_giver = 1 OR p.told < coalesce(
           (SELECT max(n) FROM score_task_activity WHERE task_id = t.id AND kind IN ${NEWS_KINDS}), 0))
         ORDER BY t.n`,
      )
      .all(job),
  ).flatMap((row) => (behind.has(row.id) ? [] : (readTaskRow(sqlite, row.id) ?? [])))
}

/** As people see them (`T-4`). */
export const outstanding = (sqlite: DatabaseSync, task: Pick<TaskRow, 'id' | 'job_id'>): string[] =>
  out(sqlite, task).map(({ n }) => `T-${n}`)

/** The same with what each of them waits for, so that nobody wonders why the giver does nothing. */
export const gaveOut = (sqlite: DatabaseSync, task: TaskRow): TaskGaveOut[] =>
  out(sqlite, task).map((row) => ({
    ...{ id: row.id, key: `T-${row.n}`, at: row.start_at },
    after: parentsOf(sqlite, row.id).flatMap(({ n, open }) => (open === 1 ? [`T-${n}`] : [])),
    asks: row.asks_start !== null || row.status === 'blocked' || row.status === 'review',
    paused: row.status === 'scheduled',
  }))

/** The task whose waiting picture names this one; it is drawn anew when this one changes. */
export function waitingGiver(sqlite: DatabaseSync, id: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT t.id FROM passed_tasks p JOIN score_tasks t ON t.job_id = p.job_id AND t.status = 'running' AND t.waits = 1
       WHERE p.task_id = ? AND t.id != p.task_id`,
    )
    .get(id)
  return row === undefined ? null : String(row['id'])
}
