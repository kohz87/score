import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { asksAfterOutside } from '../main-agent/may-start.ts'
import { needTask, parentsOf } from './rows.ts'

// Who began a chain of tasks (decision 229). What began its first task began all of it, however long it is: a task that goes on
// by itself after one that a schedule or something outside began is no more the person's own work than that one.

/**
 * From the tasks before it, the most careful one, once the last of them is over. Its time, if it came, counts from now. True: words
 * from outside stand in what they left, and an agent planned this one, so it asks for the person's Start now (decision 230).
 */
export function carryStart(sqlite: DatabaseSync, id: string, now: string): boolean {
  if (parentsOf(sqlite, id).some((parent) => parent.open === 1)) return false
  sqlite
    .prepare(
      `UPDATE score_tasks SET due_at = iif(due_at IS NULL, NULL, ?2), began = (
         SELECT t.began FROM score_tasks t WHERE t.began IS NOT NULL
           AND (t.id = ?1 OR t.id IN (SELECT depends_on FROM score_task_links WHERE task_id = ?1))
         ORDER BY t.began = 'outside' DESC LIMIT 1) WHERE id = ?1`,
    )
    .run(id, now)
  return asksForStart(sqlite, id, now)
}

/** Only the last part of it, for a task that is ready already: a comment may have brought such words since. */
export function asksForStart(sqlite: DatabaseSync, id: string, now: string): boolean {
  if (!asksAfterOutside(sqlite, needTask(sqlite, id))) return false
  sqlite
    .prepare(
      `UPDATE score_tasks SET wanted = 0, asks_start = 'outside', due_at = NULL, updated_at = ?,
         status = iif(status = 'ready', 'todo', status) WHERE id = ?`,
    )
    .run(now, id)
  return true
}

const StartSchema = z.object({ n: z.int(), how: z.enum(['schedule', 'outside']) })
/** `n`: of the task before it that begins the chain; null: its own time does. */
export type StartsAlone = { n: number | null; how: 'schedule' | 'outside' }

/** How the task will begin when no person starts it at that moment, as things stand; null: a person begins it. */
export function startsAlone(sqlite: DatabaseSync, id: string): StartsAlone | null {
  const timed =
    sqlite.prepare('SELECT 1 FROM score_tasks WHERE id = ? AND start_at IS NOT NULL').get(id) !==
    undefined
  if (!timed && !parentsOf(sqlite, id).some((parent) => parent.open === 1)) return null
  // One that has begun says itself who began it; one that is blocked goes on only when the person says so.
  const row = sqlite
    .prepare(
      `WITH RECURSIVE up(id) AS (SELECT depends_on FROM score_task_links WHERE task_id = ?
         UNION SELECT l.depends_on FROM up JOIN score_tasks t ON t.id = up.id AND t.status IN ('todo', 'ready', 'scheduled', 'blocked')
           JOIN score_task_links l ON l.task_id = up.id)
       SELECT t.n, iif(t.began = 'outside', 'outside', 'schedule') AS how FROM up JOIN score_tasks t ON t.id = up.id
       WHERE t.start_at IS NOT NULL OR (t.began IS NOT NULL AND t.wanted = 1 AND t.status != 'blocked')
       ORDER BY how = 'outside' DESC, t.n LIMIT 1`,
    )
    .get(id)
  const chain = row === undefined ? null : StartSchema.parse(row)
  return timed && chain?.how !== 'outside' ? { n: null, how: 'schedule' } : chain
}

/** Those that wait for it and haven't begun, over any number of tasks. */
export const waitingBehind = (sqlite: DatabaseSync, id: string): string[] =>
  sqlite
    .prepare(
      `WITH RECURSIVE down(id) AS (SELECT ?
         UNION SELECT l.task_id FROM down JOIN score_task_links l ON l.depends_on = down.id
           JOIN score_tasks t ON t.id = l.task_id AND t.status IN ('todo', 'ready', 'scheduled', 'blocked'))
       SELECT t.id FROM down JOIN score_tasks t ON t.id = down.id WHERE t.id != ?1 ORDER BY t.n`,
    )
    .all(id)
    .map((row) => String(row['id']))
