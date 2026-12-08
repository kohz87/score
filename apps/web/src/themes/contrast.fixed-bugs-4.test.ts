import fc from 'fast-check'
import { expect, test } from 'vitest'
import { contrastRatio, parseColor, type Rgba } from './color.ts'
import { backgroundLayers, hidesWhatIsBelow, worstContrast } from './contrast.ts'

// G1 #4 (Phase 9 gate, 2026-10-18): the guard measures text against the worst case of everything painted behind it:
// every gradient stop, a picture as anything between black and white, and what it cannot measure is "unknown", never "fine".
const channel = fc.integer({ min: 0, max: 255 })
const rgb = fc.tuple(channel, channel, channel)
const css = ([r, g, b]: number[]) => `rgb(${r}, ${g}, ${b})`
const solid = ([r, g, b]: number[]): Rgba => [r! / 255, g! / 255, b! / 255, 1]
const lum = (c: Rgba) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]

test('every stop of a gradient is a colour that may sit behind a letter', () => {
  fc.assert(
    fc.property(fc.array(rgb, { minLength: 2, maxLength: 5 }), (stops) => {
      const image = `linear-gradient(90deg, ${stops.map(css).join(', ')})`
      const layers = backgroundLayers(image, 'rgba(0, 0, 0, 0)')!
      expect(layers).toHaveLength(1)
      expect(layers[0]).toHaveLength(stops.length)
    }),
  )
})

test('text over an opaque gradient is judged against its worst stop', () => {
  fc.assert(
    fc.property(fc.array(rgb, { minLength: 2, maxLength: 5 }), rgb, (stops, text) => {
      const image = `linear-gradient(${stops.map(css).join(', ')})`
      const layers = backgroundLayers(image, 'rgba(0, 0, 0, 0)')!
      const ink = solid(text)
      const worst = worstContrast(ink, layers)!
      const against = stops.map((s) => contrastRatio(ink, solid(s)))
      // Never better than the worst stop, and exactly it unless the text colour sits between the lightest and darkest stops.
      expect(worst).toBeLessThanOrEqual(Math.min(...against) + 1e-9)
      const lights = stops.map((s) => lum(solid(s)))
      if (lum(ink) <= Math.min(...lights) || lum(ink) >= Math.max(...lights))
        expect(worst).toBeGreaterThan(0)
    }),
  )
})

test('a picture behind text counts as anything between black and white, so it can never pass by being unmeasurable', () => {
  fc.assert(
    fc.property(rgb, (text) => {
      const ink = solid(text)
      const layers = backgroundLayers('url("page.png")', 'rgba(0, 0, 0, 0)')!
      expect(layers).toHaveLength(1)
      const worst = worstContrast(ink, layers)!
      const black = contrastRatio(ink, [0, 0, 0, 1])
      const white = contrastRatio(ink, [1, 1, 1, 1])
      expect(worst).toBeLessThanOrEqual(Math.min(black, white) + 1e-9)
    }),
  )
  // The page's own picture is the theme's backdrop (veiled by the engine): the colour under it is what is measured.
  expect(backgroundLayers('url("page.png")', 'rgb(10, 20, 30)', 'ignore')).toHaveLength(1)
  expect(backgroundLayers('url("page.png")', 'rgb(10, 20, 30)', 'worst')).toHaveLength(2)
})

test('a colour or an image the guard cannot read makes the whole background unknown (null)', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('nonsense', 'var(--x)', 'foo(1, 2)', 'image-set(a 1x)'),
      rgb,
      (bad, c) => {
        expect(backgroundLayers(bad, css(c))).toBeNull()
      },
    ),
  )
  expect(backgroundLayers('none', 'not-a-colour')).toBeNull()
  expect(backgroundLayers('linear-gradient(red, color(foo 1 2 3))', 'rgb(0, 0, 0)')).toBeNull()
})

test('nothing below an opaque layer is looked at, and a translucent stack does not hide what is below', () => {
  fc.assert(
    fc.property(rgb, rgb, fc.array(rgb, { maxLength: 3 }), rgb, (top, under, below, text) => {
      const stack = [[solid(top)], [solid(under)]]
      const withMore = [...stack, ...below.map((c) => [solid(c)])]
      expect(worstContrast(solid(text), withMore)).toBe(worstContrast(solid(text), stack))
      expect(hidesWhatIsBelow(stack)).toBe(true)
      const veil: Rgba = [
        ...(parseColor('rgb(1, 2, 3)')!.slice(0, 3) as [number, number, number]),
        0.4,
      ]
      expect(hidesWhatIsBelow([[veil]])).toBe(false)
    }),
  )
})
