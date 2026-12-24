import { WEB_SOURCES_MAX, WebSourceSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { RESULT_MAX_BYTES, SEARCHES_A_CALL } from '../../src/runtimes/score/tools/limits.ts'
import { closeAll, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import {
  anthropicAnswer,
  ASKED,
  json,
  KEY,
  searchWorld,
  type Vendor,
} from './web-search-helpers.ts'

// RT.R3-13: whatever a provider answers, and whenever somebody stops it (R3-13a to R3-13d).

engineSuite()

const address = fc.oneof(
  fc.webUrl(),
  fc.constantFrom(
    ...['javascript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'ftp://a.example/'],
    ...['https://name:secret@example.com/', `https://example.com/?key=${KEY}`, '//example.com', ''],
    ...[
      'HTTPS://EXAMPLE.com/a',
      'http://example.com/\u202Egpj.exe',
      `https://a.example/${'x'.repeat(5000)}`,
    ],
  ),
)
const words = fc.oneof(
  { weight: 4, arbitrary: fc.string({ unit: 'binary', maxLength: 60 }) },
  fc.constantFrom(
    `a ${KEY} b`,
    `${KEY.slice(0, 20)}\u200b${KEY.slice(20)}`,
    `${'a b '.repeat(195)}${KEY}`,
    '<script>alert(1)</script>',
    'x'.repeat(200_000),
    '\u202E\u0000',
    '\ud800',
  ),
)
const junk = fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constant({ type: 'text' }))
const some = <T>(one: fc.Arbitrary<T>, maxLength = 5) => fc.array(one, { maxLength })
const maybe = <T>(one: fc.Arbitrary<T>) => fc.option(one, { nil: undefined, freq: 5 })
const huge = { pages: 400 }

// Anthropic's blocks, in any order.
const found = fc.record({
  type: fc.constant('web_search_result'),
  url: address,
  title: maybe(words),
  page_age: maybe(words),
  encrypted_content: fc.constant('SEALED'),
})
const blocks = some(
  fc.oneof(
    fc.record({
      type: fc.constant('text'),
      text: words,
      citations: maybe(some(fc.oneof(found, junk))),
    }),
    fc.record({ type: fc.constant('server_tool_use'), name: fc.constant('web_search') }),
    fc.record({
      type: fc.constant('web_search_tool_result'),
      content: fc.oneof(
        some(fc.oneof(found, junk)),
        found.map((page) =>
          Array.from({ length: huge.pages }, (_, i) => ({
            ...page,
            url: `https://example.com/${i}`,
          })),
        ),
        fc.record({
          type: fc.constant('web_search_tool_result_error'),
          error_code: fc.constantFrom('unavailable', 'max_uses_exceeded', 'new'),
        }),
      ),
    }),
    junk,
  ),
  8,
)
const tokens = fc.nat({ max: 100_000 })
const anthropic = fc.record({
  content: blocks,
  stop_reason: fc.constantFrom(
    'end_turn',
    'pause_turn',
    'pause_turn',
    'max_tokens',
    'refusal',
    null,
    7,
  ),
  usage: fc.oneof(
    junk,
    fc.record({
      ...{ input_tokens: tokens, output_tokens: tokens },
      ...{ cache_read_input_tokens: fc.constant(0), cache_creation_input_tokens: fc.constant(0) },
      server_tool_use: maybe(fc.record({ web_search_requests: fc.nat({ max: 3 }) })),
    }),
  ),
})
const place = fc.nat({ max: 80 })
const openai = fc.record({
  status: fc.constantFrom('completed', 'incomplete'),
  output: some(
    fc.oneof(
      fc.record({
        type: fc.constant('web_search_call'),
        status: maybe(fc.constantFrom('completed', 'failed')),
        action: maybe(fc.record({ sources: maybe(some(fc.oneof(found, junk))) })),
      }),
      fc.record({
        type: fc.constant('message'),
        content: some(
          fc.oneof(
            fc.record({
              ...{ type: fc.constant('output_text'), text: words },
              annotations: maybe(
                some(
                  fc.oneof(
                    junk,
                    fc.record({
                      type: fc.constant('url_citation'),
                      url: address,
                      title: maybe(words),
                      start_index: place,
                      end_index: place,
                    }),
                  ),
                ),
              ),
            }),
            fc.constant({ type: 'refusal', refusal: 'no' }),
            junk,
          ),
        ),
      }),
      junk,
    ),
    8,
  ),
  usage: junk,
})
/** A pause after one or two searches: what is left has to be less. */
const pausing = fc.integer({ min: 1, max: 2 }).map((searches) => ({
  body: anthropicAnswer(searches, { stop_reason: 'pause_turn' }) as unknown,
  status: 200,
}))
const reply = fc.oneof(
  { weight: 3, arbitrary: pausing },
  {
    weight: 6,
    arbitrary: fc.oneof(anthropic, openai).map((body) => ({ body: body as unknown, status: 200 })),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      body: junk as fc.Arbitrary<unknown>,
      status: fc.constantFrom(200, 400, 401, 404, 429, 500),
    }),
  },
  { weight: 1, arbitrary: fc.constant({ body: 'cut off {"content": [', status: 200 }) },
)

