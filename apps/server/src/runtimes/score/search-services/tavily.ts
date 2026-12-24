import { z } from 'zod'
import type { ServiceAdapter } from './types.ts'

// Tavily's search: how it is asked and what it answers (docs.tavily.com, read on 2026-12-24). Nothing else of Score knows these
// names (scripts/web-search-static.test.mjs).

/** The only address its key goes to. */
export const TAVILY_ADDRESS = 'https://api.tavily.com'
/** A basic search is one credit; more pages than its own default were never needed. */
const PAGES = 5

const text = z.string().nullish().catch(null)
const Page = z.object({ url: z.string(), title: text, content: text, published_date: text })
const Answer = z.object({ results: z.array(z.unknown()), usage: z.unknown().optional() })
const Used = z.object({ credits: z.number().nonnegative() })

export const tavily = (key: string): ServiceAdapter => ({
  request: (query) => ({
    url: `${TAVILY_ADDRESS}/search`,
    init: {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        ...{ query, search_depth: 'basic', max_results: PAGES },
        ...{ include_published_date: true, include_usage: true },
      }),
    },
  }),
  read(answer) {
    const parsed = Answer.safeParse(answer).data
    if (!parsed) return null
    return {
      pages: parsed.results.flatMap((value) => {
        const page = Page.safeParse(value).data
        if (!page) return []
        const { url, title = null, content = null, published_date: age = null } = page
        return [{ url, title, age, snippet: content }]
      }),
      credits: Used.safeParse(parsed.usage).data?.credits ?? null,
    }
  },
  // The plan's limit, and the one the person set for paying by use.
  codes: { 432: 'no_credit', 433: 'no_credit' },
})
