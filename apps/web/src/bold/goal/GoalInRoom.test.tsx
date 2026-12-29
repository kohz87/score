import type { GoalView, Room } from '@score/contract'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DeleteRoomDialog } from '../../routes/chat/DeleteRoomDialog.tsx'
import { agents, disposeRoomTest, jsonResponse, makeMessage, mockFetch, renderInRoom, room as team } from '../room/room-test-utils.tsx' // prettier-ignore
import { atWork, button, madeUpGoal, openChat, workOf } from './goal-test-helpers.tsx'
import { listOf, offTheCard } from './goal-form-model.ts'
import { turnsWords } from './goal-words.ts'
import { RoomAgents } from './RoomGoalPanel.tsx'
import { useRoomGoal } from './use-room-goal.tsx'

// Decision 257: a goal of a room's chat.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const members = ['lead', 'builder']
const inRoom = (over: Partial<NonNullable<GoalView['room']>> = {}): Pick<GoalView, 'room'> => ({
  room: {
    ...{ name: '#website', members, cannot: ['lead'], left: null },
    folders: {
      builder: { path: '/srv/website', owner: null },
      reviewer: { path: '/srv/reviewer', owner: 'reviewer' },
    },
    ...over,
  },
})
const guest = { agentId: 'reviewer', name: 'reviewer', starts: false, named: false, screen: null }
const withGuest = [...madeUpGoal().agents, guest]

test('somebody from outside comes in by name, and the card says that it is for this goal only', async () => {
  const { sent } = openChat(madeUpGoal(inRoom()))
  const group = await screen.findByRole('group', { name: 'Agents' })
  expect(screen.getByText('/srv/website').parentElement!.textContent).toContain('the folder of this room') // prettier-ignore
  expect(screen.getByText(/lead can’t work on a goal/)).toBeTruthy()
  expect(screen.getByText('rounds, at most 20 turns with 1 agent')).toBeTruthy()
  fireEvent.click(button('Add an agent'))
  const name = screen.getByRole('textbox', { name: 'Name of the agent' })
  fireEvent.change(name, { target: { value: '@zed' } })
  expect(screen.getByText('No coding agent with this name.')).toBeTruthy()
  fireEvent.change(name, { target: { value: '@rev' } })
  fireEvent.keyDown(name, { key: 'Enter' })
  const chip = within(group).getByRole('button', { name: /^reviewer/ })
  expect(chip.textContent).toContain('for this goal only')
  expect(screen.getByText('rounds, at most 40 turns with 2 agents')).toBeTruthy()
  await waitFor(() => expect(sent.at(-1)?.body.orders?.added).toEqual(['reviewer']))
  // The folder is that of who starts.
  fireEvent.click(chip)
  fireEvent.click(button('Let it start'))
  expect(screen.getByText('/srv/reviewer').parentElement!.textContent).toContain('reviewer’s own folder, this room has none') // prettier-ignore
})

test('everybody but the last one may be taken off, also who is named in the text or starts', () => {
  const { offers, orders } = madeUpGoal()
  const all = { ...orders, text: 'Tidy it, @reviewer.', added: [] }
  const without = offTheCard(all, 'reviewer', offers)
  expect(without.text).toBe('Tidy it, reviewer.')
  expect(listOf(without, offers).map(({ agentId }) => agentId)).toEqual(['builder'])
  const next = offTheCard({ ...orders, added: ['reviewer'] }, 'builder', offers)
  expect(next).toMatchObject({ starts: 'reviewer', added: [] })
})

test('all have left before Start: the card says so, and whoever is added starts (NEW GR-7)', async () => {
  const { offers, orders } = madeUpGoal()
  const others = { ...offers, agents: offers.agents.filter(({ agentId }) => agentId !== 'builder') }
  const { sent } = openChat(
    madeUpGoal({ ...inRoom({ members: ['lead'] }), offers: others, agents: [] }),
  )
  const group = await screen.findByRole('group', { name: 'Agents' })
  expect(group.textContent).toContain('Nobody on the card can start it. Add an agent.')
  expect(within(group).queryByRole('button', { name: /^builder/ })).toBeNull()
  expect(orders.starts).toBe('builder')
  fireEvent.click(button('Add an agent'))
  fireEvent.click(within(group).getByRole('button', { name: /^reviewer/ }))
  expect(group.textContent).not.toContain('Nobody on the card')
  await waitFor(() => expect(sent.at(-1)?.body.orders).toMatchObject({ starts: 'reviewer', added: ['reviewer'] })) // prettier-ignore
})

