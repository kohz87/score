import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import type { RunSpend } from '../domain/run-spend.ts'
import type { ReportWindow } from '../domain/reports-types.ts'

/** What an app's questions cost in a window. As with `RunSpend`, the amount never stands alone. */
export interface AppSpend {
  appId: string
  /** "App: cost dashboard" */
  name: string
  calls: number
  /** Of the questions whose use is known. */
  knownTokens: number
  /** The sum of the known costs; 0 without any. */
  knownUsd: number
  /** Questions that are over and whose cost nobody knows. */
  unknownCalls: number
  /** Questions that are being answered. */
  openCalls: number
}

const Row = z.object({
  ...{ appId: z.string(), name: z.string(), calls: z.number(), knownTokens: z.number() },
  ...{ knownUsd: z.number(), unknownCalls: z.number(), openCalls: z.number() },
})

/** One row for each app that asked something on these days, the newest first. Reports read it beside the runs' spend. */
export const appSpendInWindow = (
  sqlite: DatabaseSync,
  { days }: Pick<ReportWindow, 'days'>,
): AppSpend[] =>
  z.array(Row).parse(
    sqlite
      .prepare(
        `SELECT c.app_id AS appId, 'App: ' || coalesce(a.name, 'deleted') AS name, count(*) AS calls,
           coalesce(sum(c.tokens), 0) AS knownTokens, total(c.cost_usd) AS knownUsd,
           sum(c.status IN ('done', 'unknown') AND c.cost_usd IS NULL) AS unknownCalls,
           sum(c.status = 'reserved') AS openCalls
         FROM app_calls c LEFT JOIN apps a ON a.id = c.app_id
         WHERE c.day BETWEEN ? AND ? GROUP BY c.app_id ORDER BY max(c.at) DESC, c.app_id`,
      )
      .all(days[0] ?? '', days.at(-1) ?? ''),
  )

/** The same in the shape of a run's spend, so that totals and days add both up by one rule. */
export const asRunSpend = ({
  appId,
  calls,
  knownUsd,
  unknownCalls,
  openCalls,
}: AppSpend): RunSpend => ({
  ...{ agentId: appId, knownUsd, unknownRuns: unknownCalls, openRuns: openCalls },
  basis: calls === unknownCalls + openCalls ? 'unknown' : 'reported',
})
