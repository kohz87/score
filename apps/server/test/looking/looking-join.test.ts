import type { HomeLooking, HomeLookingChoices, HomeLookingResponse } from '@score/contract'
import { expect, test } from 'vitest'
import {
  addAgent,
  FALLBACK,
  MODEL,
  rowsOf,
  start,
  stop,
  type Joined,
} from '../score/join-helpers.ts'
import { link, connect, there } from '../telegram/telegram-helpers.ts'
import { BRIEF } from './world.ts'

// The routes over a whole server in fake mode.

const AT = '/api/home/looking'
const look = {
  ...{ on: true, everyHours: 1, from: '00:00', to: '23:59', timezone: 'UTC', usdPerDay: 0.5 },
  ...{ model: { providerId: 'helper-models', model: MODEL }, sources: ['lists'] },
} as const
async function ready(home?: string): Promise<Joined> {
  const joined = await start(home)
  await addAgent(joined)
  await joined.api('PUT', '/api/home/main', { agentId: 'helper' })
  return joined
}
const main = async (joined: Joined): Promise<HomeLooking> =>
  (await joined.api<HomeLookingResponse>('GET', AT)).main!
const put = (joined: Joined, change: object, agentId = 'helper') =>
  joined.request('PUT', AT, { agentId, ...change })
const code = async (answer: ReturnType<Joined['request']>) => {
  const { statusCode, body } = await answer
  return statusCode < 300
    ? statusCode
    : (JSON.parse(body) as { error: { code: string } }).error.code
}

test('both are off until they are switched on; what can be chosen has a price, the cheapest first', async () => {
  const joined = await ready()
  expect(await main(joined)).toMatchObject({
    look: { on: false, everyHours: 1, from: '08:00', to: '20:00', usdPerDay: 0.5, model: null },
    brief: { on: false, at: '08:00', days: 'every', telegram: false },
    ...{ usedToday: 0, today: null, suggestions: [], problem: null, telegramLinked: false },
  })
  await joined.api('POST', '/api/model-providers', { id: 'dear', kind: 'openai-compatible', label: 'No prices', baseUrl: 'http://127.0.0.1:9/v1', local: true, pricing: 'person' }) // prettier-ignore
  await joined.api('PUT', '/api/model-providers/helper-models/prices', { model: FALLBACK, inputUsd: 0.1, outputUsd: 1, cacheReadUsd: null, cacheWriteUsd: null }) // prettier-ignore
  const choices = await joined.api<HomeLookingChoices>('GET', `${AT}/choices`)
  expect(choices.cheapest).toEqual({ providerId: 'helper-models', model: FALLBACK })
  expect(choices.models.map(({ providerId }) => providerId)).not.toContain('dear')
  expect(choices.models.slice(0, 2).map(({ own, model }) => [own, model])).toEqual([[true, FALLBACK], [true, MODEL]]) // prettier-ignore
  expect(await code(put(joined, { look: { ...look, model: { providerId: 'dear', model: 'x' } } }))).toBe('no_price') // prettier-ignore
  expect(await code(put(joined, { look: { ...look, model: null } }))).toBe('bad_request')
  expect(await code(put(joined, { look: { ...look, usdPerDay: 0.05 } }))).toBe('limit_low')
  expect(await code(put(joined, { look: { ...look, sources: [] } }))).toBe('bad_request')
  expect(await code(put(joined, { look }, 'builder'))).toBe('not_main')
  expect(await code(put(joined, { brief: { ...BRIEF, telegram: true } }))).toBe('conflict')
  expect(await code(put(joined, { brief: { ...BRIEF, at: '12:30' } }))).toBe('bad_request')
  expect((await main(joined)).look.on).toBe(false)
  expect(await code(put(joined, { look }))).toBe(200)
})

test('a browser that isn’t paired changes and presses nothing', async () => {
  const joined = await ready()
  for (const [method, url, payload] of [
    ['PUT', AT, { agentId: 'helper', look }],
    ['POST', '/api/home/suggestions/x', { do: 'go' }],
    ['POST', '/api/fake/looking', { what: 'look' }],
  ] as const) {
    // prettier-ignore
    const answer = await joined.server.app.inject({ method, url, payload, headers: { 'x-score-client': 'web' } }) // prettier-ignore
    expect(answer.statusCode).toBeGreaterThanOrEqual(401)
  }
})

test('a removed agent takes its settings along, also while it looks around', async () => {
  const joined = await ready()
  await put(joined, { look, brief: BRIEF })
  const looking = joined.api('POST', '/api/fake/looking', { what: 'look' })
  await joined.api('DELETE', '/api/score-agents/helper')
  await looking
  expect(await joined.api('GET', AT)).toMatchObject({ main: null })
  expect(rowsOf(joined, 'SELECT * FROM home_looking')).toEqual([])
  expect(rowsOf(joined, 'SELECT 1 FROM home_looks WHERE ended_at IS NULL')).toEqual([])
})

