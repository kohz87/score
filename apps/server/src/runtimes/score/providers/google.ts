import { createGoogle } from '@ai-sdk/google'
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
import { onlyFields } from './sdk-replay.ts'

const Counts = z
  .object({
    promptTokenCount: wholeCount,
    // Google leaves out a count that is 0. For these three that is what "missing" means; the two totals must be there.
    toolUsePromptTokenCount: optionalCount,
    cachedContentTokenCount: optionalCount,
    thoughtsTokenCount: optionalCount,
    candidatesTokenCount: wholeCount,
  })
  .transform((usage) =>
    consistent({
      input: usage.promptTokenCount + usage.toolUsePromptTokenCount,
      cachedInput: usage.cachedContentTokenCount,
      cacheWrite: 0,
      // Thinking is counted apart from the answer.
      output: usage.candidatesTokenCount + usage.thoughtsTokenCount,
      reasoning: usage.thoughtsTokenCount,
    }),
  )

const List = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      displayName: optionalText,
      inputTokenLimit: contextLength,
      supportedGenerationMethods: z.array(z.string()).nullish().catch(null),
    }),
  ),
})

/** (unverified) Models that think by themselves; the others may refuse a request that asks for thoughts. */
const THINKS =
  /^gemini-(?:2\.5-(?:pro|flash(?!-lite))|[3-9]|(?:pro|flash)-latest)(?!.*-(?:image|tts|audio|live))/

export function google({ baseUrl, key }: Connection): KindAdapter {
  return {
    kind: 'google',
    doneLine: false,
    model: (id, fetch) =>
      createGoogle({ baseURL: baseUrl, apiKey: key, name: 'google.generative-ai', fetch })(id),
    efforts: ['minimal', 'low', 'medium', 'high'],
    options: (effort, model) => {
      const thinkingConfig = {
        ...(effort !== null && { thinkingLevel: effort }),
        ...(THINKS.test(model) && { includeThoughts: true }),
      }
      return Object.keys(thinkingConfig).length > 0 ? { google: { thinkingConfig } } : undefined
    },
    // Any part can be signed, a call above all. Thoughts without a signature are of no use to it.
    replay: (items) =>
      items
        .map((item) => onlyFields(item, 'google', ['thoughtSignature']))
        .filter((item) => item.type !== 'reasoning' || item.metadata),
    counts: (raw) => Counts.safeParse(raw).data ?? null,
    reportedUsd: () => null,
    list: {
      url: `${withoutTrailingSlash(baseUrl)}/models?pageSize=1000`,
      headers: { 'x-goog-api-key': key },
      read: (body) =>
        List.safeParse(body)
          .data?.models.filter(
            // The list also has models that make vectors or pictures only.
            (entry) => entry.supportedGenerationMethods?.includes('generateContent') ?? true,
          )
          .map((entry) => ({
            model: entry.name.replace(/^models\//, ''),
            label: entry.displayName ?? null,
            contextTokens: entry.inputTokenLimit ?? null,
          })) ?? null,
    },
  }
}
