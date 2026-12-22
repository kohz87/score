import type { DatabaseSync } from 'node:sqlite'
import { terminalStatuses } from '../../domain/engine/run-records.ts'

const ENDED = terminalStatuses.map((status) => `'${status}'`).join(', ')

/**
 * Whether the run may make another model call under its job's spending limit (RT-runtime.md 6.3). What the job's other runs
 * cost so far counts, and what this run's own calls cost; the running turn is not added again as an estimate. A cost that
 * isn't known stops it until the person accepts it, whichever run it is from.
 */
export function spendState(sqlite: DatabaseSync, runId: string): 'ok' | 'over' | 'unknown' {
  const job = sqlite
    .prepare(
      `SELECT j.id, j.spend_cap_usd AS cap, j.cost_unknown_accepted_at AS accepted
       FROM message_runs m JOIN jobs j ON j.id = m.job_id WHERE m.run_id = ?`,
    )
    .get(runId) as { id: string; cap: number | null; accepted: string | null } | undefined
  if (!job || job.cap === null) return 'ok'
  const spent = sqlite
    .prepare(
      `SELECT TOTAL(r.cost_usd) AS usd,
         TOTAL(r.status IN (${ENDED}) AND (r.cost_usd IS NULL OR r.cost_kind = 'unknown')
               AND COALESCE(r.ended_at, r.started_at) > ?) AS unknown_runs
       FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE m.job_id = ? AND r.id != ?`,
    )
    .get(job.accepted ?? '', job.id, runId) as { usd: number; unknown_runs: number }
  const own = sqlite
    .prepare(
      `SELECT TOTAL(cost_usd) AS usd,
         TOTAL(outcome != 'rejected' AND cost_usd IS NULL AND COALESCE(ended_at, started_at) > ?) AS unknown_calls
       FROM model_calls WHERE run_id = ?`,
    )
    .get(job.accepted ?? '', runId) as { usd: number; unknown_calls: number }
  if (spent.usd + own.usd >= job.cap) return 'over'
  return spent.unknown_runs + own.unknown_calls > 0 ? 'unknown' : 'ok'
}
