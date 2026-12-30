import { NewScoreAgentSchema, type Message } from '@score/contract'
import { expect, test, vi } from 'vitest'
import { readAgent } from '../../src/domain/agents.ts'
import { removeAgent } from '../../src/domain/score-agents/lifecycle.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import {
  addProvider,
  create,
  made,
  model,
  profile,
  refusal,
  scoreAgentsSuite,
  style,
  team,
  world,
} from './score-agents-helpers.ts'

scoreAgentsSuite()

const other = { providerId: 'second', model: 'small' }
const third = { providerId: 'example', model: 'example-small' }
const patch = (body: object, id = 'writer') =>
  world.request('PATCH', `/api/agents/${id}/profile`, body)
const directs = async () =>
  (await world.request('GET', '/api/rooms')).json().directs as { id: string; leadAgentId: string }[]

test('a new agent is in the team once, with its engine, and has a Direct chat', async () => {
  const { folderProblem, ...created } = NewScoreAgentSchema.parse(
    await made('writer', { name: '  Writer ', role: ' Writes ', effort: 'high' }),
  )
  expect(created).toEqual({
    id: 'writer',
    name: 'Writer',
    role: 'Writes',
    persona: { text: '', revision: 0 },
    instructions: { text: '', revision: 0 },
    model,
    effort: 'high',
    fallbacks: [],
    sandbox: 'docker',
    network: false,
    workspace: null,
    screen: false,
    desktop: false,
    webSearch: true,
  })
  expect(folderProblem).toBeNull()
  expect(await profile()).toEqual(created)
  const listed = (await team()).filter((agent) => agent.id === 'writer')
  expect(listed).toMatchObject([
    { engine: 'score', runtime: 'score', name: 'Writer', status: 'idle', served: true, style },
  ])
  expect((await directs()).filter((room) => room.leadAgentId === 'writer')).toHaveLength(1)
  const detail = (await world.request('GET', '/api/agents/writer')).json()
  expect(detail.model).toEqual({
    id: 'example-large',
    label: 'example-large',
    via: 'Example',
    fallback: null,
  })
})

test('the detail names the first fallback, a provider that is gone, the persona and what the runs do', async () => {
  addProvider('second', 'Second')
  await made()
  await patch({ fallbacks: [other, third] })
  await world.request('PUT', '/api/agents/writer/profile/persona', {
    text: `\n Kind.\n\nShort. \n${'é'.repeat(400)}\nnever shown`,
    baseRevision: 0,
  })
  const { sqlite } = world.env.db
  sqlite.exec("UPDATE model_providers SET removed_at = created_at WHERE id = 'example'")
  const detail = async () => (await world.request('GET', '/api/agents/writer')).json()
  const seen = await detail()
  expect(seen.model).toMatchObject({ via: 'Provider removed', fallback: 'small' })
  expect(seen.personality.source).toBe('profile')
  expect(seen.personality.excerpt).toBe(`Kind. Short. ${'é'.repeat(266)}…`)
  const run = sqlite.prepare(
    `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime)
     VALUES (?, 'writer', 'score', ?, ?, NULL, '2026-12-22T00:00:00.000Z', '2026-12-22T00:00:00.000Z', 'score')`,
  )
  run.run('r1', 't1', 'running')
  expect(await detail()).toMatchObject({ status: 'working', activity: 'Running a turn' })
  run.run('r2', 't2', 'waiting_for_approval')
  expect(await detail()).toMatchObject({ status: 'waiting', activity: 'Running a turn' })
  sqlite.exec("UPDATE runs SET status = 'completed' WHERE profile = 'writer'")
  expect(await detail()).toMatchObject({ status: 'idle', activity: null })
})

