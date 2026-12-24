import type { DatabaseSync } from 'node:sqlite'
import { OPEN_EXCHANGE } from './row-reads.ts'

/** Whether work is going on in a job, waiting for the person included, and who takes a message there when nobody leads. */
export function whoWorks(sqlite: DatabaseSync, jobId: string): { agentId: string | null } | null {
  const turn = sqlite
    .prepare(
      `SELECT agent_id FROM message_runs WHERE job_id = ? AND purpose IS NULL AND state IN ('active', 'pending')
       ORDER BY state, created_at, rowid LIMIT 1`,
    )
    .get(jobId) as { agent_id: string } | undefined
  const open = sqlite
    .prepare(`SELECT 1 FROM exchanges WHERE job_id = ? AND ${OPEN_EXCHANGE} LIMIT 1`)
    .get(jobId)
  if (!turn && !open) return null
  const job = sqlite.prepare('SELECT holder_agent_id FROM jobs WHERE id = ?').get(jobId) as
    { holder_agent_id: string | null } | undefined
  return { agentId: turn?.agent_id ?? job?.holder_agent_id ?? null }
}
