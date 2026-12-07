import fc from 'fast-check'
import { expect, test } from 'vitest'
import { START_BYTES, bigFileMatches, type RangeReader } from '../../src/knowledge/big-file.ts'

// 10.6 (2026-10-19): a file over the read limit is stored without being read, but is still checked to be what its name
// says from a bounded window at its start; that window may end in the middle of a character.
const reader =
  (data: Buffer): RangeReader =>
  async (position, length) =>
    data.subarray(position, position + length)

// Text built from characters of 1, 2, 3 and 4 UTF-8 bytes, long enough that the window cuts through one.
const piece = fc.constantFrom('a', 'é', '€', '😀', '漢')
const text = fc.array(piece, { minLength: 1, maxLength: 40 }).map((p) => p.join(''))

test('a big text file is accepted wherever its first window ends, even inside a character', () => {
  return fc.assert(
    fc.asyncProperty(
      text,
      fc.integer({ min: 0, max: 20 }),
      fc.constantFrom('csv', 'json', 'html'),
      async (unit, pad, type) => {
        const filler = 'x'.repeat(pad)
        const body = Buffer.from(
          type === 'json'
            ? `{"k":"${filler}${unit.repeat(Math.ceil(START_BYTES / unit.length / 2))}"}`
            : `${filler}${unit.repeat(Math.ceil(START_BYTES / unit.length / 2))}`,
          'utf8',
        )
        fc.pre(body.length > START_BYTES)
        const { ok, head } = await bigFileMatches(type, body.length, reader(body))
        expect(head.length).toBe(START_BYTES)
        expect(ok).toBe(true)
      },
    ),
    { numRuns: 60 },
  )
})

test('a big file whose start is not text, or not its type, is refused', async () => {
  const size = START_BYTES * 4
  const binary = Buffer.alloc(size, 0)
  expect((await bigFileMatches('csv', size, reader(binary))).ok).toBe(false)
  expect((await bigFileMatches('pdf', size, reader(Buffer.alloc(size, 65)))).ok).toBe(false)
  expect((await bigFileMatches('zip', size, reader(Buffer.alloc(size, 65)))).ok).toBe(false)
  const pdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(size, 65)])
  expect((await bigFileMatches('pdf', pdf.length, reader(pdf))).ok).toBe(true)
})

test('a DOCX over the read limit is judged from the zip directory at its end, not from its start alone', async () => {
  const size = START_BYTES * 4
  const notDocx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(size, 7)])
  expect((await bigFileMatches('docx', notDocx.length, reader(notDocx))).ok).toBe(false)
})
