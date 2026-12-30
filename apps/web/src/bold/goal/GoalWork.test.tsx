import type { GoalUse, LongWork } from '@score/contract'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { disposeRoomTest, jsonResponse } from '../room/room-test-utils.tsx'
import { GoalNote } from './GoalNote.tsx'
import { GoalPanel } from './GoalPanel.tsx'
import { lineNow, withoutGoalBlocks } from './goal-words.ts'
import { atWork, button, madeUpGoal, openChat, refusal, workOf } from './goal-test-helpers.tsx'

afterEach(() => {
  disposeRoomTest()
  vi.unstubAllGlobals()
})
const AT = '2026-10-24T09:00:00.000Z'
const copy = {
  branch: 'goal-tidy',
  note: null,
  mergedInto: null,
  startClean: null,
  replaced: false,
  ready: [],
}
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
  const work = workOf({ rounds: [{ ...round, notSaved: [] }] })
  openChat(atWork(), undefined, { work, more: <GoalNote goalId="goal-1" round={2} /> })
  const line = await screen.findByRole('button', { name: 'Round 2 Made the list shorter.' })
  expect(line.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(line)
  expect(screen.getByText(/Two tests are new/)).toBeTruthy()
  expect(screen.getByText('14 min · 3 files changed')).toBeTruthy()
})

test('earlier rounds fold into the line of the newest one', async () => {
  const one = (round: number) => ({ round, words: `Did ${round}`, files: round, startedAt: AT, endedAt: AT, notSaved: [] }) // prettier-ignore
  const work = workOf({ rounds: [one(1), one(2), one(3)] })
  const notes = [1, 2, 3].map((round) => <GoalNote key={round} goalId="goal-1" round={round} />)
  openChat(atWork(), undefined, { work, more: notes })
  const line = await screen.findByRole('button', { name: 'Rounds 1 to 3 Did 3' })
  await waitFor(() => expect(screen.queryByText('Round 1')).toBeNull())
  expect(screen.getAllByRole('button', { name: /Did \d/ })).toEqual([line])
  fireEvent.click(line)
  expect(screen.getAllByRole('heading', { name: /^Round \d$/ }).map(({ textContent }) => textContent)).toEqual(['Round 1', 'Round 2', 'Round 3']) // prettier-ignore
  expect(screen.getByText('Did 1')).toBeTruthy()
})

test('a file that wasn’t saved is told on the round’s line, folded or open, and the person can say it is another one', async () => {
  const round = { round: 2, words: 'Did it.', files: 3, startedAt: AT, endedAt: AT }
  const notSaved = [
    { path: 'notes.md', canSave: true },
    { path: 'local.json', canSave: false },
  ]
  const answer = vi.fn<() => Response>()
  answer.mockReturnValueOnce(refusal('It has changed.')).mockReturnValueOnce(jsonResponse({}))
  const { sent } = openChat(atWork(), answer, {
    ...{ work: workOf({ rounds: [{ ...round, notSaved }] }) },
    more: <GoalNote goalId="goal-1" round={2} />,
  })
  const line = await screen.findByRole('button', { name: /^Round 2/ })
  const told = () => screen.getByText('notes.md').closest('p')!.textContent
  expect(told()).toBe('notes.md wasn’t saved: a file of that name was brought along once.')
  expect(screen.getAllByRole('button', { name: /another file/ })).toHaveLength(1)
  fireEvent.click(line)
  expect(told()).toContain('wasn’t saved')
  const save = () => fireEvent.click(button('It’s another file, save it: notes.md'))
  save()
  expect((await screen.findByRole('alert')).textContent).toBe('It has changed.')
  save()
  await waitFor(() => expect(sent).toEqual(Array(2).fill({ path: '/save-file', body: { path: 'notes.md' } }))) // prettier-ignore
})

