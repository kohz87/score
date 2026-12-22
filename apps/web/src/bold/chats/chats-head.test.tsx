import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { openAllInfoSections } from './info-test-utils.ts'
import { chatsState, open } from './chats-test-helpers.tsx'

vi.mock('../../notifications/NotificationBridge.tsx', () => ({ NotificationBridge: () => null }))
vi.mock('../../pwa/UpdateBanner.tsx', () => ({ UpdateBanner: () => null }))

const head = async (title: string) =>
  (await screen.findByRole('heading', { level: 1, name: title })).closest<HTMLElement>(
    '.bold-room-head',
  )!

test('the room head counts its agents and links them; Info holds owner and workspace and the panel hides and shows', async () => {
  openAllInfoSections()
  open('/b?room=feed')
  const bar = await head('Feed crew')
  await waitFor(() => expect(bar.textContent).toContain('Room · 2 agents'))
  const chips = within(bar).getByRole('group', { name: 'Agents in this chat' })
  await waitFor(() => expect(within(chips).getAllByRole('link')).toHaveLength(2))

  // Beside an open panel the head has no button of its own.
  expect(within(bar).queryByRole('button', { name: /panel|Results/ })).toBeNull()
  fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
  const info = await screen.findByLabelText('Feed crew, chat info')
  const members = within(within(info).getByRole('heading', { name: 'Members' }).parentElement!)
  expect(members.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'leadowner',
    'builder',
  ])
  await waitFor(() => expect(within(info).getByText('activity-feed · /code/feed')).toBeDefined())
  // 3.28.0: the chat's one active job is This job; the finished ones are Past jobs and open read-only.
  const thisJob = within(within(info).getByRole('heading', { name: 'This job' }).parentElement!)
  expect(await thisJob.findByText('Swap polling for a socket')).toBeDefined()
  const pastJobs = within(within(info).getByRole('heading', { name: /Past jobs/ }).parentElement!)
  const past = await pastJobs.findByRole('link', { name: /Feed pagination/ })
  expect(past.getAttribute('href')).toBe('/b?room=feed&job=j-page')

  fireEvent.click(screen.getByRole('button', { name: 'Hide the panel' }))
  expect(document.querySelector('.bold-sidecol')?.hasAttribute('hidden')).toBe(true)
  const show = within(bar).getByRole('button', { name: 'Show panel' })
  expect(show.getAttribute('aria-expanded')).toBe('false')
  await waitFor(() => expect(document.activeElement).toBe(show))
  fireEvent.click(show)
  expect(document.querySelector('.bold-sidecol')?.hasAttribute('hidden')).toBe(false)
  expect(within(bar).queryByRole('button', { name: 'Show panel' })).toBeNull()
})

test('the team room has the same head', async () => {
  open('/b')
  const bar = await head('Team room')
  await waitFor(() => expect(bar.textContent).toContain('Room · 3 agents'))
})

