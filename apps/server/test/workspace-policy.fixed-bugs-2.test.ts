import path from 'node:path'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { isInside, isProtectedName } from '../src/workspace/policy.ts'

// fix-n b1575015 (SCORE-005, SCORE-006): a child named "..backup" is inside its parent (only a real ".." segment
// leaves it), and one predicate protects .git (any case) and the blocked names from a recursive delete.

const word = fc.stringMatching(/^[a-z0-9_-]{1,8}$/)
const parent = fc
  .array(word, { minLength: 1, maxLength: 4 })
  .map((parts) => path.join(path.sep, ...parts))

test('a child whose name merely starts with two dots is inside, a real parent step is not', () => {
  fc.assert(
    fc.property(parent, word, word, (root, suffix, nested) => {
      expect(isInside(root, path.join(root, `..${suffix}`))).toBe(true)
      expect(isInside(root, path.join(root, `..${suffix}`, nested))).toBe(true)
      expect(isInside(root, path.dirname(root))).toBe(false)
      expect(isInside(root, path.join(path.dirname(root), `x${suffix}`))).toBe(false)
    }),
    { numRuns: 100 },
  )
})

test('every case of .git and every blocked-name shape is protected; ordinary names are not', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('.git', '.GIT', '.Git', '.gIt'),
      fc.constantFrom('.env', '.env.local', 'id_rsa', 'id_ed25519.pub', 'auth.json', '.netrc'),
      fc.constantFrom('.pem', '.key', '.p12', '.pfx'),
      word,
      (git, blocked, ext, base) => {
        expect(isProtectedName(git)).toBe(true)
        expect(isProtectedName(blocked.toUpperCase())).toBe(true)
        expect(isProtectedName(`${base}${ext}`)).toBe(true)
        expect(isProtectedName(`x${base}.txt`)).toBe(false)
        expect(isProtectedName(`${git}x`)).toBe(false)
      },
    ),
    { numRuns: 60 },
  )
})
