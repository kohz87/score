import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { dayKey } from '../reports-time.ts'
import { teamPausedAt } from '../team-pause.ts'
import { lookingOfMain, type Looking } from './settings.ts'

// The turns nobody watches (`home_looks`): which run is one, and whether it may go on. The gate and the money ask here, at
// every step, so whatever stops looking around stops a turn that is under way too.

export const LOOK_KINDS = ['look', 'opening', 'calendar'] as const
export type LookKind = (typeof LOOK_KINDS)[number]
export type LookOutcome = 'done' | 'limit' | 'failed' | 'stopped'

const LookSchema = z.object({
  runId: z.string(),
  agentId: z.string(),
  kind: z.enum(LOOK_KINDS),
  sources: z.string().transform((text) => z.array(z.string()).parse(JSON.parse(text))),
  open: z.literal([0, 1]).transform((value) => value === 1),
})
export type Look = z.infer<typeof LookSchema>

/** Null: an ordinary run. */
export function lookOf(sqlite: DatabaseSync, runId: string): Look | null {
  const row = sqlite
    .prepare(
      `SELECT run_id AS runId, agent_id AS agentId, kind, sources, ended_at IS NULL AS open FROM home_looks WHERE run_id = ?`,
    )
    .get(runId)
  return row === undefined ? null : LookSchema.parse(row)
}

/** The settings that let this kind of turn go on now; null: something stopped it. */
export function mayLook(
  sqlite: DatabaseSync,
  { agentId, kind }: Pick<Look, 'agentId' | 'kind'>,
): Looking | null {
  const now = lookingOfMain(sqlite)
  if (now?.agentId !== agentId || teamPausedAt(sqlite) !== null) return null
  const on = kind === 'calendar' ? now.brief.on : now.look.on && (kind === 'look' || now.brief.on)
  return on ? now : null
}

/** What this turn may read now: what it began with, less what was switched off since. */
export function sourcesNow(sqlite: DatabaseSync, look: Look): ReadonlySet<string> {
  const now = look.open ? mayLook(sqlite, look) : null
  if (!now) return new Set()
  const { sources } = now.look
  return new Set(
    look.kind === 'look'
      ? look.sources.filter((one) => sources.some((id) => id === one))
      : look.sources,
  )
}

/** False: one of this kind is under way. */
export function beginLook(
  sqlite: DatabaseSync,
  look: { runId: string; agentId: string; kind: LookKind; sources: readonly string[] },
  { timezone, usdPerDay }: { timezone: string; usdPerDay: number },
  now: string,
): boolean {
  const { changes } = sqlite
    .prepare(
      `INSERT INTO home_looks (run_id, agent_id, kind, sources, day, usd_per_day, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .run(
      ...[look.runId, look.agentId, look.kind, JSON.stringify(look.sources)],
      ...[dayKey(Date.parse(now), timezone), usdPerDay, now],
    )
  return Number(changes) === 1
}

export const endLook = (
  sqlite: DatabaseSync,
  runId: string,
  outcome: LookOutcome,
  now: string,
): void =>
  void sqlite
    .prepare(
      'UPDATE home_looks SET ended_at = ?, outcome = ? WHERE run_id = ? AND ended_at IS NULL',
    )
    .run(now, outcome, runId)

/** After a restart: no turn goes on. */
export const endCutLooks = (sqlite: DatabaseSync, now: string): void =>
  void sqlite
    .prepare(
      `UPDATE home_looks SET ended_at = ?, outcome = 'failed' WHERE ended_at IS NULL
       AND run_id NOT IN (SELECT id FROM runs WHERE status IN ('queued', 'running', 'waiting_for_approval'))`,
    )
    .run(now)

/** The day's limit was reached, and it wasn't raised since: then nothing more is tried that day. */
export const limitReached = (
  sqlite: DatabaseSync,
  { timezone, usdPerDay }: { timezone: string; usdPerDay: number },
  now: string,
): boolean =>
  sqlite
    .prepare("SELECT 1 FROM home_looks WHERE day >= ? AND outcome = 'limit' AND usd_per_day >= ?")
    .get(dayKey(Date.parse(now), timezone), usdPerDay) !== undefined

const LastSchema = z.object({ at: z.string().nullable(), running: z.number() })
export function lastLook(
  sqlite: DatabaseSync,
  agentId: string,
): { at: string | null; running: boolean } {
  const { at, running } = LastSchema.parse(
    sqlite
      .prepare(
        `SELECT MAX(CASE WHEN outcome = 'done' THEN ended_at END) AS at, COALESCE(SUM(ended_at IS NULL), 0) AS running
         FROM home_looks WHERE agent_id = ? AND kind = 'look'`,
      )
      .get(agentId),
  )
  return { at, running: running > 0 }
}

/** Of the last look that ended: it went wrong for another reason than the limit. */
export const lastFailed = (sqlite: DatabaseSync, agentId: string): boolean =>
  sqlite
    .prepare(
      `SELECT outcome FROM home_looks WHERE agent_id = ? AND kind = 'look' AND ended_at IS NOT NULL
       ORDER BY ended_at DESC LIMIT 1`,
    )
    .get(agentId)?.['outcome'] === 'failed'
