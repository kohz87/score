import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { boldTasksState as state, detailOf, mount, task } from './BoldTasks-helpers.tsx'

// S5-3: a task has an address of its own (`/b/tasks/:taskId`); the details are open while the address names it.

const sheet = () => screen.findByRole('dialog', { name: 'Task details' })
const shut = () =>
  waitFor(() => expect(screen.queryByRole('dialog', { name: 'Task details' })).toBeNull())
const two = () => {
  state.tasks = [task('t1'), task('t2')]
  for (const one of state.tasks) state.details[one.id as string] = detailOf(one)
}
const closing = [
  ['the cross', () => fireEvent.click(screen.getByRole('button', { name: 'Close task details' }))],
  ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
] as const

test('a link opens the task over the board, and closing it leaves the board, once in the history', async () => {
  for (const [, close] of closing) {
    two()
    const { router, unmount } = mount('/b/home', '/b/tasks/t2')
    expect(await within(await sheet()).findByRole('heading', { name: 'Task t2' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Task t1' })).toBeTruthy()
    close()
    await shut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/b/tasks'))
    await act(() => router.navigate(-1))
    expect(router.state.location.pathname).toBe('/b/home')
    unmount()
  }
})

test('a card gives the address; Back closes the details, Forward opens them, and closing goes back once', async () => {
  for (const [, close] of closing) {
    two()
    const { router, unmount } = mount('/b/home', '/b/tasks?panel=1')
    fireEvent.click(await screen.findByRole('button', { name: 'T1 Task t1' }))
    await sheet()
    // What else the address says stays.
    expect(router.state.location).toMatchObject({ pathname: '/b/tasks/t1', search: '?panel=1' })
    await act(() => router.navigate(-1))
    await shut()
    expect(router.state.location.pathname).toBe('/b/tasks')
    await act(() => router.navigate(1))
    await sheet()
    close()
    // Twice in a hurry is once.
    fireEvent.keyDown(document, { key: 'Escape' })
    await shut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/b/tasks'))
    // And it opens again from there.
    await act(() => router.navigate(1))
    await sheet()
    unmount()
  }
})

test('a task that isn’t in the list yet is read by itself', async () => {
  state.tasks = [task('t1')]
  state.details['t-new'] = detailOf(task('t-new', { title: 'Brand new' }))
  mount('/b/tasks/t-new')
  expect(await within(await sheet()).findByRole('heading', { name: 'Brand new' })).toBeTruthy()
})

test('a task that is gone says so kindly, and leads to the board', async () => {
  for (const [id, words] of [
    ['t-none', /^It was deleted, or the link isn’t whole/],
    ['t-old', /^“Task t-old” was archived/],
  ] as const) {
    two()
    state.details['t-old'] = detailOf(task('t-old', { hermesStatus: 'archived', column: 'done' }))
    const { router, unmount } = mount(`/b/tasks/${id}`)
    const gone = await sheet()
    expect(
      await within(gone).findByRole('heading', { name: 'This task isn’t here any more' }),
    ).toBeTruthy()
    expect(within(gone).getByRole('status').textContent).toMatch(words)
    fireEvent.click(within(gone).getByRole('button', { name: 'Show the board' }))
    await shut()
    await waitFor(() => expect(router.state.location.pathname).toBe('/b/tasks'))
    expect(screen.getByRole('article', { name: 'Task t1' })).toBeTruthy()
    unmount()
  }
})
