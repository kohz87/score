import type { DatabaseSync } from 'node:sqlite'
import type { Reports } from '@score/contract'
import type { ApiPrice } from './prices/api-price.ts'
import { addDays, reportWindow, startOfDay, type ReportRun } from './reports.ts'
import type { RunSpend } from './run-spend.ts'
import { profileSpendInWindow, type SessionCost } from './spend.ts'

export type Trend = Reports['trend']
type DaySpend = Omit<Trend[number], 'date' | 'runs'>

const dayOf = (ms: number, tz: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms)

/** Window of the trend: the last 30 local days ending today. */
export function trendWindow(now: number, tz?: string) {
  return reportWindow('30d', now, tz)
}

const roundUsd = (usd: number) => Math.round(usd * 1e6) / 1e6

/**
 * The day's Hermes sessions and the runs of the other engines as one figure, with the runs that have no amount counted
 * beside it, as in the table by agent. A Hermes figure nobody has counts as one there: Hermes gives no number of runs.
 */
function daySpend(hermesUsd: number | null, own: readonly RunSpend[]): DaySpend {
  const total = (of: (row: RunSpend) => number) => own.reduce((sum, row) => sum + of(row), 0)
  const ownPriced = own.some((row) => row.basis !== 'unknown')
  const unknown = total((row) => row.unknownRuns) + (hermesUsd === null && ownPriced ? 1 : 0)
  const open = total((row) => row.openRuns)
  // $0 counts as an amount only where a run said so: not an empty day of Hermes beside runs that all lack one.
  const known = ownPriced || (hermesUsd !== null && (hermesUsd > 0 || unknown + open === 0))
  return {
    spendUsd: known ? roundUsd((hermesUsd ?? 0) + total((row) => row.knownUsd)) : null,
    ...(unknown > 0 ? { spendUnknownRuns: unknown } : {}),
    ...(open > 0 ? { spendOpenRuns: open } : {}),
    ...(own.some((row) => row.basis === 'estimated') ? { spendEstimated: true as const } : {}),
  }
}

/**
 * Runs started and spend per local day: that day's share of each Hermes session's cost (Score's own snapshots), and what
 * the runs of the other engines cost that started then. With any unreadable Hermes agent the Hermes part of a day is
 * unknown, never a partial sum. `costs` is omitted when the adapter has no cost data, so that part is unknown every day.
 */
export function computeTrend(input: {
  now: number
  tz: string
  runs: ReportRun[]
  costs?: Record<string, SessionCost[]>
  /** Every agent that should have a reading: one missing from `costs` (unreadable) makes the spend unknown. */
  agentIds?: string[]
  sqlite?: DatabaseSync
  /** What the runs of the other engines cost that started in [from, to]. */
  ownSpend?: (from: number, to: number) => RunSpend[]
  /** What apps asked of models on that day. */
  appSpend?: (day: string) => RunSpend[]
  /** The coding agents' runs that started in [from, to], at API prices: beside the spend, never in it. */
  codingPrice?: (from: number, to: number) => ApiPrice
  /** Demo adapter: one value per day, oldest first, used when there are no cost readings. */
  demoSpendUsd?: number[]
}): Trend {
  const { days } = trendWindow(input.now, input.tz)
  const runsPerDay = new Map<string, number>()
  for (const run of input.runs) {
    const day = dayOf(Date.parse(run.startedAt), input.tz)
    runsPerDay.set(day, (runsPerDay.get(day) ?? 0) + 1)
  }
  return days.map((date, index) => {
    const from = startOfDay(date, input.tz)
    const to = Math.min(input.now, startOfDay(addDays(date, 1), input.tz) - 1)
    let hermesUsd: number | null = input.costs ? null : (input.demoSpendUsd?.[index] ?? null)
    if (input.costs && input.sqlite) {
      let total: number | null = (input.agentIds ?? []).some((id) => !(id in input.costs!))
        ? null
        : 0
      for (const [profile, sessions] of total === null ? [] : Object.entries(input.costs)) {
        // A session that had not started yet cannot have spent anything that day.
        const existing = sessions.filter((session) => session.startedAt <= to)
        const spend = profileSpendInWindow(input.sqlite, profile, existing, from, to)
        if (spend === null || total === null) {
          total = null
          break
        }
        total += spend
      }
      hermesUsd = total
    }
    const coding = input.codingPrice?.(from, to)
    return {
      date,
      runs: runsPerDay.get(date) ?? 0,
      ...daySpend(hermesUsd, [
        ...(input.ownSpend?.(from, to) ?? []),
        ...(input.appSpend?.(date) ?? []),
      ]),
      ...(coding && coding.usd !== null
        ? { codingUsd: roundUsd(coding.usd), ...(coding.atMost ? { codingAtMost: true } : {}) }
        : {}),
    }
  })
}
