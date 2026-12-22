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

/** OpenAI's own API, through its Responses endpoint. */
export function openai({ baseUrl, key }: Connection): KindAdapter {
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
    counts: (raw) => Counts.safeParse(raw).data ?? null,
    reportedUsd: () => null,
    list: {
      url: `${withoutTrailingSlash(baseUrl)}/models`,
      headers: { authorization: `Bearer ${key}` },
      read: readOpenAiList,
    },
  }
}
