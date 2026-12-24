import type { Approval, ApprovalChoice, Message } from '@score/contract'
import fc from 'fast-check'
import { expect, test } from 'vitest'
import { answerWords, endedWords, foldWords, leavesLine, requestRuns } from './approval-lines.ts'
import {
  afterAnswer,
  allowAll,
  byAge,
  moved,
  queueOf,
  requestState,
  rowShowsAll,
  shortCommand,
} from './approval-queue.ts'
import { approvalNeedsYou } from './room-model.ts'
import { approval as asked } from './RoomRequests-helpers.tsx'

const at = (n: number) => new Date(Date.UTC(2026, 11, 23, 9, 0, n)).toISOString()
const ask = (n: number, over: Partial<Approval> = {}): Approval => ({
  ...asked,
  id: `a${n}`,
  command: `make step-${n}`,
  createdAt: at(n),
  ...over,
})
const over = (choice: ApprovalChoice, by: 'you' | 'elsewhere' | 'guardian' | 'rule') => ({
  phase: 'decided' as const,
  status: choice === 'deny' ? ('denied' as const) : ('approved' as const),
  actionable: false,
  decision: { choice, by, at: at(59) },
})

/** What may happen to a request, and what it is then. */
const HAPPENS = {
  allowed: [{ ...over('once', 'you'), delivery: 'applied' as const }, 'allowed'],
  always: [{ ...over('always', 'you'), delivery: 'applied' as const }, 'allowed'],
  refused: [{ ...over('deny', 'you'), delivery: 'applied' as const }, 'refused'],
  sent: [{ delivery: 'delivering' as const }, 'sending'],
  failed: [{ delivery: 'failed' as const }, 'waiting'],
  allowedElsewhere: [over('once', 'elsewhere'), 'allowed'],
  refusedElsewhere: [over('deny', 'elsewhere'), 'refused'],
  answeredLate: [{ ...over('once', 'elsewhere'), delivery: 'not_pending' as const }, 'allowed'],
  expired: [{ phase: 'expired' as const, status: 'expired' as const, actionable: false }, 'ended'],
  stopped: [
    { phase: 'withdrawn' as const, status: 'withdrawn' as const, closedReason: 'stopped' as const },
    'ended',
  ],
  tooLate: [{ delivery: 'not_pending' as const, actionable: false }, 'ended'],
  unknown: [{ delivery: 'unknown' as const, actionable: false }, 'ended'],
} satisfies Record<string, [Partial<Approval>, string]>
type What = keyof typeof HAPPENS

test('U1-20a: any order of arriving and ending shows one card, the count, the lines, and loses nothing', () => {
  const events = fc.array(
    fc.record({
      who: fc.nat(11),
      what: fc.oneof(
        { weight: 2, arbitrary: fc.constant('arrives' as const) },
        { weight: 1, arbitrary: fc.constantFrom(...(Object.keys(HAPPENS) as What[])) },
      ),
    }),
    { maxLength: 60 },
  )
  let many = 0
  fc.assert(
    fc.property(events, fc.option(fc.nat(11)), (list, step) => {
      const now = new Map<number, { approval: Approval; is: string }>()
      for (const { who, what } of list) {
        const known = now.get(who)
        if (what === 'arrives') {
          if (!known) now.set(who, { approval: ask(who), is: 'waiting' })
        } else if (known && ['waiting', 'sending'].includes(known.is)) {
          const [patch, is] = HAPPENS[what]
          now.set(who, { approval: { ...ask(who), ...patch }, is })
        }
      }
      const all = [...now.values()]
      const of = (...is: string[]) =>
        all
          .filter((item) => is.includes(item.is))
          .map(({ approval }) => approval.id)
          .toSorted()
      const approvals = all.map(({ approval }) => approval)
      const waiting = approvals.filter(approvalNeedsYou).toSorted(byAge)
      if (waiting.length > 1) many += 1

      expect(waiting.map(({ id }) => id).toSorted()).toEqual(of('waiting'))
      const queue = queueOf(waiting, null)
      expect(queue?.current).toBe(waiting[0])
      expect(queue?.others.length ?? 0).toBe(Math.max(0, waiting.length - 1))
      // Stepping changes which one is whole, never which ones wait.
      const stepped = queueOf(waiting, step === null ? null : `a${step}`)
      if (stepped) expect([stepped.current, ...stepped.others].toSorted(byAge)).toEqual(waiting)
      expect(
        approvals
          .filter(leavesLine)
          .map(({ id }) => id)
          .toSorted(),
      ).toEqual(of('refused', 'ended'))
      // Every one of them has its words in the record.
      for (const { approval, is } of all) {
        expect(requestState(approval)).toBe(is)
        expect(answerWords(approval)).not.toBe('')
        // Nobody refused what ended by itself, and nothing says so.
        if (is === 'ended') expect(answerWords(approval)).not.toMatch(/allow|refus/i)
      }
    }),
    { numRuns: 500 },
  )
  expect(many).toBeGreaterThan(50)
})

