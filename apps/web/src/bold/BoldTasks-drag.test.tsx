import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import * as fc from 'fast-check'
import { expect, test, vi } from 'vitest'
import {
  boldTasksState as state,
  card,
  column,
  detailOf,
  drop,
  hold,
  json,
  letGo,
  mount,
  posts,
  task,
} from './BoldTasks-helpers.tsx'

// RT.U1-40: moving a task that Score keeps, by hand.

const score = (id: string, column: string, hermesStatus: string, patch = {}) =>
  task(id, { by: 'score', column, hermesStatus, ...patch })
const bodies = () => posts().map((item) => JSON.parse(String(item.init!.body)) as unknown)
const ready = (id: string) =>
  screen.findByRole('button', { name: `${id.toUpperCase()} Task ${id}` })
/** The server moves it, and the list has it from the next read on. */
const becomes = (id: string, column: string, hermesStatus: string) => {
  state.tasks = state.tasks.map((item) =>
    item.id === id ? { ...item, column, hermesStatus, note: null } : item,
  )
}
/** Asked anew each time: a card that changes its column is drawn anew. */
const alertOf = (id: string) => waitFor(() => within(card(id)).getByRole('alert').textContent)
const refusal = (status: number, message: string) =>
  json({ error: { code: 'conflict', message } }, status)

