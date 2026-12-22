import { AgentDetailSchema, MemoryPageSchema, type MemoryItem } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { memorySection, removeAllNotes } from '../../src/domain/score-agents/memory.ts'
import {
  addProvider,
  eventsOf,
  made,
  refusal,
  scoreAgentsSuite,
  world,
} from './score-agents-helpers.ts'

// RT.R4-5: the memory routes with a Score and a Hermes agent side by side.

scoreAgentsSuite()

const url = (id: string, rest = '') => `/api/agents/${id}/memory${rest}`
const add = (id: string, text: string, key?: string) =>
  world.request('POST', url(id), { text }, key)
const page = async (id: string, rest = '') => {
  const response = await world.request('GET', url(id, rest))
  expect(response.statusCode, response.body).toBe(200)
  return MemoryPageSchema.parse(response.json())
}
const detail = async (id: string) =>
  AgentDetailSchema.parse((await world.request('GET', `/api/agents/${id}`)).json())
/** Every table that holds the text, in any column. */
function tablesWith(text: string): string[] {
  const { sqlite } = world.env.db
  const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
  return (tables as { name: string }[])
    .map(({ name }) => name)
    .filter((name) =>
      JSON.stringify(sqlite.prepare(`SELECT * FROM "${name}"`).all()).includes(text),
    )
}

test('a Score agent’s notes are Score’s own; a Hermes agent’s stay with Hermes', async () => {
  await made()
  world.hermesCalls.length = 0
  const response = await add('writer', ' Ships on\nFridays ')
  expect(response.statusCode, response.body).toBe(200)
  const note = response.json() as MemoryItem
  expect(note).toMatchObject({ text: 'Ships on\nFridays', source: 'Agent notes' })
  expect(await page('writer')).toEqual({ items: [note], nextCursor: null })
  expect((await detail('writer')).memory).toEqual([note])
  expect((await add('writer', 'Ships on\nFridays')).json()).toEqual(note)
  expect(world.hermesCalls.filter((name) => /memory/i.test(name))).toEqual([])
  expect(memorySection(world.env.db.sqlite, 'writer')).toMatch(/\) Ships on Fridays$/)

  const before = (await page('lead')).items.length
  expect((await add('lead', 'Only for the lead')).statusCode).toBe(200)
  expect((await page('lead')).items).toHaveLength(before + 1)
  expect(world.hermesCalls).toContain('addMemory')
  expect(memorySection(world.env.db.sqlite, 'lead')).toBe('')
  // The id of another agent’s note.
  expect(refusal(await world.request('DELETE', url('lead', `/${note.id}`)))[0]).toBe(404)
  expect((await page('writer')).items).toEqual([note])
})

test('newest first, twenty a page, and searched', async () => {
  await made()
  for (let n = 0; n < 45; n += 1) expect((await add('writer', `Note ${n}`)).statusCode).toBe(200)
  const first = await page('writer')
  expect(first.items.map(({ text }) => text).slice(0, 2)).toEqual(['Note 44', 'Note 43'])
  expect([first.items.length, first.nextCursor]).toEqual([20, '20'])
  const last = await page('writer', '?cursor=40')
  expect([last.items.length, last.nextCursor]).toEqual([5, null])
  expect((await page('writer', '?q=NOTE%204')).items).toHaveLength(6)
  expect((await detail('writer')).memory).toHaveLength(20)
})

