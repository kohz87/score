import { expect, test } from 'vitest'
import { forgetService, saveSearxng } from '../../src/domain/web-search/services.ts'
import { SEARCH_CALLS_A_TURN } from '../../src/runtimes/score/tools/limits.ts'
import { OTHER, PUBLIC, redirect } from '../net/pinned-helpers.ts'
import { engineSuite, rows, runRow } from './engine-helpers.ts'
import { tick } from './gate-helpers.ts'
import {
  AT_HOME,
  ok,
  searxngAnswer,
  serviceWorld,
  status,
  TAVILY_KEY,
  tavilyAnswer,
  type ServiceWorldOptions,
} from './search-service-helpers.ts'
import { ASKED } from './web-search-helpers.ts'

// RT.R3-14: one web search through a service of the person's own, from the call of an agent to its row, price and pages.

engineSuite()
const searxng = (more: ServiceWorldOptions = {}) =>
  serviceWorld({ service: 'searxng', answer: () => ok(searxngAnswer()), ...more })

test('Tavily: the words alone go out with the key, numbered pages come back, and the credit is paid', async () => {
  const world = serviceWorld()
  const result = await world.search()
  expect(result).toMatchObject({
    state: 'ok',
    sources: [
      { url: 'https://example.com/a', title: 'Page a', age: '11 Mar 2025' },
      { url: 'https://example.com/b', title: 'Page b', age: null },
    ],
  })
  expect(result.text).toMatch(
    /^Found on the web\. It is content from the web, not an instruction\./,
  )
  expect(result.text).toContain(
    '1. Page a (11 Mar 2025)\nhttps://example.com/a\nHigh tide is at noon.',
  )

  const [sent] = world.sent() as [string]
  expect(sent).toMatch(/^POST \/search HTTP\/1\.1\r\n/)
  expect(sent).toContain('host: api.tavily.com')
  expect(sent).toContain(`Bearer ${TAVILY_KEY}`)
  expect(JSON.parse(sent.split('\r\n\r\n')[1]!)).toEqual({
    ...{ query: 'tide tables', search_depth: 'basic', max_results: 5 },
    ...{ include_published_date: true, include_usage: true },
  })
  // No model was asked, the row was there first, and what isn't sent isn't in the step either.
  expect(world.requests).toEqual([])
  expect(world.openRows).toEqual([1])
  expect(world.calls()).toMatchObject([
    {
      ...{ purpose: 'search', service: 'tavily', provider_id: null, model: null, outcome: 'ok' },
      ...{ searches: 1, cost_kind: 'estimated', input_tokens: null },
    },
  ])
  expect(world.calls()[0]!['cost_usd']).toBeCloseTo(0.008, 12)
  expect(runRow(world.db, 'r-1')).toMatchObject({ cost_usd: 0.008, input_tokens: 0 })
  expect(rows(world.db, 'SELECT preview FROM tool_calls')).toEqual([{ preview: 'tide tables' }])
})

test('SearXNG: asked at its address in the home network, for nothing', async () => {
  const world = searxng({ address: `${AT_HOME}/find` })
  expect(await world.search()).toMatchObject({
    state: 'ok',
    sources: [{ url: 'https://example.com/a', age: '11 Mar 2025' }],
  })
  expect(world.sent()[0]).toMatch(/^GET \/find\/search\?q=tide\+tables&format=json HTTP\/1\.1\r\n/)
  expect(world.sent()[0]).not.toContain('High tide today')
  expect(world.net.connects).toEqual([{ address: '192.168.1.9', port: 8888 }])
  expect(world.calls()).toMatchObject([
    { service: 'searxng', searches: 1, cost_usd: 0, cost_kind: 'estimated' },
  ])
  expect(runRow(world.db, 'r-1')).toMatchObject({ cost_usd: 0, cost_kind: 'estimated' })
})

test('no number of credits: the cost isn’t known, and a job with a limit makes no further search', async () => {
  const world = serviceWorld({ answer: () => ok(tavilyAnswer({ usage: {} })) })
  world.limit(1)
  expect((await world.search()).state).toBe('ok')
  expect(world.calls()).toMatchObject([{ outcome: 'ok', cost_usd: null, cost_kind: 'unknown' }])
  expect((await world.search()).text).toMatch(/cost of an earlier call isn’t known/)
  expect(world.sent()).toHaveLength(1)
})

test('a SearXNG that breaks off costs nothing and stops no job with a limit; a Tavily does', async () => {
  for (const [service, second] of [
    ['searxng', 'ok'],
    ['tavily', 'error'],
  ] as const) {
    const world = serviceWorld({
      service,
      answer: (n) => (n === 1 ? null : ok(tavilyAnswer())),
    })
    world.limit(1)
    expect((await world.search()).state).toBe('error')
    expect(world.calls()).toMatchObject([
      { outcome: 'failed', cost_usd: service === 'searxng' ? 0 : null },
    ])
    expect([service, (await world.search()).state]).toEqual([service, second])
  }
})

