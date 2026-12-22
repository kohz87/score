import fc from 'fast-check'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'
import type { ScoreDb } from '../../src/db/index.ts'
import { isScoreTask } from '../../src/domain/ownership.ts'
import { bothParts, isScoreJob, type OwnWork } from '../../src/engines/own-work.ts'
import type { EnginePort } from '../../src/engines/registry.ts'
import { HttpError } from '../../src/errors.ts'
import type { Ingest } from '../../src/hub/ingest.ts'
import { migrated } from './engines-helpers.ts'
import {
  engineTakesWork,
  HERMES,
  OTHERS,
  ownWorld,
  type HermesStandIn,
} from './own-work-helpers.ts'

// R5-6a, R5-6c: each of the twelve calls reaches the side its id names and no other; Hermes away hides only its own part.

let db: ScoreDb
let ingest: Ingest
let port: EnginePort
let hermes: HermesStandIn
const back: (() => void)[] = []

beforeAll(() => void back.push(engineTakesWork('score', true), engineTakesWork('codex', true)))
afterAll(() => back.splice(0).forEach((undo) => undo()))
beforeEach(() => {
  db = migrated()
  ;({ hermes, ingest, port } = ownWorld(db))
})
afterEach(() => ingest.close())

const TABLES = ['score_tasks', 'score_task_links', 'score_task_activity', 'score_repeating']
const KEPT = [...TABLES, 'task_projections', 'command_intents']
/** An empty server: the tables of the two stores, and what a run of a job made. */
function wipe() {
  db.sqlite.exec('PRAGMA foreign_keys = OFF')
  for (const name of [...KEPT, 'score_fires', 'room_queue', 'message_runs', 'messages'])
    db.sqlite.exec(`DELETE FROM ${name}`)
  db.sqlite.exec('PRAGMA foreign_keys = ON')
}
const picture = () =>
  JSON.stringify(KEPT.map((name) => db.sqlite.prepare(`SELECT * FROM ${name}`).all()))

const agent = fc.constantFrom(...HERMES, ...OTHERS)
/** One of Score's own by its number, one of Hermes', or one of Score's that isn't there. */
const which = fc.oneof(
  { weight: 3, arbitrary: fc.record({ own: fc.nat(9) }) },
  { weight: 2, arbitrary: fc.record({ of: agent }) },
  { weight: 1, arbitrary: fc.constant({ gone: true as const }) },
)
type Which = { own: number } | { of: string } | { gone: true }
const TITLES = ['Look', 'Build'] as const
const op = fc.oneof(
  fc.record({ do: fc.constant('listTasks' as const), agent: fc.option(agent, { nil: null }) }),
  fc.record({ do: fc.constant('getTask' as const), id: which }),
  fc.record({ do: fc.constant('createTask' as const), agent, title: fc.constantFrom(...TITLES) }),
  fc.record({ do: fc.constant('patchTask' as const), id: which, agent }),
  fc.record({
    do: fc.constant('taskAction' as const),
    id: which,
    action: fc.constantFrom('start', 'schedule', 'unblock', 'comment', 'archive'),
  }),
  fc.record({ do: fc.constant('listRoutines' as const), agent }),
  fc.record({ do: fc.constant('createRoutine' as const), agent }),
  fc.record({ do: fc.constant('patchRoutine' as const), id: which }),
  fc.record({ do: fc.constant('deleteRoutine' as const), id: which }),
  fc.record({ do: fc.constant('runRoutine' as const), id: which }),
  fc.record({ do: fc.constant('moveRoutine' as const), id: which, agent }),
  fc.record({ do: fc.constant('pinFollowingRoutines' as const), agent }),
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never
const ALL = new Set<Op['do']>()

const ids = (table: string) =>
  (db.sqlite.prepare(`SELECT id FROM ${table} ORDER BY rowid`).all() as { id: string }[]).map(
    ({ id }) => id,
  )
const taskId = (one: Which) =>
  'of' in one ? `t_${one.of}` : ('own' in one && ids('score_tasks')[one.own]) || 'st_gone'
const jobId = (one: Which) =>
  'of' in one ? `${one.of}:j1` : ('own' in one && ids('score_repeating')[one.own]) || 'rj_gone'

let keys = 0
const JOB = { title: 'Morning', prompt: 'Sum up.', schedule: '0 9 * * *', timezone: 'UTC' }
/** The call, and the Hermes calls it may make; `score`: whether Score's own rows may change. */
function plan(step: Op): { run(): Promise<unknown>; asks: string[]; score: boolean } {
  const isHermes = (id: string) => HERMES.includes(id)
  switch (step.do) {
    case 'listTasks': {
      const filter = step.agent === null ? undefined : { agent: step.agent }
      const asks = step.agent === null || isHermes(step.agent) ? ['listTasks'] : []
      return { run: () => port.listTasks(filter), asks, score: false }
    }
    case 'getTask': {
      const id = taskId(step.id)
      return { run: () => port.getTask(id), asks: isScoreTask(id) ? [] : [step.do], score: false }
    }
    case 'createTask': {
      const req = { title: step.title, assignee: step.agent }
      return { run: () => port.createTask(req, `k${++keys}`), asks: [], score: true }
    }
    case 'patchTask': {
      const id = taskId(step.id)
      const theirs = !isScoreTask(id)
      return {
        run: () => port.patchTask(id, { assignee: step.agent }),
        asks: theirs && isHermes(step.agent) ? [step.do] : [],
        score: !theirs,
      }
    }
    case 'taskAction': {
      const id = taskId(step.id)
      const req = { taskId: id, action: step.action, text: 'Note' }
      const own = isScoreTask(id)
      return { run: () => port.taskAction(req as never), asks: own ? [] : [step.do], score: own }
    }
    case 'listRoutines':
      return {
        run: () => port.listRoutines(step.agent),
        asks: isHermes(step.agent) ? [step.do] : [],
        score: false,
      }
    case 'createRoutine':
      return {
        run: () => port.createRoutine(step.agent, JOB as never, `k${++keys}`),
        asks: [],
        score: true,
      }
    case 'pinFollowingRoutines':
      return {
        run: () => port.pinFollowingRoutines(step.agent),
        asks: isHermes(step.agent) ? [step.do] : [],
        score: false,
      }
    case 'moveRoutine': {
      const id = jobId(step.id)
      const run = () => port.moveRoutine(id, step.agent, `k${++keys}`)
      if (isScoreJob(id)) return { run, asks: [], score: true }
      const theirs = isHermes(id.split(':')[0]!)
      return { run, asks: theirs ? ['listRoutines'] : [], score: theirs }
    }
    default: {
      const id = jobId(step.id)
      const own = isScoreJob(id)
      const run = () =>
        step.do === 'patchRoutine' ? port.patchRoutine(id, { title: 'New' }) : port[step.do](id)
      return { run, asks: !own && isHermes(id.split(':')[0]!) ? [step.do] : [], score: own }
    }
  }
}
/** Which agents a Hermes call names, by any of its arguments. */
const named = (args: unknown[]) =>
  [...HERMES, ...OTHERS].filter((id) =>
    args.some((arg) => arg === id || (typeof arg === 'string' && arg.startsWith(`${id}:`))),
  )

test('R5-6a: every call reaches the side its id names, and the other stays as it was', async () => {
  let done = 0
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 5, maxLength: 25 }), async (steps) => {
      wipe()
      for (const step of steps) {
        const { run, asks, score } = plan(step)
        const before = picture()
        hermes.calls.length = 0
        const answer: unknown = await run().catch((error: unknown) => {
          // A refusal is an answer; anything else is a fault.
          if (!(error instanceof HttpError)) throw error
          return error
        })
        const seen = hermes.calls.map(({ method }) => method)
        expect(seen).toEqual(asks)
        for (const { args } of hermes.calls)
          expect(named(args).filter((id) => OTHERS.includes(id))).toEqual([])
        if (!score || answer instanceof HttpError) expect(picture()).toBe(before)
        if (!(answer instanceof HttpError)) {
          ALL.add(step.do)
          done += 1
        }
        if (step.do === 'createTask') expect(answer).toMatchObject({ by: 'score' })
        if (step.do === 'createRoutine') expect(answer).toMatchObject({ by: 'score' })
      }
    }),
    { numRuns: 60 },
  )
  // The property says something only if the calls were answered, not refused.
  expect(done).toBeGreaterThan(300)
  expect([...ALL].sort()).toEqual(
    Object.keys({
      ...{ createRoutine: 0, createTask: 0, deleteRoutine: 0, getTask: 0, listRoutines: 0 },
      ...{ listTasks: 0, moveRoutine: 0, patchRoutine: 0, patchTask: 0, pinFollowingRoutines: 0 },
      ...{ runRoutine: 0, taskAction: 0 },
    } satisfies Record<keyof OwnWork, 0>),
  )
})

