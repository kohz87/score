import { AgentSummarySchema, type AgentDetail, type LeftInHermes } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { isLeftInHermes } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { lifecycleOf } from '../agent-lifecycle.ts'
import { readAgent, storeAgent } from '../agents.ts'
import { dropRights, refuseBlocked } from '../engine-change/shared.ts'
import { readRoom, roomChanged } from '../rooms.ts'
import { noSuchAgent } from '../score-agents/lifecycle.ts'
import { syncTeamRoomMembers, teamRoomId } from '../team-room.ts'
import { assertOnHermes, ownBlockers } from './blockers.ts'
import { openMove } from './moved-rows.ts'

// "Leave in Hermes" (RT.R7-4), for an agent that doesn't move. "Remove agent" would delete its profile there. This writes in
// Score alone and is given nothing that could call Hermes: the profile, its jobs and its gateway go on as they are.

const updated = (agent: AgentDetail): DomainEventDraft => ({
  type: 'agent.updated',
  data: AgentSummarySchema.parse(agent),
})

/** Out of the room everyone is in, and only there: whoever is taken out as removed loses its own chat too. */
function leaveTeamRoom(sqlite: DatabaseSync, agentId: string, now: string): DomainEventDraft[] {
  const id = teamRoomId(sqlite)
  if (id === null) return []
  const members = readRoom(sqlite, id, now).members
  if (!members.includes(agentId)) return []
  sqlite
    .prepare('UPDATE rooms SET members = ?, updated_at = ?, version = version + 1 WHERE id = ?')
    .run(JSON.stringify(members.filter((member) => member !== agentId)), now, id)
  return roomChanged(sqlite, id, now)
}

const addRow = (sqlite: DatabaseSync, { agentId, name, leftAt }: LeftInHermes): void => {
  sqlite
    .prepare(
      `INSERT INTO hermes_left (agent_id, name, left_at) VALUES (?, ?, ?)
       ON CONFLICT (agent_id) DO UPDATE SET name = excluded.name, left_at = excluded.left_at`,
    )
    .run(agentId, name, leftAt)
}

/** In the caller's transaction. Its chats, runs and costs stay, and nothing in Score gives it work any more. */
export function leaveInHermes(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
): { drafts: DomainEventDraft[]; left: LeftInHermes } {
  assertOnHermes(sqlite, agentId)
  refuseBlocked(ownBlockers(sqlite, agentId, 'none'), {
    sentence: 'This agent still has work in Score. End it or give it to another agent first.',
  })
  const agent = readAgent(sqlite, agentId)
  if (!agent) throw noSuchAgent()
  const left = { agentId, name: agent.name, leftAt: now }
  const drafts = leaveTeamRoom(sqlite, agentId, now)
  dropRights(sqlite, agentId, now)
  addRow(sqlite, left)
  // From here on `applyLifecycle` stores it as removed, whoever writes it.
  storeAgent(sqlite, agent)
  return { drafts: [...drafts, updated(readAgent(sqlite, agentId)!)], left }
}

/** The agent is in the team again, and the next list of Hermes says how it is. */
export function takeBackIn(
  sqlite: DatabaseSync,
  agentId: string,
  now: string,
): { drafts: DomainEventDraft[] } {
  if (!isLeftInHermes(sqlite, agentId))
    throw sqlite.prepare('SELECT 1 FROM hermes_left WHERE agent_id = ?').get(agentId)
      ? new HttpError(
          422,
          'unsupported_agent',
          'This agent was moved and then removed from Score, so it can’t be taken back.',
        )
      : new HttpError(404, 'not_found', 'This agent wasn’t left in Hermes.')
  sqlite.prepare('DELETE FROM hermes_left WHERE agent_id = ?').run(agentId)
  const stored = readAgent(sqlite, agentId)
  if (!stored) return { drafts: [] }
  const agent = { ...stored, served: false, status: 'offline' as const, activity: null }
  // What said "removed". A state of its own comes back from its row.
  delete agent.lifecycle
  storeAgent(sqlite, agent)
  return {
    drafts: [updated(readAgent(sqlite, agentId)!), ...syncTeamRoomMembers(sqlite, now)],
  }
}

/**
 * For an agent that was moved and is now removed, in the transaction of its removal: its profile in Hermes is still there,
 * and without this row the id would count as Hermes' again. The next poll would bring the agent back, and a second "Remove
 * agent" would delete the profile. Does nothing for any other agent.
 */
export function noteRemoved(sqlite: DatabaseSync, agentId: string, now: string): void {
  if (openMove(sqlite, agentId) === null) return
  const { name } = sqlite
    .prepare(
      `SELECT coalesce((SELECT json_extract(detail, '$.name') FROM agents_proj WHERE id = ?1),
                       (SELECT name FROM agent_profiles WHERE id = ?1), ?1) AS name`,
    )
    .get(agentId) as { name: string }
  addRow(sqlite, {
    agentId,
    name: lifecycleOf(sqlite, agentId)?.display_name ?? name,
    leftAt: now,
  })
}
