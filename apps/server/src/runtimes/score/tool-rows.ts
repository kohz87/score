import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'

// Deleting what the tools of Score runs left behind, always before the runs, sessions and jobs these rows point at.

/**
 * The runs of a room that have rows of tools: Score's own, of its sessions and those that answer in it, and those of a coding
 * program that asked something (RT.CC-11). Takes the room as `?1`.
 */
const ROOM_RUNS = `SELECT id FROM runs WHERE (runtime = 'score' OR id IN (SELECT run_id FROM coding_asks)) AND (
  (profile, session_id) IN (SELECT agent_id, session_id FROM score_sessions WHERE room_id = ?1)
  OR id IN (SELECT run_id FROM message_runs WHERE room_id = ?1))`

/** Whether a command of the room is not known to be gone yet: its row must stay, or nobody looks for it any more. */
export const roomIsStopping = (sqlite: DatabaseSync, roomId: string): boolean =>
  sqlite
    .prepare(`SELECT 1 FROM score_sandboxes WHERE gone_at IS NULL AND run_id IN (${ROOM_RUNS})`)
    .get(roomId) !== undefined

/** Whether a command of this run isn't known to have ended. */
export const runIsStopping = (sqlite: DatabaseSync, runId: string): boolean =>
  sqlite
    .prepare('SELECT 1 FROM score_sandboxes WHERE run_id = ? AND gone_at IS NULL')
    .get(runId) !== undefined

/** The same for the agent's runs that are over: until then it takes no new turn. A run that still works may have one. */
export const agentIsStopping = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM score_sandboxes s JOIN runs r ON r.id = s.run_id WHERE s.agent_id = ? AND s.gone_at IS NULL
         AND r.status NOT IN ('queued', 'running', 'waiting_for_approval')`,
    )
    .get(agentId) !== undefined

export const stillStopping = (): HttpError =>
  new HttpError(
    409,
    'room_busy',
    'A command of this chat is still being stopped. Try again in a minute.',
  )

/** Before `message_runs` and the sessions of the room, which say which runs are its own. */
export function deleteToolRowsOfRoom(sqlite: DatabaseSync, roomId: string): void {
  if (roomIsStopping(sqlite, roomId)) throw stillStopping()
  sqlite
    .prepare(
      `DELETE FROM score_grants WHERE (agent_id, session_id) IN
         (SELECT agent_id, session_id FROM score_sessions WHERE room_id = ?)`,
    )
    .run(roomId)
  const runs = sqlite.prepare(ROOM_RUNS).all(roomId) as { id: string }[]
  deleteRows(
    sqlite,
    runs.map((run) => run.id),
  )
}

/** Before the run itself. Throws while a command of it is still being stopped, so that everything is pruned later. */
export function deleteToolRowsOfRun(sqlite: DatabaseSync, runId: string): void {
  if (runIsStopping(sqlite, runId)) throw stillStopping()
  deleteRows(sqlite, [runId])
}

function deleteRows(sqlite: DatabaseSync, runIds: readonly string[]): void {
  const each = (sql: string, ids: readonly string[]) => {
    const statement = sqlite.prepare(sql)
    for (const id of ids) statement.run(id)
  }
  const approvals = new Set<string>()
  for (const id of runIds)
    for (const row of sqlite
      .prepare(
        `SELECT id FROM approvals WHERE origin = 'score-agent' AND run_id = ?1
         UNION SELECT approval_id FROM score_tool_runs WHERE run_id = ?1 AND approval_id IS NOT NULL`,
      )
      .all(id) as { id: string }[])
      approvals.add(row.id)
  each('DELETE FROM score_tool_runs WHERE run_id = ?', runIds)
  each('DELETE FROM score_sandboxes WHERE run_id = ?', runIds)
  const deleted = new Set(runIds)
  const runOf = sqlite.prepare('SELECT run_id FROM approvals WHERE id = ?')
  const runLeft = sqlite.prepare('SELECT 1 FROM runs WHERE id = ?')
  const used = sqlite.prepare('SELECT 1 FROM score_tool_runs WHERE approval_id = ?')
  // An approval "for this session" stays while a tool of another run was started on it, also after its own run is gone.
  const free = [...approvals].filter((id) => {
    const { run_id } = runOf.get(id) as { run_id: string }
    return (deleted.has(run_id) || !runLeft.get(run_id)) && !used.get(id)
  })
  each('DELETE FROM score_grants WHERE approval_id = ?', free)
  each(
    `DELETE FROM approval_delivery_leases WHERE delivery_id IN
       (SELECT id FROM approval_deliveries WHERE approval_id = ?)`,
    free,
  )
  each('DELETE FROM approval_deliveries WHERE approval_id = ?', free)
  each('DELETE FROM approvals WHERE id = ?', free)
}
