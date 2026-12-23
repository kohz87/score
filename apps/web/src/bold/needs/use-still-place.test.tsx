import { cleanup, fireEvent, render } from '@testing-library/react'
import fc from 'fast-check'
import { useRef } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { useStillPlace } from './use-still-place.ts'

// U4-11k: buttons never move away from somebody who looks at them, because something above them loads later. jsdom has no
// layout, so rows with heights stand in for it.

const VIEW = 300
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function List() {
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useStillPlace(box, list, true)
  return (
    <div ref={box} data-testid="box">
      <div ref={list} data-testid="list" />
    </div>
  )
}

function place(heights: readonly number[]) {
  let grown = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(run: () => void) {
        grown = run
      }
      observe() {}
      disconnect() {}
    },
  )
  const { getByTestId } = render(<List />)
  const [box, list] = [getByTestId('box'), getByTestId('list')]
  const rows: { row: HTMLElement; height: number }[] = []
  const topOf = (row: HTMLElement) =>
    rows
      .slice(
        0,
        rows.findIndex((one) => one.row === row),
      )
      .reduce((sum, one) => sum + one.height, 0) - box.scrollTop
  const add = (at: number, height: number) => {
    const row = document.createElement('button')
    row.getBoundingClientRect = () => ({ top: topOf(row), bottom: topOf(row) + height }) as DOMRect
    rows.splice(at, 0, { row, height })
    list.insertBefore(row, list.children[at] ?? null)
    return row
  }
  heights.forEach((height, at) => add(at, height))
  box.getBoundingClientRect = () => ({ top: 0, bottom: VIEW, left: 0, width: 100 }) as DOMRect
  Object.defineProperty(box, 'clientHeight', { value: VIEW })
  Object.defineProperty(box, 'scrollHeight', { get: () => 1_000_000 })
  document.elementFromPoint = (_, y) =>
    rows.find(({ row, height }) => topOf(row) <= y && y < topOf(row) + height)?.row ?? list
  return {
    ...{ add, rows, topOf, grown: () => grown() },
    scrollTo(top: number) {
      box.scrollTop = top
      fireEvent.scroll(box)
    },
    middle: () => document.elementFromPoint(50, VIEW / 2) as HTMLElement,
  }
}

test('U4-11k: after a scroll without the pointer, what is in the middle stays there, whatever loads above it', () => {
  const height = fc.integer({ min: 20, max: 200 })
  fc.assert(
    fc.property(
      fc.array(height, { minLength: 8, maxLength: 12 }),
      fc.integer({ min: 1, max: 400 }),
      fc.array(fc.tuple(fc.nat(12), height), { minLength: 1, maxLength: 4 }),
      fc.boolean(),
      (heights, to, later, pressed) => {
        const at = place(heights)
        // A finger was on the first row before it scrolled away, or on nothing.
        if (pressed) fireEvent.pointerDown(at.rows[0]!.row)
        at.scrollTo(to)
        const first = at.rows[0]!
        const inView = at.topOf(first.row) + first.height > 0
        const looked = pressed && inView ? first.row : at.middle()
        const before = at.topOf(looked)
        for (const [where, tall] of later) {
          at.add(Math.min(where, at.rows.length), tall)
          at.grown()
          expect(at.topOf(looked)).toBe(before)
        }
        cleanup()
      },
    ),
  )
})

test('U4-11k: at the very top nobody has chosen a place, so what is new shows itself', () => {
  const at = place([100, 100, 100, 100])
  at.scrollTo(50)
  at.scrollTo(0)
  const first = at.add(0, 80)
  at.grown()
  expect(at.topOf(first)).toBe(0)
})
