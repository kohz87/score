import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { MessageRunSchema, type MessageRun } from './message-runs.ts'

/** What a person wrote goes before what agents wait for (RT.U3-17), then the oldest. */
const ORDER = (turn: string) => `(${turn}.hop > 0 OR ${turn}.purpose IS NOT NULL)`

/** The turns that may start now, the person's first: one per (room, agent), none that is paused or held. */
export function queuedTurns(sqlite: DatabaseSync): MessageRun[] {
  return z.array(MessageRunSchema).parse(
    sqlite
      .prepare(
        `
        SELECT q.* FROM message_runs q WHERE q.state = 'pending' AND q.orchestration_attempt_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM agent_lifecycle l WHERE l.agent_id = q.agent_id AND l.state != 'ready'
        ) AND NOT EXISTS (
          SELECT 1 FROM team_state WHERE paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM agent_pauses held WHERE held.agent_id = q.agent_id
        ) AND NOT EXISTS (
          SELECT 1 FROM briefs paused WHERE paused.id = q.chain_id AND paused.paused_at IS NOT NULL
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs active WHERE active.room_id = q.room_id AND active.agent_id = q.agent_id AND active.state = 'active'
        ) AND NOT EXISTS (
          SELECT 1 FROM message_runs earlier WHERE earlier.room_id = q.room_id AND earlier.agent_id = q.agent_id
            AND earlier.state = 'pending' AND (${ORDER('earlier')}, earlier.created_at, earlier.rowid) < (${ORDER('q')}, q.created_at, q.rowid)
            AND NOT EXISTS (
              SELECT 1 FROM briefs held WHERE held.id = earlier.chain_id AND held.paused_at IS NOT NULL
            )
        ) ORDER BY ${ORDER('q')}, q.created_at, q.rowid`,
      )
      .all(),
  )
}
