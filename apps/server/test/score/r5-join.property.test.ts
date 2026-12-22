import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createRepeating } from '../../src/domain/repeating/store.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { createTask } from '../../src/domain/score-tasks/store.ts'
import '../helpers/fast-check-seed.ts'
import { copyOf, engineSuite, rows } from './engine-helpers.ts'
import {
  addTeam,
  iso,
  MIN,
  openings,
  rest,
  serve,
  T0,
  type Clock,
  type Served,
} from './r5-join-helpers.ts'

// Tasks and repeating jobs of Score agents over made-up days (RT.R5-7): the server is killed at any commit and started again,
// Score holds all work for a while, and Hermes never answers.

engineSuite()

const RESTARTED = 'Score restarted while this was running.'
const HELD = 'Score holds all agent work.'
const GRACE = 1.5 * MIN

const step = fc.record({
  minutes: fc.integer({ min: 1, max: 200 }),
  /** At which commit from here on the computer goes off; 0: it stays on. */
  kill: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 25 })),
  off: fc.integer({ min: 0, max: 1440 }),
  held: fc.integer({ min: 0, max: 5 }).map((n) => n === 0),
  task: fc.boolean(),
})
const jobs = [
  { agent: 'builder', schedule: 'every 30m', deliverTo: 'team' },
  { agent: 'reviewer', schedule: 'every 90m' },
  { agent: 'reviewer', schedule: 'every 2h', deliverTo: 'team' },
]

