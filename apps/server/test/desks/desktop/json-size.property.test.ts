import fc from 'fast-check'
import { expect, test } from 'vitest'
import { tooMany } from '../../../src/desks/desktop/json-size.ts'

/** Its own count, by walking the value: a sign for each opened list or object, and one between two entries. */
function measured(value: unknown): { entries: number; depth: number } {
  if (typeof value !== 'object' || value === null) return { entries: 0, depth: 0 }
  const inner = Object.values(value).map(measured)
  return {
    entries: 1 + Math.max(0, inner.length - 1) + inner.reduce((sum, one) => sum + one.entries, 0),
    depth: 1 + Math.max(0, ...inner.map((one) => one.depth)),
  }
}
const tricky = fc.string({ unit: fc.constantFrom('"', '\\', ',', '[', ']', '{', '}', 'a', 'é') })
const { value } = fc.letrec((tie) => ({
  value: fc.oneof(
    { maxDepth: 5 },
    tricky,
    fc.integer(),
    fc.array(tie('value'), { maxLength: 5 }),
    fc.dictionary(tricky, tie('value'), { maxKeys: 5 }),
  ),
}))

test('NEW LD-8: the entries of a message and their depth are counted as they are, whatever its texts say', () => {
  fc.assert(
    fc.property(value, (one) => {
      const message = Buffer.from(JSON.stringify(one))
      const { entries, depth } = measured(one)
      expect(tooMany(message, { entries, depth })).toBe(false)
      if (entries) expect(tooMany(message, { entries: entries - 1, depth })).toBe(true)
      if (depth) expect(tooMany(message, { entries, depth: depth - 1 })).toBe(true)
    }),
  )
})

test('NEW LD-8: whatever bytes come, counting them ends', () => {
  fc.assert(
    fc.property(fc.uint8Array({ maxLength: 300 }), (bytes) => {
      expect(typeof tooMany(Buffer.from(bytes), { entries: 20, depth: 5 })).toBe('boolean')
    }),
  )
})
