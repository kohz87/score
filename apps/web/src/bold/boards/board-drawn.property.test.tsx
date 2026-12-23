import type { BoardChange } from '@score/contract'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { agentOf, testCard, TestBoard } from './board-test-server.ts'
import { openBoards } from './boards-test-helpers.tsx'
import { actsOfTab } from './use-board.ts'

beforeEach(() => {
  window.sessionStorage.clear()
  window.localStorage.clear()
  actsOfTab.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const place = fc.integer({ min: 0, max: 9_000 })
const side = fc.integer({ min: 80, max: 600 })
const box = fc.record({ x: place, y: place, w: side, h: side })
const kind = fc.constantFrom('sticky' as const, 'box' as const, 'frame' as const)
/** `nth`: which of the cards that are there. */
const nth = fc.nat()
const step = fc.oneof(
  fc.record({ does: fc.constant('add' as const), kind, box }),
  fc.record({ does: fc.constant('move' as const), nth, box }),
  fc.record({ does: fc.constant('size' as const), nth, box }),
  fc.record({ does: fc.constant('delete' as const), nth }),
  fc.record({ does: fc.constant('front' as const), nth }),
  fc.record({ does: fc.constant('scroll' as const), x: place, y: place }),
  fc.record({ does: fc.constant('zoom' as const), key: fc.constantFrom('+', '-') }),
)

/** Every card of the board, wherever the canvas is scrolled to: so what is in view always is. */
function expectDrawn(board: TestBoard) {
  const drawn = [...document.querySelectorAll<HTMLElement>('[data-board-item]')]
  expect(drawn.map((one) => one.dataset.boardItem).sort()).toEqual(
    [...board.copy.items.keys()].sort(),
  )
  for (const { dataset, style, textContent } of drawn) {
    const { x, y, w, h, text } = board.copy.items.get(dataset.boardItem!)!
    const { left, top, width, height } = style
    expect([left, top, width, height]).toEqual([x, y, w, h].map((at) => `${at}px`))
    expect(textContent).toContain(text)
  }
}

test('what is in view is always drawn, once and in its place: cards come, go, move and grow while one scrolls and zooms', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.record({ kind, box }), { minLength: 1, maxLength: 12 }),
      fc.array(step, { minLength: 1, maxLength: 12 }),
      async (cards, steps) => {
        const board = new TestBoard()
        const add = (one: { kind: 'sticky' | 'box' | 'frame'; box: object }) =>
          board.act({ type: 'add', item: testCard({ kind: one.kind, ...one.box }) })
        cards.forEach(add)
        const stage = await openBoards([board])
        const canvas = screen.getByRole('application', { name: 'Board' })
        expectDrawn(board)
        for (const one of steps) {
          const ids = [...board.copy.items.keys()]
          const tell = (of: (id: string) => BoardChange) => {
            if ('nth' in one && ids.length)
              board.act(of(ids[one.nth % ids.length]!), agentOf('designer'))
          }
          if (one.does === 'add') add(one)
          else if (one.does === 'move')
            tell((id) => ({ type: 'move', id, x: one.box.x, y: one.box.y }))
          else if (one.does === 'size') tell((id) => ({ type: 'size', id, ...one.box }))
          else if (one.does === 'delete') tell((id) => ({ type: 'delete', id }))
          else if (one.does === 'front') tell((id) => ({ type: 'layer', id, to: 'front' }))
          else if (one.does === 'zoom') fireEvent.keyDown(canvas, { key: one.key })
          else
            act(() => {
              Object.assign(canvas, { scrollLeft: one.x, scrollTop: one.y })
              fireEvent.scroll(canvas)
            })
          expectDrawn(board)
        }
        stage.unmount()
      },
    ),
    { numRuns: 25 },
  )
})
