import fc from 'fast-check'
import { expect, test } from 'vitest'
import { taskAction } from '../../../src/domain/score-tasks/actions.ts'
import { finishedInHermes, finishedTasks } from '../../../src/domain/score-tasks/finished.ts'
import { taskKey } from '../../../src/domain/hermes-copy/map-task.ts'
import '../../helpers/fast-check-seed.ts'
import { migrated } from '../../engines/engines-helpers.ts'
import { at, make, T0, wipe } from './helpers.ts'

// RT.U1-36: Reports counts the finished tasks of both boards, each once.

const window = { from: T0, to: T0 + 100_000 }

test('U36-i: a finished task of Score’s board counts once, and a copy of one Hermes finished not again', () => {
  const db = migrated()
  const task = fc.record({
    done: fc.boolean(),
    after: fc.integer({ min: 0, max: 200 }),
    /** Copied from a task of Hermes that is there as done, as open, or not at all. */
    from: fc.constantFrom(null, 'done', 'todo', 'gone'),
  })
  fc.assert(
    fc.property(fc.array(task, { maxLength: 6 }), (all) => {
      wipe(db.sqlite)
      const ids = all.map(({ done, after, from }, n) => {
        const { id } = make(db)
        if (from)
          db.sqlite
            .prepare('UPDATE score_tasks SET origin_key = ? WHERE id = ?')
            .run(taskKey({ board: 'my:board', id: `h${n}` }), id)
        if (done)
          db.sqlite
            .prepare("UPDATE score_tasks SET status = 'done', completed_at = ? WHERE id = ?")
            .run(at(after), id)
        return id
      })
      const hermes = all.flatMap(({ from }, n) =>
        from === 'done' || from === 'todo'
          ? [{ id: `h${n}`, status: from, completedAt: from === 'done' ? T0 : null }]
          : [],
      )
      const found = finishedTasks(db.sqlite, window, finishedInHermes(hermes))
      expect(found.map(({ id }) => id).sort()).toEqual(
        ids
          .filter((_, n) => all[n]!.done && all[n]!.after <= 100 && all[n]!.from !== 'done')
          .sort(),
      )
      for (const one of found) expect(one).toMatchObject({ status: 'done', assignee: 'builder' })
    }),
    { numRuns: 60 },
  )
})

test('a task that a person took as done has its times and no review that nobody made', () => {
  const db = migrated()
  const { id } = make(db)
  db.tx((sqlite) => taskAction(sqlite, { taskId: id, action: 'complete' }, at(60)))
  const [found] = finishedTasks(db.sqlite, window, new Set())
  expect(found).toMatchObject({ id, title: 'Task', createdAt: T0, completedAt: T0 + 60_000 })
  expect(found!.events.map(({ kind }) => kind)).toEqual(['completed'])
})

test('work that was sent back, handed in again and taken: looked at, and not passed the first time', () => {
  const db = migrated()
  const { id } = make(db)
  const note = db.sqlite.prepare(
    "INSERT INTO score_task_activity (task_id, n, at, author, kind, text) VALUES (?, ?, ?, 'you', ?, '')",
  )
  const lines = ['finish', 'request_changes', 'finish', 'complete']
  lines.forEach((kind, n) => note.run(id, 100 + n, at(10 + n), kind))
  db.sqlite
    .prepare("UPDATE score_tasks SET status = 'done', completed_at = ? WHERE id = ?")
    .run(at(13), id)
  const [found] = finishedTasks(db.sqlite, window, new Set())
  expect(found!.events.map(({ kind }) => kind)).toEqual([
    ...['review_requested', 'changes_requested', 'review_requested', 'completed'],
  ])
})

test('RT.U1-40: a task that is opened again is no finished one until it is done again, and then it counts once', () => {
  const db = migrated()
  const { id } = make(db)
  const act = (action: 'complete' | 'reopen', seconds: number) =>
    db.tx((sqlite) => taskAction(sqlite, { taskId: id, action }, at(seconds)))
  act('complete', 10)
  act('reopen', 20)
  expect(finishedTasks(db.sqlite, window, new Set())).toEqual([])
  act('complete', 30)
  const [found, more] = finishedTasks(db.sqlite, window, new Set())
  expect(more).toBeUndefined()
  expect(found).toMatchObject({ completedAt: T0 + 30_000 })
  expect(found!.events.map(({ kind }) => kind)).toEqual(['completed', 'completed'])
})

test('RT.U1-40: finished work that a person puts back in To do was looked at and didn’t pass', () => {
  const db = migrated()
  const { id } = make(db)
  const note = db.sqlite.prepare(
    "INSERT INTO score_task_activity (task_id, n, at, author, kind, text) VALUES (?, ?, ?, 'you', ?, '')",
  )
  const lines = ['finish', 'reopen', 'complete']
  lines.forEach((kind, n) => note.run(id, 100 + n, at(10 + n), kind))
  db.sqlite
    .prepare("UPDATE score_tasks SET status = 'done', completed_at = ? WHERE id = ?")
    .run(at(12), id)
  const [found] = finishedTasks(db.sqlite, window, new Set())
  expect(found!.events.map(({ kind }) => kind)).toEqual([
    ...['review_requested', 'changes_requested', 'completed'],
  ])
})
