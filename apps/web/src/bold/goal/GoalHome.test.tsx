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
    copy: {
      branch: 'goal-tidy',
      note: null,
      mergedInto,
      startClean: null,
      replaced: false,
      ready: [],
    },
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

test('a project without a remote offers no push (LW-t-13)', async () => {
  const work = workOf({
    files: [{ path: 'a.ts', added: 1, removed: 0 }],
    copy: {
      branch: 'goal-tidy',
      note: null,
      mergedInto: null,
      startClean: null,
      replaced: false,
      ready: [],
    },
  })
  const more = <GoalNote goalId="goal-1" round={null} />
  openChat(atWork({ state: 'ended', ended }), undefined, { work, more, remote: false })
  expect(await screen.findByRole('button', { name: 'Merge…' })).toBeTruthy()
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(expect.stringMatching(/goal-1\/remote$/), expect.anything())) // prettier-ignore
  await new Promise((done) => setTimeout(done, 20))
  expect(screen.queryByRole('group', { name: 'Push' })).toBeNull()
})
test('Start clean is offered when a commit holds what may not go on, and says what it does', async () => {
  const copy = {
    branch: 'goal-tidy',
    note: null,
    mergedInto: null,
    startClean: 'offered',
    replaced: false,
    ready: [] as string[],
  } as const
  const paused = { reason: 'problem', note: 'local.json is in its commits.', at: ended.at } as const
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
    ['done', /begins in a new copy\.$/],
  ] as const) {
    // prettier-ignore
    openChat(atWork({ state: 'ended', ended }), undefined, { work: workOf({ copy: { ...copy, startClean } }), more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
    const card = within(await screen.findByRole('group', { name: 'Start clean' }))
    expect(card.getByText(words)).toBeTruthy()
    expect(card.getAllByRole('button').map((one) => one.textContent)).toEqual([startClean === 'done' ? 'Remove' : 'Start clean']) // prettier-ignore
    disposeRoomTest()
  }
})
test('a copy that a later goal replaced says why, and can be removed', async () => {
  const copy = { branch: 'goal-tidy', note: null, mergedInto: null, startClean: 'done', replaced: true, ready: [] as string[] } as const // prettier-ignore
  openChat(atWork({ state: 'ended', ended }), undefined, { work: workOf({ copy }), more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
  const card = within(await screen.findByRole('group', { name: 'Old copy' }))
  expect(card.getByText(/^A later goal in this chat has a new copy/)).toBeTruthy()
  expect(card.getByRole('button', { name: 'Remove the old copy' })).toBeTruthy()
  expect(screen.queryByText('Start clean')).toBeNull()
})
test('Remove names what is lost with the old copy, and sends exactly that', async () => {
  const words = (n: number) => `This copy still has ${n} files that Git ignores.`
  // The last time there is as much as before, and yet it is another: only `seen` tells.
  const lost = vi.fn<() => object>()
  lost
    .mockReturnValueOnce({
      lost: words(2),
      seen: 'one',
      kept: [{ name: 'uploads/', count: 1 }],
      more: { places: 3, files: 1 },
    })
    .mockReturnValueOnce({ lost: words(3), seen: 'two' })
    .mockReturnValueOnce({ lost: null, seen: 'three', goes: ['node_modules'] })
  const changed = () => jsonResponse({ error: { code: 'unmerged_work', message: 'x' } }, 409)
  const copy = {
    branch: 'goal-tidy',
    note: null,
    mergedInto: null,
    startClean: 'done',
    replaced: false,
    ready: [] as string[],
  } as const
  const answer = vi.fn<() => Response>()
  answer
    .mockReturnValueOnce(changed())
    .mockReturnValueOnce(changed())
    .mockReturnValueOnce(jsonResponse({}))
  const { sent } = openChat(atWork({ state: 'ended', ended }), answer, { lost, work: workOf({ copy }), more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
  fireEvent.click(await screen.findByRole('button', { name: 'Remove the old copy' }))
  const box = within(screen.getByRole('dialog', { name: 'Remove the old copy?' }))
  const remove = box.getByRole<HTMLButtonElement>('button', { name: 'Remove' })
  expect(remove.disabled).toBe(true)
  expect(await box.findByText(/2 files that Git ignores/)).toBeTruthy()
  expect(box.getAllByRole('listitem').map((one) => one.textContent)).toEqual(['uploads/1 file', '3 more1 file']) // prettier-ignore
  expect(box.getByText('Score keeps it for 30 days in ~/kept/a, then it goes by itself.')).toBeTruthy() // prettier-ignore
  expect(box.getByRole('button', { name: 'Keep the copy' })).toBeTruthy()
  expect(box.queryByText(/merged/)).toBeNull()
  expect(sent).toEqual([])
  fireEvent.click(remove)
  // It has more by now, so it is asked again.
  expect(await box.findByText(/3 files that Git ignores/)).toBeTruthy()
  expect((await box.findByRole('alert')).textContent).toContain('nothing was removed')
  await waitFor(() => expect(remove.disabled).toBe(false))
  fireEvent.click(remove)
  expect(await box.findByText(/found no work in it that isn’t merged/)).toBeTruthy()
  expect(box.getByText(/for 30 days .* go at once: node_modules\./)).toBeTruthy()
  expect(box.getByRole('button', { name: 'Cancel' })).toBeTruthy()
  await waitFor(() => expect(remove.disabled).toBe(false))
  fireEvent.click(remove)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual(['one', 'two', 'three'].map((seen) => ({ path: '/remove-copy', body: { seen } }))) // prettier-ignore
})
test('a copy that is too large to keep aside can’t be removed, and the dialog says why', async () => {
  const copy = { branch: 'goal-tidy', note: null, mergedInto: null, startClean: 'done', replaced: false, ready: [] as string[] } as const // prettier-ignore
  const stays = 'Beside packages and caches this copy has 3 GB, so it stays.'
  openChat(atWork({ state: 'ended', ended }), () => jsonResponse({}), { lost: () => ({ stays }), work: workOf({ copy }), more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
  fireEvent.click(await screen.findByRole('button', { name: 'Remove the old copy' }))
  const box = within(screen.getByRole('dialog', { name: 'Remove the old copy?' }))
  expect(await box.findByText(stays)).toBeTruthy()
  expect(box.queryByText(/for 30 days/)).toBeNull()
  expect(box.getByRole<HTMLButtonElement>('button', { name: 'Remove' }).disabled).toBe(true)
})
test('the pause for a commit of the agent offers to let the name go, but not for the text itself', async () => {
  const paused = { reason: 'problem', note: 'notes.md is in its commits.', at: ended.at } as const
  const held = [
    { path: 'notes.md', canSave: true },
    { path: 'local.json', canSave: false },
  ]
  const { sent } = openChat(atWork({ state: 'paused', paused }), () => jsonResponse({}), { work: workOf({ held }) }) // prettier-ignore
  fireEvent.click(await screen.findByRole('button', { name: /^It’s another file, save it/ }))
  await waitFor(() => expect(sent).toEqual([{ path: '/save-file', body: { path: 'notes.md' } }]))
  expect(screen.queryByText('local.json')).toBeNull()
})
test('without such a commit nothing of it is said', async () => {
  const { card } = await endCard(undefined)
  expect(card.queryByText('Start clean')).toBeNull()
})
