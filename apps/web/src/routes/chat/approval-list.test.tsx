import type { Approval, ApprovalList, ListAnswer, ServerOption } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { allowAll } from '../../bold/room/approval-queue.ts'
import { ListResult } from './ApprovalList.tsx'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'

// RT.R3-31: one card for several calls, and what a connector's server asks.

afterEach(cleanup)

type Call = ApprovalList['calls'][number]
const call = (n: number, over: Partial<Call> = {}): Call => ({
  ...{ n, names: [{ what: `Mail ${n}`, who: 'Shop', when: '2026-12-23' }], args: [] },
  shown: `{"id":"${n}"}`,
  ...{ said: null, listed: true, ticked: null, state: 'waiting', note: null, ...over },
})
const list = (over: Partial<ApprovalList> = {}): ApprovalList => ({
  ...{ asks: 'score', server: 'Gmail', tool: 'trash_thread', fields: [], next: null },
  ...{ serverAsksToo: false, remember: null, calls: [1, 2, 3].map((n) => call(n)), ...over },
})
const question = (of: ApprovalList, over: Partial<Approval> = {}): Approval => ({
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'lead', cwd: null, choices: ['once', 'deny'] },
  title: 'Move 3 conversations to the trash',
  command: '{"tool":"trash_thread"}',
  description: 'Move 3 conversations to the trash\nThe agent asks first for this tool.',
  ...{ createdAt: '2026-12-25T08:00:00.000Z', expiresAt: '2026-12-25T09:00:00.000Z' },
  ...{ decision: null, delivery: 'none', blocking: null, refs: [], grant: null },
  sandbox: { kind: 'docker', network: false, folder: null },
  list: of,
  ...over,
})
function show(approval: Approval) {
  const decide = vi.fn<(choice: string, answer?: ListAnswer) => void>()
  const drawn = render(
    <ScoreApprovalParts {...{ approval, agentName: 'lead', busy: false, error: null, decide }} />,
  )
  return { decide, ...drawn }
}
const buttons = () => screen.getAllByRole('button').map((button) => button.textContent)
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))

test('the number on the button is the number of ticks, and exactly those are allowed', () => {
  fc.assert(
    fc.property(fc.uniqueArray(fc.integer({ min: 1, max: 9 }), { maxLength: 9 }), (out) => {
      const calls = Array.from({ length: 9 }, (_, at) => call(at + 1))
      const { decide, unmount } = show(question(list({ calls })))
      const boxes = screen.getAllByRole('checkbox')
      for (const n of out) fireEvent.click(boxes[n - 1]!)
      const left = calls.map(({ n }) => n).filter((n) => !out.includes(n))
      const allow = screen.getByRole('button', { name: `Allow ${left.length}` })
      fireEvent.click(allow)
      if (left.length === 0) expect(decide).not.toHaveBeenCalled()
      else expect(decide.mock.calls).toEqual([['once', { ticked: left }]])
      unmount()
    }),
    { numRuns: 25 },
  )
})

test('Refuse is for all of it, whatever is ticked', () => {
  const { decide } = show(question(list()))
  fireEvent.click(screen.getAllByRole('checkbox')[1]!)
  press('Refuse')
  expect(decide.mock.calls).toEqual([['deny']])
})

test('“the next ones” is offered with its number, and never first', () => {
  const { decide } = show(question(list({ calls: [call(1)], next: 25, serverAsksToo: true })))
  expect(buttons()).toEqual([
    'Allow 1',
    'Allow this and the next ones like it in this answer',
    'Refuse',
  ])
  expect(document.body.textContent).toContain(
    'up to 25 more that differ only in what they are about',
  )
  expect(document.body.textContent).toContain('Gmail may still ask you itself')
  press(/next ones/)
  expect(decide.mock.calls).toEqual([['once', { ticked: [1], next: true }]])
})

