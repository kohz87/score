import type { DatabaseSync } from 'node:sqlite'
import { dayKey } from '../reports-time.ts'

// The limit of a day (RT.U5-1, step C). There is no second ledger: what a call may cost at most stands in its own row of
// `model_calls` before it is sent, so two at once, a crash and a restart all see it. All of it is inside a transaction.

/**
 * What the day's calls cost: what is known of those that ended well, and for every other one what it could have cost. One that
 * the vendor turned down cost nothing. All calls of the day count, whichever agent was the main one then.
 */
export const usedOn = (sqlite: DatabaseSync, day: string): number =>
  Number(
    sqlite
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN outcome = 'rejected' THEN 0 WHEN outcome = 'ok' THEN COALESCE(cost_usd, most_usd)
                              ELSE most_usd END), 0) AS usd FROM model_calls WHERE limit_day = ?`,
      )
      .get(day)?.['usd'],
  )

/**
 * Calls that count for a day that hasn't come: the clock was ahead, or the person moved west. They count today, so that no
 * change of the clock makes room.
 */
export const pullDaysBack = (sqlite: DatabaseSync, today: string): void =>
  void sqlite.prepare('UPDATE model_calls SET limit_day = ?1 WHERE limit_day > ?1').run(today)

export function usedToday(sqlite: DatabaseSync, timezone: string, now: string): number {
  const today = dayKey(Date.parse(now), timezone)
  return Number(
    sqlite
      .prepare('SELECT DISTINCT limit_day AS day FROM model_calls WHERE limit_day >= ?')
      .all(today)
      .reduce((sum, row) => sum + usedOn(sqlite, String(row['day'])), 0),
  )
}

/** Keeps room for the newest call of the run, which wasn't sent yet. False: there isn't enough left, and nothing was kept. */
export function keepRoom(
  sqlite: DatabaseSync,
  {
    runId,
    mostUsd,
    usdPerDay,
    timezone,
  }: { runId: string; mostUsd: number | null; usdPerDay: number; timezone: string },
  now: string,
): boolean {
  const today = dayKey(Date.parse(now), timezone)
  pullDaysBack(sqlite, today)
  // A price that isn't known fits into no limit.
  if (mostUsd === null || usedOn(sqlite, today) + mostUsd > usdPerDay) return false
  const { changes } = sqlite
    .prepare(
      `UPDATE model_calls SET most_usd = ?, limit_day = ? WHERE run_id = ? AND outcome = 'started' AND most_usd IS NULL
       AND n = (SELECT MAX(n) FROM model_calls WHERE run_id = ?)`,
    )
    .run(mostUsd, today, runId, runId)
  return Number(changes) === 1
}
