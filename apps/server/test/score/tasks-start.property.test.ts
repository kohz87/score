import fc from 'fast-check'
import { expect, test } from 'vitest'
import { NOT_BEGUN, taskWorld, TEAM } from './tasks-at-work-helpers.ts'

// Decision 229 with the real runner: times that come while Score runs, is off, holds all work or is cut off at any write.

const HOUR = 3_600_000
const which = fc.nat({ max: 5 })
const op = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      do: fc.constant('create' as const),
      agent: fc.constantFrom(...TEAM),
      inMs: fc.option(fc.integer({ min: 2_000, max: 3 * HOUR }), { nil: undefined }),
      parents: fc.uniqueArray(which, { maxLength: 2 }),
      rule: fc.constantFrom('done' as const, 'ended' as const),
      began: fc.constantFrom(
        undefined,
        undefined,
        undefined,
        'schedule' as const,
        'outside' as const,
      ),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('turn' as const),
      how: fc.constantFrom('completed' as const, 'failed' as const, 'cancelled' as const),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constantFrom('pass' as const, 'off' as const, 'held' as const),
      ms: fc.oneof(fc.integer({ min: 1, max: 4 * HOUR }), fc.integer({ min: 11 * HOUR, max: 30 * HOUR })), // prettier-ignore
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('crash' as const),
      left: fc.integer({ min: 1, max: 4 }),
      stored: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('pause' as const), agent: fc.constantFrom(...TEAM), on: fc.boolean() }) }, // prettier-ignore
  { weight: 1, arbitrary: fc.record({ do: fc.constantFrom('complete' as const, 'archive' as const), i: which }) }, // prettier-ignore
)
type Op = typeof op extends fc.Arbitrary<infer T> ? T : never
const met = { byTime: 0, late: 0, lateAfterItCame: 0, crashed: 0, ended: 0 }

const mostCareful = (all: (string | null | undefined)[]): 'outside' | 'schedule' | null =>
  all.includes('outside') ? 'outside' : all.includes('schedule') ? 'schedule' : null

