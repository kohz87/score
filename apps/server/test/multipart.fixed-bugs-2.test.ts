import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseSingleFile } from '../src/media/multipart.ts'
import { multipart } from './media-fixtures.ts'

// audit5-g 88a155ca: browsers send filenames as raw UTF-8, which must not be decoded as latin1.

const name = fc.string({ minLength: 1, maxLength: 40, unit: 'grapheme' }).filter(
  // eslint-disable-next-line no-control-regex -- excluding control characters is the point
  (s) => s.trim() === s && !/["\\/\u0000-\u001f\u007f�]/.test(s) && !/[\ud800-\udfff]/.test(s),
)

test('any printable Unicode filename comes back unchanged, with the bytes intact', () => {
  fc.assert(
    fc.property(name, fc.uint8Array({ maxLength: 200 }), (filename, data) => {
      const { body, contentType } = multipart([{ name: 'file', filename, data: Buffer.from(data) }])
      const parsed = parseSingleFile(body, contentType)
      expect(parsed.filename).toBe(filename)
      expect([...parsed.bytes]).toEqual([...data])
    }),
    { numRuns: 100 },
  )
})
