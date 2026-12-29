import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { inChat, jobsOf, stands } from './lists.ts'
import { LIVE } from './turns.ts'

const FailureSchema = z.object({
  ...{ jobId: z.string(), agentId: z.string(), runId: z.string(), at: z.string() },
  status: z.string(),
  /** What its list belongs to; null: it kept none. */
  work: z.string().nullable(),
})
export type Failure = z.infer<typeof FailureSchema>

/** SQL: `n`, another turn of the chat of `f`. */
const OTHER = `n.job_id IN ${jobsOf('f.job_id')} AND ${inChat('n')}`

/**
 * What failed in this chat, or in all of them, and is still news (decision 260): nobody opened the chat since, the agent has begun
 * nothing newer there, and the exchange it was of didn't end well after it. That another agent did its own part well says nothing of this
 * one. A goal at work says itself what became of it, and one that was met or put away needs no more.
 */
export const failuresOf = (sqlite: DatabaseSync, jobId?: string): Failure[] =>
  z.array(FailureSchema).parse(
    sqlite
      .prepare(
        `SELECT f.job_id AS jobId, f.agent_id AS agentId, f.run_id AS runId, f.failed_at AS at, r.status,
           (SELECT work FROM work_lists WHERE run_id = f.run_id) AS work
         FROM chat_failures f CROSS JOIN runs r ON r.id = f.run_id CROSS JOIN message_runs m ON m.run_id = f.run_id
         WHERE ${jobId === undefined ? '' : 'f.job_id = ?1 AND'} m.stop_requested_at IS NULL AND ${stands('m')}
           AND NOT EXISTS (SELECT 1 FROM goal_steps s JOIN goals g ON g.id = s.goal_id
             WHERE s.turn_id = m.turn_id AND (g.state != 'ended' OR g.outcome != 'not_met'))
           AND NOT EXISTS (SELECT 1 FROM message_runs n LEFT JOIN runs q ON q.id = n.run_id
             WHERE ${OTHER} AND n.agent_id = f.agent_id AND n.state IN ('pending', 'active') AND (q.id IS NULL OR q.status IN ${LIVE}))
           AND NOT EXISTS (SELECT 1 FROM message_runs n CROSS JOIN runs q ON q.id = n.run_id
             WHERE ${OTHER} AND n.agent_id = f.agent_id AND (q.started_at, q.rowid) > (r.started_at, r.rowid) AND ${stands('n')})
           AND NOT EXISTS (SELECT 1 FROM exchanges x WHERE x.id = m.exchange_id AND x.state = 'done'
             AND x.outcome IN ('approved', 'answered', 'handed_off') AND x.updated_at >= f.failed_at)`,
      )
      .all(...(jobId === undefined ? [] : [jobId])),
  )

/** Whether something in one of the threads of this room failed and is still news. */
export const hasFailure = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare(
      'SELECT DISTINCT f.job_id FROM chat_failures f JOIN jobs j ON j.id = f.job_id WHERE j.room_id = ? AND j.deleted_at IS NULL',
    )
    .all(roomId)
    .some((row) => failuresOf(sqlite, String(row['job_id'])).length > 0)
