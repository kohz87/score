import type { CodingRuntime } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import { priceNames, vendorOf } from '../../engines/price-names.ts'
import type { TokenCount } from '../coding-count.ts'
import type { PriceRow } from './parse.ts'
import { createPriceStore } from './store.ts'

// What the tokens of a coding agent's run would cost at the API price of its model (RT.U1-36): a gauge, so it is counted more
// freely than the cost of a call (`cost.ts`), and it never goes where money spent is kept.

export interface ApiPrice {
  /** Null: no price, which is never 0. */
  usd: number | null
  /** The cached share or its price isn't known, so the input counts at the full price. */
  atMost: boolean
}
export const NO_PRICE: ApiPrice = { usd: null, atMost: false }

/** What has a price of several amounts, and `at most` as soon as one of them says so. */
export function addPrices(all: readonly ApiPrice[]): ApiPrice {
  const known = all.flatMap(({ usd }) => (usd === null ? [] : [usd]))
  return {
    usd: known.length ? known.reduce((total, usd) => total + usd, 0) : null,
    atMost: all.some(({ usd, atMost }) => usd !== null && atMost),
  }
}

type Rates = Pick<PriceRow, 'inputUsd' | 'outputUsd' | 'cacheReadUsd' | 'cacheWriteUsd'>

/**
 * A run is many calls, so a price that holds only above some length of one call can't be told from its total: the plain price
 * counts. A list without a price for writing to the cache knows of no extra charge.
 */
export function atApiPrice(use: Omit<TokenCount, 'model'>, rates: Rates | null): ApiPrice {
  if (!rates) return NO_PRICE
  const { input, cached, cacheWrite, output } = use
  const { inputUsd, outputUsd, cacheReadUsd, cacheWriteUsd } = rates
  const usd = (perMillion: number) => (perMillion + output * outputUsd) / 1_000_000
  if (cached === null || cacheWrite === null)
    // All of it may have been written to the cache, which can cost more than plain input.
    return {
      usd: usd(input * Math.max(inputUsd, cacheReadUsd ?? 0, cacheWriteUsd ?? 0)),
      atMost: input > 0,
    }
  return {
    usd: usd(
      (input - cached - cacheWrite) * inputUsd +
        cached * (cacheReadUsd ?? inputUsd) +
        cacheWrite * (cacheWriteUsd ?? inputUsd),
    ),
    atMost: cached > 0 && cacheReadUsd === null,
  }
}

export type ApiPriceOf = (
  use: Omit<TokenCount, 'model'>,
  runtime: CodingRuntime,
  model: string | null,
) => ApiPrice

/** The vendor's price in the list in use; for a model it lacks, one that a person typed. Asks once for each model. */
export function createApiPriceOf(db: ScoreDb): ApiPriceOf {
  const store = createPriceStore(db)
  const known = new Map<string, PriceRow | null>()
  const rates = (runtime: CodingRuntime, model: string): PriceRow | null => {
    const key = `${runtime} ${model}`
    if (known.has(key)) return known.get(key)!
    const names = priceNames(runtime, model)
    const vendor = vendorOf(runtime, model)
    let found: PriceRow | null = null
    for (const name of names) if (vendor) found ??= store.listPrice(vendor, name)
    for (const name of names) found ??= store.typedPrice(name)
    known.set(key, found)
    return found
  }
  return (use, runtime, model) =>
    model === null ? NO_PRICE : atApiPrice(use, rates(runtime, model))
}
