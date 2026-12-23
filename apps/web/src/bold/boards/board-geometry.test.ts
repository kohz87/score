import fc from 'fast-check'
import { expect, test } from 'vitest'
import { canvasSize, edgePoint, newCard, placed, zoomed, type Box } from './board-geometry.ts'

const box = fc.record({
  ...{ x: fc.nat(20_000), y: fc.nat(20_000) },
  ...{ w: fc.integer({ min: 20, max: 4_000 }), h: fc.integer({ min: 20, max: 4_000 }) },
})

test('an arrow leaves a card at its edge, on the way to the other card', () => {
  fc.assert(
    fc.property(box, box, (a, b) => {
      const { x, y } = edgePoint(a, b)
      const [cx, cy] = [a.x + a.w / 2, a.y + a.h / 2]
      const [dx, dy] = [b.x + b.w / 2 - cx, b.y + b.h / 2 - cy]
      if (dx === 0 && dy === 0) return expect({ x, y }).toEqual({ x: cx, y: cy })
      const across = Math.abs(x - cx) / (a.w / 2)
      const down = Math.abs(y - cy) / (a.h / 2)
      expect(Math.max(across, down)).toBeCloseTo(1, 6)
      expect((x - cx) * dy).toBeCloseTo((y - cy) * dx, 0)
      expect((x - cx) * dx + (y - cy) * dy).toBeGreaterThan(0)
    }),
  )
})

test('the canvas is the prototype’s until a card needs more', () => {
  expect(canvasSize([{ x: 340, y: 230, w: 180, h: 80 }])).toEqual({ w: 1400, h: 900 })
  expect(canvasSize([{ x: 1390, y: 10, w: 180, h: 80 }])).toEqual({ w: 1770, h: 900 })
})

test('a place is a whole number the server takes; the zoom keeps to its steps', () => {
  fc.assert(
    fc.property(fc.double({ noNaN: true }), fc.double({ noNaN: true }), (x, y) => {
      for (const at of Object.values(placed({ x, y }))) {
        expect(Number.isInteger(at)).toBe(true)
        expect(at >= 0 && at <= 20_000).toBe(true)
      }
    }),
  )
  let zoom = 1
  const seen = Array.from({ length: 8 }, () => (zoom = zoomed(zoom, 0.1)))
  expect(seen).toEqual([1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.6, 1.6])
  for (let at = 0; at < 20; at++) zoom = zoomed(zoom, -0.1)
  expect(zoom).toBe(0.5)
})

test('a new card is where the prototype puts it, or in the middle of what is in sight', () => {
  const place = (sight: Box) => {
    const { x, y } = newCard('sticky', 'id', sight, () => 0.5)
    return { x, y }
  }
  expect(place({ x: 0, y: 0, w: 1114, h: 789 })).toEqual({ x: 630, y: 110 })
  expect(place({ x: 0, y: 0, w: 390, h: 500 })).toEqual({ x: 110, y: 210 })
  expect(place({ x: 2_000, y: 1_000, w: 1000, h: 600 })).toEqual({ x: 2415, y: 1260 })
})
