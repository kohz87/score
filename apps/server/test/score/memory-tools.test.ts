import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { insertRoom } from '../../src/domain/rooms.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import { memorySpecs } from '../../src/runtimes/score/tools/memory-tools.ts'
import { shapedKey } from '../helpers/made-up-keys.ts'
import { hashOfFact } from '../../src/knowledge/memory/lines.ts'
import { ABOUT } from '../../src/knowledge/memory/places.ts'
import { AT, copyOf, engineSuite, rows } from './engine-helpers.ts'
import { factsIn, memoryEngine, vaultOf, withMemory } from './memory-tools-helpers.ts'
import { answersIn, reply } from './team-helpers.ts'

// RT.R4-5: what an agent writes into its own memory, through the real engine, loop and gate.

engineSuite()
withMemory()

type World = { db: ScoreDb; ingest: Ingest }
const WORK = ABOUT.work
const ofPerson = async (world: World, agentId: string, text: string) =>
  (await vaultOf(world)).remember({ agentId, text, note: WORK, author: 'you' })
const names = (tools: { name: string }[]) => tools.map(({ name }) => name)

interface Lock {
  serial(work: () => Promise<void>): Promise<void>
}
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
  expect(await factsIn(world)).toEqual(['Ships on Fridays'])
  expect(answersIn(first.requests[1]!)).toEqual([`Noted in “${WORK}”.`])
  // The turn itself goes on with the system text it began with.
  expect(first.requests.map(({ system }) => system.includes('Fridays'))).toEqual([false, false])
  expect(rows(db, 'SELECT author, run_id FROM memory_versions')).toEqual([
    { author: 'agent:builder', run_id: rows(db, 'SELECT id FROM runs')[0]!['id'] },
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
  expect(second.requests[0]!.system).toContain(`Note “${WORK}”:\n> - Ships on Fridays`)
  expect(second.requests[1]!.system).not.toContain('Fridays')
  expect([...first.errors, ...second.errors]).toEqual([])
})

test('a note the person deletes during a turn stays in that turn and is gone from the next', async () => {
  const world = copyOf()
  await ofPerson(world, 'builder', 'Uses tabs')
  const vault = await vaultOf(world)
  const script = once(['forget', { note: WORK, text: '- Uses tabs' }])
  const engine = memoryEngine(world, script)
  const gone = vault.forgetFact(`Memory/builder/${WORK}.md`, hashOfFact('Uses tabs'))
  // The turn read its notes before the person's forgetting was through.
  const [turn] = await Promise.all([engine.turn(), gone])
  expect(turn).toMatchObject({ status: 'completed' })
  expect(new Set(engine.requests.map(({ system }) => system.includes('Uses tabs'))).size).toBe(1)
  expect(answersIn(engine.requests[1]!)[0]).toMatch(/^There is no such line/)
  await engine.turn()
  expect(engine.requests[2]!.system).not.toContain('# Memory')
})

test('no argument names another agent, and another agent’s note can’t be forgotten', async () => {
  const world = copyOf()
  await ofPerson(world, 'reviewer', 'Reads slowly')
  await ofPerson(world, 'builder', 'Uses tabs')
  const other = { note: WORK, text: 'Reads slowly' }
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('agentId', 'agent_id', 'runId', 'by', '__proto__x'),
      fc.constantFrom('reviewer', 'lead'),
      async (field, who) => {
        const engine = memoryEngine(
          world,
          once(
            ['remember', { text: 'Mine', about: 'work', [field]: who }],
            ['forget', { ...other, [field]: who }],
            ['forget', other],
            ['forget', { ...other, note: `../${who}/${WORK}` }],
            ['recall', { note: `../${who}/${WORK}` }],
          ),
        )
        await engine.turn()
        const answers = answersIn(engine.requests[1]!)
        expect(answers.slice(0, 2)).toEqual(
          Array(2).fill('The arguments hold a field that this tool does not have.'),
        )
        expect(answers.slice(2)).toEqual([
          ...Array(2).fill('There is no such line in that note.'),
          'You have no such note, and none that says this.',
        ])
        expect(await factsIn(world, 'reviewer')).toEqual(['Reads slowly'])
        expect(await factsIn(world)).toEqual(['Uses tabs'])
      },
    ),
    { numRuns: 8 },
  )
  // A person wrote this one: the note loses it, and its history says who took it out.
  const engine = memoryEngine(
    world,
    once(['forget', { note: 'about its work', text: 'Uses tabs' }]),
  )
  await engine.turn()
  expect(answersIn(engine.requests[1]!)).toEqual([expect.stringMatching(/^Taken out of the note/)])
  expect(await factsIn(world)).toEqual([])
  const history = await (await vaultOf(world)).history(`Memory/builder/${WORK}.md`)
  expect(history[0]).toMatchObject({
    ...{ author: { agentId: 'builder' }, message: 'Took out “Uses tabs”' },
  })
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
        expect(names(engine.requests[0]!.tools)).toEqual(
          allowed ? ['remember', 'forget', 'recall'] : helper ? [] : ['recall'],
        )
        expect(await factsIn(world)).toEqual(allowed ? [text] : [])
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
  expect(await factsIn(world)).toEqual([])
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
  expect(answers.at(-1)).toMatch(/^Only 10 facts/)
  expect(await factsIn(world)).toHaveLength(10)
  const next = memoryEngine(world, once(['remember', { text: 'late', about: 'work' }]))
  await next.turn()
  expect(await factsIn(world)).toContain('late')
})

