import type { CodingAgentsReport, Runtime } from '@score/contract'
import type { DatabaseSync } from 'node:sqlite'
import { codingUseInWindow, type CodingUse } from './coding-tokens.ts'
import { addPrices, type ApiPrice, type ApiPriceOf } from './prices/api-price.ts'
import { money } from './reports-metrics.ts'
import type { CacheTokens } from './reports-types.ts'
import type { CountsRun } from './run-spend.ts'

// Coding agents in Reports (RT.U1-36): their tokens at API prices. Nothing here is read by a spending limit.

export interface CodingGauge {
  report: CodingAgentsReport
  byModel: { model: string; price: ApiPrice }[]
  /** Of the agents whose every run says its cached share. */
  cache: Map<string, CacheTokens>
  /** The program of each coding agent's row. One of Score that only searched through Codex is not in it. */
  runtimes: Map<string, Runtime>
}

const view = ({ usd, atMost }: ApiPrice) => ({
  usd: money(usd),
  ...(atMost ? { atMost: true as const } : {}),
})
const sumOf = <T>(all: readonly T[], of: (one: T) => number) =>
  all.reduce((total, one) => total + of(one), 0)

/** Null without a run of a coding agent in the window. */
export function codingGauge(
  sqlite: DatabaseSync,
  window: { from: number; to: number },
  priceOf: ApiPriceOf,
  counts?: CountsRun,
): CodingGauge | null {
  const { runs, use } = codingUseInWindow(sqlite, window, counts)
  if (runs.length === 0) return null
  const priced = use.map((one) => ({ ...one, price: priceOf(one, one.runtime, one.model) }))
  const pricesOf = (some: readonly (typeof priced)[number][]) =>
    addPrices(some.map(({ price }) => price))
  const rows = runs
    .map(({ agentId, runtime, runs: count, noTokenRuns, openRuns }) => {
      const mine = priced.filter((one) => one.agentId === agentId && one.runtime === runtime)
      const cached = mine.flatMap((one) => (one.cached === null ? [] : [one.cached]))
      return {
        ...{ agentId, runtime, runs: count, tokensIn: sumOf(mine, ({ input }) => input) },
        tokensCached: cached.length ? sumOf(cached, (tokens) => tokens) : null,
        tokensOut: sumOf(mine, ({ output }) => output),
        ...view(pricesOf(mine)),
        ...(noTokenRuns > 0 ? { noTokenRuns } : {}),
        ...(openRuns > 0 ? { openRuns } : {}),
      }
    })
    .sort((a, b) => (b.usd ?? -1) - (a.usd ?? -1) || (a.agentId < b.agentId ? -1 : 1))
  const total = view(addPrices(rows.map(({ usd, ...row }) => ({ usd, atMost: 'atMost' in row }))))
  const noPrice = [
    ...Map.groupBy(
      priced.filter(({ price }) => price.usd === null),
      ({ model }) => model,
    ),
  ]
    .map(([model, mine]) => ({ model, runs: sumOf(mine, (one) => one.runs) }))
    .sort((a, b) => b.runs - a.runs)
  const byModel = [...Map.groupBy(priced, ({ model }) => model)].flatMap(([model, mine]) => {
    const price = pricesOf(mine)
    return model === null || price.usd === null ? [] : [{ model, price }]
  })
  return {
    report: { ...total, rows, ...(noPrice.length ? { noPrice } : {}) },
    byModel,
    cache: cacheOf(use.filter(({ searches }) => !searches)),
    runtimes: new Map(
      runs.flatMap(({ agentId, runtime, searches }) => (searches ? [] : [[agentId, runtime]])),
    ),
  }
}

function cacheOf(use: readonly CodingUse[]): Map<string, CacheTokens> {
  const all = [...Map.groupBy(use, ({ agentId }) => agentId)]
  return new Map(
    all.flatMap(([agentId, mine]): [string, CacheTokens][] =>
      mine.some(({ cached }) => cached === null)
        ? []
        : [
            [
              agentId,
              {
                read: sumOf(mine, ({ cached }) => cached ?? 0),
                total: sumOf(mine, ({ input }) => input),
              },
            ],
          ],
    ),
  )
}

/** What the runs of coding agents that started in [from, to] come to at API prices; null without an amount. */
export function codingDayPrice(
  sqlite: DatabaseSync,
  window: { from: number; to: number },
  priceOf: ApiPriceOf,
  counts?: CountsRun,
): ApiPrice {
  const { use } = codingUseInWindow(sqlite, window, counts)
  return addPrices(use.map((one) => priceOf(one, one.runtime, one.model)))
}
