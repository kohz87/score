import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { AgentSummary, Message, MessagePart, StreamEvent } from '@score/contract'
import { retryableIds } from '../../bold/room/message-model.ts'
import { defaultNotificationPrefs } from '../../notifications/prefs.ts'
import { createNotificationRouter } from '../../notifications/router.ts'
import { MessageItem } from './MessageItem.tsx'
import { reduceMessages } from './queries.ts'

// docs/bugs/v2.md, NEW RB-1: a reply whose agent read a message meanwhile ends above it and goes on below.

afterEach(cleanup)

const at = (n: number) => `2026-12-29T06:00:0${n}.000Z`
const reply = (id: string, n: number, over: Partial<Message> = {}): Message => ({
  ...{ id, roomId: 'general', author: { kind: 'agent', agentId: 'builder' }, to: [], refs: [] },
  ...{ parts: [{ kind: 'text', text: `words of ${id}` }], createdAt: at(n), streaming: true },
  ...{ retryable: true, ...over },
})
const question = { ...reply('question', 2, { streaming: false }), author: { kind: 'you' } } as Message // prettier-ignore
const event = (type: string, data: object) =>
  ({ type, seq: 1, ts: at(3), data: { roomId: 'general', ...data } }) as unknown as StreamEvent
/** The newest first, as the server gives them. */
const page = { items: [question, reply('one', 1)], typing: {}, nextCursor: null } as unknown as Parameters<typeof reduceMessages>[0] // prettier-ignore
const take = (data: typeof page, ...events: StreamEvent[]) =>
  events.reduce((now, one) => reduceMessages(now, one, 'general', true), data)
const GOES_ON = [
  event('message.completed', { messageId: 'one', goesOn: true }),
  event('message.created', reply('two', 3, { parts: [] })),
  event('message.delta', { messageId: 'two', append: 'the answer' }),
]
const draw = (messages: Message[]) =>
  render(
    <>
      {messages.toReversed().map((message) => (
        <MessageItem key={message.id} message={message} agents={[] as AgentSummary[]} />
      ))}
    </>,
  )

test('the answer stands below the question, and the one above says that it goes on', () => {
  const now = take(page, ...GOES_ON)
  expect(now.items.toReversed().map(({ id, streaming }) => [id, streaming])).toEqual([['one', false], ['question', false], ['two', true]]) // prettier-ignore
  draw(now.items)
  const articles = screen.getAllByRole('article').map((one) => one.textContent)
  expect(articles[0]).toContain('Goes on below.')
  expect(articles[1]).not.toContain('Goes on below.')
  expect(articles[2]).toContain('the answer')
  expect(articles[2]).not.toContain('Goes on below.')
  // Only the newest is being written, so only it can be stopped.
  expect(screen.getAllByRole('button', { name: /^Stop/ })).toHaveLength(1)
})

test('the line goes when what stood below is gone', () => {
  const now = take(page, ...GOES_ON, event('message.deleted', { messageId: 'two' }), event('message.updated', { messageId: 'one', goesOn: false })) // prettier-ignore
  draw(now.items)
  expect(screen.queryByText('Goes on below.')).toBeNull()
})

test('the turn is tried again on the part it ended in', () => {
  const now = take(page, ...GOES_ON, event('message.completed', { messageId: 'two' }))
  expect([...retryableIds(now.items)]).toEqual(['two'])
})

test('one notification for the turn, at its end', () => {
  const router = createNotificationRouter({
    prefs: () => ({ ...defaultNotificationPrefs(), enabled: true }),
    ...{ hidden: () => true, nameOf: (id: string) => id, writesSteps: () => false },
  })
  const events = [
    event('message.created', reply('one', 1)),
    ...GOES_ON,
    event('message.completed', { messageId: 'two' }),
  ]
  expect(events.map((one) => router.handle(one) !== null)).toEqual([false, false, false, false, true]) // prettier-ignore
})

const step = (over: object): MessagePart => ({
  ...{ kind: 'tool', tool: 'Bash', args: 'pnpm test', result: null, status: 'ok' },
  ...over,
})
const helper = (status: 'running' | 'done' | 'failed') =>
  step({
    ...{ tool: 'Agent', args: 'Look around' },
    subagent: {
      ...{ status, description: 'Look around', subagentType: null },
      ...{ toolCalls: null, durationMs: null, totalTokens: null },
    },
  })
const words: MessagePart = { kind: 'text', text: 'So far.' }
test.each([
  ['an agent in the background', helper('running'), helper('failed')],
  ['a command', step({ status: 'running' }), step({ status: 'error' })],
])('%s that was begun above is under way there until it ends', (_, running, ended) => {
  const above = (part: MessagePart) =>
    reply('one', 1, { streaming: false, goesOn: true, parts: [step({}), part, step({ args: 'ls' }), words] }) // prettier-ignore
  draw([above(running)])
  const head = () => screen.getAllByRole('button', { expanded: false })[0]!.textContent
  expect(head()).toMatch(/ working · 3 steps (Agent Look around|Command pnpm test)$/)
  cleanup()
  draw([above(ended)])
  expect(head()).toMatch(/ done · 3 steps/)
  expect(screen.getByRole('article').textContent).toMatch(/failed/i)
  // A finished reply that doesn't go on has nothing under way, whatever its steps say.
  cleanup()
  draw([{ ...above(running), goesOn: false }])
  expect(head()).toMatch(/ done · 3 steps$/)
})
