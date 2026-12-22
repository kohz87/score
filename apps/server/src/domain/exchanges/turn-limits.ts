import type { DatabaseSync } from 'node:sqlite'
import { EXCHANGE_LIMITS } from '@score/contract'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { exchangeRow } from './row-reads.ts'
import type { ExchangeRow, JobRow } from './row-schemas.ts'
import { updateExchange } from './row-writes.ts'

// The turn limits a person may set (decision 197): none by default, stored as NULL.

/**
 * The job's agent-started turns that count toward its limit, in an exchange or not (hop > 0: an answer back to a
 * person-started turn too). Counted no further than `upTo`, so a long job costs no more than its limit.
 */
export function turnsCounted(sqlite: DatabaseSync, job: JobRow, upTo: number): number {
  return (
    sqlite
      .prepare(
        `SELECT count(*) AS n FROM (
           SELECT 1 FROM message_runs WHERE job_id = ? AND created_at > ? AND hop > 0 AND purpose IS NULL
             AND (state IN ('pending', 'active', 'completed') OR run_id IS NOT NULL) LIMIT ?)`,
      )
      .get(job.id, job.turns_from, upTo) as { n: number }
  ).n
}

/** How many turns the lead may give a paused exchange, once: the job's own limit per exchange, else the person's most. */
export const leadExtensionMax = (job: JobRow | null): number =>
  job?.exchange_turns_max ?? EXCHANGE_LIMITS.moreTurnsMax

/** Raises the limit an exchange paused at. A limit taken off meanwhile stays off. */
export function raiseTurnLimit(
  sqlite: DatabaseSync,
  exchange: ExchangeRow,
  turns: number,
  now: string,
): DomainEventDraft[] {
  if (exchange.pause_reason === 'job_limit') {
    sqlite
      .prepare('UPDATE jobs SET turns_max = turns_max + ? WHERE id = ?')
      .run(turns, exchange.job_id)
    return []
  }
  if (exchange.pause_reason !== 'exchange_budget' || exchange.turns_max === null) return []
  return updateExchange(sqlite, exchange.id, { turns_max: exchange.turns_max + turns }, now)
}

/** The words an agent gets about its exchange's turns; nothing without a limit. */
export function turnsLine(sqlite: DatabaseSync, exchangeId: string | null | undefined): string {
  const exchange = exchangeId ? exchangeRow(sqlite, exchangeId) : null
  return exchange && exchange.turns_max !== null
    ? `This exchange has used ${exchange.turns_used} of ${exchange.turns_max} turns.`
    : ''
}
