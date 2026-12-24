import type { LanguageModelV4, SharedV4ProviderOptions } from '@ai-sdk/provider'
import { z } from 'zod'
import type { SearchAdapter } from '../search-types.ts'
import type { ModelOption, ProviderKind, Usage } from '../types.ts'
import type { ReplyItem } from './sdk-replay.ts'

/** What the four kinds do differently. Everything else is one path: `sdk-request.ts`, `sdk-stream.ts` and `errors.ts`. */
export interface KindAdapter {
  kind: ProviderKind
  /** Whether a whole reply ends with `data: [DONE]`. The package drops that line, so `wire.ts` looks for it. */
  doneLine: boolean
  /** The package's model object, sending through `fetch`. */
  model(id: string, fetch: typeof globalThis.fetch): LanguageModelV4
  /** The effort levels this kind knows; another one is not sent. */
  efforts: readonly string[]
  /** Asks for the model's thinking too, where a kind sends it only on request: without it a long thought is a silence. */
  options(effort: string | null, model: string): SharedV4ProviderOptions | undefined
  /**
   * The pieces of a reply as this vendor needs them back, with nothing but the data it asks for. Reasoning may be left out;
   * text and calls stay, one for one.
   */
  replay(items: readonly ReplyItem[]): ReplyItem[]
  /** Token counts from the vendor's own usage object, not from the package's: that one turns a missing count into 0. */
  counts(raw: unknown): TokenCounts | null
  reportedUsd(reply: { usage: unknown; metadata: unknown }): number | null
  list: {
    url: string
    headers: Record<string, string>
    /** Null when the answer isn't a list of models. */
    read(body: unknown): ListedModel[] | null
  }
  /** Only a kind with a web search tool of its own. */
  search?: SearchAdapter
}

/** Where a kind connects to. `key` is a real key, or the fixed word of a local server without one. */
export interface Connection {
  baseUrl: string
  origin: string
  key: string
}

export type TokenCounts = Omit<Usage, 'reportedUsd'>
export type ListedModel = Omit<ModelOption, 'label'> & { label: string | null }

/** A count a vendor can send: whole, not negative, and small enough to be exact. */
export const wholeCount = z.int().nonnegative()
/** For a field that some vendors or models don't have. */
export const optionalCount = wholeCount.nullish().transform((value) => value ?? 0)

/** Counts that contradict each other are no counts: a price worked out from them would be wrong. */
export function consistent(counts: TokenCounts): TokenCounts | null {
  return Number.isSafeInteger(counts.input) &&
    Number.isSafeInteger(counts.output) &&
    counts.cachedInput + counts.cacheWrite <= counts.input &&
    counts.reasoning <= counts.output
    ? counts
    : null
}

/** A context length as a list gives it; anything odd is "not known". */
export const contextLength = z.int().positive().nullish().catch(null)
export const optionalText = z.string().nullish().catch(null)

export const withoutTrailingSlash = (url: string) => url.replace(/\/+$/, '')
