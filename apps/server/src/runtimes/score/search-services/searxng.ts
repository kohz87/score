import { z } from 'zod'
import type { ServiceAdapter } from './types.ts'

// SearXNG's search: how it is asked and what it answers (docs.searxng.org, read on 2026-12-24). Nothing else of Score knows these
// names (scripts/web-search-static.test.mjs). Its pages name only the fields of a result, so nothing else is relied on.

const text = z.string().nullish().catch(null)
const Page = z.object({ url: z.string(), title: text, content: text, publishedDate: text })
const Answer = z.object({ results: z.array(z.unknown()) })

export const searxng = (baseUrl: string): ServiceAdapter => ({
  request: (query) => ({
    url: `${baseUrl}/search?${new URLSearchParams({ q: query, format: 'json' }).toString()}`,
    init: { method: 'GET', headers: { accept: 'application/json' } },
  }),
  read(answer) {
    const parsed = Answer.safeParse(answer).data
    if (!parsed) return null
    return {
      pages: parsed.results.flatMap((value) => {
        const page = Page.safeParse(value).data
        if (!page) return []
        const { url, title = null, content = null, publishedDate: age = null } = page
        return [{ url, title, age, snippet: content }]
      }),
      credits: null,
    }
  },
  codes: {},
})
