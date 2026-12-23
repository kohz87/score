import { BOARD_SIDE, boardImageSize, type BoardNewItem } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { fitOf, fitted, type Lines } from './board-fit.ts'
import { PLACE_MAX, type Box } from './board-geometry.ts'
import { dropped } from './board-group.ts'
import { modelOf } from './board-model.ts'
import { GRIPS, gripBoxes, resized } from './board-size.ts'
import { testCard, TestBoard, testImage } from './board-test-server.ts'
import { viewOf } from './board-view.ts'
import { linesOf } from './export-svg.ts'
import { takenBack } from './undo-list.ts'

// U2-10a to U2-10c: whatever is pulled, how far and how often.

/** Every letter is 7 wide, and a line is 20 high; a word that is too long is broken. */
const letters = {
  widest: (text: string) => Math.max(...text.split(/\s+/).map((word) => word.length * 7)),
  high: (texts: readonly Lines[]) =>
    texts.map(({ text, width }) => {
      const room = { width, most: Infinity, bold: false }
      return linesOf(text, room, (one) => one.length * 7).seen.length * 20
    }),
}
const fit = fitOf(letters)
const far = fc.oneof(fc.integer({ min: -90, max: 90 }), fc.integer({ min: -25_000, max: 25_000 }))
const near = (max: number) => fc.oneof(fc.nat(60), fc.integer({ min: max - 60, max }), fc.nat(max))
const side = fc.oneof(
  fc.integer({ min: 20, max: 400 }),
  fc.integer({ min: BOARD_SIDE.min, max: BOARD_SIDE.max }),
)
const words = fc.oneof(
  fc.constantFrom('', 'New card', 'one\ntwo\n\nfour'),
  fc.string({ maxLength: 40 }),
  fc.array(fc.string({ maxLength: 14 }), { maxLength: 130 }).map((all) => all.join(' ')),
)
const pixels = fc.integer({ min: 1, max: 6_000 })
const cards: fc.Arbitrary<BoardNewItem> = fc
  .record({
    ...{ kind: fc.constantFrom('sticky', 'box', 'frame', 'image'), text: words },
    ...{ x: near(PLACE_MAX), y: near(PLACE_MAX), w: side, h: side, across: pixels, down: pixels },
  })
  .map(({ kind, x, y, w, h, text, across, down }) => {
    if (kind !== 'image') return testCard({ kind, x, y, w, h, text })
    const image = { mediaId: '00000000-0000-4000-a000-000000000001', w: across, h: down }
    return testImage({ x, y, image, ...boardImageSize(image, w) })
  })
const pulls = fc.array(
  fc.record({
    grip: fc.constantFrom(...GRIPS),
    /** The places of the mouse on the way; the last is where it lets go. */
    way: fc.array(fc.record({ x: far, y: far }), { minLength: 1, maxLength: 4 }),
    keep: fc.boolean(),
  }),
  { minLength: 1, maxLength: 5 },
)

