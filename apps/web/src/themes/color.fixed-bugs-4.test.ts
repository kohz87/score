import fc from 'fast-check'
import { expect, test } from 'vitest'
import { contrastRatio, parseColor, parseComputedColor, type Rgba } from './color.ts'

// G1 #4 (Phase 9 gate): the guard parses every colour a browser can report, enforces AA, and treats a colour it can't
// measure as unmeasurable (null) instead of guessing.
const unit = fc.double({ min: 0, max: 1, noNaN: true })
const rgba = fc.tuple(unit, unit, unit, unit) as fc.Arbitrary<Rgba>

test('color(srgb …) reads back the numbers it was written with, alpha included', () => {
  fc.assert(
    fc.property(unit, unit, unit, unit, (r, g, b, a) => {
      const got = parseComputedColor(`color(srgb ${r} ${g} ${b} / ${a})`)
      expect(got).not.toBeNull()
      const [gr, gg, gb, ga] = got!
      for (const [x, y] of [
        [gr, r],
        [gg, g],
        [gb, b],
        [ga, a],
      ] as const)
        expect(x).toBeCloseTo(y, 9)
    }),
  )
})

test('a colour space Score cannot convert is null, so the guard counts it as a violation', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('rec2020', 'a98-rgb', 'prophoto-rgb', 'xyz', 'xyz-d50', 'foo', ''),
      unit,
      unit,
      unit,
      (space, r, g, b) => {
        expect(parseComputedColor(`color(${space} ${r} ${g} ${b})`)).toBeNull()
      },
    ),
  )
})

test('whatever a function holds, a parsed colour has every component inside 0 to 1, and garbage is null', () => {
  const fn = fc.constantFrom('color', 'oklab', 'lab', 'lch', 'hwb', 'rgb', 'hsl', 'oklch')
  const part = fc.oneof(
    fc.double({ min: -500, max: 500, noNaN: true }).map(String),
    fc.integer({ min: -200, max: 400 }).map((n) => `${n}%`),
    fc.constantFrom('none', 'nan', 'abc', '', 'calc(1)'),
  )
  fc.assert(
    fc.property(fn, fc.array(part, { maxLength: 6 }), (name, parts) => {
      const got = parseComputedColor(`${name}(${parts.join(' ')})`)
      if (got === null) return
      expect(got).toHaveLength(4)
      for (const v of got) {
        expect(Number.isNaN(v)).toBe(false)
        expect(v).toBeGreaterThanOrEqual(0)
        expect(v).toBeLessThanOrEqual(1)
      }
    }),
  )
  expect(parseComputedColor('not a colour')).toBeNull()
  expect(parseComputedColor('')).toBeNull()
})

test('hwb with white and black adding up to a whole is a grey, not NaN', () => {
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 360 }), fc.integer({ min: 0, max: 100 }), (h, w) => {
      const got = parseComputedColor(`hwb(${h} ${w}% ${100 - w}%)`)
      expect(got).not.toBeNull()
      expect(got![0]).toBeCloseTo(got![1], 9)
      expect(got![1]).toBeCloseTo(got![2], 9)
    }),
  )
})

test('contrast is symmetric for opaque colours, between 1 and 21, and 1 against itself', () => {
  fc.assert(
    fc.property(rgba, rgba, (a, b) => {
      const x: Rgba = [a[0], a[1], a[2], 1]
      const y: Rgba = [b[0], b[1], b[2], 1]
      const ratio = contrastRatio(x, y)
      expect(ratio).toBeCloseTo(contrastRatio(y, x), 9)
      expect(ratio).toBeGreaterThanOrEqual(1 - 1e-12)
      expect(ratio).toBeLessThanOrEqual(21 + 1e-9)
      expect(contrastRatio(x, x)).toBeCloseTo(1, 9)
    }),
  )
  expect(contrastRatio(parseColor('#000')!, parseColor('#fff')!)).toBeCloseTo(21, 9)
})

test('translucent text is judged as drawn over its background, never as if it were solid', () => {
  fc.assert(
    fc.property(rgba, rgba, (text, bg) => {
      const solidBg: Rgba = [bg[0], bg[1], bg[2], 1]
      const faded = contrastRatio([text[0], text[1], text[2], 0], solidBg)
      expect(faded).toBeCloseTo(1, 9)
    }),
  )
})
