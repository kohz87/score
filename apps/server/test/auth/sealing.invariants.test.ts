import fc from 'fast-check'
import { randomBytes } from 'node:crypto'
import { expect, test } from 'vitest'
import { sealer } from '../../src/auth/sealing.ts'

const key = randomBytes(32)

// PROPERTY-TESTED (not a proof of the cipher): round trip, context binding, tamper detection.
test('unseal(seal(x, c), c) = x, and a different context or key gives null, and a one-character edit never gives a different plaintext', () => {
  const box = sealer(key)
  const other = sealer(randomBytes(32))
  fc.assert(
    fc.property(
      fc.string({ maxLength: 200 }),
      fc.string({ maxLength: 20 }),
      fc.nat(),
      (text, context, at) => {
        const sealed = box.seal(text, context)
        expect(box.unseal(sealed, context)).toBe(text)
        expect(box.unseal(sealed, `${context}!`)).toBeNull()
        expect(other.unseal(sealed, context)).toBeNull()
        const position = at % sealed.length
        const edited =
          sealed.slice(0, position) +
          (sealed[position] === 'A' ? 'B' : 'A') +
          sealed.slice(position + 1)
        // Never a different plaintext. (Some edits are accepted: see the malleability test below.)
        const result = box.unseal(edited, context)
        expect(result === null || result === text).toBe(true)
      },
    ),
    { numRuns: 100 },
  )
})

test('values that were never sealed unseal to null, whatever they look like', () => {
  const box = sealer(key)
  fc.assert(
    fc.property(fc.string({ maxLength: 100 }), (text) => box.unseal(text, 'ctx') === null),
    { numRuns: 200 },
  )
})

// COUNTEREXAMPLE, FIXED: base64url parts carry unused trailing bits, so 16 spellings of the tag's last character used to
// unseal to the same plaintext (no forgery, but one sealed value had many strings). unseal now accepts only the canonical
// spelling of every part.
test('a sealed value has exactly one string form: only the original last character of any part unseals', () => {
  const box = sealer(key)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  fc.assert(
    fc.property(fc.string({ maxLength: 40 }), fc.integer({ min: 1, max: 3 }), (text, which) => {
      const sealed = box.seal(text, 'ctx')
      const parts = sealed.split('.')
      const part = parts[which]!
      const accepted = [...alphabet].filter((char) => {
        const edited = [...parts]
        edited[which] = part.slice(0, -1) + char
        return box.unseal(edited.join('.'), 'ctx') !== null
      })
      expect(accepted).toEqual(part === '' ? [] : [part.at(-1)])
    }),
    { numRuns: 60 },
  )
})

test('nothing may follow the tag: a sealed value with an extra part does not unseal (EG review)', () => {
  const box = sealer(key)
  fc.assert(
    fc.property(fc.string({ maxLength: 40 }), fc.string({ maxLength: 12 }), (text, extra) => {
      const sealed = box.seal(text, 'ctx')
      expect(box.unseal(`${sealed}.${extra}`, 'ctx')).toBeNull()
    }),
    { numRuns: 60 },
  )
})