test('a change of a goal at work counts the turns that are still to come', () => {
  expect(turnsWords(10, 2)).toBe('rounds, at most 40 turns with 2 agents')
  expect(turnsWords(10, 1, 4)).toBe('rounds, at most 12 more turns after round 4 with 1 agent')
  expect(turnsWords(4, 1, 4)).toBe('rounds')
})

test('who has left counts no turns on the card (NEW GR-11)', () => {
  const { offers, orders } = madeUpGoal()
  const left = { agentId: 'builder', name: 'builder', from: 'room' as const }
  const { room } = inRoom({ left })
  const others = { ...offers, agents: offers.agents.filter(({ agentId }) => agentId !== 'builder') }
  const list = listOf({ ...orders, added: ['reviewer'] }, others, room)
  expect(list.map(({ agentId }) => agentId)).toEqual(['reviewer'])
})

/** A device with a screen of this size, held any way, whose window is `width` wide; `touch`: the finger is the main pointer. */
const device = (screen: [number, number], width: number, touch: boolean) => {
  vi.stubGlobal('screen', { width: screen[0], height: screen[1] })
  window((query) => (query.includes('coarse') ? touch : query.includes('600px') && width < 600))
}
const window = (matches: (query: string) => boolean) =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...{ matches: matches(query), media: query },
    ...{ addEventListener: () => undefined, removeEventListener: () => undefined },
  }))
test.each([
  ['a room', inRoom()],
  ['a direct chat', {}],
])(
  'only a real phone has no Start, whatever its window is (NEW GR-10, GR-13): %s',
  async (_, where) => {
    const has = [
      ['a narrow window on a computer', device.bind(null, [1920, 1080], 480, false)],
      ['a small screen without touch', device.bind(null, [1024, 580], 1024, false)],
      ['a tablet in split screen', device.bind(null, [820, 1180], 500, true)],
      ['a tablet', device.bind(null, [1180, 820], 1180, true)],
    ] as const
    for (const [what, held] of has) {
      held()
      openChat(madeUpGoal(where))
      expect(await screen.findByRole('button', { name: 'Start' }), what).toBeTruthy()
      disposeRoomTest()
    }
    for (const held of [
      [390, 844],
      [844, 390],
    ] as [number, number][]) {
      device(held, held[0], true)
      openChat(madeUpGoal(where))
      expect(await screen.findByText('Start it on a computer. The card waits here.')).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
      disposeRoomTest()
    }
  },
)

test('when the one who has it left, it goes on only with who the person chooses', async () => {
  const left = { agentId: 'builder', name: 'builder', from: 'room' as const }
  const paused = { reason: 'problem' as const, note: 'x', at: '2026-10-24T09:00:00.000Z' }
  const stopped = atWork({ ...inRoom({ left, members: ['lead'] }), state: 'paused', paused, agents: [guest] }) // prettier-ignore
  const { sent } = openChat(stopped, () => atWork({ ...inRoom(), agents: [guest] }))
  const box = await screen.findByRole('region', {
    name: 'builder left the room, so the goal paused',
  })
  expect(box.textContent).toContain('It had the goal first. Who takes over?')
  expect(within(box).queryByRole('button', { name: 'Go on' })).toBeNull()
  // Who has left is no guest.
  expect(within(box).getByText(/Puts the parts together/).textContent).not.toContain('this goal only') // prettier-ignore
  expect(within(box).getByText(/Goes through the app/).textContent).toContain('for this goal only')
  expect(sent).toEqual([])
  fireEvent.click(within(box).getByRole('button', { name: 'Let reviewer go on' }))
  await waitFor(() => expect(sent).toEqual([{ path: '/take-over', body: { agentId: 'reviewer' } }]))
  expect(await screen.findByRole('region', { name: 'Goal at work' })).toBeTruthy()
})

