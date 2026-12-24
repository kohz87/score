import type { Approval, ApprovalChoice } from '@score/contract'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { TOO_LATE } from '../../live/resolved.ts'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'
import { approvalKind, approvalReasons, UNKNOWN_PLACE } from './score-approval-model.ts'

// The card of a Score agent's question (RT.R3-16): R3-16a and R3-16c of docs/invariants/v2-runtime.md.

afterEach(cleanup)

const scoreApproval = (over: Partial<Approval> = {}): Approval => ({
  id: 'a1',
  origin: 'score-agent',
  phase: 'human_pending',
  status: 'pending',
  actionable: true,
  linkedTo: null,
  agentId: 'builder',
  title: 'Run a command in the sandbox',
  command: 'rm -rf build',
  cwd: null,
  description:
    'Run a command in the sandbox\nWarnings: deletes a folder; can’t be undone. It is stopped after 30 seconds.',
  choices: ['once', 'session', 'deny'],
  createdAt: '2026-12-22T13:32:00.000Z',
  expiresAt: '2026-12-22T14:32:00.000Z',
  decision: null,
  delivery: 'none',
  blocking: null,
  refs: [],
  sandbox: { kind: 'docker', network: false, folder: '/home/you/site' },
  grant: 'rm in /home/you/site',
  ...over,
})
function show(approval: Approval, busy = false, error: string | null = null) {
  const decide = vi.fn<(choice: ApprovalChoice) => void>()
  const { container } = render(
    <div role="group" aria-label={approval.id}>
      <ScoreApprovalParts
        approval={approval}
        agentName="builder"
        busy={busy}
        error={error}
        decide={decide}
      />
    </div>,
  )
  return { decide, container, text: () => container.textContent }
}
const approve = () => screen.queryByRole('button', { name: 'Approve' })
const callOf = (root: ParentNode) => root.querySelector('.score-approval-call code')?.textContent

test('the card says who, what, why, where and until when, and what each answer covers', () => {
  const { decide, container } = show(scoreApproval())
  expect(container.querySelector('.score-approval-head')?.textContent).toBe(
    'builder needs you · Command',
  )
  expect(callOf(container)).toBe('rm -rf build')
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'deletes a folder',
    'can’t be undone',
    'It is stopped after 30 seconds.',
  ])
  expect(screen.getByText('In Docker · network off · /home/you/site')).toBeDefined()
  expect(screen.getByText(/^Waits until \d\d:32$/)).toBeDefined()
  const job = screen.getByRole('button', { name: 'Always for this job' })
  expect(document.getElementById(job.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Always for this job covers: rm in /home/you/site',
  )
  for (const name of ['Approve', 'Always for this job', 'Don’t'])
    fireEvent.click(screen.getByRole('button', { name }))
  expect(decide.mock.calls).toEqual([['once'], ['session'], ['deny']])
  // It arrives while somebody types: focus stays where it was.
  expect(document.activeElement).toBe(document.body)
})

test.each([
  ['docker', false, '/f', 'In Docker · network off · /f'],
  ['docker', true, '/f', 'In Docker · network on · /f'],
  ['local', false, '/f', 'On this computer · network off · /f'],
  ['local', true, null, 'On this computer · network on · no folder'],
  // A browser reaches the web by a way of its own and sees no folder, whatever the agent's commands have.
  ['desk', false, '/f', 'In the browser on its own screen'],
  ['shared-desk', true, null, 'In the shared browser, with your sign-ins'],
] as const)('the place of %s with network %s', (kind, network, folder, line) => {
  show(scoreApproval({ sandbox: { kind, network, folder } }))
  expect(screen.getByText(line)).toBeDefined()
  expect(approve()).not.toBeNull()
})

test.each([
  ['desk', 'Open form.example in its browser', 'Browser'],
  [
    'shared-desk',
    'Click on form.example in the shared browser, with your sign-ins',
    'Shared browser',
  ],
  ['docker', 'Open form.example in its browser', 'Open form.example in its browser'],
] as const)(
  'what a call is comes from the stored place %s, not from its words',
  (kind, title, word) => {
    const sandbox = { kind, network: false, folder: null }
    expect(approvalKind(scoreApproval({ sandbox, title }))).toBe(word)
  },
)

