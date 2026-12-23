import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { testCard, TestBoard, testImage } from './board-test-server.ts'
import { cardWith, openBoards } from './boards-test-helpers.tsx'
import { actsOfTab } from './use-board.ts'

// Several cards at once with mouse, finger and keys (RT.U2-9).

const DRAFT = testCard({ x: 60, y: 90, text: 'Draft notes' })
const PUSH = testCard({ x: 340, y: 90, text: 'Push release' })
const PLAN = testImage({ x: 60, y: 300 })
const AROUND = testCard({ kind: 'frame', x: 20, y: 20, w: 560, h: 200, text: 'Around' })
let board: TestBoard

beforeEach(() => {
  window.sessionStorage.clear()
  actsOfTab.clear()
  board = new TestBoard()
  for (const item of [DRAFT, PUSH, PLAN]) board.act({ type: 'add', item })
  board.act({ type: 'connect', id: testCard().id, from: DRAFT.id, to: PUSH.id })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const canvas = () => screen.getByRole('application', { name: 'Board' })
const chosen = () =>
  [...document.querySelectorAll<HTMLElement>('.board-item[data-selected]')]
    .map(({ dataset }) => board.copy.items.get(dataset.boardItem!)!.text)
    .sort()
const said = () => document.querySelector('.board-page .bold-sr-only')!.textContent
const at = (x: number, y: number, more: object = {}) => ({
  ...{ button: 0, isPrimary: true, pointerId: 1, clientX: x, clientY: y },
  ...more,
})
/** Down on it, along these points, and up at the last one. */
function drag(on: Element, points: [number, number][], more: object = {}) {
  fireEvent.pointerDown(on, at(...points[0]!, more))
  for (const point of points.slice(1)) fireEvent.pointerMove(window, at(...point, more))
  fireEvent.pointerUp(window, at(...points.at(-1)!, more))
}
const click = (on: Element, more: object = {}) => drag(on, [[0, 0]], more)
const tap = (on: Element) => click(on, { pointerType: 'touch' })
const places = () =>
  [DRAFT, PUSH, PLAN].map(({ id }) => {
    const { x, y } = board.copy.items.get(id)!
    return [x, y]
  })
const START = [
  [60, 90],
  [340, 90],
  [60, 300],
]

test('several chosen cards are dragged together with their connection, and one Undo brings all back', async () => {
  const stage = await openBoards([board])
  click(cardWith('Draft notes'))
  click(cardWith('Push release'), { shiftKey: true })
  const card = cardWith('Push release')
  fireEvent.pointerDown(card, at(0, 0))
  fireEvent.pointerMove(window, at(30, 40))
  // Both are seen where they are going, and their line with them.
  expect(cardWith('Draft notes').style).toMatchObject({ left: '90px', top: '130px' })
  expect(card.style).toMatchObject({ left: '370px', top: '130px' })
  expect(document.querySelector('.board-lines line')!.getAttribute('y1')).toBe('170')
  expect(stage.sent).toHaveLength(0)
  fireEvent.pointerUp(window, at(30, 40))
  await waitFor(() =>
    expect(places()).toEqual([
      [90, 130],
      [370, 130],
      [60, 300],
    ]),
  )
  expect(chosen()).toEqual(['Draft notes', 'Push release'])
  expect(board.copy.links.size).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  await waitFor(() => expect(places()).toEqual(START))
  expect(stage.undos).toHaveLength(1)
})

test('at an edge the group stops as a whole, so its cards lie to each other as before', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  fireEvent.keyDown(canvas(), { key: 'a', ctrlKey: true })
  drag(cardWith('Push release'), [
    [500, 500],
    [100, 400],
  ])
  await waitFor(() =>
    expect(places()).toEqual([
      [0, 0],
      [280, 0],
      [0, 210],
    ]),
  )
})

test('the arrow keys move all chosen cards as one act, and make none larger', async () => {
  const stage = await openBoards([board])
  act(() => canvas().focus())
  fireEvent.keyDown(canvas(), { key: 'a', ctrlKey: true })
  fireEvent.keyDown(canvas(), { key: 'ArrowRight' })
  fireEvent.keyDown(canvas(), { key: 'ArrowDown', shiftKey: true })
  fireEvent.keyDown(canvas(), { key: '.' })
  await waitFor(() => expect(said()).toBe('3 cards moved.'))
  await waitFor(() => expect(places()).toEqual(START.map(([x, y]) => [x! + 10, y! + 1])))
  expect(board.copy.items.get(PLAN.id)).toMatchObject({ w: 480, h: 270 })
  expect(stage.sent).toHaveLength(1)
  fireEvent.keyDown(canvas(), { key: 'z', ctrlKey: true })
  await waitFor(() => expect(places()).toEqual(START))
})

test('a click on one of several, without a drag, chooses it alone', async () => {
  await openBoards([board])
  click(cardWith('Draft notes'))
  click(cardWith('Push release'), { shiftKey: true })
  fireEvent.pointerDown(cardWith('Draft notes'), at(0, 0))
  expect(chosen()).toHaveLength(2)
  fireEvent.pointerUp(window, at(1, 1))
  expect(chosen()).toEqual(['Draft notes'])
  expect(places()).toEqual(START)
})

test('"Choose several" of the menu: taps add and leave out, an empty place changes nothing, Done ends it', async () => {
  await openBoards([board])
  tap(cardWith('Draft notes'))
  fireEvent.click(screen.getByRole('button', { name: 'Card menu' }))
  fireEvent.click(screen.getByText('Choose several'))
  const bar = () => screen.queryByRole('group', { name: 'Choose several' })
  expect(within(bar()!).getByText('1 card chosen.')).toBeDefined()
  tap(cardWith('Push release'))
  tap(cardWith('Floor plan'))
  tap(cardWith('Push release'))
  tap(canvas())
  expect(chosen()).toEqual(['Draft notes', 'Floor plan'])
  expect(within(bar()!).getByText('2 cards chosen.')).toBeDefined()
  // A finger that trembles taps; it moves nothing.
  drag(
    cardWith('Push release'),
    [
      [0, 0],
      [4, 3],
    ],
    { pointerType: 'touch' },
  )
  expect(chosen()).toHaveLength(3)
  // A double tap opens no text.
  fireEvent.doubleClick(cardWith('Draft notes'))
  expect(screen.queryByRole('textbox', { name: 'Text of the card' })).toBeNull()
  // While it is on, all of them can be dragged, too.
  drag(
    cardWith('Draft notes'),
    [
      [0, 0],
      [20, 0],
    ],
    { pointerType: 'touch' },
  )
  await waitFor(() => expect(places()).toEqual(START.map(([x, y]) => [x! + 20, y])))
  // A long press opens the menu for all of them.
  fireEvent.contextMenu(cardWith('Draft notes'), { button: 2 })
  expect(screen.getByText('Delete 3 cards')).toBeDefined()
  expect(screen.queryByText('Choose more')).toBeNull()
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  fireEvent.click(within(bar()!).getByRole('button', { name: 'Done' }))
  expect(bar()).toBeNull()
  expect(chosen()).toHaveLength(3)
  expect(document.activeElement).toBe(canvas())
  tap(canvas())
  expect(chosen()).toEqual([])
})

test('Escape, a new card and Connect end "Choose several" too', async () => {
  await openBoards([board])
  const bar = () => screen.queryByRole('group', { name: 'Choose several' })
  const begin = () => {
    tap(cardWith('Draft notes'))
    fireEvent.click(screen.getByRole('button', { name: 'Card menu' }))
    fireEvent.click(screen.getByText('Choose several'))
    expect(bar()).not.toBeNull()
  }
  begin()
  act(() => canvas().focus())
  fireEvent.keyDown(canvas(), { key: 'Escape' })
  expect(bar()).toBeNull()
  begin()
  fireEvent.click(screen.getByRole('button', { name: '→ Connect' }))
  expect(bar()).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Click the first card' }))
  begin()
  fireEvent.click(screen.getByRole('button', { name: '+ Sticky' }))
  expect(bar()).toBeNull()
})

test('Shift and the mouse draw a frame that chooses what it covers, also on a frame, and with what was chosen', async () => {
  board.act({ type: 'add', item: AROUND })
  await openBoards([board])
  const shift = { shiftKey: true }
  // Backwards, from below right; the image is only touched.
  fireEvent.pointerDown(canvas(), at(560, 320, shift))
  fireEvent.pointerMove(window, at(50, 80, shift))
  expect(document.querySelector<HTMLElement>('.board-marked')!.style).toMatchObject({
    ...{ left: '50px', top: '80px', width: '510px', height: '240px' },
  })
  fireEvent.pointerUp(window, at(50, 80, shift))
  expect(document.querySelector('.board-marked')).toBeNull()
  expect(chosen()).toEqual(['Draft notes', 'Push release'])
  expect(said()).toBe('2 cards chosen.')
  drag(
    canvas(),
    [
      [40, 280],
      [700, 700],
    ],
    shift,
  )
  expect(chosen()).toEqual(['Draft notes', 'Floor plan', 'Push release'])
  // It begins on a frame: the frame stays where it is. A click with Shift chooses the frame.
  click(canvas())
  drag(
    cardWith('Around'),
    [
      [330, 80],
      [530, 180],
    ],
    shift,
  )
  expect(chosen()).toEqual(['Push release'])
  expect(board.copy.items.get(AROUND.id)).toMatchObject({ x: 20, y: 20 })
  click(cardWith('Around'), shift)
  expect(chosen()).toEqual(['Around', 'Push release'])
  // The browser took the pointer: nothing is chosen, and no frame stays.
  fireEvent.pointerDown(canvas(), at(0, 0, shift))
  fireEvent.pointerMove(window, at(900, 900, shift))
  fireEvent.pointerCancel(window, at(900, 900, shift))
  expect(document.querySelector('.board-marked')).toBeNull()
  expect(chosen()).toHaveLength(2)
})
