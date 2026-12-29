import type { AgentQuestion, Approval, Message, StreamEvent } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ChatRequests } from '../chats/RequestsRecord.tsx'
import { approval, layoutBoxes, renderChat, stub } from './needs-inline-helpers.tsx'
import { agents, disposeRoomTest, jsonResponse, makeMessage } from './room-test-utils.tsx'

// RT.U1-20: a chat with many permission requests, as LoadedTeamRoom draws it.

let skipped = 0
/** Time enough for a card that has just come to be seen. */
const look = () => (skipped += 1000)

beforeEach(() => {
  // What went with the chat of the test before is long gone.
  look()
  layoutBoxes()
  const now = performance.now.bind(performance)
  vi.spyOn(performance, 'now').mockImplementation(() => now() + skipped)
})
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const at = (n: number) => new Date(Date.UTC(2026, 9, 24, 9, 10, n)).toISOString()
const ask = (n: number, over: Partial<Approval> = {}): Approval => ({
  ...approval,
  id: `a${n}`,
  title: `May I run step ${n}?`,
  command: `make step-${n}`,
  description: `Step ${n} needs it.`,
  createdAt: at(n),
  refs: [{ kind: 'room', roomId: 'room-1' }],
  ...over,
})
const answered = (item: Approval, choice: string): Approval => ({
  ...item,
  phase: 'decided',
  status: choice === 'deny' ? 'denied' : 'approved',
  actionable: false,
  decision: { choice: choice as 'once', by: 'you', at: at(59) },
  delivery: 'applied',
})
const messageOf = (n: number): Message =>
  makeMessage({
    id: `approval:a${n}`,
    jobId: 'job-1',
    author: { kind: 'agent', agentId: 'builder' },
    createdAt: at(n),
    parts: [{ kind: 'approval', approvalId: `a${n}` }],
  })
const range = (count: number) => Array.from({ length: count }, (_, index) => index + 1)

function chat(
  approvals: Approval[],
  decide = (id: string, choice: string): Response | Promise<Response> =>
    jsonResponse(
      answered(
        approvals.find((item) => item.id === id)!,
        choice,
      ),
    ),
  messages = approvals.map((item) => messageOf(Number(item.id.slice(1)))),
) {
  const fetchMock = stub({ approvals, messages, decide })
  const rendered = renderChat(
    <div data-testid="activity">
      <ChatRequests roomId="room-1" messages={messages} agents={agents} older={false} />
    </div>,
    messages,
  )
  const posts = () =>
    fetchMock.mock.calls.flatMap(([url, init]) => {
      const id = /approvals\/([^/]+)\/decision/.exec(String(url))?.[1]
      return id ? [[id, (JSON.parse(String(init?.body)) as { choice: string }).choice]] : []
    })
  return { ...rendered, posts }
}
const cards = () => [
  ...document.querySelectorAll<HTMLElement>('article[data-pin-key^="approval:"]'),
]
const card = () => cards()[0]!
const shown = () => card().getAttribute('data-pin-key')?.slice('approval:'.length)
const lines = () =>
  [...document.querySelectorAll('#bold-room-stream .bold-request-note > summary')].map(
    (line) => line.textContent,
  )
const press = (name: string | RegExp, detail = 1) =>
  fireEvent.click(within(card()).getByRole('button', { name }), { detail })
const ready = () => waitFor(() => expect(cards()).toHaveLength(1))

test('ten waiting draw one card, the oldest, with its place and the number of the others', async () => {
  chat(
    range(10)
      .map((n) => ask(n))
      .toReversed(),
  )
  await ready()
  expect(shown()).toBe('a1')
  expect(card().textContent).toContain('1 of 10')
  expect(within(card()).getByRole('button', { name: '9 more' })).toBeDefined()
  expect(card().getAttribute('data-pin-count')).toBe('10')
  // Nothing else in the chat names the others.
  expect(document.getElementById('bold-room-stream')!.textContent).not.toContain('make step-2')
})

test('an older request of no chat never hides the chat’s own', async () => {
  chat([ask(1, { refs: [] }), ask(2), ask(3)], undefined, [messageOf(2), messageOf(3)])
  await ready()
  expect(shown()).toBe('a2')
  expect(card().textContent).toContain('1 of 3')
})

