import type { ScoreDb } from '../../db/index.ts'
import type { Clock, ProviderFor } from '../../runtimes/score/types.ts'
import type { ModelProviderRow } from '../model-providers.ts'
import { createPriceStore, priceListOf } from '../prices/store.ts'

// Which model reads the pages of a search when the person named none: the cheapest of the connection's own list, by the price
// list. No list says which models can search. One that is refused for it costs nothing, and is passed over from then on.

/** A search reads far more than it writes. */
const READS_PER_WORD_WRITTEN = 20
/** Less than this can't hold the pages of a few searches. */
const WINDOW_MIN = 32_000
const KEPT_MS = 24 * 60 * 60_000

type From = Pick<ModelProviderRow, 'id' | 'kind' | 'label' | 'origin' | 'pricing'>

export interface SearchModels {
  /** The cheapest first. Empty: no price of any of them is known. */
  inOrder(from: From, signal: AbortSignal): Promise<string[]>
  /** These were refused where another one then searched. */
  passOver(from: From, models: readonly string[]): void
}

export function createSearchModels(deps: {
  db: ScoreDb
  provider: ProviderFor
  clock: Clock
}): SearchModels {
  const prices = createPriceStore(deps.db)
  const lists = new Map<string, { at: number; models: string[] }>()
  const refused = new Map<string, Set<string>>()
  const keyOf = ({ id, origin }: From) => `${id} ${origin}`

  const listed = async (from: From, signal: AbortSignal): Promise<string[]> => {
    const kept = lists.get(keyOf(from))
    if (kept && deps.clock.now() - kept.at < KEPT_MS) return kept.models
    try {
      const all = await deps.provider(from.id).listModels(signal)
      const models = all.map(({ model }) => model)
      lists.set(keyOf(from), { at: deps.clock.now(), models })
      return models
    } catch {
      signal.throwIfAborted()
      // The price list knows the vendor's models too; one that is gone is passed over like one that can't search.
      const name = priceListOf(from)
      return (prices.listInUse() ?? []).flatMap((row) => (row.provider === name ? row.model : []))
    }
  }

  return {
    async inOrder(from, signal) {
      const over = refused.get(keyOf(from))
      const name = from.pricing === 'list' ? priceListOf(from) : null
      return (await listed(from, signal))
        .flatMap((model) => {
          const row = over?.has(model) ? null : prices.currentPrice(from.id, name, model)?.row
          // A model that writes for nothing answers no question: it only measures texts.
          if (!row || row.outputUsd === 0 || (row.contextTokens ?? WINDOW_MIN) < WINDOW_MIN)
            return []
          return [{ model, usd: row.inputUsd * READS_PER_WORD_WRITTEN + row.outputUsd }]
        })
        .sort((a, b) => a.usd - b.usd || (a.model < b.model ? -1 : 1))
        .map(({ model }) => model)
    },
    passOver(from, models) {
      const key = keyOf(from)
      refused.set(key, new Set([...(refused.get(key) ?? []), ...models]))
    },
  }
}
