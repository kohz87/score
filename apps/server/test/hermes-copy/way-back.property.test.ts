import fc from 'fast-check'
import { expect, test } from 'vitest'
import { openCopies } from '../../src/domain/hermes-copy/copy-notes.ts'
import { originalOfKey, taskKey } from '../../src/domain/hermes-copy/map-task.ts'
import { previewReturn } from '../../src/domain/hermes-copy/back.ts'
import { getJob, moveJob, patchRepeating } from '../../src/domain/repeating/store.ts'
import { taskAction } from '../../src/domain/score-tasks/actions.ts'
import { listTasks } from '../../src/domain/score-tasks/rows.ts'
import { patchTask } from '../../src/domain/score-tasks/store.ts'
import '../helpers/fast-check-seed.ts'
import { hermesJob, hermesTask } from './copied-work-helpers.ts'
import { scoreHasWork, withMoveWorld } from './move-helpers.ts'

// What the way back does to work that came along, and what it says of it.

scoreHasWork()
const now = () => new Date().toISOString()

const task = fc.record({
  /** On hold in Hermes, or waiting there for another reason. */
  status: fc.constantFrom('scheduled', 'todo', 'blocked'),
  board: fc.constantFrom('main', 'side'),
  then: fc.constantFrom('left', 'done', 'archived'),
  whose: fc.constantFrom('lead', 'reviewer'),
})
const job = fc.record({ on: fc.boolean(), whose: fc.constantFrom('lead', 'reviewer') })

test('R7-4f: it names each copied task that isn’t done, whose it is and what lets go of a held one, and turns off its own jobs alone', async () => {
  const seen = { open: 0, held: 0, off: 0, theirs: 0 }
  await fc.assert(
    fc.asyncProperty(
      fc.array(task, { maxLength: 5 }),
      fc.array(job, { maxLength: 4 }),
      async (tasks, jobs) => {
        await withMoveWorld(['lead', 'reviewer'], async ({ db, hermes, move, back }) => {
          await move('reviewer')
          hermes.set('lead', {
            tasks: tasks.map(({ status, board }, n) =>
              hermesTask({
                ...{ id: `t_${n}`, title: `Task ${n}`, status, board },
                assignee: 'lead',
              }),
            ),
            jobs: jobs.map((_, n) => hermesJob({ id: `job-${n}`, name: `Job ${n}` })),
          })
          await move('lead')
          const copies = listTasks(db.sqlite, {}, now())
          const idOf = (n: number) => copies.find(({ title }) => title === `Task ${n}`)!.id
          const jobId = (n: number) =>
            String(
              db.sqlite.prepare('SELECT id FROM score_repeating WHERE title = ?').get(`Job ${n}`)![
                'id'
              ],
            )
          for (const [n, { then, whose }] of tasks.entries())
            db.tx((sqlite) => {
              if (whose !== 'lead') patchTask(sqlite, idOf(n), { assignee: whose }, now())
              if (then !== 'left')
                taskAction(
                  sqlite,
                  { taskId: idOf(n), action: then === 'done' ? 'complete' : 'archive' },
                  now(),
                )
            })
          for (const [n, { on, whose }] of jobs.entries())
            db.tx((sqlite) => {
              if (whose !== 'lead') moveJob(sqlite, jobId(n), whose, now())
              patchRepeating(sqlite, jobId(n), { enabled: on }, now())
            })

          const said = previewReturn(db.sqlite, 'lead').back!
          expect(back('lead').changed.back).toEqual(said)
          const open = tasks.flatMap((one, n) => (one.then === 'left' ? [{ ...one, n }] : []))
          expect(said.openTasks.map(({ title, agentId }) => [title, agentId]).sort()).toEqual(
            open.map(({ n, whose }) => [`Task ${n}`, whose]).sort(),
          )
          const commands = said.commands.map(({ command }) => command)
          const held = open.filter(({ status }) => status === 'scheduled')
          expect(commands.filter((line) => line.includes('kanban')).sort()).toEqual(
            held
              .map(({ n, board }) => `hermes -p default kanban --board ${board} unblock t_${n}`)
              .sort(),
          )
          const own = jobs.flatMap(({ on, whose }, n) => (on && whose === 'lead' ? [n] : []))
          expect([...said.jobsOff].sort()).toEqual(own.map((n) => `Job ${n}`))
          for (const [n, { on, whose }] of jobs.entries()) {
            expect(getJob(db.sqlite, jobId(n))!.enabled).toBe(on && whose !== 'lead')
            // One that goes on here with another agent isn't to be turned on there as well.
            expect(commands.includes(`hermes -p lead cron resume job-${n}`)).toBe(
              !(on && whose !== 'lead'),
            )
          }
          seen.open += open.length
          seen.held += held.length
          seen.off += own.length
          seen.theirs += jobs.filter(({ on, whose }) => on && whose !== 'lead').length
        })
      },
    ),
    { numRuns: 25 },
  )
  for (const [what, n] of Object.entries(seen)) expect(n, what).toBeGreaterThan(3)
}, 60_000)

test('a copy noted before Score knew what was on hold: its command comes too, with an "if"', async () => {
  await withMoveWorld(['lead'], async ({ db, hermes, move }) => {
    hermes.set('lead', { tasks: [hermesTask({ id: 't_1', assignee: 'lead' })] })
    await move('lead')
    db.sqlite.exec(
      "UPDATE command_intents SET payload = json_remove(payload, '$.held') WHERE kind = 'hermes-copy'",
    )
    expect(openCopies(db.sqlite, 'lead')).toMatchObject([{ held: undefined }])
    expect(previewReturn(db.sqlite, 'lead').back!.commands[0]).toEqual({
      command: 'hermes -p default kanban --board main unblock t_1',
      why: expect.stringContaining('if you held it for the move') as string,
    })
  })
})

test('the key of a copy leads back to its original, whatever its board is called', () => {
  fc.assert(
    fc.property(fc.string(), fc.string(), (board, id) => {
      expect(originalOfKey(taskKey({ board, id }))).toEqual({ board, id })
    }),
  )
  expect(originalOfKey('other:1')).toBeNull()
})