test('allowed leaves nothing; refused leaves one line; the next one takes the same place', async () => {
  const { posts } = chat(range(4).map((n) => ask(n)))
  await ready()
  const host = card().parentElement!
  press('Allow')
  await waitFor(() => expect(shown()).toBe('a2'))
  expect(lines()).toEqual([])
  look()
  press('Don’t allow')
  await waitFor(() => expect(lines()).toEqual(['You didn’t allow builder: make step-2']))
  expect(shown()).toBe('a3')
  look()
  press('Don’t allow')
  await waitFor(() => expect(lines()).toEqual(['You didn’t allow 2 requests']))
  // The very same box, in the very same place, all the time.
  expect(card().parentElement).toBe(host)
  expect(host.closest('[data-message-id]')?.getAttribute('data-message-id')).toBe('approval:a1')
  look()
  press('Allow')
  await waitFor(() => expect(cards()).toHaveLength(0))
  expect(posts()).toEqual([
    ['a1', 'once'],
    ['a2', 'deny'],
    ['a3', 'deny'],
    ['a4', 'once'],
  ])
  const record = within(screen.getByTestId('activity'))
  expect(
    record.getAllByRole('listitem').map((row) => row.querySelector('summary')!.textContent),
  ).toEqual([
    expect.stringMatching(/^make step-1You allowed it · /),
    expect.stringMatching(/^make step-2You didn’t allow it · /),
    expect.stringMatching(/^make step-3You didn’t allow it · /),
    expect.stringMatching(/^make step-4You allowed it · /),
  ])
})

test('U1-20b: a second press before the next card has been seen answers nothing', async () => {
  const { posts } = chat(range(3).map((n) => ask(n)))
  await ready()
  press('Allow')
  expect(shown()).toBe('a2')
  press('Allow', 2)
  press('Allow')
  expect(shown()).toBe('a2')
  expect(posts()).toEqual([['a1', 'once']])
  look()
  press('Allow')
  await waitFor(() => expect(shown()).toBe('a3'))
  expect(posts()).toEqual([
    ['a1', 'once'],
    ['a2', 'once'],
  ])
})

test('U1-20b: a request that comes right after the last answer is not answered by its second press', async () => {
  const { emit, posts } = chat([ask(1)])
  await ready()
  press('Allow')
  expect(cards()).toHaveLength(0)
  act(() => emit({ type: 'approval.requested', seq: 2, ts: at(2), data: ask(2) } as StreamEvent))
  await ready()
  press('Allow')
  expect(posts()).toEqual([['a1', 'once']])
})

test('what another chat asks doesn’t move this one; what this one asks keeps who is near its end at the end', async () => {
  const { emit } = chat([ask(1)])
  await ready()
  const stream = document.getElementById('bold-room-stream')!
  Object.defineProperty(stream, 'scrollHeight', { configurable: true, value: 1000 })
  Object.defineProperty(stream, 'clientHeight', { configurable: true, value: 100 })
  stream.scrollTop = 860
  const comes = (item: Approval, seq: number) =>
    act(() => emit({ type: 'approval.requested', seq, ts: at(seq), data: item } as StreamEvent))
  comes(ask(2, { refs: [{ kind: 'room', roomId: 'room-2' }] }), 2)
  expect(stream.scrollTop).toBe(860)
  comes(ask(3), 3)
  await waitFor(() => expect(stream.scrollTop).toBe(1000))
})

test('a refused answer brings the card back with the reason, and it can be given again', async () => {
  let broken = true
  const { posts } = chat([ask(1), ask(2)], (id, choice) =>
    broken
      ? jsonResponse({ error: { code: 'internal', message: 'The agent can’t be reached.' } }, 503)
      : jsonResponse(answered(ask(Number(id.slice(1))), choice)),
  )
  await ready()
  press('Don’t allow')
  await waitFor(() =>
    expect(within(card()).getByRole('alert').textContent).toBe('The agent can’t be reached.'),
  )
  expect(shown()).toBe('a1')
  expect(lines()).toEqual([])
  broken = false
  look()
  press('Don’t allow')
  await waitFor(() => expect(shown()).toBe('a2'))
  expect(posts()).toHaveLength(2)
})

test('an answer that couldn’t be delivered later brings the card back too', async () => {
  const { emit } = chat([ask(1), ask(2)], (id) =>
    jsonResponse({ ...ask(Number(id.slice(1))), delivery: 'intent' }, 202),
  )
  await ready()
  press('Allow')
  await waitFor(() => expect(shown()).toBe('a2'))
  act(() =>
    emit({
      type: 'approval.updated',
      seq: 2,
      ts: at(3),
      data: ask(1, { delivery: 'failed' }),
    } as StreamEvent),
  )
  await waitFor(() => expect(shown()).toBe('a1'))
  expect(card().textContent).toContain('Couldn’t deliver your answer. Try again.')
})

