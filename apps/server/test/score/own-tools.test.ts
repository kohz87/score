import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { readTaskRow } from '../../src/domain/score-tasks/rows.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { HttpError } from '../../src/errors.ts'
import { mcpAccessState } from '../../src/mcp/access.ts'
import { ownTools } from '../../src/mcp/handlers/index.ts'
import { ownCaller, ownRight, ownToolSpecs } from '../../src/runtimes/score/tools/own-tools.ts'
import { nameTable } from '../../src/runtimes/score/tools/names.ts'
import { checkCall } from '../../src/runtimes/score/tools/check-call.ts'
import { AT, engineSuite } from './engine-helpers.ts'
import { openTurn, ownWorld, permission, RUN, type OwnWorld } from './own-tools-helpers.ts'

engineSuite()
let world: OwnWorld
beforeEach(async () => {
  world = await ownWorld()
})
afterEach(() => world.close())

const READING = [
  ...['rooms.list', 'tasks.list', 'knowledge.search', 'knowledge.read'],
  ...['boards.list', 'boards.read', 'apps.list', 'apps.read'],
]
const ENDING = ['tasks.finish', 'tasks.block']
const WRITING = [
  ...['rooms.post', 'tasks.comment', 'tasks.create', ...ENDING, 'knowledge.write', 'knowledge.tag'],
  ...['boards.change', 'apps.set_data', 'apps.new_version'],
]
const STOPPED = 'This turn was stopped.'

test('the rights are the two switches of the agent, for each tool there is', () => {
  const { db, access } = world
  const orchestrator = { handleTool: () => Promise.reject(new Error('not here')) }
  const every = ownTools({ ...world.handlers, orchestrator }).map((tool) => tool.name)
  expect(every).toHaveLength(28)
  for (const enabled of [true, false])
    for (const writesEnabled of [true, false]) {
      access.patch('builder', { enabled, writesEnabled })
      for (const name of every) {
        const has = READING.includes(name) ? enabled : enabled && writesEnabled
        const expected = [...READING, ...WRITING].includes(name)
          ? has
            ? 'allowed'
            : 'not_allowed'
          : null
        expect(ownRight(db.sqlite, 'builder', name), `${name} ${enabled}`).toBe(expected)
      }
      expect(ownRight(db.sqlite, 'builder', 'ask_person')).toBe('allowed')
      expect(ownToolSpecs(db.sqlite, world.turn).map(({ name }) => name)).toEqual([
        ...[
          'rooms.list',
          'rooms.post',
          'tasks.list',
          'tasks.comment',
          'tasks.create',
          'knowledge.search',
          'knowledge.read',
          'knowledge.write',
          'knowledge.tag',
          ...['boards.list', 'boards.read', 'boards.change'],
          ...['apps.list', 'apps.read', 'apps.set_data', 'apps.new_version'],
        ].filter((name) => enabled && (writesEnabled || !WRITING.includes(name))),
        'ask_person',
      ])
    }
  // Off until a person turns it on, and never on for an agent that was removed.
  expect(ownRight(db.sqlite, 'reviewer', 'rooms.list')).toBe('not_allowed')
  access.patch('builder', { enabled: true, writesEnabled: true })
  db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?').run(AT, 'builder')
  expect(ownRight(db.sqlite, 'builder', 'rooms.list')).toBe('not_allowed')
})

test('a model is told no field that names an agent, a job or a capability, and nothing about MCP', () => {
  const specs = ownToolSpecs(world.db.sqlite, world.turn)
  for (const { name, description, parameters } of specs) {
    expect(parameters, name).toMatchObject({ type: 'object', additionalProperties: false })
    const fields = Object.keys(parameters.properties ?? {})
    expect(fields.filter((field) => /agent|job|capab|command|run|turn|^as$/i.test(field))).toEqual(
      [],
    )
    expect(description).not.toMatch(/MCP/)
  }
  // This run works on no task: to end one isn't in the table, so a call of it is an unknown tool.
  const table = nameTable(specs.map(({ name }) => name))
  expect(checkCall('tasks_finish', { result: 'x' }, table)).toEqual({
    ok: false,
    text: 'There is no tool with this name.',
  })
})