async function play(ops: Op[]): Promise<void> {
  const w = taskWorld()
  /** What was chosen, kept beside the tables. */
  interface Chosen {
    at: string | null
    rule: 'done' | 'ended'
    after: string[]
    /** It waited for something when it was made. */
    waited: boolean
    began: 'schedule' | 'outside' | undefined
  }
  const chosen = new Map<string, Chosen>()
  /** Whose time was seen to have come. */
  const came = new Set<string>()
  try {
    const check = () => {
      const begins = w.db.sqlite
        .prepare("SELECT task_id AS id, at FROM score_task_activity WHERE kind = 'begin'")
        .all() as { id: string; at: string }[]
      expect(new Set(begins.map(({ id }) => id)).size, 'no task starts twice').toBe(begins.length)
      for (const { id, at } of begins) {
        const { at: due, after, rule, waited, began } = chosen.get(id)!
        let free = due
        if (due !== null) expect(at >= due, 'never before its time').toBe(true)
        for (const parent of after) {
          const row = w.task(parent)
          const end = rule === 'ended' ? row.ended_at : row.completed_at
          expect(end !== null && end <= at, 'never before what it waits for').toBe(true)
          if (free !== null && end! > free) free = end
        }
        const { run } = w.db.sqlite
          .prepare('SELECT min(started_at) AS run FROM runs WHERE id IN (SELECT run_id FROM message_runs WHERE chain_id = ?)')
          .get(w.task(id).message_id) as { run: string | null } // prettier-ignore
        // Whatever kept it: Score off or held, its agent paused before it was ready or while its turn stood in the queue.
        if (free !== null && run !== null)
          expect(Date.parse(run) - Date.parse(free), 'never when it was missed by more').toBeLessThan(12 * HOUR + 60_000) // prettier-ignore
        // What began the first of a chain began all of it: the most careful one counts.
        const before = waited ? after.map((parent) => w.task(parent).began) : []
        const all = [began, due === null ? null : 'schedule', ...before]
        expect(w.task(id).began, 'who began it').toBe(mostCareful(all))
      }
    }
    for (const one of ops) {
      const known = w.tasks()
      if (one.do === 'create') {
        const now = w.tick()
        const at = one.inMs === undefined ? null : new Date(Date.parse(now) + one.inMs).toISOString() // prettier-ignore
        const after = [...new Set(one.parents.flatMap((i) => known[i] ?? []))].filter(({ status }) => status !== 'archived').map(({ id }) => id) // prettier-ignore
        const { id } = w.create({
          ...{ assignee: one.agent, roomId: 'team' },
          when: { ...(at === null ? {} : { at }), after, rule: one.rule },
          began: one.began,
        })
        const waited = w.status(id) === 'todo'
        chosen.set(id, { at, after, rule: one.rule, waited, began: one.began })
      } else if (one.do === 'turn') {
        w.dispatch()
        const turn = w.active()[0]
        if (turn) w.end(turn, one.how, 'Words.')
      } else if (one.do === 'crash') {
        await w.crash(one.left, one.stored)
        met.crashed += 1
      } else if (one.do === 'pause') w.pause(one.agent, one.on)
      else if (one.do === 'complete' || one.do === 'archive') {
        const task = known[one.i]
        if (task && NOT_BEGUN.has(task.status)) w.act(task.id, one.do)
      } else if ('ms' in one) {
        // In small steps the runner looks all the time; off or held it sees only the end.
        if (one.do === 'pass')
          for (let gone = 0; gone < one.ms; gone += HOUR) {
            w.h.skip(Math.min(HOUR, one.ms - gone))
            await w.wake()
          }
        else w.h.skip(one.ms)
        if (one.do === 'held') {
          w.facts.hold = 'Held.'
          const before = w.tasks()
          await w.wake()
          expect(w.tasks()).toEqual(before)
          w.facts.hold = null
        }
        if (one.do === 'off') await w.restart()
      }
      await w.wake()
      check()
      for (const { id, due_at } of w.tasks()) if (due_at !== null) came.add(id)
      const now = Date.parse(w.tick())
      for (const task of w.tasks()) {
        expect(task.start_at === null || Date.parse(task.start_at) > now - 1000, 'no time hangs').toBe(true) // prettier-ignore
        if (task.late_at !== null) {
          met.late += 1
          if (came.has(task.id)) met.lateAfterItCame += 1
          expect(now - Date.parse(task.late_at)).toBeGreaterThan(12 * HOUR)
          // Its turn may have stood in the queue; no agent ever took it up.
          const ran = 'SELECT 1 FROM message_runs WHERE chain_id = ? AND run_id IS NOT NULL'
          expect(w.db.sqlite.prepare(ran).get(task.message_id)).toBeUndefined()
        }
        if (task.status === 'running' && task.began === 'schedule') met.byTime += 1
        if (task.ended_at !== null && task.completed_at === null) met.ended += 1
      }
    }
    expect(w.errors).toEqual([])
  } finally {
    await w.close()
  }
}

test('no task starts twice, before its time or before what it waits for, whatever Score is cut off at', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(op, { minLength: 8, maxLength: 24, size: 'max' }), play),
    { numRuns: 60 },
  )
  for (const [what, times] of Object.entries(met)) expect(times, what).toBeGreaterThan(5)
}, 120_000)