test('any answer gives a bounded result with links that are safe to press, and every row is settled', async () => {
  const reached = { sources: 0, paused: 0, stopped: 0, limited: 0, error: 0, goesOnWithLess: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom<Vendor>('anthropic', 'openai'),
      fc.array(reply, { minLength: 1, maxLength: 5 }),
      fc.option(fc.constantFrom(0.005, 0.02, 0.05), { freq: 3 }),
      fc.option(fc.nat({ max: 12 }), { freq: 4 }),
      fc.boolean(),
      async (vendor, replies, cap, stopAt, late) => {
        const world = searchWorld({
          vendor,
          async answer(n) {
            await tick(2)
            const { body, status } = replies[(n - 1) % replies.length]!
            return json(body, status)
          },
        })
        if (cap !== null) world.limit(cap)
        const stop = new AbortController()
        let done = false
        const searching = world.search(ASKED, stop.signal).finally(() => (done = true))
        for (let round = 0; !done; round += 1) {
          if (round > 2000) throw new Error('It waits for ever')
          if (round === stopAt) {
            reached.stopped += 1
            if (late) world.gate.clock.step()
            else stop.abort()
          }
          await tick(1)
        }
        const { text, sources = [] } = await searching

        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(RESULT_MAX_BYTES)
        expect(text.trim()).not.toBe('')
        expect(sources.length).toBeLessThanOrEqual(WEB_SOURCES_MAX)
        for (const source of sources) {
          expect(WebSourceSchema.parse(source)).toEqual(source)
          expect(source.url).toMatch(/^https?:\/\//)
          expect(source.url).not.toMatch(/name:secret/)
        }
        const stored = ['tool_calls', 'model_calls', 'runs', 'messages', 'score_tool_runs']
          .map((table) => JSON.stringify(rows(world.db, `SELECT * FROM ${table}`)))
          .join('')
        for (const said of [text, JSON.stringify(sources), stored]) {
          expect(said).not.toContain(KEY)
          expect(said).not.toContain('SEALED')
        }

        // Every request had its row before it was sent, and none is left open.
        const calls = world.calls()
        expect(world.openRows.every((open) => open === 1)).toBe(true)
        expect(calls.length).toBeGreaterThanOrEqual(world.requests.length)
        for (const row of calls) {
          expect(row['outcome']).not.toBe('started')
          expect(row['searches'] !== null).toBe(row['outcome'] === 'ok')
        }
        const known = calls.map((row) => Number(row['cost_usd'] ?? 0))
        // The run's total is their sum, or not known when one of them isn't.
        const missing = calls.some(
          (row) => row['outcome'] !== 'rejected' && row['cost_usd'] === null,
        )
        const total = runRow(world.db, 'r-1')['cost_usd']
        if (missing) expect(total).toBeNull()
        else
          expect(Number(total)).toBeCloseTo(
            known.reduce((a, b) => a + b, 0),
            9,
          )
        // Each request was made with something left under the limit.
        if (cap !== null)
          for (let i = 1; i < world.requests.length; i += 1)
            expect(known.slice(0, i).reduce((a, b) => a + b, 0)).toBeLessThan(cap)
        // What was made and what is allowed next are never more than three together, for one model.
        let made = 0
        let model: unknown
        for (const [i, { body }] of world.requests.entries()) {
          if (body['model'] !== model) made = 0
          model = body['model']
          const [tool] = body['tools'] as { max_uses?: number }[]
          const most = tool!.max_uses ?? Number(body['max_tool_calls'])
          expect(most).toBeGreaterThan(0)
          expect(made + most).toBeLessThanOrEqual(SEARCHES_A_CALL)
          made += Number(calls[i]!['searches'] ?? 0)
          if (made > 0 && i + 1 < world.requests.length) reached.goesOnWithLess += 1
        }
        expect(world.gate.errors).toEqual([])

        if (sources.length > 0) reached.sources += 1
        else reached.error += 1
        if (world.requests.length > 1) reached.paused += 1
        if (cap !== null) reached.limited += 1
        await closeAll()
      },
    ),
    { numRuns: 300 },
  )
  for (const [what, count] of Object.entries(reached)) expect(count, what).toBeGreaterThan(10)
}, 120_000)

const asked = fc.string({ maxLength: 40 }).map((text) => `x${text}`)

test('nothing is sent while it is off, or with a limit that is reached', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('off', 'gone', 'no key', 'agent', 'spent') as fc.Arbitrary<string>,
      fc.constantFrom<Vendor>('anthropic', 'openai'),
      fc.record({ query: asked, need: asked }),
      async (why, vendor, words) => {
        const world = searchWorld({ vendor, hasKey: () => why !== 'no key' })
        if (why === 'off') world.choose({ use: 'off' })
        if (why === 'gone') world.choose({ use: 'on', providerId: 'another', model: null })
        if (why === 'agent') world.db.sqlite.exec('UPDATE agent_profiles SET web_search = 0')
        if (why === 'spent') {
          world.limit(0.01)
          world.db.sqlite
            .exec(`INSERT INTO model_calls (run_id, n, provider_id, model, purpose, started_at, ended_at, outcome, cost_usd, cost_kind)
            VALUES ('r-1', 1, 'x', 'x', 'turn', '2026', '2026', 'ok', 0.01, 'reported')`)
        }
        expect((await world.search(words)).state).toBe('error')
        expect([world.requests, world.calls()]).toEqual([
          [],
          why === 'spent' ? [expect.anything()] : [],
        ])
        await closeAll()
      },
    ),
    { numRuns: 60 },
  )
}, 60_000)
