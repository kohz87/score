import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { AgentQuestion, Approval, Message } from '@score/contract'
import { StreamContext } from '../../data/query-client.ts'
import { MessageItem } from './MessageItem.tsx'

let approvals: Approval[] = []
let questions: AgentQuestion[] = []
vi.mock('../../data/query-client.ts', async () => {
  const { createContext } = await import('react')
  return {
    useStreamQuery: (query: { key: readonly unknown[] }) => ({
      data: query.key[0] === 'questions' ? questions : approvals,
      status: 'ready',
    }),
    StreamContext: createContext(null),
  }
})

const START = Date.parse('2026-10-09T10:00:00.000Z')
const reply = (over: Partial<Message> = {}): Message => ({
  id: 'reply-1',
  roomId: 'general',
  author: { kind: 'agent', agentId: 'builder' },
  to: [],
  parts: [],
  createdAt: new Date(START).toISOString(),
  streaming: true,
  refs: [{ kind: 'run', runId: 'run-1' }],
  ...over,
})
const NOTICE = /Waiting for the model/

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  approvals = []
  questions = []
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test('a streaming reply with no progress for 60 s says it is waiting, and updates every 30 s', () => {
  render(<MessageItem message={reply()} agents={[]} />)
  act(() => void vi.advanceTimersByTime(55_000))
  expect(screen.queryByText(NOTICE)).toBeNull()
  act(() => void vi.advanceTimersByTime(5_000))
  expect(screen.getByText(NOTICE).textContent).toContain('(1 min)')
  expect(screen.getByText(NOTICE).textContent).toContain('rate limit or a provider error')
  expect(screen.getByRole('button', { name: /Stop reply/ })).toBeTruthy()
  act(() => void vi.advanceTimersByTime(30_000))
  expect(screen.getByText(NOTICE).textContent).toContain('(1 min 30 s)')
})

test('progress removes the notice and restarts the clock', () => {
  const { rerender } = render(<MessageItem message={reply()} agents={[]} />)
  act(() => void vi.advanceTimersByTime(90_000))
  expect(screen.getByText(NOTICE)).toBeTruthy()
  rerender(
    <MessageItem message={reply({ progressAt: new Date(Date.now()).toISOString() })} agents={[]} />,
  )
  expect(screen.queryByText(NOTICE)).toBeNull()
  act(() => void vi.advanceTimersByTime(61_000))
  expect(screen.getByText(NOTICE)).toBeTruthy()
})

test('a reply waiting for your approval is not called stalled', () => {
  approvals = [
    { status: 'pending', refs: [{ kind: 'run', runId: 'run-1' }] } as unknown as Approval,
  ]
  render(<MessageItem message={reply()} agents={[]} />)
  act(() => void vi.advanceTimersByTime(120_000))
  expect(screen.queryByText(NOTICE)).toBeNull()
})

// Bug 290 (RT.U1-11): a reply waiting for the person's answer was said to wait for the model.
test('a reply waiting for your answer to its question is not called stalled; another run’s is', () => {
  questions = [{ status: 'pending', runId: 'run-1' } as unknown as AgentQuestion]
  const { rerender } = render(<MessageItem message={reply()} agents={[]} />)
  act(() => void vi.advanceTimersByTime(120_000))
  expect(screen.queryByText(NOTICE)).toBeNull()
  rerender(<MessageItem message={reply({ refs: [{ kind: 'run', runId: 'run-2' }] })} agents={[]} />)
  expect(screen.getByText(NOTICE)).toBeTruthy()
})

test('Score’s words about a run that stopped or failed do not look like the reply', () => {
  const ended = (last: string) =>
    reply({
      streaming: false,
      parts: [
        { kind: 'text', text: 'This run was stopped.' },
        { kind: 'text', text: last },
      ],
    })
  const { rerender, container } = render(
    <MessageItem message={ended('This run failed: no answer')} agents={[]} />,
  )
  const notes = () => [...container.querySelectorAll('.chat-run-ending')]
  expect(notes().map((note) => note.textContent)).toEqual(['This run failed: no answer'])
  expect(notes()[0]!.className).toContain('chat-run-ending--failed')
  rerender(<MessageItem message={ended('This run was stopped.')} agents={[]} />)
  expect(notes()[0]!.className).toContain('chat-run-ending--stopped')
  rerender(<MessageItem message={ended('This run failed the test, so I fixed it.')} agents={[]} />)
  expect(notes()).toEqual([])
})

test('a finished reply never shows the notice', () => {
  render(<MessageItem message={reply({ streaming: false })} agents={[]} />)
  act(() => void vi.advanceTimersByTime(120_000))
  expect(screen.queryByText(NOTICE)).toBeNull()
})

test('Hermes’s “not processed” text becomes a plain failure line and keeps Retry', () => {
  render(
    <MessageItem
      message={reply({
        streaming: false,
        parts: [
          { kind: 'text', text: 'Your request was not processed because the provider failed.' },
        ],
      })}
      agents={[]}
    />,
  )
  expect(screen.getByText(/The model didn’t answer/)).toBeTruthy()
  expect(screen.queryByText(/not processed/)).toBeNull()
  expect(screen.getByRole('button', { name: /Retry reply/ })).toBeTruthy()
})

// Bug 299 (RT.U1-12): opened after the card was asked for, the page still said "Thinking…" under the reply.
test('a reply that waits for the person says so, and its last thought is not still going on', () => {
  const thought = { kind: 'thinking', text: 'hm' } as const
  const card = { kind: 'approval', approvalId: 'a1' } as const
  const live = (parts: Message['parts']) => (
    <StreamContext value={{ client: { subscribe: () => () => {} } } as never}>
      <MessageItem message={reply({ parts })} agents={[]} approvalPointerIds={new Set(['a1'])} />
    </StreamContext>
  )
  const { rerender } = render(live([thought]))
  expect(screen.getAllByText('Thinking…')).toHaveLength(2)
  approvals = [
    { status: 'pending', refs: [{ kind: 'run', runId: 'run-1' }] } as unknown as Approval,
  ]
  rerender(live([thought, card]))
  expect(screen.queryByText('Thinking…')).toBeNull()
  expect(screen.getByText('Waiting for your approval')).toBeTruthy()
  approvals = []
  questions = [{ status: 'pending', runId: 'run-1' } as unknown as AgentQuestion]
  rerender(live([thought, { kind: 'text', text: 'One question.' }]))
  expect(screen.getByText('Waiting for your answer')).toBeTruthy()
  // Another run's question is not this reply's.
  questions = [{ status: 'pending', runId: 'run-2' } as unknown as AgentQuestion]
  rerender(live([thought, { kind: 'text', text: 'One question.' }, thought]))
  expect(screen.getAllByText('Thinking…').length).toBeGreaterThan(0)
})
