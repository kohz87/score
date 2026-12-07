import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ThemeRevSchema, themeAssetUrl } from '../src/themes.ts'

// J1 (revision-bound theme files, 1.8.1): a revision is any URL-safe token, not only a hex digest.
const SAFE = /^[A-Za-z0-9_-]{1,128}$/

test('every URL-safe token of 1 to 128 characters is a revision', () => {
  fc.assert(
    fc.property(fc.stringMatching(SAFE), (rev) => {
      expect(ThemeRevSchema.safeParse(rev).success).toBe(true)
    }),
  )
})

test('anything else (empty, too long, or with a character that needs escaping) is not', () => {
  fc.assert(
    fc.property(fc.string({ maxLength: 140 }), (rev) => {
      expect(ThemeRevSchema.safeParse(rev).success).toBe(SAFE.test(rev))
    }),
  )
  expect(ThemeRevSchema.safeParse('a'.repeat(129)).success).toBe(false)
  expect(ThemeRevSchema.safeParse('').success).toBe(false)
})

test('a file URL carries its revision so a stale one can be refused', () => {
  fc.assert(
    fc.property(fc.stringMatching(SAFE), (rev) => {
      const url = themeAssetUrl('harbour', 'fonts/x.woff2', rev)
      expect(new URL(url, 'http://score.test').searchParams.get('rev')).toBe(rev)
    }),
  )
})