test('what it has used stands with who does what, and on the end card with what was left behind', async () => {
  const resetsAt = new Date(Date.now() + 3_600_000).toISOString()
  const use: GoalUse = {
    ...{ tokens: 1_240_000, price: { usd: 4.1 }, spentUsd: null },
    limits: [
      {
        ...{ runtime: 'claude-code', seenAt: AT, source: 'turn' },
        windows: [
          { name: 'week', usedPercent: 39, resetsAt },
          { name: '5 hours', usedPercent: null, resetsAt: null },
        ],
      },
    ],
  }
  const work = workOf({ copy, use, leftBehind: ['.claude/worktrees/forms'] })
  const ended = { outcome: 'met', note: null, at: AT } as const
  const { set } = openChat(atWork(), undefined, { work, more: <GoalNote goalId="goal-1" round={null} /> }) // prettier-ignore
  fireEvent.click(await screen.findByRole('button', { name: /working/ }))
  const tree = screen.getByRole('region', { name: 'Who does what' })
  await waitFor(() => expect(tree.textContent).toContain('1.2M tokens, ≈ $4.10 at API prices'))
  expect(tree.textContent).toContain('Claude plan: Week 61% left')
  set(atWork({ state: 'ended', ended }))
  const card = await screen.findByRole('region', { name: /^(Goal met|Ended)/ })
  expect(card.textContent).toContain('≈ $4.10 at API prices')
  expect(card.textContent).toMatch(/work was left in \.claude\/worktrees\/forms/)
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
  expect(card.getAllByText('goal-tidy')).toHaveLength(2)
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
  await waitFor(() => expect(strip.textContent).toContain('builder works with 3 sub-agents'))
  expect(lineNow([], workOf({ now: { kind: 'checks' } }), null)).toBe('Score runs the checks')
  const copying = (total: number) => lineNow([], workOf({ now: { kind: 'packages', done: total / 4, total } }), null) // prettier-ignore
  expect(copying(0)).toBe('Copying the installed packages')
  expect(copying(1.2 * 1024 ** 3)).toBe('Copying the installed packages: 0.3 of 1.2 GB')
  expect(lineNow([], workOf({ now: { kind: 'prepare', command: 'make client' } }), null)).toBe('Score runs make client') // prettier-ignore
  expect(lineNow([], workOf({ now }), { ...run, state: 'asking' })).toBe('builder waits for your answer') // prettier-ignore
  const waitsUntil = new Date(Date.now() + 1000).toISOString()
  expect(lineNow([], workOf({ now, waitsUntil }), null)).toMatch(
    /^Waits for the plan’s limit, until \d/,
  )
  const waitsMemory = 'Waits for memory: 12 GB are free, the app needs 16 GB'
  expect(lineNow([], workOf({ now, waitsMemory }), null)).toBe(waitsMemory)
  expect(lineNow([], workOf({ waitsShort: true }), null)).toBe('Waits a minute: many programs started') // prettier-ignore
  expect(lineNow([], workOf({ unread: 2 }), null)).toContain('2 messages for the next step')
})

test('before Start the card says when the disk is too full for the screen of an agent, and only when one has a screen', async () => {
  const place = { notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [], lowDisk: { freeGb: 9, needsGb: 10 } } // prettier-ignore
  const goal = madeUpGoal()
  const without = openChat({ ...goal, orders: { ...goal.orders, screens: {} } }, undefined, {
    place,
  })
  await screen.findByRole('button', { name: 'Start' })
  await waitFor(() => expect(button('Start').hasAttribute('disabled')).toBe(false))
  expect(screen.queryByText(/free disk space/)).toBeNull()
  without.unmount()
  openChat({ ...goal, orders: { ...goal.orders, screens: { builder: 'browser' } } }, undefined, { place }) // prettier-ignore
  expect((await screen.findByText(/9 GB of free disk space/)).textContent).toContain('needs 10 GB. The goal waits until there is room.') // prettier-ignore
})

test('before Start the card says what the copy won’t have; ticked files come along', async () => {
  const note = '2 files aren’t saved in Git, so its copy won’t have them.'
  const { sent } = openChat(madeUpGoal(), undefined, {
    place: {
      notes: [note],
      leftOut: ['/work/atlas/CLAUDE.md', 'data.csv', 'big.bin'],
      leftOutMore: false,
      mayHoldKeys: ['.mcp.json'],
    },
    work: workOf({ long: false }),
  })
  fireEvent.click(await screen.findByRole('button', { name: '1 note' }))
  expect(within(screen.getByRole('group', { name: 'Notes' })).getByText(note)).toBeTruthy()
  expect(await screen.findByText(/Long work is off, so each step stops after 30 minutes/)).toBeTruthy() // prettier-ignore
  fireEvent.click(button('Not in its copy: 4'))
  expect(screen.queryByText(note)).toBeNull()
  const above = screen.getByRole('group', { name: /folders above the project.*never into Git/ })
  expect(within(above).getAllByRole('checkbox')).toHaveLength(1)
  fireEvent.click(screen.getByRole('checkbox', { name: '/work/atlas/CLAUDE.md' }))
  fireEvent.click(screen.getByRole('checkbox', { name: 'data.csv' }))
  // One with a doubt stands apart, and only its own tick takes it along.
  const keys = within(screen.getByRole('group', { name: /may hold a key or password/ }))
  expect(keys.getByRole('checkbox', { name: '.mcp.json', checked: false })).toBeTruthy()
  // What was opened lies over the card, and goes with Escape or a press beside it.
  fireEvent.keyDown(screen.getByRole('checkbox', { name: 'data.csv' }), { key: 'Escape' })
  expect(screen.queryByRole('group', { name: 'Not in its copy' })).toBeNull()
  // Both numbers: one ticked file must not hide the rest.
  expect(document.activeElement).toBe(button('Not in its copy: 2 · 2 ticked'))
  fireEvent.click(button('Not in its copy: 2 · 2 ticked'))
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('group', { name: 'Not in its copy' })).toBeNull()
  fireEvent.click(button('Start'))
  await waitFor(() => expect(sent).toHaveLength(2))
  const { bring, bringWithKeys = [] } = sent[0]!.body.orders!
  expect([bring, bringWithKeys]).toEqual([['/work/atlas/CLAUDE.md', 'data.csv'], []])
})

