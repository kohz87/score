import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { boardImageSize, BoardNewItemSchema } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { migrate } from '../src/db/index.ts'
import { chainTo, insertRow, migrationDir, open, takesRow, type Row } from './db-helpers.ts'

// RT.U2-8, migration 0136: the table of cards is rebuilt for images. A filled database keeps every row and every rule; an image
// has its file, its own size and nothing half; and a file that a card names can't be taken away (U2-8b).

const AT = '2026-12-23T00:00:00.000Z'
const BY = { by_kind: 'person', by_id: 'you' }
const all = (sqlite: DatabaseSync, sql: string) => sqlite.prepare(sql).all()

const media = (id: string): Row => ({
  ...{ id, sha256: id.repeat(64).slice(0, 64), content_type: 'image/png', size: 9 },
  ...{ created_at: AT, last_used_at: AT, refs: 0 },
})
const card = (id: string, change: Row = {}): Row => ({
  ...{ id, board_id: 'plan', kind: 'sticky', x: 60, y: 90, w: 180, h: 80, colour: '#ffd666' },
  ...{ text: 'Draft notes', pos_seq: 1, text_seq: 1, layer: 1, layer_seq: 1, ...BY, ...change },
})
const image = (id: string, change: Row = {}): Row =>
  card(id, { kind: 'image', media_id: 'a', image_w: 1_600, image_h: 900, size_seq: 1, ...change })

/** Two boards, one of them deleted, with cards of every kind, deleted ones too, connections and changes. */
function fill(sqlite: DatabaseSync) {
  for (const [id, deleted] of [
    ['plan', null],
    ['old', AT],
  ] as const) {
    insertRow(sqlite, 'boards', { id, name: id, seq: 9, created_at: AT, deleted_at: deleted })
    for (let at = 0; at < 60; at++)
      insertRow(sqlite, 'board_items', {
        ...card(`${id}-${(at * 7) % 60}`, {
          board_id: id,
          kind: ['sticky', 'box', 'frame'][at % 3]!,
        }),
        ...{
          x: at,
          y: 20_000 - at,
          w: 20 + at,
          h: 4_000 - at,
          text: at % 5 ? `Card ${at} 🎨` : '',
        },
        ...{
          pos_seq: at + 1,
          text_seq: at + 2,
          layer: at % 2 ? at + 1 : -at - 1,
          layer_seq: at + 3,
        },
        ...{ by_kind: at % 4 ? 'person' : 'agent', by_id: at % 4 ? 'you' : 'builder' },
        deleted_seq: at % 6 ? null : at + 4,
      })
    for (let at = 0; at < 50; at++)
      insertRow(sqlite, 'board_links', {
        ...{ id: `${id}-l${at}`, board_id: id, from_id: `${id}-${at}`, to_id: `${id}-${at + 1}` },
        ...{ ...BY, deleted_seq: at % 7 ? null : 9 },
      })
    for (let seq = 1; seq <= 9; seq++)
      insertRow(sqlite, 'board_changes', {
        ...{ board_id: id, seq, change_id: `c${seq}`, change: '{"type":"delete"}', at: AT, ...BY },
      })
  }
}
type Entry = { type: string; name: string; tbl_name: string; sql: string | null }
const schema = (sqlite: DatabaseSync) =>
  all(
    sqlite,
    'SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name',
  ) as unknown as Entry[]

