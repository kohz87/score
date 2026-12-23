import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { AgentQuestion, Approval, CodeAsk, Exchange, Job, TaskSummary } from '@score/contract'
import { approvalNeedsYou, needsYou } from '../room/room-model.ts'
import { blockedTask } from '../room/task-queries.ts'
import { questionNeedsYou } from '../../data/question-queries.ts'
import { homeRoom, needsSections, NO_CHAT, type NeedsInput } from './needs-model.ts'
import type { AskingRun } from './needs-runs.ts'

// Fixtures carry only the fields the rules read; the cast keeps each one short, as room-model.fixed-bugs-4 does.
const approval = (id: string, rooms: string[], open = true): Approval =>
  ({
    id,
    phase: open ? 'human_pending' : 'resolved',
    delivery: 'none',
    decision: null,
    status: open ? 'pending' : 'decided',
    // RT.R3-16: a Score agent's question waits for the person like any other; every second one here is one.
    origin: Number(id.slice(1)) % 2 === 0 ? 'score-agent' : 'gateway',
    refs: rooms.map((roomId) => ({ kind: 'room', roomId })),
  }) as unknown as Approval

const question = (id: string, roomId: string | null, pending = true): AgentQuestion =>
  ({
    id,
    roomId,
    jobId: null,
    status: pending ? 'pending' : 'answered',
    delivery: 'none',
  }) as unknown as AgentQuestion

const task = (
  id: string,
  roomId: string | null,
  blocked = true,
  hermesStatus = 'blocked',
): TaskSummary =>
  ({
    id,
    roomId,
    column: blocked ? 'needs_you' : 'working',
    badge: null,
    hermesStatus,
  }) as unknown as TaskSummary

const asking = (id: string, cards = 1): AskingRun => ({
  id,
  kind: 'workflow',
  briefId: `brief-${id}`,
  name: id,
  at: '2026-10-24T09:00:00.000Z',
  keys: Array.from({ length: cards }, (_, i) => `workflow:${id}:${i}`),
})

const exchange = (jobId: string, roomId: string, waiting = true): Exchange =>
  ({
    id: `x-${jobId}`,
    jobId,
    roomId,
    pause: {},
    state: waiting ? 'waiting_on_you' : 'running',
  }) as unknown as Exchange

const job = (
  id: string,
  roomId: string,
  state: Job['state'],
  reportBack: 'needs_ok' | 'not_confirmed' | null = null,
  over: { needsYou?: boolean; run?: string } = {},
): Job =>
  ({
    id,
    roomId,
    state,
    reportBack: reportBack ? { state: reportBack } : null,
    needsYou: over.needsYou ?? reportBack !== null,
    recipe: over.run ? { kind: 'workflow', ref: over.run } : null,
  }) as unknown as Job

const base = (over: Partial<NeedsInput> = {}): NeedsInput => ({
  teamId: 'team',
  roomIds: [],
  approvals: [],
  questions: [],
  tasks: [],
  jobsByRoom: {},
  exchanges: [],
  runs: [],
  asks: [],
  fenced: false,
  ...over,
})

const groupJobs = (jobs: readonly Job[]): Record<string, Job[]> =>
  jobs.reduce<Record<string, Job[]>>((acc, j) => {
    acc[j.roomId] = [...(acc[j.roomId] ?? []), j]
    return acc
  }, {})

// Generators: a small pool of ids so rooms collide, and nulls where a room may be missing.
const roomPick = fc.constantFrom('team', 'r1', 'r2', 'r3', 'r4')
const namedRooms = fc.array(fc.constantFrom('team', 'r1', 'r2', 'r3', 'r4', 'r9'), { maxLength: 3 })
const jobState = fc.constantFrom<Job['state']>(
  'open',
  'working',
  'waiting_on_you',
  'done',
  'closed',
)
const reportState = fc.constantFrom<'needs_ok' | 'not_confirmed' | null>(
  null,
  'needs_ok',
  'not_confirmed',
)
const runIds = ['a', 'b', 'c', 'd']

