import { z } from 'zod'
import type { SearchAdapter, SearchProblem, SearchReply } from '../search-types.ts'
import { withoutTrailingSlash, type Connection, type TokenCounts } from './kind.ts'

// Anthropic's own web search tool, through its Messages API: how it is asked and what it answers. Nothing else of Score knows
// these names (scripts/web-search-static.test.mjs). What it sends encrypted goes back to it in a pause, and nowhere else.

const TOOL = { type: 'web_search_20250305', name: 'web_search' } as const

const text = z.string().nullish().catch(null)
const Page = z.object({ url: z.string(), title: text, page_age: text })
const Failure = z.object({ error_code: z.string() })
const Block = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    text: z.string(),
    citations: z.array(z.unknown()).nullish().catch(null),
  }),
  z.object({ type: z.literal('server_tool_use'), name: z.literal('web_search') }),
  z.object({
    type: z.literal('web_search_tool_result'),
    content: z.union([z.array(z.unknown()), Failure]),
  }),
])
const Answer = z.object({
  content: z.array(z.unknown()),
  stop_reason: text,
  usage: z.unknown().optional(),
})
const Searches = z.object({
  server_tool_use: z.object({ web_search_requests: z.int().nonnegative() }),
})

const PROBLEM: Readonly<Record<string, SearchProblem>> = {
  too_many_requests: 'too_many_requests',
  max_uses_exceeded: 'limit',
  invalid_tool_input: 'bad_query',
  query_too_long: 'bad_query',
  request_too_large: 'bad_query',
}
const END: Readonly<Record<string, SearchReply['end']>> = {
  pause_turn: 'paused',
  max_tokens: 'cut',
  model_context_window_exceeded: 'cut',
  refusal: 'refused',
}

const pagesOf = (list: readonly unknown[]) =>
  list.flatMap((value) => {
    const page = Page.safeParse(value).data
    return page ? [{ url: page.url, title: page.title ?? null, age: page.page_age ?? null }] : []
  })

export const anthropicSearch = (
  { baseUrl, key }: Connection,
  counts: (raw: unknown) => TokenCounts | null,
): SearchAdapter => ({
  url: `${withoutTrailingSlash(baseUrl)}/messages`,
  headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
  body: ({ model, system, question, searches, maxOutputTokens, carry }) => ({
    ...{ model, system, max_tokens: maxOutputTokens },
    tools: [{ ...TOOL, max_uses: searches }],
    messages: [
      { role: 'user', content: question },
      ...(Array.isArray(carry) ? [{ role: 'assistant', content: carry as unknown[] }] : []),
    ],
  }),
  read(answer, before) {
    const parsed = Answer.safeParse(answer).data
    if (!parsed) return null
    const pieces: SearchReply['pieces'][number][] = []
    const found: SearchReply['found'][number][] = []
    let problem: SearchProblem | null = null
    let asked = 0
    let ended = 0
    let worked = 0
    for (const value of parsed.content) {
      const block = Block.safeParse(value).data
      if (block?.type === 'text')
        pieces.push({ text: block.text, cites: pagesOf(block.citations ?? []) })
      else if (block?.type === 'server_tool_use') asked += 1
      else if (block) {
        ended += 1
        if (Array.isArray(block.content)) {
          worked += 1
          found.push(...pagesOf(block.content))
        } else problem = PROBLEM[block.content.error_code] ?? 'unavailable'
      }
    }
    const used = counts(parsed.usage)
    return {
      // In a pause one may be under way still: it counts as well.
      ...{ pieces, found, problem, tried: Math.max(asked, ended) },
      searches:
        Searches.safeParse(parsed.usage).data?.server_tool_use.web_search_requests ?? worked,
      usage: used && { ...used, reportedUsd: null },
      end: END[parsed.stop_reason ?? ''] ?? 'done',
      carry: [...(Array.isArray(before) ? (before as unknown[]) : []), ...parsed.content],
    }
  },
})
