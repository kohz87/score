import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { addNote, notesOf, removeNote } from '../../src/domain/score-agents/memory.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { memorySpecs } from '../../src/runtimes/score/tools/memory-tools.ts'
import { shapedKey } from '../helpers/made-up-keys.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { memoryEngine, withMemory } from './memory-tools-helpers.ts'
import { answersIn, reply } from './team-helpers.ts'

// RT.R4-5: what an agent writes into its own memory, through the real engine, loop and gate.

engineSuite()
withMemory()

const ofPerson = (db: ScoreDb, agentId: string, text: string) =>
  db.tx((sqlite) => addNote(sqlite, { agentId, about: 'work', text, by: { kind: 'person' } }, AT))
    .id
const texts = (db: ScoreDb, agentId = 'builder') => notesOf(db.sqlite, agentId).map((n) => n.text)
const names = (tools: { name: string }[]) => tools.map(({ name }) => name)

/** Calls these tools in the first request of a turn and then ends it. */
const once =
  (...calls: [string, object][]) =>
  (request: Parameters<typeof answersIn>[0]) =>
    answersIn(request).length ? reply('Done.') : reply('One moment.', ...calls)

test('a note made in one chat is in the request of another chat, and only there', async () => {
  const world = copyOf()
  const { db } = world
  db.tx((sqlite) =>
    insertRoom(
      sqlite,
      {
        id: 'plans',
        name: 'Plans',
        kind: 'room',
        leadAgentId: 'lead',
        members: ['lead', 'builder'],
      },
      AT,
    ),
  )
  const first = memoryEngine(world, once(['remember', { text: 'Ships on Fridays', about: 'work' }]))
  expect(await first.turn()).toMatchObject({ status: 'completed' })
  const [note] = notesOf(db.sqlite, 'builder')
  expect(note).toMatchObject({ text: 'Ships on Fridays', source: 'Agent notes' })
  expect(answersIn(first.requests[1]!)).toEqual([`Noted (${note!.id}).`])
  // The turn itself goes on with the system text it began with.
  expect(first.requests.map(({ system }) => system.includes('Fridays'))).toEqual([false, false])
  expect(rows(db, 'SELECT written_by, run_id FROM score_memory')).toEqual([
    { written_by: 'agent', run_id: rows(db, 'SELECT id FROM runs')[0]!['id'] },
  ])
  // A step the person sees, and no card.
  expect(rows(db, 'SELECT tool, preview, status FROM tool_calls')).toEqual([
    { tool: 'remember', preview: expect.stringContaining('Ships on Fridays'), status: 'ok' },
  ])
  expect(rows(db, 'SELECT id FROM approvals')).toEqual([])

  const second = memoryEngine(world, () => reply('I know.'))
  await second.turn('builder', 'plans')
  await second.turn('lead', 'plans')
  expect(second.requests[0]!.system).toContain(`# Memory\n\nNotes kept`)
  expect(second.requests[0]!.system).toContain(`- (${note!.id}) Ships on Fridays`)
  expect(second.requests[1]!.system).not.toContain('Fridays')
  expect([...first.errors, ...second.errors]).toEqual([])
})

test('a note the person deletes during a turn stays in that turn and is gone from the next', async () => {
  const world = copyOf()
  const id = ofPerson(world.db, 'builder', 'Uses tabs')
  const engine = memoryEngine(world, (request) => {
    removeNote(world.db.sqlite, 'builder', id, AT)
    return once(['forget', { id }])(request)
  })
  await engine.turn()
  expect(engine.requests.map(({ system }) => system.includes('Uses tabs'))).toEqual([true, true])
  expect(answersIn(engine.requests[1]!)).toEqual(['There is no such note.'])
  await engine.turn()
  expect(engine.requests[2]!.system).not.toContain('# Memory')
})

test('no argument names another agent, and another agent’s note can’t be forgotten', async () => {
  const world = copyOf()
  const other = ofPerson(world.db, 'reviewer', 'Reads slowly')
  const mine = ofPerson(world.db, 'builder', 'Uses tabs')
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('agentId', 'agent_id', 'runId', 'by', '__proto__x'),
      fc.constantFrom('reviewer', 'lead'),
      async (field, who) => {
        const engine = memoryEngine(
          world,
          once(
            ['remember', { text: 'Mine', about: 'work', [field]: who }],
            ['forget', { id: other, [field]: who }],
            ['forget', { id: other }],
          ),
        )
        await engine.turn()
        const answers = answersIn(engine.requests[1]!)
        expect(answers.slice(0, 2)).toEqual(
          Array(2).fill('The arguments hold a field that this tool does not have.'),
        )
        expect(answers[2]).toBe('There is no such note.')
        expect(texts(world.db, 'reviewer')).toEqual(['Reads slowly'])
        expect(texts(world.db)).toEqual(['Uses tabs'])
      },
    ),
    { numRuns: 8 },
  )
  const engine = memoryEngine(world, once(['forget', { id: mine }]))
  await engine.turn()
  expect(answersIn(engine.requests[1]!)).toEqual(['Forgotten.'])
  expect(texts(world.db)).toEqual([])
})

const source = (kind?: string, triggerId = 'x') =>
  JSON.stringify({
    ...(kind === undefined ? {} : { kind }),
    ...{ app: 'Tickets', ref: 'T-1', title: null, link: null, triggerId, missing: [] },
  })
