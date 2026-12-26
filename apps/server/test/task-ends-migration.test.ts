import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { finishedTasks } from '../src/domain/score-tasks/finished.ts'
import { getTask, listTasks, oldPictures, project } from '../src/domain/score-tasks/rows.ts'
import { waitingRows } from '../src/domain/what-waits.ts'
import { chainTo, insertRow, migrationDir, open } from './db-helpers.ts'

// Migration task_ends (RT.U5-6, 7f): what stood on the board before the update stands there as before. Finished work stays until
// the person decides, what waited for a Start asks for it, and no phone rings for either.

const AT = '2026-12-20T00:00:00.000Z'
const NOW = '2026-12-25T00:00:00.000Z'

test('U5-6m: finished tasks from before stay up for a look, waiting ones ask for their Start, and nothing is closed', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('task_ends', 'before'))
  const old = (n: number, status: string, more: Record<string, string | number | null> = {}) => {
    insertRow(sqlite, 'task_projections', { id: `st_${n}`, detail: '{}', revision: 0 })
    insertRow(sqlite, 'score_tasks', {
      ...{ id: `st_${n}`, n, title: `Task ${n}`, body: '', status, assignee: 'builder' },
      ...{ created_by: 'you', origin: 'person', wanted: 1, revision: 0 },
      ...{ created_at: AT, updated_at: AT, ...more },
    })
  }
  old(1, 'review', { note: 'Painted it.', message_id: 'm1' })
  old(2, 'blocked', { note: 'Which one?' })
  old(3, 'done', { completed_at: AT })
  const held = { origin: 'agent', created_by: 'lead', wanted: 0 }
  old(4, 'todo', held)
  old(5, 'todo', held)
  old(6, 'todo', held)
  // Paused while it waited; started and stopped; put off by the person; its history says nothing of a press.
  old(7, 'scheduled', held)
  old(8, 'todo', { ...held, tries: 1 })
  old(9, 'todo', held)
  old(10, 'todo', held)
  const line = (n: number, at: number, kind: string, author: string) =>
    insertRow(sqlite, 'score_task_activity', { task_id: `st_${n}`, n: at, at: AT, author, kind, text: 'x' }) // prettier-ignore
  line(8, 1, 'start', 'you')
  line(8, 2, 'begin', 'score')
  line(8, 3, 'stop', 'you')
  line(9, 1, 'skipped', 'you')
  line(10, 1, 'comment', 'you')
  for (const [id, waits, rule] of [
    ['st_4', 1, 0],
    ['st_5', 1, 1],
    ['st_6', 0, 0],
    ['st_7', 1, 0],
    ['st_8', 1, 0],
    ['st_9', 1, 0],
    ['st_10', 1, 0],
  ] as const)
    insertRow(sqlite, 'passed_tasks', {
      ...{ task_id: id, agent_id: 'lead', room_id: 'r', job_id: 'j', chain_id: 'c' },
      ...{ message_id: 'm', held: waits, by_rule: rule },
    })

  migrate(db, migrationDir)

  const now = (n: number) => getTask(sqlite, `st_${n}`, NOW)!
  expect(now(1)).toMatchObject({
    column: 'in_review',
    need: { kind: 'check' },
    note: 'Painted it.',
  })
  expect(now(2)).toMatchObject({ column: 'needs_you', need: { kind: 'problem' } })
  expect(now(3)).toMatchObject({ column: 'done', need: null })
  expect(now(3).resultNew ?? false).toBe(false)
  expect(now(4)).toMatchObject({ column: 'needs_you', need: { kind: 'start' } })
  expect(now(5)).toMatchObject({ column: 'needs_you', need: { kind: 'start' } })
  for (const n of [7, 10])
    expect(now(n)).toMatchObject({ column: 'needs_you', need: { kind: 'start' } })
  for (const n of [8, 9]) expect(now(n)).toMatchObject({ column: 'planned', need: null })
  // Neither was held back: nobody is asked to start it.
  expect(now(6)).toMatchObject({ column: 'planned', need: null })
  // The board shows pictures of the rows; those that need the person, or that don't say when they start, are drawn anew.
  const ids = oldPictures(sqlite)
  expect(ids).toEqual(['st_1', 'st_2', ...[4, 5, 6, 7, 8, 9, 10].map((n) => `st_${n}`)])
  db.tx((tx) => ids.forEach((id) => project(tx, id, NOW)))
  sqlite.exec("DELETE FROM task_projections WHERE detail = '{}'")
  expect(
    listTasks(sqlite, { needsYou: true }, NOW)
      .map(({ id }) => id)
      .sort(),
  ).toEqual(['st_1', 'st_10', 'st_2', 'st_4', 'st_5', 'st_7'])
  // Counted as on the board; but no phone rings for the finished one because of an update.
  const waits = (quiet: number) =>
    waitingRows(sqlite, '')
      .filter((row) => row.quiet === quiet)
      .map(({ what, id }) => `${what} ${id}`)
      .sort()
  expect(waits(0)).toEqual([
    'blocked st_2',
    'done st_3',
    'start st_10',
    'start st_4',
    'start st_5',
    'start st_7',
  ])
  expect(waits(1)).toEqual(['review st_1'])
  // Reports count what is done, and only that.
  const window = { from: Date.parse(AT) - 1, to: Date.parse(NOW) }
  expect(finishedTasks(sqlite, window, new Set()).map(({ id }) => id)).toEqual(['st_3'])
  // Its opening is still known as Score's words, not the person's.
  expect(sqlite.prepare('SELECT * FROM task_openings').all()).toEqual([
    { message_id: 'm1', task_id: 'st_1' },
  ])
})
