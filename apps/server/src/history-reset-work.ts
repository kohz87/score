import type { DatabaseSync } from 'node:sqlite'
import { nextFire } from './domain/schedule-next.ts'

// What `reset-history` does to Score's own tasks and repeating jobs (RT.R5-7), in its transaction. Plain Node imports this file
// too, so it says in SQL what the server's own modules say, and leaves to them what the next start does anyway.

export const RESET = 'Score’s work history was reset.'

interface Job {
  id: string
  schedule: string
  timezone: string
  anchor_at: string
  last: string | null
}

export function resetOwnWork(sqlite: DatabaseSync, nowIso: string): void {
  // The answer that `tasks.block` would have left. The next start ends these tasks by it, before anything else may start, and
  // closes their jobs (`score-tasks/ending.ts`); an answer the agent gave before the reset no longer counts.
  sqlite
    .prepare("UPDATE score_tasks SET answer = ? WHERE status = 'running'")
    .run(JSON.stringify({ kind: 'block', text: RESET }))
  // An open hand-off would keep the work open for ever: nobody takes it up any more. A Direct chat's one job holds other talk.
  sqlite
    .prepare(
      `UPDATE exchanges SET state = 'stopped', ended_reason = 'history_reset', updated_at = ?, version = version + 1
       WHERE state NOT IN ('done', 'stopped') AND job_id IN (
         SELECT id FROM jobs WHERE is_default = 0 AND id IN (
           SELECT job_id FROM score_tasks WHERE status = 'running'
           UNION SELECT job_id FROM score_fires WHERE outcome = 'started'))`,
    )
    .run(nowIso)
  // A time that waits in "Next up" was due before the reset.
  const waiting = "SELECT trigger_id, webhook_id FROM room_queue WHERE trigger_id GLOB 'rj_*'"
  for (const { trigger_id, webhook_id } of sqlite.prepare(waiting).all())
    sqlite
      .prepare(
        `UPDATE score_fires SET outcome = 'skipped', reason = ?, noted_at = ?
         WHERE repeating_id = ? AND due_at = ? AND outcome = 'waiting'`,
      )
      .run(RESET, nowIso, trigger_id!, webhook_id!)
  sqlite.prepare("DELETE FROM room_queue WHERE trigger_id GLOB 'rj_*'").run()
  // Repeating jobs keep their schedule and go on from now. One set for a single time keeps that: if it has passed, it is noted
  // as missed.
  const jobs = sqlite
    .prepare(
      `SELECT id, schedule, timezone, anchor_at, (SELECT max(due_at) FROM score_fires WHERE repeating_id = r.id) AS last
       FROM score_repeating r WHERE enabled = 1 AND schedule NOT GLOB 'at *'`,
    )
    .all() as unknown as Job[]
  for (const { id, schedule, timezone, anchor_at, last } of jobs) {
    const after = new Date(last !== null && last > nowIso ? last : nowIso)
    const next = nextFire(schedule, timezone, after, new Date(anchor_at))
    if (next)
      sqlite
        .prepare('UPDATE score_repeating SET next_run_at = ?, updated_at = ? WHERE id = ?')
        .run(next.toISOString(), nowIso, id)
  }
}
