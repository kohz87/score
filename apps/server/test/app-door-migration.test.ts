import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { migrate, type ScoreDb } from '../src/db/index.ts'
import { taskAction } from '../src/domain/score-tasks/actions.ts'
import { getTask } from '../src/domain/score-tasks/rows.ts'
import { createTask, type NewTask } from '../src/domain/score-tasks/store.ts'
import { chainTo, migrationDir, open } from './db-helpers.ts'

// Migration app_door on a home of v2 as it is today (decisions 230 and 232): the tasks there, with what they need, are as they
// were, and the home ends with the same tables as a new one.

const NOW = '2026-12-26T00:00:00.000Z'
const tables = (sqlite: DatabaseSync) =>
  sqlite
    .prepare(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ) // prettier-ignore
    .all()
    .map(({ name }) => String(name))
const schema = (sqlite: DatabaseSync) =>
  sqlite.prepare('SELECT type, name, sql FROM sqlite_schema ORDER BY type, name').all()

/** A task in each state a person meets, made as Score makes them. */
function fill(db: ScoreDb): string[] {
  const make = (more: Partial<NewTask>) =>
    db.tx((sqlite) => createTask(sqlite, { title: 'Task', createdBy: 'you', origin: 'person', assignee: 'builder', wanted: false, ...more }, NOW).task.id) // prettier-ignore
  const act = (taskId: string, action: 'complete' | 'block' | 'comment', text: string) =>
    db.tx((sqlite) => taskAction(sqlite, { taskId, action, text }, NOW))
  const done = make({ title: 'Compare the plans' })
  act(done, 'complete', 'Plan B is cheaper.')
  const asks = make({ createdBy: 'lead', origin: 'agent', asksStart: 'outside', dependsOn: [done] })
  act(asks, 'comment', 'Only for this year')
  const stuck = make({})
  act(stuck, 'block', 'Which year?')
  const later = make({ wanted: true, when: { at: '2027-01-02T09:00:00.000Z', timezone: 'UTC' } })
  return [done, asks, stuck, later]
}

test('a home at 0159 with tasks keeps every row, and a new one gets the same tables', () => {
  const db = open()
  migrate(db, chainTo('app_door', 'before'))
  expect(tables(db.sqlite)).not.toContain('phones')
  const ids = fill(db)
  // The tables of that day: a later migration may add its own.
  const old = tables(db.sqlite).filter((name) => !/migration/.test(name))
  const rows = () => old.map((name) => [name, db.sqlite.prepare(`SELECT * FROM "${name}"`).all()])
  const pictures = () => ids.map((id) => getTask(db.sqlite, id, NOW))
  const before = JSON.stringify([rows(), pictures()])
  expect(pictures().map((task) => task!.need?.kind ?? null)).toEqual([null, 'start', 'problem', null]) // prettier-ignore

  migrate(db, migrationDir)
  expect(JSON.stringify([rows(), pictures()])).toBe(before)
  expect(db.sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(db.sqlite.prepare('SELECT is_on, port FROM phone_door').all()).toEqual([{ is_on: 0, port: 8797 }]) // prettier-ignore

  const fresh = open()
  migrate(fresh, migrationDir)
  expect(schema(db.sqlite)).toEqual(schema(fresh.sqlite))
  // Started again, nothing is left to do.
  migrate(db, migrationDir)
  expect(JSON.stringify([rows(), pictures()])).toBe(before)
})
