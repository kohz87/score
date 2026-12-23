import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { capsOf, KEYS } from './board-keys.ts'
import { agentOf, testCard, TestBoard } from './board-test-server.ts'
import { cardWith, openBoards } from './boards-test-helpers.tsx'
import { actsOfTab } from './use-board.ts'

// The page of boards without a mouse, its Undo and its export (RT.U2-5).

const DRAFT = testCard({ text: 'Draft notes' })
const PUSH = testCard({ x: 340, text: 'Push release' })
let board: TestBoard

beforeEach(() => {
  window.sessionStorage.clear()
  actsOfTab.clear()
  board = new TestBoard()
  board.act({ type: 'add', item: DRAFT })
  board.act({ type: 'add', item: PUSH }, agentOf('designer'))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const canvas = () => screen.getByRole('application', { name: 'Board' })
/** Whether the page took the key; otherwise it is the browser's. */
const key = (name: string, more: object = {}) =>
  !fireEvent.keyDown(document.activeElement!, { key: name, ...more })
const said = () => document.querySelector('.board-page .bold-sr-only')!.textContent
const texts = () => [...board.copy.items.values()].map(({ text }) => text)
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Text of the card' })
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })

test('cards are made, written, connected, moved and deleted without a mouse, and each is said', async () => {
  const stage = await openBoards([board])
  act(() => canvas().focus())
  key('Tab')
  expect(said()).toBe('Sticky, Draft notes, by builder')
  key('c')
  key('Tab')
  expect(said()).toBe('Sticky, Push release, by designer')
  key('Enter')
  expect(said()).toBe('Connected Draft notes to Push release')
  await waitFor(() => expect(board.copy.links.size).toBe(1))
  expect(cardWith('Push release').getAttribute('aria-label')).toBe(
    'Sticky, Push release, by designer, connected from Draft notes',
  )

  key('s')
  expect(document.activeElement).toBe(field())
  // Shortcuts are letters here.
  expect(key('c')).toBe(false)
  fireEvent.change(field(), { target: { value: 'Third' } })
  key('Tab')
  expect(document.activeElement).toBe(canvas())
  expect(said()).toBe('Text saved.')
  await waitFor(() => expect(texts()).toContain('Third'))

  const third = [...board.copy.items.values()].find(({ text }) => text === 'Third')!
  const before = stage.sent.length
  for (let count = 0; count < 3; count++) key('ArrowRight')
  key('ArrowDown', { shiftKey: true })
  await waitFor(() => expect(said()).toBe('Moved.'))
  await waitFor(() =>
    expect(board.copy.items.get(third.id)).toMatchObject({ x: third.x + 30, y: third.y + 1 }),
  )
  expect(stage.sent).toHaveLength(before + 1)

  key('Delete')
  expect(said()).toBe('Deleted. Undo with Control Z.')
  await waitFor(() => expect(texts()).not.toContain('Third'))
  key('z', { ctrlKey: true })
  await waitFor(() => expect(said()).toBe('Undone.'))
  await waitFor(() => expect(texts()).toContain('Third'))
})

test('a connection is reached after the cards and can be deleted', async () => {
  board.act({ type: 'connect', id: testCard().id, from: DRAFT.id, to: PUSH.id })
  await openBoards([board])
  act(() => canvas().focus())
  for (let count = 0; count < 3; count++) key('Tab')
  expect(said()).toBe('Connection from Draft notes to Push release')
  expect(document.querySelectorAll('.board-lines line[data-selected]')).toHaveLength(1)
  key('Backspace')
  await waitFor(() => expect(board.copy.links.size).toBe(0))
  expect(board.copy.items.size).toBe(2)
})

test('Escape, then Tab, leaves the board; no key works outside the canvas', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  expect(key('Tab')).toBe(true)
  key('Escape')
  expect(document.querySelector('[data-selected]')).toBeNull()
  expect(key('Tab')).toBe(false)
  // Back again, Tab goes to the cards as before.
  act(() => button('+ Sticky').focus())
  for (const name of ['s', 'b', 'Delete', 'Tab']) expect(key(name), name).toBe(false)
  act(() => canvas().focus())
  expect(key('Tab')).toBe(true)
  // The ⋯ of the chosen card lies in the canvas, but its keys are its own.
  act(() => button('Card menu').focus())
  for (const name of ['s', 'Delete', 'Enter', 'ArrowLeft']) expect(key(name), name).toBe(false)
  expect(board.copy.items.size).toBe(2)
})

test('a page that was left answers no key (NEW e2e-2)', async () => {
  const stage = await openBoards([board])
  act(() => canvas().focus())
  key('Tab')
  stage.unmount()
  for (const name of ['Delete', 's', 'ArrowLeft'])
    for (const target of [document.body, document, window]) fireEvent.keyDown(target, { key: name })
  await act(async () => {})
  expect(stage.sent).toEqual([])
  expect(board.copy.items.size).toBe(2)
})

test('the menu of a card opens with Shift+F10, and the focus goes back to the board', async () => {
  await openBoards([board])
  act(() => canvas().focus())
  key('Tab')
  key('F10', { shiftKey: true })
  fireEvent.click(screen.getByText('Bring to front'))
  expect(said()).toBe('Brought to the front.')
  expect(document.activeElement).toBe(canvas())
  await waitFor(() => expect(board.copy.items.get(DRAFT.id)!.layer).toBe(3))
})

