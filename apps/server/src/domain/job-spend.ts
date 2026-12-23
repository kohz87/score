import type { DatabaseSync } from 'node:sqlite'

/** What a job has cost, beside the limit a person set for it. */
export interface JobSpend {
  /** Null: no limit, and then nothing was added up. */
  cap: number | null
  /** In billionths of a dollar. */
  nanos: number
  /** A cost is missing that the person hasn't accepted. */
  unknown: boolean
}

/**
 * The one sum behind every spending limit: before a turn is queued, before each model call of a turn, and before each call of a
 * summary that a person asked for. The database keeps the total of the turns, and when a cost of one was missing (0121).
 * Summaries by hand have a run but no turn, so their calls are added here. `exceptRun`: without this turn, for a caller that
 * counts its calls itself.
 */
export function jobSpend(sqlite: DatabaseSync, jobId: string, exceptRun = ''): JobSpend {
  const turns = sqlite
    .prepare(
      `SELECT j.spend_cap_usd AS cap, COALESCE(j.cost_unknown_accepted_at, '') AS accepted,
         j.spent_nanos - COALESCE((SELECT m.spent_nanos FROM message_runs m WHERE m.run_id = ?1 AND m.job_id = j.id), 0) AS nanos,
         EXISTS (SELECT 1 FROM message_runs o WHERE o.job_id = j.id AND o.run_id IS NOT ?1
                 AND o.cost_unknown_at > COALESCE(j.cost_unknown_accepted_at, '')) AS unknown
       FROM jobs j WHERE j.id = ?2`,
    )
    .get(exceptRun, jobId) as
    { cap: number | null; accepted: string; nanos: number; unknown: number } | undefined
  if (!turns || turns.cap === null) return { cap: null, nanos: 0, unknown: false }
  const byHand = sqlite
    .prepare(
      `SELECT ${CALL_SUMS} FROM score_sessions s
       JOIN runs r ON r.profile = s.agent_id AND r.session_id = s.session_id
       JOIN model_calls c ON c.run_id = r.id
       WHERE s.job_id = ?2 AND r.runtime = 'score' AND r.score_turn_id IS NULL`,
    )
    .get(turns.accepted, jobId) as { nanos: number; missing: number }
  return {
    cap: turns.cap,
    nanos: turns.nanos + byHand.nanos,
    unknown: turns.unknown === 1 || byHand.missing > 0,
  }
}

/** What model calls cost, and how many costs are missing since `?1`. One that still runs is no missing cost yet. */
const CALL_SUMS = `COALESCE(SUM(CAST(ROUND(c.cost_usd * 1e9) AS INTEGER)), 0) AS nanos,
  TOTAL(c.outcome NOT IN ('rejected', 'started') AND c.cost_usd IS NULL AND COALESCE(c.ended_at, c.started_at) > ?1) AS missing`

export type SpendState = 'ok' | 'over' | 'unknown'

/** Whether the job may pay for one more model call. */
export const spendStateOf = ({ cap, nanos, unknown }: JobSpend): SpendState =>
  cap === null ? 'ok' : nanos >= cap * 1e9 ? 'over' : unknown ? 'unknown' : 'ok'

/** `jobSpend` for a turn that runs: its own calls so far instead of the total stored for it, which may be a step behind. */
export function jobSpendOfRun(sqlite: DatabaseSync, runId: string): JobSpend {
  const job = sqlite
    .prepare(
      `SELECT j.id, COALESCE(j.cost_unknown_accepted_at, '') AS accepted
       FROM message_runs m JOIN jobs j ON j.id = m.job_id WHERE m.run_id = ?`,
    )
    .get(runId) as { id: string; accepted: string } | undefined
  if (!job) return { cap: null, nanos: 0, unknown: false }
  const others = jobSpend(sqlite, job.id, runId)
  if (others.cap === null) return others
  const own = sqlite
    .prepare(`SELECT ${CALL_SUMS} FROM model_calls c WHERE c.run_id = ?2`)
    .get(job.accepted, runId) as { nanos: number; missing: number }
  return {
    cap: others.cap,
    nanos: others.nanos + own.nanos,
    unknown: others.unknown || own.missing > 0,
  }
}
