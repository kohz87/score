import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { open, shellState } from '../BoldShell-helpers.tsx'
import { shellFetch } from '../BoldShell-fetch.ts'

// RT.U1-30: the bell's panel over the page a person is on.
const panel = () => screen.queryByRole('dialog', { name: 'Needs you' })
const bell = () => screen.getByRole('button', { name: /^Needs you/ })
const tick = () => act(() => new Promise((resolve) => setTimeout(resolve, 5)))

const question = {
  ...{ id: 'q-1', agentId: 'builder', runId: 'run-1', roomId: 'dm-builder', jobId: null },
  ...{ question: 'Which branch?', options: [], multiSelect: false },
  ...{ status: 'pending', answer: null, answeredBy: null, delivery: 'none' },
  ...{ createdAt: '2026-10-24T09:00:00.000Z', expiresAt: null, answeredAt: null },
}
const asking = () => {
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    new URL(String(input), 'http://x').pathname === '/api/questions'
      ? Promise.resolve(Response.json({ asOfSeq: 1, items: [question], nextCursor: null }))
      : shellFetch(input),
  )
}

test('the bell opens it over the page and closes it, and the focus goes in and comes back', async () => {
  open('/b/tasks')
  expect(panel()).toBeNull()
  bell().focus()
  fireEvent.click(bell())
  expect(bell().getAttribute('aria-expanded')).toBe('true')
  expect(document.activeElement).toBe(within(panel()!).getByRole('heading', { name: 'Needs you' }))
  // The page it was opened over is still there.
  expect(screen.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
  expect(panel()!.getAttribute('data-protected')).toBe('flex')
  fireEvent.click(bell())
  expect(panel()).toBeNull()
  expect(document.activeElement).toBe(bell())
})

test.each([
  ['Escape', () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' })],
  ['Close', () => fireEvent.click(within(panel()!).getByRole('button', { name: 'Close' }))],
  ['a press outside', () => fireEvent.pointerDown(document.querySelector('main')!)],
])('%s closes it, and the focus comes back to the bell', async (_, act_) => {
  open('/b/tasks')
  fireEvent.click(bell())
  act_()
  await tick()
  expect(panel()).toBeNull()
  expect(document.activeElement).toBe(bell())
})

test('a press inside, Escape for a menu of a card, and Escape while Search is open leave it', async () => {
  open('/b/tasks')
  fireEvent.click(bell())
  fireEvent.pointerDown(within(panel()!).getByRole('heading', { name: 'Needs you' }))
  await tick()
  expect(panel()).not.toBeNull()
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  panel()!.append(menu)
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
  expect(panel()).not.toBeNull()
  menu.remove()
  document.querySelector('.bold-frame')!.setAttribute('inert', '')
  fireEvent.keyDown(document.body, { key: 'Escape' })
  document.querySelector('.bold-frame')!.removeAttribute('inert')
  expect(panel()).not.toBeNull()
})

test('another page closes it', async () => {
  open('/b/tasks')
  fireEvent.click(bell())
  fireEvent.click(screen.getByRole('button', { name: 'Reports' }))
  await waitFor(() => expect(panel()).toBeNull())
})

test('text typed in a card is still there after the panel was closed and opened', async () => {
  asking()
  open('/b/tasks')
  await waitFor(() => expect(bell().getAttribute('aria-label')).toBe('Needs you, 1 waiting'), {
    timeout: 5000,
  })
  fireEvent.click(bell())
  const box = await within(panel()!).findByRole('textbox')
  fireEvent.input(box, { target: { value: 'half an answer' } })
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(panel()).toBeNull()
  // Closed it asks for nothing of its own: nobody can reach it, and no theme is told to draw it.
  expect(document.querySelector('.bold-needs-panel')?.hasAttribute('hidden')).toBe(true)
  expect(document.querySelector('.bold-needs-panel')?.hasAttribute('data-protected')).toBe(false)
  fireEvent.click(bell())
  expect((within(panel()!).getByRole('textbox') as HTMLTextAreaElement).value).toBe(
    'half an answer',
  )
})

test('the old address opens Chats with the panel, and the address is clean again', async () => {
  const router = open('/b/needs-you')
  await waitFor(() => expect(panel()).not.toBeNull())
  expect(screen.getByRole('button', { name: 'Chats' }).getAttribute('aria-current')).toBe('page')
  expect(router.state.location.pathname).toBe('/b')
  await waitFor(() => expect(router.state.location.search).not.toContain('needs'))
  expect(panel()).not.toBeNull()
})

test('on a phone the page behind it can’t be used, and the bar with the bell can', async () => {
  shellState.phone = true
  open('/b/tasks')
  fireEvent.click(bell())
  expect(document.querySelector('main')?.hasAttribute('inert')).toBe(true)
  expect(bell().closest('[inert]')).toBeNull()
  fireEvent.click(bell())
  expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false)
})
