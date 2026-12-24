import type { CostKind } from '@score/contract'

/** What the totals need of one row of `model_calls`. */
export interface CallRow {
  outcome: 'started' | 'ok' | 'rejected' | 'failed' | 'cancelled'
  costKind: CostKind
  costUsd: number | null
  inputTokens: number | null
  outputTokens: number | null
  /** Of a search service, which knows no tokens: that there are none is known. */
  service?: boolean
}
export interface RunTotals {
  inputTokens: number | null
  outputTokens: number | null
  costUsd: number | null
  costKind: CostKind
}

/** The sum, or null as soon as one part is not known: part of a figure is never shown as all of it. */
const sum = (values: (number | null)[]): number | null =>
  values.reduce((total, value) => (total === null || value === null ? null : total + value), 0)

/**
 * A run's tokens and cost from its model calls (RT-runtime.md 6.1). A rejected call was never answered and costs nothing. A
 * run without any other call cost nothing, and that is known: without an amount it would pause a job with a spending limit.
 */
export function runTotals(calls: readonly CallRow[]): RunTotals {
  const counted = calls.filter((call) => call.outcome !== 'rejected')
  const models = counted.filter((call) => !call.service)
  const kinds = new Set(counted.map((call) => call.costKind))
  const costUsd = kinds.has('unknown') ? null : sum(counted.map((call) => call.costUsd))
  return {
    inputTokens: sum(models.map((call) => call.inputTokens)),
    outputTokens: sum(models.map((call) => call.outputTokens)),
    costUsd,
    costKind:
      costUsd === null
        ? 'unknown'
        : kinds.has('estimated') || counted.length === 0
          ? 'estimated'
          : 'reported',
  }
}
