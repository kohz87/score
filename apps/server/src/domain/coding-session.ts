import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { fitting, type TokenCount } from './coding-count.ts'

// The programs of coding agents say their tokens and cost as totals of the whole session (RT.U1-36). This keeps the last totals
// of each session and tells the share of one run from them.

const TotalSchema = z.object({
  ...{ input: z.int(), cached: z.int().nullable() },
  ...{ cacheWrite: z.int().nullable(), output: z.int() },
})
const ModelsSchema = z.record(z.string(), TotalSchema)
/** By model as the program names it; '' when it names none. */
type Models = z.infer<typeof ModelsSchema>
export interface SessionTotals {
  costUsd: number | null
  models: Models
}

/** What a program said at the end of a turn. */
export interface SaidUsage {
  /** Always the session's. */
  costUsd: number | null
  counts?: readonly TokenCount[] | undefined
  /** The counts are the session's, not of this turn. */
  ofSession?: boolean | undefined
}
export interface RunShare {
  costUsd: number | null
  counts: TokenCount[]
}

const less = (now: number | null, before: number | null): boolean =>
  now !== null && before !== null && now < before
const minus = (now: number | null, before: number | null): number | null =>
  now === null || before === null || now < before ? null : now - before
const plus = (one: number | null, other: number | null): number | null =>
  one === null || other === null ? null : one + other
/** In whole billionths, as spending limits count: so the shares add up to the total without drift. */
const nanos = (usd: number): number => Math.round(usd * 1e9)

/**
 * The share of the run that said `said`, and the session's totals after it. Any total smaller than before: the session began
 * again and all of it is this run's. A model that is gone says the same of the tokens, but not of the cost.
 */
export function shareOf(
  said: SaidUsage,
  before: SessionTotals | null,
  ownModel = '',
): { share: RunShare; totals: SessionTotals } {
  const counts = said.counts?.map(fitting)
  const now: Models = Object.fromEntries(
    (counts ?? []).map(({ model, ...of }) => [model ?? '', of]),
  )
  const known = Object.entries(before?.models ?? {})
  const totals = counts !== undefined && said.ofSession === true
  const anew =
    less(said.costUsd, before?.costUsd ?? null) ||
    (totals &&
      known.some(
        ([model, was]) =>
          less(now[model]?.input ?? null, was.input) ||
          less(now[model]?.output ?? null, was.output),
      ))
  const costBefore = anew ? null : (before?.costUsd ?? null)
  const gone = totals && known.some(([model]) => !Object.hasOwn(now, model))
  const models = new Map(anew || gone ? [] : known)

  const share = (counts ?? []).map((count): TokenCount => {
    const was = totals ? models.get(count.model ?? '') : undefined
    if (!was) return count
    return fitting({
      ...{ model: count.model, input: count.input - was.input, output: count.output - was.output },
      ...{
        cached: minus(count.cached, was.cached),
        cacheWrite: minus(count.cacheWrite, was.cacheWrite),
      },
    })
  })
  if (totals) models.clear()
  for (const { model, ...of } of counts ?? []) {
    // A count of this turn alone goes on top of what is known.
    const key = totals ? (model ?? '') : (model ?? ownModel)
    const was = models.get(key)
    models.set(
      key,
      was
        ? {
            ...{ input: was.input + of.input, output: was.output + of.output },
            ...{
              cached: plus(was.cached, of.cached),
              cacheWrite: plus(was.cacheWrite, of.cacheWrite),
            },
          }
        : of,
    )
  }
  return {
    share: {
      costUsd:
        said.costUsd === null || costBefore === null
          ? said.costUsd
          : (nanos(said.costUsd) - nanos(costBefore)) / 1e9,
      counts: share,
    },
    totals: { costUsd: said.costUsd ?? costBefore, models: Object.fromEntries(models) },
  }
}

const Row = z
  .object({ costUsd: z.number().nullable(), models: z.string() })
  .transform(({ costUsd, models }) => ({ costUsd, models: ModelsSchema.parse(JSON.parse(models)) }))

export function sessionTotals(
  sqlite: DatabaseSync,
  runtime: string,
  sessionId: string,
): SessionTotals | null {
  const row = sqlite
    .prepare(
      `SELECT cost_usd AS costUsd, models FROM coding_session_totals WHERE runtime = ? AND session_id = ?`,
    )
    .get(runtime, sessionId)
  return row ? Row.parse(row) : null
}

/** `runId`: the turn that said them; they go when it is deleted. */
export function keepSessionTotals(
  sqlite: DatabaseSync,
  session: { runtime: string; sessionId: string; runId: string },
  { costUsd, models }: SessionTotals,
): void {
  sqlite
    .prepare(
      `INSERT INTO coding_session_totals (runtime, session_id, run_id, cost_usd, models) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT DO UPDATE SET run_id = excluded.run_id, cost_usd = excluded.cost_usd, models = excluded.models`,
    )
    .run(session.runtime, session.sessionId, session.runId, costUsd, JSON.stringify(models))
}

/** A run that resumed nothing began this session: there is nothing before it. */
export function beginSession(sqlite: DatabaseSync, runtime: string, sessionId: string): void {
  sqlite
    .prepare('DELETE FROM coding_session_totals WHERE runtime = ? AND session_id = ?')
    .run(runtime, sessionId)
}