test('files with passwords and uploads are named too, and can’t be ticked', async () => {
  const stays = { first: [{ name: 'passwords.txt', count: 1 }, { name: 'uploads/', count: 1200 }], places: 5, files: 1210 } // prettier-ignore
  openChat(madeUpGoal(), undefined, {
    place: { notes: [], leftOut: [], leftOutMore: false, mayHoldKeys: [], stays },
  })
  fireEvent.click(await screen.findByRole('button', { name: 'Not in its copy: 5' }))
  const group = within(screen.getByRole('group', { name: /They stay in the project/ }))
  expect(group.getAllByRole('listitem').map((one) => one.textContent)).toEqual(['passwords.txt1 file', 'uploads/1,200 files', '3 more9 files']) // prettier-ignore
  expect(screen.queryByText(/Tick what it needs/)).toBeNull()
  expect(screen.queryByRole('checkbox', { name: /uploads/ })).toBeNull()
})

test('a goal at work can’t take more files along', async () => {
  const place = { notes: ['Not now'], leftOut: ['data.csv'], leftOutMore: false, mayHoldKeys: [] }
  openChat(atWork(), undefined, { place })
  fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
  expect(screen.getByRole('region', { name: 'Change the goal' })).toBeTruthy()
  expect(screen.queryByText('Not now')).toBeNull()
})

test('the panel shows what is met and what the goal changed, and nothing before it starts', async () => {
  const more = <GoalPanel roomId="direct-builder" jobId={null} />
  const ready = ['Installed packages: 1.2 GB, copied once.']
  const { set } = openChat(madeUpGoal(), undefined, { more, work: workOf({ copy: { ...copy, ready }, files }) }) // prettier-ignore
  await screen.findByRole('textbox', { name: 'Goal' })
  expect(screen.queryByRole('region', { name: 'Files the goal changed' })).toBeNull()
  set(atWork())
  const changed = await screen.findByRole('region', { name: 'Files the goal changed' })
  expect(changed.textContent).toContain('src/list.ts+12 −3')
  expect(changed.textContent).toContain(ready[0])
  expect(screen.getByRole('region', { name: 'Done when' }).textContent).toContain('npm test')
  // Both stay when it is over.
  set(atWork({ state: 'ended', ended: { outcome: 'met', note: null, at: AT } }))
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Goal at work' })).toBeNull())
  expect(screen.getByRole('region', { name: 'Files the goal changed' }).textContent).toContain('src/list.ts') // prettier-ignore
  expect(screen.getByRole('region', { name: 'Done when' }).textContent).toContain('npm test')
})

// docs/bugs/v2.md: the strip said nothing of it until something else changed.
test('a message for the goal is on the strip as soon as it is sent', async () => {
  const work = workOf()
  const { emit } = openChat(atWork(), undefined, { work })
  const strip = await screen.findByRole('region', { name: 'Goal at work' })
  await waitFor(() => expect(strip.textContent).toContain('2 of 3 met'))
  work.unread = 1
  act(() => emit({ seq: 3, type: 'message.created', at: '2026-10-24T09:00:00.000Z', data: { id: 'm-9', roomId: 'direct-builder', author: { kind: 'you' }, parts: [], createdAt: '2026-10-24T09:00:00.000Z' } } as never)) // prettier-ignore
  await waitFor(() => expect(strip.textContent).toContain('1 message for the next step'))
})

test('while packages are copied the strip reads again by itself how far it is', async () => {
  const copying = (done: number) => ({ kind: 'packages', done: done * 1024 ** 3, total: 2 * 1024 ** 3 }) as const // prettier-ignore
  const work = workOf({ now: copying(0.5) })
  openChat(atWork({ parts: [] }), undefined, { work })
  const strip = await screen.findByRole('region', { name: 'Goal at work' })
  await waitFor(() => expect(strip.textContent).toContain('0.5 of 2.0 GB'))
  work.now = copying(1.5)
  await waitFor(() => expect(strip.textContent).toContain('1.5 of 2.0 GB'), { timeout: 5000 })
})

test('what an agent only tells Score isn’t shown, whole or while it is written', () => {
  const block = '```score-goal\n{"nothing_left":true}\n```'
  expect(withoutGoalBlocks(`Put together.\n\n${block}`)).toBe('Put together.')
  for (let end = 0; end <= block.length; end++)
    expect(withoutGoalBlocks(`Ready.\n${block.slice(0, end)}`)).not.toMatch(/score-goal|nothing/)
  const other = 'Look:\n```ts\nconst a = 1\n```\n'
  expect(withoutGoalBlocks(other)).toBe(other)
})

test('Results has the screen of who looks at the app, and of nobody else (decision 263)', async () => {
  const more = <GoalPanel roomId="direct-builder" jobId={null} />
  const [one] = madeUpGoal().agents
  const looks = { ...one!, agentId: 'reviewer', name: 'reviewer', starts: false }
  openChat(atWork({ agents: [one!, { ...looks, screen: 'desktop' }] }), undefined, { more })
  const cards = await screen.findAllByRole('link', { name: /Open screen$/ })
  expect(cards.map((card) => card.getAttribute('href'))).toEqual(['/b/screen/reviewer'])
})