test('stepping and the list: a row shows all it lets you allow, else the card comes first', async () => {
  const long = `make deploy ${'--flag '.repeat(20)}`
  const { posts } = chat([ask(1), ask(2), ask(3, { command: long }), ask(4)])
  await ready()
  press('Next request')
  expect(shown()).toBe('a2')
  expect(card().textContent).toContain('2 of 4')
  press('Previous request')
  press('3 more')
  const rows = within(within(card()).getByRole('list', { name: 'Other requests' }))
  expect(rows.getAllByRole('listitem')).toHaveLength(3)
  look()
  fireEvent.click(rows.getByRole('button', { name: 'Allow builder: make step-4' }))
  await waitFor(() => expect(rows.getAllByRole('listitem')).toHaveLength(2))
  expect(shown()).toBe('a1')
  expect(rows.queryByRole('button', { name: /^Allow builder: make deploy/ })).toBeNull()
  fireEvent.click(rows.getByRole('button', { name: /^Read and allow builder: make deploy/ }))
  expect(shown()).toBe('a3')
  expect(card().querySelector('.bold-request-command')!.textContent).toBe(long)
  expect(document.activeElement).toBe(card())
  expect(posts()).toEqual([['a4', 'once']])
})

test('"Allow all" lists every command whole, and answers only those that were listed', async () => {
  const score = (n: number) =>
    ask(n, {
      origin: 'score-agent',
      title: 'Run a command in the sandbox',
      description: 'Run a command in the sandbox\nIt changes files.',
      choices: ['once', 'session', 'deny'],
      sandbox: { kind: 'docker', network: false, folder: '/work' },
      grant: 'Any command in the sandbox',
    })
  const { emit, posts } = chat([score(1), score(2), score(3)], (id, choice) =>
    jsonResponse(answered(score(Number(id.slice(1))), choice)),
  )
  await ready()
  press('Allow all 3…')
  const list = within(card()).getByRole('list', { name: 'What you would allow' })
  expect([...list.querySelectorAll('code')].map((code) => code.textContent)).toEqual([
    'make step-1',
    'make step-2',
    'make step-3',
  ])
  expect(posts()).toEqual([])
  act(() => emit({ type: 'approval.requested', seq: 2, ts: at(4), data: score(4) } as StreamEvent))
  // The step has only just come: the second press of a double click doesn't count.
  press('Allow these 3')
  expect(posts()).toEqual([])
  look()
  press('Allow these 3')
  await waitFor(() => expect(shown()).toBe('a4'))
  expect(posts()).toEqual([
    ['a1', 'once'],
    ['a2', 'once'],
    ['a3', 'once'],
  ])
})

test('answered elsewhere it clears here; focus goes on to the next card, then to nothing lost', async () => {
  const { emit } = chat([ask(1), ask(2)])
  await ready()
  within(card()).getByRole('button', { name: 'Allow' }).focus()
  act(() =>
    emit({
      type: 'approval.updated',
      seq: 2,
      ts: at(3),
      data: {
        ...answered(ask(1), 'once'),
        decision: { choice: 'once', by: 'elsewhere', at: at(3) },
      },
    } as StreamEvent),
  )
  await waitFor(() => expect(shown()).toBe('a2'))
  await waitFor(() => expect(document.activeElement).toBe(card()))
})

test('a chat full of old requests, also ones beyond the newest list, shows lines only', async () => {
  const old = range(6).map((n) => answered(ask(n), n % 2 ? 'deny' : 'once'))
  const fetchMock = stub({ approvals: old.slice(3), messages: range(6).map(messageOf) })
  const inner = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation((input, init) => {
    const id = /\/api\/approvals\/(a\d)$/.exec(String(input))?.[1]
    return id
      ? Promise.resolve(jsonResponse(old.find((item) => item.id === id)))
      : inner(input, init)
  })
  renderChat(null, range(6).map(messageOf))
  await waitFor(() => expect(lines()).toEqual(['You didn’t allow 3 requests']))
  expect(cards()).toHaveLength(0)
  expect(document.querySelectorAll('#bold-room-stream .bold-request-record')).toHaveLength(3)
})

