import type { GoalWork } from '@score/contract'
import { fireEvent, screen, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { GoalNote } from './GoalNote.tsx'
import { atWork, openChat, workOf } from './goal-test-helpers.tsx'

// Decision 256: the end card has what the person asked for, not only that it is done.

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const AT = '2026-10-24T16:27:00.000Z'
const HAIKU = 'Agents hum at night  \none hand drew the staff they share  \nmorning reads the score\n\n**Verdict:** approved.' // prettier-ignore
const chat = { roomId: 'goal-room', jobId: 'its-chat' }

async function card(outcome: 'met' | 'not_met', name: string, work: Partial<GoalWork>) {
  const ended = { outcome, note: 'Wrote the haiku.', at: AT }
  openChat(atWork({ state: 'ended', ended, lines: [], round: 2 }), undefined, {
    ...{ work: workOf(work), more: <GoalNote goalId="goal-1" round={null} /> },
  })
  return within(await screen.findByRole('region', { name }))
}

test('the answer itself stands on the card, as text and not as a report, with the way to all of it (LW-t-18)', async () => {
  const end = await card('met', 'Done', { chat, answer: { text: HAIKU, round: 2 } })
  expect(end.getByText(/one hand drew the staff they share/)).toBeTruthy()
  expect(end.getByText('Verdict:').tagName).toBe('STRONG')
  // What the round's line says already isn't said twice.
  expect(end.queryByText('Wrote the haiku.')).toBeNull()
  expect(end.queryByRole('button', { name: 'Show all' })).toBeNull()
  const link = end.getByRole('link', { name: 'Read the whole work' })
  const to = new URL(link.getAttribute('href')!, 'http://score')
  expect(Object.fromEntries(to.searchParams)).toEqual({ room: 'goal-room', message: 'goal:goal-1' })
})

test('a picture in it is looked for where that message was written (decision 273)', async () => {
  const answer = { text: '![The page](out/a.png)', round: 1, agentId: 'atlas', messageId: 'm7' }
  const end = await card('met', 'Done', { chat, answer })
  expect(end.getByRole('img', { name: 'The page' }).getAttribute('src')).toBe(
    '/api/agents/atlas/workspace/picture?path=out%2Fa.png&folder=of%3Am7',
  )
})

test('one that isn’t met says why, and from which round the answer is', async () => {
  const end = await card('not_met', 'Ended', { answer: { text: HAIKU, round: 1 } })
  expect(end.getByText('Wrote the haiku.')).toBeTruthy()
  expect(end.getByRole('heading', { name: 'Last answer, in round 1' })).toBeTruthy()
})

test('without an answer the note stays, and the way to what was written', async () => {
  const end = await card('met', 'Done', { chat })
  expect(end.getByText('Wrote the haiku.')).toBeTruthy()
  expect(end.getByRole('link', { name: 'Read the whole work' })).toBeTruthy()
})

test('a long answer is folded and opens', async () => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40 * 21)
  const end = await card('met', 'Done', { answer: { text: HAIKU, round: 2 } })
  const all = end.getByRole('button', { name: 'Show all' })
  expect(all.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(all)
  fireEvent.click(end.getByRole('button', { name: 'Show less' }))
  expect(end.getByRole('button', { name: 'Show all' })).toBeTruthy()
})

test('the card waits for its answer, so that it doesn’t grow by itself', async () => {
  const ended = { outcome: 'met', note: 'Wrote it.', at: AT } as const
  const before = { ...workOf(), answer: undefined }
  openChat(atWork({ state: 'ended', ended, lines: [] }), undefined, {
    ...{ work: before, more: <GoalNote goalId="goal-1" round={null} /> },
  })
  expect(await screen.findByText('Opening the goal…')).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.queryByRole('region', { name: 'Done' })).toBeNull()
})
