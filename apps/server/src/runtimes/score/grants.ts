import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// "For this session" (RT-runtime.md 7.2). A grant is found through its key alone (`grantKey`), which holds the place, the
// address and the tool, so one that nobody ended still never fits something that changed.

export interface LiveGrant {
  approvalId: string
  grantKey: string
  /** Of the very call the person answered, and the warnings on its card. */
  digest: string
  patternKeys: readonly string[]
}

const Row = z
  .object({
    approval_id: z.string(),
    grant_key: z.string(),
    command_digest: z.string(),
    pattern_keys: z.string(),
  })
  .transform((row): LiveGrant => ({
    approvalId: row.approval_id,
    grantKey: row.grant_key,
    digest: row.command_digest,
    patternKeys: z.array(z.string()).parse(JSON.parse(row.pattern_keys)),
  }))

/** The grants of a session whose job is still open. */
export const liveGrants = (sqlite: DatabaseSync, agentId: string, sessionId: string): LiveGrant[] =>
  sqlite
    .prepare(
      `SELECT g.approval_id, g.grant_key, a.command_digest, a.pattern_keys FROM score_grants g
       JOIN approvals a ON a.id = g.approval_id
       JOIN score_sessions s ON s.agent_id = g.agent_id AND s.session_id = g.session_id
       JOIN jobs j ON j.id = s.job_id
       WHERE g.agent_id = ? AND g.session_id = ? AND g.ended_at IS NULL
         AND j.state != 'closed' AND j.closed_at IS NULL AND j.deleted_at IS NULL`,
    )
    .all(agentId, sessionId)
    .map((row) => Row.parse(row))

export type GrantScope =
  /** The job closed or was deleted. */
  | { jobId: string }
  /** Its sandbox, network, workspace or engine changed, it was removed, or it lost an MCP server. */
  | { agentId: string }
  /** The session was rewound: what was granted at `since` or later. */
  | { agentId: string; sessionId: string; since: string }

/** Ends grants in the caller's transaction. Ending one twice changes nothing. */
export function endGrants(sqlite: DatabaseSync, where: GrantScope, at: string): void {
  const end = 'UPDATE score_grants SET ended_at = ? WHERE ended_at IS NULL AND'
  if ('jobId' in where)
    sqlite
      .prepare(
        `${end} (agent_id, session_id) IN (SELECT agent_id, session_id FROM score_sessions WHERE job_id = ?)`,
      )
      .run(at, where.jobId)
  else if ('sessionId' in where)
    sqlite
      .prepare(`${end} agent_id = ? AND session_id = ? AND created_at >= ?`)
      .run(at, where.agentId, where.sessionId, where.since)
  else sqlite.prepare(`${end} agent_id = ?`).run(at, where.agentId)
}
