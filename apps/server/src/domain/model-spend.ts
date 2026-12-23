import { CodingRuntimeSchema, type Reports } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { money } from './reports-metrics.ts'
import type { ReportWindow } from './reports-types.ts'
import type { CountsRun } from './run-spend.ts'

/** What one model cost in a window, as far as Score knows which model it was. */
export interface ModelSpend {
  model: string
  usd: number
  estimated: boolean
}

const Row = z.object({
  ...{ profile: z.string(), runtime: z.string(), model: z.string() },
  ...{ usd: z.number(), estimated: z.int() },
})

/** As SQL: the runs of coding agents. */
const CODING = CodingRuntimeSchema.options.map((name) => `'${name}'`).join(', ')

/**
 * Spend by model (U1-32): the calls of Score's own agents, the coding agents' runs that name a model, and the questions of
 * apps. Only of runs whose cost counts (`runSpendInWindow`), so that this never adds up to more than the spend by agent. Hermes
 * keeps its costs per session, of which Score knows no model.
 */
export function modelSpendInWindow(
  sqlite: DatabaseSync,
  { from, to, days }: ReportWindow,
  counts: CountsRun = () => true,
): ModelSpend[] {
  const range = [new Date(from).toISOString(), new Date(to).toISOString()]
  const rows = z.array(Row).parse(
    sqlite
      .prepare(
        `WITH own AS (
           SELECT id, profile, runtime, cost_usd, cost_kind FROM runs
           WHERE started_at >= ?1 AND started_at <= ?2 AND cost_usd IS NOT NULL AND cost_kind IS NOT 'unknown')
         SELECT o.profile, o.runtime, c.model, total(c.cost_usd) AS usd, max(c.cost_kind = 'estimated') AS estimated
         FROM own o JOIN model_calls c ON c.run_id = o.id
         WHERE o.runtime = 'score' AND c.cost_usd IS NOT NULL GROUP BY o.profile, o.runtime, c.model
         UNION ALL
         SELECT o.profile, o.runtime, m.model, total(o.cost_usd), max(o.cost_kind IS 'estimated')
         FROM own o JOIN message_runs m ON m.run_id = o.id
         WHERE o.runtime IN (${CODING}) AND m.model != '' GROUP BY o.profile, o.runtime, m.model`,
      )
      .all(...range),
  )
  const asked = z.array(Row.pick({ model: true, usd: true })).parse(
    sqlite
      .prepare(
        `SELECT model, total(cost_usd) AS usd FROM app_calls
         WHERE day BETWEEN ? AND ? AND cost_usd IS NOT NULL GROUP BY model`,
      )
      .all(days[0] ?? '', days.at(-1) ?? ''),
  )
  const all = [
    ...rows.filter((row) => counts(row.profile, row.runtime)),
    ...asked.map((row) => ({ ...row, estimated: 0 })),
  ]
  return [...Map.groupBy(all, ({ model }) => model)].map(([model, mine]) => ({
    model,
    usd: mine.reduce((total, row) => total + row.usd, 0),
    estimated: mine.some((row) => row.estimated > 0),
  }))
}

/** Less than this is what rounding leaves. */
const HALF_A_CENT = 0.005

/** The rows for the page, the dearest first; last, with `model: null`, what of the total belongs to no known model. */
export function byModelOf(
  spend: readonly ModelSpend[],
  totalUsd: number | null,
): NonNullable<Reports['byModel']> | undefined {
  if (spend.length === 0) return undefined
  const rest = (totalUsd ?? 0) - spend.reduce((total, { usd }) => total + usd, 0)
  return [
    ...[...spend]
      .sort((a, b) => b.usd - a.usd || (a.model < b.model ? -1 : 1))
      .map(({ model, usd, estimated }) => ({
        ...{ model, spendUsd: money(usd) ?? 0 },
        ...(estimated ? { estimated: true as const } : {}),
      })),
    ...(rest >= HALF_A_CENT ? [{ model: null, spendUsd: money(rest) ?? 0 }] : []),
  ]
}