// Jobs, exchanges and runs as the server relates them: a job's `needsYou` is true exactly when it has a paused
// exchange or a report-back to allow, whatever its state.
const inputArb: fc.Arbitrary<NeedsInput> = fc
  .record({
    teamId: fc.option(fc.constant('team'), { nil: null, freq: 4 }),
    roomIds: fc.subarray(['r1', 'r2', 'r3'], { minLength: 0 }),
    approvals: fc
      .array(fc.tuple(namedRooms, fc.boolean()), { maxLength: 6 })
      .map((list) => list.map(([rooms, open], i) => approval(`a${i}`, rooms, open))),
    questions: fc
      .array(fc.tuple(fc.option(roomPick, { nil: null }), fc.boolean()), { maxLength: 5 })
      .map((list) => list.map(([roomId, pending], i) => question(`q${i}`, roomId, pending))),
    tasks: fc
      .array(
        fc.tuple(
          fc.option(roomPick, { nil: null }),
          fc.boolean(),
          fc.constantFrom('blocked', 'running'),
        ),
        { maxLength: 5 },
      )
      .map((list) =>
        list.map(([roomId, blocked, status], i) => task(`t${i}`, roomId, blocked, status)),
      ),
    // Which approval (by index) names which task.
    named: fc.array(fc.tuple(fc.nat(5), fc.nat(4)), { maxLength: 3 }),
    jobs: fc.array(
      fc.record({
        roomId: roomPick,
        state: jobState,
        reportBack: reportState,
        run: fc.option(fc.constantFrom(...runIds), { nil: undefined }),
        exchange: fc.option(fc.boolean(), { nil: undefined }),
      }),
      { maxLength: 8 },
    ),
    runs: fc
      .uniqueArray(fc.tuple(fc.constantFrom(...runIds), fc.integer({ min: 1, max: 3 })), {
        selector: ([id]) => id,
      })
      .map((list) => list.map(([id, cards]) => asking(id, cards))),
    asks: fc
      .array(fc.constantFrom('open', 'refused', 'expired', 'used'), { maxLength: 4 })
      .map((states) => states.map((state, i) => ({ id: `ask-${i}`, state }) as unknown as CodeAsk)),
    fenced: fc.boolean(),
  })
  .map(({ jobs, named, ...rest }) => ({
    ...rest,
    approvals: rest.approvals.map((a, i) => ({
      ...a,
      refs: [
        ...a.refs,
        ...named
          .filter(([n]) => n === i)
          .map(([, t]) => ({ kind: 'task' as const, taskId: `t${t}` })),
      ],
    })),
    jobsByRoom: groupJobs(
      jobs.map((j, i) =>
        job(`j${i}`, j.roomId, j.state, j.reportBack, {
          needsYou: j.reportBack !== null || j.exchange === true,
          ...(j.run ? { run: j.run } : {}),
        }),
      ),
    ),
    exchanges: jobs.flatMap((j, i) =>
      j.exchange === undefined ? [] : [exchange(`j${i}`, j.roomId, j.exchange)],
    ),
  }))

/** Every card the server's data asks for, worked out without the model. */
function expectedKeys(input: NeedsInput): string[] {
  const jobs = Object.values(input.jobsByRoom).flat()
  const open = jobs.filter((j) => j.state !== 'closed')
  return [
    ...input.approvals.filter(approvalNeedsYou).map((a) => `approval:${a.id}`),
    ...input.questions.filter(questionNeedsYou).map((q) => `question:${q.id}`),
    // A task only its pending approval holds up is that approval, not a second wait.
    ...input.tasks
      .filter(blockedTask)
      .filter(
        (t) =>
          t.hermesStatus === 'blocked' ||
          !input.approvals.some(
            (a) =>
              approvalNeedsYou(a) && a.refs.some((r) => r.kind === 'task' && r.taskId === t.id),
          ),
      )
      .map((t) => `task:${t.id}`),
    ...open.filter((j) => j.reportBack !== null).map((j) => `report-back:${j.id}`),
    ...input.exchanges
      .filter((e) => needsYou(e) && open.some((j) => j.id === e.jobId))
      .map((e) => `exchange:${e.id}`),
    // A run asks whatever became of its job, and whether or not it has one.
    ...input.runs.flatMap((r) => r.keys),
  ].sort()
}

