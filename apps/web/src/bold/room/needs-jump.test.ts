import { expect, test } from 'vitest'
import { jumpTarget } from './needs-jump.ts'

const view = { top: 100, bottom: 500 }

// Replaces pins-overflow.test.ts (the pinned box's "N more below" arithmetic): the chip counts cards out of view.
test('no chip while every card is in view (its bottom above the view’s bottom; a card cut off at the top still shows)', () => {
  expect(
    jumpTarget(view, [
      { key: 'a', top: 120, bottom: 220 },
      { key: 'b', top: 450, bottom: 500 },
      { key: 'c', top: 20, bottom: 140 },
    ]),
  ).toBeNull()
})

test('a card entirely below the view points down and is the target', () => {
  expect(jumpTarget(view, [{ key: 'a', top: 520, bottom: 640 }])).toEqual({
    count: 1,
    direction: 'down',
    key: 'a',
  })
})

test('a card entirely above the view points up', () => {
  expect(jumpTarget(view, [{ key: 'a', top: -200, bottom: 40 }])).toEqual({
    count: 1,
    direction: 'up',
    key: 'a',
  })
})

test('with cards on both sides the count is all of them and the target is the nearest', () => {
  expect(
    jumpTarget(view, [
      { key: 'far-up', top: -900, bottom: -700 },
      { key: 'near-down', top: 540, bottom: 700 },
      { key: 'in-view', top: 200, bottom: 300 },
    ]),
  ).toEqual({ count: 2, direction: 'down', key: 'near-down' })
})

// Until RT.U1-1 the chip floated over the stream and a card under it was counted as out of view (chipClearance). The
// chip has a row of its own now (needs-inline.test.tsx, e2e/v2-protected-clear.spec.ts), so the view's edge is the limit.
test('a card cut off at the bottom counts as below, however little of it is missing', () => {
  expect(jumpTarget(view, [{ key: 'a', top: 300, bottom: 501 }])).toEqual({
    count: 1,
    direction: 'down',
    key: 'a',
  })
})

test('the nearest card is measured from the view’s bottom edge', () => {
  const result = jumpTarget(view, [
    { key: 'far', top: 900, bottom: 1000 },
    { key: 'near', top: 490, bottom: 530 },
  ])
  expect(result).toEqual({ count: 2, direction: 'down', key: 'near' })
})
