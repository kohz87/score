import type { DatabaseSync } from 'node:sqlite'
import { EXCHANGE_LIMITS, type Exchange, type Job } from '@score/contract'
import { z } from 'zod'
import { exchangeFromRow } from './exchange-view.ts'
import { jobFromRow } from './job-view.ts'
import { EXCHANGE_SELECT, OPEN_EXCHANGE } from './row-reads.ts'
import { ExchangeRowSchema, JobRowSchema } from './row-schemas.ts'

/** The room's jobs, the default first; closed ones only when asked (`closed`: the job menu's "Closed jobs"). */
export function listJobs(sqlite: DatabaseSync, roomId: string, { closed = false } = {}): Job[] {
  return z
    .array(JobRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT * FROM jobs WHERE room_id = ? AND deleted_at IS NULL ${closed ? '' : "AND state != 'closed'"}
           ORDER BY is_default DESC, created_at, id`,
        )
        .all(roomId),
    )
    .map((row) => jobFromRow(sqlite, row))
}

/** Every exchange that goes on or waits, and the newest finished ones: a job may have thousands (decision 197). */
export function listExchanges(sqlite: DatabaseSync, jobId: string): Exchange[] {
  return z
    .array(ExchangeRowSchema)
    .parse(
      sqlite
        .prepare(
          `${EXCHANGE_SELECT} WHERE x.id IN (
             SELECT id FROM exchanges WHERE job_id = ?1 AND ${OPEN_EXCHANGE}
             UNION SELECT id FROM (
               SELECT id FROM exchanges WHERE job_id = ?1 ORDER BY rowid DESC LIMIT ?2)
           ) ORDER BY x.created_at, x.id`,
        )
        .all(jobId, EXCHANGE_LIMITS.listed),
    )
    .map((row) => exchangeFromRow(sqlite, row))
}
