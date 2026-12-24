import type { Job, Message } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { agents, disposeRoomTest, makeJob, renderInRoom } from '../room/room-test-utils.tsx'
import { CallStrip } from './CallStrip.tsx'
import { BoldMessage } from '../room/BoldMessage.tsx'
import { calledBy, currentChat, isCall, openCall } from './direct-model.ts'

// An outside app's job in an agent's own chat (RT.U3-16): apart from what the person writes there.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const source = {
  ...{ app: 'Portal', ref: 'Q-1', title: 'A question', link: null, triggerId: 'trg_1' },
  missing: [],
}
const call = (over: Partial<Job> = {}) =>
  makeJob({ id: 'call', title: 'Q-1 · A question', state: 'working', source, ...over })

test('the person never writes into an app’s job unless they opened it', () => {
  const chat = fc.record({
    id: fc.uuid(),
    state: fc.constantFrom('open', 'working', 'waiting_on_you', 'done', 'closed') as fc.Arbitrary<
      Job['state']
    >,
    source: fc.constantFrom(null, source, { ...source, kind: 'trigger' as const }),
    createdAt: fc.integer({ min: 0, max: 99 }).map((n) => new Date(n * 1000).toISOString()),
  })
  fc.assert(
    fc.property(fc.array(chat, { maxLength: 8 }), fc.nat(), (made, at) => {
      const chats = [
        makeJob({ id: 'own', isDefault: true }),
        ...made.map((one) => makeJob({ ...one, isDefault: false })),
      ]
      const { current, picked } = currentChat(chats, null)
      expect(picked).toBeUndefined()
      expect(isCall(current!)).toBe(false)
      const any = chats[at % chats.length]!
      expect(currentChat(chats, any.id).current).toBe(any)
      const open = openCall(chats)
      if (open) expect(isCall(open) && !['done', 'closed'].includes(open.state)).toBe(true)
    }),
  )
})

test('the app’s words stand under its name, not the person’s, and only those', () => {
  const at = '2026-12-24T10:00:00.000Z'
  const chats = [makeJob({ id: 'own', isDefault: true, createdAt: at }), call({ createdAt: at })]
  const message = (over: Partial<Message>): Message => ({
    ...{ id: 'm', roomId: 'dm', jobId: 'call', author: { kind: 'you' }, to: [], refs: [] },
    ...{ parts: [{ kind: 'text', text: 'A question' }], streaming: false, createdAt: at, ...over },
  })
  expect(calledBy(message({}), chats)).toBe('Portal')
  // What the person adds to that job, and what they write in their own talk, stays theirs.
  expect(calledBy(message({ createdAt: '2026-12-24T10:00:01.000Z' }), chats)).toBeUndefined()
  expect(calledBy(message({ jobId: 'own' }), chats)).toBeUndefined()
  expect(calledBy(message({ author: { kind: 'agent', agentId: 'lead' } }), chats)).toBeUndefined()

  const shown = (from?: string) => (
    <BoldMessage
      {...{ message: message({}), agents, from, versions: [], pinned: false, pinBusy: false }}
      onView={vi.fn()}
      onTogglePin={vi.fn()}
    />
  )
  renderInRoom(shown('Portal'))
  expect(screen.getByRole('article', { name: 'Message from Portal' })).toBeDefined()
  expect(screen.queryByRole('button', { name: /^Edit/ })).toBeNull()
})

test('the call it works on can be opened and stopped, and the ones that wait are listed', async () => {
  const item = {
    id: 'q_1',
    roomId: 'dm',
    title: 'Q-2',
    source,
    createdAt: '2026-12-24T10:00:00.000Z',
  }
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ asOfSeq: 1, items: [item] })))
  const onShow = vi.fn()
  const strip = (shown: string | null) => (
    <CallStrip roomId="dm" chats={[call()]} agents={agents} shown={shown} onShow={onShow} />
  )
  renderInRoom(strip(null))
  const bar = within(screen.getByRole('region', { name: 'Current job' }))
  expect(bar.getByText('Q-1 · A question')).toBeDefined()
  expect(bar.getByRole('button', { name: 'Stop job' })).toBeDefined()
  fireEvent.click(bar.getByRole('button', { name: 'Show' }))
  expect(onShow).toHaveBeenCalledWith('call')
  await waitFor(() => expect(screen.getByRole('region', { name: 'Next up' })).toBeDefined())
})

test('of many calls that wait only the first takes room in the person’s chat, until they ask for the rest', async () => {
  const items = Array.from({ length: 9 }, (_, n) => ({
    ...{ id: `q_${n}`, roomId: 'dm', title: `Q-${n + 2}`, source },
    createdAt: '2026-12-24T10:00:00.000Z',
  }))
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ asOfSeq: 1, items })))
  renderInRoom(
    <CallStrip roomId="dm" chats={[call()]} agents={agents} shown={null} onShow={vi.fn()} />,
  )
  const more = await screen.findByRole('button', { name: '8 more wait' })
  expect(screen.getAllByRole('region', { name: 'Next up' })).toHaveLength(1)
  fireEvent.click(more)
  expect(screen.getAllByRole('region', { name: 'Next up' })).toHaveLength(9)
  fireEvent.click(screen.getByRole('button', { name: 'Show only the first' }))
  expect(screen.getAllByRole('region', { name: 'Next up' })).toHaveLength(1)
})