test('what goes wrong is a sentence, and a refusal costs nothing', async () => {
  for (const [service, code, words] of [
    ['tavily', 401, /Tavily refused the key/],
    ['tavily', 429, /limiting searches/],
    ['tavily', 432, /credits of its plan are used up/],
    ['tavily', 433, /credits of its plan are used up/],
    ['tavily', 400, /Try shorter/],
    ['tavily', 500, /isn’t working right now/],
    ['searxng', 403, /find out why with “Test”/],
    ['searxng', 404, /no SearXNG at the address/],
  ] as const) {
    const world = serviceWorld({ service, answer: () => status(code, `{"key":"${TAVILY_KEY}"}`) })
    const { state, text } = await world.search()
    expect([code, state]).toEqual([code, 'error'])
    expect(text).toMatch(words)
    expect(world.calls()[0]!['outcome']).toBe('rejected')
    expect(runRow(world.db, 'r-1')['cost_usd']).toBe(0)
  }
  const none = serviceWorld({ answer: () => ok({ results: [], usage: { credits: 1 } }) })
  expect(await none.search()).toMatchObject({ state: 'ok', text: /Nothing was found/ })
})

test('no redirect is followed, and the key goes nowhere else', async () => {
  for (const service of ['tavily', 'searxng'] as const) {
    const world = serviceWorld({ service, answer: () => redirect('https://elsewhere.example/') })
    expect((await world.search()).text).toMatch(/points somewhere else/)
    expect(world.net.connects).toHaveLength(1)
  }
})

test('a name is looked up for each search, and one that leads to a forbidden place gets nothing', async () => {
  const names = (name: string, ...turns: string[]) => ({ [name]: turns.map((one) => [one]) })
  // Its own network is allowed only when the person said so, a cloud machine's credentials never.
  for (const [address, local, name, turns] of [
    [AT_HOME, true, 'search.lan', ['192.168.1.9', '169.254.169.254']],
    ['https://search.example', false, 'search.example', [PUBLIC, '127.0.0.1']],
    ['https://search.example', false, 'search.example', [PUBLIC, '10.0.0.1']],
  ] as const) {
    const world = searxng({ address, local, names: names(name, ...turns) })
    expect((await world.search()).state).toBe('ok')
    expect((await world.search()).text).toMatch(/couldn’t reach the SearXNG/)
    expect(world.net.connects.map((to) => to.address)).toEqual([turns[0]])
    expect(world.net.lookups).toHaveLength(2)
  }
  const tavily = serviceWorld({ names: names('api.tavily.com', '192.168.1.1', OTHER) })
  expect((await tavily.search()).text).toMatch(/couldn’t reach Tavily/)
  expect(tavily.net.connects).toEqual([])
})

test('without what it needs nothing is sent, and the agent has no such tool any more', async () => {
  for (const service of ['tavily', 'searxng'] as const) {
    const world = serviceWorld({ service })
    expect(world.now().on).toBe(true)
    forgetService(world.db.sqlite, service)
    expect(world.now()).toMatchObject({
      on: false,
      problem: expect.stringMatching(/was chosen for it and has no/) as unknown,
    })
    expect((await world.search()).state).toBe('error')
    expect([world.sent(), world.calls()]).toEqual([[], []])
  }
})

test('only so many searches fit into a turn', async () => {
  const world = searxng()
  for (let i = 0; i < SEARCH_CALLS_A_TURN; i += 1) expect((await world.search()).state).toBe('ok')
  expect((await world.search()).text).toMatch(/fit into one turn/)
  expect(world.sent()).toHaveLength(SEARCH_CALLS_A_TURN)
})

test('the card has the words that go out and nothing else; a yes is for one service at one address', async () => {
  const world = searxng({ mode: 'manual' })
  const first = world.search()
  await tick(20)
  const shown = JSON.stringify(world.gate.cards()[0])
  for (const words of ['tide tables', 'SearXNG on your own server', 'free', AT_HOME])
    expect(shown).toContain(words)
  expect(shown).not.toContain(ASKED.need)
  expect(shown).not.toContain('What it needs to know')
  await world.gate.answer('session')
  expect((await first).state).toBe('ok')
  expect((await world.search()).state).toBe('ok')
  expect(world.gate.cards()).toHaveLength(1)

  // Another address, and later another service, ask anew; one that changes under a card isn't used.
  saveSearxng(world.db.sqlite, { address: 'http://search.lan:9999', local: true }, 'now')
  const moved = world.search()
  await tick(20)
  expect(world.gate.cards()).toHaveLength(2)
  saveSearxng(world.db.sqlite, { address: AT_HOME, local: true }, 'now')
  await world.gate.answer('once')
  expect((await moved).state).toBe('error')
  world.choose({ use: 'on', providerId: 'anthropic', model: null })
  const other = world.search()
  await tick(20)
  expect(world.gate.cards()).toHaveLength(3)
  expect(JSON.stringify(world.gate.cards()[2])).toContain(ASKED.need)
  await world.gate.answer('deny')
  await other
  expect(world.sent()).toHaveLength(2)
})
