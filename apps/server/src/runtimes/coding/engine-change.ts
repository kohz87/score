import type { AgentStyle, CodingPermission, CodingRuntime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { CODING_RUNTIMES_SQL } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { getCodingAgent, insertCodingAgent, updateCodingAgent } from './store.ts'

// The coding program's side of an engine change (RT-runtime.md 2.3): its row stays when the agent leaves, with what only it
// needs (access level, model, quota floor), and is brought up to date when the agent comes back.

export interface CodingSide {
  name: string
  role: string
  workspace: string
  text: string
}

/** What the row says, also while the agent is on another engine. */
export function codingSide(sqlite: DatabaseSync, agentId: string): CodingSide | null {
  const agent = getCodingAgent(sqlite, agentId, true)
  if (!agent || agent.removedAt !== null) return null
  const { name, role, workspace, instructions } = agent
  return { name, role, workspace, text: instructions }
}

const STRICTEST: CodingPermission = 'read-only'

/** The access level the agent has once it is there again: a level a person set stays. */
export const accessOnReturn = (sqlite: DatabaseSync, agentId: string): CodingPermission =>
  getCodingAgent(sqlite, agentId, true)?.permission ?? STRICTEST

/** An access level a person set stays; a new row starts at the lowest. Tells whether it is new. */
export function enterCoding(
  sqlite: DatabaseSync,
  agentId: string,
  next: CodingSide & { runtime: CodingRuntime; style: AgentStyle },
  now: string,
): { made: boolean } {
  const { name, role, workspace, text, runtime, style } = next
  const row = getCodingAgent(sqlite, agentId, true)
  if (!row) {
    insertCodingAgent(sqlite, {
      ...{ id: agentId, name, role, workspace, runtime, style, instructions: text },
      permission: STRICTEST,
      model: null,
      createdAt: now,
    })
    return { made: true }
  }
  if (row.removedAt !== null || row.runtime !== runtime)
    throw new HttpError(409, 'conflict', 'This agent’s ID belongs to an agent that was removed.')
  updateCodingAgent(sqlite, agentId, { name, role, workspace, instructions: text })
  return { made: false }
}

/** No session of the program is ever resumed after the agent was away: it doesn't know what was said meanwhile. */
export function forgetCliSessions(sqlite: DatabaseSync, agentId: string): void {
  sqlite.prepare('DELETE FROM coding_sessions WHERE agent_id = ?').run(agentId)
}

/** Runs that ended, but whose processes aren't known to be gone. The same rule as for removing the agent. */
export function unprovenRuns(sqlite: DatabaseSync, agentId: string): string[] {
  return (
    sqlite
      .prepare(
        `SELECT id FROM runs WHERE profile = ?1 AND runtime IN ${CODING_RUNTIMES_SQL} AND terminal_source = 'unconfirmed'
         UNION SELECT run_id FROM coding_launches WHERE agent_id = ?1
           AND ((phase != 'settled' AND waiver = 0) OR (held > 0 AND phase NOT IN ('ended', 'settled')))
         UNION SELECT p.run_id FROM coding_processes p LEFT JOIN runs r ON r.id = p.run_id
           WHERE p.unresolved = 1 AND (r.id IS NULL OR r.profile = ?1)`,
      )
      .all(agentId) as { id: string }[]
  ).map((row) => row.id)
}