test('questions wait in one place too, and what was typed is kept while another is looked at', async () => {
  const { emit } = chat([])
  await waitFor(() => expect(screen.queryByText('Loading messages…')).toBeNull())
  const question = (n: number): AgentQuestion =>
    ({
      id: `q${n}`,
      agentId: 'builder',
      runId: null,
      roomId: 'room-1',
      jobId: 'job-1',
      question: `Question ${n}?`,
      options: [],
      multiSelect: false,
      status: 'pending',
      answer: null,
      answeredBy: null,
      delivery: 'none',
      createdAt: at(n),
      updatedAt: at(n),
      expiresAt: null,
    }) as unknown as AgentQuestion
  for (const n of [1, 2])
    act(() =>
      emit({ type: 'question.requested', seq: n + 1, ts: at(n), data: question(n) } as StreamEvent),
    )
  await screen.findByText('1 of 2')
  fireEvent.change(screen.getByLabelText('Question 1?'), { target: { value: 'Half an ans' } })
  fireEvent.click(screen.getByRole('button', { name: 'Next question' }))
  expect(screen.queryByLabelText('Question 1?')).toBeNull()
  expect(screen.getByLabelText('Question 2?')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Next question' }))
  expect(screen.getByLabelText('Question 1?')).toHaveProperty('value', 'Half an ans')
})

type Step = {
  who: number
  what: 'ask' | 'allow' | 'deny' | 'expire' | 'stop' | 'fail' | 'send' | 'elsewhere'
}
const STEPS = ['allow', 'deny', 'expire', 'stop', 'fail', 'send', 'elsewhere'] as const
const after = (item: Approval, what: Step['what']): Approval =>
  what === 'allow'
    ? answered(item, 'once')
    : what === 'deny'
      ? answered(item, 'deny')
      : what === 'elsewhere'
        ? { ...answered(item, 'once'), decision: { choice: 'once', by: 'elsewhere', at: at(59) } }
        : what === 'expire'
          ? { ...item, phase: 'expired', status: 'expired', actionable: false }
          : what === 'stop'
            ? { ...item, phase: 'withdrawn', status: 'withdrawn', actionable: false }
            : { ...item, delivery: what === 'fail' ? 'failed' : 'delivering' }

test('U1-20a: whatever comes in whatever order, the chat draws exactly that, and Activity all of it', async () => {
  const step = fc.record({
    who: fc.integer({ min: 1, max: 8 }),
    what: fc.oneof(
      { weight: 2, arbitrary: fc.constant('ask' as const) },
      { weight: 1, arbitrary: fc.constantFrom(...STEPS) },
    ),
  })
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 24 }), async (steps: Step[]) => {
      const { emit } = chat([], undefined, range(8).map(messageOf))
      try {
        await waitFor(() => expect(document.querySelector('.bold-message--pointer')).not.toBeNull())
        const now = new Map<number, { item: Approval; last: Step['what'] }>()
        steps.forEach(({ who, what }, index) => {
          const known = now.get(who)
          const open = known && ['ask', 'fail', 'send'].includes(known.last)
          if (what === 'ask' ? known : !open) return
          const item = what === 'ask' ? ask(who) : after(ask(who), what)
          now.set(who, { item, last: what })
          act(() =>
            emit({
              type: 'approval.updated',
              seq: index + 2,
              ts: at(1),
              data: item,
            } as StreamEvent),
          )
        })
        const which = (...last: Step['what'][]) =>
          [...now]
            .filter(([, { last: was }]) => last.includes(was))
            .map(([who]) => who)
            .toSorted()
        const waiting = which('ask', 'fail')
        await waitFor(() => expect(cards()).toHaveLength(waiting.length > 0 ? 1 : 0))
        if (waiting.length > 0) {
          expect(shown()).toBe(`a${waiting[0]}`)
          expect(card().getAttribute('data-pin-count')).toBe(
            waiting.length > 1 ? `${waiting.length}` : null,
          )
          expect(within(card()).queryByText(`1 of ${waiting.length}`) !== null).toBe(
            waiting.length > 1,
          )
        }
        const records = (within: Element) =>
          [...within.querySelectorAll('.bold-request-record')]
            .map((record) => Number(record.getAttribute('data-request')!.slice(1)))
            .toSorted()
        expect(records(document.getElementById('bold-room-stream')!)).toEqual(
          which('deny', 'expire', 'stop'),
        )
        const record = screen.getByTestId('activity')
        expect(records(record)).toEqual([...now.keys()].toSorted())
      } finally {
        cleanup()
        disposeRoomTest()
      }
    }),
    { numRuns: 40 },
  )
}, 60_000)
