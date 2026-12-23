import { EngineChangedSchema, EngineChangePreviewSchema } from '@score/contract'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { insertRoom, storeMessage } from '../../src/domain/rooms.ts'
import { engineOf } from '../../src/engines/engine-of.ts'
import { insertRow } from '../db-helpers.ts'
import { scoreCan } from '../engines/score-can.ts'
import {
  create,
  createCoder,
  eventsOf,
  made,
  makeTeamRoom,
  model,
  PASSWORD,
  profile,
  put,
  refusal,
  scoreAgentsSuite,
  style,
  team,
  teamMembers,
  world,
} from './score-agents-helpers.ts'
import { skillFiles } from '../skills/skills-helpers.ts'

// RT.R3-13: the two routes, on a whole server.

scoreAgentsSuite()
let back: () => void
beforeEach(() => void (back = scoreCan(true)))
afterEach(() => back())

const toScore = (id: string, over: object = {}, key?: string) =>
  world.request(
    'PUT',
    `/api/agents/${id}/engine`,
    { engine: 'score', model, confirm: true, ...over },
    key,
  )
const NO_DIGEST = '0'.repeat(64)
/** As the dialog does it: read what Codex would get, then change with that text's digest. */
const toCodex = async (id: string, over: object = {}, key?: string) => {
  const seen = EngineChangePreviewSchema.safeParse((await preview(id, 'codex')).json()).data
  const instructionsDigest = seen?.instructions?.digest ?? NO_DIGEST
  return world.request(
    'PUT',
    `/api/agents/${id}/engine`,
    { engine: 'codex', confirm: true, password: PASSWORD, instructionsDigest, ...over },
    key,
  )
}
const preview = (id: string, to: string) =>
  world.request('GET', `/api/agents/${id}/engine?to=${to}`)
const engine = (id: string) => engineOf(world.env.db.sqlite, id)
const coderRow = async (id: string) =>
  (
    (await world.request('GET', '/api/coding-agents')).json().items as Record<string, unknown>[]
  ).find((agent) => agent['id'] === id)
const changed = (response: { statusCode: number; body: string; json: () => unknown }) => {
  expect(response.statusCode, response.body).toBe(200)
  return EngineChangedSchema.parse(response.json())
}

test('Codex to Score and back: one agent in every list, its values carried, its look and access level kept', async () => {
  await makeTeamRoom()
  expect((await createCoder('coder', 'Coder')).statusCode).toBe(201)
  world.env.db.sqlite.exec(
    "UPDATE coding_agents SET instructions = 'Keep it short.', permission = 'workspace-write'",
  )
  expect(EngineChangePreviewSchema.parse((await preview('coder', 'score')).json())).toEqual({
    ...{ from: 'codex', to: 'score', blockers: [], instructions: null, access: null },
  })
  expect(changed(await toScore('coder'))).toEqual({ engine: 'score', reset: [], taken: [] })
  expect(engine('coder')).toBe('score')
  expect(await profile('coder')).toMatchObject({
    ...{ name: 'Coder', workspace: world.workspace, sandbox: 'docker', network: false, model },
    persona: { text: '' },
    instructions: { text: 'Keep it short.' },
  })
  expect(await coderRow('coder')).toBeUndefined()
  const listed = () => team().then((all) => all.filter((agent) => agent.id === 'coder'))
  expect(await listed()).toMatchObject([{ engine: 'score', runtime: 'score', style }])
  expect(eventsOf('coder').at(-1)).toMatchObject({ engine: 'score', runtime: 'score' })
  expect(teamMembers()).toContain('coder')

  const seen = EngineChangePreviewSchema.parse((await preview('coder', 'codex')).json())
  expect(seen.instructions).toMatchObject({ text: 'Keep it short.', bytes: 14, limit: 8000 })
  // The level it had there is said before, not only after.
  expect(seen.access).toBe('workspace-write')
  expect(changed(await toCodex('coder'))).toEqual({ engine: 'codex', reset: [], taken: [] })
  expect(await coderRow('coder')).toMatchObject({
    ...{ permission: 'workspace-write', instructions: 'Keep it short.', style },
  })
  expect(await listed()).toMatchObject([{ engine: 'codex', runtime: 'codex', style }])
})

