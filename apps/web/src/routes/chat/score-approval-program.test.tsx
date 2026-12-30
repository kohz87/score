import type { Approval } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { AllowAll } from '../../bold/room/AllowAll.tsx'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'
import { NOT_ALL_SEEN } from './score-approval-model.ts'
import { permissionLabels, permissionMeaning } from '../team/coding-agent-permissions.ts'

// The card of a question of Claude Code (RT.CC-11): the card of Score's own agents, and what is different about it.

afterEach(cleanup)

const PLACE = 'Runs on this computer as you, outside any sandbox. Folder: /home/you/site'
const question = (over: Partial<Approval> = {}): Approval => ({
  id: 'a1',
  origin: 'score-agent',
  phase: 'human_pending',
  status: 'pending',
  actionable: true,
  linkedTo: null,
  agentId: 'builder',
  title: 'Run a command on this computer',
  command: 'npm run build',
  cwd: null,
  description: 'Run a command on this computer\nCommands ask first.',
  choices: ['once', 'session', 'deny'],
  createdAt: '2026-12-24T13:32:00.000Z',
  expiresAt: '2026-12-24T14:32:00.000Z',
  decision: null,
  delivery: 'none',
  blocking: null,
  refs: [],
  sandbox: { kind: 'local', network: true, folder: '/home/you/site' },
  grant: 'Exactly this command, in this folder',
  program: { name: 'Claude Code', words: null, hides: false },
  ...over,
})
const show = (approval: Approval) =>
  render(
    <ScoreApprovalParts
      approval={approval}
      agentName="builder"
      busy={false}
      error={null}
      decide={vi.fn()}
    />,
  )
const facts = (root: ParentNode) =>
  [...root.querySelectorAll('.score-approval-fact')].map((el) => el.textContent)

test('it says where it runs, and gives the agent’s words as the agent’s', () => {
  const { container } = show(
    question({ program: { name: 'Claude Code', words: 'Builds the site', hides: false } }),
  )
  expect(screen.getByText(PLACE)).toBeDefined()
  expect(facts(container)).toEqual([NOT_ALL_SEEN, 'The agent calls it: “Builds the site”'])
  for (const name of ['Approve', 'Always for this job', 'Don’t'])
    expect(screen.getByRole('button', { name })).toBeDefined()
  expect(container.textContent).toContain(
    'Always for this job covers: Exactly this command, in this folder',
  )
})

test('a hidden key and a subagent are said, on every kind of question', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('Run a command on this computer', 'Open a web page', 'Write a file'),
      fc.boolean(),
      fc.boolean(),
      fc.option(fc.stringMatching(/^[a-z]{1,12}$/)),
      (title, hides, sub, words) => {
        const { container, unmount } = show(
          question({
            title,
            program: { name: 'Claude Code', words, hides },
            ...(sub ? { subagentId: 's1' } : {}),
          }),
        )
        const said = facts(container).join('\n')
        expect(said.includes('is hidden above')).toBe(hides)
        expect(said.includes(NOT_ALL_SEEN)).toBe(title.startsWith('Run a command'))
        expect(said.includes('A subagent of this agent asks.')).toBe(sub)
        expect(said.includes('The agent calls it')).toBe(words !== null)
        // No look of the person's own hides one of these.
        for (const el of container.querySelectorAll('.score-approval-fact, .score-approval-place'))
          expect(el.hasAttribute('data-protected')).toBe(true)
        unmount()
      },
    ),
    { numRuns: 60 },
  )
})

test('a long file is all there, and it opens and folds', () => {
  const lines = Array.from({ length: 40 }, (_, i) => `+ Line ${i}`)
  const command = ['/srv/example/notes.md', '', ...lines].join('\n')
  const { container } = show(question({ title: 'Write a file', command }))
  const call = container.querySelector('.score-approval-call')!
  expect(call.querySelector('code')!.textContent).toBe(command)
  expect(call.hasAttribute('data-open')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Show all 42 lines' }))
  expect(call.hasAttribute('data-open')).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Show less' }))
  expect(call.hasAttribute('data-open')).toBe(false)
})

test('one long line isn’t called “1 lines”', () => {
  show(question({ command: `du -sh ${'packages/part '.repeat(200)}` }))
  expect(screen.getByRole('button', { name: 'Show all of it' })).toBeDefined()
})

test('a short one has nothing to open, and the card of Score’s own agents is as it was', () => {
  show(question())
  expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull()
  cleanup()
  const own = question({ command: 'x\n'.repeat(60) })
  delete own.program
  const { container } = show(own)
  expect(screen.queryByRole('button', { name: /^Show/ })).toBeNull()
  expect(facts(container)).toEqual([])
  expect(container.textContent).not.toContain('outside any sandbox')
})

test('without “always” there is no button for it and nothing it would cover', () => {
  const why =
    '“Always for this job” isn’t offered, because it may run files that the agent can change.'
  const { container } = show(
    question({
      ...{ grant: null, choices: ['once', 'deny'] },
      description: `Run a command on this computer\n${why} Commands ask first.`,
    }),
  )
  expect(screen.queryByRole('button', { name: 'Always for this job' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDefined()
  expect(container.textContent).toContain(why)
  expect(container.textContent).not.toContain('Always for this job covers')
})

test('allowing several at once shows the same facts for each', () => {
  render(
    <AllowAll
      requests={[
        question({ program: { name: 'Claude Code', words: 'Builds the site', hides: true } }),
        question({ id: 'a2', command: 'npm test' }),
      ]}
      agents={[]}
      onBack={() => undefined}
      onAllow={() => undefined}
    />,
  )
  expect(screen.getAllByText(PLACE)).toHaveLength(2)
  expect(screen.getByText('The agent calls it: “Builds the site”')).toBeDefined()
  expect(screen.getByText(/is hidden above/)).toBeDefined()
})

test('workspace write says that Claude Code asks, and of Codex that it doesn’t', () => {
  expect(permissionMeaning('workspace-write', 'claude-code')).toBe(
    'Edits files in its folder and runs commands in a closed box where it can. Asks you before anything else, unless it only reads or Claude Code’s own settings, yours or the folder’s, allow it.',
  )
  // Where the choice stands under it, that says how commands run.
  expect(permissionMeaning('workspace-write', 'claude-code', true)).toBe(
    'Edits files in its folder. How its commands run is set below.',
  )
  expect(permissionMeaning('workspace-write', 'codex')).toBe('Edits files in its own workspace.')
  expect(permissionLabels('claude-code')['workspace-write']).toContain('asks you before')
  expect(permissionLabels('codex')['workspace-write']).not.toContain('asks')
  for (const level of ['read-only', 'full'] as const)
    expect(permissionMeaning(level, 'claude-code')).toBe(permissionMeaning(level, 'codex'))
})