const shownOnce = (items: readonly unknown[]) => new Set(items).size === items.length

test('an approval naming two rooms, no room, or only unlisted rooms still has one home', () => {
  const r = needsSections(
    base({
      roomIds: ['r2', 'r1'],
      approvals: [approval('a1', ['r1', 'r2']), approval('a2', []), approval('a3', ['r9', 'r8'])],
    }),
  )
  const rooms = r.sections.map((s) => [s.roomId, s.approvals.map((a) => a.id)])
  expect(rooms).toEqual([
    ['team', ['a2']],
    ['r1', ['a1']],
    ['r9', ['a3']],
  ])
  expect(r.total).toBe(3)
})

test('two approvals in two chats and a question in a direct chat all show, each once', () => {
  const r = needsSections(
    base({
      roomIds: ['r1', 'r2'],
      approvals: [approval('a1', ['r1']), approval('a2', ['r2'])],
      questions: [question('q1', null)],
    }),
  )
  expect(r.sections.map((s) => [s.roomId, s.keys.length])).toEqual([
    ['team', 1],
    ['r1', 1],
    ['r2', 1],
  ])
  expect(r.total).toBe(3)
})

test('nothing waiting gives no sections, and the fence alone adds one', () => {
  expect(needsSections(base({ roomIds: ['r1'] }))).toEqual({ sections: [], asks: [], total: 0 })
  expect(needsSections(base({ roomIds: ['r1'], fenced: true })).total).toBe(1)
})

test('a closed job asks for nothing but its run’s cards', () => {
  const r = needsSections(
    base({
      roomIds: ['r1'],
      jobsByRoom: { r1: [job('j1', 'r1', 'closed', 'needs_ok', { run: 'a' })] },
      exchanges: [exchange('j1', 'r1')],
      runs: [asking('a', 2)],
    }),
  )
  expect(r.sections.map((s) => [s.roomId, s.keys, s.runJobs.map((j) => j.id)])).toEqual([
    ['r1', ['workflow:a:0', 'workflow:a:1'], ['j1']],
  ])
  expect(r.total).toBe(2)
})

test('a run lives on its open job’s chat, else its closed one’s, else in a section of its own', () => {
  const r = needsSections(
    base({
      roomIds: ['r1', 'r2'],
      jobsByRoom: {
        r1: [job('j1', 'r1', 'closed', null, { run: 'a' })],
        r2: [job('j2', 'r2', 'working', null, { run: 'a' })],
      },
      runs: [asking('a'), asking('b')],
    }),
  )
  expect(r.sections.map((s) => [s.roomId, s.run?.id ?? null, s.keys])).toEqual([
    ['r2', null, ['workflow:a:0']],
    [NO_CHAT, 'b', ['workflow:b:0']],
  ])
})

test('a report-back and run cards count on their job’s chat', () => {
  const r = needsSections(
    base({
      roomIds: ['r1'],
      jobsByRoom: {
        r1: [
          job('j1', 'r1', 'waiting_on_you', 'needs_ok', { run: 'a' }),
          job('j2', 'r1', 'open', null, { run: 'b' }),
        ],
      },
      runs: [asking('a', 2), asking('b', 2)],
    }),
  )
  expect(r.sections).toHaveLength(1)
  expect(r.sections[0]!.keys).toHaveLength(5)
  expect(r.total).toBe(5)
})

test('a task only its approval holds up is one card; a task Hermes blocked stays its own', () => {
  const naming = (id: string, taskId: string) => ({
    ...approval(id, []),
    refs: [{ kind: 'task' as const, taskId }],
  })
  const r = needsSections(
    base({
      approvals: [naming('a1', 'held'), naming('a2', 'stuck')],
      tasks: [task('held', null, true, 'running'), task('stuck', null)],
    }),
  )
  expect(r.sections.flatMap((s) => s.keys)).toEqual(['approval:a1', 'approval:a2', 'task:stuck'])
})

test('with no team room, an item that names no chat still shows', () => {
  const r = needsSections(
    base({ teamId: null, approvals: [approval('a1', [])], tasks: [task('t1', null)] }),
  )
  expect(r.sections.map((s) => [s.roomId, s.keys])).toEqual([[NO_CHAT, ['approval:a1', 'task:t1']]])
})