test('a Score agent that was moved to Codex and removed there leaves no tick for a skill behind', async () => {
  await made('writer')
  await world.request('PUT', '/api/skills/notes', { files: skillFiles('notes') })
  await world.request('POST', '/api/agents/writer/skills', { name: 'notes' })
  const ticks = () => world.env.db.sqlite.prepare('SELECT agent_id FROM score_skill_agents').all()
  changed(await toCodex('writer'))
  expect(ticks()).toEqual([{ agent_id: 'writer' }])
  const removed = await world.request('DELETE', '/api/coding-agents/writer')
  expect(removed.statusCode, removed.body).toBeLessThan(300)
  expect(ticks()).toEqual([])
})

test('the newer value counts, and the answer says from which side', async () => {
  await made('writer', { role: 'Writes' })
  await put('persona', 'You are kind.', 0)
  await put('instructions', 'Write notes.', 0)
  // The first time on Codex: a folder is made and it starts at the lowest access level.
  expect(changed(await toCodex('writer'))).toEqual({
    engine: 'codex',
    reset: ['access'],
    taken: [],
  })
  expect(await coderRow('writer')).toMatchObject({
    ...{ permission: 'read-only', role: 'Writes', instructions: 'You are kind.\n\nWrite notes.' },
    workspace: join(world.workspace, 'agents', 'writer'),
  })
  // Nothing was changed there: the two texts stay two, and it still has no folder of its own.
  const same = changed(await toScore('writer'))
  expect(same.taken).toEqual([{ field: 'workspace', from: 'score' }])
  expect(await profile()).toMatchObject({
    ...{ workspace: null, persona: { text: 'You are kind.', revision: 1 } },
    instructions: { text: 'Write notes.', revision: 1 },
  })
  await world.request('PATCH', '/api/agents/writer/profile', { role: 'Edits' })
  expect(changed(await toCodex('writer')).taken).toEqual([
    { field: 'role', from: 'score' },
    { field: 'workspace', from: 'codex' },
  ])
  const { instructionsEtag } = (await coderRow('writer')) as { instructionsEtag: string }
  const patched = await world.request('PATCH', '/api/coding-agents/writer', {
    ...{ instructions: 'Be brief.', instructionsEtag },
  })
  expect(patched.statusCode, patched.body).toBe(200)
  expect(changed(await toScore('writer')).taken).toEqual([
    { field: 'workspace', from: 'score' },
    { field: 'instructions', from: 'codex' },
  ])
  expect(await profile()).toMatchObject({
    role: 'Edits',
    persona: { text: '', revision: 2 },
    instructions: { text: 'Be brief.', revision: 2 },
  })
})

test('what let it do more goes back to its strict start, and does not come back', async () => {
  await made('writer')
  const wide = { sandbox: 'local', network: true, screen: true, password: PASSWORD }
  expect((await world.request('PATCH', '/api/agents/writer/profile', wide)).statusCode).toBe(200)
  const strict = changed(await toCodex('writer'))
  expect(strict.reset).toEqual(['network', 'sandbox', 'access'])
  // In a field of its own: a page from before the screens reads `reset` word by word (R6-8).
  expect(strict.screenOff).toBe(true)
  // Its desk was stopped with it (RT.R6-6).
  expect(world.ended).toEqual(['writer'])
  const again = changed(await toScore('writer'))
  expect(again.reset).toEqual([])
  expect(again).not.toHaveProperty('screenOff')
  expect(await profile()).toMatchObject({ sandbox: 'docker', network: false, screen: false })
})

test('every refusal changes nothing', async () => {
  await made('writer')
  expect((await createCoder('coder')).statusCode).toBe(201)
  const unchanged = async (answer: ReturnType<typeof toCodex>, expected: unknown[]) => {
    expect(refusal(await answer)).toEqual(expected)
    expect([engine('writer'), engine('coder')]).toEqual(['score', 'codex'])
  }
  // Reading the team stores the Hermes agents.
  expect((await team()).map((agent) => agent.id)).toContain('lead')
  const HERMES = [422, 'unsupported_agent', 'Look at what would be copied first.']
  await unchanged(toScore('lead'), HERMES)
  await unchanged(preview('lead', 'codex'), HERMES)
  await unchanged(toScore('nobody'), [404, 'not_found', 'Couldn’t find that agent.'])
  await unchanged(toScore('writer'), [409, 'conflict', 'This agent already runs on Score.'])
  await unchanged(toScore('coder', { model: undefined }), [
    ...[422, 'model_missing', 'Choose a model for this agent.'],
  ])
  await unchanged(toScore('coder', { model: { ...model, providerId: 'gone' } }), [
    ...[422, 'provider_missing', 'Choose one of your providers.'],
  ])
  expect((await toCodex('writer', { password: undefined })).statusCode).toBe(403)
  expect((await toCodex('writer', { password: 'a wrong one' })).statusCode).toBe(403)
  expect((await toCodex('writer', { confirm: false })).statusCode).toBe(400)
  await put('instructions', 'é'.repeat(4001), 0)
  const long = await toCodex('writer')
  expect(refusal(long).slice(0, 2)).toEqual([422, 'instructions_too_long'])
  expect(long.json().error.details).toEqual({ bytes: 8002, limit: 8000 })
  expect([engine('writer'), engine('coder')]).toEqual(['score', 'codex'])
})

