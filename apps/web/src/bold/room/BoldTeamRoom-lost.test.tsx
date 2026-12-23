import { act, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { StreamClient, StreamControl } from '../../data/stream.ts'
import { DirectChat } from '../direct/DirectChat.tsx'
import { builder, resetDirectChatTest, stub } from '../direct/DirectChat-test-helpers.tsx'
import { BoldTeamRoom } from './BoldTeamRoom.tsx'
import { setupRoomTest, stubRoom } from './BoldTeamRoom-helpers.tsx'
import { agents, renderInRoom } from './room-test-utils.tsx'

setupRoomTest()
afterEach(resetDirectChatTest)

const chats = {
  'the team room': () => {
    stubRoom()
    return <BoldTeamRoom agents={agents} />
  },
  'a one-to-one chat': () => {
    stub()
    const head = { picker: null, panel: null }
    return <DirectChat agent={builder} agents={agents} head={head} onChatInfo={() => undefined} />
  },
}

// RT.U1-33: it was taken down and built again, so the reader's place, the older pages and an open menu were gone.
for (const [name, chat] of Object.entries(chats))
  test(`${name} stays as it is while it is read again after a lost connection, also when that fails`, async () => {
    const controls = new Set<(control: StreamControl) => void>()
    const stream = {
      subscribe: () => () => undefined,
      onControl(listener: (control: StreamControl) => void) {
        controls.add(listener)
        return () => controls.delete(listener)
      },
    } as unknown as StreamClient
    const { container } = renderInRoom(chat(), ['/b'], stream)
    const box = await screen.findByRole('combobox', { name: /^Message/ })
    const scroller = container.querySelector('#bold-room-stream')
    await waitFor(() => expect(screen.queryByText(/Loading/)).toBeNull())
    const reset = { frame: {}, resync: true, epochChanged: false, first: false } as StreamControl
    const answers = vi.mocked(fetch).getMockImplementation()!
    const isSame = () => {
      expect(box.isConnected).toBe(true)
      expect(container.querySelector('#bold-room-stream')).toBe(scroller)
      expect(screen.queryByText(/Loading|Opening|Couldn’t/)).toBeNull()
    }
    let release: () => void = () => undefined
    for (const fails of [false, true]) {
      const held = new Promise<void>((resolve) => (release = resolve))
      vi.mocked(fetch).mockImplementation(async (...request) => {
        await held
        return fails ? new Response('{}', { status: 503 }) : answers(...request)
      })
      act(() => controls.forEach((listener) => listener(reset)))
      isSame()
      await act(async () => {
        release()
        await new Promise((resolve) => setTimeout(resolve, 50))
      })
      isSame()
    }
  })
