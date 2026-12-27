import { DatabaseSync } from 'node:sqlite'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { z } from 'zod'
import { eachRow, eachWritten, isOfTheRow, rowsOf, Troubles } from '../../src/db/row-by-row.ts'
import '../helpers/fast-check-seed.ts'

const RowSchema = z.object({
  id: z.int(),
  data: z.string().transform((text) => z.object({ n: z.int() }).parse(JSON.parse(text))),
})
const nameOf = (row: Record<string, unknown>) => `Row ${String(row['id'])}`
const good = fc.integer({ min: 0, max: 99 }).map((n) => JSON.stringify({ n }))
const bad = fc.constantFrom('', '{', '[]', '{"n":"1"}', 'null')

test('the rows that can be read end as they would without the others, whose writes are taken back', () => {
  fc.assert(
    fc.property(fc.array(fc.oneof(good, bad), { maxLength: 12 }), (all) => {
      const db = new DatabaseSync(':memory:')
      const said: string[] = []
      const troubles = new Troubles((error) => said.push(error.message))
      try {
        db.exec(
          'CREATE TABLE t (id INTEGER PRIMARY KEY, data TEXT); CREATE TABLE seen (id INTEGER)',
        )
        for (const data of all) db.prepare('INSERT INTO t (data) VALUES (?)').run(data)
        const rows = db.prepare('SELECT * FROM t ORDER BY id').all()
        const read = rows.filter((row) => /^\{"n":\d/.test(String(row['data'])))
        const sum = (row: Record<string, unknown>) => [RowSchema.parse(row).data.n]
        // Written first, then read: what is wrong shows only after the row's work has begun.
        const work = (row: Record<string, unknown>) => {
          db.prepare('INSERT INTO seen VALUES (?)').run(row['id'] as number)
          return sum(row)
        }
        for (let pass = 0; pass < 3; pass++) {
          expect(eachRow(rows, nameOf, sum, troubles)).toEqual(read.flatMap(sum))
          db.exec('BEGIN; DELETE FROM seen')
          expect(eachWritten(db, rows, nameOf, work, troubles)).toEqual(read.flatMap(sum))
          db.exec('COMMIT')
        }
        const seen = db.prepare('SELECT id FROM seen ORDER BY id').all()
        expect(seen.map((row) => row['id'])).toEqual(read.map((row) => row['id']))
        // Once each, however often they are met.
        expect(said).toHaveLength(rows.length - read.length)
      } finally {
        db.close()
      }
    }),
  )
})

const broken = (extra: object) => Object.assign(new Error('no'), extra)
test.each([
  ['the database is busy', broken({ code: 'ERR_SQLITE_ERROR', errcode: 5 }), false],
  ['the database is busy, in detail', broken({ code: 'ERR_SQLITE_ERROR', errcode: 517 }), false],
  ['the disk is full', broken({ code: 'ERR_SQLITE_ERROR', errcode: 13 }), false],
  ['the file is damaged', broken({ code: 'ERR_SQLITE_ERROR', errcode: 11 }), false],
  ['the database is closed', broken({ code: 'ERR_INVALID_STATE' }), false],
  ['the system refuses', broken({ code: 'ENOSPC', syscall: 'write' }), false],
  ['a check of the table', broken({ code: 'ERR_SQLITE_ERROR', errcode: 275 }), true],
  ['a shape nobody knows', new z.ZodError([]), true],
  ['text that is no JSON', new SyntaxError('Unexpected token'), true],
])('%s: about the row %#', (_what, error, ofTheRow) => {
  expect(isOfTheRow(error)).toBe(ofTheRow)
  const troubles = new Troubles(() => undefined)
  const work = () =>
    eachRow(
      [1, 2],
      String,
      () => {
        throw error
      },
      troubles,
    )
  if (ofTheRow) expect(work()).toEqual([])
  else expect(work).toThrow(error)
})

test('a number too large for JavaScript is the trouble of its own row, and every other comes as ever', () => {
  const number = fc.oneof(fc.maxSafeInteger(), fc.bigInt(-(2n ** 63n), 2n ** 63n - 1n))
  fc.assert(
    fc.property(fc.array(number, { maxLength: 8 }), (all) => {
      const db = new DatabaseSync(':memory:')
      try {
        db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER)')
        for (const n of all) db.prepare('INSERT INTO t (n) VALUES (?)').run(n)
        const read = db.prepare('SELECT * FROM t WHERE id > ? ORDER BY id')
        // Twice: the statement is as it was after it.
        for (let time = 0; time < 2; time++) {
          const rows = rowsOf(read, 0)
          expect(rows.map(({ id }) => id)).toEqual(all.map((_, at) => at + 1))
          const known = rows.map((row) => z.object({ n: z.int() }).safeParse(row).data?.n)
          const isSafe = (n: number | bigint) => Number.isSafeInteger(Number(n))
          expect(known).toEqual(all.map((n) => (isSafe(n) ? Number(n) : undefined)))
        }
      } finally {
        db.close()
      }
    }),
  )
})

test('without somebody to tell, it throws as ever', () => {
  expect(() => eachRow(['{'], String, (row) => [JSON.parse(row) as unknown], undefined)).toThrow(
    SyntaxError,
  )
})

test('of all that the database reports, only what it refuses of a row is about the row', () => {
  const kinds = fc.integer({ min: 1, max: 28 })
  fc.assert(
    fc.property(kinds, fc.nat(30), (kind, detail) => {
      const error = broken({ code: 'ERR_SQLITE_ERROR', errcode: kind + detail * 256 })
      // 19: a constraint. 20: another type than the column's.
      expect(isOfTheRow(error)).toBe(kind === 19 || kind === 20)
    }),
  )
})
