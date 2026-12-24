import { WEB_SOURCES_MAX, WebSourceSchema, type WebSearchServiceId } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { RESULT_MAX_BYTES } from '../../src/runtimes/score/tools/limits.ts'
import { closeAll, engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import { ok, serviceWorld, status, TAVILY_KEY } from './search-service-helpers.ts'
import { ASKED } from './web-search-helpers.ts'

// RT.R3-14: whatever a search service answers, and whenever somebody stops it (R3-14a, R3-14b).

engineSuite()

const address = fc.oneof(
  fc.webUrl(),
  fc.constantFrom(
    ...['javascript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'ftp://a.example/'],
    ...['https://name:secret@example.com/', `https://example.com/?key=${TAVILY_KEY}`, '//a.b', ''],
    ...['HTTPS://EXAMPLE.com/a', `https://a.example/${'x'.repeat(5000)}`],
  ),
)
const words = fc.oneof(
  { weight: 4, arbitrary: fc.string({ unit: 'binary', maxLength: 60 }) },
  fc.constantFrom(
    `a ${TAVILY_KEY} b`,
    `${TAVILY_KEY.slice(0, 12)}\u200b${TAVILY_KEY.slice(12)}`,
    // Where a snippet, a title or a date is cut, more than half of it before the cut.
    ...[575, 175, 35].map((size) => `${'x'.repeat(size)} ${TAVILY_KEY}`),
    'x'.repeat(100_000),
    '\u202E\u0000',
    '\ud800',
  ),
)
const junk = fc.jsonValue({ maxDepth: 2 })
const maybe = <T>(one: fc.Arbitrary<T>) => fc.option(one, { nil: undefined, freq: 5 })
const date = fc.oneof(
  words,
  fc.constantFrom(
    ...['Tue, 11 Mar 2025 17:00:00 GMT', '2025-03-11T17:00:00', '2025-99-99', 'Tue, 11 Foo 2025'],
  ),
)
const result = fc.record({
  ...{ url: address, title: maybe(words), content: maybe(words) },
  ...{ published_date: maybe(date), publishedDate: maybe(date) },
})
const results = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.array(fc.oneof({ weight: 5, arbitrary: result }, junk), { maxLength: 6 }),
  },
  result.map((page) =>
    Array.from({ length: 300 }, (_, i) => ({ ...page, url: `https://example.com/${i}` })),
  ),
)
const credits = fc.constantFrom<unknown>(0, 1, 2, 0.5, -1, '1', null, undefined)
const reply = fc.oneof(
  {
    weight: 8,
    arbitrary: fc
      .record({ results, credits })
      .map((one) => ok({ results: one.results, usage: { credits: one.credits } })),
  },
  { weight: 1, arbitrary: junk.map((body) => ok(body)) },
  {
    weight: 2,
    arbitrary: fc
      .constantFrom(204, 400, 401, 403, 404, 429, 432, 433, 500, 503)
      .map((code) => status(code, `{"detail":"${TAVILY_KEY}"}`)),
  },
  { weight: 1, arbitrary: fc.constantFrom(status(200, '{"results": ['), 'no http at all', null) },
)

test('any answer gives a bounded result with links that are safe to press and no key, and its row is settled', async () => {
  const reached = { sources: 0, none: 0, stopped: 0, late: 0, unknown: 0, free: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom<WebSearchServiceId>('tavily', 'searxng'),
      reply,
      fc.option(fc.nat({ max: 12 }), { freq: 4 }),
      fc.boolean(),
      async (service, answer, stopAt, late) => {
        const world = serviceWorld({
          service,
          async answer() {
            await tick(2)
            return answer
          },
        })
        const stop = new AbortController()
        let done = false
        const searching = world.search(ASKED, stop.signal).finally(() => (done = true))
        for (let round = 0; !done; round += 1) {
          if (round > 5000) throw new Error('It waits for ever')
          if (round === stopAt) {
            if (late) world.gate.clock.step()
            else stop.abort()
            reached[late ? 'late' : 'stopped'] += 1
          }
          await tick(1)
        }
        const { text, sources = [] } = await searching

        expect(Buffer.byteLength(text)).toBeLessThanOrEqual(RESULT_MAX_BYTES)
        expect(text.trim()).not.toBe('')
        expect(sources.length).toBeLessThanOrEqual(WEB_SOURCES_MAX)
        expect(new Set(sources.map(({ url }) => url)).size).toBe(sources.length)
        for (const source of sources) {
          expect(WebSourceSchema.parse(source)).toEqual(source)
          expect(source.url).not.toMatch(/name:secret/)
        }
        const stored = ['tool_calls', 'model_calls', 'runs', 'messages', 'score_tool_runs']
          .map((table) => JSON.stringify(rows(world.db, `SELECT * FROM ${table}`)))
          .join('')
        // The key as it is, and the first half of it, which a cut could leave.
        for (const said of [text, JSON.stringify(sources), stored])
          expect(said).not.toContain(TAVILY_KEY.slice(0, 16))

        // One request at most, with its row before it, and the row is settled whatever came.
        const calls = world.calls()
        expect(world.sent().length).toBeLessThanOrEqual(1)
        expect(world.openRows.every((open) => open === 1)).toBe(true)
        expect(calls.length).toBeGreaterThanOrEqual(world.sent().length)
        const total = runRow(world.db, 'r-1')['cost_usd']
        for (const row of calls) {
          expect(row['outcome']).not.toBe('started')
          expect(row['searches']).toBe(row['outcome'] === 'ok' ? 1 : null)
          if (service === 'searxng') {
            expect([row['cost_usd'], total]).toEqual([0, 0])
            reached.free += 1
          } else if (row['outcome'] !== 'rejected' && row['cost_usd'] === null) {
            expect(total).toBeNull()
            reached.unknown += 1
          } else expect(total).toBe(row['cost_usd'] ?? 0)
        }
        expect(world.gate.errors).toEqual([])
        reached[sources.length > 0 ? 'sources' : 'none'] += 1
        await closeAll()
      },
    ),
    { numRuns: 300 },
  )
  for (const [what, count] of Object.entries(reached)) expect(count, what).toBeGreaterThan(5)
}, 120_000)
