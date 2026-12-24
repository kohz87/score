import type { Message } from '@score/contract'
import { expect, test } from 'vitest'
import { rows, runRow } from './engine-helpers.ts'
import {
  addAgent,
  calls,
  newChat,
  PASSWORD,
  say,
  settled,
  start,
  type Joined,
} from './join-helpers.ts'
import { through, withPassword } from './r6-helpers.ts'
import { cards, said } from './tools-join-helpers.ts'

// RT.R3-13: whole turns with web searches on a whole server in fake mode: an agent on one endpoint, the search through another.

async function world() {
  const joined = await start()
  await withPassword(joined)
  await addAgent(joined, 'writer')
  return { joined, chat: await newChat(joined, 'writer') }
}
async function connect(joined: Joined) {
  await joined.api('POST', '/api/model-providers', {
    ...{ id: 'anthropic', kind: 'anthropic', label: 'Anthropic', local: false, pricing: 'person' },
    baseUrl: 'https://api.anthropic.com/v1',
  })
  await joined.api('PUT', '/api/model-providers/anthropic/key', {
    ...{ key: 'made-up-key-of-nobody', password: PASSWORD, acceptReaders: [] },
  })
  await joined.api('PUT', '/api/model-providers/anthropic/prices', {
    ...{ model: 'fake-small', inputUsd: 1, outputUsd: 10, cacheReadUsd: null, cacheWriteUsd: null },
  })
}

test('an agent on another endpoint searches: a card, links in the chat, and its cost in the run and the reports', async () => {
  const { joined, chat } = await world()
  const go = async (words: string) => {
    const run = await say(joined, chat, `Go on. [fake:search ${words}]`)
    const asked = await through(joined, run)
    return { run, asked }
  }
  // No connection for it: the agent has no such tool.
  const without = await go('tides')
  expect(said(joined, without.run)).toContain('I have no tool web_search here.')

  await connect(joined)
  const { run, asked } = await go('tides')
  expect(asked).toHaveLength(1)
  expect(JSON.stringify(asked[0])).toMatch(/Search the web.*tides|tides.*Search the web/s)
  const searches = calls(joined, run).filter((row) => row['purpose'] === 'search')
  expect(searches).toMatchObject([
    { provider_id: 'anthropic', model: 'fake-small', outcome: 'ok', searches: 1 },
  ])
  // 9,000 tokens in, 180 out and one fee.
  expect(searches[0]!['cost_usd']).toBeCloseTo(0.009 + 0.0018 + 0.01, 10)
  const all = calls(joined, run).reduce((sum, row) => sum + Number(row['cost_usd']), 0)
  expect(runRow(joined.server.db, run)['cost_usd']).toBeCloseTo(all, 10)

  const { items } = await joined.api<{ items: Message[] }>(
    'GET',
    `/api/rooms/${chat.roomId}/messages?jobId=${chat.id}`,
  )
  const steps = items.flatMap(({ parts }) => parts.filter((part) => part.kind === 'tool'))
  const step = steps.find((part) => part.tool === 'web_search')
  expect(step).toMatchObject({
    ...{ status: 'ok', args: 'tides — What it is and since when' },
    sources: [
      { url: 'https://example.com/guide', title: 'The made-up guide', age: '3 December 2026' },
      { url: 'https://example.com/news/2026' },
      { url: 'https://example.com/about', age: null },
    ],
  })

  // A search that fails is a sentence; a no was never needed again in this session.
  const failed = await go('busy')
  expect(failed.asked).toEqual([])
  expect(said(joined, failed.run)).toContain('limiting searches')
  const { sources } = rows(
    joined.server.db,
    'SELECT sources FROM tool_calls WHERE run_id = ?',
    failed.run,
  )[0]!
  expect(sources).toBeNull()

  // Its switch: the tool is gone from the next turn on.
  await joined.api('PATCH', '/api/agents/writer/profile', { webSearch: false })
  expect(said(joined, (await go('tides')).run)).toContain('I have no tool web_search here.')
})

test('Stop while its card waits sends nothing', async () => {
  const { joined, chat } = await world()
  await connect(joined)
  const run = await say(joined, chat, '[fake:search tides]')
  while (cards(joined, run).length === 0) await new Promise((resolve) => setTimeout(resolve, 5))
  await joined.api('POST', `/api/jobs/${chat.id}/stop`, {})
  await settled(joined, run)
  expect(calls(joined, run).filter((row) => row['purpose'] === 'search')).toEqual([])
})

test('an agent searches through Tavily, then through a SearXNG: no model in between, and only the first costs', async () => {
  const { joined, chat } = await world()
  const url = '/api/settings/web-search'
  await joined.api('PUT', `${url}/tavily/key`, {
    ...{ key: 'tvly-made-up-key-of-nobody', password: PASSWORD, acceptReaders: [] },
  })
  const go = async () => {
    const run = await say(joined, chat, 'Go on. [fake:search tides]')
    const asked = await through(joined, run)
    const [call] = calls(joined, run).filter((row) => row['purpose'] === 'search')
    return { run, asked, call }
  }
  // A key alone turns nothing on.
  expect(said(joined, (await go()).run)).toContain('I have no tool web_search here.')

  await joined.api('PUT', url, { use: 'service', service: 'tavily' })
  const first = await go()
  expect(first.asked).toHaveLength(1)
  expect(JSON.stringify(first.asked[0])).toContain('Every web search through Tavily')
  expect(first.call).toMatchObject({ service: 'tavily', model: null, cost_usd: 0.008 })

  await joined.api('PUT', `${url}/searxng`, { address: 'http://localhost:8888/', local: true })
  await joined.api('PUT', url, { use: 'service', service: 'searxng' })
  const second = await go()
  // Another place for the words asks anew.
  expect(second.asked).toHaveLength(1)
  expect(second.call).toMatchObject({ service: 'searxng', cost_usd: 0, searches: 1 })
  expect(runRow(joined.server.db, second.run)['cost_kind']).toBe('estimated')

  const { items } = await joined.api<{ items: Message[] }>(
    'GET',
    `/api/rooms/${chat.roomId}/messages?jobId=${chat.id}`,
  )
  const steps = items.flatMap(({ parts }) => parts.filter((part) => part.kind === 'tool'))
  expect(steps.at(-1)).toMatchObject({
    ...{ tool: 'web_search', status: 'ok', args: 'tides' },
    sources: [{ url: 'https://example.com/guide', age: '3 Dec 2026' }, {}, {}],
  })
  expect(joined.log.join('')).not.toContain('tvly-made-up')
})
