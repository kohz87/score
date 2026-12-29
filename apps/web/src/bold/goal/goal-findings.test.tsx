import type { GoalFinding } from '@score/contract'
import { fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { findingState, foundWords } from './goal-findings-model.ts'
import { atWork, openChat, workOf } from './goal-test-helpers.tsx'
import { GoalNote } from './GoalNote.tsx'
import { GoalPanel } from './GoalPanel.tsx'

// Decision 251: what agents found in the app of a goal, in the round and beside the chat.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const AT = '2026-10-24T09:00:00.000Z'
const found = (n: number, over: Partial<GoalFinding> = {}): GoalFinding => ({
  ...{ n, round: 1, by: 'reviewer', title: `Thing ${n}`, severity: 'high', steps: 'Open it.' },
  ...{ shouldBe: 'Whole.', page: '/orders', width: 390, height: 844, state: 'open', seen: null },
  ...{ picture: `/api/media/before-${n}`, createdAt: AT },
  ...over,
})
const seen = { picture: '/api/media/after', round: 2, by: 'reviewer' }
const round = (n: number) => ({
  round: n,
  words: `Did ${n}`,
  files: 1,
  startedAt: AT,
  endedAt: AT,
  notSaved: [],
})

test('a round lists what was found in it; a line opens to its pictures, before and after', async () => {
  const findings = [found(1, { state: 'fixed', seen }), found(2, { round: 2 })]
  const work = workOf({ rounds: [round(1), round(2)], findings })
  openChat(atWork(), undefined, { work, more: <GoalNote goalId="goal-1" round={2} /> })
  fireEvent.click(await screen.findByRole('button', { name: /Rounds 1 to 2/ }))
  const [first, second] = screen.getAllByRole('button', { name: /Thing/ })
  expect(first?.textContent).toBe('HighThing 1Repaired')
  expect(second?.textContent).toBe('HighThing 2To be repaired')
  // The arrow stays with the last words, so it never stands on a line alone (LW-t-12).
  expect(first?.lastElementChild?.textContent).toBe('Repaired')
  expect(first?.lastElementChild?.querySelector('.goal-chevron')).toBeTruthy()
  fireEvent.click(first!)
  const pictures = screen.getAllByRole('img', { name: /as the agent saw it/ })
  expect(pictures.map((one) => one.getAttribute('src'))).toEqual(['/api/media/before-1', '/api/media/after']) // prettier-ignore
  expect(screen.getByText('/orders, 390 px wide')).toBeTruthy()
})

test('the panel says how many are repaired and whether the app runs', async () => {
  const work = workOf({ findings: [found(1, { state: 'changed' })], app: 'running' })
  openChat(atWork(), undefined, { work, more: <GoalPanel roomId="room" jobId="job" /> })
  expect(await screen.findByText('1 found, 0 repaired')).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Run by Score' }).textContent).toContain('Running')
})

test('only a second look makes it repaired', () => {
  expect(findingState({ state: 'changed' }, true)).toBe('Changed, not seen again yet')
  expect(findingState({ state: 'open' }, true)).toBe('Still open')
  expect(foundWords([{ state: 'fixed' }, { state: 'changed' }])).toBe('2 found, 1 repaired')
})
