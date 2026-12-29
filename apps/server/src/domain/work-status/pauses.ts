import { WorkPauseSchema, type WorkPause } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { plainLine } from '../../plain-line.ts'
import { canGoOn } from '../exchanges/can-go-on.ts'
import { EXCHANGE_SELECT } from '../exchanges/row-reads.ts'
import { ExchangeRowSchema, type ExchangeRow } from '../exchanges/row-schemas.ts'

const WORDS_BYTES = 480
const words = (text: string | null | undefined) => (text && plainLine(text, WORDS_BYTES)) || null

/** What the agent that opened the exchange asked or noted. */
function asked(sqlite: DatabaseSync, row: ExchangeRow): string | null {
  const said = sqlite
    .prepare(
      `SELECT coalesce(json_extract(a.args, '$.question'), json_extract(a.args, '$.note')) AS text
       FROM exchanges x JOIN exchange_actions a ON a.turn_id = x.opened_by_turn_id
       WHERE x.id = ? AND a.action = x.kind AND a.state = 'applied' AND json_extract(a.args, '$.to') = x.to_agent_id LIMIT 1`,
    )
    .get(row.id)
  return words(z.object({ text: z.string().nullable() }).optional().parse(said)?.text)
}

const PausedGoalSchema = WorkPauseSchema.omit({ agentId: true, forAgent: true }).extend({ jobId: z.string(), text: z.string().nullable() }) // prettier-ignore
export interface Pause {
  jobId: string
  pause: WorkPause
}

/**
 * What waits for the person in this chat, or in all of them, though no turn of it is open: exchanges that paused and that an answer can
 * still move on, and goals that paused by themselves. The oldest first.
 */
export function pausesOf(sqlite: DatabaseSync, jobId?: string): Pause[] {
  const values = jobId === undefined ? [] : [jobId]
  const exchanges = z
    .array(ExchangeRowSchema)
    .parse(
      sqlite
        .prepare(
          `${EXCHANGE_SELECT} WHERE x.state IN ('paused_budget', 'waiting_on_you') AND x.pause_reason IS NOT NULL
             AND j.deleted_at IS NULL AND j.state != 'closed' ${jobId === undefined ? '' : 'AND x.job_id = ?'}`,
        )
        .all(...values),
    )
    .filter((row) => canGoOn(sqlite, row))
    .map((row): Pause => ({
      jobId: row.job_id,
      pause: {
        ...{ kind: 'exchange', id: row.id, reason: row.pause_reason! },
        ...{ agentId: row.to_agent_id, forAgent: row.from_agent_id },
        ...{ text: asked(sqlite, row), at: row.updated_at },
      },
    }))
  const goals = z
    .array(PausedGoalSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT 'goal' AS kind, id, job_id AS jobId, pause_reason AS reason, pause_note AS text, paused_at AS at FROM goals
           WHERE state = 'paused' AND pause_reason != 'you' ${jobId === undefined ? '' : 'AND job_id = ?'}`,
        )
        .all(...values),
    )
    .map(({ jobId: job, text, ...row }): Pause => ({
      jobId: job,
      pause: { ...row, agentId: null, forAgent: null, text: words(text) },
    }))
  return [...exchanges, ...goals].sort((a, b) => a.pause.at.localeCompare(b.pause.at))
}
