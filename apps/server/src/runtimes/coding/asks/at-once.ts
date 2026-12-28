import type { DatabaseSync } from 'node:sqlite'
import type { ScoreDb } from '../../../db/index.ts'
import { effectiveLimits } from '../../../domain/subagents.ts'
import { allowByList, type OnList } from '../long-work/list-store.ts'
import { allowByGrant, type Asked } from './store.ts'

// What Score says to a question without asking the person (decision 245).

/** Agents of its own that the person switched off. */
export function noOwnAgents(
  sqlite: DatabaseSync,
  tool: string,
  { agentId, jobId }: Pick<Asked, 'agentId' | 'jobId'>,
): { ok: false; message: string } | null {
  if (!/^(?:Agent|Task)$/.test(tool) || effectiveLimits(sqlite, agentId, jobId).enabled) return null
  return {
    ok: false,
    message: 'The person has switched off agents of your own for you. Do this work yourself.',
  }
}

/** A command on the agent's list, while the checks of its folder hold, or what was allowed for the job. */
export function allowedAtOnce(
  db: ScoreDb,
  asked: Asked,
  entry: OnList | null,
  rulesHold: () => boolean,
): boolean {
  const listed = entry !== null && rulesHold()
  return db.durableTx((sqlite) => {
    const now = new Date().toISOString()
    return (listed && allowByList(sqlite, asked, entry, now)) || allowByGrant(sqlite, asked, now)
  })
}
