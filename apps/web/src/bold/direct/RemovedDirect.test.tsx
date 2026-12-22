import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { chatsState, open } from '../chats/chats-test-helpers.tsx'

// NEW-4 (docs/design/RT-runtime.md 11.3): the one-to-one of an agent that left is in no list, but Search and links open it
// and nothing in it can be changed.

const AT = '2026-12-20T09:00:00.000Z'
const chat = {
  id: 'c-old',
  roomId: 'd-old',
  title: 'The cursor bug',
  state: 'done',
  isDefault: false,
  holderAgentId: null,
  exchangeBudget: null,
  jobTurnLimit: null,
  unread: 0,
  activeAgents: [],
  lastMessageAt: AT,
  messageCount: 2,
  summary: null,
  source: null,
  reportBack: null,
  spendCapUsd: null,
  recipe: null,
  createdAt: AT,
  updatedAt: AT,
}
const room = {
  id: 'd-old',
  name: 'designer',
  kind: 'direct',
  role: 'direct',
  leadAgentId: 'designer',
  members: ['designer'],
  unread: 0,
  activeAgents: [],
  channels: [],
  routing: 'exchanges',
}
const message = (id: string, author: object, text: string) => ({
  id,
  roomId: 'd-old',
  jobId: 'c-old',
  author,
  to: [],
  parts: [{ kind: 'text', text }],
  createdAt: AT,
  streaming: false,
  refs: [],
})

beforeEach(() => {
  const other = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((input, init) => {
    const path = new URL(String(input), 'http://x').pathname
    if (path === '/api/removed-chats')
      return Promise.resolve(
        Response.json({
          asOfSeq: 1,
          items: [{ agentId: 'designer', name: 'designer', room, chats: [chat] }],
        }),
      )
    if (path === '/api/search/messages')
      return Promise.resolve(
        Response.json({
          items: [
            {
              messageId: 'm-2',
              roomId: 'd-old',
              roomName: 'designer',
              jobId: 'c-old',
              author: { kind: 'agent', agentId: 'designer' },
              createdAt: AT,
              snippet: 'The [[cursor]] jumps back.',
            },
          ],
        }),
      )
    if (path === '/api/rooms/d-old/messages')
      return Promise.resolve(
        Response.json({
          asOfSeq: 1,
          items: [
            message('m-2', { kind: 'agent', agentId: 'designer' }, 'The cursor jumps back.'),
            message('m-1', { kind: 'you' }, 'What is wrong?'),
            {
              ...message('m-0', { kind: 'agent', agentId: 'designer' }, ''),
              parts: [{ kind: 'summary', coversUntil: 'm-0', text: 'What was said before.' }],
            },
          ],
          nextCursor: null,
          jobId: null,
        }),
      )
    return other(input, init)
  })
})

test('a link opens the chat read-only: its messages, no composer, nothing to change', async () => {
  open('/b?with=designer&chat=c-old')
  expect(await screen.findByText('The cursor jumps back.')).toBeDefined()
  expect(screen.getByRole('heading', { level: 1, name: 'designer' })).toBeDefined()
  expect(screen.getByText(/You can read this chat, but not write in it/)).toBeDefined()
  const stream = within(document.getElementById('bold-room-stream')!)
  expect(document.querySelector('.bold-room-composer')).toBeNull()
  expect(stream.getAllByRole('button', { name: /^Copy message from/ })).toHaveLength(2)
  expect(stream.getByText('What was said before.')).toBeDefined()
  expect(
    stream.queryByRole('button', { name: /^(Edit|Regenerate|Pin|Delete|Retry|Try another)/ }),
  ).toBeNull()
  const list = screen.getByRole('complementary', { name: 'Chats' })
  expect(within(list).queryByText('designer')).toBeNull()
})

test('Search finds the chat and a message in it; both open there', async () => {
  chatsState.width = 1440
  const { router } = open('/b')
  // The message leaves the address once it is in view, so every address passed is kept.
  const visited: string[] = []
  router.subscribe((state) => visited.push(state.location.search))
  await screen.findByRole('complementary', { name: 'Chats' })
  for (const [name, search] of [
    [/The cursor bug/, '?with=designer&chat=c-old'],
    [/The cursor jumps back/, '?with=designer&chat=c-old&message=m-2'],
  ] as const) {
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true })
    fireEvent.change(await screen.findByRole('combobox', { name: 'Search or run a command' }), {
      target: { value: 'cursor' },
    })
    fireEvent.click(await screen.findByRole('option', { name }))
    await waitFor(() => expect(visited).toContain(search))
    expect(await screen.findByText('What is wrong?')).toBeDefined()
  }
})
