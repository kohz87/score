import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  APP_HTML_MAX_BYTES,
  APP_TOKENS_PER_DAY,
  AppDataValueSchema,
  AppNameSchema,
  AppStateValueSchema,
  AppVersionStateSchema,
} from '@score/contract'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.U3-2: the tables of apps: the rehearsal on a used database, every CHECK with its counterexample, and the rules that
// hold whatever the store does (docs/invariants/v2-runtime.md, U3-2a to U3-2c).

const AT = '2026-12-23T00:00:00.000Z'
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
const page = (text: string) => ({
  html: text,
  sha256: createHash('sha256').update(text).digest('hex'),
})
const version = (n: number, change: Row = {}): Row => ({
  ...{ app_id: 'timer', n, ...page(`<p>${n}</p>`), by_kind: 'person', by_id: 'you' },
  ...{ made_at: AT, state: 'accepted', ...change },
})
const app = (id: string, change: Row = {}): Row => ({
  ...{ id, name: id, current_version: 1, created_at: AT, updated_at: AT, ...change },
})
const call = (id: string, change: Row = {}): Row => ({
  ...{ id, app_id: 'timer', day: '2026-12-23', status: 'done', reserved_tokens: 9, tokens: 7 },
  ...{ provider: 'local', model: 'small', at: AT, ended_at: AT, ...change },
})
/** As the store makes one: the version, then the app that names it, in one transaction. */
function make(sqlite: DatabaseSync, id: string, change: Row = {}) {
  sqlite.exec('BEGIN')
  insertRow(sqlite, 'app_versions', version(1, { app_id: id }))
  insertRow(sqlite, 'apps', app(id, change))
  sqlite.exec('COMMIT')
}
/** Two apps; the first has an accepted, a declined and a waiting version and runs the first. */
function filled(): DatabaseSync {
  const db = open()
  migrate(db, migrationDir)
  const { sqlite } = db
  for (const id of ['timer', 'dashboard']) make(sqlite, id)
  insertRow(sqlite, 'app_versions', version(2, { state: 'declined' }))
  insertRow(sqlite, 'app_versions', version(3, { by_kind: 'agent', by_id: 'designer', state: 'waiting' })) // prettier-ignore
  return sqlite
}

test('a used database keeps every row and all it had, and gets three empty tables', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('apps', 'before'))
  storeProfile(db, 'builder', 'score')
  storeRun(db, 'run', 'builder', 'score')
  insertRow(sqlite, 'rooms', {
    ...{ id: 'room', name: 'Room', kind: 'room', members: '["builder"]' },
    ...{ created_at: AT, updated_at: AT },
  })
  insertRow(sqlite, 'boards', { id: 'plan', name: 'Plan', created_at: AT })
  const schema = () =>
    all(sqlite, 'SELECT type, name, sql FROM sqlite_schema ORDER BY type, name') as {
      type: string
      name: string
    }[]
  const before = schema()
  const tables = before
    .filter(({ type, name }) => type === 'table' && name !== 'schema_migrations')
    .map(({ name }) => name)
  const rows = () => tables.map((name) => [name, all(sqlite, `SELECT * FROM "${name}"`)])
  const kept = rows()

  migrate(db, chainTo('apps', 'with'))
  expect(rows()).toEqual(kept)
  const had = new Set(before.map(({ name }) => name))
  const now = schema()
  expect(now.filter(({ name }) => had.has(name))).toEqual(before)
  const added = now.filter(({ name }) => !had.has(name) && !name.startsWith('sqlite_'))
  expect(added.map(({ type, name }) => `${type} ${name}`)).toEqual([
    'index app_calls_day',
    ...['app_calls', 'app_versions', 'apps'].map((name) => `table ${name}`),
    ...['app_versions_begin', 'app_versions_kept', 'app_versions_stay'].map((name) => `trigger ${name}`), // prettier-ignore
    ...['apps_begin', 'apps_change', 'apps_kept'].map((name) => `trigger ${name}`),
  ])
  for (const name of ['apps', 'app_versions', 'app_calls'])
    expect(all(sqlite, `SELECT * FROM ${name}`), name).toEqual([])
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
  expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
})

