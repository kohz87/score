import type { SearchReply, SearchRequest } from './search-types.ts'

// What fake mode finds on the web: made up, with pages of example.com. `nothing` finds nothing, `busy` fails.

const USAGE = {
  ...{ input: 9000, cachedInput: 0, cacheWrite: 0, output: 180, reasoning: 0 },
  reportedUsd: null,
}
const page = (path: string, title: string, age: string | null) => ({
  ...{ url: `https://example.com/${path}`, title, age },
})

export function madeUpSearch({ question }: Pick<SearchRequest, 'question'>): SearchReply {
  const words = /^Search words: (.*)$/m.exec(question)?.[1] ?? ''
  const none = { pieces: [], found: [], problem: null, tried: 1, searches: 1, usage: USAGE }
  if (words === 'nothing') return { ...none, end: 'done', carry: null }
  if (words === 'busy')
    return { ...none, problem: 'too_many_requests', searches: 0, end: 'done', carry: null }
  const guide = page('guide', 'The made-up guide', '3 December 2026')
  const news = page('news/2026', 'Made-up news of the year', '12 December 2026')
  const about = page('about', 'About this example', null)
  return {
    ...none,
    pieces: [
      { text: `This is a made-up answer about “${words}”.`, cites: [guide] },
      { text: ' It has been there since 2024.', cites: [guide, news] },
      { text: ' No page was read.', cites: [] },
    ],
    found: [guide, news, about],
    ...{ end: 'done', carry: null },
  }
}
