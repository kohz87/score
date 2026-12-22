import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { AgentEngine } from '../../engines/registry.ts'
import { endGrants } from './grants.ts'

// Back to just before a message (RT-runtime.md 8.3). Nothing is deleted: the entries are marked, and the model no longer gets
// them. A summary among them is marked too, so the entries it covered are live again.

export interface RewindAsk {
  agentId: string
  sessionId: string
  /** How many turns the chat counts from that message on (`rewindScope`). */
  turns: number
  /** Epoch ms of the message. */
  sinceMs: number
  dryRun?: boolean
}

type RewindSessionResult = Awaited<ReturnType<AgentEngine['rewindSession']>>

const TurnSchema = z.object({
  first: z.int().positive(),
  last: z.int().positive(),
  /** Null while the turn is live. */
  rewound_at: z.string().nullable(),
  counts: z.union([z.literal(0), z.literal(1)]),
})
const SinceSchema = z.object({ since: z.string().nullable() })
const CountSchema = z.object({ n: z.int() })

/**
 * Marks everything from the first entry of the oldest undone turn, in the caller's transaction. When the transcript doesn't
 * have exactly the turns the chat counts, nothing changes.
 */
export function rewindScoreSession(
  sqlite: DatabaseSync,
  { agentId, sessionId, turns, sinceMs, dryRun }: RewindAsk,
  now: string,
): RewindSessionResult {
  const session = sqlite
    .prepare('SELECT 1 FROM score_sessions WHERE agent_id = ? AND session_id = ?')
    .get(agentId, sessionId)
  if (!session) return { status: 'skipped', reason: 'no_session' }

  // Every turn the chat doesn't have as rewound. `counts` is the rule of `rewindScope` in domain/versions.ts. A turn that is
  // marked here and not there was undone just before a crash: it is counted again, or the chat could never go back past it.
  const known = sqlite
    .prepare(
      `SELECT MIN(e.seq) AS first, MAX(e.seq) AS last, MAX(e.rewound_at) AS rewound_at,
         mr.state IN ('completed', 'failed') AND COALESCE(m.created_at, mr.created_at) >= ? AS counts
       FROM score_entries e JOIN message_runs mr ON mr.turn_id = e.turn_id AND mr.agent_id = e.agent_id
       LEFT JOIN messages m ON m.id = mr.message_id
       WHERE e.agent_id = ? AND e.session_id = ? AND mr.run_id IS NOT NULL AND mr.rewound_at IS NULL
       GROUP BY e.turn_id`,
    )
    .all(new Date(sinceMs).toISOString(), agentId, sessionId)
    .map((row) => TurnSchema.parse(row))
  const undone = known.filter((turn) => turn.counts === 1)
  const point = Math.min(...undone.map((turn) => turn.first))
  // Still open, or older by a clock that was set back: the chat keeps such a turn, so the agent must not lose it.
  const kept = known.some((turn) => !turn.counts && !turn.rewound_at && turn.last >= point)
  if (undone.length === 0 || undone.length !== turns || kept)
    return { status: 'skipped', reason: 'turn_count_mismatch' }
  if (dryRun) return { status: 'ready' }

  const from = 'agent_id = ? AND session_id = ? AND seq >= ?'
  const live = `${from} AND rewound_at IS NULL`
  // What an attempt before a crash marked, so that a retry answers what that one did.
  const before = JSON.stringify(undone.flatMap((turn) => turn.rewound_at ?? []))
  const { n } = CountSchema.parse(
    sqlite
      .prepare(
        `SELECT count(*) AS n FROM score_entries WHERE ${from} AND rewound_at IN (SELECT value FROM json_each(?))`,
      )
      .get(agentId, sessionId, point, before),
  )
  // The earliest time, not the first entry's: a clock that was set back must not save a grant.
  const { since } = SinceSchema.parse(
    sqlite
      .prepare(`SELECT MIN(created_at) AS since FROM score_entries WHERE ${live}`)
      .get(agentId, sessionId, point),
  )
  if (since !== null) endGrants(sqlite, { agentId, sessionId, since }, now)
  const { changes } = sqlite
    .prepare(`UPDATE score_entries SET rewound_at = ? WHERE ${live}`)
    .run(now, agentId, sessionId, point)
  return { status: 'rewound', turnsUndone: turns, rewoundCount: n + Number(changes) }
}
