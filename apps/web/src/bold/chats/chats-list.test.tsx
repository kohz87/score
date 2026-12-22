import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { chatsState, list, open } from './chats-test-helpers.tsx'

vi.mock('../../notifications/NotificationBridge.tsx', () => ({ NotificationBridge: () => null }))
vi.mock('../../pwa/UpdateBanner.tsx', () => ({ UpdateBanner: () => null }))

test('the top bar calls the room destination Chats', () => {
  open('/b')
  const nav = screen.getByRole('navigation', { name: 'Main' })
  expect(within(nav).getByRole('button', { name: 'Chats' }).getAttribute('aria-current')).toBe(
    'page',
  )
  expect(within(nav).queryByRole('button', { name: 'Room' })).toBeNull()
})

test('the list has Rooms and Direct, newest activity first, with a protected needs-you badge', async () => {
  open('/b')
  const chats = await list()
  await within(chats).findByRole('link', { name: /Feed crew/ })
  const groups = within(within(chats).getByRole('heading', { name: 'Rooms' }).closest('section')!)
  expect(groups.getAllByRole('link').map((link) => link.textContent)).toEqual([
    expect.stringContaining('Feed crew'),
    expect.stringContaining('Team room'),
  ])
  const feed = groups.getByRole('link', { name: /Feed crew/ })
  // v2 rows are one line: the name, unread and the needs-you pill (RT.U1-4).
  expect(feed.textContent).not.toContain('Swap polling')
  expect(within(feed).getByLabelText('2 unread')).toBeDefined()
  const direct = within(within(chats).getByRole('heading', { name: 'Direct' }).parentElement!)
  const reviewer = direct.getByRole('link', { name: /reviewer/ })
  const badge = reviewer.querySelector('.bold-chat-needs')!
  expect(badge.getAttribute('data-protected')).toBe('inline-flex')
  // The open chat is marked.
  expect(groups.getByRole('link', { name: /Team room/ }).getAttribute('aria-current')).toBe('page')
})

test('search filters by name and says so when nothing matches', async () => {
  open('/b')
  const chats = await list()
  await within(chats).findByRole('link', { name: /Feed crew/ })
  // The box is one press away (RT.U1-8), so it does not push the list down.
  expect(within(chats).queryByRole('searchbox')).toBeNull()
  fireEvent.click(within(chats).getByRole('button', { name: 'Find a chat' }))
  const box = within(chats).getByRole('searchbox', { name: 'Search chats' })
  fireEvent.change(box, { target: { value: 'feed' } })
  expect(within(chats).queryByRole('link', { name: /Team room/ })).toBeNull()
  expect(within(chats).queryByRole('heading', { name: 'Direct' })).toBeNull()
  // The Rooms heading stays: it carries the New room button.
  expect(within(chats).getByRole('button', { name: 'New room' })).toBeDefined()
  fireEvent.change(box, { target: { value: 'zzz' } })
  expect(within(chats).getByRole('status').textContent).toContain('No chat matches')
  // Escape closes it, shows every chat again and puts focus back on the button.
  fireEvent.keyDown(box, { key: 'Escape' })
  expect(within(chats).queryByRole('searchbox')).toBeNull()
  expect(within(chats).getByRole('link', { name: /Team room/ })).toBeDefined()
  expect(document.activeElement).toBe(within(chats).getByRole('button', { name: 'Find a chat' }))
})

test('selecting a chat opens it at its address', async () => {
  const router = open('/b')
  const chats = await list()
  fireEvent.click(await within(chats).findByRole('link', { name: /Feed crew/ }))
  await waitFor(() => expect(router.state.location.search).toBe('?room=feed'))
  fireEvent.click(within(await list()).getByRole('link', { name: /builder/ }))
  await waitFor(() => expect(router.state.location.search).toBe('?with=builder'))
})

test('the list has no fold, says what rooms and direct chats are, and New room opens the dialog', async () => {
  window.localStorage.setItem('score.chats.folded', '1')
  open('/b')
  const chats = await list()
  expect(screen.queryByRole('complementary', { name: 'Chats, folded' })).toBeNull()
  expect(within(chats).queryByRole('button', { name: /Fold|Show the chat list/ })).toBeNull()
  expect(chats.textContent).toContain(
    'A room is the whole team on one job. A direct chat is you and one agent.',
  )
  fireEvent.click(within(chats).getByRole('button', { name: 'New room' }))
  expect(await screen.findByRole('dialog', { hidden: true })).toBeDefined()
})

// `/b` always opens a chat (RT.U1-4): the list is never a screen of its own, and an old `?open=1` changes nothing.
test('`/b` opens the default room at every width, with or without ?open=1', async () => {
  for (const width of [390, 700, 1000, 1440])
    for (const path of ['/b', '/b?open=1']) {
      chatsState.width = width
      open(path)
      expect(await screen.findByRole('heading', { level: 1, name: 'Team room' })).toBeDefined()
      expect(screen.queryByRole('complementary', { name: 'Chats' }) !== null).toBe(width > 1180)
      expect(screen.queryByRole('combobox', { name: 'Chat' }) !== null).toBe(width <= 1180)
      cleanup()
    }
})
