import type { ChatWork, HomeWork, HomeWorkLine, WorkAgent } from '@score/contract'
import { act, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { agents, disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx' // prettier-ignore
import { HomeCardProvider } from './HomeCard.tsx'
import { HomeStatus } from './HomeStatus.tsx'
import { StatusCard } from './StatusCard.tsx'
import { STEADY_MS } from './use-steady.ts'
import { EVERY_MS, SOON_MS } from './work-queries.ts'
import { agentOf, itemOf, min, steps, workOf } from './work-samples.ts'

// Decision 278: instead of "Works, no new list yet" the line says what the agent does now, in an open page and without asking all the time.

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  vi.useRealTimers()
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const DONE = steps('x Read', 'x Build')
/** A command stands there in the model's words. */
const said = (now?: string | null) => (now?.startsWith('Bash: ') ? { nowSaid: true as const } : {})
const over = (now: string | null, room = 'room-1', more: Partial<WorkAgent> = {}) =>
  workOf([agentOf('builder', DONE, { listIsOver: true, now, ...said(now), roomId: room, ...more })])
const atHome = (
  now?: string,
  step: string | null = null,
  more: Partial<HomeWorkLine> = {},
): HomeWork => ({
  ...{ at: min(101), counts: { asks: 0, failed: 0, works: 1 }, linesLeft: 0 },
  lines: [
    {
      ...{
        roomId: 'room-1',
        jobId: 'job',
        name: 'Shop',
        title: null,
        kind: 'works',
        agentId: null,
      },
      ...{ restarted: false, ask: null, askKind: null, reason: null, step, at: min(70), next: [] },
      ...{ done: 0, total: 0, ...(now === undefined ? {} : { now, ...said(now) }), ...more },
    },
  ],
})
function serve(first: { work?: ChatWork; home?: HomeWork }) {
  const answer = { ...first, asked: 0 }
  vi.stubGlobal(
    'fetch',
    mockFetch((url) => {
      if (!url.includes('/work-status')) return jsonResponse({ asOfSeq: 0, rooms: [], directs: [] })
      answer.asked += 1
      return jsonResponse({ asOfSeq: 0, work: answer.work, home: answer.home })
    }),
  )
  return answer
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const card = () =>
  renderInRoom(<StatusCard roomId="room-1" jobId="job" agents={agents} onAnswer={vi.fn()} />)
let seq = 1
/** A step began or ended in a reply of this room. */
const stepped = (view: ReturnType<typeof card>, roomId = 'room-1', more: object = { parts: [] }) =>
  act(() => view.emit({ seq: ++seq, type: 'message.updated', at: min(0), data: { roomId, messageId: 'm', ...more } } as never)) // prettier-ignore
const line = () => document.querySelector('.wst-row.is-quiet .wst-text')!

test('the line follows the steps of an ordinary turn, in the same place, at most once in two seconds', async () => {
  const answer = serve({ work: over('Write: /work/src/import.ts') })
  const view = card()
  await pass(50)
  const before = line()
  expect(before.textContent).toBe('Writes import.ts')
  expect(before.closest('[aria-live], [role=status], [role=alert]')).toBeNull()
  answer.work = over('Bash: Count the orders')
  stepped(view)
  await pass(SOON_MS + 50)
  expect(answer.asked).toBe(2)
  expect(line().textContent).toBe('Writes import.ts')
  await pass(STEADY_MS)
  expect(line()).toBe(before)
  expect(before.textContent).toBe('Count the orders')
  expect((before as HTMLElement).title).toBe('Count the orders')
})

test('a burst of steps is one reading in a while; without such a line, or in another chat, a step is none', async () => {
  const answer = serve({ work: over('Read: a.md') })
  const view = card()
  await pass(50)
  for (let n = 0; n < 100; n++) stepped(view)
  await pass(SOON_MS + EVERY_MS)
  const { asked } = answer
  expect(asked).toBeLessThanOrEqual(3)
  await pass(EVERY_MS)
  expect(answer.asked).toBe(asked)
  // Another chat, and a message that was only edited.
  stepped(view, 'room-2')
  stepped(view, 'room-1', {})
  await pass(EVERY_MS * 2)
  expect(answer.asked).toBe(asked)
  // Its new list says what it does.
  answer.work = workOf([agentOf('builder', steps('> Write'))])
  stepped(view)
  await pass(EVERY_MS)
  expect(answer.asked).toBe(asked + 1)
  stepped(view)
  await pass(EVERY_MS * 2)
  expect(answer.asked).toBe(asked + 1)
})

test('the turn of a goal works in a room of its own, and its steps count', async () => {
  const answer = serve({ work: over('Read: a.md', 'goal-1') })
  const view = card()
  await pass(50)
  stepped(view, 'goal-1')
  await pass(EVERY_MS)
  expect(answer.asked).toBe(2)
})

test('an agent without a card is asked after no step', async () => {
  const answer = serve({ work: workOf([agentOf('builder', [], { now: 'Read: a.md' })]) })
  const view = card()
  await pass(50)
  stepped(view)
  await pass(EVERY_MS * 2)
  expect(answer.asked).toBe(1)
})

test('of two agents the one without a list says its step beside its sub-agent; nothing known: the old words', async () => {
  const both = (now: string | null) => [
    agentOf('lead', steps('> Plan')),
    agentOf('builder', [], { now }),
  ]
  serve({ work: workOf(both('Read: a.md'), [itemOf('1')]) })
  card()
  await pass(50)
  expect(line().textContent).toBe('Reads a.md')
  disposeRoomTest()
  serve({ work: workOf(both(null)) })
  card()
  await pass(50)
  expect(line().textContent).toBe('Works, keeps no list')
})

test('Home: the same words, steady too; a step of the list stands there at once', async () => {
  const answer = serve({ home: atHome('Bash: Count the orders') })
  const view = renderInRoom(
    <HomeCardProvider isDrawn={false}>
      <HomeStatus />
    </HomeCardProvider>,
  )
  await pass(50)
  const words = () => screen.getByRole('link').querySelector('.wst-text')!.textContent
  expect(words()).toBe('Count the orders')
  answer.home = atHome('Thinking')
  stepped(view, 'room-9')
  await pass(SOON_MS + 50)
  expect([answer.asked, words()]).toEqual([2, 'Count the orders'])
  await pass(STEADY_MS)
  expect(words()).toBe('Thinking')
  answer.home = atHome(undefined, 'Write the page')
  stepped(view)
  await pass(EVERY_MS)
  expect(words()).toBe('Write the page')
  // Now the list says it.
  const { asked } = answer
  stepped(view)
  await pass(EVERY_MS * 2)
  expect(answer.asked).toBe(asked)
})

const side = () => document.querySelector('.is-quiet .wst-side')!.textContent
test('beside it stands since when it does that, not since when it works; the two change together', async () => {
  // It is min(101) by the server's clock.
  const answer = serve({ work: over('Read: a.md', 'room-1', { nowSince: min(97) }) })
  const view = card()
  await pass(50)
  expect([line().textContent, side()]).toEqual(['Reads a.md', '4 min'])
  answer.work = over('Bash: Count the orders', 'room-1', { nowSince: min(99) })
  stepped(view)
  await pass(SOON_MS + 50)
  expect([line().textContent, side()]).toEqual(['Reads a.md', '4 min'])
  await pass(STEADY_MS)
  expect([line().textContent, side()]).toEqual(['Count the orders', '2 min'])
  // Nobody knows since when: no time, and room for it all the same.
  answer.work = over('Waits for what runs in the background', 'room-1', { nowSince: null })
  stepped(view)
  await pass(EVERY_MS + STEADY_MS)
  expect([line().textContent, side()]).toEqual(['Waits for what runs in the background', ''])
  // The words of before go with the time of before.
  answer.work = over(null)
  stepped(view)
  await pass(EVERY_MS + STEADY_MS)
  expect([line().textContent, side()]).toEqual(['Works, no new list yet', '1 h 41 min'])
})

test('Home: beside it stands since when it does that', async () => {
  serve({ home: atHome('Read: a.md', null, { nowSince: min(98) }) })
  renderInRoom(
    <HomeCardProvider isDrawn={false}>
      <HomeStatus />
    </HomeCardProvider>,
  )
  await pass(50)
  expect(screen.getByRole('link').querySelector('.wst-side')!.textContent).toBe('3 min')
})

test('in another chat of the same agent its line there stands at once', async () => {
  const works = { 'room-1': over('Read: a.md'), 'room-2': over('Read: b.md', 'room-2', { runId: 'other' }) } // prettier-ignore
  vi.stubGlobal(
    'fetch',
    mockFetch((url) =>
      jsonResponse({ asOfSeq: 0, work: works[url.includes('room-2') ? 'room-2' : 'room-1'] }),
    ),
  )
  const at = (room: string) => <StatusCard roomId={room} jobId={`job-${room}`} agents={agents} onAnswer={vi.fn()} /> // prettier-ignore
  let go: (room: string) => void = () => undefined
  function Chats() {
    const [room, setRoom] = useState('room-1')
    go = setRoom
    // Both were read already, as after a look at each of them.
    return (
      <>
        <div data-testid="open">{at(room)}</div>
        {at('room-1')}
        {at('room-2')}
      </>
    )
  }
  renderInRoom(<Chats />)
  await pass(STEADY_MS * 2)
  const open = () => screen.getByTestId('open').querySelector('.is-quiet .wst-text')!.textContent
  expect(open()).toBe('Reads a.md')
  act(() => go('room-2'))
  expect(open()).toBe('Reads b.md')
  act(() => go('room-1'))
  expect(open()).toBe('Reads a.md')
})
