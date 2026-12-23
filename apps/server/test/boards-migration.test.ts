import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import {
  BoardColourSchema,
  BoardItemKindSchema,
  BoardNameSchema,
  BoardNewItemSchema,
} from '@score/contract'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'
import { storeAgent, storeProfile, storeRun } from './engines/engines-helpers.ts'

// RT.U2-1: the tables of boards: the rehearsal on a used database, every CHECK with its counterexample, and the rules that
// the store and the browsers lean on (docs/invariants/v2-runtime.md, U2-1a to U2-1d).

/** An image has columns of its own: board-images-migration.test.ts. */
const KINDS = BoardItemKindSchema.options.filter((kind) => kind !== 'image')
const AT = '2026-12-23T00:00:00.000Z'
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()
const BY = { by_kind: 'person', by_id: 'you' }

const board = (id: string, change: Row = {}): Row => ({
  ...{ id, name: 'Release 2.4 plan', created_at: AT },
  ...change,
})
const item = (id: string, change: Row = {}): Row => ({
  ...{ id, board_id: 'plan', kind: 'sticky', x: 60, y: 90, w: 180, h: 80, colour: '#ffd666' },
  ...{ text: 'Draft notes', pos_seq: 1, text_seq: 1, layer: 1, layer_seq: 1, ...BY, ...change },
})
const link = (id: string, change: Row = {}): Row => ({
  ...{ id, board_id: 'plan', from_id: 'a', to_id: 'b', ...BY, ...change },
})
const stored = (seq: number, change: Row = {}): Row => ({
  ...{ board_id: 'plan', seq, change_id: `c${seq}`, change: '{"type":"delete"}', at: AT },
  ...{ ...BY, ...change },
})

/** Two boards with two items each, a connection on the first and three changes. */
function filled(): DatabaseSync {
  const db = open()
  migrate(db, migrationDir)
  const { sqlite } = db
  for (const id of ['plan', 'map']) {
    insertRow(sqlite, 'boards', board(id, { seq: 3 }))
    for (const name of ['a', 'b'])
      insertRow(sqlite, 'board_items', item(id === 'plan' ? name : `${name}2`, { board_id: id }))
  }
  insertRow(sqlite, 'board_links', link('l'))
  for (const seq of [1, 2, 3]) insertRow(sqlite, 'board_changes', stored(seq))
  return sqlite
}

test('a used database keeps every row and all it had, and gets four empty tables', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('boards', 'before'))
  storeProfile(db, 'builder', 'score')
  storeProfile(db, 'lead', 'hermes')
  storeAgent(db, 'designer', 'codex')
  storeRun(db, 'run', 'builder', 'score')
  insertRow(sqlite, 'rooms', {
    ...{ id: 'room', name: 'Room', kind: 'room', members: '["builder"]' },
    ...{ created_at: AT, updated_at: AT },
  })
  insertRow(sqlite, 'score_desks', { id: 'desk', desk: 'builder', started_at: AT })
  insertRow(sqlite, 'agent_folders', {
    ...{ agent_id: 'builder', folder: '/work/builder', inode: '7', born_ns: '9', made_at: AT },
  })
  const schema = () =>
    all(sqlite, 'SELECT type, name, sql FROM sqlite_schema ORDER BY type, name') as {
      type: string
      name: string
    }[]
  const rows = (names: string[]) =>
    names.map((name) => [name, all(sqlite, `SELECT * FROM "${name}"`)])
  const before = schema()
  const tables = before
    .filter(({ type, name }) => type === 'table' && name !== 'schema_migrations')
    .map(({ name }) => name)
  const kept = rows(tables)

  migrate(db, chainTo('boards', 'with'))
  expect(rows(tables)).toEqual(kept)
  const now = schema()
  const isNew = ({ name }: { name: string }) =>
    /^(?:sqlite_autoindex_)?boards?_|^boards$/.test(name)
  expect(now.filter((entry) => !isNew(entry))).toEqual(before)
  expect(now.filter(({ type, name }) => type !== 'index' && isNew({ name }))).toMatchObject(
    [
      ['table', 'board_changes'],
      ['table', 'board_items'],
      ['table', 'board_links'],
      ['table', 'boards'],
      ['trigger', 'board_changes_kept'],
      ['trigger', 'board_changes_once'],
      ['trigger', 'board_changes_stay'],
    ].map(([type, name]) => ({ type, name })),
  )
  for (const name of ['boards', 'board_items', 'board_links', 'board_changes'])
    expect(all(sqlite, `SELECT * FROM ${name}`), name).toEqual([])
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
  expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
})

