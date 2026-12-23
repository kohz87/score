import { act, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { expect, test, vi } from 'vitest'
import { jobs, setupRoomMessageStreamTest, stubLiveStream } from './RoomMessageStream-helpers.tsx'
import { RoomMessageStream } from './RoomMessageStream.tsx'
import type { StreamClient } from '../../data/stream.ts'
import { jsonResponse, makeMessage, renderInRoom } from './room-test-utils.tsx'

setupRoomMessageStreamTest()

const nth = (n: number) =>
  makeMessage({
    id: `n${n}`,
    parts: [{ kind: 'text', text: `Message ${n}.` }],
    createdAt: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
  })

function Linked({ to }: { to: string }) {
  const [seek, setSeek] = useState<string | null>(to)
  return (
    <div className="stream">
      <RoomMessageStream
        {...{ roomId: 'room-1', jobs, agents: [], showDeleted: false, seek }}
        onSeeked={() => setSeek(null)}
      />
    </div>
  )
}

// RT.U1-33: what was read on the way to it went as soon as it had been shown, and the reader stood elsewhere.
test('an old message opened by a link stays after it was shown, and hears of its own edits', async () => {
  const live = stubLiveStream()
  const other = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    if (url.pathname !== '/api/rooms/room-1/messages') return other(input, init)
    const end = Number(url.searchParams.get('before') ?? 200)
    const items = Array.from({ length: 50 }, (_, i) => nth(end - 1 - i))
    const nextCursor = end > 50 ? `${end - 50}` : null
    return Promise.resolve(jsonResponse({ asOfSeq: 1, items, nextCursor, jobId: null }))
  })
  const { container } = renderInRoom(
    <Linked to="n70" />,
    ['/b'],
    live.stream as unknown as StreamClient,
  )
  Object.defineProperty(container.querySelector('.stream')!, 'scrollHeight', { get: () => 9_000 })
  await waitFor(() =>
    expect(document.getElementById('message-n70')?.className).toContain('bold-message-hit'),
  )
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)))
  expect(screen.getByText('Message 70.')).toBeDefined()
  const data = { roomId: 'room-1', messageId: 'n70', parts: [{ kind: 'text', text: 'Changed.' }] }
  act(() => live.emit({ seq: 2, type: 'message.updated', data }))
  expect(screen.getByText('Changed.')).toBeDefined()
})
