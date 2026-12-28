import type { LongWork } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest } from '../room/room-test-utils.tsx'
import { GoalNote } from './GoalNote.tsx'
import { GoalPanel } from './GoalPanel.tsx'
import { lineNow, withoutGoalBlocks } from './goal-words.ts'
import { atWork, button, madeUpGoal, openChat, workOf } from './goal-test-helpers.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const AT = '2026-10-24T09:00:00.000Z'
const copy = { branch: 'goal-tidy', note: null }
const files = [
  { path: 'src/list.ts', added: 12, removed: 3 },
  { path: 'logo.png', added: null, removed: null },
]
const run: LongWork = {
  ...{ runId: 'run-1', state: 'working', now: null, updatedAt: AT, stepsLeft: 0, commandsLeft: 0 },
  ...{ agents: [], agentsLeft: 0 },
  steps: [
    { id: '1', text: 'Read', state: 'done' },
    { id: '2', text: 'Write the tests', state: 'doing' },
  ],
  commands: [
    {
      id: 'c',
      text: 'npm run dev',
      state: 'running',
      exitCode: null,
      startedAt: AT,
      endedAt: null,
    },
  ],
}

test('a round that is over is one line, and opens to what was done', async () => {
  const words = 'Made the list shorter.\nTwo tests are new.'
  const round = { round: 2, words, files: 3, startedAt: AT, endedAt: '2026-10-24T09:14:00.000Z' }
  const work = workOf({ rounds: [round] })
  openChat(atWork(), undefined, { work, more: <GoalNote goalId="goal-1" round={2} /> })
  const line = await screen.findByRole('button', { name: 'Round 2 Made the list shorter.' })
  expect(line.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(line)
  expect(screen.getByText(/Two tests are new/)).toBeTruthy()
  expect(screen.getByText('14 min · 3 files changed')).toBeTruthy()
})

test('the end card says how it ended, who saw it, which files changed and where they are', async () => {
  const ended = { outcome: 'met', note: 'It fits on a phone.', at: '2026-10-24T16:27:00.000Z' } as const // prettier-ignore
  const work = workOf({ copy, files, filesLeft: 1 })
  openChat(atWork({ state: 'ended', ended, round: 5 }), undefined, {
    ...{ work, more: <GoalNote goalId="goal-1" round={null} /> },
  })
  const card = within(await screen.findByRole('region', { name: 'Goal met' }))
  expect(card.getByText('5 rounds · 7 h 27 min')).toBeTruthy()
  expect(card.getByText('reviewer saw it in round 3')).toBeTruthy()
  expect(card.getByText('418 tests passed')).toBeTruthy()
  fireEvent.click(await card.findByRole('button', { name: '3 files changed' }))
  expect(
    card
      .getAllByRole('listitem')
      .slice(-3)
      .map(({ textContent }) => textContent),
  ).toEqual(['src/list.ts+12 −3', 'logo.pngnot a text', '1 more file'])
  expect(card.getByText('goal-tidy')).toBeTruthy()
})

test('a goal that isn’t met says how much is', async () => {
  const ended = { outcome: 'not_met', note: null, at: AT } as const
  openChat(atWork({ state: 'ended', ended }), undefined, {
    more: <GoalNote goalId="goal-1" round={null} />,
  })
  expect(await screen.findByRole('region', { name: 'Ended, 2 of 3 met' })).toBeTruthy()
})

test('the strip says when Score checks, and what a program tells of its turn', async () => {
  const now = { kind: 'agent', agentId: 'builder', name: 'builder', runId: 'run-1' } as const
  openChat(atWork(), undefined, { work: workOf({ now }), run })
  const strip = await screen.findByRole('region', { name: 'Goal at work' })
  await waitFor(() =>
    expect(strip.textContent).toContain(
      'builder works with 3 sub-agents · Write the tests · 1 command running',
    ),
  )
  expect(lineNow([], workOf({ now: { kind: 'checks' } }), null)).toBe('Score runs the checks')
  expect(lineNow([], workOf({ now }), { ...run, state: 'asking' })).toBe('builder waits for your answer') // prettier-ignore
  expect(lineNow([], workOf({ unread: 2 }), null)).toContain('2 messages for the next step')
})

test('before Start the card says what the copy won’t have; ticked files come along', async () => {
  const note = '2 files aren’t saved in Git, so its copy won’t have them.'
  const { sent } = openChat(madeUpGoal(), undefined, {
    place: { notes: [note], leftOut: ['data.csv', 'big.bin'], leftOutMore: false },
    work: workOf({ long: false }),
  })
  expect(await screen.findByText(note)).toBeTruthy()
  expect(await screen.findByText(/Long work is off, so each step stops after 30 minutes/)).toBeTruthy() // prettier-ignore
  fireEvent.click(button(/^Not in Git/))
  fireEvent.click(screen.getByRole('checkbox', { name: 'data.csv' }))
  fireEvent.click(button('Start'))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[0]!.body.orders!.bring).toEqual(['data.csv'])
})

test('a goal at work can’t take more files along', async () => {
  const place = { notes: ['Not now'], leftOut: ['data.csv'], leftOutMore: false }
  openChat(atWork(), undefined, { place })
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
  expect(screen.getByRole('region', { name: 'Change the goal' })).toBeTruthy()
  expect(screen.queryByText('Not now')).toBeNull()
})

test('the panel shows what is met and what the goal changed, and nothing before it starts', async () => {
  const more = <GoalPanel roomId="direct-builder" jobId={null} />
  const { set } = openChat(madeUpGoal(), undefined, { more, work: workOf({ copy, files }) })
  await screen.findByRole('textbox', { name: 'Goal' })
  expect(screen.queryByRole('region', { name: 'Files the goal changed' })).toBeNull()
  set(atWork())
  const changed = await screen.findByRole('region', { name: 'Files the goal changed' })
  expect(changed.textContent).toContain('src/list.ts+12 −3')
  expect(screen.getByRole('region', { name: 'Done when' }).textContent).toContain('npm test')
})

test('what an agent only tells Score isn’t shown, whole or while it is written', () => {
  const block = '```score-goal\n{"nothing_left":true}\n```'
  expect(withoutGoalBlocks(`Put together.\n\n${block}`)).toBe('Put together.')
  for (let end = 0; end <= block.length; end++)
    expect(withoutGoalBlocks(`Ready.\n${block.slice(0, end)}`)).not.toMatch(/score-goal|nothing/)
  const other = 'Look:\n```ts\nconst a = 1\n```\n'
  expect(withoutGoalBlocks(other)).toBe(other)
})
