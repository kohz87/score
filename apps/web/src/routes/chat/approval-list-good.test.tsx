import type { Approval, ApprovalList } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { unsentTicks, type ListPress } from './approval-list-model.ts'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'

// "Next time, my Allow in Score answers this same question" (decision 228): off by default, with the password, at a computer.

afterEach(() => {
  cleanup()
  unsentTicks.clear()
  vi.restoreAllMocks()
})
const TICK = 'Next time, my Allow in Score answers this same question'
const options = [
  { value: 'ALLOW_ONCE', label: 'Allow once', always: false },
  { value: 'ALLOW_TOOL_ALWAYS', label: 'Always allow', always: true },
  { value: 'DENY_ONCE', label: 'Deny', always: false },
]
const asked = (remember: ApprovalList['remember']): Approval => ({
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'lead', cwd: null, choices: ['once', 'deny'] },
  ...{ title: 'Gmail asks about 2 calls', command: '{}', description: 'Gmail asks about 2 calls' },
  ...{ createdAt: '2026-12-25T08:00:00.000Z', expiresAt: '2026-12-25T09:00:00.000Z' },
  ...{ decision: null, delivery: 'none', blocking: null, refs: [], grant: null },
  sandbox: { kind: 'docker', network: false, folder: null },
  list: {
    ...{ asks: 'server', server: 'Gmail', tool: 'trash_thread', next: null, serverAsksToo: false },
    fields: [
      { kind: 'choice', key: 'approval_choice', label: 'Your choice', required: true, options },
    ],
    remember,
    calls: [1, 2].map((n) => ({
      ...{ n, names: [], args: [], shown: '{}', said: 'Move it?', listed: true },
      ...{ ticked: null, state: 'waiting', note: null },
    })),
  },
})
function show(approval: Approval, error: string | null = null) {
  const decide = vi.fn<(choice: string, answer?: ListPress) => void>()
  render(<ScoreApprovalParts {...{ approval, agentName: 'lead', busy: false, error, decide }} />)
  return decide
}
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const OPEN = { open: ['what', 'who'] }

test('it is off, and a press without it keeps nothing', () => {
  const decide = show(asked(OPEN))
  const tick = screen.getByRole<HTMLInputElement>('checkbox', { name: TICK })
  expect(tick.checked).toBe(false)
  expect(screen.queryByLabelText('Security password')).toBeNull()
  fireEvent.click(button('Allow once (2)'))
  expect(decide.mock.calls).toEqual([
    ['once', { ticked: [1, 2], answer: { approval_choice: 'ALLOW_ONCE' } }],
  ])
})

test('with it only the yes for once can be pressed, and only with the password', () => {
  const decide = show(asked(OPEN))
  fireEvent.click(screen.getByRole('checkbox', { name: TICK }))
  expect(button('Allow once (2)').disabled).toBe(true)
  expect(button('Refuse').disabled).toBe(false)
  // What it means stands there before the password can be given.
  expect(document.body.textContent).toContain(
    'Only when it is word for word the same; just the name or subject and the sender may be another. You can take this back in Connectors.',
  )
  fireEvent.change(screen.getByLabelText('Security password'), { target: { value: 'made up' } })
  expect(button('Always allow (2)').disabled).toBe(true)
  fireEvent.click(button('Allow once (2)'))
  expect(decide.mock.calls).toEqual([
    [
      'once',
      {
        ...{ ticked: [1, 2], answer: { approval_choice: 'ALLOW_ONCE' } },
        ...{ remember: true, password: 'made up' },
      },
    ],
  ])
})

test('it isn’t there on a phone, and not where the server’s question can’t be kept', () => {
  show(asked(null))
  expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull()
  cleanup()
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16) Mobile')
  show(asked(OPEN))
  expect(screen.queryByRole('checkbox', { name: TICK })).toBeNull()
  expect(button('Allow once (2)').disabled).toBe(false)
})

test('after an answer that didn’t get through, what was left out is still left out', () => {
  unsentTicks.set('a1', [2])
  const decide = show(asked(OPEN), 'That password isn’t right.')
  fireEvent.click(button('Allow once (1)'))
  expect(decide.mock.calls[0]![1]).toMatchObject({ ticked: [2] })
})

test('the words that only the server reads wait in one closed part, all of them', () => {
  show(asked(null))
  const part = document.querySelector<HTMLDetailsElement>('.score-list-sent')!
  expect(part.open).toBe(false)
  expect(part.querySelector('summary')!.textContent).toBe('What Gmail is sent')
  expect([...part.querySelectorAll('li li')].map(({ textContent }) => textContent)).toEqual([
    ...['Allow once: ALLOW_ONCE', 'Always allow: ALLOW_TOOL_ALWAYS', 'Deny: DENY_ONCE'],
  ])
  expect(part.textContent).toContain('Your choice: approval_choice')
  const card = document.body.cloneNode(true) as HTMLElement
  card.querySelector('.score-list-sent')!.remove()
  expect(card.textContent).toContain('Gmail: Your choice')
  expect(card.textContent).not.toMatch(/[a-z]_[a-z]/i)
})
