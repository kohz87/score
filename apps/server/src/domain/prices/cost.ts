import type { ModelPricing } from '@score/contract'
import type { ScoreDb } from '../../db/index.ts'
import type { CallCost, PriceCall, Usage } from '../../runtimes/score/types.ts'
import { providerRef } from '../model-provider-ref.ts'
import type { PriceRow } from './parse.ts'
import { createPriceStore, priceListOf } from './store.ts'

/** What one model call cost: the first rule of RT-runtime.md 6.1 that fits. Not known is never a number. */
export function costOfCall(input: {
  usage: Usage | null
  pricing: ModelPricing
  /** With `pricing: 'person'` only a price the person entered may be handed in; `createPriceCall` sees to it. */
  price: { row: PriceRow; version: number } | null
}): CallCost {
  const { usage, pricing, price } = input
  const reported = usage?.reportedUsd ?? null
  if (reported !== null && Number.isFinite(reported) && reported >= 0)
    return { kind: 'reported', usd: reported + 0, priceVersion: null }
  if (pricing === 'free') return { kind: 'estimated', usd: 0, priceVersion: null }
  if (!usage || !price || pricing === 'none') return { kind: 'unknown' }

  const { input: all, cachedInput, cacheWrite, output } = usage
  const { row, version } = price
  if (![all, cachedInput, cacheWrite, output].every((n) => Number.isSafeInteger(n) && n >= 0))
    return { kind: 'unknown' }
  const plain = all - cachedInput - cacheWrite
  if (plain < 0) return { kind: 'unknown' }
  if (row.tierAboveTokens !== null && all > row.tierAboveTokens) return { kind: 'unknown' }
  // Never the input price instead: a cached token can cost a tenth of it, a written one more than it.
  if (cachedInput > 0 && row.cacheReadUsd === null) return { kind: 'unknown' }
  if (cacheWrite > 0 && row.cacheWriteUsd === null) return { kind: 'unknown' }
  // Reasoning is part of the output already.
  const perMillion =
    plain * row.inputUsd +
    cachedInput * (row.cacheReadUsd ?? 0) +
    cacheWrite * (row.cacheWriteUsd ?? 0) +
    output * row.outputUsd
  return { kind: 'estimated', usd: perMillion / 1_000_000, priceVersion: version }
}

/** Prices a call with what is stored now. It opens no transaction of its own: the engine asks inside the one of its step. */
export function createPriceCall(db: ScoreDb): PriceCall {
  const store = createPriceStore(db)
  return ({ providerId, model, usage }) => {
    // Removed while the call ran: the call still cost what it cost.
    const provider = providerRef(db.sqlite, providerId, { removed: true })
    if (!provider) return costOfCall({ usage, pricing: 'none', price: null })
    const { pricing } = provider
    const listName = pricing === 'list' ? priceListOf(provider) : null
    return costOfCall({ usage, pricing, price: store.currentPrice(providerId, listName, model) })
  }
}