const website: Room = { ...team, id: 'website', name: '#website', members }
/** The chat that is written in, beside a goal of the chat "one". */
function openRoom(
  jobId: string,
  goal = atWork({ ...inRoom(), roomId: website.id, jobId: 'one', agents: withGuest }),
) {
  // prettier-ignore
  const work = workOf({ unread: 1, unreadIds: ['message-1'] })
  const { id, paused, state } = goal
  const one = { id, roomId: website.id, jobId: 'one', agentId: 'builder', name: 'builder', text: 'Tidy', state, paused } // prettier-ignore
  vi.stubGlobal(
    'fetch',
    mockFetch(
      (url) =>
      url.endsWith('/goals/started')
        ? jsonResponse({ asOfSeq: 1, goals: [one] })
        : url.endsWith('/work')
          ? jsonResponse({ asOfSeq: 1, work })
          : url.startsWith('/api/goals')
            ? jsonResponse({ asOfSeq: 1, goal, last: id })
            : jsonResponse({ asOfSeq: 1, items: [], rooms: [], directs: [], projects: [], nextCursor: null }), // prettier-ignore
    ),
  )
  const onShow = vi.fn<(messageId: string) => void>()
  let now: ReturnType<typeof useRoomGoal>
  function Here() {
    now = useRoomGoal({ ...{ room: website, agents: coding, jobId, onShow }, commands: { items: [], run: () => Promise.resolve(false) } as never }) // prettier-ignore
    return (
      <>
        {now.extras(makeMessage())?.below}
        {now.strip}
        {now.box?.placeholder}
      </>
    )
  }
  const coding = agents.map((agent) => ({ ...agent, engine: 'claude-code' as const }))
  const inChat = { jobId, agents: coding, members: coding.filter(({ id }) => members.includes(id)) }
  renderInRoom(
    <>
      <Here />
      <RoomAgents room={website} {...inChat} onNavigate={() => undefined} />
    </>,
  )
  return { onShow, goal: () => now! }
}

test('a second /goal in the chat stays in the box and says that one is at work', async () => {
  const { onShow, goal } = openRoom('one')
  expect(await screen.findByText('builder reads this next')).toBeTruthy()
  expect(screen.getByText('Write to the goal. It is read when the step ends.')).toBeTruthy()
  expect(goal().commands.holdBack?.('Use green')).toBe(false)
  act(() => expect(goal().commands.holdBack?.('/goal Another')).toBe(true))
  const second = screen.getByRole('region', { name: 'A goal is already at work in this chat' })
  expect(second.textContent).toContain('Round 4 of 10. Another chat in this room can have its own goal.') // prettier-ignore
  fireEvent.click(within(second).getByRole('button', { name: 'Show this goal' }))
  expect(onShow).toHaveBeenCalledWith('message-1')
  expect(screen.queryByRole('region', { name: /already at work/ })).toBeNull()
})

test('another chat of the room is free, and still shows the goal so that it can be stopped', async () => {
  const { goal } = openRoom('two')
  expect(await screen.findByRole('region', { name: 'Goal at work' })).toBeTruthy()
  expect(goal().box).toBeNull()
  expect(goal().commands.holdBack?.('/goal Another')).toBe(false)
  expect(screen.queryByText('builder reads this next')).toBeNull()
})

test('beside the room stands what each agent does for the goal, and who is there for it only', async () => {
  openRoom('one')
  const list = await screen.findByRole('region', { name: 'Agents in this chat' })
  await waitFor(() => expect(list.textContent).toContain('works on the goal'))
  const lines = within(list)
    .getAllByRole('listitem')
    .map(({ textContent }) => textContent)
  expect(lines).toEqual(
    ['leadfree', 'builderworks on the goal', 'reviewerfor this goal only'].map(
      (words) => words + 'Watch',
    ),
  )
})

test('a room with a goal can’t be deleted: the dialog says so and leads to it', async () => {
  const plan = { name: '#website', messages: 2, files: 0, runs: 0, briefs: 0 }
  const goal = { jobId: 'one', messageId: 'message-1' }
  vi.stubGlobal(
    'fetch',
    mockFetch(() => jsonResponse({ ...plan, blocked: 'goal', goal })),
  )
  const onClose = vi.fn<() => void>()
  renderInRoom(<DeleteRoomDialog room={website} onClose={onClose} onDeleted={() => undefined} />)
  await screen.findByText('A goal is at work in this room. End it first, then delete the room.')
  expect(button('Delete room')).toHaveProperty('disabled', true)
  const link = screen.getByRole('link', { name: 'Show the goal' })
  expect(link.getAttribute('href')).toMatch(/room=website&.*message=message-1/)
  fireEvent.click(link)
  expect(onClose).toHaveBeenCalled()
})