test('what began the first of a chain began all of it, over any tasks between', async () => {
  const link = fc.record({
    agent: fc.constantFrom(...TEAM),
    inMs: fc.option(fc.integer({ min: 2_000, max: 3 * HOUR }), { nil: undefined, freq: 3 }),
    began: fc.constantFrom(undefined, undefined, undefined, undefined, 'schedule' as const, 'outside' as const), // prettier-ignore
    /** How far back in the row. */
    before: fc.uniqueArray(fc.nat({ max: 2 }), { minLength: 1, maxLength: 2 }),
  })
  const seen = { carried: 0, outside: 0, far: 0, person: 0 }
  const run = async (links: (typeof link extends fc.Arbitrary<infer T> ? T : never)[]) => {
    const w = taskWorld()
    const made: { id: string; own: string | null; after: string[] }[] = []
    for (const { agent, inMs, began, before } of links) {
      const now = w.tick()
      const at = inMs === undefined ? null : new Date(Date.parse(now) + inMs).toISOString()
      const after = [...new Set(before.flatMap((i) => made.at(-1 - i)?.id ?? []))]
      const { id } = w.create({
        ...{ assignee: agent, roomId: 'team', began },
        when: { ...(at === null ? {} : { at }), after, rule: 'ended' },
      })
      made.push({ id, own: mostCareful([began, at === null ? null : 'schedule']), after })
    }
    for (let i = 0; i < 4 * links.length + 8; i += 1) {
      await w.wake()
      w.dispatch()
      for (const turn of w.active()) w.end(turn, i % 5 === 4 ? 'failed' : 'completed', 'Words.')
      await w.wake()
      for (const { id, status } of w.tasks()) if (status === 'review') w.act(id, 'complete')
      w.h.skip(HOUR)
    }
    const first = new Map<string, { most: string | null; deep: number }>()
    for (const { id, own, after } of made) {
      const up = after.map((parent) => first.get(parent)!)
      const most = mostCareful([own, ...up.map((one) => one.most)])
      const deep = own === most ? 0 : 1 + Math.min(...up.filter((one) => one.most === most).map((one) => one.deep)) // prettier-ignore
      first.set(id, { most, deep })
      expect(w.openings(w.task(id).n), 'it ran').toBe(1)
      expect(w.task(id).began, 'who began it').toBe(most)
      if (most === null) seen.person += 1
      else if (own === null) seen.carried += 1
      if (own !== 'outside' && most === 'outside') seen.outside += 1
      if (deep > 1) seen.far += 1
    }
    expect(w.errors).toEqual([])
    await w.close()
  }
  await fc.assert(fc.asyncProperty(fc.array(link, { minLength: 2, maxLength: 7 }), run), { numRuns: 60 }) // prettier-ignore
  for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(5)
}, 120_000)

test('a time on the wire: at the first tick after it, and at the start when Score was off', async () => {
  const w = taskWorld()
  const at = (ms: number) => new Date(Date.parse(w.tick()) + ms).toISOString()
  const one = w.create({ when: { at: at(HOUR) } })
  const two = w.create({ assignee: 'reviewer', when: { at: at(HOUR) } })
  await w.wake()
  expect([w.status(one.id), w.status(two.id)]).toEqual(['todo', 'todo'])
  w.pause('reviewer', true)
  w.h.skip(2 * HOUR)
  await w.restart()
  await w.wake()
  // The pause of its agent holds it, as any other task.
  expect([w.status(one.id), w.status(two.id)]).toEqual(['running', 'ready'])
  w.pause('reviewer', false)
  await w.wake()
  expect(w.status(two.id)).toBe('running')
  expect(w.openings(w.task(one.id).n)).toBe(1)
  const said = w.db.sqlite.prepare("SELECT parts FROM messages WHERE parts LIKE '%This started by itself. Nobody may be there to answer.%'").all() // prettier-ignore
  expect(said).toHaveLength(2)
  await w.close()
})

test('the pictures of an older Score say how a task starts after one restart', async () => {
  const w = taskWorld()
  const { id } = w.create({ wanted: false })
  const strip = "UPDATE task_projections SET detail = json_remove(detail, '$.start') WHERE id = ?"
  w.db.sqlite.prepare(strip).run(id)
  const row = () => w.db.sqlite.prepare('SELECT * FROM score_tasks WHERE id = ?').get(id)
  const was = row()
  await w.restart()
  // Nobody touched the task itself: a copy of Hermes' goes on following Hermes.
  expect(row()).toEqual(was)
  const { detail } = w.db.sqlite.prepare('SELECT detail FROM task_projections WHERE id = ?').get(id) as { detail: string } // prettier-ignore
  expect(JSON.parse(detail)).toMatchObject({ start: { wanted: false, at: null, after: [] } })
  await w.close()
})
