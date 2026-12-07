import fc from 'fast-check'
import { expect, test } from 'vitest'
import { DOCX_TYPE, sniffMedia, XLSX_TYPE } from '../src/media/sniff.ts'
import { docx, xlsx } from './media-fixtures.ts'

// fix-n 481d08d7 (SCORE-025, SCORE-026): only a full ZIP signature makes an archive, and an end-of-directory
// signature inside the archive comment is not the real record.

test('text that merely begins with PK is never taken for an archive', () => {
  fc.assert(
    fc.property(
      fc.stringMatching(/^[ -~]{0,60}$/),
      fc.constantFrom('a.txt', 'a.md', 'a.csv', 'a.html'),
      (tail, name) => {
        expect(sniffMedia(Buffer.from(`PK ${tail}`), { name })).toMatch(/^text\//)
      },
    ),
    { numRuns: 80 },
  )
})

test('any archive comment, even one holding a fake end record, keeps the real directory', () => {
  const fake = Buffer.alloc(22)
  fake.writeUInt32LE(0x06054b50, 0)
  fc.assert(
    fc.property(
      fc.uint8Array({ maxLength: 40 }),
      fc.uint8Array({ maxLength: 20 }),
      fc.boolean(),
      fc.constantFrom('docx', 'xlsx'),
      (before, after, withFake, kind) => {
        const base = kind === 'docx' ? docx() : xlsx()
        const comment = Buffer.concat([
          Buffer.from(before),
          withFake ? fake : Buffer.alloc(0),
          Buffer.from(after),
        ])
        base.writeUInt16LE(comment.length, base.length - 2)
        expect(sniffMedia(Buffer.concat([base, comment]))).toBe(
          kind === 'docx' ? DOCX_TYPE : XLSX_TYPE,
        )
      },
    ),
    { numRuns: 100 },
  )
})
