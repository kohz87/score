import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { agents, renderInRoom } from '../room/room-test-utils.tsx'
import { DirectChat } from './DirectChat.tsx'
import { builder, renderDirect, resetDirectChatTest, stub } from './DirectChat-test-helpers.tsx'
import { PrivacyNote } from './direct-parts.tsx'

afterEach(resetDirectChatTest)

test('the privacy label is a protected surface that names the agent', () => {
  renderInRoom(<PrivacyNote agent={builder} />)
  const label = screen.getByText('Only you and builder see this')
  expect(label.closest('[data-protected]')).not.toBeNull()
  expect(label.className).toContain('bold-dm-privacy')
})

test('the head shows the privacy label, the agent with its state, and Chat info', async () => {
  stub()
  const { onOpenPanel } = renderDirect()
  await screen.findByText('Sockets go both ways.')
  const heading = await screen.findByRole('heading', { name: 'builder' })
  const bar = heading.closest('.bold-room-head') as HTMLElement
  expect(bar.textContent).toContain('Direct chat')
  expect(within(bar).getByRole('group', { name: 'Agents in this chat' }).textContent).toContain(
    'working',
  )
  expect(within(bar).getByText('Only you and builder see this')).toBeTruthy()
  fireEvent.click(within(bar).getByRole('button', { name: 'Chat info' }))
  expect(onOpenPanel).toHaveBeenCalled()
})

test('with no chat room yet the home says it is just you and the agent, and a starter makes the first chat', async () => {
  const posts = stub([], undefined, null)
  renderDirect('?with=builder')
  expect(await screen.findByRole('heading', { name: 'Just you and builder' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'What are you working on?' }))
  await waitFor(() =>
    expect(posts.some((post) => post.url === '/api/agents/builder/chats')).toBe(true),
  )
})

test('the screen shortcut shows while Hermes serves the agent (3.12.1)', async () => {
  stub()
  renderDirect()
  const link = await screen.findByRole('link', { name: `Look at ${builder.name}'s screen` })
  expect(link.getAttribute('href')).toBe('/b/screen/builder')
})

test('no screen shortcut for a coding agent or an agent Hermes isn’t serving', async () => {
  stub()
  const view = renderDirect()
  await screen.findByRole('heading', { name: 'builder' })
  view.unmount()
  renderInRoom(
    <DirectChat
      agent={{ ...builder, runtime: 'codex' }}
      agents={agents}
      head={{ picker: null, panel: null }}
      onChatInfo={() => undefined}
    />,
    ['/b?with=builder'],
  )
  await screen.findByRole('heading', { name: 'builder' })
  expect(screen.queryByRole('link', { name: /screen/ })).toBeNull()
})

test('where the list is hidden the head offers a new room, before and after the chat exists', async () => {
  for (const exists of [true, false]) {
    if (exists) stub()
    else stub([], undefined, null)
    const view = renderInRoom(
      <DirectChat
        agent={builder}
        agents={agents}
        head={{ picker: null, panel: null, newRoomInMenu: true }}
        onChatInfo={() => undefined}
      />,
      ['/b?with=builder'],
    )
    if (exists) await screen.findByText('Sockets go both ways.')
    else await screen.findByRole('heading', { name: 'Just you and builder' })
    fireEvent.click(screen.getByRole('button', { name: 'Chat menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'New room…' }))
    expect(screen.getByRole('dialog')).toBeTruthy()
    view.unmount()
  }
})