test('a removed agent leaves both lists; its chat, messages and name stay, and its id stays taken', async () => {
  await made()
  const room = (await directs()).find((direct) => direct.leadAgentId === 'writer')!
  const { sqlite } = world.env.db
  sqlite
    .prepare(
      `INSERT INTO messages (id, room_id, author_kind, author_agent_id, "to", refs, parts, streaming, created_at, updated_at)
       VALUES ('old', ?, 'agent', 'writer', '[]', '[]', '[{"kind":"text","text":"Hello"}]', 0, '2026-12-22T00:00:00.000Z', '2026-12-22T00:00:00.000Z')`,
    )
    .run(room.id)
  const gone = await world.request('DELETE', '/api/score-agents/writer')
  expect(gone.statusCode, gone.body).toBe(204)
  expect(world.removed).toEqual(['writer'])
  expect((await team()).map((agent) => agent.id)).not.toContain('writer')
  expect((await directs()).map((direct) => direct.leadAgentId)).not.toContain('writer')
  const page = await world.request('GET', `/api/rooms/${room.id}/messages`)
  expect(page.statusCode, page.body).toBe(200)
  const messages = page.json().items as Message[]
  expect(messages).toMatchObject([
    { id: 'old', author: { kind: 'agent', agentId: 'writer', name: 'Writer' } },
  ])
  expect(sqlite.prepare("SELECT name FROM agent_profiles WHERE id = 'writer'").get()).toEqual({
    name: 'Writer',
  })
  expect(refusal(await create('writer'))).toEqual([
    409,
    'conflict',
    'An agent with this ID already exists.',
  ])
  for (const [method, url, body] of [
    ['DELETE', '/api/score-agents/writer', undefined],
    ['GET', '/api/agents/writer/profile', undefined],
    ['PATCH', '/api/agents/writer/profile', { name: 'Again' }],
    ['PUT', '/api/agents/writer/profile/persona', { text: 'x', baseRevision: 0 }],
  ] as const)
    expect((await world.request(method, url, body)).statusCode, `${method} ${url}`).toBe(404)
})

test('a change published after the agent was removed does not bring it back', async () => {
  await made()
  await team()
  const { ingest, db } = world.env
  const submit = ingest.submit.bind(ingest)
  let removals = 0
  // The removal gets into the queue between the change and its announcement.
  vi.spyOn(ingest, 'submit').mockImplementation(async (observation) => {
    if (observation.source === 'agents' && removals++ === 0) await removeAgent({ submit }, 'writer')
    return submit(observation)
  })
  expect((await patch({ role: 'Edits' })).statusCode).toBe(200)
  vi.restoreAllMocks()
  expect(removals).toBe(1)
  expect(readAgent(db.sqlite, 'writer')).toBeNull()
})

test('an agent with a waiting or running turn is not removed', async () => {
  await made()
  const { sqlite } = world.env.db
  const busy = [409, 'agent_busy', 'This agent is working. Stop it first.']
  const remove = () => world.request('DELETE', '/api/score-agents/writer')
  const at = '2026-12-22T00:00:00.000Z'
  insertRoom(
    sqlite,
    { id: 'chat', name: 'chat', kind: 'direct', leadAgentId: 'writer', members: ['writer'] },
    at,
  )
  sqlite.exec(
    `INSERT INTO messages (id, room_id, author_kind, "to", refs, parts, streaming, created_at, updated_at) VALUES ('m', 'chat', 'you', '[]', '[]', '[]', 0, '${at}', '${at}');
     INSERT INTO message_runs (message_id, room_id, agent_id, chain_id, hop, turn_id, parent_message_id, input, agents, created_at)
     VALUES ('reply', 'chat', 'writer', 'm', 0, 't', 'm', 'x', '[]', '${at}')`,
  )
  for (const state of ['pending', 'active']) {
    sqlite.prepare('UPDATE message_runs SET state = ?').run(state)
    expect(refusal(await remove())).toEqual(busy)
  }
  sqlite.exec("UPDATE message_runs SET state = 'completed'")
  sqlite.exec(
    `INSERT INTO runs (id, profile, origin, score_turn_id, status, model, started_at, updated_at, runtime)
     VALUES ('r', 'writer', 'score', 't', 'queued', NULL, '${at}', '${at}', 'score')`,
  )
  for (const status of ['queued', 'running', 'waiting_for_approval']) {
    sqlite.prepare('UPDATE runs SET status = ?').run(status)
    expect(refusal(await remove())).toEqual(busy)
  }
  expect(world.removed).toEqual([])
  sqlite.exec("UPDATE runs SET status = 'completed'")
  expect((await remove()).statusCode).toBe(204)
})