test('a request is in exactly one state, whatever the server sends', () => {
  fc.assert(
    fc.property(
      fc.record({
        phase: fc.constantFrom<Approval['phase']>(
          'guardian_evaluating',
          'human_pending',
          'decided',
        ),
        status: fc.constantFrom<Approval['status']>(
          ...(['pending', 'approved', 'denied', 'expired', 'withdrawn', 'unknown'] as const),
        ),
        delivery: fc.constantFrom<Approval['delivery']>(
          ...(['none', 'intent', 'applied', 'not_pending', 'failed', 'unknown'] as const),
        ),
        decision: fc.option(
          fc.record({
            choice: fc.constantFrom<ApprovalChoice>('once', 'session', 'always', 'deny'),
            by: fc.constantFrom('you', 'guardian', 'elsewhere', 'timeout', 'rule'),
            at: fc.constant(at(1)),
          }),
        ),
      }),
      (patch) => {
        const approval = ask(1, patch as Partial<Approval>)
        const state = requestState(approval)
        // Allowed only on somebody's yes, and refused only on somebody's no.
        if (state === 'allowed')
          expect(approval.status === 'approved' || approval.decision?.choice !== 'deny').toBe(true)
        if (state === 'refused')
          expect(approval.status === 'denied' || approval.decision?.choice === 'deny').toBe(true)
        if (approval.delivery === 'unknown' && approval.decision?.by === 'you')
          expect(state).toBe('ended')
        if (state === 'ended') expect(endedWords(approval)).not.toBe('')
      },
    ),
  )
})

test('NEW U5-1z: a yes that crossed a rule set to Never leaves a line that says so, never “allowed”', () => {
  const approval = ask(1, {
    ...HAPPENS.tooLate[0],
    status: 'withdrawn',
    closedReason: 'rule_never',
  })
  expect(requestState(approval)).toBe('ended')
  expect(endedWords(approval)).toBe('Your rule for this is “Never” now, so it wasn’t done')
  expect(answerWords(approval)).not.toContain('allowed')
})

test('after an answer the next in line comes, and after the last one the oldest', () => {
  const list = [ask(1), ask(2), ask(3)]
  expect([1, 2, 3, 9].map((n) => afterAnswer(list, `a${n}`))).toEqual([null, 'a3', null, null])
})

test('only new ones at the end leave every button where it was', () => {
  expect(moved(['a', 'b'], ['a', 'b', 'c'])).toBe(false)
  expect(moved(['a', 'b'], ['b'])).toBe(true)
  expect(moved(['a'], [])).toBe(true)
  expect(moved(['b'], ['a', 'b'])).toBe(true)
})

