import type {
  AgentSummary,
  SessionCompacted,
  SessionContextSnapshot,
  StreamEvent,
} from '@score/contract'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createQueryClient, StreamContext } from '../../data/query-client.ts'
import { createStreamQueryRegistry, immediateFrameScheduler } from '../../data/resync.ts'
import { createStreamClient } from '../../data/stream.ts'
import { ContextMeter } from '../../routes/chat/ContextMeter.tsx'
import type { CompactAsk } from '../../routes/chat/context-meter-types.ts'
import { systemWithHermes } from '../bold-team-fixtures.ts'

const base: SessionContextSnapshot = {
  ...{ asOfSeq: 1, window: 400_000, used: 248_000, measuredAt: '2026-12-31T10:00:00.000Z' },
  ...{ model: 'claude-opus-5-6', source: 'provider_usage', parts: [] },
  ...{ autoCompactAt: 367_000, compactions: 0, now: null },
}
class Source extends EventTarget {
  static current: Source
  constructor() {
    super()
    Source.current = this
  }
  close() {}
}
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), { status })
let reading: SessionContextSnapshot
let seq = 1
const fetchMock = vi.fn<typeof fetch>()
const disposers: (() => void)[] = []
/** The clock of the page, past the moment in which a second press doesn't count. */
let ahead = 0
const now = Date.now.bind(Date)
const later = () => (ahead += 1_100)
/** The connection stands: the first time, or again after it was lost. */
const connect = () =>
  act(async () => {
    const data = { epoch: 'e', headSeq: 1, mode: 'fake', system: systemWithHermes }
    const frame = JSON.stringify({ type: 'stream.hello', data })
    Source.current.dispatchEvent(new MessageEvent('stream.hello', { data: frame }))
  })
const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')

/** What came of it, as the server tells it. */
async function tell(data: Partial<SessionCompacted>) {
  seq += 1
  const event = {
    ...{ seq, type: 'session.compacted', ts: '2026-12-31T10:01:00.000Z' },
    data: {
      ...{ commandId: 'cmd-1', agentId: 'builder', sessionId: 'score-r-builder', roomId: 'r' },
      ...{ status: 'compacted', reason: null, keepRecent: null, before: null, after: null },
      ...{ memoryNote: null, ...data },
    },
  } as StreamEvent
  await act(async () => {
    Source.current.dispatchEvent(
      new MessageEvent(event.type, { data: JSON.stringify(event), lastEventId: String(seq) }),
    )
  })
}

function mount(runtime: 'claude-code' | 'codex' = 'claude-code') {
  const queryClient = createQueryClient()
  const client = createStreamClient({ EventSourceImpl: Source })
  const queries = createStreamQueryRegistry(queryClient, client, immediateFrameScheduler)
  disposers.push(() => {
    queries.dispose()
    client.close()
    queryClient.clear()
  })
  const draw = (status: AgentSummary['status'] = 'idle', ask: CompactAsk | null = null) => (
    <QueryClientProvider client={queryClient}>
      <StreamContext value={{ client, queries }}>
        <ContextMeter
          {...{ roomId: 'r', agentId: 'builder', name: 'builder', variant: 'bar' }}
          {...{ sessionId: 'score-r-builder', finishedReplies: 0, confirmSignal: ask }}
          program={{ tellsSize: runtime === 'claude-code', status }}
        />
      </StreamContext>
    </QueryClientProvider>
  )
  const view = render(draw())
  return { redraw: (...how: Parameters<typeof draw>) => view.rerender(draw(...how)) }
}
const meter = () => document.querySelector<HTMLButtonElement>('.cx-meter')!
const words = () => screen.getByRole('dialog').textContent
const button = () => document.querySelector<HTMLButtonElement>('.chat-ctx-primary')!
const input = () => screen.getByRole<HTMLInputElement>('textbox')
async function open(name = 'Context 62%') {
  fireEvent.click(await screen.findByRole('button', { name }))
}

