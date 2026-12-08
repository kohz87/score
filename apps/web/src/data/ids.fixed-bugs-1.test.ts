import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { newId } from './ids.ts'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

afterEach(() => vi.unstubAllGlobals())

function plainHttpCrypto() {
  vi.stubGlobal('crypto', {
    getRandomValues: globalThis.crypto.getRandomValues.bind(globalThis.crypto),
  })
}

test('newId makes v4 ids on a plain-HTTP origin where randomUUID does not exist (property)', () => {
  plainHttpCrypto()
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 100 }), (count) => {
      const ids = Array.from({ length: count }, () => newId())
      expect(new Set(ids).size).toBe(count)
      for (const id of ids) expect(id).toMatch(V4)
    }),
    { numRuns: 25 },
  )
})

test('newId does not depend on crypto.randomUUID even when the rest of crypto exists (property)', () => {
  plainHttpCrypto()
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 100 }), (count) => {
      expect(() => Array.from({ length: count }, () => newId())).not.toThrow()
    }),
    { numRuns: 25 },
  )
})
