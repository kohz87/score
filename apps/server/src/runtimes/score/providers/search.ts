import { APICallError } from '@ai-sdk/provider'
import type { SearchReply, SearchRequest } from '../search-types.ts'
import { ModelError } from '../types.ts'
import { toModelError } from './errors.ts'
import type { KindAdapter } from './kind.ts'
import { oneRequest } from './wire.ts'

/** One search as one request, answered whole. `fetch` is the guarded one. It throws as `stream` does. */
export async function searchOnce(
  adapter: KindAdapter,
  fetch: typeof globalThis.fetch,
  { signal, ...req }: SearchRequest,
): Promise<SearchReply> {
  signal.throwIfAborted()
  if (!adapter.search) throw new ModelError('bad_request')
  const { url, headers, body, read } = adapter.search
  const wire = oneRequest(fetch, false)
  try {
    const response = await wire.fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body(req)),
      signal,
    })
    const text = await response.text()
    if (!response.ok)
      throw new APICallError({
        ...{ message: '', url: '', requestBodyValues: null },
        ...{ statusCode: response.status, responseBody: text },
      })
    let answer: unknown
    try {
      answer = JSON.parse(text)
    } catch {
      throw new ModelError('protocol')
    }
    const reply = read(answer, req.carry)
    if (!reply) throw new ModelError('protocol')
    return reply
  } catch (error) {
    if (signal.aborted) throw signal.reason
    throw toModelError(error, adapter.kind, wire.answer())
  }
}
