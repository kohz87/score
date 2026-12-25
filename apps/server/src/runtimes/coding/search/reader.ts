import { z } from 'zod'
import type { TokenCount } from '../../../domain/coding-count.ts'
import type { ProgramSearchProblem } from '../../../domain/web-search/program.ts'
import type { ServicePage } from '../../score/search-services/types.ts'

// Reads what Codex says while it searches (RT.R3-30), line by line. Only a search, a message, reasoning and the turn itself may
// be there. Anything else ends it: nothing has been switched off for sure until nothing else was seen.

const PAGES_MAX = 200
const MESSAGE_MAX = 40_000

const Told = z.object({ message: z.string() })
const count = z.number().finite().nonnegative()
const Event = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['thread.started', 'turn.started']) }),
  z.object({
    type: z.literal('turn.completed'),
    usage: z
      .object({
        ...{ input_tokens: count, output_tokens: count },
        ...{ cached_input_tokens: count.optional(), cache_write_input_tokens: count.optional() },
      })
      .nullish()
      .catch(null),
  }),
  z.object({ type: z.literal('turn.failed'), error: Told.nullish().catch(null) }),
  Told.extend({ type: z.literal('error') }),
  z.object({
    type: z.enum(['item.started', 'item.updated', 'item.completed']),
    item: z.discriminatedUnion('type', [
      z.object({ type: z.literal('reasoning') }),
      z.object({ type: z.literal('agent_message'), text: z.string() }),
      z.object({ type: z.literal('web_search'), results: z.array(z.unknown()).nullish() }),
    ]),
  }),
])
const text = z.string().nullish().catch(null)
const Page = z.object({ url: z.string(), title: text, snippet: text })
/** What Codex says of a page it opened, in place of a piece of it. */
const NO_SNIPPET = /^Total lines: \d+$/

/**
 * With `--strict-config`, at its start: a setting that Score limits it with isn't one of this version.
 * In a kept stderr the colon is a dash (`redactNote`).
 */
const UNKNOWN_SETTING = /^Error loading config\.toml(?::| -) unknown configuration field\b/m
/** The setting was one of Score's own and not of a file on this computer. */
export const refusesScoresSettings = (words: string): boolean =>
  /^Error loading config\.toml(?::| -) unknown configuration field\b.* in -c\/--config override/m.test(
    words,
  )

/**
 * What is wrong, by the words of Codex or null. They can name the account, so none of them goes any further. The words
 * themselves weren't seen: an unknown one is only "it failed".
 */
export function problemIn(words: string): ProgramSearchProblem | null {
  if (UNKNOWN_SETTING.test(words)) return 'cant_limit'
  if (/usage limit|rate limit|quota|out of credits/i.test(words)) return 'quota'
  if (/not logged in|log ?in again|sign in again|401 unauthorized|refresh token/i.test(words))
    return 'signed_out'
  if (/requires a newer version|upgrade to the latest/i.test(words)) return 'too_old'
  return null
}

export class SearchReader {
  readonly pages: ServicePage[] = []
  tokens: TokenCount | null = null
  problem: ProgramSearchProblem | null = null
  #message: string | null = null
  #completed = false

  /** False: the program has to be ended. */
  push(line: string): boolean {
    this.silent = false
    if (this.problem !== null) return false
    this.#read(line)
    return this.problem === null
  }

  /** Something besides the events says that it did more than search. */
  refuse(): void {
    this.problem ??= 'not_only_search'
  }

  /** Whether nothing was said yet. */
  silent = true

  /** The last message, once the turn is over and nothing came after it. */
  get summary(): string | null {
    return this.#completed && this.problem === null ? (this.#message ?? '') : null
  }

  #read(line: string): void {
    let said: unknown
    try {
      said = JSON.parse(line)
    } catch {
      this.problem = 'failed'
      return
    }
    const read = Event.safeParse(said)
    if (!read.success || this.#completed) {
      this.problem = 'not_only_search'
      return
    }
    const event = read.data
    if (event.type === 'error') this.problem = problemIn(event.message) ?? 'failed'
    else if (event.type === 'turn.failed')
      this.problem = problemIn(event.error?.message ?? '') ?? 'failed'
    else if (event.type === 'turn.completed') {
      this.#completed = true
      const { usage } = event
      if (usage)
        this.tokens = {
          ...{ model: null, input: usage.input_tokens, output: usage.output_tokens },
          cached: usage.cached_input_tokens ?? null,
          cacheWrite:
            usage.cached_input_tokens === undefined ? null : (usage.cache_write_input_tokens ?? 0),
        }
    } else if ('item' in event) this.#item(event.type === 'item.completed', event.item)
  }

  #item(completed: boolean, item: Extract<z.infer<typeof Event>, { item: unknown }>['item']): void {
    if (item.type === 'agent_message') {
      if (completed) this.#message = item.text.slice(0, MESSAGE_MAX)
      return
    }
    if (item.type !== 'web_search') return
    // What was said before a further search only announced it.
    this.#message = null
    if (!completed) return
    for (const result of item.results ?? []) {
      if (this.pages.length === PAGES_MAX) return
      const page = Page.safeParse(result)
      if (!page.success) continue
      const { url, title, snippet } = page.data
      const shown = snippet && !NO_SNIPPET.test(snippet.trim()) ? snippet : null
      this.pages.push({ ...{ url, title: title ?? null, age: null }, snippet: shown })
    }
  }
}
