import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { BoardLink } from '@score/contract'
import { YOU } from './board-copy.ts'
import {
  canvasSize,
  edgePoint,
  linkNear,
  newCard,
  placed,
  reached,
  scrolledTo,
  tabOrder,
  zoomed,
  type Box,
} from './board-geometry.ts'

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

const link = (id: string, from: string, to: string): BoardLink => ({ id, from, to, by: YOU })

test('Tab goes through every card in reading order, then through the connections, and round', () => {
  const at = (id: string, x: number, y: number) => ({ id, x, y })
  const items = [at('c', 300, 90), at('a', 40, 40), at('b', 60, 90)]
  const order = tabOrder(items, [link('l2', 'c', 'a'), link('l1', 'a', 'c')])
  expect(order).toEqual(['a', 'b', 'c', 'l1', 'l2'])
  let now = reached(order, null, 1)
  const seen = order.map(() => {
    const here = now
    now = reached(order, now, 1)
    return here
  })
  expect(seen).toEqual(order)
  expect(now).toBe('a')
  expect(reached(order, null, -1)).toBe('l2')
  expect(reached(order, 'a', -1)).toBe('l2')
  expect(reached([], null, 1)).toBeNull()
})

test('a click within 8 pixels chooses the nearest connection', () => {
  const cards = new Map<string, Box>([
    ['a', { x: 0, y: 0, w: 100, h: 40 }],
    ['b', { x: 300, y: 0, w: 100, h: 40 }],
    ['c', { x: 300, y: 40, w: 100, h: 40 }],
  ])
  const links = [link('ab', 'a', 'b'), link('ac', 'a', 'c')]
  const near = (x: number, y: number) => linkNear(links, cards, { x, y })
  expect([near(200, 13), near(200, 11), near(120, 21), near(280, 50)]).toEqual([
    ...['ab', null, 'ab', 'ac'],
  ])
  // Not behind its ends.
  expect(near(50, 20)).toBeNull()
})

test('what a key reaches comes into sight, and nothing scrolls when it is', () => {
  fc.assert(
    fc.property(box, box, (sight, card) => {
      const { x, y } = scrolledTo(sight, card)
      const fits = (size: number, long: number) => long + 48 <= size
      if (fits(sight.w, card.w)) {
        expect(card.x).toBeGreaterThanOrEqual(x)
        expect(card.x + card.w).toBeLessThanOrEqual(x + sight.w)
      }
      if (fits(sight.h, card.h)) {
        expect(card.y).toBeGreaterThanOrEqual(y)
        expect(card.y + card.h).toBeLessThanOrEqual(y + sight.h)
      }
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0)
      expect(scrolledTo({ ...sight, x, y }, card)).toEqual({ x, y })
    }),
  )
})
