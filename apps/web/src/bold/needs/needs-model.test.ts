import fc from 'fast-check'
import { expect, test } from 'vitest'
import type { AgentQuestion, Approval, Exchange, Job, TaskSummary } from '@score/contract'
import { approvalNeedsYou, needsYou } from '../room/room-model.ts'
import { blockedTask } from '../room/task-queries.ts'
import { questionNeedsYou } from '../../data/question-queries.ts'
import { homeRoom, needsSections, type NeedsInput } from './needs-model.ts'

// Fixtures carry only the fields the rules read; the cast keeps each one short, as room-model.fixed-bugs-4 does.
const approval = (id: string, rooms: string[], open = true): Approval =>
  ({
    id,
    phase: open ? 'human_pending' : 'resolved',
    delivery: 'intent',
    decision: null,
    status: open ? 'pending' : 'decided',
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

const task = (id: string, roomId: string | null, blocked = true): TaskSummary =>
  ({ id, roomId, column: blocked ? 'needs_you' : 'working', badge: null }) as unknown as TaskSummary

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
): Job =>
  ({ id, roomId, state, reportBack: reportBack ? { state: reportBack } : null }) as unknown as Job

const base = (over: Partial<NeedsInput> = {}): NeedsInput => ({
  teamId: 'team',
  roomIds: [],
  approvals: [],
  questions: [],
  tasks: [],
  jobsByRoom: {},
  exchanges: [],
  runNeedsOf: () => 0,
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

const inputArb: fc.Arbitrary<NeedsInput> = fc
  .record({
    roomIds: fc.subarray(['r1', 'r2', 'r3'], { minLength: 0 }),
    approvals: fc
      .array(fc.tuple(namedRooms, fc.boolean()), { maxLength: 6 })
      .map((list) => list.map(([rooms, open], i) => approval(`a${i}`, rooms, open))),
    questions: fc
      .array(fc.tuple(fc.option(roomPick, { nil: null }), fc.boolean()), { maxLength: 5 })
      .map((list) => list.map(([roomId, pending], i) => question(`q${i}`, roomId, pending))),
    tasks: fc
      .array(fc.tuple(fc.option(roomPick, { nil: null }), fc.boolean()), { maxLength: 5 })
      .map((list) => list.map(([roomId, blocked], i) => task(`t${i}`, roomId, blocked))),
    jobs: fc
      .array(fc.tuple(roomPick, jobState, reportState), { maxLength: 6 })
      .map((list) => list.map(([roomId, state, rb], i) => job(`j${i}`, roomId, state, rb))),
    exchanges: fc
      .array(fc.tuple(fc.integer({ min: 0, max: 5 }), roomPick, fc.boolean()), { maxLength: 5 })
      .map((list) => list.map(([n, roomId, waiting]) => exchange(`j${n}`, roomId, waiting))),
    fenced: fc.boolean(),
  })
  .map(({ jobs, ...rest }) => ({
    ...rest,
    teamId: 'team',
    jobsByRoom: groupJobs(jobs),
    runNeedsOf: () => 2,
  }))

const shownOnce = <T extends object>(items: readonly T[]) => new Set(items).size === items.length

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
  expect(r.sections.map((s) => [s.roomId, s.total])).toEqual([
    ['team', 1],
    ['r1', 1],
    ['r2', 1],
  ])
  expect(r.total).toBe(3)
})

test('nothing waiting gives no sections, and the fence alone adds one', () => {
  expect(needsSections(base({ roomIds: ['r1'] }))).toEqual({ sections: [], total: 0 })
  expect(needsSections(base({ roomIds: ['r1'], fenced: true })).total).toBe(1)
})

test('a closed job adds nothing, not even its run needs', () => {
  const r = needsSections(
    base({
      roomIds: ['r1'],
      jobsByRoom: { r1: [job('j1', 'r1', 'closed', 'needs_ok')] },
      runNeedsOf: () => 5,
    }),
  )
  expect(r).toEqual({ sections: [], total: 0 })
})

test('a report-back and run needs count on their job’s chat', () => {
  const r = needsSections(
    base({
      roomIds: ['r1'],
      jobsByRoom: { r1: [job('j1', 'r1', 'waiting_on_you', 'needs_ok'), job('j2', 'r1', 'open')] },
      runNeedsOf: () => 2,
    }),
  )
  expect(r.sections).toHaveLength(1)
  expect(r.sections[0]).toMatchObject({ roomId: 'r1', reportBacks: 1, runNeeds: 4, total: 5 })
})

test('an exchange counts only while its job is working or waiting on you', () => {
  const jobsByRoom = { r1: [job('j1', 'r1', 'working'), job('j2', 'r1', 'done')] }
  const r = needsSections(
    base({
      roomIds: ['r1'],
      jobsByRoom,
      exchanges: [exchange('j1', 'r1'), exchange('j2', 'r1')],
    }),
  )
  expect(r.sections.map((s) => [s.roomId, s.exchanges])).toEqual([['r1', 1]])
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

test('every waiting approval, question, blocked task and exchange is in exactly one section', () => {
  fc.assert(
    fc.property(inputArb, (input) => {
      const { sections } = needsSections(input)
      const approvals = sections.flatMap((s) => s.approvals)
      const questions = sections.flatMap((s) => s.questions)
      expect(shownOnce(approvals)).toBe(true)
      expect(shownOnce(questions)).toBe(true)
      expect(approvals.length).toBe(input.approvals.filter(approvalNeedsYou).length)
      expect(questions.length).toBe(input.questions.filter(questionNeedsYou).length)
      expect(sections.reduce((n, s) => n + s.tasks, 0)).toBe(input.tasks.filter(blockedTask).length)
      const exchanges = input.exchanges.filter(
        (e) =>
          needsYou(e) &&
          (input.jobsByRoom[e.roomId] ?? []).some(
            (j) => j.id === e.jobId && (j.state === 'working' || j.state === 'waiting_on_you'),
          ),
      )
      expect(sections.reduce((n, s) => n + s.exchanges, 0)).toBe(exchanges.length)
    }),
    { numRuns: 60 },
  )
})

test('the total is the sum of every section plus the fence, and each section sums its counts', () => {
  fc.assert(
    fc.property(inputArb, (input) => {
      const { sections, total } = needsSections(input)
      for (const s of sections) {
        expect(s.total).toBeGreaterThan(0)
        expect(s.total).toBe(
          s.approvals.length +
            s.questions.length +
            s.exchanges +
            s.reportBacks +
            s.runNeeds +
            s.tasks,
        )
      }
      expect(total).toBe(sections.reduce((n, s) => n + s.total, 0) + (input.fenced ? 1 : 0))
    }),
    { numRuns: 60 },
  )
})

test('run needs add up over every open job, and closed jobs add nothing', () => {
  fc.assert(
    fc.property(inputArb, (input) => {
      const { sections } = needsSections(input)
      const open = Object.values(input.jobsByRoom)
        .flat()
        .filter((j) => j.state !== 'closed')
      expect(sections.reduce((n, s) => n + s.runNeeds, 0)).toBe(2 * open.length)
    }),
    { numRuns: 60 },
  )
  fc.assert(
    fc.property(fc.array(roomPick, { maxLength: 6 }), fc.boolean(), (rooms, fenced) => {
      const closed = rooms.map((roomId, i) => job(`j${i}`, roomId, 'closed', 'needs_ok'))
      const r = needsSections(base({ jobsByRoom: groupJobs(closed), runNeedsOf: () => 2, fenced }))
      expect(r).toEqual({ sections: [], total: fenced ? 1 : 0 })
    }),
    { numRuns: 60 },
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
