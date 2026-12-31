import type { AgentSummary, ChatShortening, Message, StreamEvent } from '@score/contract'
import { act, fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import type { StreamClient } from '../../data/stream.ts'
import { RoomMessageStream } from '../room/RoomMessageStream.tsx'
import {
  jobs,
  setupRoomMessageStreamTest,
  stubLiveStream,
} from '../room/RoomMessageStream-helpers.tsx'
import { agents, jsonResponse, makeMessage, renderInRoom } from '../room/room-test-utils.tsx'

setupRoomMessageStreamTest()

const builder: AgentSummary = { ...agents[1]!, runtime: 'claude-code', engine: 'claude-code' }
const it: ChatShortening = {
  ...{ id: 's1', agentId: 'builder', jobId: 'job-1', inGoal: false, byYou: false },
  ...{ at: '2026-10-24T09:02:00.000Z', before: 91, after: 22 },
  ...{ hasSummary: true, messageId: null, textAt: null },
}
const said = (id: string, minute: number, text: string): Message =>
  makeMessage({
    ...{ id, author: { kind: 'agent', agentId: 'builder' }, parts: [{ kind: 'text', text }] },
    createdAt: `2026-10-24T09:0${minute}:00.000Z`,
  })
const talk = [
  said('a', 1, 'The page is built.\n\nTwo tests fail.'),
  said('b', 3, 'All tests pass.'),
]

function mount(
  items: ChatShortening[],
  who: AgentSummary[] = [builder],
  messages = talk,
  several = false,
) {
  const live = stubLiveStream({ pages: { 'job-1': messages } })
  const now = { items }
  const plain = globalThis.fetch
  const asked: string[] = []
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname
    asked.push(path)
    if (path === '/api/rooms/room-1/shortenings')
      return Promise.resolve(jsonResponse({ asOfSeq: 1, several, items: now.items }))
    if (path === '/api/shortenings/s1')
      return Promise.resolve(jsonResponse({ summary: '## Asked for\n\nThe start page.' }))
    return plain(input, init)
  })
  renderInRoom(
    <RoomMessageStream
      {...{ roomId: 'room-1', jobs, agents: who, showDeleted: false, seek: null }}
      onSeeked={() => undefined}
    />,
    ['/b?room=room-1'],
    live.stream as unknown as StreamClient,
  )
  return { now, asked, emit: live.emit }
}
/** The chat in one line of text. */
const chat = () => document.querySelector('.bold-stream')!.textContent
const lines = () => [...document.querySelectorAll('.cx-line')].map((line) => line.textContent)

test('the line stands between the messages where it happened, in the words of who did it', async () => {
  // The page knows the whole team, whoever is in this chat.
  mount(
    [it, { ...it, id: 's2', byYou: true, after: null, hasSummary: false }],
    [builder, agents[0]!],
  )
  await screen.findByText('All tests pass.')
  expect(lines()).toEqual([
    'The conversation was shortened here · 91% → 22% · What it kept',
    'You shortened the conversation here · it was 91% full',
  ])
  expect(chat()).toMatch(/Two tests fail\..*shortened here.*All tests pass\./s)
})

test('within a reply it stands between two paragraphs, and the text stays whole', async () => {
  mount([{ ...it, messageId: 'a', textAt: 18 }])
  await screen.findByText('All tests pass.')
  const reply = document.getElementById('message-a')!
  expect(reply.querySelectorAll('.cx-line')).toHaveLength(1)
  expect(reply.querySelector('.chat-message-parts')!.textContent).toBe(
    'The page is built.The conversation was shortened here · 91% → 22% · What it keptTwo tests fail.',
  )
})

test('where several agents write, and for what was done in the room of a goal, the agent is named', async () => {
  mount([it], [builder, agents[0]!], talk, true)
  await screen.findByText('All tests pass.')
  expect(lines()[0]).toContain('builder: the conversation was shortened here')
})
test('… also in a one-to-one with a goal', async () => {
  mount([{ ...it, inGoal: true }])
  await screen.findByText('All tests pass.')
  expect(lines()[0]).toContain('builder: the conversation was shortened here')
})

test('What it kept opens over the page as Markdown; Escape closes it and gives the focus back', async () => {
  mount([it])
  const kept = await screen.findByRole('button', { name: 'What it kept' })
  kept.focus()
  fireEvent.click(kept)
  expect(await screen.findByRole('heading', { name: 'Asked for' })).toBeTruthy()
  const window = screen.getByRole('dialog', { name: 'What it kept' })
  expect(window.textContent).toContain(
    'builder goes on with this. The chat you see stayed as it was.',
  )
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(kept)
})

test('a new one comes with the stream, and a chat without a Claude Code agent asks for none', async () => {
  const { now, emit, asked } = mount([])
  await screen.findByText('All tests pass.')
  expect(lines()).toEqual([])
  now.items = [it]
  await act(async () =>
    emit({
      ...{ seq: 9, type: 'session.compacted', ts: it.at },
      data: { commandId: 'shortened:s1', agentId: 'builder', sessionId: 'x', roomId: 'room-1' },
    } as unknown as StreamEvent),
  )
  expect(await screen.findByRole('button', { name: 'What it kept' })).toBeTruthy()
  expect(asked.filter((path) => path.endsWith('/shortenings'))).toHaveLength(2)
})
test('… none at all', async () => {
  const { asked } = mount([it], [{ ...builder, runtime: 'codex', engine: 'codex' }])
  await screen.findByText('All tests pass.')
  expect(asked.some((path) => path.endsWith('/shortenings'))).toBe(false)
})
