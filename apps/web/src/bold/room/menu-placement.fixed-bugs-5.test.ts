import fc from 'fast-check'
import { expect, test } from 'vitest'
import { menuBox } from './menu-placement.ts'

// Fixed bug (3.8.1, 7a01f200): on a phone the room, job and chat menus ran off the screen on either side.

test('the menu always lies inside the viewport gutters, wherever the button is', () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 320, max: 2000 }),
      fc.integer({ min: 0, max: 2000 }),
      fc.integer({ min: 20, max: 120 }),
      (viewport, leftRaw, buttonWidth) => {
        const left = Math.min(leftRaw, viewport - buttonWidth)
        const box = menuBox({ left, right: left + buttonWidth }, viewport)
        const absolute = left + box.left
        expect(box.width).toBeLessThanOrEqual(300)
        expect(box.width).toBeGreaterThan(0)
        expect(absolute).toBeGreaterThanOrEqual(14)
        expect(absolute + box.width).toBeLessThanOrEqual(viewport - 14)
      },
    ),
    { numRuns: 100 },
  )
})
