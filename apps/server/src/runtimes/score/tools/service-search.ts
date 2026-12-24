import type { WebSearchServiceId } from '@score/contract'
import type { SearchServiceRow } from '../../../domain/web-search/services.ts'
import { redactKeys } from '../../../redact-keys.ts'
import { bookFailure, unlessAborted } from '../read-reply.ts'
import { pagesText, tidyPages } from '../search-answer.ts'
import type { SearchService } from '../search-services/types.ts'
import { sentenceOf } from '../sentences.ts'
import type { PaidSearches } from '../turn-store.ts'
import { ModelError, type ModelErrorCode } from '../types.ts'
import type { ToolResult } from './types.ts'

// One web search through a service of the person's own (RT.R3-14): the words go out alone, and pages come back. The row of the
// call is stored before it is sent, like that of a paid call to a model.

const SAID: Partial<Record<ModelErrorCode, string>> = {
  rate_limit: 'The search service is limiting searches right now. Try again later.',
  overloaded: 'The search service isn’t working right now. Try again later.',
  timeout: 'The search took too long.',
  incomplete: 'The answer to the search was cut off.',
  bad_request: 'The search service couldn’t search with these words. Try shorter or other ones.',
  protocol: 'The search service sent an answer that Score can’t read.',
  redirected: 'The address of the search service points somewhere else, so Score stopped.',
}
const OF_SERVICE: Record<WebSearchServiceId, Partial<Record<ModelErrorCode, string>>> = {
  tavily: {
    auth: 'Tavily refused the key. A person can change it in Settings, Connections, Web search.',
    no_credit: 'Tavily says the credits of its plan are used up, so it didn’t search.',
    network: 'Score couldn’t reach Tavily.',
  },
  searxng: {
    auth: 'The SearXNG server refused the search. A person can find out why with “Test” in Settings, Connections, Web search.',
    model_unavailable:
      'There is no SearXNG at the address. A person can check it in Settings, Connections, Web search.',
    network: 'Score couldn’t reach the SearXNG server. It may not be running.',
  },
}
const error = (text: string): ToolResult => ({ state: 'error', text })

export async function searchService(
  parts: { service: SearchService; toolText(this: void, bytes: Buffer): string },
  paid: PaidSearches,
  row: Pick<SearchServiceRow, 'service'>,
  query: string,
  /** `halt` also ends the wait when it takes too long; `stop` is a person's. */
  { halt, stop }: { halt: AbortSignal; stop: AbortSignal },
): Promise<ToolResult> {
  const n = await paid.beginCall({ service: row.service }, 'search')
  let found
  try {
    // Nothing was sent when it was stopped before this: then the row costs nothing.
    if (halt.aborted) throw new ModelError('network')
    found = await unlessAborted(halt, parts.service.search(redactKeys(query), halt))
  } catch (thrown) {
    const failure = { kind: 'error', error: thrown, begun: false, textShown: false } as const
    const { code } = await bookFailure(paid, n, failure, stop)
    return error(OF_SERVICE[row.service][code] ?? SAID[code] ?? sentenceOf(code))
  }
  await paid.commitSearch(n, { credits: found.credits })
  const pages = tidyPages(found.pages)
  if (pages.length === 0)
    return { state: 'ok', text: 'Nothing was found for these words. Try others.' }
  return {
    state: 'ok',
    text: parts.toolText(Buffer.from(pagesText(pages))),
    sources: pages.map(({ source }) => source),
  }
}
