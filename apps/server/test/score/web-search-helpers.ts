import { createPriceCall } from '../../src/domain/prices/cost.ts'
import { createPriceStore } from '../../src/domain/prices/store.ts'
import { searchNow, writeChoice, type HasKey } from '../../src/domain/web-search/setting.ts'
import type { SearchModels } from '../../src/domain/web-search/models.ts'
import type { ProgramSearch } from '../../src/domain/web-search/program.ts'
import { redactKeys } from '../../src/redact-keys.ts'
import { createProvider } from '../../src/runtimes/score/providers/create.ts'
import type { SearchServiceFor } from '../../src/runtimes/score/search-services/types.ts'
import { createWebSearch } from '../../src/runtimes/score/tools/web-search.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { toolText } from '../../src/runtimes/score/tools/tool-text.ts'
import type { ToolResult } from '../../src/runtimes/score/tools/types.ts'
import { createTurnStore, type ClosableTurnStore } from '../../src/runtimes/score/turn-store.ts'
import { addProvider } from '../prices/prices-helpers.ts'
import { AT, copyOf, rows, turnFor } from './engine-helpers.ts'
import { DOCKER, gateOn, openRun } from './gate-helpers.ts'

// The real tool, gate, store, adapters and database; only the answers of the provider are made up.

export const KEY = 'sk-ant-api03-MadeUp7kQ2wE9rT4yU1iO6pA3sD8fG5hJ0kL2zX7cV'
export const ORIGINS = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
} as const
export type Vendor = keyof typeof ORIGINS
/** What one answer of `anthropicAnswer(1)` costs: 1,000 tokens in, 50 out, one search. */
export const COST = 0.0115
export const ASKED = { query: 'tide tables', need: 'High tide today' }

export interface SearchWorldOptions {
  vendor?: Vendor
  /** The n-th request, from 1. */
  answer?: (
    n: number,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ) => Response | Promise<Response>
  models?: string[]
  mode?: 'manual' | 'off'
  hasKey?: HasKey
  /** False: nobody knows what its tokens cost. */
  priced?: boolean
  /** For a search service instead: see `search-service-helpers.ts`. */
  serviceFor?: SearchServiceFor
  /** For Codex instead: see `program-search.test.ts`. */
  program?: ProgramSearch
}

