import fc from 'fast-check'
import { expect, test } from 'vitest'
import { skipQueued } from '../../src/domain/work/queue.ts'
import { HttpError } from '../../src/errors.ts'
import { taskWorld, TEAM, type TaskWorld } from './tasks-at-work-helpers.ts'

// R5-5a to R5-5d: random boards, random ends of turns, Stops, pauses, busy chats, and crashes at every write of the runner.

const which = fc.nat({ max: 7 })
const agent = fc.constantFrom(...TEAM)
const crash = fc.record({ left: fc.integer({ min: 1, max: 4 }), stored: fc.boolean() })
const op = fc.oneof(
  {
    weight: 9,
    arbitrary: fc.record({
      do: fc.constant('create' as const),
      ...{ assignee: agent, room: fc.constantFrom('team', 'team', 'other', undefined) },
      origin: fc.constantFrom('person' as const, 'plan' as const),
      parents: fc.uniqueArray(which, { maxLength: 2 }),
      wanted: fc.constantFrom(true, true, true, false),
    }),
  },
  {
    weight: 9,
    arbitrary: fc.record({
      do: fc.constant('turn' as const),
      i: which,
      how: fc.constantFrom('reply', 'reply', 'finish', 'block', 'failed', 'cancelled'),
    }),
  },
  { weight: 4, arbitrary: fc.record({ do: fc.constant('handOff' as const), to: agent }) },
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('act' as const),
      i: which,
      action: fc.constantFrom('start', 'unblock', 'complete', 'request_changes', 'block'),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constantFrom('stop', 'skip', 'talk'), i: which }) },
  {
    weight: 1,
    arbitrary: fc.record({ do: fc.constant('pause' as const), agent, on: fc.boolean() }),
  },
  { weight: 3, arbitrary: fc.record({ do: fc.constant('crash' as const), crash }) },
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never

const met = { crashed: 0, waited: 0, done: 0, blocked: 0, tries: 0, handed: 0 }

function player(w: TaskWorld) {
  /** How often a person asked for each task: no try starts without one. */
  const asked = new Map<string, number>()
  const ask = (id: string) => asked.set(id, (asked.get(id) ?? 0) + 1)
  const at = <T>(list: T[], i: number): T | undefined => list[i % Math.max(1, list.length)]
  const refusable = (work: () => void) => {
    try {
      work()
      return true
    } catch (error) {
      if (!(error instanceof HttpError)) throw error
      return false
    }
  }

  const step = async (one: Op) => {
    w.dispatch()
    if (one.do === 'create') {
      const known = w.tasks()
      const made = w.create({
        ...{ title: `Task ${known.length + 1}`, assignee: one.assignee, roomId: one.room },
        ...{ origin: one.origin, wanted: one.wanted },
        dependsOn: [...new Set(one.parents.flatMap((i) => at(known, i)?.id ?? []))],
      })
      if (one.wanted) ask(made.id)
    } else if (one.do === 'turn') {
      const turn = at(w.active(), one.i)
      if (!turn) return
      if (one.how === 'finish' || one.how === 'block')
        refusable(() => w.say(turn, one.how as 'finish', `Said ${one.how}.`))
      const ends = one.how === 'failed' || one.how === 'cancelled' ? one.how : 'completed'
      w.end(turn, ends, ends === 'failed' ? 'It broke.' : 'My reply.')
    } else if (one.do === 'handOff') {
      const turn = w
        .active()
        .find(({ turnId }) =>
          w.db.sqlite
            .prepare(
              "SELECT 1 FROM message_runs WHERE turn_id = ? AND room_id IN ('team', 'other')",
            )
            .get(turnId),
        )
      if (!turn || turn.agentId === one.to) return
      w.handOff(turn, one.to)
      met.handed += 1
    } else if (one.do === 'act') {
      const task = at(w.tasks(), one.i)
      if (!task) return
      const took = refusable(() => w.act(task.id, one.action as 'start'))
      if (task.status === 'running') expect(took).toBe(false)
      if (took && ['start', 'unblock', 'request_changes'].includes(one.action)) ask(task.id)
    } else if (one.do === 'stop') {
      const task = at(w.running(), one.i)
      if (task) w.stop(task)
    } else if (one.do === 'skip') {
      const row = at(w.waiting(), one.i)
      if (!row) return
      w.db.tx((sqlite) => skipQueued(sqlite, row.room_id, row.id, w.tick()))
      expect(w.status(row.trigger_id)).not.toBe('ready')
    } else if (one.do === 'talk') w.talk(TEAM[one.i % TEAM.length]!)
    else if (one.do === 'pause') w.pause(one.agent, one.on)
  }

  const check = (awake: boolean) => {
    const tasks = w.tasks()
    const running = w.running()
    const agents = running.map((task) => task.assignee)
    expect(new Set(agents).size, 'one task per agent').toBe(agents.length)
    for (const task of running) {
      const early = w.db.sqlite
        .prepare(
          `SELECT 1 FROM score_task_links l JOIN score_tasks t ON t.id = l.depends_on
           WHERE l.task_id = ?1 AND t.completed_at IS NULL
             -- Sent back by the person after this one had begun, it was done then.
             AND NOT EXISTS (SELECT 1 FROM score_task_activity WHERE task_id = t.id AND kind = 'request_changes'
               AND at > (SELECT max(at) FROM score_task_activity WHERE task_id = ?1 AND kind = 'begin'))`,
        )
        .get(task.id)
      expect(early, 'a dependant started early').toBeUndefined()
      if (awake) expect(w.open(task), `T-${task.n} runs without work`).toBe(true)
    }
    const begun = new Map(w.begun().map(({ id, n }) => [id, n]))
    for (const task of tasks) {
      expect(task.tries).toBe(begun.get(task.id) ?? 0)
      expect(w.openings(task.n), 'one opening message for each try').toBe(task.tries)
      expect(task.tries, 'no try that nobody asked for').toBeLessThanOrEqual(
        asked.get(task.id) ?? 0,
      )
    }
    const waiting = w.waiting().map((row) => row.trigger_id)
    expect(new Set(waiting).size, 'one waiting call per task').toBe(waiting.length)
    if (waiting.length) met.waited += 1
  }
  return { step, check }
}

test('random boards with crashes: no try twice, one task per agent, nothing early, nothing left behind', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom('hermes' as const, 'score' as const),
      fc.array(op, { minLength: 15, maxLength: 60, size: 'max' }),
      async (runtime, ops) => {
        const w = taskWorld()
        w.engine(runtime)
        try {
          const { step, check } = player(w)
          for (const one of ops) {
            await step(one)
            if (one.do === 'crash') {
              met.crashed += 1
              await w.crash(one.crash.left, one.crash.stored)
              check(false)
            }
            await w.wake()
            check(true)
          }
          // Left alone: everybody goes on, every turn ends well, and nobody presses anything but Stop on a held hand-off.
          for (const id of TEAM) w.pause(id, false)
          for (let round = 0; round < 200; round += 1) {
            await w.wake()
            check(true)
            const turns = [...w.dispatch(), ...w.active()]
            if (turns[0]) w.end(turns[0])
            else if (w.running()[0]) w.stop(w.running()[0]!)
            else if (!w.waiting().length) break
          }
          expect(w.running()).toEqual([])
          expect(w.waiting()).toEqual([])
          expect(w.tasks().filter((task) => task.status === 'ready')).toEqual([])
          expect(w.errors).toEqual([])
          for (const { status, tries } of w.tasks()) {
            if (status === 'done' && tries) met.done += 1
            if (status === 'blocked') met.blocked += 1
            met.tries += tries
          }
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 120 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)
