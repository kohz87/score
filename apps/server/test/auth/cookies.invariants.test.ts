import fc from 'fast-check'
import { expect, test } from 'vitest'
import { SESSION_COOKIE, readCookie, sessionCookie } from '../../src/auth/cookies.ts'

// PROPERTY-TESTED.
test('the cookie Score sets is read back as the same id, and always carries HttpOnly, SameSite=Strict and Path=/', () => {
  fc.assert(
    fc.property(fc.string({ minLength: 1, maxLength: 80 }), fc.boolean(), (id, secure) => {
      const header = sessionCookie(id, 60, secure)
      expect(header).toContain('HttpOnly')
      expect(header).toContain('SameSite=Strict')
      expect(header).toContain('Path=/')
      expect(header.includes('Secure')).toBe(secure)
      const pair = header.split(';')[0]!
      expect(readCookie(`other=1; ${pair}`, SESSION_COOKIE)).toBe(id)
    }),
    { numRuns: 200 },
  )
})

test('a cookie sent twice is ambiguous: no value is chosen, and readCookie never throws', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }), (a, b) => {
      const header = `${SESSION_COOKIE}=${encodeURIComponent(a)}; ${SESSION_COOKIE}=${encodeURIComponent(b)}`
      expect(readCookie(header, SESSION_COOKIE)).toBeUndefined()
    }),
    { numRuns: 100 },
  )
  fc.assert(
    fc.property(fc.string(), (header) => {
      readCookie(header, SESSION_COOKIE)
      return true
    }),
    { numRuns: 200 },
  )
})