export function searchWorld(options: SearchWorldOptions = {}) {
  const { vendor = 'anthropic', models = ['cheap', 'dear'], mode = 'off' } = options
  const made = copyOf()
  const { db, ingest } = made
  addProvider(db, vendor, 'person', { kind: vendor, origin: ORIGINS[vendor] })
  if (options.priced !== false)
    for (const model of models)
      createPriceStore(db).savePersonPrice(
        vendor,
        { model, inputUsd: 1, outputUsd: 10, cacheReadUsd: null, cacheWriteUsd: null },
        AT,
      )
  const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
  /** What stood in the database when each request went out. */
  const openRows: number[] = []
  const passed: string[] = []
  const fetch: typeof globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input)
    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    requests.push({ url, headers: new Headers(init.headers), body })
    openRows.push(
      rows(db, "SELECT n FROM model_calls WHERE outcome = 'started' AND purpose = 'search'").length,
    )
    return options.answer!(requests.length, body, init.signal!)
  }
  const now = () => searchNow(db.sqlite, options.hasKey ?? (() => true))
  const gate = gateOn(made, { search: now })
  gate.setMode(mode)
  const run = openRun(db, 'r-1')
  const { turnId } = turnFor(db)
  db.sqlite.prepare('UPDATE message_runs SET run_id = ? WHERE turn_id = ?').run('r-1', turnId)
  const row = db.sqlite.prepare('SELECT * FROM model_providers').get() as { id: string }
  const provider = () =>
    createProvider(
      {
        ...{ id: row.id, kind: vendor, local: false, keySealed: null },
        ...{ baseUrl: `${ORIGINS[vendor]}/v1`, origin: ORIGINS[vendor] },
      },
      {
        fetch,
        keys: {
          keyFor: () => KEY,
          describe: () => ({ key: null, problem: null }),
          hasEnvironmentKey: () => false,
        } as unknown as Parameters<typeof createProvider>[1]['keys'],
      },
    )
  const picks: SearchModels = {
    inOrder: () => Promise.resolve(models),
    passOver: (_, names) => void passed.push(...names),
  }
  const store: ClosableTurnStore = createTurnStore(
    {
      ...{ db, ingest, clock: gate.clock },
      priceCall: createPriceCall(db),
      onError: (error) => gate.errors.push(error),
    },
    { ...run, turnId },
  )
  const tool = createWebSearch({
    ...{ db, clock: gate.clock, provider, models: picks, now },
    serviceFor:
      options.serviceFor ??
      (() => {
        throw new Error('No service in this test')
      }),
    program: options.program ?? {
      state: () => Promise.reject(new Error('No program in this test')),
      search: () => Promise.reject(new Error('No program in this test')),
    },
    toolText: (bytes) => toolText(bytes, redactKeys),
  })(store)

  let step = 0
  /** One call of the model, through the gate; null when it wasn't allowed. */
  async function search(
    args: object = ASKED,
    signal = new AbortController().signal,
  ): Promise<ToolResult> {
    step += 1
    const asked = {
      ...{ requestId: `r-1:${step}:1`, runId: 'r-1', step, call: 1 },
      ...{ name: 'web_search', args },
    }
    const answer = await gate.gate.ask(
      asked,
      { ...run, place: DOCKER, table: nameTable(['web_search']) },
      signal,
    )
    if (answer.do !== 'run')
      return { state: 'error', text: answer.do === 'refused' ? answer.text : 'Stopped.' }
    await store.toolStarted(asked, answer.allowed.call)
    const result = await tool.run(answer.allowed, signal)
    await store.toolDone({ ...asked, callId: `v-${step}` }, result)
    return result
  }
  const calls = () => rows(db, 'SELECT * FROM model_calls ORDER BY n')
  return {
    ...{ db, gate, store, run: { ...run, turnId }, search, calls, requests, openRows, passed, now },
    choose: (choice: Parameters<typeof writeChoice>[1]) => writeChoice(db.sqlite, choice),
    limit: (usd: number) => db.sqlite.prepare('UPDATE jobs SET spend_cap_usd = ?').run(usd),
  }
}

export const json = (value: unknown, status = 200) =>
  new Response(typeof value === 'string' ? value : JSON.stringify(value), {
    ...{ status, headers: { 'content-type': 'application/json' } },
  })

const page = (path: string) => ({
  ...{ type: 'web_search_result', url: `https://example.com/${path}`, title: `Page ${path}` },
  ...{ page_age: '3 December 2026', encrypted_content: 'SEALED' },
})
/** A good answer of Anthropic after so many searches. */
export const anthropicAnswer = (searches = 1, more: Record<string, unknown> = {}) => ({
  content: [
    ...Array.from({ length: searches }, (_, i) => [
      { type: 'server_tool_use', id: `s${i}`, name: 'web_search', input: { query: 'x' } },
      { type: 'web_search_tool_result', tool_use_id: `s${i}`, content: [page('a'), page('b')] },
    ]).flat(),
    { type: 'text', text: 'High tide is at noon.', citations: [{ ...page('b'), cited_text: 'x' }] },
  ],
  stop_reason: 'end_turn',
  usage: {
    ...{ input_tokens: 1000, output_tokens: 50 },
    ...{ cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    server_tool_use: { web_search_requests: searches },
  },
  ...more,
})
export const openaiAnswer = () => ({
  status: 'completed',
  output: [
    {
      ...{ type: 'web_search_call', status: 'completed' },
      action: { type: 'search', sources: [{ type: 'url', url: 'https://example.com/a' }] },
    },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: 'High tide is at noon ([Page b](https://example.com/b)).',
          annotations: [
            {
              ...{ type: 'url_citation', url: 'https://example.com/b', title: 'Page b' },
              ...{ start_index: 22, end_index: 53 },
            },
          ],
        },
      ],
    },
  ],
  usage: {
    ...{ input_tokens: 1000, input_tokens_details: { cached_tokens: 0 } },
    ...{ output_tokens: 50, output_tokens_details: { reasoning_tokens: 0 } },
  },
})
