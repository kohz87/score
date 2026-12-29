import type { GoalView } from '@score/contract'
import { screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { requestPlace } from '../room/press-guard.ts'
import { disposeRoomTest, jsonResponse } from '../room/room-test-utils.tsx'
import { GoalNote } from './GoalNote.tsx'
import { atWork, button, madeUpGoal, openChat, workOf } from './goal-test-helpers.tsx'

// NEW LW-s12 for the cards of a goal: an answered request goes, the card comes up under the pointer, and the second press of a double
// click must not start a goal, let it go on or give it to another agent.

let now = 100_000
/** Where the buttons of the goal's card are. */
let top = 0
beforeEach(() => {
  now += 10_000
  top = 200
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, this.closest('article') ? 0 : top, 80, 40)
  })
})
afterEach(() => {
  disposeRoomTest()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const drawn = () => new Promise((done) => setTimeout(done))
const paused = { reason: 'you' as const, note: null, at: '2026-10-24T09:00:00.000Z' }
const room: GoalView['room'] = {
  ...{ name: '#website', members: [], cannot: [], folders: {} },
  left: { agentId: 'builder', name: 'builder', from: 'room' },
}
const reviewer = { ...madeUpGoal().agents[0]!, agentId: 'reviewer', name: 'reviewer' }

test.each([
  ['Start', madeUpGoal(), '/start'],
  ['Go on', madeUpGoal({ state: 'paused', round: 2, paused }), '/go-on'],
  ['Let reviewer go on', madeUpGoal({ state: 'paused', round: 2, paused, room, agents: [reviewer] }), '/take-over'], // prettier-ignore
])(
  '“%s” takes no press right after another request stood there, and then it does',
  async (name, goal, path) => {
    const { sent } = openChat(goal)
    const asked = document.body.appendChild(document.createElement('article'))
    const allow = asked.appendChild(document.createElement('button'))
    const leave = requestPlace('approval:one')(asked)!
    const acts = (await screen.findByRole('button', { name })).closest('.goal-acts')!
    await drawn()
    expect(acts.hasAttribute('data-settling')).toBe(false)
    allow.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
    leave()
    asked.remove()
    top = 0
    await drawn()
    now += 100
    expect(acts.hasAttribute('data-settling')).toBe(true)
    button(name).click()
    await drawn()
    expect(sent).toEqual([])
    now += 1000
    button(name).click()
    await waitFor(() => expect(sent.at(-1)?.path).toBe(path))
  },
)

const copy = { branch: 'goal-tidy', note: null, mergedInto: null, startClean: 'offered' as const, replaced: false, ready: [] } // prettier-ignore
const problem = { reason: 'problem' as const, note: 'It is in a commit.', at: paused.at }
const ended = { outcome: 'met', note: null, at: paused.at } as const
const files = [{ path: 'a.ts', added: 1, removed: 0 }]
const named = [{ path: 'notes.md', canSave: true }]
const more = <GoalNote goalId="goal-1" round={null} />

// docs/bugs/v2.md: these took the second press of a double click on a request above them.
test.each([
  ['Start clean', '/start-clean', 'paused'],
  ['It’s another file, save it: notes.md', '/save-file', 'paused'],
  ['Start clean', '/start-clean', 'ended'],
  ['It’s another file, save it: notes.md', '/save-file', 'ended'],
  ['Push…', '/push', 'ended'],
  ['Stop', '/stop', 'running'],
] as const)('“%s” (%s, %s) keeps the same rule', async (name, path, state) => {
  const isOver = state === 'ended'
  const goal = isOver
    ? atWork({ state, ended })
    : atWork(state === 'paused' ? { state, paused: problem } : {})
  const work = workOf({ copy, files, held: named })
  const { sent } = openChat(goal, () => jsonResponse({}), { work, ...(isOver && { more }) })
  const asked = document.body.appendChild(document.createElement('article'))
  asked.appendChild(document.createElement('button'))
  const leave = requestPlace('approval:one')(asked)!
  const its = await screen.findByRole('button', { name })
  await drawn()
  asked.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))
  leave()
  asked.remove()
  top = 0
  await drawn()
  now += 100
  its.click()
  await drawn()
  expect(sent).toEqual([])
  expect(its.closest('[data-settling]')).toBeTruthy()
  now += 1000
  button(name).click()
  await waitFor(() => expect(sent.at(-1)?.path).toBe(path))
})

test('“Merge” comes where “Merge…” was: a double click merges nothing', async () => {
  top = 0
  const work = workOf({ copy: { ...copy, startClean: null }, files })
  const { sent } = openChat(atWork({ state: 'ended', ended }), () => jsonResponse({}), { work, more, merge: jsonResponse({ into: 'main', head: 'a'.repeat(40), tip: 'b'.repeat(40) }) }) // prettier-ignore
  const look = await screen.findByRole('button', { name: 'Merge…' })
  await drawn()
  look.click()
  const merge = await screen.findByRole('button', { name: 'Merge' })
  await drawn()
  now += 100
  merge.click()
  await drawn()
  expect(sent).toEqual([])
  now += 1000
  button('Merge').click()
  await waitFor(() => expect(sent.at(-1)?.path).toBe('/merge'))
})

test('“Change the goal” opens its card in the same place: a double click ends nothing there', async () => {
  top = 0
  const { sent } = openChat(madeUpGoal({ state: 'paused', round: 2, paused }))
  const change = await screen.findByRole('button', { name: 'Change the goal' })
  await drawn()
  change.click()
  const end = await screen.findByRole('button', { name: 'Close' })
  await drawn()
  now += 100
  expect(end.closest('.goal-acts')!.hasAttribute('data-settling')).toBe(true)
  button('End the goal').click()
  await drawn()
  expect(sent).toEqual([])
})
