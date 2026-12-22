import fc from 'fast-check'
import { expect, test } from 'vitest'
import { registerKnownSecret, withoutCutSecret, withoutKnownSecrets } from '../src/redact.ts'
import { anyKey } from './helpers/made-up-keys.ts'

// A failed assertion must not print a key, so these compare to true or false.
test('a text that stops anywhere in a secret shows at most 3 characters of it, also after another secret', () => {
  fc.assert(
    fc.property(anyKey, anyKey, fc.nat(), fc.nat({ max: 6 }), (first, second, at, shared) => {
      registerKnownSecret(first)
      // One that begins with the last characters of the other: taking out the one must not leave the rest of the other.
      const next = first.slice(first.length - shared) + second
      registerKnownSecret(next)
      const size = at % next.length
      const text = `It is ${first}${next.slice(shared, Math.max(shared, size))}`
      const left = withoutCutSecret(text)
      expect(left.startsWith('It is [redacted]')).toBe(true)
      expect(left.length <= 'It is [redacted]'.length + '[redacted]'.length).toBe(true)
      const alone = withoutCutSecret(`It is ${next.slice(0, size)}`)
      expect(alone === (size < 4 ? `It is ${next.slice(0, size)}` : 'It is [redacted]')).toBe(true)
    }),
    { numRuns: 300 },
  )
})

test('a text that ends in no part of a secret is the same as without this step', () => {
  fc.assert(
    fc.property(anyKey, fc.string({ maxLength: 80 }), (key, text) => {
      registerKnownSecret(key)
      const whole = `${text} ${key} and more.\n`
      expect(withoutCutSecret(whole) === withoutKnownSecrets(whole)).toBe(true)
    }),
    { numRuns: 300 },
  )
})