test('Undo leaves what somebody else did, says why, and is off when nothing is left', async () => {
  const stage = await openBoards([board])
  expect(button('Undo').disabled).toBe(true)
  fireEvent.click(button('+ Sticky'))
  await waitFor(() => expect(board.copy.items.size).toBe(3))
  const id = [...board.copy.items.keys()].at(-1)!
  board.act({ type: 'move', id, x: 9, y: 9 })
  fireEvent.click(button('Undo'))
  expect(await screen.findByText('builder has changed this card since.')).toBeDefined()
  expect(button('Undo').disabled).toBe(true)
  expect(board.copy.items.has(id)).toBe(true)
  expect(stage.undos).toEqual([{ changeId: expect.any(String) as string, seq: 3 }])
})

test('Undo still knows one’s own acts after another page was open', async () => {
  const first = await openBoards([board])
  fireEvent.click(button('+ Sticky'))
  await waitFor(() => expect(button('Undo').disabled).toBe(false))
  await waitFor(() => expect(board.copy.items.size).toBe(3))
  first.unmount()
  await openBoards([board])
  fireEvent.click(button('Undo'))
  await waitFor(() => expect(board.copy.items.size).toBe(2))
})

test('what an agent just drew has a button of its own, for a minute', async () => {
  vi.stubGlobal('matchMedia', () => ({
    ...{ matches: false, addEventListener() {}, removeEventListener() {} },
  }))
  await openBoards([board])
  expect(screen.queryByRole('button', { name: /^Undo what/ })).toBeNull()
  vi.useFakeTimers()
  const draw = () => {
    for (const x of [0, 200])
      board.act({ type: 'add', item: testCard({ x, y: 400 }) }, agentOf('designer'), 'run-1')
  }
  act(draw)
  act(() => void vi.advanceTimersByTime(59_000))
  expect(button('Undo what designer drew')).toBeDefined()
  act(() => void vi.advanceTimersByTime(1_000))
  expect(screen.queryByRole('button', { name: /^Undo what/ })).toBeNull()
  act(draw)
  vi.useRealTimers()
  expect(board.copy.items.size).toBe(6)
  fireEvent.click(button('Undo what designer drew'))
  await waitFor(() => expect(board.copy.items.size).toBe(2))
  expect(screen.queryByRole('button', { name: /^Undo what/ })).toBeNull()
})

test('without the panel the button stands with Undo, for the same minute, and the focus goes to the board', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{
      matches: query === '(max-width: 1180px)',
      addEventListener() {},
      removeEventListener() {},
    },
  }))
  await openBoards([board])
  expect(screen.queryByText('Ask an agent to draw')).toBeNull()
  vi.useFakeTimers()
  const draw = () =>
    board.act({ type: 'add', item: testCard({ y: 400 }) }, agentOf('designer'), 'run-1')
  act(() => void draw())
  act(() => void vi.advanceTimersByTime(59_000))
  expect(button('Undo').parentElement!.contains(button('Undo what designer drew'))).toBe(true)
  act(() => void vi.advanceTimersByTime(1_000))
  expect(screen.queryByRole('button', { name: /^Undo what/ })).toBeNull()
  act(() => void draw())
  vi.useRealTimers()
  fireEvent.click(button('Undo what designer drew'))
  expect(document.activeElement).toBe(canvas())
  await waitFor(() => expect(board.copy.items.size).toBe(2))
  expect(screen.queryByRole('button', { name: /^Undo what/ })).toBeNull()
})

test('the list of keys is the table of the keyboard, and the focus goes back to where it was opened', async () => {
  await openBoards([board])
  const list = () => document.querySelector('dialog')
  const shown = () =>
    [...list()!.querySelectorAll('.board-keys > div')].map((row) => [
      [...row.querySelectorAll('kbd')].map((cap) => cap.textContent),
      row.querySelector('dd')!.textContent,
    ])
  act(() => canvas().focus())
  expect(key('?', { shiftKey: true })).toBe(true)
  expect(shown()).toEqual(KEYS.map((row) => [capsOf(row), row.words]))
  // Under the open list the keys of the board are off.
  act(() => canvas().focus())
  expect(key('s')).toBe(false)
  fireEvent(list()!, new Event('cancel', { cancelable: true }))
  expect(list()).toBeNull()
  await waitFor(() => expect(document.activeElement).toBe(canvas()))
  act(() => button('Keys').focus())
  expect(key('?')).toBe(false)
  fireEvent.click(button('Keys'))
  fireEvent.click(screen.getByText('Close', { selector: 'button' }))
  await waitFor(() => expect(document.activeElement).toBe(button('Keys')))
  expect(board.copy.items.size).toBe(2)
})

test('the export shows Mermaid and saves an SVG under the board’s name', async () => {
  const saved: { name: string; blob: Blob }[] = []
  let blob: Blob | undefined
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: (made: Blob) => ((blob = made), 'blob:x'),
      revokeObjectURL() {},
    }),
  )
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push({ name: this.download, blob: blob! })
  })
  board.act({ type: 'connect', id: testCard().id, from: DRAFT.id, to: PUSH.id })
  await openBoards([board])
  fireEvent.click(button('Export'))
  expect(screen.getByLabelText<HTMLTextAreaElement>('Mermaid').value).toBe(
    'flowchart LR\n  n1["Draft notes"]\n  n2["Push release"]\n  n1 --> n2',
  )
  fireEvent.click(screen.getByText('Download SVG'))
  await waitFor(() => expect(saved).toHaveLength(1))
  expect(saved[0]).toMatchObject({ name: 'Release 2.4 plan.svg', blob: { type: 'image/svg+xml' } })
  fireEvent.click(screen.getByText('Close', { selector: 'button' }))
  await waitFor(() => expect(document.activeElement).toBe(button('Export')))
  click.mockRestore()
})
