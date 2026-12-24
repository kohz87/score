import { z } from 'zod'
import type { FoundPage, SearchAdapter, SearchReply } from '../search-types.ts'
import { withoutTrailingSlash, type Connection, type TokenCounts } from './kind.ts'

// OpenAI's own web search tool, through its Responses API: how it is asked and what it answers. Nothing else of Score knows
// these names (scripts/web-search-static.test.mjs). (unverified) From the vendor's documents; no real answer was recorded yet.

const Cite = z.object({
  type: z.literal('url_citation'),
  url: z.string(),
  title: z.string().nullish().catch(null),
  start_index: z.int().nonnegative(),
  end_index: z.int().nonnegative(),
})
const Item = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('web_search_call'),
    status: z.string().nullish(),
    action: z
      .object({ sources: z.array(z.unknown()).nullish().catch(null) })
      .nullish()
      .catch(null),
  }),
  z.object({ type: z.literal('message'), content: z.array(z.unknown()) }),
])
const Said = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('output_text'),
    text: z.string(),
    annotations: z.array(z.unknown()).nullish().catch(null),
  }),
  z.object({ type: z.literal('refusal') }),
])
const Source = z.object({ url: z.string() })
const Answer = z.object({
  status: z.enum(['completed', 'incomplete']),
  output: z.array(z.unknown()),
  usage: z.unknown().optional(),
})

/** The text in pieces that end where a page is named. A link written into the text goes: the page is in the list. */
function piecesOf(text: string, annotations: readonly unknown[]): SearchReply['pieces'][number][] {
  const pieces: SearchReply['pieces'][number][] = []
  const cites = annotations
    .flatMap((value) => Cite.safeParse(value).data ?? [])
    .sort((a, b) => a.start_index - b.start_index)
  let at = 0
  for (const { url, title, start_index: start, end_index: end } of cites) {
    const page: FoundPage = { url, title: title ?? null, age: null }
    // One that lies wrong still names a page.
    if (start < at || end < start || end > text.length) {
      pieces.push({ text: '', cites: [page] })
      continue
    }
    const named = text.slice(start, end)
    const isLink = named.includes('](') || named.includes(url)
    pieces.push({ text: text.slice(at, isLink ? start : end), cites: [page] })
    at = end
  }
  return [...pieces, { text: text.slice(at), cites: [] }]
}

export const openaiSearch = (
  { baseUrl, key }: Connection,
  counts: (raw: unknown) => TokenCounts | null,
): SearchAdapter => ({
  url: `${withoutTrailingSlash(baseUrl)}/responses`,
  headers: { authorization: `Bearer ${key}` },
  // `store: false`: otherwise OpenAI keeps the question and the answer.
  body: ({ model, system, question, searches, maxOutputTokens }) => ({
    ...{ model, instructions: system, input: question, store: false },
    ...{ max_output_tokens: maxOutputTokens, max_tool_calls: searches },
    tools: [{ type: 'web_search' }],
    include: ['web_search_call.action.sources'],
  }),
  read(answer) {
    const parsed = Answer.safeParse(answer).data
    if (!parsed) return null
    const pieces: SearchReply['pieces'][number][] = []
    const found: FoundPage[] = []
    let refused = false
    let tried = 0
    let worked = 0
    for (const value of parsed.output) {
      const item = Item.safeParse(value).data
      if (item?.type === 'web_search_call') {
        tried += 1
        if (item.status !== 'failed') worked += 1
        for (const one of item.action?.sources ?? []) {
          const source = Source.safeParse(one).data
          if (source) found.push({ url: source.url, title: null, age: null })
        }
      } else
        for (const one of item?.content ?? []) {
          const said = Said.safeParse(one).data
          if (said?.type === 'output_text')
            pieces.push(...piecesOf(said.text, said.annotations ?? []))
          else if (said) refused = true
        }
    }
    const used = counts(parsed.usage)
    return {
      ...{ pieces, found, tried, searches: worked, carry: null },
      problem: tried > 0 && worked === 0 ? 'unavailable' : null,
      usage: used && { ...used, reportedUsd: null },
      end: refused ? 'refused' : parsed.status === 'incomplete' ? 'cut' : 'done',
    }
  },
})
