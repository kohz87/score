import { afterEach, expect, test, vi } from 'vitest'
import { newId } from './ids.ts'

// EG.8: newId is a version-4, variant-1 UUID whatever bytes the platform returns.
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
afterEach(() => vi.restoreAllMocks())

test('every value of the two bytes that carry the version and variant gives a valid UUID v4 (exhaustive, 256 x 256)', () => {
  for (let six = 0; six < 256; six++)
    for (let eight = 0; eight < 256; eight++) {
      vi.spyOn(crypto, 'getRandomValues').mockImplementation(((bytes: Uint8Array) => {
        bytes.fill(0xff)
        bytes[6] = six
        bytes[8] = eight
        return bytes
      }) as typeof crypto.getRandomValues)
      expect(newId(), `${six},${eight}`).toMatch(UUID_V4)
    }
})

test('real random bytes give distinct valid ids', () => {
  const seen = new Set<string>()
  for (let i = 0; i < 500; i++) {
    const id = newId()
    expect(id).toMatch(UUID_V4)
    seen.add(id)
  }
  expect(seen.size).toBe(500)
})
