import type { HomeWork, HomeWorkLine } from '@score/contract'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse, mockFetch, renderInRoom } from '../room/room-test-utils.tsx'
import { HomeStatus } from './HomeStatus.tsx'
import { OPENING_MS } from './use-home-card.ts'
import { EVERY_MS, SOON_MS } from './work-queries.ts'
import { min } from './work-samples.ts'

// NEW LW-u10: once Home is open its card neither comes nor goes, so nothing moves under the pointer.

const look = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  document.dispatchEvent(new Event('visibilitychange'))
}
beforeEach(() => void vi.useFakeTimers({ shouldAdvanceTime: true }))
afterEach(() => {
  look('visible')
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
function open(atFirst: number, ms = 0) {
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
  return renderInRoom(<HomeStatus />)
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

test('work that begins while Home is open moves nothing; at the next opening its card is there', async () => {
  const view = open(0)
  await pass(100)
  expect(card()).toBeNull()
  news(view, 1)
  await pass(SETTLES)
  expect([card(), bar()]).toEqual([null, null])
  cleanup()
  open(1)
  await pass(100)
  expect(card()?.textContent).toContain('1 at work')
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

test('a slow first answer comes in while Home opens, not once the person pressed or typed', async () => {
  open(1, 800)
  await pass(500)
  expect(card()).toBeNull()
  await pass(500)
  expect(card()).not.toBeNull()
  cleanup()
  disposeRoomTest()
  open(1, 800)
  await pass(500)
  fireEvent.keyDown(document.body, { key: 'a' })
  await pass(1_000)
  expect(card()).toBeNull()
})

test('back in sight it is as if Home were opened', async () => {
  const view = open(0)
  await pass(100)
  act(() => look('hidden'))
  news(view, 1)
  await pass(SETTLES)
  expect(card()).toBeNull()
  act(() => look('visible'))
  await pass(100)
  expect(card()).not.toBeNull()
})

test('whatever begins and ends, in whatever order: open and in sight, the card is there or not as it was', async () => {
  const one = fc.oneof(fc.nat(3), fc.constantFrom('press', 'wait' as const))
  await fc.assert(
    fc.asyncProperty(fc.nat(2), fc.array(one, { maxLength: 15 }), async (first, acts) => {
      const view = open(first)
      await pass(OPENING_MS + 100)
      expect(card() !== null).toBe(first > 0)
      for (const what of acts) {
        if (what === 'press') fireEvent.pointerDown(document.body)
        else if (what === 'wait') await pass(SETTLES)
        else news(view, what)
        expect(card() !== null).toBe(first > 0)
      }
      await pass(SETTLES)
      expect(card() !== null).toBe(first > 0)
      disposeRoomTest()
    }),
    { numRuns: 30 },
  )
})
