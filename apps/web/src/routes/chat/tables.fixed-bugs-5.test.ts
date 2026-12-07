import fc from 'fast-check'
import { expect, test } from 'vitest'
import { normalizeTables } from './tables.ts'

// Fixed bug (3.7.11 review, 6e7c5c14): the separator-less table fallback rewrote text that is not a table: indented code,
// quotes, bullet items, inline code, escaped pipes, fenced code and `---` rules.

const cell = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,8}[A-Za-z0-9]$/)
const row = (cols: number) => fc.array(cell, { minLength: cols, maxLength: cols })
const grid = fc
  .integer({ min: 2, max: 4 })
  .chain((cols) => fc.array(row(cols), { minLength: 3, maxLength: 5 }))
const asLine = (cells: string[]) => cells.join(' | ')

test('a run of three or more same-width rows becomes a table with a separator after the header', () => {
  fc.assert(
    fc.property(grid, (rows) => {
      const out = normalizeTables(rows.map(asLine).join('\n')).split('\n')
      expect(out[1]).toMatch(/^\| (---(?: \| ---)*) \|$/)
      expect(out[1]!.split('|').length).toBe(rows[0]!.length + 2)
      expect(out).toHaveLength(rows.length + 1)
    }),
    { numRuns: 80 },
  )
})

test('the result is stable: normalising twice changes nothing more', () => {
  fc.assert(
    fc.property(grid, fc.string({ maxLength: 20 }), (rows, tail) => {
      const once = normalizeTables(`${rows.map(asLine).join('\n')}\n\n${tail}`)
      expect(normalizeTables(once)).toBe(once)
    }),
    { numRuns: 80 },
  )
})

test('rows inside a fenced block, behind four spaces, a quote, a bullet or in inline code stay as written', () => {
  const prefixes: ((line: string) => string)[] = [
    (line) => `    ${line}`,
    (line) => `> ${line}`,
    (line) => `- ${line}`,
    (line) => `\`${line}\``,
  ]
  fc.assert(
    fc.property(grid, fc.integer({ min: 0, max: 3 }), (rows, which) => {
      const text = rows.map((r) => prefixes[which]!(asLine(r))).join('\n')
      expect(normalizeTables(text)).toBe(text)
      const fenced = `\`\`\`\n${rows.map(asLine).join('\n')}\n\`\`\``
      expect(normalizeTables(fenced)).toBe(fenced)
    }),
    { numRuns: 80 },
  )
})

test('an escaped pipe is not a column border and a --- rule is not a separator', () => {
  const escaped = 'a \\| b\nc \\| d\ne \\| f'
  expect(normalizeTables(escaped)).toBe(escaped)
  const rule = 'one | two\n---\nthree | four\nfive | six'
  expect(normalizeTables(rule)).toBe(rule)
})

test('text without a pipe is returned untouched', () => {
  fc.assert(
    fc.property(
      fc.string().filter((s) => !s.includes('|')),
      (text) => {
        expect(normalizeTables(text)).toBe(text)
      },
    ),
    { numRuns: 60 },
  )
})
