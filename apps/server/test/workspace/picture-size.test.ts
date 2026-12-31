import fc from 'fast-check'
import { expect, test } from 'vitest'
import { pictureSize } from '../../src/workspace/picture-size.ts'
import { gifOf, jpegOf, pngOf, webpOf } from './picture-heads.ts'

// NEW RP-4: how many pixels a picture has is known before a page unpacks it.

const side = (max: number) => fc.integer({ min: 1, max })
const HEADS = [
  ['image/png', 2 ** 32 - 1, (w: number, h: number) => pngOf(w, h)],
  ['image/gif', 65_535, (w: number, h: number) => gifOf(w, h)],
  ['image/jpeg', 65_535, (w: number, h: number) => jpegOf(w, h)],
  ['image/webp', 2 ** 24, (w: number, h: number) => webpOf('VP8X', w, h)],
  ['image/webp', 16_384, (w: number, h: number) => webpOf('VP8L', w, h)],
  ['image/webp', 16_383, (w: number, h: number) => webpOf('VP8 ', w, h)],
] as const

test.each(HEADS)(
  '%s up to %i: each size is read, and a head that is cut off is none',
  (type, max, make) => {
    fc.assert(
      fc.property(side(max), side(max), fc.nat(), (width, height, cut) => {
        const whole = make(width, height)
        expect(pictureSize(type, whole)).toEqual({ width, height })
        expect(pictureSize(type, whole.subarray(0, cut % whole.length))).toBeNull()
      }),
    )
  },
)

test('whatever stands in the file, there is an answer', () => {
  fc.assert(
    fc.property(
      fc.constantFrom(...HEADS),
      fc.uint8Array({ maxLength: 200 }),
      fc.nat(40),
      ([type, , make], rest, keep) => {
        const size = pictureSize(type, Buffer.concat([make(9, 9).subarray(0, keep), rest]))
        if (size) expect(size.width * size.height).toBeGreaterThan(0)
      },
    ),
    { numRuns: 1_000 },
  )
})

test('a side of nothing is no picture, and the first frame of a GIF counts when it is the larger one', () => {
  expect(pictureSize('image/png', pngOf(0, 5))).toBeNull()
  expect(pictureSize('image/jpeg', jpegOf(5, 0))).toBeNull()
  expect(pictureSize('image/gif', gifOf(1, 1, 9_000, 9_000))).toEqual({
    width: 9_000,
    height: 9_000,
  })
})
