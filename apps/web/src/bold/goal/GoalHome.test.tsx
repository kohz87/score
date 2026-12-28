import { fireEvent, screen, within } from '@testing-library/react'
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
    copy: { branch: 'goal-tidy', note: null, mergedInto },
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
