import type { SearchServiceRow } from '../../../domain/web-search/services.ts'
import { ModelError, type ModelErrorCode } from '../types.ts'
import type { SearchService, ServicePage } from './types.ts'

// The search services of fake mode: made-up pages of example.com and no network. The words `nothing` and `busy` find nothing
// and fail; an address named after a trouble has it, so that each answer of "Test" can be seen.

const TROUBLES: Readonly<Record<string, [ModelErrorCode, number | null]>> = {
  'no-answer': ['network', null],
  'json-off': ['auth', 403],
  other: ['protocol', null],
}
const page = (
  path: string,
  title: string,
  age: string | null,
  snippet: string | null,
): ServicePage => ({ url: `https://example.com/${path}`, title, age, snippet })

export function madeUpSearchService({ service, baseUrl }: SearchServiceRow): SearchService {
  const credits = service === 'tavily' ? 1 : null
  return {
    async search(query, signal) {
      signal.throwIfAborted()
      const name = new URL(baseUrl).hostname.split('.')[0]!
      const trouble = service === 'searxng' ? TROUBLES[name] : undefined
      if (trouble) throw new ModelError(trouble[0], { status: trouble[1] })
      if (query === 'busy') throw new ModelError('rate_limit', { status: 429 })
      if (query === 'nothing') return { pages: [], credits }
      return {
        pages: [
          page(
            'guide',
            'The made-up guide',
            '2026-12-03T08:00:00',
            `A made-up answer about “${query}”.`,
          ),
          page('news/2026', 'Made-up news of the year', null, 'It has been there since 2024.'),
          page('about', 'About this example', null, null),
        ],
        credits,
      }
    },
  }
}
