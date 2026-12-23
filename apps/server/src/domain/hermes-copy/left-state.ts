import type { HermesLeftResponse } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { ScoreDb } from '../../db/index.ts'
import { isHermesRuntime, isLeftInHermes, runtimeOfAgent } from '../../engines/engine-of.ts'
import { HttpError } from '../../errors.ts'
import { readAgentNames } from '../agents.ts'
import { jobsOnTwice } from './copy-notes.ts'
import type { HermesSource } from './types.ts'

// What still ties Score to Hermes (RT.R7-7), for Settings and for the gate before Hermes' code goes.

/** The waiting time after the last move (question 2 of the RT.R7 overview). */
export const WAIT_DAYS = 14
const DAY_MS = 86_400_000

const LeftRow = z
  .object({ agent_id: z.string(), name: z.string(), left_at: z.string() })
  .transform((row) => ({ agentId: row.agent_id, name: row.name, leftAt: row.left_at }))
const MoveRow = z.object({ agent_id: z.string(), moved_at: z.string() })

function inScore(sqlite: DatabaseSync): Omit<HermesLeftResponse, 'onTwice' | 'unreadable'> {
  const last = sqlite
    .prepare(
      'SELECT agent_id, moved_at FROM hermes_copies WHERE returned_at IS NULL ORDER BY moved_at DESC, rowid DESC LIMIT 1',
    )
    .get()
  const move = last === undefined ? null : MoveRow.parse(last)
  return {
    onHermes: readAgentNames(sqlite)
      .filter(({ id }) => isHermesRuntime(runtimeOfAgent(sqlite, id)))
      .filter(({ id }) => !isLeftInHermes(sqlite, id))
      .map(({ id, name }) => ({ agentId: id, name })),
    // One that was moved and then removed has a row too, but it can't be taken back.
    left: sqlite
      .prepare('SELECT agent_id, name, left_at FROM hermes_left ORDER BY left_at, agent_id')
      .all()
      .map((row) => LeftRow.parse(row))
      .filter(({ agentId }) => isLeftInHermes(sqlite, agentId)),
    lastMove: move && {
      agentId: move.agent_id,
      at: move.moved_at,
      waitUntil: new Date(Date.parse(move.moved_at) + WAIT_DAYS * DAY_MS).toISOString(),
    },
  }
}

/** Only agents that were moved once can have a job in both places, so only theirs are read in Hermes. */
export async function hermesLeft(db: ScoreDb, source: HermesSource): Promise<HermesLeftResponse> {
  const moved = db.read((sqlite) =>
    sqlite.prepare('SELECT DISTINCT agent_id FROM hermes_copies ORDER BY agent_id').all(),
  )
  const read = await Promise.all(
    moved.map(async (row) => {
      const agentId = String(row['agent_id'])
      try {
        return { agentId, jobs: await source.jobs(agentId) }
      } catch (error) {
        // Its profile is gone, and its jobs with it.
        const gone = error instanceof HttpError && error.status === 404
        return { agentId, jobs: gone ? [] : null }
      }
    }),
  )
  return db.read((sqlite) => ({
    ...inScore(sqlite),
    onTwice: read.flatMap(({ agentId, jobs }) => jobsOnTwice(sqlite, agentId, jobs ?? [])),
    unreadable: read.flatMap(({ agentId, jobs }) => (jobs === null ? [agentId] : [])),
  }))
}
