import fc from 'fast-check'
import { expect, test } from 'vitest'
import { redact, registerKnownSecret } from '../src/redact.ts'

const tokenChars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'
const token = fc
  .array(fc.constantFrom(...tokenChars), { minLength: 16, maxLength: 64 })
  .map((chars) => chars.join(''))

test('a one-time pairing link never survives redaction (property)', () => {
  fc.assert(
    fc.property(token, fc.string({ maxLength: 40 }), (secret, before) => {
      const text = `${before}/pair#${secret}?next=${before}`
      const safe = redact(text)
      expect(safe).not.toContain(secret)
      expect(safe).toContain('/pair#[redacted]')
    }),
    { numRuns: 30 },
  )
})

test('a private-key tail cut before its BEGIN still hides the body (property)', () => {
  const body = fc
    .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789 '.split('')), {
      minLength: 1,
      maxLength: 80,
    })
    .map((chars) => chars.join('').trim())
    .filter((text) => text.length > 0)
  fc.assert(
    fc.property(body, (keys) => {
      const safe = redact(`${keys}\n-----END RSA PRIVATE KEY-----`)
      expect(safe).toBe('[redacted]')
    }),
    { numRuns: 30 },
  )
})

test('a registered gateway secret is scrubbed wherever it appears (property)', () => {
  fc.assert(
    fc.property(token, fc.string({ maxLength: 40 }), (secret, around) => {
      registerKnownSecret(secret)
      const safe = redact(`${around} ${secret} ${around}`)
      expect(safe).not.toContain(secret)
      expect(safe).toContain('[redacted]')
    }),
    { numRuns: 30 },
  )
})
