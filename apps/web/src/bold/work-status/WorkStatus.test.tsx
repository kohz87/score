import type { AgentSummary, ChatWork, HomeWork, HomeWorkLine } from '@score/contract'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { agents, disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx' // prettier-ignore
import { HomeCardProvider } from './HomeCard.tsx'
import { HomeStatus } from './HomeStatus.tsx'
import { RoomStrip } from './RoomStrip.tsx'
import { StatusCard } from './StatusCard.tsx'
import { StepsWindow } from './StepsWindow.tsx'
import { EVERY_MS, SOON_MS, useChatOpened } from './work-queries.ts'
import { ResultsPlaceContext, showSteps, type ResultsPlace } from './work-place.ts'
import { agentOf, itemOf, min, steps, workOf } from './work-samples.ts'

afterEach(() => {
  showSteps(false)
  look('visible')
  vi.useRealTimers()
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const look = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  document.dispatchEvent(new Event('visibilitychange'))
}
const coders = agents.map((agent): AgentSummary => ({ ...agent, runtime: 'claude-code' }))

function serve(answer: { work?: ChatWork; all?: ChatWork; home?: HomeWork }) {
  const asked: string[] = []
  const sent: unknown[] = []
  vi.stubGlobal(
    'fetch',
    mockFetch((url, init) => {
      if (init.method === 'POST') {
        sent.push(JSON.parse(String(init.body)))
        return new Response(null, { status: 204 })
      }
      if (!url.includes('/work-status')) return jsonResponse({ asOfSeq: 0, rooms: [], directs: [] })
      asked.push(url)
      if (url.endsWith('/home')) return jsonResponse({ asOfSeq: 0, home: answer.home })
      return jsonResponse({
        asOfSeq: 0,
        work: (url.includes('all=1') && answer.all) || answer.work,
      })
    }),
  )
  return { asked, sent, answer }
}
const onAnswer = vi.fn()
const at = { roomId: 'room-1', jobId: 'job', agents: coders }
const open = (place: ResultsPlace = 'seen') =>
  renderInRoom(
    <ResultsPlaceContext value={place}>
      <StatusCard {...at} onAnswer={onAnswer} />
      <StepsWindow {...at} onAnswer={onAnswer} />
      <RoomStrip {...at} />
    </ResultsPlaceContext>,
  )
const card = () => screen.findByRole('region', { name: 'Work status' })
const LIST = steps('x Read', '> Build', 'Test', 'Tell')

test('the card: the count, the lines, and all of them over the page', async () => {
  serve({ work: workOf([agentOf('builder', LIST)], [itemOf('1')]) })
  open()
  const root = await card()
  expect(within(root).getAllByRole('heading').map((one) => one.textContent)).toEqual(['Work status', 'Now', 'Next', 'Done']) // prettier-ignore
  expect(root.textContent).toContain('1 of 4 done')
  // What a tick means is said where the count stands.
  expect(within(root).getByText('1 of 4 done').title).toBe('A tick means that the agent says so.')
  expect(screen.queryByRole('region', { name: 'Work in progress' })).toBeNull()
  fireEvent.click(within(root).getByRole('button', { name: 'All 4 steps' }))
  const window = await screen.findByRole('dialog', { name: 'Work status' })
  expect(within(window).getAllByRole('listitem')).toHaveLength(5)
  fireEvent.keyDown(document.body, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('no list and nothing that runs: no card; only a command: a small one', async () => {
  const { asked } = serve({ work: workOf([agentOf('builder', [])]) })
  open('away')
  await waitFor(() => expect(asked).not.toEqual([]))
  await act(async () => Promise.resolve())
  expect(screen.queryByRole('region')).toBeNull()
  cleanup()
  serve({ work: workOf([agentOf('builder', [])], [itemOf('1')]) })
  open()
  const root = await card()
  expect(root.querySelector('.wst-small')).not.toBeNull()
  expect(root.querySelector('.wst-body, .wst-foot')).toBeNull()
})

test('in a room: names, "Answer" hands on what is asked, and the strip only where Results isn’t', async () => {
  const ask = {
    kind: 'approval',
    id: 'one',
    runId: 'run',
    text: 'npm install',
    at: min(3),
  } as const
  const work = workOf([
    agentOf('lead', LIST, { state: 'asks', ask }),
    agentOf('builder', steps('> Look'), { state: 'waits', waitsFor: 'lead' }),
  ])
  serve({ work })
  open('away')
  const root = await card()
  expect([...root.querySelectorAll('.wst-name')].map((one) => one.textContent)).toEqual(['lead', 'builder', 'lead', 'lead', 'lead']) // prettier-ignore
  expect(root.textContent).toContain('waits for lead')
  const button = within(root).getByRole('button', { name: 'Answer: Build' })
  // Under the guard of the whole page: it can't be pressed the moment it comes.
  expect(button.closest('.wst-press')).not.toBeNull()
  fireEvent.click(button)
  expect(onAnswer).toHaveBeenCalledWith({ kind: 'approval', id: 'one', roomId: 'room-1' })
  const strip = await screen.findByRole('region', { name: 'Work in progress' })
  expect(strip.textContent).toContain('lead waits for you')
  fireEvent.click(within(strip).getByRole('button', { name: 'lead waits for you 1 of 5 done' }))
  expect(await screen.findByRole('dialog')).toBeTruthy()
})

test('a goal: its rounds stand beside each other in the window', async () => {
  const goal = { goalId: 'goal', round: 2 }
  const work = workOf([agentOf('builder', LIST)], [], { goal })
  const earlier = [{ round: 1, done: 1, total: 1, agents: [agentOf('lead', steps('x Plan'), { state: 'done', endedAt: min(9) })] }] // prettier-ignore
  serve({ work, all: { ...work, earlier } })
  open()
  fireEvent.click(within(await card()).getByRole('button', { name: 'All 4 steps' }))
  const window = await screen.findByRole('dialog')
  await waitFor(() => expect(within(window).getAllByRole('heading', { level: 3 }).map((one) => one.textContent)).toEqual(['Round 2', 'Round 1'])) // prettier-ignore
})

const changed = (n: number) =>
  ({ seq: n, type: 'work-status.changed', at: min(0), data: { roomId: 'room-1', jobId: 'job', runId: 'run', done: 1, total: 4, updatedAt: min(0) } }) as never // prettier-ignore

test('a burst of news is one reading; a page out of sight reads once when it is seen again', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { asked } = serve({ work: workOf([agentOf('builder', LIST)]) })
  const view = open('away')
  await card()
  const before = asked.length
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  for (let n = 2; n < 30; n++) act(() => view.emit(changed(n)))
  await pass(SOON_MS + 50)
  expect(asked.length).toBe(before + 1)
  for (let n = 30; n < 60; n++) act(() => view.emit(changed(n)))
  await pass(SOON_MS + 50)
  expect(asked.length).toBe(before + 1)
  await pass(EVERY_MS)
  expect(asked.length).toBe(before + 2)
  act(() => look('hidden'))
  for (let n = 60; n < 90; n++) act(() => view.emit(changed(n)))
  await pass(5_000)
  expect(asked.length).toBe(before + 2)
  act(() => look('visible'))
  await pass(50)
  expect(asked.length).toBe(before + 3)
})

test('a clock that is set back puts off no reading', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { asked } = serve({ work: workOf([agentOf('builder', LIST)]) })
  const view = open('away')
  await card()
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  act(() => view.emit(changed(2)))
  await pass(SOON_MS + 50)
  const before = asked.length
  vi.setSystemTime(Date.now() - 3_600_000)
  act(() => view.emit(changed(3)))
  await pass(EVERY_MS + 50)
  expect(asked.length).toBe(before + 1)
})

const Open = () => {
  useChatOpened('room-1', 'job')
  return null
}
/** The chat after its newest turn failed, or went on. */
const after = (state: 'failed' | 'done', n = 0) =>
  workOf([{ ...agentOf('builder', LIST, { state }), runId: `run-${n}` }])
const failedEvent = (n: number) =>
  ({ seq: n, type: 'run.updated', at: min(0), data: { status: 'failed' } }) as never

test('a chat counts as opened only after a sign of the person at a page that can be seen', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { sent, answer } = serve({ work: after('failed') })
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
  await vi.advanceTimersByTimeAsync(5_000)
  const view = renderInRoom(<Open />)
  await pass(100)
  // An open window, a page that scrolls or sets a focus by itself, and a pointer that only rests there.
  fireEvent.scroll(document)
  document.body.tabIndex = -1
  document.body.focus()
  for (let n = 0; n < 3; n++) fireEvent.pointerMove(document.body)
  act(() => look('hidden'))
  fireEvent.keyDown(document.body, { key: 'a' })
  act(() => look('visible'))
  expect(sent).toEqual([])
  fireEvent.keyDown(document.body, { key: 'a' })
  expect(sent).toEqual([{ roomId: 'room-1', jobId: 'job' }])
  // Once, not at each sign.
  fireEvent.wheel(document.body)
  expect(sent).toHaveLength(1)
  // It fails while nobody is there: that stays news until somebody is.
  answer.work = after('failed', 2)
  act(() => view.emit(failedEvent(2)))
  await pass(60_000)
  expect(sent).toHaveLength(1)
  act(() => void window.dispatchEvent(new Event('focus')))
  expect(sent).toHaveLength(2)
  // Whoever pressed a line of Home has the chat before them.
  cleanup()
  fireEvent.pointerDown(document.body)
  renderInRoom(<Open />)
  await pass(100)
  expect(sent).toHaveLength(3)
})

test('looking at a chat where nothing failed sends nothing, whatever the person does there', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { asked, sent } = serve({ work: after('done') })
  fireEvent.pointerDown(document.body)
  renderInRoom(<Open />)
  await act(() => vi.advanceTimersByTimeAsync(100))
  expect(asked).toHaveLength(1)
  fireEvent.pointerDown(document.body)
  fireEvent.keyDown(document.body, { key: 'a' })
  act(() => void window.dispatchEvent(new Event('focus')))
  expect(sent).toEqual([])
})

test('whatever happens and in whatever order: a page out of sight reads nothing, only a person opens a chat, and in sight it has the newest', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const act1 = fc.constantFrom('hide', 'show', 'change', 'fail', 'wait', 'sign' as const)
  await fc.assert(
    fc.asyncProperty(fc.array(act1, { maxLength: 25 }), async (acts) => {
      look('visible')
      await vi.advanceTimersByTimeAsync(5_000)
      const { asked, sent, answer } = serve({ work: after('done') })
      const view = renderInRoom(
        <>
          <StatusCard {...at} onAnswer={onAnswer} />
          <Open />
        </>,
      )
      const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
      await pass(50)
      let seq = 1
      // How much had been read and told when something last happened, if nothing was since.
      let due = null as { asked: number; sent: number } | null
      for (const one of acts) {
        const before = { asked: asked.length, sent: sent.length }
        const wasHidden = document.visibilityState === 'hidden'
        if (one === 'hide' || one === 'show') act(() => look(one === 'hide' ? 'hidden' : 'visible'))
        else if (one === 'wait') await pass(SOON_MS + EVERY_MS)
        else if (one === 'sign') fireEvent.pointerDown(document.body)
        else {
          if (one === 'fail') answer.work = after('failed', seq)
          act(() => view.emit(one === 'fail' ? failedEvent(++seq) : changed(++seq)))
          due = { asked: before.asked, sent: one === 'fail' ? before.sent : (due?.sent ?? -1) }
        }
        if (wasHidden && one !== 'show')
          expect({ asked: asked.length, sent: sent.length }).toEqual(before)
        if (one !== 'sign') expect(sent.length).toBe(before.sent)
      }
      act(() => look('visible'))
      await pass(SOON_MS + EVERY_MS)
      if (due) expect(asked.length).toBeGreaterThan(due.asked)
      fireEvent.pointerDown(document.body)
      if (due) expect(sent.length).toBeGreaterThan(due.sent)
      disposeRoomTest()
    }),
    { numRuns: 40 },
  )
})

