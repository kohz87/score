import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { isHermesRuntime } from '../engines/engine-of.ts'
import type { ReportWindow } from './reports-types.ts'
import type { CountsRun } from './run-spend.ts'

const Row = z.object({
  ...{ profile: z.string(), runtime: z.string(), bare: z.int(), told: z.int(), silent: z.int() },
  ...{ read: z.int().nonnegative(), written: z.int().nonnegative() },
})

/**
 * The tokens of the runs that are billed (`counts`), as their model calls were told them: all of the input, the cached share included,
 * and the output. `some`: something in the window used more than that: a call that didn't say, a run without a call, a session of Hermes, or what
 * apps asked, of which only one number is kept. Null: nothing was told.
 */
export function runTokensInWindow(
  sqlite: DatabaseSync,
  { from, to, days }: ReportWindow,
  counts: CountsRun = () => true,
): { read: number; written: number; some: boolean } | null {
  const rows = z
    .array(Row)
    .parse(
      sqlite
        .prepare(
          `WITH own AS (SELECT id, profile, runtime FROM runs WHERE started_at >= ? AND started_at <= ?),
           used AS (
             SELECT o.id, count(c.input_tokens) AS told, count(c.n) AS calls,
               coalesce(sum(c.outcome IN ('ok', 'failed', 'cancelled') AND c.service IS NULL AND (c.input_tokens IS NULL OR c.output_tokens IS NULL)), 0) AS silent,
               coalesce(sum(c.input_tokens), 0) AS read, coalesce(sum(c.output_tokens), 0) AS written
             FROM own o LEFT JOIN model_calls c ON c.run_id = o.id GROUP BY o.id)
           SELECT o.profile, o.runtime, sum(u.calls = 0) AS bare, sum(u.told > 0) AS told, sum(u.silent) AS silent,
             sum(u.read) AS read, sum(u.written) AS written
           FROM own o JOIN used u ON u.id = o.id GROUP BY o.profile, o.runtime`,
        )
        .all(new Date(from).toISOString(), new Date(to).toISOString()),
    )
    .filter(({ profile, runtime }) => counts(profile, runtime))
  const apps = sqlite
    .prepare('SELECT 1 FROM app_calls WHERE day BETWEEN ? AND ? LIMIT 1')
    .get(days[0] ?? '', days.at(-1) ?? '')
  const sum = (of: (row: z.infer<typeof Row>) => number) =>
    rows.reduce((total, row) => total + of(row), 0)
  if (sum(({ told }) => told) === 0) return null
  return {
    ...{ read: sum(({ read }) => read), written: sum(({ written }) => written) },
    some:
      apps !== undefined ||
      rows.some((row) => row.silent > 0 || row.bare > 0 || isHermesRuntime(row.runtime)),
  }
}
