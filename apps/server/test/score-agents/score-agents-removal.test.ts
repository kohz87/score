import { ENGINE_CAPABILITIES, type Message } from '@score/contract'
import { expect, test } from 'vitest'
import { insertRoom } from '../../src/domain/rooms.ts'
import { McpAccessStore } from '../../src/mcp/access.ts'
import {
  create,
  createCoder,
  eventsOf,
  made,
  makeTeamRoom,
  refusal,
  scoreAgentsSuite,
  teamMembers,
  world,
} from './score-agents-helpers.ts'

scoreAgentsSuite()

const AT = '2026-12-22T00:00:00.000Z'
const accessRows = () => world.env.db.sqlite.prepare('SELECT agent_id FROM mcp_access').all()

test('removing a Score agent takes its MCP access and tells open browsers, and it has no team room place any more', async () => {
  await makeTeamRoom()
  await made()
  expect(teamMembers()).toContain('lead')
  // It had one if its engine has rooms (RT.R3-11).
  expect(teamMembers().includes('writer')).toBe(ENGINE_CAPABILITIES.score.rooms)
  const token = await world.request('POST', '/api/agents/writer/mcp/token')
  expect(token.statusCode, token.body).toBe(200)
  const access = new McpAccessStore(world.env.db)
  expect(access.agentForToken(token.json().token)).toEqual({ agentId: 'writer' })
  expect((await world.request('DELETE', '/api/score-agents/writer')).statusCode).toBe(204)
  // Its desk stops too (RT.R6-6).
  expect(world.ended).toEqual(['writer'])
  expect(accessRows()).toEqual([])
  expect(access.agentForToken(token.json().token)).toBeUndefined()
  expect(teamMembers()).toContain('lead')
  expect(teamMembers()).not.toContain('writer')
  expect(eventsOf('writer').at(-1)).toMatchObject({
    id: 'writer',
    name: 'Writer',
    engine: 'score',
    served: false,
    status: 'offline',
    lifecycle: { state: 'removed' },
  })
})

test.each([
  ['score', false],
  ['score', true],
  ['codex', false],
  ['codex', true],
] as const)(
  'a tab still open gives a removed %s agent no MCP access (renamed: %s)',
  async (kind, renamed) => {
    expect((await (kind === 'score' ? create('late') : createCoder('late'))).statusCode).toBe(201)
    if (renamed) await world.request('PATCH', '/api/agents/late', { name: 'Renamed' })
    const url = '/api/agents/late/mcp'
    expect((await world.request('PUT', url, { enabled: true })).statusCode).toBe(200)
    const path = kind === 'score' ? 'score-agents' : 'coding-agents'
    expect((await world.request('DELETE', `/api/${path}/late`)).statusCode).toBe(204)
    for (const [method, route, body] of [
      ['GET', url, undefined],
      ['PUT', url, { enabled: true }],
      ['POST', `${url}/token`, undefined],
      ['DELETE', `${url}/token`, undefined],
      ['POST', `${url}/reload`, undefined],
    ] as const)
      expect(refusal(await world.request(method, route, body)), `${method} ${route}`).toEqual([
        404,
        'not_found',
        'Couldn’t find that agent.',
      ])
    expect(accessRows()).toEqual([])
  },
)

test('old messages carry the name of a removed agent, the one the team showed last; a live one’s don’t', async () => {
  await made('writer')
  await made('editor', { name: 'Editor' })
  expect((await createCoder('coder', 'Coder')).statusCode).toBe(201)
  await world.request('PATCH', '/api/agents/editor', { name: 'Chief editor' })
  const { sqlite } = world.env.db
  const room = 'plans'
  const members = ['lead', 'writer', 'editor', 'coder']
  insertRoom(sqlite, { id: room, name: room, kind: 'room', leadAgentId: 'lead', members }, AT)
  const insert = sqlite.prepare(
    `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", refs, parts, streaming, created_at, updated_at)
     VALUES (?, ?, 'agent', ?, '[]', '[]', '[{"kind":"text","text":"Hello"}]', 0, ?, ?)`,
  )
  for (const id of ['writer', 'editor', 'coder', 'lead']) insert.run(`by-${id}`, room, id, AT, AT)
  const authors = async () => {
    const page = await world.request('GET', `/api/rooms/${room}/messages?limit=50`)
    expect(page.statusCode, page.body).toBe(200)
    return Object.fromEntries(
      (page.json().items as Message[])
        .filter((message) => message.id.startsWith('by-'))
        .map(({ author }) => (author.kind === 'agent' ? [author.agentId, author.name] : [])),
    )
  }
  expect(await authors()).toEqual({})
  for (const path of ['score-agents/writer', 'score-agents/editor', 'coding-agents/coder'])
    expect((await world.request('DELETE', `/api/${path}`)).statusCode).toBe(204)
  expect(await authors()).toEqual({ writer: 'Writer', editor: 'Chief editor', coder: 'Coder' })
})