test('each CHECK takes its limits and refuses what lies beyond', () => {
  const sqlite = filled()
  insertRow(sqlite, 'app_versions', version(4))
  type Value = Row[string]
  const check = (table: string, row: Row, column: string, yes: Value[], no: Value[]) => {
    for (const [values, taken] of [
      [yes, true],
      [no, false],
    ] as const)
      for (const value of values)
        expect(takesRow(sqlite, table, { ...row, [column]: value }), `${table}.${column} ${String(value).slice(0, 40)}`).toBe(taken) // prettier-ignore
  }
  const json = (bytes: number) => `"${'x'.repeat(bytes - 2)}"`

  // A free version to begin with, whose app comes only now.
  sqlite.exec('BEGIN')
  insertRow(sqlite, 'app_versions', version(1, { app_id: 'new' }))
  const apps = app('new')
  check('apps', apps, 'name', ['x', 'x'.repeat(80)], ['', 'x'.repeat(81), null])
  check('apps', apps, 'refresh', ['"on_open"', '{"job":"j"}'], ['never', '', null])
  check('apps', apps, 'from_file', [null, '{}'], ['x'])
  check('apps', apps, 'tokens_per_day', [1, 100_000_000], [0, -1, 100_000_001, null])
  check('apps', apps, 'money_per_day', [null, 0.01, 10_000], [0, -1, 10_000.01])
  check('apps', apps, 'state', [null, '{}', json(65_536)], ['', '{', json(65_537)])
  check('apps', apps, 'model', [null], ['small'])
  check('apps', apps, 'model_provider', [null], ['local'])
  check('apps', { ...apps, model: 'small' }, 'model_provider', ['local'], [null])
  const data = { ...apps, data_at: AT, data_by: 'designer' }
  check('apps', data, 'data', ['null', json(1_048_576)], [null, '', '{', json(1_048_577)])
  for (const column of ['data_at', 'data_by']) check('apps', { ...data, data: '1' }, column, ['x'], [null]) // prettier-ignore
  sqlite.exec('ROLLBACK')
  // The rule about a new app comes before the CHECK, so this one is asked of an app that is there.
  sqlite.exec("UPDATE apps SET asks_model = 1 WHERE id = 'timer'")
  for (const value of ['2', '-1', 'NULL'])
    expect(() => sqlite.exec(`UPDATE apps SET asks_model = ${value}`), value).toThrow('constraint failed') // prettier-ignore

  const next = version(5)
  check('app_versions', next, 'by_kind', ['person'], ['server', '', null])
  check('app_versions', next, 'by_id', ['you'], ['', null])
  check('app_versions', next, 'state', AppVersionStateSchema.options, ['running', '', null])
  check('app_versions', next, 'sha256', ['0'.repeat(64)], ['0'.repeat(63), '0'.repeat(65), 'A'.repeat(64), null]) // prettier-ignore
  check('app_versions', next, 'html', ['', 'x'.repeat(APP_HTML_MAX_BYTES), 'ä'.repeat(APP_HTML_MAX_BYTES / 2)], ['x'.repeat(APP_HTML_MAX_BYTES + 1), `\0${'x'.repeat(APP_HTML_MAX_BYTES)}`, null]) // prettier-ignore

  const done = call('new')
  const [asked, failed, unknown] = [
    call('new', { status: 'reserved', tokens: null, ended_at: null }),
    call('new', { status: 'failed', tokens: null }),
    call('new', { status: 'unknown', tokens: null }),
  ]
  for (const row of [done, asked, failed, unknown])
    expect(takesRow(sqlite, 'app_calls', row)).toBe(true)
  check('app_calls', done, 'status', ['done', 'failed', 'unknown'], ['reserved', 'open', '', null])
  check('app_calls', done, 'day', ['2026-01-31'], ['2026-1-31', '2026-01-31T00:00', '', null])
  check('app_calls', done, 'reserved_tokens', [1], [0, -1, null])
  check('app_calls', done, 'tokens', [0, 99], [-1, null])
  for (const column of ['reserved_usd', 'cost_usd']) check('app_calls', done, column, [null, 0, 0.5], [-0.1]) // prettier-ignore
  for (const row of [done, failed, unknown]) check('app_calls', row, 'ended_at', [AT], [null])
  check('app_calls', asked, 'ended_at', [null], [AT])
  check('app_calls', asked, 'tokens', [null], [0])
  check('app_calls', asked, 'cost_usd', [null], [0])
})