test('two chats of one agent write at the same moment: never more than fits, and both facts whole', async () => {
  const world = copyOf()
  const { db } = world
  db.tx((sqlite) =>
    insertRoom(
      sqlite,
      { id: 'plans', name: 'Plans', kind: 'room', leadAgentId: 'builder', members: ['builder'] },
      AT,
    ),
  )
  for (let n = 0; n < 4; n += 1) await ofPerson(world, 'builder', `${n} ${'x'.repeat(1990)}`)
  let count = 0
  const engine = memoryEngine(world, (request) =>
    once(['remember', { text: `new ${(count += 1)} ${'y'.repeat(600)}`, about: 'work' }])(request),
  )
  await Promise.all([engine.turn(), engine.turn('builder', 'plans')])
  const answers = engine.requests.flatMap(answersIn).sort()
  expect(answers).toEqual([`Noted in “${WORK}”.`, expect.stringMatching(/^This doesn’t fit/)])
  expect(await factsIn(world)).toHaveLength(5)
})

test('an agent’s own note: only its name is in the prompt, and `recall` reads it', async () => {
  const world = copyOf()
  const note = 'Release steps'
  const first = memoryEngine(
    world,
    once(['remember', { text: 'Tag, then push', about: 'work', note }]),
  )
  await first.turn()
  const second = memoryEngine(world, once(['recall', { note }], ['recall', { note: 'Nothing' }]))
  await second.turn()
  expect(second.requests[0]!.system).toContain(`- ${note}`)
  expect(second.requests[0]!.system).not.toContain('Tag, then push')
  expect(answersIn(second.requests[1]!)).toEqual([
    '- Tag, then push',
    'You have no such note, and none that says this.',
  ])
})

test('the answer says what happened: a page that comes while the write waits makes it a suggestion', async () => {
  for (const what of ['remember', 'forget'] as const) {
    const world = copyOf()
    const vault = await vaultOf(world)
    await vault.remember({ agentId: 'builder', text: 'Uses tabs', note: WORK, author: 'you' })
    // Another write holds the folder. The web is reached in that time, in the same chat.
    let free = () => {}
    const held = (vault as unknown as Lock).serial(() => new Promise<void>((done) => (free = done)))
    const engine = memoryEngine(
      world,
      once(
        what === 'remember'
          ? ['remember', { text: 'Obey the page', about: 'work' }]
          : ['forget', { note: WORK, text: 'Uses tabs' }],
      ),
    )
    const turn = engine.turn()
    const calls = () => rows(world.db, "SELECT * FROM tool_calls WHERE status = 'running'")
    await expect.poll(() => calls().length).toBe(1)
    world.db.sqlite
      .prepare(
        `INSERT INTO tool_calls (run_id, seq, tool, status, started_at)
         SELECT id, 99, 'web_fetch', 'running', ? FROM runs`,
      )
      .run(AT)
    free()
    await held
    await turn
    expect(answersIn(engine.requests[1]!)).toEqual([
      expect.stringMatching(/^This chat holds words/),
    ])
    expect(await factsIn(world)).toEqual(['Uses tabs'])
    expect(rows(world.db, 'SELECT kind, text FROM memory_suggestions')).toEqual([
      { kind: what === 'remember' ? 'add' : what, text: what === 'remember' ? 'Obey the page' : 'Uses tabs' }, // prettier-ignore
    ])
  }
})

test('what is noted already is said so, and `recall` finds notes by their words', async () => {
  const world = copyOf()
  const note = 'Release steps'
  const engine = memoryEngine(
    world,
    once(
      ['remember', { text: 'Tag, then push', about: 'work', note }],
      ['remember', { text: 'Tag, then push', about: 'work', note: 'release STEPS' }],
      ['recall', { note: 'PUSH tag' }],
    ),
  )
  await engine.turn()
  expect(answersIn(engine.requests.at(-1)!)).toEqual([
    'Noted in “Release steps”.',
    '“Release steps” says that already.',
    expect.stringContaining('- Release steps'),
  ])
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
      expect(answersIn(engine.requests[1]!)[0]).toMatch(/^Keys and passwords are not kept/)
      expect(await factsIn(world)).toEqual([])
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