const option = (value: string, label: string): ServerOption => ({
  ...{ value, label, always: /ALWAYS/.test(value) },
})
const choice = (...options: ServerOption[]): ApprovalList['fields'] => [
  { kind: 'choice', key: 'approval_choice', label: 'Your choice', required: true, options },
]

test('the server’s words stand as its own, its choices are the buttons, and “always” isn’t first', () => {
  const { decide } = show(
    question(
      list({
        ...{ asks: 'server', calls: [call(1, { said: 'Move <b>this</b> to the trash?' })] },
        fields: choice(
          ...[option('ALLOW_ONCE', 'Allow once'), option('ALLOW_TOOL_ALWAYS', 'Always allow')],
          option('DENY_ONCE', 'Deny'),
        ),
      }),
    ),
  )
  expect(buttons()).toEqual(['Allow once', 'Always allow', 'Refuse'])
  expect(document.querySelector('.score-list-said')!.textContent).toBe(
    'Gmail asks: Move <b>this</b> to the trash?',
  )
  expect(document.querySelector('.score-list-said q b')).toBeNull()
  press('Allow once')
  expect(decide.mock.calls).toEqual([
    ['once', { ticked: [1], answer: { approval_choice: 'ALLOW_ONCE' } }],
  ])
})

test('where a server offers only “always”, Refuse stands first', () => {
  show(
    question(
      list({
        ...{ asks: 'server', calls: [call(1, { said: 'Allow?' })] },
        fields: choice(option('ALLOW_TOOL_ALWAYS', 'Always allow')),
      }),
    ),
  )
  expect(buttons()).toEqual(['Refuse', 'Always allow'])
})

test('a small form starts empty, and nothing goes before it fits', () => {
  const { decide } = show(
    question(
      list({
        ...{ asks: 'server', calls: [call(1, { said: 'Which one?' })] },
        fields: [
          { kind: 'yes_no', key: 'sure', label: 'Sure', required: true },
          {
            kind: 'number',
            key: 'days',
            label: 'Days',
            required: true,
            whole: true,
            min: 1,
            max: 9,
          },
          { kind: 'text', key: 'why', label: 'Why', required: false, min: 0, max: 20 },
        ],
      }),
    ),
  )
  const send = screen.getByRole<HTMLButtonElement>('button', { name: 'Send' })
  expect(send.disabled).toBe(true)
  expect(screen.getByLabelText<HTMLSelectElement>('Sure').value).toBe('')
  fireEvent.change(screen.getByLabelText('Sure'), { target: { value: 'no' } })
  fireEvent.change(screen.getByLabelText('Days'), { target: { value: '12' } })
  expect(send.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText('Days'), { target: { value: '3' } })
  fireEvent.click(send)
  expect(decide.mock.calls).toEqual([['once', { ticked: [1], answer: { sure: false, days: 3 } }]])
})

test('the result says how many were done, and why not', () => {
  const calls = Array.from({ length: 9 }, (_, at) =>
    call(at + 1, at < 7 ? { state: 'done' } : { state: 'refused', note: 'It is on hold.' }),
  )
  const { container } = render(<ListResult approval={question(list({ calls }))} />)
  expect(screen.getByRole('status').textContent).toBe('7 of 9 done, 2 refused by Gmail')
  expect(container.textContent).toContain('Gmail says “It is on hold.”')
})

test('“Allow all” never answers a card with a list or a server’s question', () => {
  const grant = 'The tool'
  const more = { grant, choices: ['once', 'session', 'deny'] as Approval['choices'] }
  const one = (id: string, of: ApprovalList) => question(of, { id, ...more })
  const single = list({ calls: [call(1)] })
  expect(allowAll([one('a', single), one('b', single)])).toHaveLength(2)
  expect(allowAll([one('a', single), one('b', list())])).toBeNull()
  expect(allowAll([one('a', single), one('b', list({ ...single, asks: 'server' }))])).toBeNull()
})