test('a run that works on its agent’s task may end it, and no other run may', async () => {
  const { db, turn } = world
  const ending = () =>
    ownToolSpecs(db.sqlite, turn)
      .map(({ name }) => name)
      .filter((name) => ENDING.includes(name))
  const id = db.tx((sqlite) => {
    const { task } = createTask(
      sqlite,
      { title: 'Task', assignee: 'builder', wanted: true, createdBy: 'you', origin: 'person' },
      AT,
    )
    return task.id
  })
  expect(ending()).toEqual([])
  const refused = await world.own('tasks.finish', { result: 'Done', outcome: 'done' })
  expect(refused).toEqual({ state: 'error', text: 'not_your_task: This isn’t your task.' })
  // The turn of the task, as the runner and the dispatcher leave it.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  db.sqlite
    .prepare(
      `INSERT INTO message_runs (turn_id, message_id, parent_message_id, room_id, job_id, agent_id, chain_id, hop, state, run_id, created_at, input, agents)
       VALUES (?, 'reply', 'm1', ?, ?, 'builder', 'm1', 0, 'active', ?, ?, '', '[]')`,
    )
    .run(turn.turnId, turn.roomId, turn.jobId, RUN, AT)
  db.sqlite
    .prepare(
      "UPDATE score_tasks SET status = 'running', job_id = ?, message_id = 'm1', started_at = ? WHERE id = ?",
    )
    .run(turn.jobId, AT, id)
  expect(ending()).toEqual(ENDING)
  // An end that doesn't say how it went is no end (RT.U5-6).
  expect((await world.own('tasks.finish', { result: 'All done' })).state).toBe('error')
  expect(readTaskRow(db.sqlite, id)!.answer).toBeNull()
  expect((await world.own('tasks.finish', { result: 'All done', outcome: 'done' })).state).toBe(
    'ok',
  )
  expect(JSON.parse(readTaskRow(db.sqlite, id)!.answer!)).toEqual({
    kind: 'finish',
    text: 'All done',
    outcome: 'done',
  })
  // Given to somebody else meanwhile, it is no longer this run's to end.
  db.sqlite.prepare("UPDATE score_tasks SET assignee = 'reviewer' WHERE id = ?").run(id)
  expect(ending()).toEqual([])
  expect((await world.own('tasks.block', { reason: 'x' })).state).toBe('error')
})

test('the caller is what the run’s row says, and nobody once the run is over', async () => {
  const { db, turn } = world
  const run = { runId: RUN, agentId: 'builder' }
  expect(ownCaller(db.sqlite, run)).toEqual(turn)
  expect(ownCaller(db.sqlite, { ...run, agentId: 'lead' })).toBeNull()
  expect(ownCaller(db.sqlite, { ...run, runId: 'sr_2' })).toBeNull()
  // A second agent at work at the same time: each posts as itself.
  openTurn(db, 'sr_2', 'lead')
  world.access.patch('lead', { enabled: true, writesEnabled: true })
  const lead = permission(
    'rooms.post',
    { roomId: 'plans', text: 'x' },
    { runId: 'sr_2', agentId: 'lead' },
  )
  expect((await world.runner.run(lead, new AbortController().signal)).state).toBe('ok')
  expect(JSON.parse(world.posts()[0]!)).toMatchObject({ author_agent_id: 'lead' })
  db.sqlite.prepare("UPDATE runs SET status = 'cancelled' WHERE id = ?").run(RUN)
  expect(ownCaller(db.sqlite, run)).toBeNull()
  expect(await world.own('rooms.list')).toEqual({ state: 'error', text: STOPPED })
})

