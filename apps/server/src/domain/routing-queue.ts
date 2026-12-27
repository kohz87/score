import type { DatabaseSync } from 'node:sqlite'
import { eachRow, rowsOf, type Troubles } from '../db/row-by-row.ts'
import { lateBefore } from './score-tasks/start.ts'
import { MessageRunSchema, type MessageRun } from './message-runs.ts'
import { FROM_TRIGGER_SQL } from './work/holds-line.ts'

/**
 * What outside apps ask of an agent is a line of its own in that agent's chat, so that the person's talk there never waits for
 * it, nor it for them (RT.U3-16). One line for all calls: a call tried again waits while a later one is at work (RT.U3-18). 0 for
 * every other turn: those of one agent in one room go one after the other. Each such job has its own session, so the two lines
 * never write to the same one.
 */
const lineOf = (turn: string) => `EXISTS (SELECT 1 FROM jobs j JOIN rooms r ON r.id = j.room_id
  WHERE j.id = ${turn}.job_id AND r.role = 'direct' AND ${FROM_TRIGGER_SQL})`

/** What a person wrote goes before what agents wait for (RT.U3-17), then the oldest. */
const ORDER = (turn: string) => `(${turn}.hop > 0 OR ${turn}.purpose IS NOT NULL)`

/**
 * The turns that may start now, the person's first: one per (room, agent) and line, none that is paused or held, and none that
 * would begin a task whose time was missed by too much (`score-tasks/late.ts` takes that one back).
 */
export function queuedTurns(
  sqlite: DatabaseSync,
  now = new Date().toISOString(),
  troubles?: Troubles,
): MessageRun[] {
  // One that can't be read doesn't keep those behind it waiting either: the queue is read again without it.
  for (const bad: string[] = []; ;) {
    const found = rowsOf(
      sqlite.prepare(
        `
        SELECT q.* FROM message_runs q WHERE q.state = 'pending' AND q.orchestration_attempt_id IS NULL
          AND q.turn_id NOT IN (SELECT value FROM json_each(?2)) AND NOT EXISTS (
          SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = q.agent_id AND l.state != 'ready'
        ) AND NOT EXISTS (
          SELECT 1 FROM team_state WHERE paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM agent_pauses held WHERE held.agent_id = q.agent_id
        ) AND NOT EXISTS (
          SELECT 1 FROM briefs paused WHERE paused.id = q.chain_id AND paused.paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs active WHERE active.room_id = q.room_id AND active.agent_id = q.agent_id AND active.state = 'active'
            AND ${lineOf('active')} IS ${lineOf('q')}
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs earlier WHERE earlier.room_id = q.room_id AND earlier.agent_id = q.agent_id
            AND earlier.state = 'pending' AND (${ORDER('earlier')}, earlier.created_at, earlier.rowid) < (${ORDER('q')}, q.created_at, q.rowid)
            AND ${lineOf('earlier')} IS ${lineOf('q')}
            AND earlier.turn_id NOT IN (SELECT value FROM json_each(?2))
            AND NOT EXISTS (
              SELECT 1 FROM briefs held WHERE held.id = earlier.chain_id AND held.paused_at IS NOT NULL
            )
        ) AND NOT EXISTS (
          SELECT 1 FROM score_tasks late WHERE late.message_id = q.chain_id AND q.parent_message_id = q.chain_id AND late.due_at < ?1
        ) ORDER BY ${ORDER('q')}, q.created_at, q.rowid`,
      ),
      lateBefore(now),
      JSON.stringify(bad),
    )
    const idOf = (row: Record<string, unknown>) => String(row['turn_id'])
    const turns = eachRow(
      found,
      (row) => `Turn ${idOf(row)}`,
      (row) => [MessageRunSchema.parse(row)],
      troubles,
    )
    if (turns.length === found.length) return turns
    const read = new Set(turns.map((turn) => turn.turn_id))
    bad.push(...found.map(idOf).filter((id) => !read.has(id)))
  }
}
