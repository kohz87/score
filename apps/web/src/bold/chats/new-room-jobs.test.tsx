import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import type { StreamEvent } from '@score/contract'
import { useState } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { roomChatMessagesQuery } from '../room/chat-page-queries.ts'
import { disposeRoomTest, jsonResponse, makeJob, renderInRoom } from '../room/room-test-utils.tsx'
import { useJobsOf } from './chat-queries.ts'

// NEW LW-s-27: a room made after the shared read of all jobs has its jobs read on its own, and a failure is no end.
afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})

function Jobs({ ids }: { ids: string[] }) {
  const { jobs, settled } = useJobsOf(ids)
  const told = ids.map((id) => `${id}:${jobs[id]?.map((job) => job.id).join() ?? '?'}`)
  return <p data-testid="jobs">{`${told.join(' ')} ${settled ? 'settled' : 'waiting'}`}</p>
}
function Page() {
  const [ids, setIds] = useState(['a'])
  return (
    <>
      <button onClick={() => setIds(['a', 'b'])}>Make room b</button>
      <Jobs ids={ids} />
    </>
  )
}
const shown = () => screen.getByTestId('jobs').textContent

/** The server with room a, and room b made since. `away`: its answers fail. */
function server() {
  const state = { away: false, all: ['a'], asked: [] as string[] }
  vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
    const { pathname } = new URL(String(input), 'http://x')
    state.asked.push(pathname)
    if (state.away) return jsonResponse({ error: { code: 'boom', message: 'No.' } }, 500)
    const of = (id: string) => makeJob({ id: `first-${id}`, roomId: id })
    if (pathname === '/api/jobs')
      return jsonResponse({ asOfSeq: 1, rooms: state.all, items: state.all.map(of) })
    return jsonResponse({ asOfSeq: 1, items: [of(pathname.split('/')[3]!)] })
  })
  return state
}
const upserted = (seq: number, id: string) =>
  ({
    ...{ seq, ts: '2026-11-03T09:00:00.000Z', type: 'job.upserted' },
    data: makeJob({ id, roomId: 'b', isDefault: false }),
  }) as StreamEvent

async function withNewRoom(away: boolean) {
  const state = server()
  const view = renderInRoom(<Page />)
  await waitFor(() => expect(shown()).toBe('a:first-a settled'))
  state.away = away
  state.asked = []
  fireEvent.click(screen.getByRole('button', { name: 'Make room b' }))
  return { state, view }
}

test('the jobs of a new room are read alone, once, and kept live', async () => {
  const { state, view } = await withNewRoom(false)
  await waitFor(() => expect(shown()).toBe('a:first-a b:first-b settled'))
  act(() => view.emit(upserted(2, 'later')))
  await waitFor(() => expect(shown()).toMatch(/b:.*later/))
  expect(state.asked).toEqual(['/api/rooms/b/jobs'])
})

test('a failed read of a new room is made good when the connection is back, and no job told meanwhile is lost', async () => {
  const { state, view } = await withNewRoom(true)
  await waitFor(() => expect(shown()).toBe('a:first-a b:? settled'))
  act(() => {
    for (let seq = 2; seq < 40; seq += 1) view.emit(upserted(seq, 'later'))
  })
  // Events while the server is away ask for nothing: only the read's own slow retries do.
  expect(state.asked.length).toBeLessThan(4)
  state.away = false
  act(() => view.reconnect())
  await waitFor(() => expect(shown()).toMatch(/b:.*first-b.*settled/), { timeout: 500 })
  expect(shown()).toContain('later')
})

test('a failed read of a new room is tried again by itself', async () => {
  const { state } = await withNewRoom(true)
  await waitFor(() => expect(shown()).toBe('a:first-a b:? settled'))
  state.away = false
  await waitFor(() => expect(shown()).toBe('a:first-a b:first-b settled'), { timeout: 5000 })
})

test('messages asked for before the default job is known still place one without a job there', () => {
  const early = roomChatMessagesQuery('early-room')
  roomChatMessagesQuery('early-room', null, 'default-job')
  const message = {
    ...{ id: 'm', roomId: 'early-room', author: { kind: 'you' }, to: [], refs: [] },
    ...{ parts: [{ kind: 'text', text: 'Hi' }], streaming: false },
    createdAt: '2026-11-03T09:00:00.000Z',
  }
  const event = { seq: 2, ts: message.createdAt, type: 'message.created', data: message }
  const empty = { items: [], nextCursor: null, typing: {} } as unknown as Parameters<
    typeof early.reduce
  >[0]
  expect(early.reduce(empty, event as unknown as StreamEvent).items).toMatchObject([
    { id: 'm', jobId: 'default-job' },
  ])
})
