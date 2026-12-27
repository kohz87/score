import type { DatabaseSync } from 'node:sqlite'
import { eachRow, type Troubles } from '../db/row-by-row.ts'
import { nextFire } from './schedule-next.ts'

// A recipe's schedule whose times a wrong clock set (R5-3g), put right as `jobsAhead` and `correctJob` do for Score's own jobs.
// `set_at` is when the schedule was last set or moved on, by the clock of that moment.

/** What the log calls one that can't be read. */
export const scheduleOf = (workflowId: string): string => `The schedule of recipe ${workflowId}`

interface Row {
  workflow_id: string
  schedule: string
  timezone: string
  anchor_at: string
  next_run_at: string
  last_at: string | null
  last_outcome: 'started' | 'missed' | 'failed' | null
  set_at: string
}
interface Correction {
  id: string
  next: string
  anchor: string
  /** `drop`: a time noted as missed that is still to come. `now`: a run whose time lies too far ahead to be true. */
  last: 'keep' | 'drop' | 'now'
}

/** What lies further ahead was written while the computer's clock was wrong. */
const DAY = 86_400_000

/** The schedules that would be silent for longer than they say, with what they become. */
export function schedulesAhead(
  sqlite: DatabaseSync,
  now: string,
  troubles?: Troubles,
): Correction[] {
  const latest = new Date(Date.parse(now) + DAY).toISOString()
  const rows = sqlite
    .prepare(
      `SELECT workflow_id, schedule, timezone, anchor_at, next_run_at, last_at, last_outcome, set_at
       FROM recipe_schedules WHERE enabled = 1 AND next_run_at > ?`,
    )
    .all(now) as unknown as Row[]
  return eachRow(
    rows,
    (row) => scheduleOf(row.workflow_id),
    (row) => {
      const anchor = row.anchor_at > latest ? now : row.anchor_at
      const after = (from: string): string | undefined =>
        nextFire(row.schedule, row.timezone, new Date(from), new Date(anchor))?.toISOString()
      if (row.set_at <= now) {
        // Moved on before `set_at` followed it: only a time that no small step back of the clock explains is wrong.
        const most = after(latest)
        if (most === undefined || row.next_run_at <= most) return []
      }
      const { last_at: at, last_outcome: outcome } = row
      const last =
        at === null || at <= now
          ? 'keep'
          : outcome === 'missed' && row.set_at > latest
            ? 'drop'
            : at > latest
              ? 'now'
              : 'keep'
      // What was run or noted as missed before a small step back doesn't come again.
      const known = [now, anchor]
      if (at !== null && at <= latest && last === 'keep') known.push(at)
      if (outcome === 'missed' && row.set_at <= latest) known.push(row.set_at)
      const next = after(known.sort().at(-1)!)
      return next !== undefined && next < row.next_run_at
        ? [{ id: row.workflow_id, next, anchor, last }]
        : []
    },
    troubles,
  )
}

export function correctSchedule(
  sqlite: DatabaseSync,
  { id, next, anchor, last }: Correction,
  now: string,
): void {
  sqlite
    .prepare(
      'UPDATE recipe_schedules SET next_run_at = ?, anchor_at = ?, set_at = ? WHERE workflow_id = ?',
    )
    .run(next, anchor, now, id)
  if (last === 'now')
    sqlite.prepare('UPDATE recipe_schedules SET last_at = ? WHERE workflow_id = ?').run(now, id)
  else if (last === 'drop')
    sqlite
      .prepare(
        `UPDATE recipe_schedules SET last_at = NULL, last_outcome = NULL, last_brief_id = NULL, last_reason = NULL
         WHERE workflow_id = ?`,
      )
      .run(id)
}