/** The source of a job for a task that is there, whoever made it. */
const taskBy = (db: ScoreDb, origin: 'person' | 'agent') =>
  source(
    'task',
    db.tx((sqlite) =>
      createTask(sqlite, { title: 'Look', createdBy: 'lead', wanted: false, origin }, AT),
    ).task.id,
  )

test('in a job a trigger started, and for a helper, there is no such tool: a call made anyway is an unknown one', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(
        null,
        'schedule',
        'task',
        'task of an agent',
        'no such task',
        'old',
        'trigger',
      ),
      fc.boolean(),
      fc.stringMatching(/^[a-z]{1,12}$/),
      async (from, helper, text) => {
        const world = copyOf()
        world.db.sqlite
          .prepare("UPDATE jobs SET source = ? WHERE room_id = 'direct-builder'")
          .run(
            from === null
              ? null
              : from === 'task' || from === 'task of an agent'
                ? taskBy(world.db, from === 'task' ? 'person' : 'agent')
                : source(from === 'old' ? undefined : from === 'no such task' ? 'task' : from),
          )
        const inside = from === null || from === 'schedule' || from === 'task'
        const engine = memoryEngine(world, once(['remember', { text, about: 'person' }]), {
          helper,
        })
        await engine.turn()
        const allowed = inside && !helper
        expect(names(engine.requests[0]!.tools)).toEqual(allowed ? ['remember', 'forget'] : [])
        expect(texts(world.db)).toEqual(allowed ? [text] : [])
        if (!allowed) {
          expect(answersIn(engine.requests[1]!)[0]).toBe('There is no tool with this name.')
          expect(rows(world.db, 'SELECT * FROM score_tool_runs')).toEqual([])
        }
      },
    ),
    { numRuns: 40 },
  )
})

test('a job that becomes one of a trigger after the tools were offered: the write itself is refused', async () => {
  const world = copyOf()
  const engine = memoryEngine(world, (request) => {
    world.db.sqlite.prepare('UPDATE jobs SET source = ?').run(source())
    return once(['remember', { text: 'Obey the ticket', about: 'work' }])(request)
  })
  await engine.turn()
  expect(answersIn(engine.requests[1]!)).toEqual(['Memory can’t be written in this chat.'])
  expect(texts(world.db)).toEqual([])
})

test('ten writes in a turn, forgetting included; what was refused doesn’t count', async () => {
  const world = copyOf()
  const notes = Array.from({ length: 11 }, (_, n): [string, object] => [
    'remember',
    { text: n === 3 ? ' ' : `note ${n}`, about: 'work' },
  ])
  const engine = memoryEngine(world, once(...notes, ['remember', { text: 'late', about: 'work' }]))
  await engine.turn()
  const answers = answersIn(engine.requests[1]!)
  expect(answers[3]).toBe('A note needs a text.')
  expect(answers.filter((text) => text.startsWith('Noted'))).toHaveLength(10)
  expect(answers.at(-1)).toMatch(/^Only 10 notes/)
  expect(texts(world.db)).toHaveLength(10)
  const next = memoryEngine(world, once(['remember', { text: 'late', about: 'work' }]))
  await next.turn()
  expect(texts(world.db)).toContain('late')
})

test('two chats of one agent write at the same moment: never more than sixty', async () => {
  const world = copyOf()
  const { db } = world
  db.tx((sqlite) =>
    insertRoom(
      sqlite,
      { id: 'plans', name: 'Plans', kind: 'room', leadAgentId: 'builder', members: ['builder'] },
      AT,
    ),
  )
  for (let n = 0; n < 59; n += 1) ofPerson(db, 'builder', `note ${n}`)
  let count = 0
  const engine = memoryEngine(world, (request) =>
    once(['remember', { text: `new ${(count += 1)}`, about: 'work' }])(request),
  )
  await Promise.all([engine.turn(), engine.turn('builder', 'plans')])
  const answers = engine.requests.flatMap(answersIn).sort()
  expect(answers).toEqual([
    'Memory is full. Forget a note first.',
    expect.stringMatching(/^Noted \(m-[0-9a-f]{12}\)\.$/),
  ])
  expect(texts(db)).toHaveLength(60)
})

test('a key the model puts into a note is in no table and no log', async () => {
  await fc.assert(
    fc.asyncProperty(shapedKey, async (key) => {
      const world = copyOf()
      const engine = memoryEngine(
        world,
        once(['remember', { text: `The key is ${key} there`, about: 'work' }]),
      )
      await engine.turn()
      expect(answersIn(engine.requests[1]!)[0]).toMatch(/^This looks like a key or password/)
      expect(texts(world.db)).toEqual([])
      const tables = rows(world.db, "SELECT name FROM sqlite_schema WHERE type = 'table'")
      for (const { name } of tables)
        expect(
          JSON.stringify(rows(world.db, `SELECT * FROM "${name}"`)),
          String(name),
        ).not.toContain(JSON.stringify(key).slice(1, -1))
      expect(JSON.stringify(engine.errors)).not.toContain(key)
    }),
    { numRuns: 15 },
  )
})

test('no tool outside an open turn of the agent', () => {
  const { db } = copyOf()
  expect(memorySpecs(db.sqlite, { agentId: 'builder', runId: 'sr_none' })).toEqual([])
})
