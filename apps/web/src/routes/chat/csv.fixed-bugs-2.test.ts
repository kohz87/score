import fc from 'fast-check'
import { expect, test } from 'vitest'
import { MAX_CSV_CELLS, MAX_CSV_COLUMNS, parseCsv } from './csv.ts'

// audit5-g bafe0d65: the CSV preview bounds columns and cells, and detects the delimiter outside quotes only.

test('whatever the shape, rows, columns and total cells stay within the bounds', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.string({ maxLength: 40 }).map((s) => s.replace(/[\r\n]/g, '')),
        { maxLength: 30 },
      ),
      fc.integer({ min: 0, max: 400 }),
      fc.integer({ min: 1, max: 60 }),
      (cells, extraCommas, rowCount) => {
        const line = [...cells, ','.repeat(extraCommas)].join(',')
        const text = Array.from({ length: rowCount }, () => line).join('\n')
        const { rows } = parseCsv(text, 50)
        expect(rows.length).toBeLessThanOrEqual(50)
        for (const row of rows) expect(row.length).toBeLessThanOrEqual(MAX_CSV_COLUMNS)
        expect(rows.reduce((n, r) => n + r.length, 0)).toBeLessThanOrEqual(MAX_CSV_CELLS)
      },
    ),
    { numRuns: 60 },
  )
})

test('a quoted field full of semicolons or tabs never changes a comma-separated header', () => {
  const noisy = fc
    .array(fc.constantFrom(';', '\t', 'a', 'b', ' '), { minLength: 1, maxLength: 30 })
    .map((chars) => chars.join(''))
  fc.assert(
    fc.property(
      noisy,
      fc.array(fc.constantFrom('x', 'y', '1'), { minLength: 1, maxLength: 4 }),
      (quoted, plain) => {
        const value = plain.join('')
        const text = `name,"${quoted}"\n${value},${value}`
        const { rows } = parseCsv(text)
        expect(rows).toEqual([
          ['name', quoted],
          [value, value],
        ])
      },
    ),
    { numRuns: 80 },
  )
})