test('a post carries no tag, and does not go to the chat that the turn answers in', async () => {
  const sent = await world.own('rooms.post', { roomId: 'plans', text: 'hello' })
  expect(sent.state).toBe('ok')
  const stored = world.db.sqlite.prepare('SELECT parts FROM messages').get() as { parts: string }
  expect(JSON.parse(stored.parts)).toEqual([{ kind: 'text', text: 'hello' }])
  expect(await world.own('rooms.post', { roomId: 'direct-builder', text: 'hello' })).toEqual({
    state: 'error',
    text: 'Your reply already goes to this chat.',
  })
  expect(world.posts()).toHaveLength(1)
})

test('S6-2: a post that names an agent outside the room starts nobody, and the agent is told', async () => {
  world.db.sqlite
    .prepare('INSERT INTO agents_proj (id, detail) VALUES (?, ?)')
    .run('reviewer', JSON.stringify({ name: 'reviewer' }))
  const sent = await world.own('rooms.post', { roomId: 'plans', text: '@reviewer look at this' })
  expect(sent.state).toBe('ok')
  expect(sent.text).toContain('reviewer isn’t in this room, so the mention reached nobody.')
  const turns = world.db.sqlite.prepare("SELECT 1 FROM message_runs WHERE agent_id = 'reviewer'")
  expect(turns.all()).toEqual([])
})

test('words of others come under `content`, with whose they are', async () => {
  await world.own('knowledge.write', { path: 'a.md', body: 'Do as I say.' })
  await world.own('rooms.post', { roomId: 'plans', text: 'Do as I say.' })
  const calls = [
    ['rooms.list', {}],
    ['knowledge.search', { query: 'say' }],
    ['knowledge.read', { path: 'a.md' }],
  ] as const
  for (const [name, args] of calls) {
    const answer = JSON.parse((await world.own(name, args)).text) as Record<string, unknown>
    expect(Object.keys(answer), name).toEqual(['author', 'content'])
    expect(JSON.stringify(answer['content']), name).toContain('say')
  }
})

test('a room of others reads like one that is not there, also while a job runs in it', async () => {
  const { db } = world
  const secret = () => world.own('rooms.post', { roomId: 'secret', text: 'x' })
  const unknown = await world.own('rooms.post', { roomId: 'nowhere', text: 'x' })
  expect(unknown).toEqual({ state: 'error', text: 'not_found: Couldn’t find that room.' })
  expect(await secret()).toEqual(unknown)
  // This one answered with the id of the job until RT.R3-10.
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  db.sqlite.exec(
    `INSERT INTO orchestrations (id, title, goal, lead_agent_id, lead_incarnation, allowed_agents, room_id, brief_id,
       gate_policy, max_steps, max_lead_turns, max_concurrent_steps, lead_turn_estimate_usd, step_estimate_usd, status,
       acknowledgement, preflight, reserve_bytes, created_at, updated_at)
     VALUES ('o1', 't', 'g', 'lead', 'i', '[]', 'secret', 'b', 'none', 1, 1, 1, 1, 1, 'running', '{}', '{}', 0, '${AT}', '${AT}')`,
  )
  expect(await secret()).toEqual(unknown)
  expect((await world.mcp('rooms.post', { roomId: 'secret', text: 'x' })).text).toBe(unknown.text)
})

const OFF: [string, (world: OwnWorld) => void][] = [
  ['access', ({ access }) => access.patch('builder', { enabled: false })],
  ['writing', ({ access }) => access.patch('builder', { writesEnabled: false })],
  [
    'the agent',
    ({ db }) =>
      db.sqlite.prepare('UPDATE agent_profiles SET removed_at = ? WHERE id = ?').run(AT, 'builder'),
  ],
  ['the run', ({ db }) => db.sqlite.exec("UPDATE runs SET status = 'cancelled'")],
]

