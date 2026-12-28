import {
  AgentSummarySchema,
  isPastProgram,
  pastAgentsRemoved,
  PastProgramSchema,
} from '@score/contract'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { readAgent } from '../../domain/agents.ts'
import { removeProfile } from '../../domain/engine-change/profile-rows.ts'
import { endGoalsOf } from '../../domain/goals/at-work.ts'
import { noteRemoved } from '../../domain/hermes-copy/leave.ts'
import { retireAgentFromRooms } from '../../domain/rooms.ts'
import { leaveFolder } from '../../knowledge/memory/places.ts'
import { deleteRowsOf } from '../../domain/score-agents/memory-rows.ts'
import { removeLooking } from '../../domain/looking/settings.ts'
import { removeRules } from '../../domain/main-agent/rules.ts'
import { removeAnyway } from '../../domain/main-agent/start-anyway.ts'
import { removeAllTicks } from '../../domain/skills/store.ts'
import { syncTeamRoomMembers } from '../../domain/team-room.ts'
import { removedAgentName } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import type { Ingest } from '../../hub/ingest.ts'
import type { CodingRuntime } from './service.ts'
import { getCodingAgent, removeCodingAgent } from './store.ts'

export interface RemovalDeps {
  coding: Pick<CodingRuntime, 'hasUnresolvedRuns' | 'forgetFolder'>
  db: ScoreDb
  ingest: Pick<Ingest, 'submit'>
  /** Told after an agent is gone, with the goals that ended with it: it may have had a screen on Score's engine. */
  onRemoved?: ((agentId: string, goals: string[]) => void) | undefined
}

/**
 * Takes a coding agent out of the team, whoever asks: the person, or Score itself for a program of the past. One write, so a
 * stop in between leaves all of the agent or none of it; what is left on the disk then goes at the next start. Its chats,
 * runs and work folder stay, and so does its id. `also` belongs to the same write.
 */
export async function removeFromTeam(
  { coding, db, ingest, onRemoved }: RemovalDeps,
  agentId: string,
  also?: (sqlite: DatabaseSync) => void,
): Promise<void> {
  if (!getCodingAgent(db.sqlite, agentId))
    throw new HttpError(404, 'not_found', 'Couldn’t find that coding agent.')
  let goals: string[] = []
  await ingest.submit({
    source: `coding:${agentId}`,
    identity: `removed:${agentId}:${randomUUID()}`,
    apply({ sqlite, now }) {
      // Not while any of its runs is unresolved: running or queued, not proven ended, a launch that isn't settled, or a
      // held group. Its launches keep their routing until then (7.7b §2).
      if (coding.hasUnresolvedRuns(agentId))
        throw new HttpError(
          409,
          'agent_busy',
          'This agent still has work Score can’t call finished. Stop it and wait until it has ended first.',
        )
      const previous = readAgent(sqlite, agentId)
      const over = endGoalsOf(sqlite, { agentId, name: previous?.name ?? agentId }, now)
      goals = over.ended
      noteRemoved(sqlite, agentId, now)
      removeCodingAgent(sqlite, agentId, now)
      removeProfile(sqlite, agentId, now)
      leaveFolder(sqlite, agentId, now)
      deleteRowsOf(sqlite, agentId)
      removeAllTicks(sqlite, agentId)
      removeRules(sqlite, agentId)
      removeAnyway(sqlite, agentId)
      removeLooking(sqlite, agentId)
      // Gone from Team and Reports (their lists read the projection); browsers hear it as a removed agent.
      sqlite.prepare('DELETE FROM agents_proj WHERE id = ?').run(agentId)
      also?.(sqlite)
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
        // Out of every room: the sync does that only for one that was in the team room.
        ...retireAgentFromRooms(sqlite, agentId, now),
        ...syncTeamRoomMembers(sqlite, now, [agentId]),
      ]
    },
  })
  coding.forgetFolder(agentId)
  onRemoved?.(agentId, goals)
}

const NEWS = 'past_agents_removed'
const NewsSchema = z.partialRecord(PastProgramSchema, z.array(z.string()).min(1))

function readNews(sqlite: DatabaseSync): z.infer<typeof NewsSchema> {
  const row = sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(NEWS)
  return row ? NewsSchema.parse(JSON.parse(z.object({ value: z.string() }).parse(row).value)) : {}
}

/**
 * At the start, after what was open has ended (RT.CC-10): the agents of programs that are no longer part of Score leave the
 * team. One with a run whose end isn't proven stays until a later start. Nothing to do is the usual case.
 */
export async function removePastAgents(
  deps: RemovalDeps & {
    coding: Pick<CodingRuntime, 'agents'>
    /** A frozen home changes nothing. */
    frozen: () => string | null
    onError: (error: unknown) => void
  },
): Promise<void> {
  for (const { id, runtime } of deps.coding.agents()) {
    if (!isPastProgram(runtime) || deps.frozen() !== null || deps.coding.hasUnresolvedRuns(id))
      continue
    await removeFromTeam(deps, id, (sqlite) => {
      const news = readNews(sqlite)
      const names = [...(news[runtime] ?? []), removedAgentName(sqlite, id) ?? id]
      sqlite
        .prepare(
          'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
        )
        .run(NEWS, JSON.stringify({ ...news, [runtime]: names }))
    }).catch(deps.onError)
  }
}

/** What the person hasn't read yet about it, or null. */
export function pastAgentsNews(sqlite: DatabaseSync): string | null {
  const news = readNews(sqlite)
  const lines = PastProgramSchema.options.flatMap((program) => {
    const names = news[program]
    return names ? [pastAgentsRemoved(program, names)] : []
  })
  return lines.length ? lines.join(' ') : null
}

export const forgetPastAgentsNews = (sqlite: DatabaseSync): void => {
  sqlite.prepare('DELETE FROM meta WHERE key = ?').run(NEWS)
}
