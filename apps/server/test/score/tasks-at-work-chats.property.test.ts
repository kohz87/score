import fc from 'fast-check'
import { expect, test } from 'vitest'
import { HttpError } from '../../src/errors.ts'
import { taskWorld, TEAM, type TaskWorld } from './tasks-at-work-helpers.ts'

const ends = fc.constantFrom('completed' as const, 'failed' as const, 'cancelled' as const)

// R5-5e in a Direct chat: the person talks to the agent before, during and after its tasks, in the same thread.
test('nothing of ordinary talk in a Direct chat changes a task', async () => {
  let talked = 0
  await fc.assert(
    fc.asyncProperty(
      fc.array(
        fc.oneof(
          fc.record({ do: fc.constant('talk' as const) }),
          fc.record({ do: fc.constant('task' as const) }),
          fc.record({
            do: fc.constant('end' as const),
            how: ends,
            says: fc.constantFrom('finish' as const, 'block' as const, null),
          }),
        ),
        { minLength: 6, maxLength: 24, size: 'max' },
      ),
      async (ops) => {
        const w = taskWorld()
        try {
          const talk = new Set<string>()
          for (const op of ops) {
            if (op.do === 'talk') talk.add(w.talk('builder'))
            else if (op.do === 'task') w.create()
            else {
              const [turn] = [...w.active(), ...w.dispatch()]
              if (!turn) continue
              const chain = String(
                w.db.sqlite
                  .prepare('SELECT chain_id FROM message_runs WHERE turn_id = ?')
                  .get(turn.turnId)!['chain_id'],
              )
              await w.wake()
              const before = w.tasks()
              if (talk.has(chain)) {
                talked += 1
                if (op.says)
                  expect(() => w.say(turn, op.says!, 'Mine.')).toThrow('This isn’t your task.')
                w.end(turn, op.how, 'Only talk.')
                await w.wake()
                expect(w.tasks()).toEqual(before)
              } else {
                const own = before.find((task) => task.message_id === chain)!
                expect(own.status).toBe('running')
                if (op.says) w.say(turn, op.says, 'Mine.')
                w.end(turn, op.how, 'The task’s own.')
                await w.wake()
                const note =
                  op.how === 'cancelled'
                    ? 'You stopped this.'
                    : op.says
                      ? 'Mine.'
                      : 'The task’s own.'
                expect(w.task(own.id).note).toBe(note)
              }
            }
            await w.wake()
          }
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 50 },
  )
  expect(talked).toBeGreaterThan(40)
}, 60_000)

// R5-5e with several agents: tasks in Direct chats and a group chat, hand-offs inside them, and ordinary talk in both.
test('a turn ends the task it works on when it is that agent’s own, and changes no other', async () => {
  const seen = { own: 0, handed: 0, talk: 0, teammate: 0 }
  const agent = fc.constantFrom(...TEAM)
  const step = fc.oneof(
    {
      weight: 2,
      arbitrary: fc.record({ do: fc.constant('talk' as const), agent, group: fc.boolean() }),
    },
    {
      weight: 4,
      arbitrary: fc.record({
        ...{ do: fc.constant('task' as const), agent },
        room: fc.constantFrom('team', 'other', undefined),
      }),
    },
    {
      weight: 7,
      arbitrary: fc.record({
        ...{ do: fc.constant('turn' as const), i: fc.nat({ max: 7 }), how: ends },
        says: fc.constantFrom('finish' as const, 'block' as const, null),
        to: fc.option(agent, { nil: null, freq: 2 }),
      }),
    },
  )
  await fc.assert(
    fc.asyncProperty(
      fc.array(step, { minLength: 10, maxLength: 30, size: 'max' }),
      async (steps) => {
        const w = taskWorld()
        try {
          for (const one of steps) {
            if (one.do === 'talk')
              if (one.group) w.h.ask(one.agent, 'Hello?')
              else w.talk(one.agent)
            else if (one.do === 'task') w.create({ assignee: one.agent, roomId: one.room })
            else {
              w.dispatch()
              await w.wake()
              const turns = w.active()
              const turn = turns[one.i % Math.max(1, turns.length)]
              if (!turn) continue
              const row = w.db.sqlite
                .prepare(
                  `SELECT m.chain_id, m.job_id, m.room_id, j.is_default FROM message_runs m
                 LEFT JOIN jobs j ON j.id = m.job_id WHERE m.turn_id = ?`,
                )
                .get(turn.turnId)!
              const before = w.running()
              const work = before.find((task) =>
                row['is_default'] === 0
                  ? task.job_id === row['job_id']
                  : task.message_id === row['chain_id'],
              )
              const mine = work?.assignee === turn.agentId
              seen[mine ? 'own' : work ? 'teammate' : 'talk'] += 1
              if (one.says) {
                const say = () => w.say(turn, one.says!, 'My word.')
                if (mine) say()
                else expect(say).toThrow('This isn’t your task.')
              }
              const group = row['room_id'] === 'team' || row['room_id'] === 'other'
              if (work && group && one.to && one.to !== turn.agentId) {
                w.handOff(turn, one.to)
                seen.handed += 1
              } else w.end(turn, one.how, 'So it was.')
              await w.wake()
              for (const task of before)
                if (task.id !== work?.id) expect(w.task(task.id)).toEqual(task)
              // Quiet: what the agent of the task said last, or how its work ended, and nobody else's word.
              const now = work && w.task(work.id)
              if (now && now.status !== 'running' && mine && one.says && one.how !== 'cancelled')
                expect(now.note).toBe('My word.')
            }
            await w.wake()
          }
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 60 },
  )
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(10)
}, 60_000)

const op = fc.oneof(
  fc.record({
    do: fc.constant('create' as const),
    ...{ assignee: fc.constantFrom(...TEAM), room: fc.constantFrom('team', undefined) },
    ...{ parent: fc.option(fc.nat({ max: 5 }), { nil: null }) },
    origin: fc.constantFrom('person' as const, 'plan' as const),
  }),
  fc.record({ do: fc.constant('turn' as const), i: fc.nat({ max: 5 }), how: ends }),
  fc.record({ do: fc.constant('act' as const), i: fc.nat({ max: 5 }) }),
)

async function play(
  w: TaskWorld,
  engine: 'hermes' | 'score',
  ops: (typeof op extends fc.Arbitrary<infer T> ? T : never)[],
) {
  w.engine(engine)
  for (const one of ops) {
    const tasks = w.tasks()
    if (one.do === 'create')
      w.create({
        ...{ assignee: one.assignee, roomId: one.room, origin: one.origin },
        dependsOn:
          one.parent === null || !tasks.length ? [] : [tasks[one.parent % tasks.length]!.id],
      })
    else if (one.do === 'turn') {
      w.dispatch()
      const turns = w.active()
      if (turns.length) w.end(turns[one.i % turns.length]!, one.how, 'So it was.')
    } else if (tasks.length)
      try {
        w.act(tasks[one.i % tasks.length]!.id, 'unblock')
      } catch (error) {
        if (!(error instanceof HttpError)) throw error
      }
    await w.wake()
  }
  return w.tasks().map(({ n, status, tries, note }) => ({ n, status, tries, note }))
}

test('the same board ends in the same states with Score and with Hermes agents', async () => {
  let tried = 0
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 8, maxLength: 30, size: 'max' }), async (ops) => {
      const [hermes, score] = [taskWorld(), taskWorld()]
      try {
        const states = await play(hermes, 'hermes', ops)
        expect(await play(score, 'score', ops)).toEqual(states)
        tried += states.reduce((sum, task) => sum + task.tries, 0)
      } finally {
        await hermes.close()
        await score.close()
      }
    }),
    { numRuns: 30 },
  )
  expect(tried).toBeGreaterThan(50)
}, 60_000)