test('U1-20c: Allow stands on a row only when the row shows every letter the card would', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 90 }), (command) => {
      if (rowShowsAll(ask(1, { command }))) {
        expect(shortCommand({ command, title: '' })).toBe(command)
        expect(command).not.toMatch(/[\n\t\p{C}]/u)
        expect(command.length).toBeLessThanOrEqual(60)
      }
    }),
  )
  expect(rowShowsAll(ask(1))).toBe(true)
  expect(rowShowsAll(ask(1, { command: 'ls\nrm -rf build' }))).toBe(false)
  expect(rowShowsAll(ask(1, { command: 'cat a\u202Etxt' }))).toBe(false)
  expect(rowShowsAll(ask(1, { command: '' }))).toBe(false)
  expect(rowShowsAll(ask(1, { origin: 'score-agent' }))).toBe(false)
})

const scoreAsk = (n: number, more: Partial<Approval> = {}) =>
  ask(n, {
    origin: 'score-agent',
    title: 'Run a command in the sandbox',
    description: 'Run a command in the sandbox\nIt changes files.',
    choices: ['once', 'session', 'deny'],
    sandbox: { kind: 'docker', network: false, folder: '/work' },
    grant: 'Any command in the sandbox without the network',
    ...more,
  })

test('U1-20d: "Allow all" only for one agent’s requests that the server covers with the same words', () => {
  const alike = [scoreAsk(1), scoreAsk(2), scoreAsk(3)]
  expect(allowAll(alike)).toEqual(alike)
  expect(allowAll([scoreAsk(1)])).toBeNull()
  const other: Partial<Approval>[] = [
    { agentId: 'reviewer' },
    { subagentId: 's1' },
    { title: 'Open a web page' },
    { grant: 'One other thing' },
    { grant: undefined },
    { choices: ['once', 'deny'] },
    { choices: ['session', 'deny'] },
    { actionable: false },
    { delivery: 'failed' },
    { sandbox: undefined },
    { origin: 'score-run' },
  ]
  for (const patch of other) {
    expect(allowAll([...alike, scoreAsk(4, patch)])).toBeNull()
    expect(allowAll([scoreAsk(4, patch), ...alike])).toBeNull()
  }
  // A Hermes request doesn't say what a wider yes would cover, so it is never offered.
  expect(allowAll([ask(1), ask(2)])).toBeNull()
})

const message = (id: string, requests: string[], jobId = 'j', text = false): Message => ({
  id,
  roomId: 'room-1',
  jobId,
  author: { kind: 'agent', agentId: 'builder' },
  to: [],
  parts: [
    ...(text ? [{ kind: 'text' as const, text: 'Working on it.' }] : []),
    ...requests.map((approvalId) => ({ kind: 'approval' as const, approvalId })),
  ],
  createdAt: at(1),
  streaming: false,
  refs: [],
})

test('messages in a row that hold only requests share one place; words or another job end the row', () => {
  const runs = requestRuns([
    message('m1', ['a1']),
    message('m2', ['a2']),
    message('m3', [], 'j', true),
    message('m4', ['a4'], 'j', true),
    message('m5', ['a5']),
    message('m6', ['a6'], 'k'),
    message('m7', ['a7'], 'k'),
  ])
  expect([...runs]).toEqual([
    ['m1', ['a1', 'a2']],
    ['m4', ['a4']],
    ['m5', ['a5']],
    ['m6', ['a6', 'a7']],
  ])
})

test('a fold counts who refused and what merely ended', () => {
  const refused = (n: number, by: 'you' | 'rule' = 'you') => ask(n, over('deny', by))
  const ended = ask(9, { status: 'expired', phase: 'expired' })
  expect(foldWords([refused(1), refused(2), refused(3)])).toBe('You didn’t allow 3 requests')
  expect(foldWords([refused(1), refused(2, 'rule'), ended])).toBe(
    'You didn’t allow 1 request, 1 not allowed by others, 1 no longer waiting',
  )
  expect(foldWords([refused(1, 'rule'), refused(2, 'rule')])).toBe('2 requests not allowed')
  expect(foldWords([ended, ended])).toBe('2 requests no longer waiting')
})