test('after any pulls a card is within its limits, the opposite corner stands still, no word is cut, and undo gives back the start', () => {
  let changed = 0
  let undone = 0
  fc.assert(
    fc.property(cards, pulls, (card, list) => {
      const server = new TestBoard()
      server.act({ type: 'add', item: card })
      let model = modelOf(server.read())
      const seen = () => fitted(viewOf(model), fit, null).byId.get(card.id)!
      const start = viewOf(model).byId.get(card.id)
      const { image } = card
      const least = { w: fit.narrow(card), h: (w: number) => fit.high(card, w) }
      for (const { grip, way, keep } of list) {
        const from = seen()
        const before = model.acts.length
        for (const by of way) {
          const pull = resized(from, grip, by, { image, keep, least })
          model = { ...model, drag: { id: card.id, ...pull } }
          const now = seen()
          for (const at of [now.x, now.y]) {
            expect(Number.isInteger(at)).toBe(true)
            expect(at >= 0 && at <= PLACE_MAX).toBe(true)
          }
          for (const long of [now.w, now.h]) {
            expect(Number.isInteger(long)).toBe(true)
            expect(long >= BOARD_SIDE.min && long <= BOARD_SIDE.max).toBe(true)
          }
          if (grip.includes('w')) expect(now.x + now.w).toBe(from.x + from.w)
          else expect(now.x).toBe(from.x)
          if (grip.includes('n')) expect(now.y + now.h).toBe(from.y + from.h)
          else expect(now.y).toBe(from.y)
          if (image) expect(boardImageSize(image, now.w)).toEqual({ w: now.w, h: now.h })
          else expect(now.h).toBeGreaterThanOrEqual(fit.high(card, now.w))
          if (!keep && !image && (grip === 'n' || grip === 's')) expect(now.w).toBe(from.w)
          // In proportion, as far as whole numbers, the text and the limits let it be.
          if (keep && !image && now.h > least.h(now.w) && now.h < 4_000 && now.h > 20)
            expect(Math.abs(now.h - (from.h * now.w) / from.w)).toBeLessThanOrEqual(
              1 + from.h / from.w,
            )
        }
        const shown = seen()
        model = dropped(model, new Map([[card.id, from]]))
        // What was seen while pulling is what is there when it is let go.
        expect(seen()).toEqual(shown)
        expect(model.acts.length - before).toBeLessThanOrEqual(1)
        changed += model.acts.length - before
        // The server takes it and has the same.
        const copy = new TestBoard()
        copy.act({ type: 'add', item: card })
        for (const { change } of model.waiting)
          expect(copy.act(change)).toMatchObject({ status: 'applied' })
        const { x, y, w, h } = viewOf(model).byId.get(card.id)!
        expect(copy.copy.items.get(card.id)).toMatchObject({ x, y, w, h })
      }
      while (model.acts.length) {
        model = takenBack(model, 'undo')
        undone += 1
      }
      expect(viewOf(model).byId.get(card.id)).toEqual(start)
    }),
    { numRuns: 2_000 },
  )
  expect(changed).toBeGreaterThan(1_000)
  expect(undone).toBe(changed)
})

test('no pull at all changes nothing, and a small one never makes a card jump', () => {
  fc.assert(
    fc.property(cards, fc.constantFrom(...GRIPS), fc.boolean(), (card, grip, keep) => {
      const least = { w: fit.narrow(card), h: (w: number) => fit.high(card, w) }
      const from = { ...card, h: Math.max(card.h, fit.high(card, card.w)) }
      const { x, y, w, h } = from
      const rules = { image: card.image, keep, least }
      const still = resized(from, grip, { x: 0, y: 0 }, rules)
      expect({ h, ...still }).toEqual({ x, y, w, h })
      const near = resized(from, grip, { x: 1, y: 1 }, rules)
      // Of a very long and thin picture one pixel of the short side is many of the long one.
      if (!card.image && !keep) expect(Math.abs(near.w - w)).toBeLessThanOrEqual(1)
    }),
    { numRuns: 1_000 },
  )
})

const box = fc.record({ x: fc.nat(20_000), y: fc.nat(20_000), w: side, h: side })
test('a corner is as large on the screen at every zoom, 44 for a finger, on the board and never over the middle of the card', () => {
  const inside = ({ x, y, w, h }: Box, at: { x: number; y: number }) =>
    at.x > x && at.x < x + w && at.y > y && at.y < y + h
  fc.assert(
    fc.property(box, fc.integer({ min: 5, max: 16 }), fc.boolean(), (card, tenths, finger) => {
      const zoom = tenths / 10
      const all = gripBoxes(card, zoom, finger)
      expect(all.slice(0, 4).map(({ grip }) => grip)).toEqual(['se', 'nw', 'ne', 'sw'])
      for (const one of all) {
        const long = finger ? 44 : 18
        if (one.grip.length === 2) {
          expect(one.w * zoom).toBeCloseTo(long)
          expect(one.h * zoom).toBeCloseTo(long)
          // The corner itself is in it.
          expect(card.x + (one.grip.includes('w') ? 0 : card.w)).toBeGreaterThanOrEqual(one.x)
          expect(card.y + (one.grip.includes('n') ? 0 : card.h)).toBeGreaterThanOrEqual(one.y)
          expect(Math.min(one.x, one.y)).toBeGreaterThanOrEqual(0)
        } else expect(Math.min(one.w, one.h) * zoom).toBeLessThanOrEqual(10 + 1e-9)
        const away = finger ? card.x > 100 && card.y > 100 : card.x > 40 && card.y > 40
        if (away) {
          const middle = { x: card.x + card.w / 2, y: card.y + card.h / 2 }
          expect(inside(one, middle)).toBe(false)
        }
      }
      expect(all.length).toBeLessThanOrEqual(finger ? 4 : 8)
    }),
    { numRuns: 1_000 },
  )
})
