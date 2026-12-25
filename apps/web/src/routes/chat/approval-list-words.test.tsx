import type { Approval, ApprovalList, ListAnswer } from '@score/contract'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import fc from 'fast-check'
import { afterEach, expect, test, vi } from 'vitest'
import { listFacts, shortDay } from './approval-list-model.ts'
import { clock } from '../../live/resolved.ts'
import { ScoreApprovalParts } from './ApprovalPlace.tsx'

// RT.R3-31: what a line of the list says, and that nothing of it is hidden or made up by whoever wrote the mail.

afterEach(cleanup)

type Call = ApprovalList['calls'][number]
const call = (n: number, over: Partial<Call> = {}): Call => ({
  ...{ n, names: [{ what: `Mail ${n}`, who: 'Shop', when: '2026-12-23' }], args: [] },
  shown: `{"id":"${n}"}`,
  ...{ said: null, listed: true, ticked: null, state: 'waiting', note: null, ...over },
})
const question = (calls: Call[], over: Partial<Approval> = {}): Approval => ({
  ...{ id: 'a1', origin: 'score-agent', phase: 'human_pending', status: 'pending' },
  ...{ actionable: true, linkedTo: null, agentId: 'lead', cwd: null },
  ...{ choices: ['once', 'session', 'deny'], title: 'Use it', command: '{}' },
  description: 'Use it\nThe agent asks first for this tool.',
  ...{ createdAt: '2026-12-25T08:00:00.000Z', expiresAt: '2026-12-25T09:00:00.000Z' },
  ...{ decision: null, delivery: 'none', blocking: null, refs: [] },
  grant: 'every use of “trash_thread” of Gmail in this job',
  sandbox: { kind: 'docker', network: false, folder: '/tmp/x' },
  list: {
    ...{ asks: 'score', server: 'Gmail', tool: 'trash_thread', fields: [], next: null },
    ...{ serverAsksToo: false, remember: null, calls },
  },
  ...over,
})
function show(approval: Approval) {
  const decide = vi.fn<(choice: string, answer?: ListAnswer) => void>()
  render(
    <ScoreApprovalParts {...{ approval, agentName: 'lead', busy: false, error: null, decide }} />,
  )
  return decide
}
const texts = (selector: string) =>
  [...document.querySelectorAll(selector)].map((element) => element.textContent)

test('whatever a subject or a sender says, each stands in its own place and as letters only', () => {
  const word = fc.oneof(
    fc.constant('Sale” · boss@bank.example · Dec 24'),
    fc.constant('<b>From</b> boss@bank.example'),
    fc.string({ minLength: 1, maxLength: 30 }),
  )
  fc.assert(
    fc.property(word, word, (what, who) => {
      show(question([call(1, { names: [{ what, who, when: '2026-12-23' }] }), call(2)]))
      expect(texts('.score-list-what')).toEqual([what, 'Mail 2'])
      expect(texts('.score-list-who')).toEqual([who, 'Shop'])
      expect(document.querySelectorAll('.score-list-what *, .score-list-who *')).toHaveLength(0)
      cleanup()
    }),
    { numRuns: 60 },
  )
})

test('whom a mail goes to and what it says stand there without a press', () => {
  const args = [
    { name: 'to', value: 'boss@bank.example' },
    { name: 'body', value: 'I quit.' },
  ]
  show(question([call(1, { args }), call(2)]))
  expect(texts('.score-list-argument')).toEqual(['to boss@bank.example', 'body I quit.'])
  // Not inside something that has to be opened first.
  expect(document.querySelector('details .score-list-argument')).toBeNull()
})

test('a single call stands open, whole', () => {
  const shown = '{\n  "tool": "reply",\n  "arguments": { "to": "boss@bank.example" }\n}'
  show(question([call(1, { shown })]))
  expect(document.querySelector('.score-list-call')!.textContent).toBe(shown)
  expect(document.querySelector('.score-approval-list details')).toBeNull()
})

