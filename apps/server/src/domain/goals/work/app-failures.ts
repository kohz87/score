import type { DatabaseSync } from 'node:sqlite'
import { short } from './words.ts'

// The app of a goal that doesn't start (decision 251): the second time in a row the goal waits for the person, instead of trying for
// ever. The runner reads it; a start that works, and "Go on", begin anew.

export const APP_FAILURES = 2

export function noteAppFailure(sqlite: DatabaseSync, goalId: string, why: string): void {
  sqlite
    .prepare(
      `INSERT INTO goal_app_failures (goal_id, times, note) VALUES (?, 1, ?)
       ON CONFLICT (goal_id) DO UPDATE SET times = times + 1, note = excluded.note`,
    )
    .run(goalId, short(why, 400))
}
export const appWorks = (sqlite: DatabaseSync, goalId: string): void =>
  void sqlite.prepare('DELETE FROM goal_app_failures WHERE goal_id = ?').run(goalId)

/** What the person reads when it is enough; null: it may go on. */
export function appStuck(sqlite: DatabaseSync, goalId: string): string | null {
  const row = sqlite
    .prepare('SELECT note FROM goal_app_failures WHERE goal_id = ? AND times >= ?')
    .get(goalId, APP_FAILURES)
  return row === undefined ? null : `Twice in a row: ${String(row['note'])}`
}
