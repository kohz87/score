import type { DatabaseSync } from 'node:sqlite'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, open, takesRow } from './db-helpers.ts'
import { storeAgent, storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.R3-13: the rehearsal of the `engine_changes` migration on a used database.

const AT = '2026-12-22T00:00:00.000Z'
const rowsOf = (sqlite: DatabaseSync) =>
  Object.fromEntries(
    (
      sqlite
        .prepare(
          "SELECT name FROM sqlite_schema WHERE type = 'table' AND name != 'schema_migrations' ORDER BY name",
        )
        .all() as { name: string }[]
    ).map(({ name }) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]),
  )

test('it adds one empty table and changes nothing else; its rows go with their room', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('engine_changes', 'before'))
  for (const id of ['room', 'other'])
    insertRow(sqlite, 'rooms', {
      ...{ id, name: id, kind: 'room', members: '["builder"]', created_at: AT, updated_at: AT },
    })
  storeAgent(db, 'builder', 'codex')
  storeProfile(db, 'reviewer', 'score')
  storeRun(db, 'run', 'builder', 'codex')
  const before = rowsOf(sqlite)
  const schema = () =>
    sqlite
      .prepare(
        "SELECT name, sql FROM sqlite_schema WHERE name NOT LIKE '%engine_changes%' ORDER BY name",
      )
      .all()
  const tables = schema()
  migrate(db, chainTo('engine_changes', 'with'))
  expect(rowsOf(sqlite)).toEqual({ ...before, engine_changes: [] })
  expect(schema()).toEqual(tables)
  expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  expect(sqlite.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }])

  const row = {
    ...{ room_id: 'room', agent_id: 'builder', after_message_id: 'm' },
    ...{ from_engine: 'codex', to_engine: 'score', changed_at: AT },
  }
  expect(takesRow(sqlite, 'engine_changes', { ...row, room_id: 'gone' })).toBe(false)
  expect(takesRow(sqlite, 'engine_changes', { ...row, to_engine: 'codex' })).toBe(false)
  insertRow(sqlite, 'engine_changes', row)
  insertRow(sqlite, 'engine_changes', { ...row, room_id: 'other' })
  expect(takesRow(sqlite, 'engine_changes', row)).toBe(false)
  sqlite.exec("DELETE FROM jobs WHERE room_id = 'room'; DELETE FROM rooms WHERE id = 'room'")
  expect(sqlite.prepare('SELECT room_id FROM engine_changes').all()).toEqual([{ room_id: 'other' }])
})
