import fc from 'fast-check'
import { expect, test } from 'vitest'
import { OUTSIDE_PROTECTED, confineSelector } from './sanitise.ts'

// G1 #3 (690f9c58): every selector of a theme rule gets the zero-specificity guard, so a theme can't restyle a
// protected subtree by tag, attribute or position.
const compound = fc.constantFrom(
  '.a',
  'b',
  'svg path',
  '.card > span',
  'a[href="x,y"]',
  ':is(b, c) d',
  '#id .x',
  'li:nth-child(2)',
)
const pseudo = fc.constantFrom('', '::before', '::after', ':hover::after', '::first-line')

test('each comma-separated selector is guarded exactly once, before any pseudo-element', () => {
  fc.assert(
    fc.property(fc.array(fc.tuple(compound, pseudo), { minLength: 1, maxLength: 4 }), (parts) => {
      const text = parts.map(([c, p]) => `${c}${p}`).join(', ')
      const out = confineSelector(text)
      expect(out.split(OUTSIDE_PROTECTED).length - 1).toBe(parts.length)
      // The guard sits before the first '::' of each selector, never after it.
      for (const piece of out.split(`${OUTSIDE_PROTECTED},`)) {
        const at = piece.indexOf(OUTSIDE_PROTECTED)
        const pseudoAt = piece.indexOf('::')
        if (pseudoAt >= 0) expect(at).toBeLessThan(pseudoAt)
      }
    }),
    { numRuns: 60 },
  )
})
