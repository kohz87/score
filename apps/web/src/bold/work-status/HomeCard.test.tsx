import type { HomeWork, HomeWorkLine } from '@score/contract'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import fc from 'fast-check'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx'
import { HomeStatus } from './HomeStatus.tsx'
import { HomeCardProvider } from './HomeCard.tsx'
import { HomeWorkButton } from './HomeWorkButton.tsx'
import { EVERY_MS, SOON_MS } from './work-queries.ts'
import { min } from './work-samples.ts'

// NEW LW-u10: once the brief or the chat is drawn, the card neither comes nor goes by itself; the button in the head tells of the work.

beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  vi.useRealTimers()
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const line: HomeWorkLine = {
  ...{ roomId: 'r', jobId: 'j', name: 'Website', title: null, kind: 'works', agentId: null },
  ...{ restarted: false, ask: null, askKind: null, reason: null, step: 'Write', at: min(70) },
  ...{ next: [], done: 0, total: 3 },
}
const homeOf = (works: number): HomeWork => ({
  ...{ at: min(101), counts: { asks: 0, failed: 0, works }, linesLeft: 0 },
  lines: Array.from({ length: works }, (_, n) => ({ ...line, jobId: `j${n}` })),
})
let works = 0
let takes = 0
/** `draws`: when the brief or the chat is there. */
function open(atFirst: number, { ms = 0, draws = 50 } = {}) {
  works = atFirst
  takes = ms
  vi.stubGlobal(
    'fetch',
    mockFetch(async (url) => {
      if (!url.endsWith('/work-status/home')) return jsonResponse({ asOfSeq: 0, rooms: [], directs: [] }) // prettier-ignore
      if (takes > 0) await new Promise((done) => setTimeout(done, takes))
      return jsonResponse({ asOfSeq: 0, home: homeOf(works) })
    }),
  )
  const Home = () => {
    const [isDrawn, setDrawn] = useState(false)
    useEffect(() => {
      const timer = setTimeout(() => setDrawn(true), draws)
      return () => clearTimeout(timer)
    }, [])
    return (
      <HomeCardProvider isDrawn={isDrawn}>
        <HomeWorkButton />
        <HomeStatus />
      </HomeCardProvider>
    )
  }
  return renderInRoom(<Home />)
}
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const SETTLES = SOON_MS + EVERY_MS + 100
let seq = 1
const news = (view: ReturnType<typeof open>, now: number) => {
  works = now
  act(() => view.emit({ seq: ++seq, type: 'goal.changed', at: min(0), data: {} } as never))
}
const card = () => screen.queryByRole('region', { name: 'Work status' })
const bar = () => screen.queryByRole('button', { name: /^Work status/ })

const button = () => screen.queryByRole('button', { name: /show the work status$/ })

test('work that begins while Home is open is told in the head at once; a press brings the card, and the keyboard goes there', async () => {
  const view = open(0)
  await pass(100)
  expect([card(), button()]).toEqual([null, null])
  news(view, 2)
  await pass(SETTLES)
  expect([card(), bar()]).toEqual([null, null])
  expect(button()?.textContent).toBe('2 at work')
  news(view, 0)
  await pass(SETTLES)
  expect(button()).toBeNull()
  news(view, 1)
  await pass(SETTLES)
  fireEvent.click(button()!)
  expect(card()?.textContent).toContain('1 at work')
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Work status' }))
  expect(button()).toBeNull()
  cleanup()
  open(1)
  await pass(100)
  expect([card() !== null, button()]).toEqual([true, null])
})

test('when the last work ends the card stays, and says so', async () => {
  const view = open(1)
  await pass(100)
  news(view, 0)
  await pass(SETTLES)
  expect(card()?.textContent).toMatch(/^Work status\sNothing is at work now\.$/)
  expect(card()?.querySelector('.wst-lines')).not.toBeNull()
  expect(bar()?.textContent).toContain('Nothing is at work now.')
  news(view, 2)
  await pass(SETTLES)
  expect(card()?.textContent).toContain('2 at work')
})

test('an answer that comes after the first picture brings the button, not the card', async () => {
  open(1, { ms: 300 })
  await pass(200)
  expect([card(), button()]).toEqual([null, null])
  await pass(300)
  expect(card()).toBeNull()
  expect(button()?.textContent).toBe('1 at work')
})

test('whatever begins and ends, in whatever order: the card changes only with a press, and work is always told of', async () => {
  const one = fc.oneof(fc.nat(3), fc.constantFrom('press', 'wait' as const))
  const times = fc.record({ ms: fc.constantFrom(0, 300), draws: fc.constantFrom(100, 600) })
  await fc.assert(
    fc.asyncProperty(
      fc.nat(2),
      times,
      fc.array(one, { maxLength: 15 }),
      async (first, when, acts) => {
        cleanup()
        disposeRoomTest()
        const view = open(first, when)
        // In steps: what happens within one `act` is one picture.
        for (let n = 0; n < 10; n++) await pass(100)
        const isLate = when.ms >= when.draws
        let isIn = first > 0 && !isLate
        expect(card() !== null).toBe(isIn)
        for (const what of acts) {
          if (what === 'wait') await pass(SETTLES)
          else if (what !== 'press') news(view, what)
          else if (button()) {
            fireEvent.click(button()!)
            isIn = true
          }
          expect(card() !== null).toBe(isIn)
        }
        await pass(SETTLES)
        expect(card() !== null).toBe(isIn)
        expect(button() !== null).toBe(works > 0 && !isIn)
      },
    ),
    { numRuns: 40 },
  )
})
