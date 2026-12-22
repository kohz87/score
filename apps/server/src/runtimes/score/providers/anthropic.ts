import { createAnthropic } from '@ai-sdk/anthropic'
import { z } from 'zod'
import {
  consistent,
  contextLength,
  optionalCount,
  optionalText,
  wholeCount,
  withoutTrailingSlash,
  type Connection,
  type KindAdapter,
} from './kind.ts'

const Counts = z
  .object({
    input_tokens: wholeCount,
    // Not part of `input_tokens`, so without them the input isn't known.
    cache_read_input_tokens: wholeCount,
    cache_creation_input_tokens: wholeCount,
    output_tokens: wholeCount,
    // Only newer models say it, and it is part of `output_tokens` either way.
    output_tokens_details: z.object({ thinking_tokens: optionalCount }).nullish(),
  })
  .transform((usage) =>
    consistent({
      input: usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens,
      cachedInput: usage.cache_read_input_tokens,
      cacheWrite: usage.cache_creation_input_tokens,
      output: usage.output_tokens,
      reasoning: usage.output_tokens_details?.thinking_tokens ?? 0,
    }),
  )

const List = z.object({
  data: z.array(
    z.object({ id: z.string(), display_name: optionalText, max_input_tokens: contextLength }),
  ),
})

export function anthropic({ baseUrl, key }: Connection): KindAdapter {
  return {
    kind: 'anthropic',
    doneLine: false,
    model: (id, fetch) =>
      createAnthropic({ baseURL: baseUrl, apiKey: key, name: 'anthropic.messages', fetch })(id),
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    options: (effort) => (effort === null ? undefined : { anthropic: { effort } }),
    counts: (raw) => Counts.safeParse(raw).data ?? null,
    reportedUsd: () => null,
    list: {
      url: `${withoutTrailingSlash(baseUrl)}/models?limit=1000`,
      headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      read: (body) =>
        List.safeParse(body).data?.data.map((entry) => ({
          model: entry.id,
          label: entry.display_name ?? null,
          contextTokens: entry.max_input_tokens ?? null,
        })) ?? null,
    },
  }
}
