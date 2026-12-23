import fc from 'fast-check'
import { expect, test } from 'vitest'
import { ZOOM, type Point } from './board-geometry.ts'
import { pinchFrom, pinched, type Fingers } from './board-pinch.ts'

const at = (min: number, max: number) => fc.double({ min, max, noNaN: true })
const point = (min: number, max: number): fc.Arbitrary<Point> =>
  fc.record({ x: at(min, max), y: at(min, max) })
const fingers = fc.tuple(point(0, 1400), point(0, 1400)) as fc.Arbitrary<Fingers>
const zoom = at(ZOOM.min, ZOOM.max)
const middle = ([a, b]: Fingers) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

test('whatever way two fingers go, the place between them stays between them', () => {
  fc.assert(
    fc.property(
      ...[zoom, point(0, 5000), point(0, 300), fingers, fingers],
      (z, scroll, corner, down, now) => {
        const from = pinchFrom(z, scroll, corner, down)
        const to = pinched(from, corner, now)
        const { x, y } = middle(now)
        expect(to.zoom).toBeGreaterThanOrEqual(ZOOM.min)
        expect(to.zoom).toBeLessThanOrEqual(ZOOM.max)
        expect((x - corner.x + to.scroll.x) / to.zoom).toBeCloseTo(from.on.x, 6)
        expect((y - corner.y + to.scroll.y) / to.zoom).toBeCloseTo(from.on.y, 6)
      },
    ),
  )
})

test('fingers that keep their distance only move the board, by as much as they went', () => {
  fc.assert(
    fc.property(
      ...[zoom, point(0, 5000), point(0, 300), fingers, point(-500, 500)],
      (z, scroll, corner, down, by) => {
        const now = down.map(({ x, y }) => ({ x: x + by.x, y: y + by.y })) as unknown as Fingers
        const to = pinched(pinchFrom(z, scroll, corner, down), corner, now)
        expect(to.zoom).toBeCloseTo(z, 6)
        expect(to.scroll.x).toBeCloseTo(scroll.x - by.x, 3)
        expect(to.scroll.y).toBeCloseTo(scroll.y - by.y, 3)
      },
    ),
  )
})

test('back where they came down, the board is as it was, however far they went between', () => {
  fc.assert(
    fc.property(zoom, point(0, 5000), fingers, (z, scroll, down) => {
      const corner = { x: 0, y: 0 }
      const to = pinched(pinchFrom(z, scroll, corner, down), corner, down)
      expect(to.zoom).toBeCloseTo(z, 9)
      expect(to.scroll.x).toBeCloseTo(scroll.x, 6)
      expect(to.scroll.y).toBeCloseTo(scroll.y, 6)
    }),
  )
})
