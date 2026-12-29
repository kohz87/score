import type { GoalGit, GoalGitLook, GoalPlaceResponse, GoalView } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse } from '../room/room-test-utils.tsx'
import { button, madeUpGoal, openChat, workOf } from './goal-test-helpers.tsx'

// Decisions 257 and 258 together: another agent who starts can mean another folder, and all that the card says of Git is of the folder
// that is shown.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const own = (id: string) => ({ path: `/srv/${id}`, owner: id })
const folders = { builder: own('builder'), reviewer: own('reviewer') }
const inRoom = (over: Partial<NonNullable<GoalView['room']>> = {}): GoalView['room'] => ({
  ...{ name: '#website', members: ['builder'], cannot: [], left: null, folders },
  ...over,
})
const place = (git: GoalGit, notes: string[] = []): GoalPlaceResponse => ({
  ...{ notes, leftOut: [], leftOutMore: false, mayHoldKeys: [], git, lowDisk: null },
  stays: { first: [], places: 0, files: 0 },
})
const lookOf = (starts: string): GoalGitLook => ({
  ...{ folder: `/srv/${starts}`, names: ['a.ts'], maybe: [], out: [], outMore: 0 },
  ...{ list: 'new', isSure: true, seen: (starts === 'builder' ? 'a' : 'b').repeat(64) },
})
const set = { state: 'set', files: 1, out: 0, loose: [] }
const both = () => {
  const { agents, orders } = madeUpGoal()
  const reviewer = { ...agents[0]!, agentId: 'reviewer', name: 'reviewer', starts: false }
  return { orders: { ...orders, added: ['reviewer'] }, agents: [...agents, reviewer] }
}
const start = () => button('Start') as HTMLButtonElement
const letStart = (name: string) => {
  fireEvent.click(button(new RegExp(`^${name}`)))
  fireEvent.click(button('Let it start'))
}
const openWindow = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Set up Git here' }))
  return screen.findByRole('dialog', { name: 'Set up Git in this folder?' })
}

