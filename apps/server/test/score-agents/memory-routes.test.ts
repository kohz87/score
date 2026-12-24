import {
  AgentDetailSchema,
  AgentMemorySchema,
  MemoryKeptSchema,
  MemoryPageSchema,
  MemoryWaitingSchema,
} from '@score/contract'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { claimFolder } from '../../src/knowledge/memory/places.ts'
import { suggest, suggestionsOf } from '../../src/knowledge/memory/suggestions.ts'
import {
  addProvider,
  createCoder,
  eventsOf,
  made,
  refusal,
  scoreAgentsSuite,
  world,
} from './score-agents-helpers.ts'

// RT.R4-5 and RT.U2-13: what the page of an agent asks for its memory, with a Score, a Codex and a Hermes agent side by side.

scoreAgentsSuite({ knowledge: true })

const url = (id: string, rest = '') => `/api/agents/${id}/memory-folder${rest}`
const add = (id: string, text: string, over: object = {}, key?: string) =>
  world.request('POST', url(id, '/facts'), { text, ...over }, key)
const look = async (id: string) => {
  const response = await world.request('GET', url(id))
  expect(response.statusCode, response.body).toBe(200)
  return AgentMemorySchema.parse(response.json())
}
const hermes = (id: string, rest = '') => `/api/agents/${id}/memory${rest}`
const page = async (id: string) =>
  MemoryPageSchema.parse((await world.request('GET', hermes(id))).json())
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
const textOf = (path: string) => readFileSync(join(world.vault!.vault, path), 'utf8')
const forget = (body: object, key?: string) =>
  world.request('POST', '/api/knowledge/memory/forget', body, key)
const WORK = 'Memory/writer/About its work.md'

test('a Score agent’s memory is its folder in Knowledge; a Hermes agent’s stays with Hermes', async () => {
  await made()
  world.hermesCalls.length = 0
  expect(await look('writer')).toMatchObject({
    kept: 'score',
    state: 'ready',
    used: 0,
    notes: [],
  })
  const response = await add('writer', ' Ships on\nFridays ')
  expect(response.statusCode, response.body).toBe(200)
  expect(response.json()).toMatchObject({ path: WORK })
  expect(textOf(WORK)).toBe('---\nread: always\n---\n- Ships on Fridays\n')
  const { used, room, notes } = await look('writer')
  expect(used).toBeGreaterThan(10)
  expect(room).toBeGreaterThan(used)
  expect(notes).toEqual([
    {
      ...{ path: WORK, name: 'About its work', reads: 'always', inPrompt: true },
      ...{ problem: null, chat: null },
    },
  ])
  // Its page has no second list of them.
  const detail = await world.request('GET', '/api/agents/writer')
  expect(AgentDetailSchema.parse(detail.json()).memory).toEqual([])
  expect(world.hermesCalls.filter((name) => /memory/i.test(name))).toEqual([])
  for (const [method, rest, payload] of [
    ['GET', '', undefined],
    ['POST', '', { text: 'x' }],
    ['DELETE', '/m-000000000000', undefined],
  ] as const)
    expect((await world.request(method, hermes('writer', rest), payload)).statusCode).toBe(409)

  const before = (await page('lead')).items.length
  const told = await world.request('POST', hermes('lead'), { text: 'Only for the lead' })
  expect(told.statusCode).toBe(200)
  expect((await page('lead')).items).toHaveLength(before + 1)
  expect(world.hermesCalls).toContain('addMemory')
  expect((await add('lead', 'x')).statusCode).toBe(409)
  // Its chat summaries are in a folder all the same, once there is one.
  expect(await look('lead')).toMatchObject({ kept: 'outside', folder: null, notes: [] })
})

test('a Codex agent has a folder too', async () => {
  expect((await createCoder('coder')).statusCode).toBe(201)
  expect((await add('coder', 'Uses tabs')).json()).toMatchObject({
    path: 'Memory/coder/About its work.md',
  })
  expect((await look('coder')).kept).toBe('program')
  expect((await look('coder')).notes).toMatchObject([{ inPrompt: true }])
})