test('an exchange counts while its job is open and marked as waiting, whatever its state', () => {
  const paused = { needsYou: true }
  const jobsByRoom = {
    r1: [
      job('j1', 'r1', 'working', null, paused),
      job('j2', 'r1', 'open', null, paused),
      job('j3', 'r1', 'closed', null, paused),
      job('j4', 'r1', 'waiting_on_you'),
    ],
  }
  const exchanges = ['j1', 'j2', 'j3', 'j4'].map((id) => exchange(id, 'r1'))
  const r = needsSections(base({ roomIds: ['r1'], jobsByRoom, exchanges }))
  expect(r.sections.map((s) => [s.roomId, s.keys])).toEqual([
    ['r1', ['exchange:x-j1', 'exchange:x-j2']],
  ])
})

test('the default room comes first, then the chats in order, then unlisted rooms', () => {
  const r = needsSections(
    base({
      roomIds: ['r2', 'r1'],
      approvals: [approval('a1', ['r1']), approval('a2', ['r3']), approval('a3', ['r2'])],
      questions: [question('q1', null)],
    }),
  )
  expect(r.sections.map((s) => s.roomId)).toEqual(['team', 'r2', 'r1', 'r3'])
})

test('homeRoom picks the first named room the list shows, else the first named, else the team room', () => {
  expect(homeRoom(['r9', 'r2', 'r1'], ['r1', 'r2'], 'team')).toBe('r2')
  expect(homeRoom(['r9', 'r8'], ['r1'], 'team')).toBe('r9')
  expect(homeRoom([], ['r1'], 'team')).toBe('team')
})

test('every item the server says waits shows exactly once and is counted once', () => {
  fc.assert(
    fc.property(inputArb, (input) => {
      const { sections, asks, total } = needsSections(input)
      const keys = sections.flatMap((s) => s.keys)
      expect([...keys].sort()).toEqual(expectedKeys(input))
      expect(shownOnce(keys)).toBe(true)
      // What waits in Code is counted and shown once each, and nothing that is closed (RT.U4-8).
      expect(asks).toEqual(input.asks.filter(({ state }) => state === 'open'))
      expect(total).toBe(keys.length + asks.length + (input.fenced ? 1 : 0))
      expect(shownOnce(sections.map((s) => s.id))).toBe(true)
      for (const s of sections) {
        // What the section hands the cards is what it counted.
        expect(s.keys.length).toBeGreaterThan(0)
        for (const a of s.approvals) expect(s.keys).toContain(`approval:${a.id}`)
        for (const q of s.questions) expect(s.keys).toContain(`question:${q.id}`)
        for (const key of s.keys.filter((k) => k.startsWith('exchange:')))
          expect(s.exchangeJobs.map((j) => `exchange:x-${j.id}`)).toContain(key)
        for (const key of s.keys.filter((k) => k.startsWith('report-back:')))
          expect(s.jobs.map((j) => `report-back:${j.id}`)).toContain(key)
        for (const key of s.keys.filter((k) => k.startsWith('workflow:')))
          expect(s.runJobs.map((j) => j.recipe!.ref)).toContain(key.split(':')[1])
        expect(s.tasks.map((t) => `task:${t.id}`)).toEqual(
          s.keys.filter((k) => k.startsWith('task:')),
        )
      }
      const drawn = sections.flatMap((s) => s.runJobs.map((j) => j.recipe!.ref))
      expect(shownOnce(drawn)).toBe(true)
    }),
    { numRuns: 200 },
  )
})

test('homeRoom always returns one room, and a listed named room when there is one', () => {
  fc.assert(
    fc.property(namedRooms, fc.subarray(['r1', 'r2', 'r3']), (named, roomIds) => {
      const home = homeRoom(named, roomIds, 'team')
      expect((named as readonly string[]).includes(home) || home === 'team').toBe(true)
      if (named.some((id) => roomIds.includes(id))) expect(roomIds).toContain(home)
    }),
    { numRuns: 60 },
  )
})
