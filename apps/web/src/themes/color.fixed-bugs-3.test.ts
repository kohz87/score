import fc from 'fast-check'
import { expect, test } from 'vitest'
import { parseColor, parseComputedColor } from './color.ts'

// 9.4 #9 (0e662fef): getComputedStyle reports a translucent colour-mix as `color(srgb r g b / a)`; the contrast
// measurement used to skip it because parseColor can't read that form.
const unit = fc.integer({ min: 0, max: 100 }).map((n) => n / 100)

test('color(srgb r g b / a) is read back with the same channels and alpha', () => {
  fc.assert(
    fc.property(unit, unit, unit, unit, (r, g, b, a) => {
      const got = parseComputedColor(`color(srgb ${r} ${g} ${b} / ${a})`)
      expect(got).not.toBeNull()
      ;[r, g, b, a].forEach((want, i) => expect(got![i]!).toBeCloseTo(want, 5))
    }),
    { numRuns: 60 },
  )
})

test('anything parseColor reads parses the same through parseComputedColor', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 0xffffff }), (n) => {
      const hex = `#${n.toString(16).padStart(6, '0')}`
      expect(parseComputedColor(hex)).toEqual(parseColor(hex))
    }),
    { numRuns: 40 },
  )
})