test.each([
  ['in a room without a folder', inRoom()],
  ['in a one-to-one chat', undefined],
])(
  '%s another agent who starts means a new look, and each folder keeps what is known of it',
  async (_, room) => {
    const git: Record<string, GoalGit> = { builder: { state: 'none' }, reviewer: { state: 'none' } }
    const asked: string[] = []
    let answer: (() => void) | null = null
    const { sent } = openChat(
      madeUpGoal({ ...both(), room }),
      ({ path }) => (path === '/git' ? jsonResponse(set) : undefined),
      {
        async place(starts) {
          asked.push(starts)
          if (asked.length === 2) await new Promise<void>((done) => (answer = done))
          return place(git[starts]!, [`Of ${starts}.`])
        },
        gitLook: ({ starts }) => jsonResponse(lookOf(starts)),
      },
    )
    expect(await screen.findByText('No Git here yet')).toBeTruthy()
    letStart('reviewer')
    // Until the answer the row keeps its room, and nothing of the other folder can be pressed.
    expect(await screen.findByText('Looking at this folder…')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Set up Git here' })).toBeNull()
    await waitFor(() => expect(answer).not.toBeNull())
    answer!()
    expect(await screen.findByText('No Git here yet')).toBeTruthy()
    expect(asked).toEqual(['builder', 'reviewer'])
    const dialog = await openWindow()
    await within(dialog).findByText('/srv/reviewer')
    git['reviewer'] = { state: 'ready' }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(sent.find(({ path }) => path === '/git')?.body).toMatchObject({ starts: 'reviewer', seen: 'b'.repeat(64) }) // prettier-ignore
    expect(screen.getByText('1 file saved.')).toBeTruthy()
    expect(start().disabled).toBe(false)
    fireEvent.click(button('1 note'))
    expect(screen.getByText('Of reviewer.')).toBeTruthy()
    // The first folder still has none.
    letStart('builder')
    expect(await screen.findByText('No Git here yet')).toBeTruthy()
    expect(start().disabled).toBe(true)
    await waitFor(() => expect(asked.at(-1)).toBe('builder'))
    letStart('reviewer')
    expect(await screen.findByText('1 file saved.')).toBeTruthy()
  },
)

test('whoever starts is taken off: the folder of the next one is looked at', async () => {
  const asked: string[] = []
  openChat(madeUpGoal({ ...both(), room: inRoom() }), undefined, {
    place(starts) {
      asked.push(starts)
      return place(starts === 'builder' ? { state: 'made' } : { state: 'empty' })
    },
  })
  await screen.findByText('Score made this folder.')
  fireEvent.click(button(/^builder/))
  fireEvent.click(button('Take off'))
  expect(await screen.findByText('Nothing is saved in Git here yet')).toBeTruthy()
  expect(screen.getByText('/srv/reviewer')).toBeTruthy()
  expect(asked).toEqual(['builder', 'reviewer'])
  expect(start().disabled).toBe(true)
})

test('in a room with a folder it is the same one whoever starts, so nothing on the card changes', async () => {
  const shared = { path: '/srv/website', owner: null }
  openChat(
    madeUpGoal({ ...both(), room: inRoom({ folders: { builder: shared, reviewer: shared } }) }),
    undefined,
    { place: place({ state: 'none' }) },
  )
  await screen.findByText('No Git here yet')
  letStart('reviewer')
  expect(screen.getByText('No Git here yet')).toBeTruthy()
  expect(button('Set up Git here')).toBeTruthy()
  expect(screen.getByText('the folder of this room')).toBeTruthy()
})

test('the window stays with the folder that it shows when another agent starts meanwhile', async () => {
  const git: Record<string, GoalGit> = { builder: { state: 'none' }, reviewer: { state: 'ready' } }
  const first = madeUpGoal({ ...both(), room: inRoom() })
  const chat = openChat(first, ({ path }) => (path === '/git' ? jsonResponse(set) : undefined), {
    place: (starts) => place(git[starts]!, [`Of ${starts}.`]),
    gitLook: ({ starts }) => jsonResponse(lookOf(starts)),
  })
  const dialog = await openWindow()
  await within(dialog).findByText('/srv/builder')
  // From another window of the person.
  chat.set({ ...first, version: 2, orders: { ...first.orders, starts: 'reviewer', added: ['builder'] } }) // prettier-ignore
  await screen.findByText('This folder has Git')
  expect(within(dialog).getByText('/srv/builder')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(chat.sent.find(({ path }) => path === '/git')?.body).toMatchObject({ starts: 'builder', seen: 'a'.repeat(64) }) // prettier-ignore
  // It isn't said of the folder that is on the card now.
  expect(screen.queryByText('Git is set up')).toBeNull()
})

test('the room got another folder while the window was open: that one is shown, without the choices for the first', async () => {
  const looks: object[] = []
  let folder = '/srv/one'
  const { sent } = openChat(
    madeUpGoal({ room: inRoom() }),
    ({ path }) => {
      if (path !== '/git') return undefined
      if (folder === '/srv/two') return jsonResponse(set)
      folder = '/srv/two'
      return jsonResponse({ state: 'changed', look: { ...lookOf('reviewer'), folder } })
    },
    {
      place: place({ state: 'none' }),
      gitLook({ save, leave }) {
        looks.push({ save, leave })
        const maybe = [{ name: 'a.ts', why: 'key' as const, isOut: leave.length > 0, isLoose: false }] // prettier-ignore
        return jsonResponse({ ...lookOf('builder'), maybe, folder })
      },
    },
  )
  const dialog = await openWindow()
  fireEvent.click(await within(dialog).findByRole('button', { name: /^May hold a password/ }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Leave out: a.ts' }))
  await within(dialog).findByText('left out')
  const press = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  press()
  expect((await within(dialog).findByRole('alert')).textContent).toBe('The goal has another folder now, so nothing was saved. This is that one.') // prettier-ignore
  expect(looks).toEqual([{ save: [], leave: [] }, { save: [], leave: ['a.ts'] }, { save: [], leave: [] }]) // prettier-ignore
  press()
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent.at(-1)!.body).toMatchObject({ save: [], leave: [] })
})

test('nobody on the card: that is the only thing it says, and nothing is asked of a folder', async () => {
  const goal = madeUpGoal()
  const offers = { ...goal.offers, agents: goal.offers.agents.filter(({ agentId }) => agentId !== 'builder') } // prettier-ignore
  const asked = vi.fn(() => place({ state: 'none' }))
  openChat(madeUpGoal({ offers, agents: [], room: inRoom({ members: [] }) }), undefined, {
    place: asked,
  })
  expect(await screen.findByText('Nobody on the card can start it. Add an agent.')).toBeTruthy()
  expect(start().disabled).toBe(true)
  expect(screen.queryByText(/Git|Project folder/)).toBeNull()
  expect(asked).not.toHaveBeenCalled()
})

test('a goal of a room that paused for missing Git: the folder of who starts by its card, and “Go on” after the press', async () => {
  const note = 'This folder has no Git yet.'
  const paused = { reason: 'problem' as const, note, at: '2026-10-24T09:00:00.000Z' }
  const goal = madeUpGoal({ ...both(), state: 'paused', round: 1, paused, room: inRoom() })
  let git: GoalGit = { state: 'none' }
  const asked: string[] = []
  const { sent } = openChat(
    { ...goal, orders: { ...goal.orders, starts: 'reviewer', added: ['builder'] } },
    ({ path }) => {
      if (path !== '/git') return undefined
      git = { state: 'made' }
      return jsonResponse(set)
    },
    {
      place(starts) {
        asked.push(starts)
        return place(git)
      },
      gitLook: ({ starts }) => jsonResponse(lookOf(starts)),
      work: workOf(),
    },
  )
  const goOn = async () => (await screen.findByRole('button', { name: 'Go on' })) as HTMLButtonElement // prettier-ignore
  const dialog = await openWindow()
  expect((await goOn()).disabled).toBe(true)
  await within(dialog).findByText('/srv/reviewer')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Set up Git' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  // The row stays also when Score had made the folder, and the new sentence stands where the old one was.
  expect(screen.getByText('1 file saved.')).toBeTruthy()
  expect(screen.getByText('“Go on” begins the goal.').parentElement!.dataset['was']).toBe(note)
  expect(new Set(asked)).toEqual(new Set(['reviewer']))
  fireEvent.click(await goOn())
  await waitFor(() => expect(sent.at(-1)?.path).toBe('/go-on'))
})