test('an id any agent has is refused, and default', async () => {
  for (const id of ['default', 'lead'])
    expect(refusal(await create(id))).toEqual([
      409,
      'conflict',
      'An agent with this ID already exists.',
    ])
})

test('a model needs a provider of the person, and each choice is in the chain once', async () => {
  addProvider('second')
  addProvider('gone', 'Gone', true)
  const missing = [422, 'provider_missing', 'Choose one of your providers.']
  for (const providerId of ['gone', 'nobody'])
    expect(refusal(await create('writer', { model: { providerId, model: 'x' } }))).toEqual(missing)
  // A model Score has never heard of is fine, and so is a provider without a key.
  await made('writer', { model: { providerId: 'example', model: 'never heard of it' } })
  expect(refusal(await patch({ model: { providerId: 'gone', model: 'x' } }))).toEqual(missing)
  expect(refusal(await patch({ fallbacks: [other, { providerId: 'gone', model: 'x' }] }))).toEqual(
    missing,
  )
  expect((await patch({ model, fallbacks: [other, third] })).json()).toMatchObject({
    model,
    fallbacks: [other, third],
  })
  // Twice in the request, and against what is stored.
  for (const body of [{ fallbacks: [other, other] }, { fallbacks: [model] }, { model: other }])
    expect(refusal(await patch(body)).slice(0, 2), JSON.stringify(body)).toEqual([
      422,
      'bad_request',
    ])
  expect((await patch({ fallbacks: [other, third, other, third] })).statusCode).toBe(400)
  expect(await profile()).toMatchObject({ model, fallbacks: [other, third] })
})

test('effort is empty or one of the levels', async () => {
  expect(refusal(await create('writer', { effort: 'turbo' })).slice(0, 2)).toEqual([
    400,
    'bad_request',
  ])
  expect(await made()).toMatchObject({ effort: null })
  expect((await patch({ effort: 'max' })).json()).toMatchObject({ effort: 'max' })
  expect(refusal(await patch({ effort: 'turbo' })).slice(0, 2)).toEqual([400, 'bad_request'])
  expect((await patch({ effort: null })).json()).toMatchObject({ effort: null })
})

// The review of RT.R3-1, finding 1: PATCH answered 200, left the three out and never looked at the password.
test('sandbox, network and workspace are refused where they don’t belong, and never left out quietly', async () => {
  await made()
  const before = await profile()
  for (const field of [{ sandbox: 'local' }, { network: true }, { workspace: '/tmp' }]) {
    // A folder may be chosen while the agent is made (RT.U1-21), under the same rules.
    expect((await create('second', field)).statusCode).toBe('workspace' in field ? 422 : 400)
    const change = { name: 'New', ...field }
    // 403 for the password; the folder is one that no agent may have.
    expect((await patch({ ...change, password: 'wrong' })).statusCode).toBeGreaterThanOrEqual(400)
    expect((await patch(change)).statusCode).toBe('workspace' in field ? 422 : 400)
    const text = { text: 'x', baseRevision: 0, ...field }
    expect(
      (await world.request('PUT', '/api/agents/writer/profile/persona', text)).statusCode,
    ).toBe(400)
  }
  expect(await profile()).toEqual(before)
})

