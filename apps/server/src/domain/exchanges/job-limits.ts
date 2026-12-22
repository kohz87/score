import type { DatabaseSync } from 'node:sqlite'
import type { ExchangePauseReason, JobSubagentsRequest } from '@score/contract'
import type { DomainEventDraft } from '../../hub/ingest.ts'
import { HttpError } from '../../errors.ts'
import { heldTurn, jobLimitFor, limitFor, release } from './budget.ts'
import type { Decided } from './decisions.ts'
import { stopDecider } from './exchange-stops.ts'
import { assertJobOpen } from './job-life.ts'
import { changeJobSubagents } from '../subagents.ts'
import { exchangeRow, jobEvent, jobRow } from './store.ts'

/**
 * Sets a job's turn limit while it runs, or takes every turn limit off (null: the job's and its exchanges'). A number
 * counts the turns agents start from now on. What had paused at a turn limit and now may go on goes on at once.
 */
export function setJobTurnLimit(
  sqlite: DatabaseSync,
  jobId: string,
  limit: number | null,
  now: string,
): Decided {
  if (!jobRow(sqlite, jobId)) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  assertJobOpen(sqlite, jobId)
  sqlite
    .prepare(
      `UPDATE jobs SET turns_max = ?, turns_from = ?, exchange_turns_max = CASE WHEN ? THEN NULL ELSE exchange_turns_max END,
         updated_at = ?, version = version + 1 WHERE id = ?`,
    )
    .run(limit, limit === null ? '' : now, Number(limit === null), now, jobId)
  if (limit === null)
    sqlite
      .prepare(
        `UPDATE exchanges SET turns_max = NULL, updated_at = ?, version = version + 1
         WHERE job_id = ? AND turns_max IS NOT NULL`,
      )
      .run(now, jobId)
  const gone = goOn(sqlite, jobId, ['exchange_budget', 'job_limit'], now)
  return { drafts: [...gone.drafts, ...jobEvent(sqlite, jobId)], running: gone.running }
}

/** Changes a job's subagent limits; a talk that had paused at the total goes on at once when it is raised or taken off. */
export function setJobSubagents(
  sqlite: DatabaseSync,
  jobId: string,
  change: JobSubagentsRequest,
  now: string,
): Decided {
  const drafts = changeJobSubagents(sqlite, jobId, change)
  const gone = goOn(sqlite, jobId, ['subagent_total'], now)
  const job = gone.drafts.length > 0 ? jobEvent(sqlite, jobId) : []
  return { drafts: [...drafts, ...gone.drafts, ...job], running: gone.running }
}

/** Sends on what waited at one of these limits and no longer reaches it. */
function goOn(
  sqlite: DatabaseSync,
  jobId: string,
  reasons: ExchangePauseReason[],
  now: string,
): Decided {
  const drafts: DomainEventDraft[] = []
  const running: Decided['running'] = []
  const paused = sqlite
    .prepare(
      `SELECT id FROM exchanges WHERE job_id = ? AND state = 'paused_budget'
         AND pause_reason IN (SELECT value FROM json_each(?)) ORDER BY created_at, id`,
    )
    .all(jobId, JSON.stringify(reasons)) as { id: string }[]
  for (const { id } of paused) {
    const exchange = exchangeRow(sqlite, id)!
    const held = heldTurn(sqlite, id)
    if (!held) continue
    const still = held.exchangeId
      ? limitFor(sqlite, held.exchangeId)
      : jobLimitFor(sqlite, exchange.job_id)
    if (still === exchange.pause_reason) continue
    running.push(...stopDecider(sqlite, exchange, now))
    drafts.push(...release(sqlite, id, now, { check: true }))
  }
  return { drafts, running }
}

/**
 * The person goes on although some costs of the job aren't known: those until now no longer stop it, a later one does. For
 * a turn that ended on one there is no pause card, only the failed reply: after this, Retry works. A pause that waits for
 * the same answer keeps its own card.
 */
export function acceptUnknownCost(
  sqlite: DatabaseSync,
  jobId: string,
  now: string,
): DomainEventDraft[] {
  if (!jobRow(sqlite, jobId)) throw new HttpError(404, 'not_found', 'Couldn’t find that job.')
  assertJobOpen(sqlite, jobId)
  sqlite
    .prepare(
      'UPDATE jobs SET cost_unknown_accepted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?',
    )
    .run(now, now, jobId)
  return jobEvent(sqlite, jobId)
}
