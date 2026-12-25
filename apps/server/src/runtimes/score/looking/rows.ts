import type { DatabaseSync } from 'node:sqlite'
import { hiddenJob } from '../../../domain/exchanges/job-store.ts'
import { deleteScoreRowsOfRun } from '../transcript.ts'

// The place a turn that nobody watches works in, and what is left of it afterwards: what it cost and which tools it used, but no
// word of what it read.

/** Of one Direct chat. */
const jobOf = (roomId: string): string => `looking-${roomId}`

/** A new session in the hidden job of the agent's Direct chat. The marks of words from outside stay with that job. */
export function lookPlace(
  sqlite: DatabaseSync,
  { agentId, roomId, sessionId }: { agentId: string; roomId: string; sessionId: string },
  now: string,
): string {
  const jobId = jobOf(roomId)
  hiddenJob(sqlite, { id: jobId, roomId, title: 'Looking around' }, now)
  sqlite
    .prepare(
      'INSERT INTO score_sessions (agent_id, session_id, room_id, job_id, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(agentId, sessionId, roomId, jobId, now)
  return jobId
}

/** What it read may be mail: the next one begins without it, and nobody finds it here. */
export function forgetLook(sqlite: DatabaseSync, runId: string): void {
  const run = sqlite.prepare('SELECT profile, session_id FROM runs WHERE id = ?').get(runId)
  deleteScoreRowsOfRun(sqlite, runId)
  sqlite.prepare('DELETE FROM tool_results WHERE run_id = ?').run(runId)
  sqlite.prepare('DELETE FROM run_thinking WHERE run_id = ?').run(runId)
  sqlite.prepare('UPDATE runs SET output = NULL WHERE id = ?').run(runId)
  if (run)
    sqlite
      .prepare(
        `DELETE FROM score_sessions WHERE agent_id = ?1 AND session_id = ?2
         AND NOT EXISTS (SELECT 1 FROM score_entries WHERE agent_id = ?1 AND session_id = ?2)`,
      )
      .run(run['profile']!, run['session_id']!)
}

/** Of turns that a crash cut off, once their runs have ended. */
export function forgetCutLooks(sqlite: DatabaseSync): void {
  const left = sqlite
    .prepare(
      `SELECT r.id FROM runs r JOIN home_looks l ON l.run_id = r.id JOIN score_sessions s
         ON s.agent_id = r.profile AND s.session_id = r.session_id WHERE r.ended_at IS NOT NULL`,
    )
    .all()
  for (const row of left) forgetLook(sqlite, String(row['id']))
}
