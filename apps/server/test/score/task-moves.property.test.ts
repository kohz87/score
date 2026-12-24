import fc from 'fast-check'
import { expect, test } from 'vitest'
import { stopTask } from '../../src/domain/score-tasks/stop.ts'
import { HttpError } from '../../src/errors.ts'
import { taskWorld, TEAM, type TaskWorld } from './tasks-at-work-helpers.ts'

// RT.U1-40: a person moves cards of tasks that wait for each other, while agents work, are stopped and the server restarts.

const HAND = [
  ...['start', 'block', 'unblock', 'request_changes', 'complete', 'complete'],
  ...['reopen', 'reopen', 'restart'],
] as const
/** The moves by which a person asks for the work. */
const ASKS = ['start', 'unblock', 'request_changes', 'restart']
const which = fc.nat({ max: 5 })
const op = fc.oneof(
  {
    weight: 8,
    arbitrary: fc.record({
      do: fc.constant('move' as const),
      i: which,
      action: fc.constantFrom(...HAND),
      stale: fc.boolean(),
    }),
  },
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('end' as const),
      how: fc.constantFrom('finish', 'finish', 'block', 'failed'),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('stop' as const), late: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('restart' as const) }) },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant('crash' as const),
      left: fc.integer({ min: 1, max: 3 }),
    }),
  },
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never
const boards = fc.array(
  fc.record({
    assignee: fc.constantFrom(...TEAM),
    room: fc.constantFrom('team', undefined),
    origin: fc.constantFrom('person' as const, 'plan' as const),
    parents: fc.uniqueArray(which, { maxLength: 2 }),
    wanted: fc.boolean(),
  }),
  { minLength: 2, maxLength: 6 },
)

const met = { reopened: 0, waitsAgain: 0, left: 0, stopped: 0, stale: 0, rerun: 0 }

function refused(work: () => void): HttpError | null {
  try {
    work()
    return null
  } catch (error) {
    if (error instanceof HttpError) return error
    throw error
  }
}

function hand(w: TaskWorld, one: Op & { do: 'move' }, ask: (id: string) => void) {
  const all = w.tasks()
  const task = all[one.i % all.length]!
  const column = () =>
    (
      w.db.sqlite
        .prepare("SELECT json_extract(detail, '$.column') AS c FROM task_projections WHERE id = ?")
        .get(task.id) as { c: string }
    ).c
  const childrenBefore = childrenOf(w, task.id)
  if (one.stale) {
    // A window that shows it where it no longer stands.
    const from = column() === 'planned' ? 'done' : 'planned'
    expect(refused(() => w.act(task.id, one.action, undefined, from))?.status).toBe(409)
    expect(w.task(task.id)).toEqual(task)
    met.stale += 1
    return
  }
  const no = refused(() => w.act(task.id, one.action, undefined, column() as 'done'))
  if (task.status === 'running') expect(no?.status).toBe(409)
  if (no) {
    expect(w.task(task.id)).toEqual(task)
    return
  }
  if (ASKS.includes(one.action)) ask(task.id)
  if (one.action === 'reopen') {
    expect(w.task(task.id)).toMatchObject({ status: 'todo', wanted: false, note: null })
    expect(w.task(task.id).completed_at).toBeNull()
  }
  if (task.status !== 'done') return
  met.reopened += 1
  // Its history stays, its dependants follow the rule.
  for (const child of childrenBefore) {
    const now = w.task(child.id)
    if (child.status === 'ready' || child.status === 'todo') {
      expect(now.status).toBe('todo')
      met.waitsAgain += 1
    } else {
      expect(now.status).toBe(child.status)
      met.left += 1
    }
  }
}
const childrenOf = (w: TaskWorld, id: string) =>
  w.db.sqlite
    .prepare('SELECT task_id AS id FROM score_task_links WHERE depends_on = ?')
    .all(id)
    .map((row) => w.task(String(row['id'])))

function endOne(w: TaskWorld, how: 'finish' | 'block' | 'failed') {
  const turn = w.active()[0]
  if (!turn) return
  if (how !== 'failed') refused(() => w.say(turn, how, `Said ${how}.`))
  w.end(turn, how === 'failed' ? 'failed' : 'completed')
}

/** The Stop of the board: the run is asked, and may go on writing for a while. */
function stop(w: TaskWorld, late: boolean) {
  const task = w.running()[0]
  if (!task) return
  const { running } = w.db.tx((sqlite) => stopTask(sqlite, task.id, w.tick()))
  expect(w.status(task.id), 'it moves only when the run has ended').toBe('running')
  if (running.length)
    for (const action of ['reopen', 'complete', 'block'] as const)
      expect(refused(() => w.act(task.id, action))?.status).toBe(409)
  met.stopped += 1
  if (late) return
  for (const { runId } of running)
    w.end(
      w.active().find((turn) => turn.runId === runId)!,
      'cancelled',
      'stopped',
    )
}

test('any order of moves, runs, stops, restarts and dependants: no work is done twice unasked, and no running task is moved', async () => {
  await fc.assert(
    fc.asyncProperty(
      boards,
      fc.array(op, { minLength: 10, maxLength: 45, size: 'max' }),
      async (board, ops) => {
        const w = taskWorld()
        w.engine('score')
        const asked = new Map<string, number>()
        const ask = (id: string) => void asked.set(id, (asked.get(id) ?? 0) + 1)
        try {
          for (const { parents, room, wanted, ...one } of board) {
            const known = w.tasks()
            const made = w.create({
              ...{ ...one, wanted, roomId: room, title: `Task ${known.length + 1}` },
              dependsOn: [
                ...new Set(known.length ? parents.map((i) => known[i % known.length]!.id) : []),
              ],
            })
            if (wanted) ask(made.id)
          }
          let before = new Map(w.tasks().map((task) => [task.id, task]))
          for (const one of ops) {
            w.dispatch()
            if (one.do === 'move') hand(w, one, ask)
            else if (one.do === 'end') endOne(w, one.how)
            else if (one.do === 'stop') stop(w, one.late)
            else if (one.do === 'restart') await w.restart()
            else await w.crash(one.left, true)
            await w.wake()
            for (const task of w.tasks()) {
              expect(task.tries, 'every try was asked for').toBeLessThanOrEqual(
                asked.get(task.id) ?? 0,
              )
              if (task.tries > 1) met.rerun += 1
              // What began just now had everything it waits for: also when that was opened again before.
              if (task.tries > (before.get(task.id)?.tries ?? 0) && one.do !== 'move')
                expect(openParents(w, task.id), `T-${task.n} began early`).toBe(0)
              if (task.status === 'running') expect(w.open(task)).toBe(true)
            }
            before = new Map(w.tasks().map((task) => [task.id, task]))
          }
          expect(w.errors).toEqual([])
        } finally {
          await w.close()
        }
      },
    ),
    { numRuns: 150 },
  )
  expect(Math.min(...Object.values(met)), JSON.stringify(met)).toBeGreaterThan(5)
}, 120_000)

const openParents = (w: TaskWorld, id: string) =>
  Number(
    w.db.sqlite
      .prepare(
        `SELECT count(*) AS n FROM score_task_links l JOIN score_tasks t ON t.id = l.depends_on
         WHERE l.task_id = ? AND t.completed_at IS NULL`,
      )
      .get(id)!['n'],
  )