test.each([
  ['200 characters', `Click “${'Send now '.repeat(22)}” on form.example`],
  ['right to left', 'Click “\u202eyaP” on form.example'],
  ['quotes and line breaks', 'Type “He said "yes"” in “a\nb”:\nline one\nline two “x”'],
])('a browser call is on the card whole, %s, in its own or in the shared one', (_name, command) => {
  for (const kind of ['desk', 'shared-desk'] as const) {
    const { container } = show(
      scoreApproval({ command, sandbox: { kind, network: false, folder: null } }),
    )
    expect(callOf(container)).toBe(command)
    // Below what it does stands where: with the person's sign-ins, or without.
    expect(container.querySelector('.score-approval-place')!.textContent).toMatch(
      kind === 'desk' ? /on its own screen/ : /with your sign-ins/,
    )
    expect(approve()).not.toBeNull()
    cleanup()
  }
})

test('nobody can approve what has no known place, no call or no reason; Don’t always works', () => {
  for (const over of [
    { sandbox: undefined },
    { sandbox: { kind: null, network: false, folder: null } },
    { command: ' ' },
    { description: '' },
  ] as Partial<Approval>[]) {
    show(scoreApproval(over))
    expect(approve()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Always for this job' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Don’t' })).toBeDefined()
    if ('sandbox' in over) expect(screen.getByText(UNKNOWN_PLACE)).toBeDefined()
    cleanup()
  }
})

test('without the words of the grant there is no "Always for this job", and "always" is never offered', () => {
  for (const grant of [undefined, null, '', ' ']) {
    show(scoreApproval({ grant, choices: ['once', 'session', 'always', 'deny'] }))
    expect(screen.getAllByRole('button').map((item) => item.textContent)).toEqual([
      'Approve',
      'Don’t',
    ])
    cleanup()
  }
})

test.each([
  ['2 KB on many lines', 'echo one\n'.repeat(230)],
  ['one long line', 'x'.repeat(2_048)],
  ['right to left and zero width', 'rm \u202egnp.exe\u200b \u2066a\u2069 -rf'],
  ['markup and Markdown', '<img src=x onerror=alert(1)> **bold** [a](javascript:b)'],
])('the whole call stands on the card as it was sent: %s', (_name, command) => {
  const { container } = show(scoreApproval({ command }))
  expect(callOf(container)).toBe(command)
  expect(container.querySelector('img, a, strong')).toBeNull()
  const long = container.querySelector<HTMLElement>('.score-approval-call')!
  // What scrolls says where it ends and is reachable by keyboard.
  if (command.length > 2_000) {
    expect(long.tabIndex).toBe(0)
    expect(within(long).getByText('End of the call')).toBeDefined()
  } else expect(long.hasAttribute('tabindex')).toBe(false)
})

test('a call the drawn card can’t hold says where it ends, whatever its letters are', () => {
  // jsdom lays nothing out: the box holds 240px, the text needs 400.
  const heights = [
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(240),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400),
  ]
  try {
    for (const command of ['删'.repeat(300), 'a\tb'.repeat(40)]) {
      const { container } = show(scoreApproval({ command }))
      expect(container.querySelector<HTMLElement>('.score-approval-call')!.tabIndex).toBe(0)
      expect(screen.getByText('End of the call')).toBeDefined()
      cleanup()
    }
  } finally {
    for (const height of heights) height.mockRestore()
  }
})

describe('how it ended', () => {
  const over = { phase: 'decided', actionable: false } as const
  const answered = (choice: ApprovalChoice) => ({
    ...over,
    status: choice === 'deny' ? ('denied' as const) : ('approved' as const),
    delivery: 'applied' as const,
    decision: { choice, by: 'you', at: '2026-12-22T13:40:00.000Z' } as Approval['decision'],
  })
  test.each<[string, Partial<Approval>, RegExp]>([
    ['allowed once', answered('once'), /You allowed this once/],
    ['allowed for the job', answered('session'), /You allowed this for the job/],
    ['refused', answered('deny'), /You didn’t allow this/],
    ['an hour passed', { ...over, status: 'expired' }, /Nobody answered within an hour\./],
    ['ended with its job', { ...over, status: 'withdrawn' }, /ended without an answer/],
    ...(
      [
        ['stopped', /^The agent was stopped/],
        ['restarted', /^Score restarted/],
        ['settings_changed', /settings changed/],
        ['rule_never', /^Your rule for this is “Never” now, so it wasn’t done\./],
        ['run_ended', /turn ended/],
        ['cancelled', /went wrong in Score/],
      ] as const
    ).map(([closedReason, words]): [string, Partial<Approval>, RegExp] => [
      `closed: ${closedReason}`,
      { ...over, status: 'withdrawn', closedReason },
      words,
    ]),
    [
      'a yes that crossed a rule set to Never',
      { ...over, status: 'withdrawn', closedReason: 'rule_never', delivery: 'not_pending' },
      /^Your rule for this is “Never” now/,
    ],
    ['a late answer', { ...over, delivery: 'not_pending' }, new RegExp(TOO_LATE)],
  ])('%s', (_name, state, words) => {
    const { text } = show(scoreApproval(state))
    expect(screen.getByRole('status').textContent).toMatch(words)
    expect(screen.queryAllByRole('button')).toEqual([])
    expect(text()).not.toMatch(/approved|needs you|Waits until/i)
  })
})

