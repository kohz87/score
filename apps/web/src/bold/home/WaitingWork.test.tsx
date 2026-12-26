import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test } from 'vitest'
import { protectedClasses } from '../../themes/protected-surfaces.ts'
import { emit, mainIs, openApp, server, task } from './home-test-helpers.tsx'

// RT.U5-1: work that only the person starts, on Home.

const READ = '2026-12-25T08:00:00.000Z'
const LATER = '2026-12-25T09:00:00.000Z'
const TITLE = `Slow search ${'and a long title '.repeat(12)}to its end`
const waiting = (change: object = {}) =>
  task({ title: TITLE, column: 'planned', hermesStatus: 'todo', ...change })
beforeEach(() => {
  server.home = {
    ...mainIs('lead'),
    passed: [{ taskId: 't1', messageId: 'm1', held: true, byRule: false }],
  }
  server.tasks = [waiting()]
  detail('Look at <!-- hidden --> the \u202eindex.')
})
function detail(body: string, change: object = {}) {
  server.detail = {
    ...waiting(change),
    ...{ body, createdBy: 'lead', steps: [], activity: [], pendingApproval: null },
    ...{ dependsOn: [], blocks: [], runIds: [], completedAt: null },
  }
}
const card = () => screen.findByRole('region', { name: TITLE })
const start = (inside: HTMLElement) => within(inside).getByRole('button', { name: /^Start / })
const starts = () => server.posts.filter(({ path }) => path === '/api/tasks/t1/actions')

test('it says that it waits, shows the whole title and, on demand, the whole text as it is', async () => {
  openApp('/b/home')
  const one = await card()
  expect(one.textContent).toContain('Waits for you')
  expect(one.textContent).toContain('For builder')
  expect(one.textContent).toContain('words from the web, mail or other people')
  expect(one.textContent).not.toContain('Look at')
  expect(one.getAttribute('data-protected')).toBe('block')
  expect(protectedClasses).toContain('bold-home-ask')
  fireEvent.click(within(one).getByRole('button', { name: 'Show the text' }))
  // What a page would hide, and what turns the text round, is written out.
  const text = await within(one).findByText(/Look at <!-- hidden --> the/)
  expect(text.textContent).toBe('Look at <!-- hidden --> the \\u{202e}index.')
})

test('U5-6g: one that asks for a Start says why in the server’s words and shows the whole text at once', async () => {
  const need = { kind: 'start', why: 'You want to be asked first.', choices: [] }
  server.tasks = [waiting({ column: 'needs_you', need })]
  detail('Look at the index.', { column: 'needs_you', need })
  openApp('/b/home')
  const one = await card()
  await within(one).findByText('Look at the index.')
  expect(one.textContent).toContain('You want to be asked first.')
  fireEvent.click(start(one))
  await waitFor(() =>
    expect(starts()[0]?.body).toEqual({ action: 'start', from: 'needs_you', seen: READ }),
  )
})

test('it says so when the person’s own rule makes it wait, and not that words came from outside', async () => {
  server.home = {
    ...mainIs('lead'),
    passed: [{ taskId: 't1', messageId: 'm1', held: true, byRule: true }],
  }
  openApp('/b/home')
  const one = await card()
  expect(one.textContent).toContain('Your rules say to ask you before work is given out.')
  expect(one.textContent).not.toContain('words from the web')
})

test('two presses start it once; then it is a card like the others', async () => {
  openApp('/b/home')
  const button = start(await card())
  fireEvent.click(button)
  fireEvent.click(button)
  await waitFor(() => expect(starts()).toHaveLength(1))
  expect(starts()[0]!.body).toEqual({ action: 'start', from: 'planned', seen: READ })
  await waitFor(() => expect(button.textContent).toBe('Starting…'))
  act(() => emit('task.upserted', waiting({ column: 'working', hermesStatus: 'running', updatedAt: LATER }))) // prettier-ignore
  const link = await screen.findByRole('link', { name: /Slow search/ })
  expect(link.textContent).toContain('Working')
  expect(screen.queryByRole('button', { name: /^Start / })).toBeNull()
})

test('one that was changed since it was read isn’t started: the new text is shown first', async () => {
  openApp('/b/home')
  const one = await card()
  fireEvent.click(within(one).getByRole('button', { name: 'Show the text' }))
  await within(one).findByText(/Look at/)
  fireEvent.click(within(one).getByRole('button', { name: 'Hide the text' }))
  detail('Delete it all.', { updatedAt: LATER })
  server.tasks = [waiting({ updatedAt: LATER })]
  act(() => emit('task.upserted', waiting({ updatedAt: LATER })))
  server.actions = [{ status: 409, message: 'This task was changed since you read it. Read it again.' }] // prettier-ignore
  fireEvent.click(start(await card()))
  await waitFor(() => expect(starts()[0]?.body['seen']).toBe(READ))
  expect((await screen.findByRole('alert')).textContent).toContain('changed since you read it')
  await screen.findByText('Delete it all.')
  await waitFor(() => expect(start(screen.getByRole('region', { name: TITLE })).hasAttribute('disabled')).toBe(false)) // prettier-ignore
  fireEvent.click(start(await card()))
  await waitFor(() => expect(starts()[1]?.body['seen']).toBe(LATER))
  expect(starts()[1]!.key).not.toBe(starts()[0]!.key)
})

test('one that is gone, or has moved on, is said in the chat', async () => {
  openApp('/b/home')
  server.actions = [
    { status: 409, message: 'x' },
    { status: 404, message: 'x' },
  ]
  detail('', { column: 'working', hermesStatus: 'running' })
  fireEvent.click(start(await card()))
  await screen.findByText(/had moved on already/)
  server.detail = null
  fireEvent.click(start(await card()))
  await screen.findByText(/was deleted, so nothing was started/)
})

test('a lost answer keeps the press: sent again it is the same one', async () => {
  openApp('/b/home')
  server.actions = [{ status: 503, message: 'x' }]
  fireEvent.click(start(await card()))
  expect((await screen.findByRole('alert')).textContent).toContain('Couldn’t start it')
  fireEvent.click(start(await card()))
  await waitFor(() => expect(starts()).toHaveLength(2))
  expect(starts()[1]!.key).toBe(starts()[0]!.key)
})

test('one that the person put back says so too, without a reason that isn’t true; one that waits for a task has no Start', async () => {
  server.home = {
    ...mainIs('lead'),
    passed: [{ taskId: 't1', messageId: 'm1', held: false, byRule: false }],
  }
  openApp('/b/home')
  const one = await card()
  expect(one.textContent).toContain('Waits for you')
  expect(one.textContent).not.toContain('words from the web')
  const badge = { kind: 'starts_after', label: 'Starts after T-3' }
  act(() => emit('task.upserted', waiting({ badge, updatedAt: LATER })))
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Start / })).toBeNull())
})

test('one that nobody has read shows its text at once, also after it was put back, and starts no sooner', async () => {
  server.tasks = [waiting({ readFirst: true })]
  const whole = server.detail
  server.detail = null
  openApp('/b/home')
  const one = await card()
  await within(one).findByText(/Couldn’t load the text/)
  fireEvent.click(within(one).getByRole('button', { name: 'Hide the text' }))
  expect(start(one).hasAttribute('disabled')).toBe(true)
  server.detail = whole
  fireEvent.click(within(one).getByRole('button', { name: 'Show the text' }))
  await waitFor(() => expect(start(one).hasAttribute('disabled')).toBe(false))
  fireEvent.click(start(one))
  await waitFor(() => expect(starts()[0]?.body['seen']).toBe(READ))
})
