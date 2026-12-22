import { APICallError } from '@ai-sdk/provider'
import { z } from 'zod'
import { ModelError, type ModelOption } from '../types.ts'
import { toModelError } from './errors.ts'
import { contextLength, optionalText, type KindAdapter, type ListedModel } from './kind.ts'
import { oneRequest } from './wire.ts'

export const LIST_MS = 15_000
const MOST_MODELS = 2000
const LONGEST_NAME = 200

const OpenAiList = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      // OpenRouter has the first two; the others are what other servers call them.
      name: optionalText,
      context_length: contextLength,
      context_window: contextLength,
      max_model_len: contextLength,
    }),
  ),
})

/** The list as OpenAI and every server like it gives it. */
export function readOpenAiList(body: unknown): ListedModel[] | null {
  return (
    OpenAiList.safeParse(body).data?.data.map((entry) => ({
      model: entry.id,
      label: entry.name ?? null,
      contextTokens: entry.context_length ?? entry.context_window ?? entry.max_model_len ?? null,
    })) ?? null
  )
}

/** The models of a provider, in its own order. `fetch` is the guarded one. */
export async function listModels(
  adapter: KindAdapter,
  fetch: typeof globalThis.fetch,
  signal: AbortSignal,
): Promise<ModelOption[]> {
  signal.throwIfAborted()
  const wire = oneRequest(fetch, false)
  const late = AbortSignal.timeout(LIST_MS)
  const { url, headers, read } = adapter.list
  try {
    const response = await wire.fetch(url, { headers, signal: AbortSignal.any([signal, late]) })
    const text = await response.text()
    if (!response.ok)
      throw new APICallError({
        message: '',
        url: '',
        requestBodyValues: null,
        statusCode: response.status,
        responseBody: text,
      })
    const listed = read(JSON.parse(text))
    if (!listed) throw new ModelError('protocol')
    return tidy(listed)
  } catch (error) {
    if (signal.aborted) throw signal.reason
    if (late.aborted) throw new ModelError('timeout')
    throw toModelError(error, adapter.kind, wire.answer())
  }
}

function tidy(listed: ListedModel[]): ModelOption[] {
  const models = new Map<string, ModelOption>()
  for (const { model, label, contextTokens } of listed) {
    if (models.size === MOST_MODELS) break
    if (model === '' || model.length > LONGEST_NAME || models.has(model)) continue
    const usable = label !== null && label !== '' && label.length <= LONGEST_NAME
    models.set(model, { model, label: usable ? label : model, contextTokens })
  }
  return [...models.values()]
}
