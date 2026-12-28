import type { DatabaseSync } from 'node:sqlite'
import { goalRefusal } from './goals/work/gate.ts'

// While the copy that a chat's long work goes on in (decision 239) is made, switched, removed or gets its packages, no turn of
// that chat and agent may begin: it would work in the project instead, or in half a copy.

/**
 * `copyKey`s of the copies something is done to right now. Their turns stay in the queue. In memory, so that it ends with the
 * server; what a dead one left is held again until it is in order.
 */
export const heldCopies = new Set<string>()
export const copyKey = (jobId: string, agentId: string): string => `${jobId}\0${agentId}`

export const COPY_UNCLEAR =
  'The next job in this chat’s copy was cut off while it was being started, and Score couldn’t put the copy in order. Start the job again, or remove the copy.'

/**
 * Asked in the same step in which a turn is admitted, and again as the last thing before its program starts. `wait`: until
 * whatever is done is over. `refused`: nothing is being done, and the copy isn't in order. An orchestration's step never works
 * in a copy.
 */
export function copyHold(
  sqlite: DatabaseSync,
  turnId: string,
): { wait: true } | { refused: string } | null {
  const ofGoal = goalRefusal(sqlite, turnId)
  if (ofGoal !== null) return { refused: ofGoal }
  const turn = sqlite
    .prepare(
      `SELECT m.job_id, m.agent_id, c.going_branch FROM message_runs m
       LEFT JOIN work_copies c ON c.job_id = m.job_id AND c.agent_id = m.agent_id
         AND c.set_aside_at IS NULL
       WHERE m.turn_id = ? AND m.job_id IS NOT NULL AND m.orchestration_attempt_id IS NULL`,
    )
    .get(turnId) as { job_id: string; agent_id: string; going_branch: string | null } | undefined
  if (!turn) return null
  if (heldCopies.has(copyKey(turn.job_id, turn.agent_id))) return { wait: true }
  return turn.going_branch === null ? null : { refused: COPY_UNCLEAR }
}

/** Which copy a run worked in, for good: its chat can get, change or lose one later. Null: none. */
export function runWorksIn(sqlite: DatabaseSync, turnId: string, folder: string): void {
  sqlite
    .prepare(
      `UPDATE message_runs SET work_copy = (SELECT root FROM work_copies WHERE root = ?) WHERE turn_id = ?`,
    )
    .run(folder, turnId)
}
