import type { ModelProviderRef } from '../model-provider-ref.ts'
import { presetOf } from '../../runtimes/score/presets.ts'

// What a provider takes for one web search, beside the tokens (RT.R3-13). No price list has it, so it is kept here, by hand.

interface SearchFee {
  /** Null: not known. A cost with such a search in it is not known either, so a total says "at least". */
  usd: number | null
  /** The day somebody last looked. */
  checkedOn: string
}

const FEES: Readonly<Record<string, SearchFee>> = {
  // The vendor's page: $10 for 1,000 searches; one that failed is free.
  anthropic: { usd: 0.01, checkedOn: '2026-12-24' },
  // (unverified) $10 for 1,000 calls, second-hand: nobody read it on the vendor's own page yet.
  openai: { usd: 0.01, checkedOn: '2026-12-24' },
}

/** By the vendor's own address: behind another one nobody knows what a search costs. A server that is free takes nothing. */
export function searchFeeOf(
  provider: Pick<ModelProviderRef, 'kind' | 'origin' | 'pricing'>,
): number | null {
  if (provider.pricing === 'free') return 0
  const preset = presetOf(provider.kind, provider.origin)
  return (preset && FEES[preset.id]?.usd) ?? null
}

/** For a person: about how much one search is. */
export function feeWords(usd: number | null): string {
  if (usd === null) return 'What a search costs there isn’t known.'
  if (usd === 0) return 'A search has no fee there.'
  const cents = Math.round(usd * 1000) / 10
  return `About ${cents} ${cents === 1 ? 'cent' : 'cents'} for each search, plus the model.`
}
