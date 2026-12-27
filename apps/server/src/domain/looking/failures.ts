import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// What went wrong and wasn't put right since. The morning's brief and the Reports of a phone read this one list.

const RowSchema = z.object({
  id: z.string(),
  title: z.string(),
  agentId: z.string().nullable(),
  roomId: z.string().nullable(),
  jobId: z.string().nullable(),
  count: z.number().default(1),
  at: z.string(),
  /** In Score's words or its agent's, uncut; null: nobody said why. */
  why: z.string().nullable(),
})
export interface Failure extends z.infer<typeof RowSchema> {
  kind: 'task' | 'job' | 'recipe'
}

/** After `since`: a task whose last word is a failure, a repeating job, a recipe. */
export function failures(sqlite: DatabaseSync, since: string): Failure[] {
  const read = (kind: Failure['kind'], sql: string): Failure[] =>
    z
      .array(RowSchema)
      .parse(sqlite.prepare(sql).all(since))
      .map((row) => ({ ...row, kind }))
  return [
    ...read(
      'task',
      `SELECT t.id, t.title, t.assignee AS agentId, t.room_id AS roomId, NULL AS jobId, a.at, a.text AS why FROM score_tasks t
       JOIN score_task_activity a ON a.task_id = t.id
       WHERE a.kind = 'fail' AND a.at > ? AND t.need IS NOT 'question' AND t.status NOT IN ('done', 'archived')
         AND a.n = (SELECT max(n) FROM score_task_activity WHERE task_id = t.id AND kind IN ('finish', 'fail', 'begin'))
       ORDER BY a.at, t.n`,
    ),
    ...read(
      'job',
      // One line for a job, however often it was: with the chat, the time and the reason of the last time.
      `SELECT 'fire:' || f.repeating_id AS id, j.title, j.agent_id AS agentId, j.room_id AS roomId, f.job_id AS jobId,
         COUNT(*) AS count, f.noted_at AS at, f.reason AS why, MAX(f.due_at) AS last
       FROM score_fires f JOIN score_repeating j ON j.id = f.repeating_id
       WHERE f.outcome = 'failed' AND f.noted_at > ? AND j.removed_at IS NULL GROUP BY f.repeating_id ORDER BY last`,
    ),
    ...read(
      'recipe',
      `SELECT 'recipe:' || s.workflow_id AS id, d.name AS title, NULL AS agentId, s.room_id AS roomId, NULL AS jobId,
         s.last_at AS at, s.last_reason AS why
       FROM recipe_schedules s JOIN workflow_definitions d ON d.id = s.workflow_id
       WHERE s.last_outcome = 'failed' AND s.last_at > ? ORDER BY d.name`,
    ),
  ]
}