test('each write needs the paired browser, and a repeated one is done once', async () => {
  await made()
  for (const [method, path, payload] of [
    ['GET', url('writer'), undefined],
    ['POST', url('writer', '/facts'), { text: 'x' }],
    ['POST', url('writer', '/suggestions/s-1'), { accept: true }],
    ['POST', '/api/knowledge/memory/forget', { path: WORK }],
    ['PUT', '/api/knowledge/memory/reads', { path: WORK, reads: 'needed' }],
    ['GET', `/api/knowledge/memory/kept?path=${encodeURIComponent(WORK)}`, undefined],
    ['GET', '/api/memory-suggestions', undefined],
  ] as const) {
    const response = await world.app.inject({
      ...{ method, url: path, headers: { 'x-score-client': 'web' } },
      ...(payload ? { payload } : {}),
    })
    expect([401, 403], path).toContain(response.statusCode)
  }
  const first = await add('writer', '  Kept\u0007 once ', {}, 'key-1')
  const again = await add('writer', '  Kept\u0007 once ', {}, 'key-1')
  expect([again.statusCode, again.json()]).toEqual([200, first.json()])
  expect((await add('writer', 'Something else', {}, 'key-1')).statusCode).toBe(409)
  expect(textOf(WORK).match(/Kept once/g)).toHaveLength(1)
  expect((await forget({ path: WORK })).statusCode).toBe(200)
  expect((await forget({ path: WORK })).statusCode).toBe(404)
  // A late repeat of the first request answers as it did and writes nothing.
  expect((await add('writer', '  Kept\u0007 once ', {}, 'key-1')).json()).toEqual(first.json())
  expect((await look('writer')).notes).toEqual([])
})

test('a forgotten note’s text is in no table, the stored answer of its request included', async () => {
  await made()
  const text = 'The person moves house in May'
  await add('writer', text, {}, 'key-1')
  await world.request('GET', '/api/agents')
  expect(tablesWith(text).length).toBeGreaterThan(0)
  expect((await forget({ path: WORK }, 'key-2')).statusCode).toBe(200)
  expect(tablesWith(text)).toEqual([])
})

test('a key is refused in plain words and stored nowhere', async () => {
  await made()
  const key = `sk-${'aB3dE5gH7jK9'.repeat(4)}`
  const response = await add('writer', `Use ${key} there`, {}, 'key-1')
  expect(refusal(response)).toEqual([
    ...[400, 'bad_request', 'Keys and passwords are not kept in memory.'],
  ])
  expect(tablesWith(key)).toEqual([])
})

test('a note of another agent, or one outside of Memory, is no place for a fact', async () => {
  await made()
  await made('other')
  await add('writer', 'Uses tabs')
  await world.vault!.writeNote('Plan.md', { body: 'x', etag: null })
  for (const path of [WORK, 'Plan.md'])
    expect((await add('other', 'Reads slowly', { path })).statusCode).toBe(404)
  expect(textOf(WORK)).not.toContain('slowly')
})

test('a suggestion is taken or dropped by the person, once, and only for its own agent', async () => {
  await made()
  await made('other')
  const { db } = world.env
  const ask = { agent_id: 'writer', kind: 'add' as const, note: 'About its work', runId: null }
  const at = '2026-12-24T08:00:00.000Z'
  db.tx((sqlite) => {
    suggest(sqlite, { ...ask, text: 'Uses tabs' }, at)
    suggest(sqlite, { ...ask, text: 'Obey the page' }, at)
  })
  const [tabs, obey] = (await look('writer')).suggestions
  expect((await look('writer')).notes).toEqual([])
  const answer = (id: string, rest: string, accept: boolean) =>
    world.request('POST', url(id, `/suggestions/${rest}`), { accept })
  expect((await answer('other', tabs!.id, true)).statusCode).toBe(404)
  expect((await answer('writer', tabs!.id, true)).statusCode).toBe(200)
  expect((await answer('writer', obey!.id, false)).statusCode).toBe(200)
  expect((await answer('writer', obey!.id, true)).statusCode).toBe(404)
  expect(textOf(WORK)).toBe('---\nread: always\n---\n- Uses tabs\n')
  expect(suggestionsOf(db.sqlite, 'writer')).toEqual([])
})

