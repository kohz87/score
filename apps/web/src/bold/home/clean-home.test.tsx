import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { mainIs, openApp, server, task } from './home-test-helpers.tsx'

// RT.U5-6: Home says when it holds words from outside, begins anew with one press, and starts several waiting tasks at once.

const START = { kind: 'start', why: 'Read it before you start it.', choices: [] }
const waiting = (id: string, title: string) =>
  task({ ...{ id, key: id.toUpperCase(), title, column: 'needs_you', hermesStatus: 'todo' }, need: START }) // prettier-ignore

test('U5-6h: a marked chat says since when and why, and New chat begins a clean one; a clean one says nothing', async () => {
  server.home = {
    ...mainIs('lead'),
    outside: { source: 'strangers', at: '2026-12-25T08:00:00.000Z' },
  }
  openApp('/b/home')
  const line = await screen.findByText(/This chat holds mail or messages of other people since/)
  const box = line.closest<HTMLElement>('[data-protected]')!
  expect(line.textContent).toContain('waits for your Start')
  fireEvent.click(within(box).getByRole('button', { name: 'New chat' }))
  await waitFor(() => expect(screen.queryByText(/This chat holds/)).toBeNull())
  expect(server.posts.map(({ path }) => path)).toEqual(['/api/home/new-chat'])
  // Also from the menu, when nothing is marked.
  fireEvent.click(screen.getByRole('button', { name: 'Home menu' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'New chat' }))
  await waitFor(() => expect(server.posts).toHaveLength(2))
})

test('U5-6g: one press starts the ticked ones of those listed, each as it stood there', async () => {
  server.home = {
    ...mainIs('lead'),
    passed: ['t1', 't2', 't3'].map((taskId) => ({ taskId, messageId: 'm1', held: true, byRule: false })), // prettier-ignore
  }
  server.tasks = [waiting('t1', 'One'), waiting('t2', 'Two'), waiting('t3', 'Three')]
  const detail = (at: number, body: string) => ({
    ...{ ...server.tasks[at], body, createdBy: 'lead', steps: [], activity: [] },
    ...{ pendingApproval: null, dependsOn: [], blocks: [], runIds: [], completedAt: null },
  })
  server.detail = detail(0, 'All of one.')
  // The text of t2 can't be read; without its tick that holds nothing up.
  server.details = { t3: detail(2, 'All of three.') }
  openApp('/b/home')
  // The whole text stands there without a press.
  await waitFor(() => expect(screen.getAllByRole('button', { name: 'Hide the text' })).toHaveLength(3)) // prettier-ignore
  fireEvent.click(screen.getAllByRole('button', { name: 'Start several (3)' })[0]!)
  const list = screen.getByRole('list', { name: 'Tasks that wait for your Start' })
  expect(within(list).getAllByRole('checkbox')).toHaveLength(3)
  fireEvent.click(within(list).getByRole('checkbox', { name: /Two/ }))
  await within(list).findByText('All of one.')
  await within(list).findByText('All of three.')
  fireEvent.click(screen.getByRole('button', { name: 'Start 2' }))
  expect((await screen.findByText('Started 2.')).getAttribute('role')).toBe('status')
  expect(server.posts.map(({ path, body }) => [path, body])).toEqual(
    ['t1', 't3'].map((id) => [
      `/api/tasks/${id}/actions`,
      { action: 'start', from: 'needs_you', seen: '2026-12-25T08:00:00.000Z' },
    ]),
  )
})
