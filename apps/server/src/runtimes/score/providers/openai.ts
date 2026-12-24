import { createOpenAI } from '@ai-sdk/openai'
import { z } from 'zod'
import {
  consistent,
  optionalCount,
  wholeCount,
  withoutTrailingSlash,
  type Connection,
  type KindAdapter,
} from './kind.ts'
import { readOpenAiList } from './list-models.ts'
import { onlyFields, type ReplyItem } from './sdk-replay.ts'
import { openaiSearch } from './search-openai.ts'

const Counts = z
  .object({
    input_tokens: wholeCount,
    // OpenAI always sends both details; without them nobody knows how much was cheaper.
    input_tokens_details: z.object({
      cached_tokens: wholeCount,
      cache_write_tokens: optionalCount,
    }),
    output_tokens: wholeCount,
    output_tokens_details: z.object({ reasoning_tokens: wholeCount }),
  })
  .transform((usage) =>
    consistent({
      input: usage.input_tokens,
      cachedInput: usage.input_tokens_details.cached_tokens,
      cacheWrite: usage.input_tokens_details.cache_write_tokens,
      output: usage.output_tokens,
      reasoning: usage.output_tokens_details.reasoning_tokens,
    }),
  )

const FIELDS = {
  reasoning: ['itemId', 'reasoningEncryptedContent'],
  // Says that a text came before the work, not after it.
  text: ['phase'],
  call: [],
} as const

/**
 * OpenAI keeps nothing (`store: false`), so reasoning goes back only with its encrypted content: by its id alone it would not
 * be found. One reasoning item can be several pieces, and only one of them has the content.
 */
function replay(items: readonly ReplyItem[]): ReplyItem[] {
  const picked = items.map((item) => onlyFields(item, 'openai', FIELDS[item.type]))
  const idOf = (item: ReplyItem) => item.metadata?.openai?.itemId
  const whole = new Set(
    picked.filter((item) => item.metadata?.openai?.reasoningEncryptedContent).map(idOf),
  )
  return picked.filter((item) => item.type !== 'reasoning' || whole.has(idOf(item)))
}

/** OpenAI's own API, through its Responses endpoint. */
const counts = (raw: unknown) => Counts.safeParse(raw).data ?? null

export function openai(connection: Connection): KindAdapter {
  const { baseUrl, key } = connection
  return {
    kind: 'openai',
    doneLine: false,
    model: (id, fetch) =>
      createOpenAI({ baseURL: baseUrl, apiKey: key, name: 'openai', fetch }).responses(id),
    efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
    // The package drops the effort for a model it doesn't know as a reasoning one. It isn't forced: a fallback model without
    // reasoning would answer 400; the summary is dropped the same way. Without `store: false` OpenAI keeps every reply.
    options: (effort) => ({
      openai: {
        store: false,
        ...(effort !== null && { reasoningEffort: effort }),
        ...(effort !== 'none' && { reasoningSummary: 'auto' }),
      },
    }),
    replay,
    counts,
    search: openaiSearch(connection, counts),
    reportedUsd: () => null,
    list: {
      url: `${withoutTrailingSlash(baseUrl)}/models`,
      headers: { authorization: `Bearer ${key}` },
      read: readOpenAiList,
    },
  }
}