test('while an answer is on its way the card says only that', () => {
  show(scoreApproval(), true)
  expect(screen.getByRole('status').textContent).toBe('Sending…')
  for (const item of screen.getAllByRole<HTMLButtonElement>('button'))
    expect(item.disabled).toBe(true)
})

test('two cards at once: each answers its own', () => {
  const first = show(scoreApproval())
  const second = show(scoreApproval({ id: 'a2', command: 'make deploy' }))
  fireEvent.click(
    within(screen.getByRole('group', { name: 'a2' })).getByRole('button', { name: 'Approve' }),
  )
  expect(first.decide).not.toHaveBeenCalled()
  expect(second.decide.mock.calls).toEqual([['once']])
})

const words = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 60 }),
  fc.constantFrom('', ' ', 'a; b', 'Warnings: one; two.', 'x\ny', '\u202erm\u200b'),
)
const anyApproval = fc
  .record({
    title: fc.oneof(
      words,
      fc.constantFrom('Run a command on this computer', 'Use a tool of an outside server'),
    ),
    command: fc.oneof(words, fc.string({ maxLength: 2_100, minLength: 1_500 })),
    description: words,
    choices: fc.subarray<ApprovalChoice>(['once', 'session', 'always', 'deny']),
    actionable: fc.boolean(),
    status: fc.constantFrom<Approval['status']>(
      ...(['pending', 'approved', 'denied', 'expired', 'withdrawn', 'unknown'] as const),
    ),
    delivery: fc.constantFrom<Approval['delivery']>(
      ...(['none', 'intent', 'delivering', 'applied', 'failed', 'not_pending', 'unknown'] as const),
    ),
    grant: fc.option(words, { nil: undefined }),
    sandbox: fc.option(
      fc.record({
        kind: fc.constantFrom('docker', 'local', 'desk', 'shared-desk', null),
        network: fc.boolean(),
        folder: fc.option(words),
      }),
      { nil: undefined },
    ),
  })
  .map((over) => scoreApproval(over))

test('R3-16a: the whole call is always on the card, and Approve only beside call, place and reasons', () => {
  let drawn = 0
  fc.assert(
    fc.property(anyApproval, fc.boolean(), (approval, busy) => {
      const { container } = show(approval, busy)
      try {
        expect(callOf(container) ?? '').toBe(approval.command)
        const reasons = container.querySelector('.score-approval-why')
        // No word of the reasons is lost, whatever they look like. The title and "Warnings:" may go: the head and the list say them.
        const said = (reasons?.textContent ?? '').replaceAll(/\s/g, '')
        for (const reason of approvalReasons(approval))
          expect(said).toContain(reason.replaceAll(/\s/g, ''))
        expect(screen.queryByRole('button', { name: /^Always$/ })).toBeNull()
        if (approve() || screen.queryByRole('button', { name: 'Always for this job' })) {
          drawn += 1
          expect(approval.command.trim()).not.toBe('')
          expect(approval.sandbox?.kind).toBeTruthy()
          expect(reasons?.textContent?.trim()).toBeTruthy()
          const place = container.querySelector('.score-approval-place')!
          const { kind, network, folder } = approval.sandbox!
          // A browser has a way out of its own and sees no folder, so only its name is true of it.
          if (kind === 'desk' || kind === 'shared-desk')
            expect(place.textContent).toMatch(
              kind === 'desk'
                ? /In the browser on its own screen$/
                : /In the shared browser, with your sign-ins$/,
            )
          else {
            expect(place.textContent).toContain(network ? 'network on' : 'network off')
            expect(place.textContent).toContain(folder ?? 'no folder')
          }
        }
      } finally {
        cleanup()
      }
    }),
    { numRuns: 200 },
  )
  expect(drawn).toBeGreaterThan(5)
})

test('R3-16c: no answer is said to have counted before the server said so', () => {
  fc.assert(
    fc.property(anyApproval, fc.boolean(), (approval, busy) => {
      // The server's own words may hold any of these; only the card's are looked at.
      const { container } = show({ ...approval, decision: null }, busy)
      try {
        const outcome = container.querySelector('.score-approval-outcome')?.textContent ?? ''
        expect(outcome).not.toMatch(/approved|you (didn’t )?allow|done|finished/i)
        if (busy) expect(outcome).toBe('Sending…')
      } finally {
        cleanup()
      }
    }),
    { numRuns: 150 },
  )
})
