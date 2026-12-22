import { createOpenAICompatible, type MetadataExtractor } from '@ai-sdk/openai-compatible'
import { z } from 'zod'
import { presetOf } from '../presets.ts'
import {
  consistent,
  optionalCount,
  wholeCount,
  withoutTrailingSlash,
  type Connection,
  type KindAdapter,
} from './kind.ts'
import { readOpenAiList } from './list-models.ts'
import { onlyFields } from './sdk-replay.ts'
import { NANOGPT_FIELD, reportedUsd } from './reported-cost.ts'

const NAME = 'compatible'

const Counts = z
  .object({
    prompt_tokens: wholeCount,
    completion_tokens: wholeCount,
    total_tokens: wholeCount.nullish(),
    // Many servers have no such fields at all.
    prompt_tokens_details: z
      .object({ cached_tokens: optionalCount, cache_write_tokens: optionalCount })
      .nullish(),
    completion_tokens_details: z.object({ reasoning_tokens: optionalCount }).nullish(),
  })
  .transform((usage) => {
    // A total that is higher means that something, such as reasoning, was left out of the two counts.
    const sum = usage.prompt_tokens + usage.completion_tokens
    if ((usage.total_tokens ?? sum) !== sum) return null
    return consistent({
      input: usage.prompt_tokens,
      cachedInput: usage.prompt_tokens_details?.cached_tokens ?? 0,
      cacheWrite: usage.prompt_tokens_details?.cache_write_tokens ?? 0,
      output: usage.completion_tokens,
      reasoning: usage.completion_tokens_details?.reasoning_tokens ?? 0,
    })
  })

/** Keeps the one field outside `usage` that a preset's cost is read from. */
const nanoGptPricing: MetadataExtractor = {
  extractMetadata: async () => undefined,
  createStreamExtractor() {
    let pricing: unknown
    return {
      processChunk(chunk) {
        if (typeof chunk === 'object' && chunk !== null && NANOGPT_FIELD in chunk)
          pricing = chunk[NANOGPT_FIELD]
      },
      buildMetadata: () => {
        const kept = z.record(z.string(), z.json()).safeParse({ [NANOGPT_FIELD]: pricing })
        return kept.success ? { extra: kept.data } : undefined
      },
    }
  },
}
const Kept = z.object({ extra: z.unknown() })

/** Any server with OpenAI's chat endpoint: a preset, or an address a person typed. */
export function openaiCompatible({ baseUrl, origin, key }: Connection): KindAdapter {
  const costField = presetOf('openai-compatible', origin)?.costField ?? null
  return {
    kind: 'openai-compatible',
    doneLine: true,
    model: (id, fetch) =>
      createOpenAICompatible({
        baseURL: baseUrl,
        apiKey: key,
        name: NAME,
        fetch,
        includeUsage: true,
        ...(costField === 'nanogpt' && { metadataExtractor: nanoGptPricing }),
      }).chatModel(id),
    efforts: ['low', 'medium', 'high'],
    options: (effort) => (effort === null ? undefined : { [NAME]: { reasoningEffort: effort } }),
    // (unverified) Some servers want the reasoning itself back, and Gemini behind one its signature on the call.
    replay: (items) =>
      items.map((item) => onlyFields(item, NAME, item.type === 'call' ? ['thoughtSignature'] : [])),
    counts: (raw) => Counts.safeParse(raw).data ?? null,
    reportedUsd: ({ usage, metadata }) =>
      reportedUsd(costField, { usage, extra: Kept.safeParse(metadata).data?.extra }),
    list: {
      url: `${withoutTrailingSlash(baseUrl)}/models`,
      headers: { authorization: `Bearer ${key}` },
      read: readOpenAiList,
    },
  }
}