test('each CHECK takes its limits and refuses what lies beyond', () => {
  const sqlite = filled()
  const items = (change: Row) => takesRow(sqlite, 'board_items', item('new', change))
  const changes = (change: Row) => takesRow(sqlite, 'board_changes', stored(4, change))
  const links = (change: Row) => takesRow(sqlite, 'board_links', link('new', change))
  const boards = (change: Row) => takesRow(sqlite, 'boards', board('new', change))
  const check = (
    takes: (change: Row) => boolean,
    column: string,
    yes: Row[''][],
    no: Row[''][],
  ) => {
    for (const value of yes) expect(takes({ [column]: value }), `${column} ${value}`).toBe(true)
    for (const value of no) expect(takes({ [column]: value }), `${column} ${value}`).toBe(false)
  }
  check(boards, 'name', ['x', 'x'.repeat(120)], ['', 'x'.repeat(121), null])
  check(boards, 'seq', [0, 1], [-1, null])
  check(items, 'kind', KINDS, ['circle', 'Sticky', '', null])
  for (const side of ['x', 'y']) check(items, side, [0, 20_000], [-1, 20_001, null])
  for (const side of ['w', 'h']) check(items, side, [20, 4_000], [19, 4_001, null])
  check(items, 'text', ['', 'x'.repeat(2_000)], ['x'.repeat(2_001), null])
  check(items, 'colour', ['#ffd666'], [null])
  for (const seq of ['pos_seq', 'text_seq', 'layer_seq']) check(items, seq, [1, 9], [0, -1, null])
  check(items, 'layer', [1, -1], [0, null])
  for (const takes of [items, links, changes]) {
    check(takes, 'by_kind', ['person', 'agent'], ['server', '', null])
    check(takes, 'by_id', ['you'], ['', null])
  }
  for (const takes of [items, links]) check(takes, 'deleted_seq', [null, 1], [0, -1])
  check(changes, 'seq', [4], [0, -1, null])
  check(changes, 'change_id', ['c4'], ['', null])
  check(changes, 'change', ['{}'], ['', '{', 'add', null])
  check(changes, 'before', [null, '{}'], ['', '{'])
  check(changes, 'undoes', [null, 1, 3], [0, -1, 4, 5])
  for (const takes of [items, links, changes]) check(takes, 'board_id', ['plan'], ['nowhere', null])
})

test('whatever card and name the contract takes, the tables take and give back', () => {
  const sqlite = filled()
  const place = fc.integer({ min: 0, max: 20_000 })
  const size = fc.integer({ min: 20, max: 4_000 })
  const text = fc.string({ unit: 'binary', maxLength: 40 })
  const cards = fc.record({
    ...{ x: place, y: place, w: size, h: size },
    ...{ kind: fc.constantFrom(...KINDS) },
    ...{ colour: fc.constantFrom(...BoardColourSchema.options) },
    text: fc.oneof(text, fc.constant('🎨'.repeat(1_000)), fc.constant('\0\ud800')),
  })
  fc.assert(
    fc.property(cards, text, (card, name) => {
      const { image, ...parsed } = BoardNewItemSchema.parse({ id: randomUUID(), ...card })
      expect(image).toBeUndefined()
      insertRow(sqlite, 'board_items', item(parsed.id, parsed))
      expect(
        sqlite
          .prepare('SELECT id, kind, x, y, w, h, colour, text FROM board_items WHERE id = ?')
          .get(parsed.id),
      ).toEqual(parsed)
      const named = BoardNameSchema.safeParse(name)
      if (!named.success) return
      sqlite.prepare("UPDATE boards SET name = ? WHERE id = 'plan'").run(named.data)
      expect(all(sqlite, "SELECT name FROM boards WHERE id = 'plan'")).toEqual([
        { name: named.data },
      ])
    }),
    { numRuns: 100 },
  )
})

test('one number and one change id are one row on a board, and free on another (U2-1a, U2-1b)', () => {
  const sqlite = filled()
  const takes = (change: Row) => takesRow(sqlite, 'board_changes', stored(4, change))
  // The trigger answers first; without it the keys do, as they would for a row it doesn't see.
  for (const guarded of [true, false]) {
    if (!guarded) sqlite.exec('DROP TRIGGER board_changes_once')
    const refused = guarded ? /cannot be replaced/ : /UNIQUE constraint failed/
    for (const twice of [stored(3, { change_id: 'other' }), stored(4, { change_id: 'c3' })])
      expect(() => insertRow(sqlite, 'board_changes', twice)).toThrow(refused)
    expect(takes({})).toBe(true)
    expect(takes({ board_id: 'map', seq: 3, change_id: 'c3' })).toBe(true)
  }
})

