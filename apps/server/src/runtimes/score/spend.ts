import type { DatabaseSync } from 'node:sqlite'

/**
 * What the summaries that people asked for in this job cost, and whether a cost is missing since `accepted`. Their runs have no
 * message, so the job's stored total doesn't have them.
 */
export function spentByHand(
  sqlite: DatabaseSync,
  jobId: string,
  accepted: string,
): { nanos: number; unknown: boolean } {
  const { nanos, missing } = sqlite
    .prepare(
      `SELECT COALESCE(SUM(CAST(ROUND(c.cost_usd * 1e9) AS INTEGER)), 0) AS nanos,
         TOTAL(c.outcome NOT IN ('rejected', 'started') AND c.cost_usd IS NULL AND c.ended_at > ?) AS missing
       FROM score_sessions s JOIN runs r ON r.profile = s.agent_id AND r.session_id = s.session_id
       JOIN model_calls c ON c.run_id = r.id
       WHERE s.job_id = ? AND r.runtime = 'score' AND r.score_turn_id IS NULL`,
    )
    .get(accepted, jobId) as { nanos: number; missing: number }
  return { nanos, unknown: missing > 0 }
}

/**
 * Whether the run may make another model call under its job's spending limit (RT-runtime.md 6.3). What the job's other runs
 * cost so far counts, and what this run's own calls cost; the running turn is not added again as an estimate. A cost that
 * isn't known stops it until the person accepts it, whichever run it is from. The database keeps the job's total, in
 * billionths of a dollar, and when a run's cost was missing (0121), so a long job is no slower than a short one.
 */
export function spendState(sqlite: DatabaseSync, runId: string): 'ok' | 'over' | 'unknown' {
  const job = sqlite
    .prepare(
      `SELECT j.id, j.spend_cap_usd AS cap, j.cost_unknown_accepted_at AS accepted, j.spent_nanos - m.spent_nanos AS others,
         EXISTS (SELECT 1 FROM message_runs o WHERE o.job_id = j.id AND o.message_id != m.message_id
                 AND o.cost_unknown_at > COALESCE(j.cost_unknown_accepted_at, '')) AS unknown
       FROM message_runs m JOIN jobs j ON j.id = m.job_id WHERE m.run_id = ?`,
    )
    .get(runId) as
    | { id: string; cap: number | null; accepted: string | null; others: number; unknown: number }
    | undefined
  if (!job || job.cap === null) return 'ok'
  const own = sqlite
    .prepare(
      `SELECT COALESCE(SUM(CAST(ROUND(cost_usd * 1e9) AS INTEGER)), 0) AS nanos,
         TOTAL(outcome NOT IN ('rejected', 'started') AND cost_usd IS NULL AND COALESCE(ended_at, started_at) > ?) AS unknown_calls
       FROM model_calls WHERE run_id = ?`,
    )
    .get(job.accepted ?? '', runId) as { nanos: number; unknown_calls: number }
  const byHand = spentByHand(sqlite, job.id, job.accepted ?? '')
  if (job.others + byHand.nanos + own.nanos >= job.cap * 1e9) return 'over'
  return job.unknown || byHand.unknown || own.unknown_calls > 0 ? 'unknown' : 'ok'
}
