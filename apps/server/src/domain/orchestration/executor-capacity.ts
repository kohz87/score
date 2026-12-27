import type { DatabaseSync } from 'node:sqlite'
import { ORCHESTRATION_QUOTA_BYTES } from './executor-types.ts'

// Counted by the database, so that a run nobody can read still counts.

const LIVE = "o.status NOT IN ('succeeded', 'finished_with_unresolved', 'stopped', 'failed')"
const numberOf = (sqlite: DatabaseSync, sql: string): number =>
  sqlite.prepare(sql).get()!['n'] as number

/** Orchestrations that hold capacity: running ones, and finished ones whose attempts are still not confirmed ended. */
export const capacityUsed = (sqlite: DatabaseSync): number =>
  numberOf(
    sqlite,
    `SELECT COUNT(*) AS n FROM orchestrations o WHERE ${LIVE} OR EXISTS (
       SELECT 1 FROM orc_attempts a WHERE a.orchestration_id = o.id AND a.state = 'unknown' AND a.abandoned_at IS NULL)`,
  )

/** More than there is for all runs together can't be what one of them holds: it is damaged, and must not leave the others no room. */
const bytes = (column: string, otherwise: string): string =>
  `CASE WHEN ${column} BETWEEN 0 AND ${ORCHESTRATION_QUOTA_BYTES} THEN ${column} ELSE ${otherwise} END`
const RESERVED = bytes('o.reserve_bytes', '0')
const STORED = bytes('o.stored_bytes', RESERVED)

/** Storage reserved or stored by every orchestration, using the larger of the two for live runs. */
export const quotaUsed = (sqlite: DatabaseSync): number =>
  numberOf(
    sqlite,
    `SELECT COALESCE(SUM(CASE WHEN ${LIVE} THEN max(${RESERVED}, ${STORED}) ELSE ${STORED} END), 0) AS n
     FROM orchestrations o`,
  )