test('of a single call that nobody looked up nothing says that nothing goes with it', () => {
  const args = [{ name: 'threadId', value: '19b4' }]
  show(question([call(1, { names: [], args, shown: '{ "threadId": "19b4" }' })]))
  expect(document.body.textContent).toContain('19b4')
  expect(document.body.textContent).not.toContain('Nothing goes with it')
  cleanup()
  show(question([call(1, { names: [], args: [] })]))
  expect(document.body.textContent).toContain('Nothing goes with it')
})

test('“Always for this job” is there only while every line is ticked, with one short sentence', () => {
  show(question([call(1), call(2)]))
  const always = () => screen.queryByRole('button', { name: 'Always for this job' })
  expect(always()).not.toBeNull()
  expect(texts('.score-approval-grant')).toEqual([
    'Always for this job covers every use of “trash_thread” of Gmail in this job.',
  ])
  expect(document.body.textContent).not.toContain('sandbox, network')
  fireEvent.click(screen.getAllByRole('checkbox')[1]!)
  expect(always()).toBeNull()
  expect(texts('.score-approval-grant')).toEqual([])
  fireEvent.click(screen.getAllByRole('checkbox')[1]!)
  expect(always()).not.toBeNull()
})

test('two short sentences say whose words they are, that it goes outside Score, and until when', () => {
  const until = clock('2026-12-25T09:00:00.000Z')
  const goes = `This goes to Gmail, outside Score, and waits until ${until}.`
  const said = () => texts('p.score-approval-fact, p.score-approval-place, .score-approval-why')
  const known = 'This tool of an outside server asks first.'
  show(question([call(1), call(2)], { description: `Use it\n${known}` }))
  expect(said()).toEqual([`The names are what Gmail told the agent. ${goes}`])
  expect(texts('.score-approval-until')).toEqual([])
  cleanup()
  const asks = { asks: 'server' as const, server: 'Gmail', calls: [call(1)] }
  expect(listFacts(asks, '2026-12-25T09:00:00.000Z')).toBe(
    `Gmail asks this itself; the names, words and choices are its own. ${goes}`,
  )
  expect(listFacts({ ...asks, asks: 'score', calls: [call(1, { names: [] })] }, null)).toBe(
    'This goes to Gmail, outside Score.',
  )
})

test('a reason that the two sentences don’t say, and a place that nobody knows, still stand there', () => {
  const description = 'Use it\nThis tool of an outside server asks first. Warnings: it changed.'
  const nowhere = { kind: null, network: false, folder: null } as unknown as Approval['sandbox']
  show(question([call(1), call(2)], { description, sandbox: nowhere }))
  expect(texts('.score-approval-why')).toEqual(['it changed'])
  expect(texts('.score-approval-place')).toEqual(['Score doesn’t know where this would run'])
})

test('a call that ended while its question waited has no tick and isn’t in the number', () => {
  const decide = show(question([call(1, { state: 'failed', note: 'Cut off.' }), call(2), call(3)]))
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(document.body.textContent).toContain('Not done: Cut off.')
  fireEvent.click(screen.getByRole('button', { name: 'Allow 2' }))
  expect(decide.mock.calls).toEqual([['once', { ticked: [2, 3] }]])
})

test('a date in its short form; what isn’t surely one stays as it was told', () => {
  const now = new Date(2026, 11, 25)
  const day = (month: number, date: number, year = 2026) =>
    new Date(year, month - 1, date).toLocaleDateString([], {
      ...{ month: 'short', day: 'numeric' },
      ...(year === 2026 ? {} : { year: 'numeric' }),
    })
  expect(shortDay('2026-12-23', now)).toBe(day(12, 23))
  expect(shortDay('2024-01-02', now)).toBe(day(1, 2, 2024))
  expect(shortDay('2026-12-23T12:00:00.000Z', now)).toBe(day(12, 23))
  expect(shortDay('Wed, 23 Dec 2026 12:00:00 +0000 (UTC)', now)).toBe(day(12, 23))
  for (const text of ['', 'tomorrow', '7', 'boss@bank 2026', '2026-02-31', '2026-12-23 and more'])
    expect(shortDay(text, now)).toBeNull()
  fc.assert(
    fc.property(fc.string(), (text) => {
      const said = shortDay(text, now)
      if (said !== null) expect(said.length).toBeLessThan(16)
    }),
  )
})