test('U1-40a: a done task is picked up by its title and opened again; it stands there at once', async () => {
  state.tasks = [score('t1', 'done', 'done')]
  let answer: (response: Response) => void = () => undefined
  const slow = new Promise<Response>((resolve) => (answer = resolve))
  mount()
  await ready('t1')
  state.onAction = () => slow as unknown as Response
  drop('t1', 'To do')
  // Before any answer.
  expect(within(column('To do')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
  // A second drop meanwhile asks for nothing.
  hold('t1', 'Doing')
  expect(column('Doing').textContent).toContain('It is being moved already.')
  letGo('Doing')
  becomes('t1', 'planned', 'todo')
  await act(async () => answer(json({ hermesStatus: 'todo' })))
  expect(bodies()).toEqual([{ action: 'reopen', from: 'done' }])
  expect(within(column('To do')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
})

test('refused by the server: it goes back, with the server’s sentence, and the next try is a new request', async () => {
  state.tasks = [score('t1', 'planned', 'todo')]
  state.onAction = () => refusal(409, 'Choose who does this task first.')
  mount()
  await ready('t1')
  drop('t1', 'Doing')
  expect(await alertOf('t1')).toBe('Choose who does this task first.')
  expect(within(column('To do')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
  drop('t1', 'Doing')
  await waitFor(() => expect(posts()).toHaveLength(2))
  const keys = posts().map((item) => new Headers(item.init!.headers).get('Idempotency-Key'))
  expect(keys[0]).not.toBe(keys[1])
})

test('the connection breaks: it goes back, and the same move sent again has the same key', async () => {
  state.tasks = [score('t1', 'planned', 'todo')]
  state.onAction = () => {
    throw new TypeError('Failed to fetch')
  }
  mount()
  await ready('t1')
  drop('t1', 'Done')
  expect(await alertOf('t1')).toBe('Couldn’t move this task. Try again.')
  expect(within(column('To do')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
  drop('t1', 'Done')
  await waitFor(() => expect(posts()).toHaveLength(2))
  const keys = posts().map((item) => new Headers(item.init!.headers).get('Idempotency-Key'))
  expect(keys[0]).toBe(keys[1])
})

test('Escape puts it back, a click still opens the details, and the click that ends a drag doesn’t', async () => {
  state.tasks = [score('t1', 'done', 'done')]
  mount()
  const title = await ready('t1')
  hold('t1', 'To do')
  expect(document.querySelector('.bold-tb-lifted')?.getAttribute('aria-hidden')).toBe('true')
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(document.querySelector('.bold-tb-lifted')).toBeNull()
  letGo('To do')
  fireEvent.click(title, { detail: 1 })
  expect([posts(), screen.queryByRole('dialog')]).toEqual([[], null])
  fireEvent.pointerDown(title, { isPrimary: true, pointerId: 1, pointerType: 'mouse', button: 0 })
  fireEvent.pointerUp(window, { pointerId: 1 })
  fireEvent.click(title, { detail: 1 })
  expect(screen.getByRole('dialog', { name: 'Task details' })).toBeTruthy()
})

test('a finger: a swipe scrolls, a rest of 300 ms picks the card up', async () => {
  state.tasks = [score('t1', 'done', 'done')]
  mount()
  const title = await ready('t1')
  hold('t1', 'Done')
  letGo('Done')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    const finger = { isPrimary: true, pointerId: 7, pointerType: 'touch', button: 0 }
    const held = () => document.querySelector('.bold-tb-lifted') !== null
    fireEvent.pointerDown(title, { ...finger, clientX: 700, clientY: 100 })
    fireEvent.pointerMove(window, { ...finger, clientX: 700, clientY: 80 })
    act(() => void vi.advanceTimersByTime(400))
    expect(held()).toBe(false)
    // This one only stops a board that still runs from the swipe; the browser would take the card out of it.
    fireEvent.pointerDown(title, { ...finger, clientX: 700, clientY: 100 })
    fireEvent.touchStart(title, { cancelable: false })
    act(() => void vi.advanceTimersByTime(400))
    expect(held()).toBe(false)
    fireEvent.pointerDown(title, { ...finger, clientX: 700, clientY: 100 })
    fireEvent.touchStart(title)
    act(() => void vi.advanceTimersByTime(290))
    expect(held()).toBe(false)
    act(() => void vi.advanceTimersByTime(20))
    expect(held()).toBe(true)
    // Held, the page doesn't scroll under it.
    expect(fireEvent.touchMove(title)).toBe(false)
    fireEvent.pointerMove(window, { ...finger, clientX: 100, clientY: 100 })
    fireEvent.pointerUp(window, { ...finger, clientX: 100, clientY: 100 })
    expect(fireEvent.touchMove(title)).toBe(true)
  } finally {
    vi.useRealTimers()
  }
  await waitFor(() => expect(bodies()).toEqual([{ action: 'reopen', from: 'done' }]))
})

test('a task that is worked on: Stop, the wait for its end, then the move', async () => {
  state.tasks = [score('t1', 'working', 'running')]
  state.details.t1 = detailOf(state.tasks[0]!)
  const act1: string[] = []
  state.onAction = (id, { action, from }) => {
    act1.push(`${action} ${from}`)
    if (action === 'stop') return json({ hermesStatus: 'running' })
    return json({ hermesStatus: 'todo' })
  }
  mount()
  await ready('t1')
  drop('t1', 'To do')
  const dialog = screen.getByRole('dialog', { name: 'Stop the work' })
  expect(dialog.textContent).toContain('Stop the work and move it to To do?')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stop and move' }))
  expect((await within(card('t1')).findByRole('status')).textContent).toBe('Stopping the work…')
  await new Promise((done) => setTimeout(done, 700))
  // Its run still writes: nothing but the Stop was sent, and it stands in Doing.
  expect(act1).toEqual(['stop working'])
  expect(within(column('Doing')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
  becomes('t1', 'planned', 'todo')
  state.details.t1 = detailOf(score('t1', 'planned', 'todo'))
  await waitFor(
    () => expect(within(column('To do')).getByRole('article', { name: 'Task t1' })).toBeTruthy(),
    { timeout: 3000 },
  )
  // The Stop alone puts it back.
  expect(act1).toEqual(['stop working'])
})

test('a Stop that fails, and work that ended before it: nothing moves, and it says so', async () => {
  state.tasks = [score('t1', 'working', 'running')]
  state.onAction = () => json({ error: { code: 'internal', message: 'x' } }, 500)
  mount()
  await ready('t1')
  const stopIt = () => {
    drop('t1', 'Done')
    fireEvent.click(screen.getByRole('button', { name: 'Stop and move' }))
  }
  stopIt()
  expect(await alertOf('t1')).toMatch(/Couldn’t stop the work/)
  expect(within(column('Doing')).getByRole('article', { name: 'Task t1' })).toBeTruthy()
  state.onAction = () => json({ hermesStatus: 'running' })
  state.details.t1 = detailOf(score('t1', 'in_review', 'review'))
  stopIt()
  await within(card('t1')).findByText('The work ended before it was stopped. Nothing was moved.')
  expect(bodies()).toEqual([
    { action: 'stop', from: 'working' },
    { action: 'stop', from: 'working' },
  ])
})

test('a finished task dropped on Doing opens its details at the words for the agent', async () => {
  state.tasks = [
    score('t1', 'in_review', 'review', { need: { kind: 'check', why: 'Look.', choices: [] } }),
  ]
  mount()
  await ready('t1')
  hold('t1', 'Doing')
  expect(column('Doing').textContent).toContain('Say what to change')
  letGo('Doing')
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText(/^What should change/)),
  )
  expect(posts()).toEqual([])
})

test('a card that waits for an answer is picked up, and every other column says so', async () => {
  state.tasks = [score('t1', 'needs_you', 'running')]
  mount()
  await ready('t1')
  hold('t1', 'Done')
  for (const name of ['To do', 'Doing', 'Done'])
    expect(column(name).textContent).toContain('It waits for your answer. Open it to decide.')
  letGo('Done')
  expect(posts()).toEqual([])
})

const PLACES: [string, string][] = [
  ['planned', 'todo'],
  ['working', 'running'],
  ['in_review', 'review'],
  ['needs_you', 'blocked'],
  ['needs_you', 'running'],
  ['done', 'done'],
]
test('for any task: the menu, the columns and the buttons in the details offer the same moves', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.constantFrom(...PLACES),
      fc.constantFrom('score', undefined),
      async ([place, status], by) => {
        const need =
          by === 'score' && place === 'in_review'
            ? { kind: 'check', why: 'Look.', choices: [] }
            : null
        state.tasks = [task('t1', { by, column: place, hermesStatus: status, need })]
        state.details.t1 = detailOf(state.tasks[0]!)
        cleanup()
        mount()
        const title = await ready('t1')
        hold('t1', 'nowhere')
        const regions = screen.getAllByRole('region')
        const says = (drops: string[]) =>
          regions
            .filter((item) => drops.includes(item.getAttribute('data-drop') ?? 'from'))
            .map((item) => item.getAttribute('aria-label'))
        const takes = says(['open'])
        const here = says(['from'])
        expect(here).toHaveLength(1)
        for (const name of says(['no']))
          expect(column(name!).querySelector('.bold-tb-drop')!.textContent).toMatch(/\.$/)
        fireEvent.keyDown(window, { key: 'Escape' })
        const menu = within(card('t1')).queryByRole<HTMLSelectElement>('combobox')
        const inMenu = [...(menu?.options ?? [])].map((option) => option.text)
        expect(inMenu.filter((name) => !here.includes(name))).toEqual(takes)
        fireEvent.click(title)
        const details = screen.getByRole('dialog', { name: 'Task details' })
        const buttons = [
          ...details.querySelectorAll('.bold-tb-moves button, .bold-tb-needs-block button'),
        ].map((button) => button.textContent)
        // "Ask for review" moves nothing on the board.
        expect(buttons.filter((label) => label !== 'Ask for review')).toHaveLength(takes.length)
      },
    ),
    { numRuns: 24 },
  )
}, 30_000)
