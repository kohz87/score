import type { Approval, GoalPauseReason } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { countWords, partsWaiting, PAUSED, PAUSED_THEN } from './goal-words.ts'
import { atWork, openChat, workOf } from './goal-test-helpers.tsx'

// What a goal says while it waits for the person (decision 255).

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const AT = '2026-10-24T09:00:00.000Z'
const now = { kind: 'agent', agentId: 'builder', name: 'builder', runId: 'run-1' } as const
const working = workOf({ now, chat: { roomId: 'goal-room', jobId: 'its-chat' } })
const work = workOf({ ...working, now: { ...now, waits: true } })
const approval = (over: Partial<Approval> = {}): Approval => ({
  ...{ id: 'ask-1', origin: 'score-run', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', title: 'May I?', command: 'npm test' },
  ...{ cwd: '~/app', description: '', choices: ['once', 'deny'], createdAt: AT, expiresAt: null },
  ...{ decision: null, delivery: 'none', blocking: null },
  refs: [
    { kind: 'run', runId: 'run-1' },
    { kind: 'room', roomId: 'goal-room' },
  ],
  ...over,
})
const strip = () => screen.findByRole('region', { name: 'Goal at work' })
const card = () => screen.findByRole('region', { name: 'Goal' })

test('strip and card say that the agent waits for a yes, and lead to it (LW-t-8)', async () => {
  openChat(atWork({ changed: true }), undefined, { work, approvals: [approval()] })
  for (const place of [await strip(), await card()]) {
    const way = await within(place).findByRole('link', { name: 'builder waits for your yes' })
    expect(way.getAttribute('href')).toBe('/b?room=goal-room')
  }
  expect((await card()).textContent).not.toContain('At work')
  expect((await strip()).textContent).not.toContain('Your change holds')
})

test('who waits for a yes isn’t counted as working, in the strip and in its details (LW-t-17)', async () => {
  openChat(atWork(), undefined, { work, approvals: [approval()] })
  const root = await strip()
  // The builder, once, though three sub-agents of its own stand still with it; and the reviewer, who waits for the builder.
  await waitFor(() => expect(root.textContent).toContain('2 wait'))
  expect(root.textContent).not.toContain('working')
  fireEvent.click(within(root).getByRole('button', { name: /Round 4/ }))
  const tree = screen.getByRole('region', { name: 'Who does what' })
  expect(tree.textContent).toContain('waits for your yes')
  expect(tree.textContent).toContain('waits for builder')
  expect(tree.textContent).not.toMatch(/works/)
  expect(tree.querySelector('.is-working')).toBeNull()
})

test('nobody else becomes a waiting one: only the agent that asks', () => {
  const { parts } = atWork()
  const other = partsWaiting(parts, 'reviewer', 'your yes')
  expect(countWords(other)).toBe('4 working · 1 waits')
  expect(countWords(partsWaiting(parts, 'builder', 'your answer'))).toBe('2 wait')
  const done = parts.map((part) => ({ ...part, state: 'done' as const }))
  expect(partsWaiting(done, 'builder', 'your yes')).toEqual(done)
})

test('in the room where the question stands there is no way to it, only the words', async () => {
  const refs: Approval['refs'] = [
    { kind: 'run', runId: 'run-1' },
    { kind: 'room', roomId: 'direct-builder' },
  ]
  openChat(atWork(), undefined, { work, approvals: [approval({ refs })] })
  const root = await strip()
  await waitFor(() => expect(root.textContent).toContain('builder waits for your yes'))
  expect(within(root).queryByRole('link')).toBeNull()
})

test.each([
  ['of another run', approval({ refs: [{ kind: 'run', runId: 'run-2' }] })],
  ['that is answered', approval({ delivery: 'intent' })],
])('an approval %s changes nothing', async (_, one) => {
  openChat(atWork(), undefined, { work, approvals: [one] })
  const root = await strip()
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(expect.stringContaining('/api/approvals'), expect.anything())) // prettier-ignore
  await new Promise((done) => setTimeout(done, 20))
  expect(root.textContent).toContain('builder works')
  expect((await card()).textContent).toContain('At work')
})

test('in long work the card can stay while the agent goes on: then it works', async () => {
  openChat(atWork(), undefined, { work: working, approvals: [approval()] })
  const root = await strip()
  await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(expect.stringContaining('/api/approvals'), expect.anything())) // prettier-ignore
  await new Promise((done) => setTimeout(done, 20))
  expect(root.textContent).toContain('builder works')
})

test('it is read again when the run stands still', async () => {
  const { emit } = openChat(atWork(), undefined, { work: working })
  await strip()
  const reads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/goal-1/work')).length // prettier-ignore
  await waitFor(() => expect(reads()).toBeGreaterThan(0))
  await new Promise((done) => setTimeout(done, 20))
  const before = reads()
  const told = (id: string) => act(() => emit({ seq: 3, type: 'run.updated', at: AT, data: { id } } as never)) // prettier-ignore
  told('run-2')
  await new Promise((done) => setTimeout(done, 20))
  expect(reads()).toBe(before)
  told('run-1')
  await waitFor(() => expect(reads()).toBeGreaterThan(before))
})

test('a question that the goal waits for has the way to the work beside it, for it may speak of what only stands there', async () => {
  const paused = { reason: 'asks', note: 'builder asks: Which row of the table?', at: AT } as const
  const chat = { roomId: 'work-room', jobId: 'work' }
  openChat(atWork({ state: 'paused', paused }), undefined, { work: workOf({ chat }) })
  const shown = within(await screen.findByRole('region', { name: 'It waits for your answer' }))
  const link = await shown.findByRole('link', { name: 'Read the whole work' })
  expect(link.getAttribute('href')).toBe('/b?room=work-room&message=goal%3Agoal-1')
})

test('after a new start of Score the card says that, and what “Go on” does', async () => {
  openChat(atWork({ state: 'paused', paused: { reason: 'restart', note: null, at: AT } }))
  const shown = await screen.findByRole('region', {
    name: 'Score was started again, so the goal paused',
  })
  expect(shown.textContent).toContain('“Go on” goes on where it stood.')
})

test('a failed step is called one, and “Go on” is explained; only a question waits for an answer (LW-t-6)', async () => {
  const paused = { reason: 'step', note: 'builder’s step failed.', at: AT } as const
  openChat(atWork({ state: 'paused', paused }))
  const shown = await screen.findByRole('region', { name: 'A step failed, so it paused' })
  expect(shown.textContent).toContain('“Go on” tries this step once more.')
  expect(shown.textContent).not.toMatch(/waits for your answer/)
  const reasons = Object.keys(PAUSED) as GoalPauseReason[]
  expect(reasons.filter((reason) => /answer/.test(PAUSED[reason]))).toEqual(['asks'])
  for (const reason of ['step', 'problem'] as const) expect(PAUSED_THEN[reason]).toMatch(/“Go on”/)
})