const never = () => new Promise<never>(() => undefined)
const FAILS: Record<string, () => Promise<never>> = {
  down: () => Promise.reject(new HttpError(502, 'hermes_unavailable', 'Hermes is away.')),
  broken: () => Promise.reject(new Error('EPIPE')),
  text: () => Promise.resolve('<html>' as never),
  'other rows': () => Promise.resolve([{ id: 7 }] as never),
}

test('R5-6c: Hermes away hides only its own part, and says so', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(agent, { maxLength: 6 }),
      fc.constantFrom(...Object.keys(FAILS)),
      agent,
      async (makers, how, asked) => {
        hermes.fails = null
        wipe()
        for (const id of makers) {
          await port.createTask({ title: 'Look', assignee: id }, `k${++keys}`)
          await port.createRoutine(id, JOB as never, `k${++keys}`)
        }
        const mine = makers.filter((id) => id === asked).length
        const whole = await bothParts(port.listTasks())
        expect(whole).toMatchObject({ unreadable: false })
        expect(whole.items).toHaveLength(makers.length + 4)

        hermes.fails = FAILS[how]!
        const isHermes = HERMES.includes(asked)
        const tasks = await bothParts(port.listTasks())
        expect(tasks.unreadable).toBe(true)
        expect(tasks.items.map(({ id }) => id).sort()).toEqual(ids('score_tasks').sort())
        for (const read of [port.listTasks({ agent: asked }), port.listRoutines(asked)]) {
          const part = await bothParts<{ id: string }>(read as Promise<{ id: string }[]>)
          expect(part.unreadable).toBe(isHermes)
          expect(part.items).toHaveLength(mine)
        }
        // Whoever doesn't know the parts gets an error, never half a list.
        await expect(port.listTasks()).rejects.toBeInstanceOf(HttpError)
      },
    ),
    { numRuns: 40 },
  )
})

test('a Hermes that never answers is given up on', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    hermes.fails = never
    const read = bothParts(port.listTasks())
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await read).toEqual({ items: [], unreadable: true })
  } finally {
    vi.useRealTimers()
  }
})
