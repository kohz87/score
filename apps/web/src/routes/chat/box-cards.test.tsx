import type { Approval, MessagePart } from '@score/contract'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'
import { BoxCount } from './BoxMark.tsx'
import { ToolCard } from './MessageToolCard.tsx'

// Decision 266: what the cards about the closed box say, and the mark at a command that ran in it.

afterEach(cleanup)

const ASKS = 'Each new command on this computer asks first.'
const card = (over: Partial<Approval> = {}): Approval => ({
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'builder', command: 'npm run dev', cwd: null },
  title: 'Run a command on this computer',
  description: `Run a command on this computer\n${ASKS}`,
  choices: ['once', 'deny'],
  createdAt: '2026-12-30T03:00:00.000Z',
  expiresAt: '2026-12-30T04:00:00.000Z',
  ...{ decision: null, delivery: 'none', blocking: null, refs: [] },
  sandbox: { kind: 'local', network: true, folder: '/home/you/site' },
  program: { name: 'Claude Code', words: 'You wanted to see it', hides: false, box: 'leaves' },
  ...over,
})
const show = (approval: Approval) =>
  render(
    <ScoreApprovalParts
      {...{ approval, agentName: 'cc-opus', busy: false, error: null, decide: vi.fn() }}
    />,
  ).container
const download = (over: Partial<Approval> = {}) => {
  const title = 'May download packages from the npm registry'
  return card({
    ...{ title, command: 'npm install' },
    description: `${title}\nFor this job. The command stays in the box.`,
    program: { name: 'Claude Code', words: 'Sets it up', hides: false, box: 'downloads' },
    ...over,
  })
}

test('a command that leaves the box says who, where and what nobody can see, each once', () => {
  const said = show(card()).textContent
  for (const words of [
    'cc-opus says: “You wanted to see it”',
    'Runs on this computer as you, outside the box',
    'Folder: /home/you/site',
    'Score can’t see everything that a command does.',
  ])
    expect(said.split(words), words).toHaveLength(2)
  expect(said).not.toContain(ASKS)
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
})

test('warnings and every other word of the server stay on it', () => {
  const said = show(
    card({
      description: `Run a command on this computer\nIt runs in the background. ${ASKS} Warnings: deletes files; sends something.`,
      program: { name: 'Claude Code', words: null, hides: true, box: 'leaves' },
      subagentId: 's1',
    }),
  ).textContent
  for (const words of ['It runs in the background.', 'deletes files', 'sends something'])
    expect(said).toContain(words)
  expect(said).toContain('is hidden above')
  expect(said).toContain('A subagent of this agent asks.')
})

test('a download says what it opens, and that the command stays in the box', () => {
  const said = show(download()).textContent
  expect(said.split('May download packages from the npm registry')).toHaveLength(2)
  expect(said.split('For this job. The command stays in the box.')).toHaveLength(2)
  expect(said).not.toContain('as you')
})

test('who sent it is still said on a download', () => {
  const { title, description } = download()
  expect(
    show(download({ title, description: `${description} Asked by its own agent “tester”.` }))
      .textContent,
  ).toContain('Asked by its own agent “tester”.')
})

test('a command that stays in the box and that a check asks about says where it runs', () => {
  const title = 'Run a command in the box'
  const said = show(
    card({
      title,
      description: `${title}\nA check of this project asks each time. It says: Look first.`,
      program: { name: 'Claude Code', words: null, hides: false, box: 'stays' },
    }),
  ).textContent
  expect(said).toContain('Runs in the closed box')
  expect(said).toContain('It says: Look first.')
  expect(said).not.toMatch(/as you|outside/)
})

const ended = (choice: 'once' | 'session' | 'deny'): Partial<Approval> => ({
  ...{ phase: 'decided', status: choice === 'deny' ? 'denied' : 'approved', actionable: false },
  ...{ decision: { choice, by: 'you', at: '2026-12-30T03:01:00.000Z' }, delivery: 'applied' },
})
test.each([
  [card(ended('once')), 'Approved, this once.'],
  [card(ended('session')), 'Approved for this job.'],
  [card(ended('deny')), 'Not approved. cc-opus goes on without it.'],
  [download(ended('once')), 'Approved for this job.'],
])('its end in words (%#)', (approval, words) => {
  expect(show(approval).textContent).toContain(words)
})

type Tool = Extract<MessagePart, { kind: 'tool' }>
const step = (inBox: boolean): Tool => ({
  ...{ kind: 'tool', tool: 'Bash', args: 'npm test', result: 'ok', status: 'ok' },
  ...(inBox ? { inBox } : {}),
})
test('only a step that ran in the box is marked', () => {
  for (const inBox of [true, false]) {
    const { container, unmount } = render(
      <ToolCard part={step(inBox)} at="m/0" live={false} nameOf={(id) => id} />,
    )
    expect(container.textContent.includes('In the box')).toBe(inBox)
    unmount()
  }
})
test('a folded run counts them', () => {
  const count = (...all: boolean[]) => render(<BoxCount steps={all.map(step)} />).container
  expect(count(true, false, true).textContent).toBe('2 commands in the box')
  expect(count(true).textContent).toBe('1 command in the box')
  expect(count(false).textContent).toBe('')
})
