import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { closeWork, goalEvent, goalRow, updateGoal } from './store.ts'

// A goal that was started keeps the message with its card, and its chat: without them nobody could stop it.

export const STARTED = "state IN ('waiting', 'running', 'paused')"
export const GOAL_AT_WORK = 'A goal is at work here. End the goal first.'

export const isGoalMessageAtWork = (sqlite: DatabaseSync, messageId: string): boolean =>
  sqlite.prepare(`SELECT 1 FROM goals WHERE message_id = ? AND ${STARTED}`).get(messageId) !==
  undefined

export const goalAtWork = (sqlite: DatabaseSync, jobId: string): boolean =>
  sqlite.prepare(`SELECT 1 FROM goals WHERE job_id = ? AND ${STARTED}`).get(jobId) !== undefined

export function assertNoGoalAtWork(sqlite: DatabaseSync, jobId: string): void {
  if (goalAtWork(sqlite, jobId)) throw new HttpError(409, 'conflict', GOAL_AT_WORK)
}

/**
 * The agent leaves the team, and its own chat with it: nobody could see, stop or end a goal there any more, so its goals end
 * too, and say why. To be called while the chat is still the agent's. `ended`: those that something may still work on.
 */
export function endGoalsOf(
  sqlite: DatabaseSync,
  { agentId, name }: { agentId: string; name: string },
  now: string,
): { ended: string[]; events: DomainEventDraft[] } {
  const rows = sqlite
    .prepare(
      `SELECT g.id FROM goals g JOIN rooms r ON r.id = g.room_id
       WHERE r.kind = 'direct' AND r.lead_agent_id = ? AND g.state != 'ended'`,
    )
    .all(agentId) as { id: string }[]
  const goals = rows.map(({ id }) => goalRow(sqlite, id))
  for (const { id, state } of goals) {
    closeWork(sqlite, id, now)
    const outcome = state === 'filling' ? ('discarded' as const) : ('not_met' as const)
    const none = { paused_at: null, pause_reason: null, pause_note: null }
    const end_note = `${name} was removed from the team.`
    updateGoal(sqlite, id, { state: 'ended', ended_at: now, outcome, end_note, ...none }, now)
  }
  return {
    ended: goals.flatMap(({ id, state }) => (state === 'filling' ? [] : [id])),
    events: goals.map(goalEvent),
  }
}
