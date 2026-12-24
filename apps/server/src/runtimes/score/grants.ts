import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

// "For this session" (RT-runtime.md 7.2). A grant is found through its key alone (`grantKey`), which holds the place, the
// address and the tool, so one that nobody ended still never fits something that changed.

export interface LiveGrant {
  approvalId: string
  grantKey: string
}

const Row = z
  .object({ approval_id: z.string(), grant_key: z.string() })
  .transform((row): LiveGrant => ({ approvalId: row.approval_id, grantKey: row.grant_key }))

/** The grants of a session whose job is still open. */
export const liveGrants = (sqlite: DatabaseSync, agentId: string, sessionId: string): LiveGrant[] =>
  sqlite
    .prepare(
      `SELECT g.approval_id, g.grant_key FROM score_grants g
       JOIN score_sessions s ON s.agent_id = g.agent_id AND s.session_id = g.session_id
       JOIN jobs j ON j.id = s.job_id
       WHERE g.agent_id = ? AND g.session_id = ? AND g.ended_at IS NULL
         AND j.state != 'closed' AND j.closed_at IS NULL AND j.deleted_at IS NULL`,
    )
    .all(agentId, sessionId)
    .map((row) => Row.parse(row))

export type GrantScope =
  /** The rules of the whole team changed. */
  | 'team'
  /** The shared browser was turned off: what any agent was allowed there. */
  | 'shared-browser'
  /** The job closed, was deleted, or came back from either. */
  | { jobId: string }
  /** Its sandbox, network, workspace, engine or rules changed, it was removed, or it lost an MCP server. */
  | { agentId: string }
  /** Its screen was turned off: only what was allowed for a browser, its own or the shared one. */
  | { agentId: string; only: 'browser' }
  /** The server moved, or the person said something else about one of its tools: ends those of every agent it is ticked for. */
  | { serverId: string }
  /** The session was rewound: what was granted at `since` or later. */
  | { agentId: string; sessionId: string; since: string }

/** Ends grants in the caller's transaction. Ending one twice changes nothing. */
export function endGrants(sqlite: DatabaseSync, where: GrantScope, at: string): void {
  endProgramGrants(sqlite, where, at)
  const end = 'UPDATE score_grants SET ended_at = ? WHERE ended_at IS NULL AND'
  if (where === 'team') sqlite.prepare(`${end} TRUE`).run(at)
  else if (where === 'shared-browser')
    sqlite
      .prepare(
        `${end} approval_id IN (
           SELECT id FROM approvals WHERE json_extract(place, '$.kind') = 'shared-desk')`,
      )
      .run(at)
  else if ('jobId' in where)
    sqlite
      .prepare(
        `${end} (agent_id, session_id) IN (SELECT agent_id, session_id FROM score_sessions WHERE job_id = ?)`,
      )
      .run(at, where.jobId)
  else if ('serverId' in where)
    sqlite
      .prepare(`${end} agent_id IN (SELECT agent_id FROM mcp_server_agents WHERE server_id = ?)`)
      .run(at, where.serverId)
  // A grant keeps only a hash of its key, so its approval says where it was for.
  else if ('only' in where)
    sqlite
      .prepare(
        `${end} agent_id = ? AND approval_id IN (
           SELECT id FROM approvals WHERE json_extract(place, '$.kind') IN ('desk', 'shared-desk'))`,
      )
      .run(at, where.agentId)
  else if ('sessionId' in where)
    sqlite
      .prepare(`${end} agent_id = ? AND session_id = ? AND created_at >= ?`)
      .run(at, where.agentId, where.sessionId, where.since)
  else sqlite.prepare(`${end} agent_id = ?`).run(at, where.agentId)
}

/** What a coding program was allowed for a job (RT.CC-11). It has no browser, connector or session of Score's. */
function endProgramGrants(sqlite: DatabaseSync, where: GrantScope, at: string): void {
  const end = 'UPDATE coding_grants SET ended_at = ? WHERE ended_at IS NULL'
  if (where === 'team') sqlite.prepare(end).run(at)
  else if (where === 'shared-browser') return
  else if ('jobId' in where) sqlite.prepare(`${end} AND job_id = ?`).run(at, where.jobId)
  else if ('agentId' in where && !('only' in where) && !('sessionId' in where))
    sqlite.prepare(`${end} AND agent_id = ?`).run(at, where.agentId)
}