test('a folder that is no longer allowed is refused with its sentence', async () => {
  await made('writer')
  const folder = join(world.workspace, 'notes')
  mkdirSync(folder)
  const set = await world.request('PATCH', '/api/agents/writer/profile', { workspace: folder })
  expect(set.statusCode, set.body).toBe(200)
  rmSync(folder, { recursive: true })
  expect(refusal(await toCodex('writer'))).toEqual([
    ...[422, 'workspace_unavailable', 'That folder doesn’t exist on this machine.'],
  ])
  expect(engine('writer')).toBe('score')
})

test('work in the way: busy, or the list of what the new engine can’t do', async () => {
  await made('writer')
  const { db } = world.env
  const at = '2026-12-22T00:00:00.000Z'
  insertRow(db.sqlite, 'runs', {
    ...{ id: 'r', profile: 'writer', origin: 'score', status: 'running', runtime: 'score' },
    ...{ started_at: at, updated_at: at },
  })
  expect(refusal(await toCodex('writer'))).toEqual([
    ...[409, 'agent_busy', 'This agent is working. Try again when it is done.'],
  ])
  db.tx((sqlite) =>
    insertRoom(
      sqlite,
      {
        id: 'notes',
        name: 'Release notes',
        kind: 'room',
        leadAgentId: 'writer',
        members: ['writer'],
      },
      at,
    ),
  )
  const blocked = await toCodex('writer')
  expect(refusal(blocked)).toEqual([
    409,
    'engine_change_blocked',
    'This agent still has work that the new engine can’t do.',
  ])
  expect(blocked.json().error.details.blockers).toEqual([
    { kind: 'run', id: 'r', label: 'Work outside a chat', target: null },
    { kind: 'lead', id: 'notes', label: 'Release notes', target: 'room' },
  ])
})

test('Codex gets the text the person saw, or nothing', async () => {
  await made('writer')
  await put('persona', 'You are kind.', 0)
  const seen = EngineChangePreviewSchema.parse((await preview('writer', 'codex')).json())
  expect(seen.access).toBe('read-only')
  await put('persona', 'You are blunt.', 1)
  const { digest } = seen.instructions!
  expect(refusal(await toCodex('writer', { instructionsDigest: digest })).slice(0, 2)).toEqual([
    409,
    'instructions_changed',
  ])
  expect((await toCodex('writer', { instructionsDigest: undefined })).statusCode).toBe(400)
  expect(engine('writer')).toBe('score')
  changed(await toCodex('writer'))
  expect(await coderRow('writer')).toMatchObject({ instructions: 'You are blunt.' })
})

test('sent twice with one key it is made once; with another body the key is refused', async () => {
  expect((await createCoder('coder')).statusCode).toBe(201)
  const first = await toScore('coder', {}, 'one-key')
  const second = await toScore('coder', {}, 'one-key')
  expect([second.statusCode, second.body]).toEqual([200, first.body])
  expect((await toCodex('coder', {}, 'one-key')).statusCode).toBe(409)
  expect(engine('coder')).toBe('score')
})

test.each(['score', 'codex'] as const)(
  'an agent that has been on both and is removed on %s stays removed',
  async (last) => {
    expect((await createCoder('coder')).statusCode).toBe(201)
    changed(await toScore('coder'))
    if (last === 'codex') changed(await toCodex('coder'))
    const path = last === 'score' ? 'score-agents' : 'coding-agents'
    expect((await world.request('DELETE', `/api/${path}/coder`)).statusCode).toBe(204)
    expect((await team()).map((agent) => agent.id)).not.toContain('coder')
    expect(await coderRow('coder')).toBeUndefined()
    expect(refusal(await preview('coder', last === 'score' ? 'codex' : 'score'))[0]).toBe(404)
    expect(() => world.port.engines.engineFor('coder')).toThrow('was removed')
    const live = (table: string) =>
      world.env.db.sqlite.prepare(`SELECT id FROM ${table} WHERE removed_at IS NULL`).all()
    expect([live('agent_profiles'), live('coding_agents')]).toEqual([[], []])
    expect((await create('coder')).statusCode).toBe(409)
  },
)

