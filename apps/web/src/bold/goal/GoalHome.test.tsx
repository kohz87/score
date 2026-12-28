import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { makeAsk } from '../code/ask-test-helpers.tsx'
import { disposeRoomTest, jsonResponse } from '../room/room-test-utils.tsx'
import { GoalNote } from './GoalNote.tsx'
import { atWork, openChat, workOf } from './goal-test-helpers.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const seen = { into: 'main', head: 'a'.repeat(40), tip: 'b'.repeat(40) }
const ended = { outcome: 'met', note: null, at: '2026-10-24T16:27:00.000Z' } as const
const refusal = (message: string) => jsonResponse({ error: { code: 'conflict', message } }, 409)

async function endCard(
  answer: Parameters<typeof openChat>[1],
  merge = jsonResponse(seen),
  mergedInto: string | null = null,
) {
  const work = workOf({
    files: [{ path: 'a.ts', added: 1, removed: 0 }],
    copy: { branch: 'goal-tidy', note: null, mergedInto, startClean: null },
  })
  const { sent } = openChat(atWork({ state: 'ended', ended }), answer, {
    ...{ work, merge, asks: [makeAsk('push')], more: <GoalNote goalId="goal-1" round={null} /> },
  })
  const card = within(await screen.findByRole('region', { name: 'Goal met' }))
  const press = async (name: string) => fireEvent.click(await card.findByRole('button', { name }))
  return { card, press, sent }
}

test('Merge names both branches, asks, and sends what was shown', async () => {
  const { card, press, sent } = await endCard(() => jsonResponse({}))
  await press('Merge…')
  expect(await card.findByText('Merge goal-tidy into main?')).toBeTruthy()
  expect(sent).toEqual([])
  await press('Merge')
  expect(await card.findByText('Merged into main. The branch stays.')).toBeTruthy()
  expect(sent).toEqual([{ path: '/merge', body: seen }])
})
test('a refusal is read as a sentence, before the question and after it', async () => {
  const first = await endCard(undefined, refusal('The project has 2 files that aren’t committed.'))
  await first.press('Merge…')
  expect((await first.card.findByRole('alert')).textContent).toContain('2 files')
  disposeRoomTest()
  const { card, press } = await endCard(() => refusal('Nothing was changed.'))
  await press('Merge…')
  await press('Merge')
  expect((await card.findByRole('alert')).textContent).toBe('Nothing was changed.')
  expect(card.getByRole('button', { name: 'Merge…' })).toBeTruthy()
})
test('Push shows the card of Code and pushes nothing itself; what is merged is said', async () => {
  const { card, press, sent } = await endCard(() => jsonResponse(makeAsk('push'), 201), undefined, 'main') // prettier-ignore
  expect(await card.findByText('Merged into main. The branch stays.')).toBeTruthy()
  expect(card.queryByRole('button', { name: 'Merge…' })).toBeNull()
  await press('Push…')
  expect(await screen.findByText('https://git.example/team/score.git')).toBeTruthy()
  expect(sent.map(({ path }) => path)).toEqual(['/push'])
})

test('Start clean is offered when a commit holds what may not go on, and says what it does', async () => {
  const copy = { branch: 'goal-tidy', note: null, mergedInto: null, startClean: 'offered' } as const
  const paused = { reason: 'asks', note: 'local.json is in its commits.', at: ended.at } as const
  const work = workOf({ copy })
  const answer = vi
    .fn<() => Response>()
    .mockReturnValueOnce(refusal('The agent is still at work in this chat.'))
    .mockReturnValueOnce(jsonResponse({}))
  const { sent } = openChat(atWork({ state: 'paused', paused }), answer, { work })
  const offer = within(await screen.findByRole('group', { name: 'Start clean' }))
  expect(offer.getByText(/^Ends this goal\..*The old copy is kept\.$/)).toBeTruthy()
  fireEvent.click(offer.getByRole('button', { name: 'Start clean' }))
  expect((await offer.findByRole('alert')).textContent).toBe('The agent is still at work in this chat.') // prettier-ignore
  fireEvent.click(offer.getByRole('button', { name: 'Start clean' }))
  await waitFor(() => expect(sent.map(({ path }) => path)).toEqual(['/start-clean', '/start-clean'])) // prettier-ignore
  disposeRoomTest()

  // On the end card it ends nothing, and once done there is nothing more to press.
  for (const [startClean, words] of [
    ['offered', /^The next one in this chat/],
    ['done', /begins in a new copy\. The old one is kept/],
  ] as const) {
    // prettier-ignore
    openChat(atWork({ state: 'ended', ended }), undefined, { work: workOf({ copy: { ...copy, startClean } }), more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
    const card = within(await screen.findByRole('group', { name: 'Start clean' }))
    expect(card.getByText(words)).toBeTruthy()
    expect(card.queryAllByRole('button')).toHaveLength(startClean === 'done' ? 0 : 1)
    disposeRoomTest()
  }
})
test('without such a commit nothing of it is said', async () => {
  const { card } = await endCard(undefined)
  expect(card.queryByText('Start clean')).toBeNull()
})
