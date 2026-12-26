import type { Message } from '@score/contract'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { expect, test, vi } from 'vitest'
import type { StreamClient } from '../../data/stream.ts'
import { PAGE_HOLD, PAGE_KEEP, PAGE_TRIM } from '../../routes/chat/page-bound.ts'
import { askPlace } from '../../routes/chat/hold-place.ts'
import { useFollowEnd } from './follow-end.ts'
import { jobs, setupRoomMessageStreamTest, stubLiveStream } from './RoomMessageStream-helpers.tsx'
import { RoomMessageStream } from './RoomMessageStream.tsx'
import { jsonResponse, makeMessage, renderInRoom } from './room-test-utils.tsx'

setupRoomMessageStreamTest()

const nth = (n: number, over: Partial<Message> = {}) =>
  makeMessage({
    id: `n${String(n).padStart(6, '0')}`,
    author: { kind: 'agent', agentId: 'builder' },
    parts: [{ kind: 'text', text: `Message ${n}.` }],
    createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
    ...over,
  })

/** The scroller of the page: it knows whether its reader is to be kept at the end. */
function Scroller({ children }: { children: ReactNode }) {
  const ref = useFollowEnd('room-1', false)
  return (
    <div ref={ref} className="stream" data-testid="scroller">
      {children}
    </div>
  )
}

/** A chat with `count` messages behind a made-up server that pages as the real one does. */
function chat(count: number) {
  const server = Array.from({ length: count }, (_, n) => nth(n))
  const live = stubLiveStream()
  const other = vi.mocked(fetch).getMockImplementation()!
  const read: (string | null)[] = []
  vi.mocked(fetch).mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    if (url.pathname !== '/api/rooms/room-1/messages') return other(input, init)
    const before = url.searchParams.get('before')
    read.push(before)
    const end = before === null ? server.length : server.findIndex((m) => `id:${m.id}` === before)
    const items = server.slice(Math.max(0, end - 50), end).reverse()
    const nextCursor = end > 50 ? `id:${items.at(-1)!.id}` : null
    return Promise.resolve(jsonResponse({ asOfSeq: server.length, items, nextCursor, jobId: null }))
  })
  const view = renderInRoom(
    <Scroller>
      <RoomMessageStream
        {...{ roomId: 'room-1', jobs, agents: [], showDeleted: false, seek: null }}
        onSeeked={() => undefined}
      />
    </Scroller>,
    ['/b?room=room-1'],
    live.stream as unknown as StreamClient,
  )
  const scroller = screen.getByTestId('scroller')
  const size = { scrollHeight: 0, clientHeight: 0 }
  for (const key of ['scrollHeight', 'clientHeight'] as const)
    Object.defineProperty(scroller, key, { get: () => size[key] })
  const shown = () =>
    [...scroller.querySelectorAll('[id^="message-n"]')].map((one) => Number(one.id.slice(9)))
  return {
    ...{ view, scroller, shown, read, server },
    async arrive(many: number, over: Partial<Message> = {}) {
      await act(async () => {
        for (let i = 0; i < many; i++) {
          server.push(nth(server.length, over))
          live.emit({ seq: server.length, type: 'message.created', data: server.at(-1) })
        }
        await Promise.resolve()
      })
    },
    scrollTo(top: number) {
      Object.assign(size, { scrollHeight: 10_000, clientHeight: 500 })
      scroller.scrollTop = top
      fireEvent.scroll(scroller)
    },
  }
}

test('NT-7: at its end an open chat gives the oldest back, and scrolling up reads them again', async () => {
  const { arrive, shown, scrollTo, read } = chat(50)
  await waitFor(() => expect(shown()).toHaveLength(50))
  await arrive(PAGE_TRIM)
  await waitFor(() => expect(shown()).toHaveLength(PAGE_KEEP))
  expect(shown()[0]).toBe(150)
  expect(shown().at(-1)).toBe(249)
  expect(read).toEqual([null])
  scrollTo(100)
  await waitFor(() => expect(shown()).toHaveLength(PAGE_KEEP + 50))
  expect(shown()[0]).toBe(100)
  expect(new Set(shown()).size).toBe(PAGE_KEEP + 50)
})

test('NT-7: scrolled up, nothing leaves; a full page stops growing until the reader goes to the end', async () => {
  const { arrive, shown, scrollTo, server } = chat(50)
  await waitFor(() => expect(shown()).toHaveLength(50))
  scrollTo(4_000)
  await arrive(PAGE_HOLD + 100)
  expect(shown()[0]).toBe(0)
  expect(shown()).toHaveLength(PAGE_HOLD)
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(shown()).toHaveLength(PAGE_HOLD)
  expect(screen.getByRole('button', { name: 'Show newer messages' })).toBeDefined()
  scrollTo(9_500)
  await waitFor(() => expect(shown().at(-1)).toBe(server.length - 1))
  expect(shown()).toHaveLength(50)
  expect(screen.queryByRole('button', { name: 'Show newer messages' })).toBeNull()
})

test('NT-7: the button shows the newest ones too, and text being edited keeps every message', async () => {
  const { arrive, shown, scrollTo, scroller, server } = chat(50)
  await waitFor(() => expect(shown()).toHaveLength(50))
  const box = scroller.appendChild(document.createElement('div'))
  box.className = 'bold-edit'
  await arrive(PAGE_HOLD)
  await new Promise((resolve) => setTimeout(resolve, 80))
  expect(shown()).toHaveLength(PAGE_HOLD)
  box.remove()
  scrollTo(4_000)
  fireEvent.click(screen.getByRole('button', { name: 'Show newer messages' }))
  await waitFor(() => expect(shown().at(-1)).toBe(server.length - 1))
  expect(vi.mocked(fetch)).toHaveBeenCalled()
})

/** Folded from further up: the end is 47 px below, and nobody went there. */
function fold(scroller: HTMLElement) {
  scroller.scrollTop = 9_453
  askPlace(scroller, scroller)
}
const settled = () => act(() => new Promise((resolve) => setTimeout(resolve, 80)))

test('a fold that ends near the end lets nothing go and moves nobody; going there by hand shows the newest', async () => {
  const { arrive, shown, scrollTo, scroller, server } = chat(50)
  await waitFor(() => expect(shown()).toHaveLength(50))
  scrollTo(4_000)
  await arrive(PAGE_HOLD + 100)
  fold(scroller)
  await settled()
  expect(scroller.scrollTop).toBe(9_453)
  expect(shown()).toHaveLength(PAGE_HOLD)
  expect(shown()[0]).toBe(0)
  // One scroll of their own, not quite to the end.
  scrollTo(9_470)
  await waitFor(() => expect(shown().at(-1)).toBe(server.length - 1))
  expect(shown()).toHaveLength(50)
})

test('after a fold near the end the older messages on the screen stay, too many or not', async () => {
  const { arrive, shown, scrollTo, scroller } = chat(50)
  await waitFor(() => expect(shown()).toHaveLength(50))
  scrollTo(4_000)
  await arrive(PAGE_TRIM)
  fold(scroller)
  await settled()
  expect(shown()).toHaveLength(PAGE_TRIM + 50)
  scrollTo(9_470)
  await waitFor(() => expect(shown()).toHaveLength(PAGE_KEEP))
})