test('Telegram gets the brief only when it is linked and switched on, and no button with it', async () => {
  const joined = await ready()
  await connect(joined)
  await link(joined)
  const brief = async () => {
    joined.server.db.sqlite.prepare('DELETE FROM home_briefs').run()
    await joined.api('POST', '/api/fake/looking', { what: 'brief' })
  }
  await put(joined, { brief: BRIEF })
  await brief()
  const outbox = () => rowsOf(joined, "SELECT kind, body FROM telegram_outbox WHERE origin LIKE 'brief:%'") // prettier-ignore
  expect(outbox()).toEqual([])
  await put(joined, { look, brief: { ...BRIEF, telegram: true } })
  await joined.api('POST', '/api/fake/looking', { what: 'look' })
  await brief()
  expect(outbox()).toMatchObject([{ kind: 'text' }])
  const sent = await waitFor(() =>
    there(joined).sent.find(({ text }) => text.includes('Your brief for')),
  )
  expect(sent.buttons).toEqual([])
  expect(sent.text).toMatch(/suggestions? waits? on Home|suggestions wait on Home/)
  expect(sent.text).toContain('from The helper')
})
async function waitFor<T>(read: () => T | undefined): Promise<T> {
  for (let i = 0; i < 1000; i += 1) {
    const found = read()
    if (found) return found
    await new Promise((done) => setTimeout(done, 5))
  }
  throw new Error('It did not come')
}

test('everything is as it was after a restart', async () => {
  const joined = await ready()
  await put(joined, { look, brief: BRIEF })
  for (const title of ['One', 'Two'])
    // Nobody's: work that goes on changes a task, and then nothing is suggested about it any more.
    await joined.api('POST', '/api/tasks', { title })
  // Before the tasks that fake mode moves about by itself.
  joined.server.db.sqlite.exec("UPDATE score_tasks SET updated_at = '2099-01-01T00:00:00.000Z' WHERE title IN ('One', 'Two')") // prettier-ignore
  await joined.api('POST', '/api/fake/looking', { what: 'look' })
  await joined.api('POST', '/api/fake/looking', { what: 'brief' })
  const before = await main(joined)
  expect(before.suggestions.length).toBeGreaterThan(0)
  await stop(joined)
  const again = await start(joined.home)
  const after = await main(again)
  // Fake mode makes its own tasks anew at each start, so those changed.
  const mine = ({ suggestions }: HomeLooking) => suggestions.filter(({ source: { label } }) => ['One', 'Two'].includes(label)) // prettier-ignore
  expect(mine(before)).toHaveLength(2)
  expect({ ...after, suggestions: mine(after) }).toMatchObject({
    ...{ look: before.look, brief: before.brief, lookedAt: before.lookedAt },
    suggestions: mine(before),
    today: { day: before.today!.day, at: before.today!.at },
  })
  expect(after.usedToday).toBeGreaterThanOrEqual(before.usedToday)
  // A press through the route, and what it says is there.
  const one = mine(after).find(({ action }) => action?.do === 'task')!
  const { link: at } = await again.api<{ link: string }>('POST', `/api/home/suggestions/${one.id}`, { do: 'go', seen: one.digest }) // prettier-ignore
  // The address of the task that was made, which is there.
  const made = at.replace(/^\/b\/tasks\//, '')
  expect(await again.api<{ id: string }>('GET', `/api/tasks/${made}`)).toMatchObject({ id: made })
  expect(await code(again.request('POST', `/api/home/suggestions/${one.id}`, { do: 'go' }))).toBe('gone') // prettier-ignore
})

test('an answer goes into the chat as the person’s own words', async () => {
  const joined = await ready()
  await put(joined, { look, brief: BRIEF })
  const { db } = joined.server
  const { roomId, jobId } = (await joined.api<{ main: { roomId: string; jobId: string } }>('GET', '/api/home')).main // prettier-ignore
  const action = JSON.stringify({ do: 'answer', roomId, roomName: 'The helper', text: 'How does it stand?' }) // prettier-ignore
  db.sqlite
    .prepare(`INSERT INTO home_suggestions (id, agent_id, at, title, why, source, source_key, pieces, action, outside)
              VALUES ('sg_1', 'helper', ?, 'T', 'W', ?, 'room:' || ?, '{}', ?, 1)`)
    .run(new Date().toISOString(), JSON.stringify({ kind: 'room', label: 'x', link: null }), roomId, action) // prettier-ignore
  const { suggestions } = await main(joined)
  const digest = suggestions.find(({ id }) => id === 'sg_1')!.digest
  expect(await code(joined.request('POST', '/api/home/suggestions/sg_1', { do: 'go' }))).toBe('not_seen') // prettier-ignore
  await joined.api('POST', '/api/home/suggestions/sg_1', { do: 'go', seen: digest })
  expect(rowsOf(joined, "SELECT author_kind, job_id FROM messages WHERE parts LIKE '%How does it stand?%' AND author_kind = 'you'")).toEqual([{ author_kind: 'you', job_id: jobId }]) // prettier-ignore
  expect(rowsOf(joined, "SELECT source FROM outside_words WHERE kind = 'job' AND id = ?", jobId)).toEqual([{ source: 'strangers' }]) // prettier-ignore
})