test('what the contract takes as a name, data or state the table takes and gives back', () => {
  const sqlite = filled()
  const set = sqlite.prepare("UPDATE apps SET name = ?, data = ?, data_at = '', data_by = 'designer', state = ? WHERE id = 'timer'") // prettier-ignore
  const get = sqlite.prepare("SELECT name, data, state FROM apps WHERE id = 'timer'")
  const deep = JSON.parse('['.repeat(100) + ']'.repeat(100)) as unknown
  const value = fc.oneof(fc.jsonValue({ stringUnit: 'binary' }), fc.constantFrom(deep, '\0\ud800'))
  fc.assert(
    fc.property(
      fc.string({ unit: 'binary', maxLength: 90 }),
      value,
      value,
      (typed, data, state) => {
        // prettier-ignore
        const name = AppNameSchema.safeParse(typed)
        if (!name.success) return
        const read = [AppDataValueSchema.parse(data), AppStateValueSchema.parse(state)]
        set.run(name.data, JSON.stringify(read[0]), JSON.stringify(read[1]))
        const row = get.get() as { name: string; data: string; state: string }
        expect(row.name).toBe(name.data)
        expect([JSON.parse(row.data), JSON.parse(row.state)]).toEqual(read)
      },
    ),
    { numRuns: 200 },
  )
})

const CHANGES = {
  ...{ app_id: "'dashboard'", n: '9', html: "'new'", sha256: `'${'0'.repeat(64)}'` },
  ...{ by_kind: "'person'", by_id: "'builder'", run_id: "'run'", note: "'x'", made_at: "'later'" },
}
test('a version never changes, whatever way is tried, but for being accepted or declined once (U3-2a)', () => {
  const sqlite = filled()
  const rows = () => all(sqlite, 'SELECT rowid, * FROM app_versions')
  const before = rows()
  const columns = all(sqlite, "SELECT name FROM pragma_table_info('app_versions')")
  expect(Object.keys({ ...CHANGES, state: '' }).sort()).toEqual(columns.map(({ name }) => name).sort()) // prettier-ignore
  const waiting = "WHERE app_id = 'timer' AND n = 3"
  // Also together with the one change that is allowed, and by the hidden row number, which would take another row away.
  for (const [column, value] of Object.entries({ ...CHANGES, rowid: '1' }))
    for (const more of ['', ", state = 'accepted'"])
      for (const or of ['', 'OR REPLACE'])
        expect(() => sqlite.exec(`UPDATE ${or} app_versions SET ${column} = ${value}${more} ${waiting}`), column).toThrow('cannot change') // prettier-ignore
  for (const n of [1, 2])
    for (const state of AppVersionStateSchema.options)
      expect(() => sqlite.exec(`UPDATE app_versions SET state = '${state}' WHERE app_id = 'timer' AND n = ${n}`)).toThrow('cannot change') // prettier-ignore
  const into = 'INTO app_versions (rowid, app_id, n, html, sha256, by_kind, by_id, made_at, state) VALUES' // prettier-ignore
  const values = (rowid: number, id: string, n: number) =>
    `(${rowid}, '${id}', ${n}, 'new', '${'0'.repeat(64)}', 'person', 'you', '', 'accepted')`
  for (const way of [
    `INSERT OR REPLACE ${into} ${values(99, 'timer', 1)}`,
    `REPLACE ${into} ${values(1, 'timer', 4)}`,
    `INSERT ${into} ${values(99, 'timer', 3)} ON CONFLICT DO UPDATE SET html = 'new'`,
  ])
    expect(() => sqlite.exec(way), way).toThrow('counted up by one')
  expect(rows()).toEqual(before)

  for (const state of ['accepted', 'declined']) {
    sqlite.exec('SAVEPOINT one')
    sqlite.exec(`UPDATE app_versions SET state = '${state}' ${waiting}`)
    expect(() => sqlite.exec(`UPDATE app_versions SET state = 'waiting' ${waiting}`)).toThrow('cannot change') // prettier-ignore
    sqlite.exec('ROLLBACK TO one; RELEASE one')
  }
})