beforeEach(() => {
  ahead = 0
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ahead)
  reading = base
  seq = 1
  fetchMock.mockReset()
  fetchMock.mockImplementation((_input, init) =>
    Promise.resolve(init?.method === 'POST' ? json({ commandId: 'cmd-1' }, 202) : json(reading)),
  )
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  disposers.splice(0).forEach((dispose) => dispose())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('says how full the chat is, and what 100 % is', async () => {
  mount()
  await open()
  expect(meter().className).not.toContain('is-full')
  expect(words()).toContain('248,000 of 400,000 tokens (62%)')
  expect(words()).toContain('Shortens by itself at about 92%')
  expect(words()).not.toContain('Nearly full')
  expect(words()).toContain(
    'builder sums up the older part and goes on with that. The chat you see stays. This uses some of your plan.',
  )
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(meter())
  await open()
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('from 80 % on the number stands out', async () => {
  reading = { ...base, used: 336_000 }
  mount()
  await open('Context 84%')
  expect(meter().className).toContain('is-full')
  expect(words()).toContain('Nearly full. Shortens by itself at about 92%')
})

test('before the first reply it is not known, and there is nothing to compact', async () => {
  reading = { ...base, used: null, window: null, autoCompactAt: null }
  mount()
  await open('Context not known')
  expect(words()).toContain('Not known yet')
  expect(words()).toContain('It is known after the first reply.')
  expect(button().disabled && input().disabled).toBe(true)
})

test('Compact now takes the words along, waits, and says what it came to', async () => {
  mount()
  await open()
  fireEvent.change(input(), { target: { value: ' the colours ' } })
  fireEvent.click(button())
  expect(meter().textContent).toBe('Compacting…')
  expect(words()).toContain('You can go on writing: it reads your message afterwards.')
  expect(input().disabled).toBe(true)
  await waitFor(() => expect(posts()).toHaveLength(1))
  expect(String(posts()[0]![0])).toBe('/api/agents/builder/sessions/score-r-builder/compact')
  expect(JSON.parse(String(posts()[0]![1]!.body))).toEqual({ keep: 'the colours' })
  reading = { ...base, used: 72_000 }
  await tell({
    shortening: {
      ...{ id: 's', agentId: 'builder', jobId: 'j', inGoal: false, byYou: true },
      ...{ at: '2026-12-31T10:01:00.000Z', before: 62, after: 18 },
      ...{ hasSummary: true, messageId: null, textAt: null },
    },
  })
  expect(await screen.findByRole('button', { name: 'Context 18%' })).toBeTruthy()
  expect(words()).toContain('Shortened: 62% → 18%. The chat you see stays.')
  expect(button().disabled).toBe(true)
  // They were for that one, not for the next.
  expect(input().value).toBe('')
  // Opened again it can be pressed again.
  fireEvent.click(meter())
  fireEvent.click(meter())
  expect(button().disabled).toBe(false)
})

test('the words of a refusal, of Score and of a Stop; a chat that is too short', async () => {
  mount()
  await open()
  const refused = { status: 'failed', reason: 'compact_failed' } as const
  await tell({ ...refused, said: 'Error during compaction.' })
  expect(screen.getByText(/couldn’t be summed up/).textContent).toBe(
    'This chat couldn’t be summed up. Claude Code said: “Error during compaction”. You can try again.',
  )
  expect(screen.getByText(/couldn’t be summed up/).className).toContain('is-bad')
  expect(button().disabled).toBe(false)
  await tell({ ...refused, commandId: 'cmd-2', why: 'builder is paused.' })
  expect(words()).toContain('This chat couldn’t be summed up. builder is paused.')
  await tell({ ...refused, commandId: 'cmd-3', stopped: true })
  expect(words()).toContain('Stopped before it was done. The chat is as it was.')
  await tell({ commandId: 'cmd-4', status: 'nothing' })
  expect(words()).toContain('Nothing to compact yet: the chat is still short.')
  expect(button().disabled).toBe(true)
})

test('off while the agent works, wherever; the server’s refusal is shown and can be tried again', async () => {
  const { redraw } = mount()
  await open()
  redraw('working')
  expect(words()).toContain('builder is working. You can compact when it has answered.')
  expect(button().disabled).toBe(true)
  redraw('idle')
  expect(button().disabled).toBe(false)
  fetchMock.mockImplementation((_input, init) =>
    Promise.resolve(
      init?.method === 'POST'
        ? json({ error: { code: 'session_busy', message: 'builder is working. Try again.' } }, 409)
        : json(reading),
    ),
  )
  fireEvent.submit(input())
  expect(await screen.findByText('builder is working. Try again.')).toBeTruthy()
  expect(button().disabled).toBe(false)
})

test('a shortening it did by itself is no answer: the size is read again', async () => {
  mount()
  await open()
  reading = { ...base, used: 88_000 }
  await tell({ commandId: 'shortened:s1' })
  expect(await screen.findByRole('button', { name: 'Context 22%' })).toBeTruthy()
  expect(words()).toContain('builder sums up the older part')
})

test('another browser’s compaction shows as such', async () => {
  reading = { ...base, now: 'compacting' }
  mount()
  await open('Compacting…')
  expect(button().textContent).toBe('Stop')
})

async function compacting() {
  mount()
  await connect()
  await open()
  fireEvent.click(button())
  await waitFor(() => expect(posts()).toHaveLength(1))
}

test('while it compacts the same button is Stop, and ends only that', async () => {
  await compacting()
  expect([button().textContent, button().disabled]).toEqual(['Stop', false])
  expect(screen.getByRole('button', { name: 'Stop compacting' })).toBe(button())
  expect(screen.getByRole('status').textContent).toContain('The button says Stop now')
  // The second press of a double press was for the button that stood there before.
  fireEvent.click(button())
  expect(posts()).toHaveLength(1)
  later()
  expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false)
  fireEvent.click(button())
  await waitFor(() => expect(posts()).toHaveLength(2))
  expect(String(posts()[1]![0])).toBe('/api/agents/builder/sessions/score-r-builder/compact/stop')
  expect([button().textContent, button().disabled]).toEqual(['Stop', true])
  expect(meter().textContent).toBe('Compacting…')
  await tell({ status: 'failed', reason: 'compact_failed', stopped: true })
  expect(words()).toContain('Stopped before it was done. The chat is as it was.')
  expect(button().textContent).toBe('Compact now')
  // And a second press on Stop doesn't begin it again.
  fireEvent.click(button())
  expect(posts()).toHaveLength(2)
  later()
  fireEvent.click(button())
  await waitFor(() => expect(posts()).toHaveLength(3))
})

test('a Stop that didn’t get through says so, and can be pressed again', async () => {
  await compacting()
  later()
  reading = { ...base, now: 'compacting' }
  fetchMock.mockImplementation((_input, init) =>
    Promise.resolve(init?.method === 'POST' ? json({}, 500) : json(reading)),
  )
  fireEvent.click(button())
  expect(await screen.findByText('Couldn’t stop it. Try again.')).toBeTruthy()
  expect([button().textContent, button().disabled]).toEqual(['Stop', false])
})

test('Score went down in the middle: back again it knows of none, and the wait is over', async () => {
  reading = base
  await compacting()
  expect(meter().textContent).toBe('Compacting…')
  reading = { ...base, now: 'compacting' }
  await connect()
  expect(meter().textContent).toBe('Compacting…')
  reading = base
  await connect()
  expect(meter().textContent).toBe('Context 62%')
  expect(words()).toContain(
    'Score was interrupted, so this chat may not have been summed up. You can try again.',
  )
  expect([button().textContent, button().disabled]).toEqual(['Compact now', false])
})

test('an answer that comes after a read which was made later than it still counts', async () => {
  await compacting()
  reading = { ...base, asOfSeq: 90, used: 72_000 }
  await connect()
  await tell({})
  expect(words()).toContain('Shortened. The chat you see stays.')
})

test('shortened, and no message has told the size since: known after the next reply', async () => {
  reading = { ...base, used: null }
  mount()
  await open('Context not known')
  expect(words()).toContain('It is known after the next reply.')
})

test('/compress opens it with the words, and starts nothing', async () => {
  const { redraw } = mount()
  await screen.findByRole('button', { name: 'Context 62%' })
  redraw('idle', { words: 'the colours' })
  expect(input().value).toBe('the colours')
  expect(document.activeElement).toBe(input())
  expect(posts()).toHaveLength(0)
})

test('Codex tells nothing, and nothing is asked or claimed', async () => {
  mount('codex')
  await open('Context not known')
  expect(words()).toBe(
    'builder’s contextCodex doesn’t tell how full this chat is.Score can’t ask it to compact.',
  )
  expect(fetchMock).not.toHaveBeenCalled()
})
