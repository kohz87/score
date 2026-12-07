import fc from 'fast-check'
import { expect, test } from 'vitest'
import { decodeReceipt, encodeReceipt, storageLimit } from '../src/receipt-codec.ts'

const route = fc.constantFrom(
  '/api/rooms',
  '/api/tasks',
  '/api/tasks/x/actions',
  '/api/workflows',
  '/api/workflows/w',
)

// PROPERTY-TESTED: decode(encode(x)) = x, and a stored receipt never exceeds its table limit.
test('a stored receipt decodes to the response it was made from and fits the table limit', () => {
  fc.assert(
    fc.property(
      route,
      fc.array(fc.string({ maxLength: 4000 }), { maxLength: 40 }),
      (path, items) => {
        const response = JSON.stringify({ items })
        let stored: string
        try {
          stored = encodeReceipt(response, path)
        } catch {
          // Only a response that does not fit even gzipped may throw.
          expect(Buffer.byteLength(response)).toBeGreaterThan(storageLimit(path))
          return
        }
        expect(Buffer.byteLength(stored)).toBeLessThanOrEqual(storageLimit(path))
        expect(decodeReceipt(stored, Buffer.byteLength(response) + 1)).toEqual(JSON.parse(response))
      },
    ),
    { numRuns: 100 },
  )
})

test('the table limit is one of two sizes, the larger only for tasks and workflows', () => {
  expect(storageLimit('/api/rooms')).toBe(65536)
  expect(storageLimit('/api/tasks')).toBe(524288)
  expect(storageLimit('/api/tasksx')).toBe(65536)
  expect(storageLimit('/api/workflows/x')).toBe(524288)
})