test('numbers count up by one and none is given twice; a version of an agent begins as waiting', () => {
  const sqlite = filled()
  const add = (change: Row) => () => insertRow(sqlite, 'app_versions', version(4, change))
  for (const n of [1, 3, 5, 9]) expect(add({ n }), String(n)).toThrow('counted up by one')
  for (const state of ['accepted', 'declined'])
    expect(add({ by_kind: 'agent', by_id: 'designer', state })).toThrow('waits for a person')
  add({ by_kind: 'agent', by_id: 'designer', state: 'waiting' })()
  // The running one and the newest stay; the ones between may go, and their numbers with them.
  const remove = (n: number) => () => sqlite.exec(`DELETE FROM app_versions WHERE app_id = 'timer' AND n = ${n}`) // prettier-ignore
  for (const n of [1, 4]) expect(remove(n)).toThrow('stay')
  remove(2)()
  remove(3)()
  expect(add({ n: 3 })).toThrow('counted up by one')
  add({ n: 5 })()
})

test('the running version of an app is there and accepted, whatever way is tried (U3-2b)', () => {
  const sqlite = filled()
  const holds = () =>
    all(
      sqlite,
      `SELECT id FROM apps LEFT JOIN app_versions v ON v.app_id = id AND n = current_version
       WHERE v.state IS NOT 'accepted'`,
    )
  const set =
    (value: string, id = 'timer') =>
    () =>
      sqlite.exec(`UPDATE apps SET current_version = ${value} WHERE id = '${id}'`)
  for (const value of ['2', '3', '4', '0']) expect(set(value), value).toThrow('an accepted one')
  expect(set('NULL')).toThrow()
  // Accepted, but of the other app.
  sqlite.exec("UPDATE app_versions SET state = 'accepted' WHERE n = 3")
  expect(set('3', 'dashboard')).toThrow('an accepted one')
  set('3')()
  set('1')()
  expect(() => insertRow(sqlite, 'apps', app('new'))).toThrow('an accepted one')
  for (const state of ['waiting', 'declined']) {
    sqlite.exec('BEGIN')
    insertRow(sqlite, 'app_versions', version(1, { app_id: 'new', state }))
    expect(() => insertRow(sqlite, 'apps', app('new')), state).toThrow('an accepted one')
    sqlite.exec('ROLLBACK')
  }
  for (const way of [
    "UPDATE apps SET id = 'new' WHERE id = 'timer'",
    "UPDATE OR REPLACE apps SET id = 'timer' WHERE id = 'dashboard'",
    "UPDATE OR REPLACE apps SET rowid = 1 WHERE id = 'dashboard'",
  ])
    expect(() => sqlite.exec(way), way).toThrow('keeps its id')
  for (const row of [app('timer'), { ...app('new'), rowid: 1 }]) {
    const names = Object.keys(row)
    const add = `REPLACE INTO apps (${names.join()}) VALUES (${names.map(() => '?').join()})`
    expect(() => sqlite.prepare(add).run(...Object.values(row))).toThrow('cannot be replaced')
  }
  // A version alone, without its app, doesn't last.
  expect(() => insertRow(sqlite, 'app_versions', version(1, { app_id: 'alone' }))).toThrow(/FOREIGN KEY/) // prettier-ignore
  expect(holds()).toEqual([])

  // Only an app that was marked goes, and all its versions with it; what it cost stays.
  insertRow(sqlite, 'app_calls', call('c'))
  expect(() => sqlite.exec('DELETE FROM apps')).toThrow('marked as deleted first')
  sqlite.exec(`UPDATE apps SET deleted_at = '${AT}' WHERE id = 'timer'`)
  expect(() => sqlite.exec('DELETE FROM app_versions')).toThrow('stay')
  sqlite.exec("DELETE FROM apps WHERE id = 'timer'")
  expect(all(sqlite, 'SELECT app_id, n FROM app_versions')).toEqual([{ app_id: 'dashboard', n: 1 }])
  expect(all(sqlite, 'SELECT id FROM app_calls')).toEqual([{ id: 'c' }])
  expect(holds()).toEqual([])
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
})

test('a new app asks no model and has the limit of the contract (U3-2c)', () => {
  const sqlite = filled()
  expect(
    all(
      sqlite,
      "SELECT asks_model, tokens_per_day, money_per_day, refresh, data FROM apps WHERE id = 'timer'",
    ),
  ).toEqual([
    // prettier-ignore
    { asks_model: 0, tokens_per_day: APP_TOKENS_PER_DAY, money_per_day: null, refresh: '"never"', data: null }, // prettier-ignore
  ])
  // Not even when the store says otherwise.
  expect(() => make(sqlite, 'new', { asks_model: 1 })).toThrow('does not ask a model')
})
