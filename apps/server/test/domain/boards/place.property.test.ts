import { randomUUID } from 'node:crypto'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { createPlaces, type Rect } from '../../../src/domain/boards/place.ts'

const size = fc.record({
  w: fc.integer({ min: 20, max: 700 }),
  h: fc.integer({ min: 20, max: 700 }),
})
const taken = fc
  .record({
    ...{ x: fc.nat({ max: 3000 }), y: fc.nat({ max: 3000 }) },
    kind: fc.constantFrom('sticky' as const, 'box' as const, 'frame' as const),
    size,
  })
  .map(({ size: { w, h }, ...rest }) => ({ id: randomUUID(), ...rest, w, h }))
const meets = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

test('a card without a place never lands on another one, whatever stands there and was moved', () => {
  fc.assert(
    fc.property(
      fc.array(taken, { maxLength: 25 }),
      fc.array(fc.record({ size, beside: fc.option(fc.nat()), move: fc.boolean() }), {
        minLength: 1,
        maxLength: 12,
      }),
      (cards, wishes) => {
        const standing = cards.map((card) => ({ ...card }))
        const places = createPlaces(cards)
        for (const { size, beside, move } of wishes) {
          const next = beside === null ? undefined : standing[beside % (standing.length || 1)]
          if (next && move) {
            Object.assign(next, { x: next.y, y: next.x })
            places.move(next.id, { x: next.x, y: next.y })
          }
          const spot = next ? places.beside(next.id, size) : places.free(size)
          const card = { id: randomUUID(), kind: 'sticky' as const, ...spot!, ...size }
          for (const other of standing)
            if (!next || other.kind !== 'frame') expect(meets(card, other)).toBe(false)
          if (next) expect(card.x).toBe(next.x + next.w + 60)
          expect(Number.isInteger(card.x) && card.x >= 0 && card.x <= 20_000).toBe(true)
          expect(Number.isInteger(card.y) && card.y >= 0 && card.y <= 20_000).toBe(true)
          standing.push(card)
          places.put(card)
        }
      },
    ),
    { numRuns: 200 },
  )
})

test('at the edge of the board another free place is taken, and a full board has none', () => {
  const tile = (x: number, y: number, kind: 'box' | 'frame' = 'box') => ({
    ...{ id: `${x}:${y}`, kind, x, y, w: 4000, h: 4000 },
  })
  const size = { w: 180, h: 80 }
  const places = createPlaces([{ ...tile(19_990, 0), w: 180, h: 80 }])
  expect(places.beside('19990:0', size)).toEqual({ x: 40, y: 40 })
  const tiles = Array.from({ length: 36 }, (_, n) => tile((n % 6) * 4000, Math.floor(n / 6) * 4000))
  expect(createPlaces(tiles).free(size)).toBeNull()
  // One tile less, far to the right: it is found though the first columns are full.
  const gap = tiles.filter(({ id }) => id !== '12000:4000')
  const spot = createPlaces(gap).free(size)!
  expect(spot.x).toBeGreaterThan(12_000)
  expect(spot.y).toBeGreaterThan(4000)
})