test('a one-to-one is the chat view: the agent’s head in the chat column and its Info in the panel', async () => {
  openAllInfoSections()
  open('/b?with=builder')
  await screen.findByPlaceholderText('Message builder privately')
  const bar = await head('builder')
  expect(bar.textContent).toContain('Direct chat')
  expect(bar.textContent).toContain('Only you and builder see this')
  expect(screen.getByRole('region', { name: 'Chat with builder' })).toBeDefined()
  fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
  const info = await screen.findByLabelText('builder, chat info')
  expect(within(info).getByRole('heading', { name: 'Chats' })).toBeDefined()
  expect(await within(info).findByRole('link', { name: /Sockets or polling/ })).toBeDefined()
  // Another tab keeps the person in this chat.
  fireEvent.click(screen.getByRole('tab', { name: 'Results' }))
  expect(screen.getByRole('region', { name: 'Chat with builder' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Hide the panel' }))
  expect(document.querySelector('.bold-sidecol')?.hasAttribute('hidden')).toBe(true)
})

test('with the list hidden the head’s picker shows the open chat and opens any other, keeping focus', async () => {
  chatsState.width = 1000
  const router = open('/b?room=feed')
  const picker = () => screen.getByRole('combobox', { name: 'Chat' }) as HTMLSelectElement
  await screen.findByRole('option', { name: /@ builder/ })
  await waitFor(() => expect(picker().value).toBe('group:feed'))
  for (const [value, search, title] of [
    ['direct:builder', '?with=builder', 'builder'],
    ['group:team-room', '', 'Team room'],
    ['group:feed', '?room=feed', 'Feed crew'],
  ] as const) {
    picker().focus()
    fireEvent.change(picker(), { target: { value } })
    await waitFor(() => expect(router.state.location.search).toBe(search))
    await screen.findByRole('heading', { level: 1, name: title })
    await waitFor(() => expect(document.activeElement).toBe(picker()))
  }
})

test('an agent that has gone still leaves the picker, so another chat can be opened', async () => {
  chatsState.width = 390
  const router = open('/b?with=gone')
  expect(await screen.findByText('That agent isn’t on your team any more.')).toBeDefined()
  await screen.findByRole('option', { name: /# Feed crew/ })
  fireEvent.change(screen.getByRole('combobox', { name: 'Chat' }), {
    target: { value: 'group:feed' },
  })
  await waitFor(() => expect(router.state.location.search).toBe('?room=feed'))
})

test('below 1180px the room menu offers New room…, above it the list does', async () => {
  for (const [width, offered] of [
    [1000, true],
    [1440, false],
  ] as const) {
    chatsState.width = width
    const view = open('/b?room=feed')
    fireEvent.click(await screen.findByRole('button', { name: 'Room menu' }))
    const item = screen.queryByRole('menuitem', { name: 'New room…' })
    expect(item !== null).toBe(offered)
    if (item) {
      fireEvent.click(item)
      expect(await screen.findByRole('dialog', { hidden: true })).toBeDefined()
    }
    view.dispose()
  }
})

test('at 900px and below Results opens the panel as a sheet over an inert chat', async () => {
  for (const width of [390, 900]) {
    chatsState.width = width
    open('/b?with=builder')
    // Wait for the chat itself: the loading head is replaced by the loaded one.
    await screen.findByPlaceholderText('Message builder privately')
    const button = await screen.findByRole('button', { name: 'Results' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
    fireEvent.click(button)
    fireEvent.click(screen.getByRole('tab', { name: 'Info' }))
    expect(await screen.findByLabelText('builder, chat info')).toBeDefined()
    expect(document.querySelector('.bold-sidecol')?.classList.contains('open')).toBe(true)
    expect(document.querySelector('.roomcol')?.hasAttribute('inert')).toBe(true)
    cleanup()
  }
})

test('on a phone an archived chat says so in its head, with Unarchive right there', async () => {
  chatsState.width = 390
  chatsState.archived = true
  open('/b?room=feed')
  expect(await screen.findByText('Archived')).toBeDefined()
  expect(screen.getByRole('button', { name: 'Unarchive' })).toBeDefined()
})

// 3.24.0: the job list and its title switcher are gone: the room ⋯ menu opens the older/imported/elsewhere list.
test('on a phone, the room menu’s older-chats list opens that room’s conversation', async () => {
  chatsState.width = 390
  const router = open('/b?job=j-feed')
  await head('Team room')
  expect(screen.queryByRole('button', { name: 'Open side panel' })).toBeNull()
  fireEvent.click(await screen.findByRole('button', { name: 'Room menu' }))
  fireEvent.click(
    await screen.findByRole('menuitem', { name: /Older, imported and elsewhere chats/ }),
  )
  const others = within(screen.getByRole('listbox', { name: 'Rooms and chats elsewhere' }))
  fireEvent.click(await others.findByRole('option', { name: /Feed crew/ }))
  await waitFor(() => expect(router.state.location.search).toBe('?room=feed'))
  expect(screen.queryByRole('region', { name: 'Jobs' })).toBeNull()
})

test('on a phone, an old ?jobs=1 link lands on the chat with Info open at Past jobs', async () => {
  chatsState.width = 390
  const router = open('/b?jobs=1')
  expect(await screen.findByRole('heading', { name: /Past jobs/ })).toBeDefined()
  await waitFor(() => expect(router.state.location.search).toBe(''))
  expect(screen.queryByRole('region', { name: 'All topics' })).toBeNull()
  expect(document.getElementById('bold-side-panel')?.hasAttribute('hidden')).toBe(false)
  expect(screen.queryByRole('button', { name: 'New topic' })).toBeNull()
  // 3.27.1: the Past jobs section is folded by default; the landing opens it.
  expect(screen.getByRole('button', { name: /Past jobs/ }).getAttribute('aria-expanded')).toBe(
    'true',
  )
})