test('a filled database keeps every row, index, trigger and foreign key; only the cards’ table is another one', () => {
  const db = open()
  const { sqlite } = db
  migrate(db, chainTo('board_images', 'before'))
  fill(sqlite)
  insertRow(sqlite, 'media', media('a'))
  const before = schema(sqlite)
  const tables = before.filter(({ type, name }) => type === 'table' && name !== 'schema_migrations')
  const columns = all(sqlite, "SELECT name FROM pragma_table_info('board_items')").map(
    ({ name }) => name,
  )
  /** With the hidden row numbers, where a table has them. */
  const rows = () =>
    tables.map(({ name }) => {
      if (name === 'board_items')
        return [
          name,
          all(sqlite, `SELECT rowid, ${columns.join()} FROM board_items ORDER BY rowid`),
        ]
      return [name, all(sqlite, `SELECT * FROM "${name}"`)]
    })
  const keys = () =>
    tables.map(({ name }) => [
      name,
      all(
        sqlite,
        `SELECT "from", "to", "table" FROM pragma_foreign_key_list('${name}') ORDER BY id, seq`,
      ),
    ])
  const [kept, keysBefore] = [rows(), keys()]
  expect((kept.find(([name]) => name === 'board_items')![1] as unknown[]).length).toBe(120)

  migrate(db, chainTo('board_images', 'with'))
  expect(rows()).toEqual(kept)
  // The foreign keys of the connections still lead to the cards; the cards have one more.
  const cardKeys = (list: unknown[]) => [{ from: 'media_id', to: 'id', table: 'media' }, ...list]
  expect(keys()).toEqual(
    keysBefore.map(([name, list]) => [
      name,
      name === 'board_items' ? cardKeys(list as unknown[]) : list,
    ]),
  )
  const mine = ({ name }: Entry) => name === 'board_items' || name === 'board_items_media'
  expect(schema(sqlite).filter((one) => !mine(one))).toEqual(before.filter((one) => !mine(one)))
  expect(
    schema(sqlite)
      .filter(mine)
      .map(({ type, name }) => `${type} ${name}`),
  ).toEqual(['index board_items_media', 'table board_items'])
  expect(all(sqlite, 'SELECT count(*) AS n FROM board_items WHERE coalesce(media_id, image_w, image_h, size_seq) IS NOT NULL')).toEqual([{ n: 0 }]) // prettier-ignore
  expect(all(sqlite, 'PRAGMA foreign_key_check')).toEqual([])
  expect(all(sqlite, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }])
  // They are asked for again, and the rules hold as before.
  expect(all(sqlite, 'PRAGMA foreign_keys')).toEqual([{ foreign_keys: 1 }])
  expect(() => sqlite.exec("DELETE FROM board_items WHERE id = 'plan-1'")).toThrow(/FOREIGN KEY/)
  expect(() => sqlite.exec("DELETE FROM board_changes WHERE board_id = 'plan'")).toThrow(
    'stay while',
  )
})

function withPictures(): DatabaseSync {
  const db = open()
  migrate(db, migrationDir)
  insertRow(db.sqlite, 'boards', { id: 'plan', name: 'Plan', seq: 3, created_at: AT })
  for (const id of ['a', 'b']) insertRow(db.sqlite, 'media', media(id))
  return db.sqlite
}

test('an image has all that belongs to a picture, and no other card has any of it', () => {
  const sqlite = withPictures()
  const takes = (row: Row) => takesRow(sqlite, 'board_items', row)
  expect(takes(image('new'))).toBe(true)
  const own = ['media_id', 'image_w', 'image_h', 'size_seq'] as const
  for (const column of own) {
    expect(takes(image('new', { [column]: null })), column).toBe(false)
    for (const kind of ['sticky', 'box', 'frame'])
      expect(takes(card('new', { kind, [column]: image('x')[column]! })), column).toBe(false)
  }
  for (const side of ['image_w', 'image_h']) {
    for (const size of [1, 100_000]) expect(takes(image('new', { [side]: size }))).toBe(true)
    for (const size of [0, -1, 100_001]) expect(takes(image('new', { [side]: size }))).toBe(false)
  }
  for (const seq of [0, -1]) expect(takes(image('new', { size_seq: seq }))).toBe(false)
  expect(takes(image('new', { media_id: 'nowhere' }))).toBe(false)
  for (const kind of ['circle', 'Image', '']) expect(takes(image('new', { kind }))).toBe(false)
})

test('the file of an image can’t go while its card is there, deleted or not (U2-8b)', () => {
  const sqlite = withPictures()
  insertRow(sqlite, 'board_items', image('i', { deleted_seq: 3 }))
  for (const way of [
    "DELETE FROM media WHERE id = 'a'",
    "UPDATE media SET id = 'c' WHERE id = 'a'",
    `REPLACE INTO media (id, sha256, content_type, size, created_at, last_used_at) SELECT 'c', sha256, content_type, 1, '', '' FROM media WHERE id = 'a'`,
  ])
    expect(() => sqlite.exec(way), way).toThrow(/FOREIGN KEY/)
  sqlite.exec("DELETE FROM media WHERE id = 'b'")
  sqlite.exec("DELETE FROM board_items; DELETE FROM media WHERE id = 'a'")
})

test('whatever image the contract takes the table takes and gives back', () => {
  const sqlite = withPictures()
  const side = fc.integer({ min: 1, max: 100_000 })
  fc.assert(
    fc.property(side, side, fc.integer({ min: 20, max: 4_000 }), (w, h, wide) => {
      const picture = { mediaId: randomUUID(), w, h }
      const parsed = BoardNewItemSchema.parse({
        ...{ id: randomUUID(), kind: 'image', x: 0, y: 0, colour: '#2a2f39', text: '' },
        ...{ ...boardImageSize(picture, wide), image: picture },
      })
      insertRow(sqlite, 'board_items', image(parsed.id, { w: parsed.w, h: parsed.h, image_w: w, image_h: h })) // prettier-ignore
      expect(sqlite.prepare('SELECT w, h, image_w, image_h FROM board_items WHERE id = ?').get(parsed.id)).toEqual({ w: parsed.w, h: parsed.h, image_w: w, image_h: h }) // prettier-ignore
    }),
    { numRuns: 200 },
  )
})