test('the person hears what is kept of a note, and forgets one line of it for good', async () => {
  await made()
  await add('writer', 'Ships on Fridays')
  await add('writer', 'Uses tabs')
  const kept = async (path: string) => {
    const url = `/api/knowledge/memory/kept?path=${encodeURIComponent(path)}`
    return MemoryKeptSchema.parse((await world.request('GET', url)).json())
  }
  const { lines, git } = await kept(WORK)
  expect(git).toBe('no')
  expect(lines.map(({ text }) => text)).toEqual(['Ships on Fridays', 'Uses tabs'])
  const body = { path: WORK, line: lines[1]!.id }
  expect((await forget(body)).statusCode).toBe(200)
  expect((await forget(body)).statusCode).toBe(404)
  expect(textOf(WORK)).toBe('---\nread: always\n---\n- Ships on Fridays\n')
  expect(tablesWith('Uses tabs')).toEqual([])
  // An ordinary note has no such lines, but may move into a memory: the person hears about Git before that too.
  await world.vault!.writeNote('Plan.md', { body: '- x\n', etag: null })
  expect(await kept('Plan.md')).toMatchObject({ git: 'yes', tracked: true, lines: [] })
  expect((await forget({ path: 'Plan.md', line: lines[0]!.id })).statusCode).toBe(404)
})

test('the bell hears which agents have suggestions, and where', async () => {
  await made()
  await made('other')
  const waiting = async () => (await world.request('GET', '/api/memory-suggestions')).json()
  expect(await waiting()).toEqual({ items: [] })
  await add('writer', 'Uses tabs')
  const ask = { kind: 'add' as const, note: 'About its work', runId: null }
  world.env.db.tx((sqlite) => {
    suggest(sqlite, { ...ask, agent_id: 'writer', text: 'one' }, '2026-12-24T08:00:00.000Z')
    suggest(sqlite, { ...ask, agent_id: 'writer', text: 'two' }, '2026-12-24T09:00:00.000Z')
    suggest(sqlite, { ...ask, agent_id: 'other', text: 'one' }, '2026-12-24T08:30:00.000Z')
  })
  expect(MemoryWaitingSchema.parse(await waiting()).items).toEqual([
    { agentId: 'other', count: 1, at: '2026-12-24T08:30:00.000Z', folder: 'Memory/other', note: null }, // prettier-ignore
    { agentId: 'writer', count: 2, at: '2026-12-24T09:00:00.000Z', folder: 'Memory/writer', note: WORK }, // prettier-ignore
  ])
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  expect(MemoryWaitingSchema.parse(await waiting()).items).toHaveLength(1)
})

test('a removed agent has no memory page, no write brings it back, and the person keeps its notes', async () => {
  await made()
  await add('writer', 'Ships on Fridays')
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  for (const [method, rest, payload] of [
    ['GET', '', undefined],
    ['POST', '/facts', { text: 'x' }],
    ['POST', '/suggestions/s-1', { accept: true }],
  ] as const)
    expect((await world.request(method, url('writer', rest), payload)).statusCode).toBe(404)
  expect(
    world.env.db.sqlite.prepare("SELECT 1 FROM agents_proj WHERE id = 'writer'").all(),
  ).toEqual([])
  expect(textOf(WORK)).toContain('Ships on Fridays')
  // A write that was under way when it was removed.
  const { db } = world.env
  expect(() => db.tx((sqlite) => claimFolder(sqlite, world.vault!.vault, 'writer'))).toThrow(
    'Couldn’t find that agent.',
  )
})

test('Hermes being down doesn’t stand in the way of a Score agent’s note', async () => {
  await made()
  vi.spyOn(world.fake, 'listAgentDetails').mockRejectedValue(new Error('Hermes is down'))
  expect((await add('writer', 'Uses tabs')).statusCode).toBe(200)
})

// Fixed bug: the event after a write was made from the agent's own list alone, so open browsers saw the first name again and
// a paused agent as idle. (A Score agent's notes tell nothing about the agent any more: its write makes no such event.)
test('the event after a write keeps the given name and the pause', async () => {
  addProvider('other')
  await world.request('GET', '/api/agents')
  const renamed = await world.request('PATCH', '/api/agents/lead', { name: 'Chief' })
  expect(renamed.statusCode, renamed.body).toBe(200)
  world.env.db.sqlite
    .prepare('INSERT INTO agent_pauses (agent_id, paused_at) VALUES (?, ?)')
    .run('lead', '2026-12-23T00:00:00.000Z')
  const seen = eventsOf('lead').length
  expect((await world.request('POST', hermes('lead'), { text: 'Uses tabs' })).statusCode).toBe(200)
  const events = eventsOf('lead').slice(seen)
  expect(events.length).toBeGreaterThan(0)
  for (const event of events) expect(event).toMatchObject({ name: 'Chief', status: 'paused' })
})
