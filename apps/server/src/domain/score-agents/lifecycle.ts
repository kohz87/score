import { AgentSummarySchema } from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { HttpError } from '../../errors.ts'
import type { Ingest } from '../../hub/ingest.ts'
import { readAgent } from '../agents.ts'
import { closeAgentApprovals } from '../approval-runs.ts'
import { removeCodingAgent } from '../../runtimes/coding/store.ts'
import { endGoalsOf } from '../goals/at-work.ts'
import { noteRemoved } from '../hermes-copy/leave.ts'
import { turnOffJobsOf } from '../repeating/store.ts'
import { removeLooking } from '../looking/settings.ts'
import { removeRules } from '../main-agent/rules.ts'
import { removeAnyway } from '../main-agent/start-anyway.ts'
import { removeAllTicks } from '../skills/store.ts'
import { syncTeamRoomMembers } from '../team-room.ts'
import { leaveFolder } from '../../knowledge/memory/places.ts'
import { deleteRowsOf } from './memory-rows.ts'
import { getScoreAgent, removeScoreAgent } from './store.ts'

export const noSuchAgent = () => new HttpError(404, 'not_found', 'Couldn’t find that agent.')

/** A turn that waits in a chat, or a run that hasn't ended. */
const isBusy = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      `SELECT 1 FROM message_runs WHERE agent_id = ? AND state IN ('pending','active')
       UNION ALL
       SELECT 1 FROM runs WHERE profile = ? AND status IN ('queued','running','waiting_for_approval') LIMIT 1`,
    )
    .get(agentId, agentId) !== undefined

/**
 * Takes a Score agent out of the team, in one write with the check that nothing of it is waiting or running. Its Direct chat,
 * runs and transcript stay, and so does its id. Tells which goals ended with it: it may have had some as a coding agent.
 */
export async function removeAgent(
  ingest: Pick<Ingest, 'submit'>,
  agentId: string,
): Promise<string[]> {
  let goals: string[] = []
  await ingest.submit({
    source: `score-agent:${agentId}`,
    identity: `removed:${agentId}:${randomUUID()}`,
    apply({ sqlite, now }) {
      if (!getScoreAgent(sqlite, agentId)) throw noSuchAgent()
      if (isBusy(sqlite, agentId))
        throw new HttpError(409, 'agent_busy', 'This agent is working. Stop it first.')
      const previous = readAgent(sqlite, agentId)
      const over = endGoalsOf(sqlite, { agentId, name: previous?.name ?? agentId }, now)
      goals = over.ended
      noteRemoved(sqlite, agentId, now)
      removeScoreAgent(sqlite, agentId, now)
      leaveFolder(sqlite, agentId, now)
      deleteRowsOf(sqlite, agentId)
      removeAllTicks(sqlite, agentId)
      removeRules(sqlite, agentId)
      removeAnyway(sqlite, agentId)
      removeLooking(sqlite, agentId)
      turnOffJobsOf(sqlite, agentId, 'This agent was removed.', now)
      // Also the row it kept from another engine, and its MCP access.
      removeCodingAgent(sqlite, agentId, now)
      sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(agentId)
      return [
        ...(previous
          ? [
              {
                type: 'agent.updated' as const,
                data: AgentSummarySchema.parse({
                  ...previous,
                  served: false,
                  status: 'offline',
                  lifecycle: { state: 'removed', incarnationId: randomUUID(), operationId: null },
                }),
              },
            ]
          : []),
        ...over.events,
        ...closeAgentApprovals(sqlite, agentId, now),
        ...syncTeamRoomMembers(sqlite, now, [agentId]),
      ]
    },
  })
  return goals
}
