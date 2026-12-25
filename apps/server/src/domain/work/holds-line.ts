import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// Which job the next work of a chat waits for (RT.U3-18). One job at a time, but a call of an outside app that broke off waits
// for a person's Try again, and nobody in the app can press that: it stays open where it is and gives way.

/** An SQL condition: this job (`j`) was started by a trigger's call. A source without a kind is one (see `JobSourceSchema`). */
export const FROM_TRIGGER_SQL = `j.source IS NOT NULL AND COALESCE(json_extract(j.source, '$.kind'), 'trigger') = 'trigger'`

const TURNS = `message_runs t LEFT JOIN runs r ON r.id = t.run_id LEFT JOIN messages m ON m.id = t.message_id
  WHERE t.job_id = j.id AND t.purpose IS NULL`

/**
 * SQL: the last thing the job's agents were to do didn't end well. The turn that ended last counts; one that never began has no
 * run, and its notice says when it ended. One that a Stop took out of the queue left neither: it counts until another begins.
 */
const BROKE_OFF = `(COALESCE((SELECT t.state = 'failed' OR COALESCE(r.status != 'completed', 0) FROM ${TURNS}
      AND COALESCE(r.id, m.id) IS NOT NULL
      ORDER BY COALESCE(r.ended_at, m.created_at) DESC, t.rowid DESC LIMIT 1), 0)
    OR EXISTS (SELECT 1 FROM message_runs s WHERE s.job_id = j.id AND s.purpose IS NULL AND s.state = 'failed'
      AND s.rowid > (SELECT COALESCE(max(t.rowid), 0) FROM ${TURNS} AND COALESCE(r.id, m.id) IS NOT NULL)))`

/**
 * An SQL condition: the job (`j`) is open and keeps the next one of its chat waiting. Only a call gives way: when its last turn
 * failed, was interrupted or stopped, or an exchange of it is paused (a spending cap, a turn that failed), and nothing of it
 * runs, is queued or asks. A task that waits for work it gave out gives way as well (RT.U5-6): that work may need this chat. An approval needs no look of its own: its turn is active for as long as it waits.
 */
export const HOLDS_LINE_SQL = `(j.is_default = 0 AND j.deleted_at IS NULL AND j.state IN ('open', 'working', 'waiting_on_you')
  AND NOT EXISTS (SELECT 1 FROM score_tasks k WHERE k.job_id = j.id AND k.status = 'running' AND k.waits = 1)
  AND NOT (${FROM_TRIGGER_SQL} AND j.recipe_ref IS NULL
    AND NOT EXISTS (SELECT 1 FROM message_runs t WHERE t.job_id = j.id AND t.state IN ('pending', 'active'))
    AND NOT EXISTS (SELECT 1 FROM agent_questions q WHERE q.job_id = j.id AND q.status = 'pending')
    AND (EXISTS (SELECT 1 FROM exchanges e WHERE e.job_id = j.id AND e.state IN ('paused_budget', 'waiting_on_you'))
      OR ${BROKE_OFF})))`

const IdsSchema = z.array(z.object({ id: z.string() }))

/** The open approvals and questions that keep the waiting calls of a chat from starting: those of the job that holds its line. */
export function heldBy(sqlite: DatabaseSync, roomId: string): string[] {
  const holding = `SELECT j.id FROM jobs j JOIN rooms o ON o.id = j.room_id
    WHERE j.room_id = ?1 AND (o.role != 'direct' OR (${FROM_TRIGGER_SQL})) AND ${HOLDS_LINE_SQL}`
  return IdsSchema.parse(
    sqlite
      .prepare(
        `SELECT q.id FROM agent_questions q WHERE q.status = 'pending' AND q.job_id IN (${holding})
         UNION ALL SELECT a.id FROM approvals a JOIN message_runs t ON t.run_id = a.run_id
           WHERE a.status = 'pending' AND a.visible = 1 AND t.job_id IN (${holding})`,
      )
      .all(roomId),
  ).map(({ id }) => id)
}