test('nothing runs twice, nothing late, each due time is on record, and no work is left half done', async () => {
  const seen = { kills: 0, cut: 0, held: 0, missed: 0, started: 0 }
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 3, maxLength: 6 }), async (steps) => {
      const clock: Clock = { now: T0, hold: null }
      let disk = copyOf()
      let { db } = disk
      addTeam(db)
      const ids = jobs.map(({ agent, schedule, ...rest }, n) =>
        db.tx((sqlite) => {
          const job = {
            title: `Job ${n}`,
            prompt: `Do work-${n}`,
            schedule,
            timezone: 'UTC',
            ...rest,
          }
          return createRepeating(sqlite, agent, job, iso(T0)).id
        }),
      )
      let tasks = 0
      /** Due times that waited in "Next up" when the computer went off: they were taken on time and start after it. */
      const waited = new Set<unknown>()
      /** Two tasks, the second waits for the first; the first in the group chat, the second in its agent's Direct chat. */
      const addPlan = async ({ ingest }: Served) => {
        const add = async (assignee: string, over: { roomId?: string; dependsOn?: string[] }) => {
          tasks += 1
          const task = {
            ...{ title: `Task ${tasks}`, body: `Do work-${100 + tasks}`, wanted: true },
            ...{ assignee, createdBy: 'you', origin: 'plan' as const, ...over },
          }
          let id = ''
          // Its event is all that wakes anybody.
          await ingest.submit({
            ...{ source: 'task-actions', identity: `plan:${tasks}:${clock.now}` },
            apply({ sqlite, now }) {
              const made = createTask(sqlite, task, now)
              id = made.task.id
              return made.drafts
            },
          })
          return id
        }
        const first = await add('builder', { roomId: 'team' })
        await add('reviewer', { dependsOn: [first] })
      }
      /** While a start ends what was cut off, nothing new begins. */
      const server = () => {
        const before = openings(db).length
        return serve(disk, clock, { recovered: () => expect(openings(db)).toHaveLength(before) })
      }
      let at = await server()
      for (const { minutes, kill, off, held, task } of steps) {
        const until = clock.now + minutes * MIN
        let after: typeof disk | undefined
        let left = kill
        const stop = at.ingest.onCommitted(() => {
          if (kill && (left -= 1) === 0) after = copyOf(db)
        })
        // Before the work is written: a hold in the middle of a start refuses that turn, and its task says so.
        if (held) clock.hold = HELD
        if (task) await addPlan(at)
        /** The person's computer ticks each half minute, so a time is found when it comes. */
        const pass = async () => {
          for (;;) {
            const [due] = rows(db, 'SELECT min(next_run_at) AS at FROM score_repeating')
            const next = Date.parse(String(due!['at']))
            clock.now = Math.min(until, next)
            await at.tick()
            await rest(db, at)
            if (next > until) return
          }
        }
        if (held) {
          clock.now = until
          seen.held += 1
          const before = openings(db).length
          await at.tick()
          at.work.wake()
          await at.ingest.drain()
          expect(openings(db), 'nothing starts while Score holds all work').toHaveLength(before)
          clock.hold = null
        } else await pass()
        at.work.wake()
        await rest(db, at)
        expect(at.errors).toEqual([])
        stop()
        if (after) {
          seen.kills += 1
          await at.close()
          disk = after
          db = after.db
          for (const { webhook_id } of rows(db, 'SELECT webhook_id FROM room_queue'))
            waited.add(webhook_id)
          clock.now += off * MIN
          at = await server()
          await at.tick()
          await rest(db, at)
          // Cut off in the middle, and only then, a task waits for the person, who says go on.
          for (const { id, note } of rows(
            db,
            "SELECT id, note FROM score_tasks WHERE status = 'blocked'",
          )) {
            expect(note).toBe(RESTARTED)
            seen.cut += 1
            db.tx((sqlite) =>
              taskAction(sqlite, { taskId: String(id), action: 'unblock' }, iso(clock.now)),
            )
          }
          at.work.wake()
          await rest(db, at)
        }
      }
      await at.app.repeating!.settle()

      const fires = rows(db, 'SELECT * FROM score_fires ORDER BY repeating_id, due_at')
      const started = fires.filter((fire) => fire['message_id'] !== null)
      const begun = rows(db, "SELECT task_id FROM score_task_activity WHERE kind = 'begin'")
      // One opening for each start, and no start without one.
      const said = openings(db)
      expect(said).toHaveLength(started.length + begun.length)
      expect(new Set(started.map((fire) => fire['message_id'])).size).toBe(started.length)
      for (const fire of started) {
        const opening = said.find((message) => message['id'] === fire['message_id'])!
        const late = Date.parse(String(opening['created_at'])) - Date.parse(String(fire['due_at']))
        if (!waited.has(fire['due_at'])) expect(late).toBeLessThanOrEqual(GRACE)
      }
      // Each time the schedules had until now is there: as a row of its own, or counted by the one that says it was missed.
      for (const [n, id] of ids.entries()) {
        const every = [30, 90, 120][n]!
        const of = fires.filter((fire) => fire['repeating_id'] === id)
        const [job] = rows(db, 'SELECT * FROM score_repeating WHERE id = ?', id)
        if (job!['enabled'] === 0) {
          // The third computer that went off in the middle of its work is its third failure in a row.
          expect(job!['paused_reason']).toMatch(
            /^It failed three times in a row\..*Score restarted/,
          )
          continue
        }
        const covered = of.reduce((sum, fire) => sum + Math.max(1, Number(fire['missed'])), 0)
        expect(covered).toBe(Math.floor((clock.now - T0) / (every * MIN)))
        expect(Date.parse(String(job!['next_run_at']))).toBeGreaterThan(clock.now)
        for (const fire of of) expect(fire['outcome'], String(fire['reason'])).not.toBe('waiting')
      }
      for (const task of rows(db, 'SELECT id, status, body, note FROM score_tasks')) {
        // The end of a plan waits for the person's look.
        const next = rows(
          db,
          'SELECT 1 FROM score_task_links WHERE depends_on = ?',
          String(task['id']),
        )
        expect(task['status']).toBe(next.length ? 'done' : 'review')
        // Its own words, and those of no other turn in the same chat.
        expect(task['note']).toBe(`Did ${String(task['body']).slice('Do '.length)}.`)
      }
      expect(rows(db, "SELECT id FROM runs WHERE status = 'running'")).toEqual([])
      expect(rows(db, "SELECT id FROM jobs WHERE is_default = 0 AND state != 'closed'")).toEqual([])
      seen.missed += fires.filter((fire) => fire['outcome'] === 'missed').length
      seen.started += started.length
      await at.close()
    }),
    { numRuns: 20, endOnFailure: true },
  )
  // It did reach what it is about.
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(2)
}, 120_000)