test('a stored change is never altered, whatever way is tried, and goes only with its board (U2-1c)', () => {
  const sqlite = filled()
  const rows = () => all(sqlite, 'SELECT * FROM board_changes')
  const before = rows()
  for (const { name } of all(sqlite, "SELECT name FROM pragma_table_info('board_changes')"))
    expect(
      () => sqlite.exec(`UPDATE board_changes SET ${String(name)} = ${String(name)}`),
      String(name),
    ).toThrow('cannot change')
  const values = "('plan', 3, 'c3', '{}', 'agent', 'builder', '')"
  const into = 'INTO board_changes (board_id, seq, change_id, change, by_kind, by_id, at) VALUES'
  for (const way of [
    `INSERT OR REPLACE ${into} ${values}`,
    `REPLACE ${into} ${values.replace("'c3'", "'new'")}`,
    `REPLACE ${into} ${values.replace('3', '9')}`,
    `INSERT ${into} ${values} ON CONFLICT (board_id, seq) DO UPDATE SET change = '{}'`,
  ])
    expect(() => sqlite.exec(way), way).toThrow('cannot be replaced')
  // No hidden row number, which would be one more key to replace by.
  expect(() => sqlite.exec('SELECT rowid FROM board_changes')).toThrow('no such column')
  for (const where of ['', ' WHERE seq = 3'])
    expect(() => sqlite.exec(`DELETE FROM board_changes${where}`)).toThrow('stay while the board')
  expect(rows()).toEqual(before)

  // A deleted board gives them up, in the order that its links between tables ask for.
  expect(() => sqlite.exec("DELETE FROM boards WHERE id = 'plan'")).toThrow(/FOREIGN KEY/)
  sqlite.exec(`UPDATE boards SET deleted_at = '${AT}' WHERE id = 'plan'`)
  expect(() => sqlite.exec('UPDATE board_changes SET run_id = NULL')).toThrow('cannot change')
  for (const table of ['board_changes', 'board_links', 'board_items'])
    sqlite.exec(`DELETE FROM ${table} WHERE board_id = 'plan'`)
  sqlite.exec("DELETE FROM boards WHERE id = 'plan'")
  expect(all(sqlite, 'SELECT id FROM boards')).toEqual([{ id: 'map' }])
})

test('a connection joins two different items of its own board, and they stay while it does (U2-1d)', () => {
  const sqlite = filled()
  const takes = (change: Row) => takesRow(sqlite, 'board_links', link('new', change))
  expect(takes({})).toBe(true)
  for (const wrong of [
    { from_id: 'a2' },
    { to_id: 'b2' },
    { board_id: 'map' },
    { to_id: 'a' },
    { from_id: 'nothing' },
    { to_id: null },
  ] as Row[])
    expect(takes(wrong), JSON.stringify(wrong)).toBe(false)
  for (const change of ["from_id = 'a2'", "to_id = 'a'", "board_id = 'map'"])
    expect(() => sqlite.exec(`UPDATE board_links SET ${change}`), change).toThrow(/constraint/)
  for (const change of ['DELETE FROM board_items', "UPDATE board_items SET board_id = 'map'"])
    expect(() => sqlite.exec(`${change} WHERE id = 'a'`), change).toThrow(/FOREIGN KEY/)
  // Marked as deleted, as the store does it, both stay.
  sqlite.exec("UPDATE board_items SET deleted_seq = 4 WHERE id = 'a'")
})

test('the colours are the prototype’s, all of them and no others', () => {
  const source = readFileSync(
    new URL('../../../docs/design/v2/prototype/make.js', import.meta.url),
    'utf8',
  )
  const seeds = source.slice(source.indexOf('s.board = {items:'), source.indexOf('s.apps ='))
  const page = source.slice(source.indexOf('ACT.badd ='), source.indexOf('// Apps'))
  const used = new Set(
    [...(seeds + page).matchAll(/\bcol: [^,]+/g)].flatMap(([text]) => text.match(/#[0-9a-f]{6}/g)!),
  )
  expect([...used].sort()).toEqual([...BoardColourSchema.options].sort())
})
