import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { Message, MessagePart } from '@score/contract'
import { MemoryRouter } from 'react-router'
import { RoomFilesContext } from './message-files.ts'
import { MessageItem } from './MessageItem.tsx'

const tool = (name: string, status: 'running' | 'ok' | 'error' = 'ok'): MessagePart => ({
  kind: 'tool',
  tool: name,
  args: `${name} --flag`,
  result: `${name} result`,
  status,
})
// What a person opens is kept by the message's id, so every test has a message of its own.
let reply = 0
const make = (parts: MessagePart[], streaming = false): Message => ({
  id: `reply-${reply}`,
  roomId: 'general',
  author: { kind: 'agent', agentId: 'builder' },
  to: [],
  parts,
  createdAt: '2026-10-09T10:00:00.000Z',
  streaming,
  // Fresh, so these tests are about something other than the stalled-reply notice (MessageItem.stall.test.tsx).
  progressAt: new Date().toISOString(),
  refs: [],
})
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
beforeEach(() => {
  reply += 1
  fetchMock = vi.fn(async () => new Response('{"ok":true}'))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('text parts render as Markdown', () => {
  render(
    <MessageItem message={make([{ kind: 'text', text: '**bold** and `code`' }])} agents={[]} />,
  )
  expect(screen.getByText('bold').tagName).toBe('STRONG')
})

test('a message of a removed agent shows the name it carries; without one, its id', () => {
  const message = make([{ kind: 'text', text: 'Done.' }])
  const author = { kind: 'agent' as const, agentId: 'builder', name: 'Old builder' }
  const { rerender } = render(<MessageItem message={{ ...message, author }} agents={[]} />)
  expect(screen.getByRole('article', { name: 'Message from Old builder' })).toBeTruthy()
  rerender(<MessageItem message={message} agents={[]} />)
  expect(screen.getByRole('article', { name: 'Message from builder' })).toBeTruthy()
})

test('a tool part is a collapsed card that opens to its arguments and result', () => {
  render(<MessageItem message={make([tool('terminal')])} agents={[]} />)
  const summary = screen.getByTitle('terminal')
  expect(summary.tagName).toBe('SUMMARY')
  const details = summary.closest('details')!
  expect(details.open).toBe(false)
  expect(screen.getByText('Done')).toBeTruthy()
  fireEvent.click(summary)
  details.open = true
  fireEvent(details, new Event('toggle'))
  expect(screen.getByLabelText('Result').textContent).toBe('terminal result')
})

test('a sub-agent card nests the sub-agent’s calls, collapsed, with a one-line summary', () => {
  const agentCard: MessagePart = {
    kind: 'tool',
    tool: 'Agent',
    args: 'List all files',
    result: null,
    status: 'ok',
    callId: 'c1',
    subagent: {
      status: 'done',
      description: 'List files in folder',
      subagentType: 'general-purpose',
      toolCalls: 1,
      durationMs: 7550,
      totalTokens: 19455,
    },
  }
  const inner: MessagePart = {
    ...(tool('Bash') as object),
    callId: 'c2',
    parentCallId: 'c1',
  } as MessagePart
  const orphan: MessagePart = {
    ...(tool('Read') as object),
    callId: 'c3',
    parentCallId: 'gone',
  } as MessagePart
  render(<MessageItem message={make([agentCard, inner, orphan])} agents={[]} />)
  const line = screen.getByText('Sub-agent · List files in folder · 1 tool call · done')
  const details = line.closest('details')!
  expect(details.open).toBe(false)
  expect(screen.getByText('sub-agent')).toBeTruthy()
  // The nested call lives inside the Agent card; the orphan stays beside it.
  expect(details.contains(screen.getByTitle('Bash'))).toBe(true)
  expect(screen.getByTitle('Read').closest('details')).not.toBe(details)
  expect(details.contains(screen.getByTitle('Read'))).toBe(false)
  expect(screen.getAllByTitle('Bash')).toHaveLength(1)
})

test('a failed tool says so, and a running one only counts as running while the reply streams', () => {
  const { rerender } = render(
    <MessageItem message={make([tool('a', 'error'), tool('b', 'running')], true)} agents={[]} />,
  )
  expect(screen.getByText('Failed')).toBeTruthy()
  expect(screen.getByText('Running')).toBeTruthy()
  rerender(<MessageItem message={make([tool('a', 'error'), tool('b', 'running')])} agents={[]} />)
  expect(screen.queryByText('Running')).toBeNull()
})

test('a thought is collapsed, says its first words, and is labelled by the reply state', () => {
  const parts: MessagePart[] = [{ kind: 'thinking', text: '**First the tests**\nthen the page' }]
  const { rerender } = render(<MessageItem message={make(parts, true)} agents={[]} />)
  // The status line says it as well, under the reply.
  expect(screen.getAllByText('Thinking…')).toHaveLength(2)
  const summary = () => screen.getByText('First the tests').closest('summary')!
  expect(summary().textContent).toContain('Thinking…')
  expect(summary().closest('details')!.open).toBe(false)
  rerender(<MessageItem message={make(parts)} agents={[]} />)
  expect(summary().textContent).toContain('Thought')
  // One line already: no line above it.
  expect(document.querySelector('.chat-step-head')).toBeNull()
})

test('Expand all appears with three steps of an open run and opens then closes them all', () => {
  render(<MessageItem message={make([tool('a'), tool('b')])} agents={[]} />)
  expect(document.querySelector('.chat-run-foot')).toBeNull()
  cleanup()
  const message = { ...make([tool('a'), tool('b'), tool('c')]), id: 'expand-all' }
  render(<MessageItem message={message} agents={[]} />)
  const open = () => [...document.querySelectorAll('details')].map((item) => item.open)
  expect(screen.queryByRole('button', { name: 'Expand all' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'builder done · 3 steps' }))
  fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
  expect(open()).toEqual([true, true, true])
  fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
  expect(open()).toEqual([false, false, false])
})

test('a streaming reply has a Stop button that posts to the stop route', async () => {
  render(<MessageItem message={make([{ kind: 'text', text: 'working' }], true)} agents={[]} />)
  fireEvent.click(screen.getByRole('button', { name: 'Stop reply from builder' }))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  expect(String(fetchMock.mock.calls[0]![0])).toBe(
    `/api/rooms/general/messages/reply-${reply}/stop`,
  )
  cleanup()
  render(<MessageItem message={make([{ kind: 'text', text: 'done' }])} agents={[]} />)
  expect(screen.queryByRole('button', { name: /^Stop reply/ })).toBeNull()
})

test('a reply being written says what the agent is doing right now, and nothing once it is finished', () => {
  const { rerender } = render(
    <MessageItem message={make([tool('search_changelog', 'running')], true)} agents={[]} />,
  )
  const status = screen.getByText(
    (_, element) => element?.tagName === 'P' && element.className.includes('live-status'),
  )
  expect(status.textContent).toBe('Calling search_changelog()…')
  expect(status.querySelector('code')?.textContent).toBe('search_changelog()')
  rerender(
    <MessageItem
      message={make([tool('search_changelog'), { kind: 'text', text: 'Found two entries' }], true)}
      agents={[]}
    />,
  )
  expect(screen.getByText('Writing the reply…')).toBeTruthy()
  rerender(
    <MessageItem message={make([{ kind: 'text', text: 'Found two entries' }])} agents={[]} />,
  )
  expect(screen.queryByText('Writing the reply…')).toBeNull()
})

test('workspace links follow the bold room’s files (its panel) and stay classic without them', () => {
  const agents = [
    {
      id: 'builder',
      name: 'builder',
      style: { color: '#19C39A', shape: 'triangle' },
    } as unknown as Parameters<typeof MessageItem>[0]['agents'][number],
  ]
  const message = make([{ kind: 'text', text: 'See [the feed](workspace://api/events.py).' }])
  const { unmount } = render(
    <MemoryRouter>
      <RoomFilesContext
        value={{
          names: {
            subscribe: () => () => undefined,
            pathOf: (_: string, name: string) => name,
            folderOf: () => undefined,
            show: () => () => undefined,
          },
          linkFor: (_, target) => `/b?job=j1&work=code&file=${target.path}`,
          partLink: () => null,
          prepare: () => Promise.resolve(),
          placeNow: () => null,
          typedLink: () => '',
        }}
      >
        <MessageItem message={message} agents={agents} />
      </RoomFilesContext>
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: 'the feed' }).getAttribute('href')).toBe(
    '/b?job=j1&work=code&file=api/events.py',
  )
  unmount()
  render(
    <MemoryRouter>
      <MessageItem message={message} agents={agents} />
    </MemoryRouter>,
  )
  expect(screen.getByRole('link', { name: 'the feed' }).getAttribute('href')).not.toContain('/b?')
})

test('3.10.0: a finished agent reply shows its speed figures quietly', () => {
  const message: Message = {
    ...make([{ kind: 'text', text: 'Done.' }]),
    speed: { ttftMs: 1234, tokensPerSecond: 48.4, outputTokens: 1240 },
  }
  render(<MessageItem message={message} agents={[]} />)
  expect(screen.getByText('first token 1.2 s · 48 tok/s avg · 1,240 tokens')).toBeTruthy()
})

test('3.10.0: unmeasured figures are left out, and a streaming reply shows none', () => {
  const partial: Message = {
    ...make([{ kind: 'text', text: 'Done.' }]),
    speed: { ttftMs: 640, tokensPerSecond: null, outputTokens: null },
  }
  const { unmount } = render(<MessageItem message={partial} agents={[]} />)
  expect(screen.getByText('first token 640 ms')).toBeTruthy()
  unmount()
  const streaming: Message = {
    ...make([{ kind: 'text', text: 'Writing' }], true),
    speed: { ttftMs: 640, tokensPerSecond: 10, outputTokens: 5 },
  }
  render(<MessageItem message={streaming} agents={[]} />)
  expect(screen.queryByText(/first token/)).toBeNull()
})
