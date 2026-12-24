import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { emit, mainIs, openApp, server, task } from './home-test-helpers.tsx'

const box = () => screen.findByRole('combobox', { name: 'Message lead' })
async function say(text: string) {
  const area = await box()
  fireEvent.change(area, { target: { value: text, selectionStart: text.length } })
  fireEvent.click(screen.getByRole('button', { name: /^Send/ }))
}
const to = () => screen.getByRole('button', { name: /^To / })

test('Score opens on Home when there is a main agent, and on Chats when there is none', async () => {
  const router = openApp('/')
  await waitFor(() => expect(router.state.location.pathname).toBe('/b/home'))
  expect(await screen.findByRole('heading', { name: 'lead', level: 1 })).toBeTruthy()
  server.home = mainIs(null)
  const other = openApp('/')
  await waitFor(() => expect(other.state.location.pathname).toBe('/b'))
})

test('the bare address opens Home too, but an address that asks for a room does not', async () => {
  const bare = openApp('/b')
  await waitFor(() => expect(bare.state.location.pathname).toBe('/b/home'))
  const asked = openApp('/b?room=r1')
  await waitFor(() => expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(asked.state.location.search).toBe('?room=r1')
})

test('Home opens also when the room wrote its chat into the address before Home answered, not after a click', async () => {
  for (const replace of [true, false]) {
    let answerNow = () => {}
    server.homeAfter = new Promise((resolve) => (answerNow = resolve))
    const router = openApp('/b')
    await waitFor(() => expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0))
    await act(() => router.navigate('/b?job=j1', { replace }))
    await act(() => router.navigate('/b', { replace }))
    await act(async () => answerNow())
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(router.state.location.pathname).toBe(replace ? '/b/home' : '/b')
    window.localStorage.removeItem('score:has-main-agent')
  }
})

test('a main agent that is chosen in another window takes nobody out of Chats', async () => {
  server.home = mainIs(null)
  const router = openApp('/b')
  await waitFor(() => expect(screen.getAllByRole('navigation').length).toBeGreaterThan(0))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  server.home = mainIs('lead')
  act(() => emit('home.changed', { main: 'lead' }))
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(router.state.location.pathname).toBe('/b')
})

test('without a main agent Home asks who it is, and only offers those who can be it', async () => {
  server.home = mainIs(null)
  openApp('/b/home')
  await screen.findByRole('heading', { name: 'Choose your main agent' })
  expect(screen.queryByRole('button', { name: 'Choose builder' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Choose lead' }))
  expect(await screen.findByRole('heading', { name: 'lead', level: 1 })).toBeTruthy()
})

test('the menu gives Home back to nobody', async () => {
  openApp('/b/home')
  fireEvent.click(await screen.findByRole('button', { name: 'Home menu' }))
  expect(screen.getByRole('menuitem', { name: 'Make reviewer the main agent' })).toBeTruthy()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Have no main agent' }))
  expect(await screen.findByRole('heading', { name: 'Choose your main agent' })).toBeTruthy()
})

test('only the one ongoing chat stands on Home, not the agent’s other threads', async () => {
  openApp('/b/home')
  expect(await screen.findByText('I gave it to builder.')).toBeTruthy()
  expect(screen.queryByText('Elsewhere')).toBeNull()
})

test('words go to the main agent; a name in front sends them to that agent, without the name', async () => {
  openApp('/b/home')
  await say('Ask @builder about it')
  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(server.posts[0]).toMatchObject({
    path: '/api/rooms/d-lead/messages',
    body: { text: 'Ask @builder about it', home: true },
  })
  await waitFor(async () => expect(((await box()) as HTMLTextAreaElement).value).toBe(''))
  fireEvent.change(await box(), { target: { value: '@builder Fix it', selectionStart: 15 } })
  expect(to().textContent).toContain('To builder')
  fireEvent.click(screen.getByRole('button', { name: /^Send/ }))
  await waitFor(() => expect(server.posts).toHaveLength(2))
  expect(server.posts[1]).toMatchObject({
    path: '/api/rooms/d-builder/messages',
    body: { text: 'Fix it', home: true },
  })
  await waitFor(async () => expect(((await box()) as HTMLTextAreaElement).value).toBe(''))
  expect(to().textContent).toContain('To lead')
})

test('"To" sends one message to the agent, and then stands on the main agent again', async () => {
  openApp('/b/home')
  await box()
  fireEvent.click(to())
  fireEvent.click(
    within(screen.getByRole('menu', { name: 'Send to' })).getByRole('menuitem', {
      name: 'builder',
    }),
  )
  await say('Fix it')
  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(server.posts[0]!.path).toBe('/api/rooms/d-builder/messages')
  await waitFor(() => expect(to().textContent).toContain('To lead'))
})

test('a refused message keeps its words and its key; the same words to somebody else are another message', async () => {
  openApp('/b/home')
  server.refuse = 503
  await say('@builder Fix it')
  await waitFor(() => expect(server.posts).toHaveLength(1))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(((await box()) as HTMLTextAreaElement).value).toBe('@builder Fix it')
  await say('@builder Fix it')
  await waitFor(() => expect(server.posts).toHaveLength(2))
  expect(server.posts[1]!.key).toBe(server.posts[0]!.key)
  await screen.findByRole('alert')
  await say('Fix it')
  await waitFor(() => expect(server.posts).toHaveLength(3))
  expect(server.posts[2]!.path).toBe('/api/rooms/d-lead/messages')
  expect(server.posts[2]!.key).not.toBe(server.posts[0]!.key)
})

test('a command for another agent, or one with no chat yet, is not sent anywhere', async () => {
  openApp('/b/home')
  await say('@builder /effort high')
  expect((await screen.findByRole('alert')).textContent).toContain('your own chat with builder')
  await say('@reviewer hello')
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain('your chat with reviewer'),
  )
  expect(server.posts).toHaveLength(0)
})

test('the card of passed work follows the task, and opens where it is done', async () => {
  server.home = {
    ...mainIs('lead'),
    passed: [{ taskId: 't1', messageId: 'm1', held: false, byRule: false }],
  }
  server.tasks = [task()]
  openApp('/b/home')
  const card = await screen.findByRole('link', { name: /Slow search/ })
  expect(card.textContent).toContain('Working')
  expect(card.getAttribute('href')).toBe('/b?with=builder')
  act(() => emit('task.upserted', task({ column: 'in_review', hermesStatus: 'review' })))
  await waitFor(() => expect(card.textContent).toContain('In review'))
  act(() => emit('task.upserted', task({ column: 'needs_you', hermesStatus: 'blocked' })))
  await waitFor(() => expect(card.textContent).toContain('Blocked'))
})

test('what was said to another agent stands on Home with its answer once that is there', async () => {
  const sent = {
    ...{ messageId: 's1', agentId: 'builder', roomId: 'd-builder', text: 'Fix it' },
    ...{ at: '2026-12-25T09:00:00.000Z', state: 'working' as const, answer: null },
  }
  server.home = { ...mainIs('lead'), sent: [sent] }
  openApp('/b/home')
  const item = await screen.findByRole('region', { name: 'You and builder, in your own chat' })
  expect(item.textContent).toContain('To builder')
  expect(item.textContent).toContain('is on it')
  server.home = { ...mainIs('lead'), sent: [{ ...sent, state: 'answered', answer: 'Fixed.' }] }
  act(() => emit('message.completed', { roomId: 'd-builder', messageId: 'x', agentId: 'builder' }))
  await waitFor(() => expect(item.textContent).toContain('Fixed.'))
  expect(within(item).getByRole('link').getAttribute('href')).toBe('/b?with=builder')
})