test('each write needs the paired browser, and a repeated one is done once', async () => {
  await made()
  for (const [method, path, payload] of [
    ['POST', url('writer'), { text: 'x' }],
    ['DELETE', url('writer', '/m-000000000000'), undefined],
  ] as const) {
    const response = await world.app.inject({
      ...{ method, url: path, headers: { 'x-score-client': 'web' } },
      ...(payload ? { payload } : {}),
    })
    expect([401, 403]).toContain(response.statusCode)
  }
  const first = await add('writer', '  Kept\u0007 once ', 'key-1')
  const { id } = first.json() as MemoryItem
  const again = await add('writer', '  Kept\u0007 once ', 'key-1')
  expect([again.statusCode, again.json()]).toEqual([200, first.json()])
  expect((await add('writer', 'Something else', 'key-1')).statusCode).toBe(409)
  const remove = () => world.request('DELETE', url('writer', `/${id}`), undefined, 'key-2')
  expect([(await remove()).json(), (await remove()).json()]).toEqual([{ id }, { id }])
  expect(refusal(await world.request('DELETE', url('writer', `/${id}`)))).toEqual([
    ...[404, 'not_found', 'Couldn’t find that memory entry.'],
  ])
  // A late repeat of the first request answers as it did and writes nothing.
  expect((await add('writer', '  Kept\u0007 once ', 'key-1')).json()).toEqual(first.json())
  expect((await page('writer')).items).toEqual([])
})

test('a deleted note’s text is in no table, the stored answer of its request included', async () => {
  await made()
  const text = 'The person moves house in May'
  const { id } = (await add('writer', text, 'key-1')).json() as MemoryItem
  await world.request('GET', '/api/agents')
  expect(tablesWith(text).sort()).toEqual(['agents_proj', 'score_memory'])
  expect(
    (await world.request('DELETE', url('writer', `/${id}`), undefined, 'key-2')).statusCode,
  ).toBe(200)
  expect(tablesWith(text)).toEqual([])
})

test('a key is refused in plain words and stored nowhere', async () => {
  await made()
  const key = `sk-${'aB3dE5gH7jK9'.repeat(4)}`
  const response = await add('writer', `Use ${key} there`, 'key-1')
  expect(refusal(response)).toEqual([
    ...[400, 'bad_request'],
    'This looks like a key or password. Score doesn’t keep those in memory.',
  ])
  expect(tablesWith(key)).toEqual([])
})

test('a removed Score agent has no memory page, and no write brings it back', async () => {
  await made()
  await add('writer', 'Ships on Fridays')
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  for (const [method, rest, payload] of [
    ['GET', '', undefined],
    ['POST', '', { text: 'x' }],
    ['DELETE', '/m-000000000000', undefined],
  ] as const)
    expect(refusal(await world.request(method, url('writer', rest), payload))).toEqual([
      ...[404, 'not_found', 'Couldn’t find that agent.'],
    ])
  expect(
    world.env.db.sqlite.prepare("SELECT 1 FROM agents_proj WHERE id = 'writer'").all(),
  ).toEqual([])
  // Called by lifecycle.ts from RT.R4-9 on.
  removeAllNotes(world.env.db.sqlite, 'writer')
  expect(tablesWith('Ships on Fridays')).toEqual([])
})

test('Hermes being down doesn’t stand in the way of a Score agent’s note', async () => {
  await made()
  vi.spyOn(world.fake, 'listAgentDetails').mockRejectedValue(new Error('Hermes is down'))
  expect((await add('writer', 'Uses tabs')).statusCode).toBe(200)
})

// Fixed bug: the event after a write was made from the agent's own list alone, so open browsers saw the first name again and
// a paused agent as idle.
test.each(['writer', 'lead'])(
  'the event after a write keeps the given name and the pause (%s)',
  async (id) => {
    if (id === 'writer') await made()
    addProvider('other')
    await world.request('GET', '/api/agents')
    const renamed = await world.request('PATCH', `/api/agents/${id}`, { name: 'Chief' })
    expect(renamed.statusCode, renamed.body).toBe(200)
    world.env.db.sqlite
      .prepare('INSERT INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
      .run(id, '2026-12-23T00:00:00.000Z')
    const seen = eventsOf(id).length
    expect((await add(id, 'Uses tabs')).statusCode).toBe(200)
    const events = eventsOf(id).slice(seen)
    expect(events.length).toBeGreaterThan(0)
    for (const event of events) expect(event).toMatchObject({ name: 'Chief', status: 'paused' })
  },
)