test.each(['score', 'codex'] as const)(
  'one that was moved from Hermes and is removed on %s is noted, so that no list of Hermes brings it back',
  async (last) => {
    expect((await createCoder('coder', 'Coder')).statusCode).toBe(201)
    if (last === 'score') changed(await toScore('coder'))
    const { sqlite } = world.env.db
    insertRow(sqlite, 'hermes_copies', {
      ...{ id: 'copy', agent_id: 'coder', to_engine: last, moved_at: new Date().toISOString() },
      sources: '[]',
      taken: JSON.stringify({ notes: [], skills: [], jobs: [], tasks: [] }),
    })
    const path = last === 'score' ? 'score-agents' : 'coding-agents'
    expect((await world.request('DELETE', `/api/${path}/coder`)).statusCode).toBe(204)
    expect(sqlite.prepare('SELECT agent_id, name FROM hermes_left').all()).toEqual([
      { agent_id: 'coder', name: 'Coder' },
    ])
    expect(() => world.port.engines.engineFor('coder')).toThrow('was removed')
  },
)

test('a rewind behind the change is refused; hiding in Score only still works', async () => {
  expect((await createCoder('coder')).statusCode).toBe(201)
  const { db } = world.env
  const at = new Date().toISOString()
  db.tx((sqlite) => {
    insertRoom(
      sqlite,
      { id: 'chat', name: 'chat', kind: 'direct', leadAgentId: 'coder', members: ['coder'] },
      at,
    )
    const say = (id: string, author: { kind: 'you' } | { kind: 'agent'; agentId: string }) =>
      storeMessage(
        sqlite,
        {
          ...{ id, roomId: 'chat', author, to: [], refs: [], streaming: false, createdAt: at },
          parts: [{ kind: 'text', text: 'Hello' }],
        },
        at,
      )
    say('asked', { kind: 'you' })
    insertRow(sqlite, 'runs', {
      ...{ id: 'r', profile: 'coder', origin: 'score', status: 'completed', runtime: 'codex' },
      ...{ started_at: at, updated_at: at },
    })
    insertRow(sqlite, 'message_runs', {
      ...{ message_id: 'reply', run_id: 'r', room_id: 'chat', agent_id: 'coder', hop: 0 },
      ...{ chain_id: 'asked', turn_id: 't', parent_message_id: 'asked', input: 'Hello' },
      ...{ agents: '[]', state: 'completed', created_at: at },
    })
    say('reply', { kind: 'agent', agentId: 'coder' })
  })
  changed(await toScore('coder'))
  const url = '/api/rooms/chat/messages/asked/rewind'
  expect(refusal(await world.request('POST', url, { mode: 'delete' }))).toEqual([
    ...[409, 'conflict', 'This part of the chat was written on another engine.'],
  ])
  expect((await world.request('GET', `${url}-plan`)).json()).toMatchObject({
    agents: [{ agentId: 'coder', cannot: 'no_session' }],
  })
  const hidden = await world.request('POST', url, { mode: 'delete', scoreOnly: true })
  expect(hidden.statusCode, hidden.body).toBe(200)
})

// RT.R7-1: the contract knows `hermes`, but only RT.R7-4 can take an agent back there.
test('no agent can be sent to Hermes, and nothing of it changes', async () => {
  await create('writer')
  const before = await profile('writer')
  for (const response of [
    await preview('writer', 'hermes'),
    await world.request('PUT', '/api/agents/writer/engine', { engine: 'hermes', confirm: true }),
  ])
    expect(refusal(response).slice(0, 2)).toEqual([422, 'unsupported_agent'])
  expect(engine('writer')).toBe('score')
  expect(await profile('writer')).toEqual(before)
})

// U14-b: both answers hold the agent's whole text, and the profile its folder.
test('the profile and the preview of an engine change are read by a paired browser only', async () => {
  await made()
  for (const url of ['/api/agents/writer/profile', '/api/agents/writer/engine?to=codex']) {
    const denied = await world.app.inject({ method: 'GET', url })
    expect([denied.statusCode, denied.json().error.code], url).toEqual([401, 'not_paired'])
    expect((await world.request('GET', url)).statusCode, url).toBe(200)
  }
})