const line = (n: number, over: Partial<HomeWorkLine> = {}): HomeWorkLine => ({
  ...{ roomId: 'r', jobId: `j${n}`, name: `Chat ${n}`, title: null, kind: 'works', agentId: null },
  ...{
    restarted: false,
    ask: null,
    askKind: null,
    reason: null,
    step: 'Write',
    at: min(70),
    next: ['Test'],
  },
  ...{ done: 0, total: 3 },
  ...over,
})
const homeOf = (lines: HomeWorkLine[]): HomeWork => {
  const count = (kind: string) => lines.filter((one) => one.kind === kind).length
  const counts = { asks: count('asks'), failed: count('failed'), works: count('works') }
  return { at: min(101), counts, lines, linesLeft: 0 }
}

test('Home: a line leads to its chat; many are cut, and the window has them all in groups', async () => {
  const lines = [line(0, { kind: 'asks', ask: 'May I?' }), line(1, { kind: 'failed' }), ...[2, 3, 4, 5, 6].map((n) => line(n))] // prettier-ignore
  serve({ home: homeOf(lines) })
  renderInRoom(
    <HomeCardProvider isDrawn={false}>
      <HomeStatus />
    </HomeCardProvider>,
  )
  const root = await card()
  expect(root.textContent).toContain('5 at work · 1 waits for you · 1 failed')
  const links = within(root).getAllByRole('link')
  expect(links).toHaveLength(5)
  expect(links[0]!.textContent).toBe('?Chat 0May I?Waits for you')
  expect(links[0]!.getAttribute('href')).toBe('/b?room=r&job=j0')
  expect(links[2]!.textContent).toContain('31 min')
  fireEvent.click(within(root).getByRole('button', { name: '2 more' }))
  const window = await screen.findByRole('dialog')
  expect(within(window).getAllByRole('heading', { level: 3 }).map((one) => one.textContent)).toEqual(['Waits for you', 'Failed', 'At work']) // prettier-ignore
  expect(within(window).getAllByRole('link')).toHaveLength(7)
})

test('Home with nothing at work is as it was', async () => {
  const { asked } = serve({ home: homeOf([]) })
  renderInRoom(
    <HomeCardProvider isDrawn={false}>
      <HomeStatus />
    </HomeCardProvider>,
  )
  await waitFor(() => expect(asked).toHaveLength(1))
  await act(async () => Promise.resolve())
  expect(screen.queryByRole('region')).toBeNull()
  expect(screen.queryByRole('button')).toBeNull()
})

test('who works on a screen of its own has the way to it once, on the first line that says what it does', async () => {
  const both = agentOf('builder', steps('> Look', '> Read', 'Tell'), { screen: 'desktop' })
  serve({ work: workOf([both, agentOf('lead', steps('> Write'))]) })
  open()
  const links = within(await card()).getAllByRole('link', { name: /^Watch / })
  expect(links.map((one) => [one.getAttribute('aria-label'), one.textContent])).toEqual([
    ['Watch builder’s desktop', 'Desktop'],
  ])
  expect(links[0]!.getAttribute('href')).toBe('/b/screen/builder')
})
