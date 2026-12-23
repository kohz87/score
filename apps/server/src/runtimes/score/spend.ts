import type { DatabaseSync } from 'node:sqlite'
import { jobSpend, jobSpendOfRun, spendStateOf, type SpendState } from '../../domain/job-spend.ts'
import type { SessionKey } from './transcript.ts'

/**
 * Whether the run may make another model call under its job's spending limit (RT-runtime.md 6.3). What the job's other runs
 * cost so far counts, and what this run's own calls cost; the running turn is not added again as an estimate. A cost that
 * isn't known stops it until the person accepts it, whichever run it is from.
 */
export const spendState = (sqlite: DatabaseSync, runId: string): SpendState =>
  spendStateOf(jobSpendOfRun(sqlite, runId))

/** The same for a summary that a person asked for: its run has no message, so the job is that of the session. */
export function spendStateOfSession(
  sqlite: DatabaseSync,
  { agentId, sessionId }: SessionKey,
): SpendState {
  const session = sqlite
    .prepare('SELECT job_id AS id FROM score_sessions WHERE agent_id = ? AND session_id = ?')
    .get(agentId, sessionId) as { id: string } | undefined
  return session ? spendStateOf(jobSpend(sqlite, session.id)) : 'ok'
}