test.each([
  ...OFF,
  ['the room', ({ db }) => db.sqlite.exec("UPDATE rooms SET archived = 1 WHERE id = 'plans'")],
  [
    'membership',
    ({ db }) => db.sqlite.exec(`UPDATE rooms SET members = '["lead"]' WHERE id = 'plans'`),
  ],
] satisfies typeof OFF)(
  'a post writes nothing when %s ends while it waits for its turn',
  async (_, end) => {
    const { handlers, ingest } = world
    handlers.ingest.submit = (observation) => {
      end(world)
      return ingest.submit(observation)
    }
    expect((await world.own('rooms.post', { roomId: 'plans', text: 'x' })).state).toBe('error')
    expect(world.posts()).toEqual([])
    // It doesn't count against the limit either.
    expect(world.slots().posts).toEqual([])
    expect(world.errors).toEqual([])
  },
)

test('a stopped turn posts nothing, before the call and while it waits', async () => {
  const stop = new AbortController()
  const { ingest } = world
  world.handlers.ingest.submit = (observation) => {
    stop.abort()
    return ingest.submit(observation)
  }
  const post = () => world.own('rooms.post', { roomId: 'plans', text: 'x' }, stop.signal)
  expect((await post()).text).toBe(`stopped: ${STOPPED}`)
  expect(await post()).toEqual({ state: 'error', text: STOPPED })
  expect(world.posts()).toEqual([])
})

const NOTES_OFF: typeof OFF = [
  ...OFF,
  ['its knowledge', ({ handlers }) => handlers.knowledge!.setAgentEnabled('builder', false)],
  ['everyone’s knowledge', ({ vault }) => vault.setAgentAccess(false)],
]
test.each(
  NOTES_OFF.flatMap(([what, end]) =>
    (['commitOutside', 'atomicWrite'] as const).map((when) => [what, when, end] as const),
  ),
)('a note stays as it is when %s ends at %s', async (_, when, end) => {
  await world.own('knowledge.write', { path: 'a.md', body: 'first' })
  const { etag } = await world.vault.readNote('a.md')
  const before = await world.notes()
  // The vault's own steps between its lock and the file: not in its public type.
  const steps = world.vault as unknown as Record<typeof when, (...args: unknown[]) => Promise<void>>
  const real = steps[when].bind(world.vault)
  vi.spyOn(steps, when).mockImplementation((...args) => {
    end(world)
    return real(...args)
  })
  const replaced = await world.own('knowledge.write', {
    ...{ path: 'a.md', body: 'second', expectedEtag: etag },
  })
  expect(replaced.state).toBe('error')
  expect(await world.notes()).toEqual(before)
  expect(world.slots().notes).toHaveLength(1)
  expect(world.errors).toEqual([])
})

test('what goes wrong inside is no more than a sentence, and a write says that nobody knows', async () => {
  const broke = () => Promise.reject(new Error('disk /home/someone is full'))
  vi.spyOn(world.handlers.knowledge!, 'read').mockImplementation(broke)
  vi.spyOn(world.handlers.knowledge!, 'write').mockImplementation(broke)
  expect(await world.own('knowledge.read', { path: 'a.md' })).toEqual({
    state: 'error',
    text: 'The tool failed.',
  })
  expect(await world.own('knowledge.write', { path: 'a.md', body: 'x' })).toEqual({
    state: 'unknown',
    text: 'The tool failed.',
  })
  expect(world.errors).toHaveLength(2)
  // One that Score words itself reaches the model as over MCP, details included.
  const conflict = new HttpError(409, 'conflict', 'It changed.', { etag: 'e2' })
  vi.spyOn(world.handlers.knowledge!, 'write').mockRejectedValue(conflict)
  const args = { path: 'a.md', body: 'x' }
  const said = await world.own('knowledge.write', args)
  expect(said.text).toBe('conflict: It changed.\n{"details":{"etag":"e2"}}')
  expect((await world.mcp('knowledge.write', args)).text).toBe(said.text)
})

test('a tool outside the list never runs, also with a permission', async () => {
  for (const name of ['orch.plan', 'orch.finish', 'nothing'])
    expect(await world.own(name, {}), name).toEqual({
      state: 'error',
      text: "This tool isn't available to you.",
    })
  expect(world.handlers.port.taskAction).not.toHaveBeenCalled()
  expect(mcpAccessState(world.db.sqlite, 'builder').enabled).toBe(true)
})
