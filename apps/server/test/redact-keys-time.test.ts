import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redactKeys } from '../src/redact-keys.ts'
import { hasKeyBody } from '../src/redact.ts'
import { pemMarker } from './helpers/made-up-keys.ts'

// The largest page `web_fetch` reads. Everything else waits while this runs, Stop and approvals too.
const SIZE = 5_000_000
const begin = pemMarker('BEGIN')
const end = pemMarker('END')
const fill = (piece: string) => piece.repeat(Math.ceil(SIZE / piece.length))

test.each([
  ['a long run of letters', `sk-${fill('a')}`],
  ['many ends on one line', fill(end)],
  ['many ends after blanks', fill(`${end}  `)],
  ['key text and an end, on one line', fill(`${'A'.repeat(1000)}${end}`)],
  ['many beginnings with a header', fill(`${begin}Version: `)],
  ['many beginnings and blanks', fill(`${begin}    `)],
  ['one beginning and a long header', `${begin}Version: ${fill('a-')}`],
  ['many ends on lines of their own', fill(`${'A'.repeat(64)}\n${end}\n`)],
])(
  '5 MB take time in line with their size: %s (R3-5j)',
  (_, text) => {
    // It took minutes to hours; now it takes less than a quarter of a second. The small one first: a slow search fails there.
    for (const [size, limit] of [
      [SIZE / 25, 2000],
      [SIZE, 4000],
    ] as const) {
      const part = text.slice(0, size)
      const started = performance.now()
      redactKeys(part)
      expect(performance.now() - started).toBeLessThan(limit)
    }
  },
  600_000,
)

test('hasKeyBody finds what the one slow pattern found', () => {
  const slow = /(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,}/
  const text = fc
    .array(fc.constantFrom('a', 'Z', '7', '-', 'abcdefgh', 'ABCDEFGHIJKLMNOP', '_', '0123'), {
      maxLength: 12,
    })
    .map((parts) => parts.join(''))
  fc.assert(
    fc.property(text, (one) => {
      expect(hasKeyBody(one)).toBe(slow.test(one))
    }),
    { numRuns: 2000 },
  )
})

test('markers and headers on one line hide no key that follows them', () => {
  const key = ['Mz3k'.repeat(16), 'aB3dE5fG7hJ9kL1m'].join('\n')
  for (const text of [
    `${begin}Version: 1 ${begin}\n${key}\n${end}`,
    `${end}${end}\n${key}\n${end}`,
    `${begin}\nComment: ----- mine -----\n${key}\n${end}`,
  ])
    expect(redactKeys(text).includes('Mz3k')).toBe(false)
})
