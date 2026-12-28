import type { DatabaseSync } from 'node:sqlite'
import { getCodingQuota } from '../../../runtimes/coding/store.ts'

// When the limit of a program's plan is used up (decision 244): only what the program itself says and reports counts. A full window
// alone proves nothing, for some plans go on beyond it and the turn may have failed for another reason.

/** After the moment it names, for the clocks of two computers differ. */
const LATER_MS = 60_000
/** As Claude Code and Codex say it. "Rate limit" isn't among them: that one is over in a moment. Nor is one of turns or words. */
const SAYS =
  /\b(?:usage|session|weekly|daily|monthly|plan|opus|sonnet|haiku|fable|\d+[- ]?h(?:ours?)?) limit\b|\bhit your (?!rate )(?:[\w-]+ )?limit\b/i
/** No plan has a longer window than a week. What resets later isn't waited for: the person is asked. */
const FAR_MS = 8 * 24 * 3_600_000
export const isFar = (until: string, now: string): boolean =>
  Date.parse(until) - Date.parse(now) > FAR_MS

/** Percent; programs round. */
const FULL = 99

export interface UsedUp {
  /** Null: the program didn't say when it resets. */
  until: string | null
}
/** Of a turn that didn't complete. Null: it had another reason. */
export function usedUp(
  sqlite: DatabaseSync,
  { turnId, agentId, why }: { turnId: string | null; agentId: string; why: string | null },
  now: string,
): UsedUp | null {
  if (why === null || !SAYS.test(why)) return null
  const run = sqlite
    .prepare(
      'SELECT r.started_at FROM message_runs m JOIN runs r ON r.id = m.run_id WHERE m.turn_id = ?',
    )
    .get(turnId)
  const quota = getCodingQuota(sqlite, agentId)
  // A reading from before this turn may be of another day.
  const fresh = run && quota && Date.parse(quota.seenAt) >= Date.parse(String(run['started_at']))
  const resets = (fresh ? quota.windows : []).flatMap(({ usedPercent, resetsAt }) =>
    usedPercent !== null && usedPercent >= FULL && resetsAt !== null && resetsAt > now
      ? [resetsAt]
      : [],
  )
  return { until: resets.sort().at(-1) ?? null }
}
export const isReset = (until: string, now: string): boolean =>
  Date.parse(now) >= Date.parse(until) + LATER_MS

/** Whether its program has told how much of a limit is used. */
export const reportsLimit = (sqlite: DatabaseSync, agentId: string): boolean =>
  getCodingQuota(sqlite, agentId)?.windows.some(({ usedPercent }) => usedPercent !== null) === true
