import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AgentSummary, Message, StreamEvent } from '@score/contract'
import { noteServerDate } from '../../data/server-clock.ts'
import { MessageItem } from './MessageItem.tsx'
import { reduceMessages } from './queries.ts'

// RT.CC-10: a coding program that sends nothing says so in the reply's live line, counted from the server's time.

const START = Date.parse('2026-12-24T10:00:00.000Z')
const MIN = 60_000
const iso = (at: number) => new Date(at).toISOString()
const agent = (runtime: AgentSummary['runtime']) =>
  ({
    ...{ id: 'builder', name: 'builder', role: '', status: 'working', activity: null },
    ...{ style: { color: '#19C39A', shape: 'hexagon' }, model: null, served: true, runtime },
  }) as unknown as AgentSummary
const reply = (over: Partial<Message> = {}): Message => ({
  ...{ id: 'reply-1', roomId: 'general', author: { kind: 'agent', agentId: 'builder' }, to: [] },
  ...{ parts: [], createdAt: iso(START), streaming: true },
  refs: [{ kind: 'run', runId: 'run-1' }],
  ...over,
})
const show = (message: Message, runtime: AgentSummary['runtime'] = 'codex') => (
  <MessageItem message={message} agents={[agent(runtime)]} />
)
const line = () => document.querySelector('[data-status-line]')?.getAttribute('data-status-line')
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const serverSays = (at: number) =>
  noteServerDate(new Response(null, { headers: { date: new Date(at).toUTCString() } }))

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  serverSays(START)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test.each([
  ['codex', 'Codex'],
  ['claude-code', 'Claude Code'],
] as const)('%s: after two minutes the line says it, and the minutes go on', (runtime, name) => {
  render(show(reply({ quietSince: iso(START) }), runtime))
  pass(2 * MIN - 5_000)
  expect(line()).toBe('Thinking…')
  pass(5_000)
  expect(line()).toBe(`Nothing from ${name} for 2 min`)
  pass(MIN)
  expect(line()).toBe(`Nothing from ${name} for 3 min`)
  // It is no Hermes, so nothing is said of one that retries.
  expect(screen.queryByText(/Hermes/)).toBeNull()
  expect(screen.getByRole('button', { name: /Stop reply/ })).toBeTruthy()
})

test('it goes when something arrives, stays away while a step is open, and is the same after a reload', () => {
  const page = (message: Message) =>
    ({ items: [message], typing: {}, nextCursor: null }) as unknown as Parameters<
      typeof reduceMessages
    >[0]
  const progressed = (message: Message, at: number, quietSince: string | null) =>
    reduceMessages(
      page(message),
      {
        ...{ type: 'message.progressed', seq: 1, ts: iso(at) },
        data: { roomId: 'general', messageId: 'reply-1', at: iso(at), quietSince },
      } as unknown as StreamEvent,
      'general',
      true,
    ).items[0]!
  let message = reply({ quietSince: iso(START) })
  const { rerender, unmount } = render(show(message))
  pass(4 * MIN)
  expect(line()).toBe('Nothing from Codex for 4 min')
  message = progressed(message, START + 4 * MIN, null)
  rerender(show(message))
  expect(line()).toBe('Thinking…')
  pass(10 * MIN)
  expect(line()).toBe('Thinking…')
  message = progressed(message, START + 14 * MIN, iso(START + 14 * MIN))
  rerender(show(message))
  pass(3 * MIN)
  expect(line()).toBe('Nothing from Codex for 3 min')
  unmount()
  render(show(reply({ quietSince: message.quietSince! })))
  expect(line()).toBe('Nothing from Codex for 3 min')
  cleanup()
  render(show({ ...message, streaming: false }))
  expect(line()).toBeUndefined()
})

test('a computer whose clock is wrong counts like the others', () => {
  // Its clock is an hour behind the server's.
  serverSays(START + 60 * MIN)
  render(show(reply({ quietSince: iso(START + 57 * MIN) })))
  expect(line()).toBe('Nothing from Codex for 3 min')
})

test('a turn that waits for its place says what it said before', () => {
  render(show(reply()))
  pass(5 * MIN)
  expect(line()).toBe('Thinking…')
})