test('name and role are trimmed, one line, and change the display only', async () => {
  await made()
  const half = 'a\ud83d'
  for (const body of [{ name: '  ' }, { name: 'a\nb' }, { role: 'a\u2028b' }, { name: half }])
    expect(refusal(await patch(body)).slice(0, 2)).toEqual([400, 'bad_request'])
  for (const field of [{ name: half }, { role: half }, { model: { ...model, model: half } }])
    expect(refusal(await create('second', field)).slice(0, 2)).toEqual([400, 'bad_request'])
  for (const body of [{ role: half }, { model: { ...model, model: 'a\0b' } }])
    expect(refusal(await patch(body)).slice(0, 2)).toEqual([400, 'bad_request'])
  expect((await patch({ name: ' Editor ', role: ' Edits ' })).json()).toMatchObject({
    id: 'writer',
    name: 'Editor',
    role: 'Edits',
  })
  const shown = async () => (await team()).find((agent) => agent.id === 'writer')
  expect(await shown()).toMatchObject({ name: 'Editor', role: 'Edits' })
  // The older rename route shows its own name; the newest one wins, and the profile says what the team shows.
  await world.request('PATCH', '/api/agents/writer', { name: 'Third' })
  expect([(await shown())?.name, (await profile())['name']]).toEqual(['Third', 'Third'])
  await patch({ name: 'Fourth' })
  expect([(await shown())?.name, (await profile())['name']]).toEqual(['Fourth', 'Fourth'])
})

test('the style route keeps the style of a Score agent, also against a list read before it', async () => {
  await made()
  await team()
  expect(
    (await world.request('PATCH', '/api/agents/writer/style', { shape: 'gem' })).statusCode,
  ).toBe(200)
  expect(
    world.env.db.sqlite.prepare("SELECT shape FROM agent_styles WHERE agent_id = 'writer'").get(),
  ).toEqual({ shape: 'gem' })
  await patch({ role: 'Edits' })
  expect((await team()).find((agent) => agent.id === 'writer')?.style).toEqual({
    ...style,
    shape: 'gem',
  })
})

test('agents of the other engines have no profile here, and Hermes is not asked', async () => {
  const coder = await world.request('POST', '/api/coding-agents', {
    id: 'coder',
    name: 'Coder',
    runtime: 'codex',
    style,
    workspace: world.workspace,
    permission: 'read-only',
    acknowledgeReads: true,
  })
  expect(coder.statusCode, coder.body).toBe(201)
  await team()
  world.hermesCalls.length = 0
  for (const [id, engine] of [
    ['lead', 'Hermes'],
    ['coder', 'Codex'],
  ] as const) {
    const answer = [409, 'unsupported', `${engine} agents don’t have this: it’s a Score feature.`]
    const url = `/api/agents/${id}/profile`
    expect(refusal(await world.request('GET', url))).toEqual(answer)
    expect(refusal(await patch({ name: 'x' }, id))).toEqual(answer)
    expect(
      refusal(await world.request('PUT', `${url}/instructions`, { text: 'x', baseRevision: 0 })),
    ).toEqual(answer)
    expect((await world.request('DELETE', `/api/score-agents/${id}`)).statusCode).toBe(404)
  }
  expect(world.hermesCalls).toEqual([])
  expect((await world.request('GET', '/api/agents/nobody/profile')).statusCode).toBe(404)
  expect((await team()).map((agent) => agent.id)).toEqual(expect.arrayContaining(['lead', 'coder']))
})

test('a repeated create with the same key makes one agent, and every write needs the paired browser', async () => {
  const first = await create('writer', {}, 'key-1')
  const again = await create('writer', {}, 'key-1')
  expect([first.statusCode, again.statusCode]).toEqual([201, 201])
  expect(again.json()).toEqual(first.json())
  expect((await team()).filter((agent) => agent.id === 'writer')).toHaveLength(1)
  for (const [method, url] of [
    ['POST', '/api/score-agents'],
    ['DELETE', '/api/score-agents/writer'],
    ['PATCH', '/api/agents/writer/profile'],
    ['PUT', '/api/agents/writer/profile/persona'],
  ] as const) {
    const headers = { 'x-score-client': 'web' }
    const response = await world.app.inject({ method, url, headers, payload: {} })
    expect(response.statusCode, `${method} ${url}`).toBe(401)
  }
})
