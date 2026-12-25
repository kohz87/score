import type { ModelProviderRef } from '../model-provider-ref.ts'
import type { WebSearchServiceId } from '@score/contract'
import type { SearchServiceId } from '../web-search/services.ts'
import type { CallCost } from '../../runtimes/score/types.ts'
import { presetOf } from '../../runtimes/score/presets.ts'

// What a web search costs beside the tokens: a provider's fee (RT.R3-13), or the price of a search service (RT.R3-14). No price
// list has either, so they are kept here, by hand.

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

/** Tavily's own page: a basic search is one credit, 1,000 credits a month are free, then each costs this. */
const TAVILY = { usdPerCredit: 0.008, freeAMonth: '1,000', checkedOn: '2026-12-24' }

/**
 * What a search of a service cost. Whether a credit was one of the free ones Tavily doesn't say, so each counts at its price:
 * a limit then stops too early rather than too late. No number of credits: not known.
 */
export function serviceCost(service: SearchServiceId, credits: number | null): CallCost {
  if (service === 'searxng') return { kind: 'estimated', usd: 0, priceVersion: null }
  if (credits === null || !Number.isFinite(credits) || credits < 0) return { kind: 'unknown' }
  return { kind: 'estimated', usd: credits * TAVILY.usdPerCredit, priceVersion: null }
}

const day = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso))

/** For a person: what a search of a service costs, and since when Score knows that. */
export const serviceFeeWords = (service: WebSearchServiceId): string =>
  service === 'chatgpt'
    ? 'Uses your ChatGPT plan. No key and no charge per search, but slower: about 20 seconds.'
    : service === 'searxng'
      ? 'A search there is free.'
      : `About ${Math.round(TAVILY.usdPerCredit * 1000) / 10} cents for each search, after ${TAVILY.freeAMonth} free ones each month (price of ${day(TAVILY.checkedOn)}).`
