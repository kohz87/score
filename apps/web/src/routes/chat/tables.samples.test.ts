import fc from 'fast-check'
import { expect, test } from 'vitest'
import { normalizeTables } from './tables.ts'

// Bug 289 (RT.U1-11): a table that is already right was rewritten: a separator of one dash (`:-:`) was taken for a row
// and got a second separator, and a row with code in a cell fell out of the table.
const cell = fc.constantFrom('one', '`two`', '3', '', 'a b', '**x**')
const rule = fc.constantFrom('-', ':-', '-:', ':-:', '---', ':--', ':---:')

test('a table with its own separator stays as it was written', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 2, max: 5 }).chain((columns) =>
        fc.tuple(
          fc.array(rule, { minLength: columns, maxLength: columns }),
          fc.array(fc.array(cell, { minLength: columns, maxLength: columns }), {
            minLength: 1,
            maxLength: 6,
          }),
        ),
      ),
      ([rules, rows]) => {
        const line = (cells: string[]) => `| ${cells.join(' | ')} |`
        const head = line(rules.map((_, index) => `Head ${index}`))
        const table = [head, line(rules), ...rows.map(line)].join('\n')
        expect(normalizeTables(table)).toBe(table)
      },
    ),
    { numRuns: 200 },
  )
})
