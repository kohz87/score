import type { DatabaseSync } from 'node:sqlite'
import { roomMembers } from '../../exchanges/actions.ts'
import { forgetCliSession } from '../../../runtimes/coding/store.ts'
import type { StepRow } from './store.ts'

// An agent from outside the room is on the card for this goal alone (decision 257). The goals of a chat share one work room and each
// agent its session there, so what a guest is given is cut to the goal it is on: the prompt here, the session at its first turn.

interface Turn {
  agent_id: string
  parent_message_id: string
}

/** The message that all turns of the goal answer, when this one is a guest's; null: it may know what its chat knows. */
export function guestOf(sqlite: DatabaseSync, turn: Turn): string | null {
  const row = sqlite
    .prepare(
      `SELECT g.room_id AS room FROM goal_work w JOIN goals g ON g.id = w.goal_id JOIN rooms r ON r.id = g.room_id
       WHERE w.message_id = ? AND r.kind != 'direct'`,
    )
    .get(turn.parent_message_id)
  if (row === undefined) return null
  return roomMembers(sqlite, String(row['room'])).includes(turn.agent_id)
    ? null
    : turn.parent_message_id
}

/** SQL: of these `messages` only those of a guest's goal. It takes `guestOf` three times. */
export const OF_THIS_GOAL = `(? IS NULL OR messages.id = ?
  OR messages.id IN (SELECT message_id FROM message_runs WHERE parent_message_id = ?))`

/** A guest begins each goal anew: its session may be of an earlier one, from here or from when it was a member. */
export function beginAsGuest(
  sqlite: DatabaseSync,
  step: Pick<StepRow, 'agent_id' | 'goal_id' | 'n'>,
  at: { jobId: string; messageId: string },
): void {
  const turn = { agent_id: step.agent_id, parent_message_id: at.messageId }
  if (guestOf(sqlite, turn) === null) return
  const had = sqlite
    .prepare(
      'SELECT 1 FROM goal_steps WHERE goal_id = ? AND agent_id = ? AND n < ? AND turn_id IS NOT NULL LIMIT 1',
    )
    .get(step.goal_id, step.agent_id, step.n)
  if (!had) forgetCliSession(sqlite, at.jobId, step.agent_id)
}
