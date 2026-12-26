import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { somethingOpen } from '../work/close-work.ts'
import type { TaskRow } from './rows.ts'

// What belongs to a task (RT.R5-5). In a group chat that is its job. A Direct chat's job is the chat's one thread with all
// ordinary talk in it, so there it is only what follows from the task's opening message. A room summary never belongs.

const IdSchema = z.object({ id: z.string() })

/** The task whose newest try the run works on, whatever its state is now; null for any other run. */
export function taskOfRun(sqlite: DatabaseSync, runId: string): string | null {
  const row = sqlite
    .prepare(
      `SELECT t.id FROM message_runs m JOIN jobs j ON j.id = m.job_id JOIN score_tasks t ON t.job_id = m.job_id
       WHERE m.run_id = ? AND m.purpose IS NULL AND (j.is_default = 0 OR m.chain_id = t.message_id)`,
    )
    .get(runId)
  return row === undefined ? null : IdSchema.parse(row).id
}

type Work = Pick<TaskRow, 'job_id' | 'message_id'>

/** The turns of the task's newest try, as an SQL condition on `message_runs m`; its values: job, then opening message. */
export const TURNS_OF = `m.job_id = ? AND m.purpose IS NULL
  AND (m.chain_id = ? OR (SELECT is_default FROM jobs WHERE id = m.job_id) = 0)`

/** Whether anything of the task still runs or waits, a hand-off that waits for the person included. */
export function workOpen(
  sqlite: DatabaseSync,
  { job_id: job, message_id: message }: Work,
): boolean {
  if (job === null || message === null) return false
  const thread = sqlite.prepare('SELECT is_default FROM jobs WHERE id = ?').get(job)
  if (thread?.['is_default'] === 0) return somethingOpen(sqlite, job, '')
  return (
    sqlite
      .prepare(
        `SELECT 1 FROM message_runs m WHERE ${TURNS_OF} AND m.state IN ('pending', 'active') LIMIT 1`,
      )
      .get(job, message) !== undefined
  )
}

/** The run of the turn that answers the task's opening message, once it has started. */
export function openingRun(sqlite: DatabaseSync, { message_id: message }: Work): string | null {
  const row = sqlite
    .prepare(
      `SELECT run_id AS id FROM message_runs WHERE chain_id = ?1 AND parent_message_id = ?1 AND run_id IS NOT NULL
       ORDER BY rowid LIMIT 1`,
    )
    .get(message)
  return row === undefined ? null : IdSchema.parse(row).id
}

/**
 * The job of the task's last try, when the next one goes on in it: the same agent in the same chat, so it knows what it did
 * (RT.U5-6). Null: it begins in a context of its own.
 */
export function jobToGoOnIn(
  sqlite: DatabaseSync,
  { id, assignee }: Pick<TaskRow, 'id' | 'assignee'>,
): string | null {
  const row = sqlite
    .prepare(
      `SELECT j.id FROM score_tasks t JOIN jobs j ON j.id = t.job_id JOIN rooms r ON r.id = j.room_id
       WHERE t.id = ?1 AND j.is_default = 0 AND j.deleted_at IS NULL
         AND (t.room_id = r.id OR (r.role = 'direct' AND r.lead_agent_id = ?2 AND NOT EXISTS (
           SELECT 1 FROM rooms o WHERE o.id = t.room_id)))
         AND ?2 = (SELECT agent_id FROM message_runs WHERE parent_message_id = t.message_id ORDER BY rowid LIMIT 1)`,
    )
    .get(id, assignee)
  return row === undefined ? null : IdSchema.parse(row).id
}
