import fc from 'fast-check'
import { expect, test } from 'vitest'
import { pieces } from '../../src/telegram/split.ts'

// RT.U5-2, 4: what is cut stays whole letters and whole links, and nothing of it is lost.

const letters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const LETTERS = ['a', 'é', 'e\u0301', '👩‍👩‍👧‍👦', '🇩🇪', '👍🏽', '한', '\u0e19\u0e49\u0e33', ' \u0301']
const word = fc.oneof(
  { weight: 6, arbitrary: fc.stringMatching(/^[a-z]{1,9}$/) },
  { weight: 2, arbitrary: fc.array(fc.constantFrom(...LETTERS), { maxLength: 8 }).map((all) => all.join('')) },
  { weight: 1, arbitrary: fc.stringMatching(/^[a-z0-9/]{1,20}$/).map((path) => `https://example.org/${path}`) },
  { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 12 }) },
) // prettier-ignore
const text = fc
  .array(fc.tuple(word, fc.constantFrom(' ', '\n', '\n\n', '  ', '')), { maxLength: 60 })
  .map((all) => all.flat().join(''))
const bare = (one: string) => one.replace(/\s+/g, '')

test('every piece fits, and together they are the text but for the space between them', () => {
  fc.assert(
    fc.property(text, fc.integer({ min: 40, max: 120 }), (whole, max) => {
      const cut = pieces(whole, max)
      for (const piece of cut) {
        expect(piece.length).toBeLessThanOrEqual(max)
        expect(piece.trim()).not.toBe('')
      }
      expect(bare(cut.join(''))).toBe(bare(whole))
      expect(whole.trim().length <= max ? cut.length <= 1 : cut.length > 1 || bare(whole).length <= max).toBe(true) // prettier-ignore
    }),
    { numRuns: 3000 },
  )
})

test('no letter and no link is broken', () => {
  fc.assert(
    fc.property(text, fc.integer({ min: 40, max: 120 }), (whole, max) => {
      const trimmed = whole.trim()
      const starts = new Set([...letters.segment(trimmed)].map(({ index }) => index))
      const links = [...trimmed.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"]+/gi)]
      let at = 0
      for (const piece of pieces(whole, max)) {
        at = trimmed.indexOf(piece, at)
        expect(starts.has(at) || /^\s/.test(trimmed.slice(at - 1, at))).toBe(true)
        const end = at + piece.length
        for (const { index, 0: link } of links)
          if (link.length <= max) {
            expect(index < at && at < index + link.length).toBe(false)
            expect(index < end && end < index + link.length).toBe(false)
          }
        at = end
      }
    }),
    { numRuns: 3000 },
  )
})
