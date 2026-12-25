import { expect, test } from 'vitest'
import {
  CreateRepeatingJobSchema,
  JobSourceSchema,
  RepeatingJobSchema,
  RoutineSummarySchema,
  SCORE_SCHEDULE_HELP,
  ScoreScheduleSchema,
  TaskCreateRequestSchema,
  TaskDetailSchema,
  TaskPatchRequestSchema,
  TaskSummarySchema,
} from '../src/index.ts'
import * as f from './fixtures.ts'

// RT.R5-1: tasks and repeating jobs Score keeps, beside those of Hermes.

const at = '2026-12-22T09:00:00.000Z'
const source = {
  app: 'Score',
  ref: 'T-12',
  title: null,
  link: null,
  triggerId: 'st_1',
  missing: [],
}
const jobNow = {
  ...f.routine,
  agentId: 'builder',
  nextRunAt: null,
  provider: null,
  deliverTo: null,
}
const added = {
  by: 'score',
  lastFire: { at, outcome: 'started', reason: null, jobId: 'job' },
  pausedReason: null,
  timezone: 'UTC',
  spendCapUsd: null,
}

test('a tab built before RT.R5 reads the new answers: it drops the new fields and refuses nothing', () => {
  const before = { by: true, lastFire: true, pausedReason: true, timezone: true, spendCapUsd: true }
  expect(RepeatingJobSchema.omit(before as never).parse({ ...jobNow, ...added })).toEqual(jobNow)
  expect(RoutineSummarySchema.omit(before as never).parse({ ...f.routine, ...added })).toEqual(
    f.routine,
  )
  const task = { ...f.task, id: 'st_1', hermesStatus: 'review' }
  expect(TaskSummarySchema.omit({ by: true }).parse({ ...task, by: 'score' })).toEqual(task)
  const old = JobSourceSchema.omit({ kind: true })
  expect(old.parse({ ...source, kind: 'task' })).toEqual(source)
})

test('answers and stored rows from before RT.R5 are still read, and nothing is added to them', () => {
  expect(RepeatingJobSchema.parse(jobNow)).toEqual(jobNow)
  expect(TaskSummarySchema.parse(f.task)).toEqual(f.task)
  expect(TaskDetailSchema.parse(f.detail)).toEqual(f.detail)
  expect(JobSourceSchema.parse(source)).toEqual(source)
})

test('who began a task when no person did: a schedule or something outside, and nothing else', () => {
  for (const began of ['schedule', 'outside'])
    expect(TaskSummarySchema.parse({ ...f.task, began })).toEqual({ ...f.task, began })
  for (const began of ['person', '', null])
    expect(TaskSummarySchema.safeParse({ ...f.task, began }).success).toBe(false)
})

test('another form of schedule is refused with a sentence that shows the three', () => {
  for (const text of ['', '30m', 'every monday 9am', '61 8 * * *', '0 8 * *', 'a'.repeat(101)]) {
    const read = ScoreScheduleSchema.safeParse(text)
    expect(read.error?.issues[0]?.message, text).toBe(SCORE_SCHEDULE_HELP)
  }
  const shown = [...SCORE_SCHEDULE_HELP.matchAll(/“([^”]+)”/g)].map((match) => match[1])
  expect(shown).toHaveLength(3)
  for (const example of shown) expect(ScoreScheduleSchema.parse(example)).toBe(example)
})

test('a task waits for at most 20 others, each named once', () => {
  const ids = Array.from({ length: 21 }, (_, n) => `st_${n}`)
  const takes = (dependsOn: string[]) =>
    TaskCreateRequestSchema.safeParse({ title: 'Write', dependsOn }).success
  expect(takes([])).toBe(true)
  expect(takes(ids.slice(1))).toBe(true)
  expect(takes(ids)).toBe(false)
  expect(takes(['st_1', 'st_1'])).toBe(false)
})

test('a title of a repeating job holds no NUL, at which the database would stop counting', () => {
  const create = (title: string) =>
    CreateRepeatingJobSchema.safeParse({ title, schedule: 'every 2h', prompt: 'Sum up.' }).success
  expect(create('Morning')).toBe(true)
  expect(create('\0Morning')).toBe(false)
})

test('when a task starts is said once, and an edit needs more than what the person had read', () => {
  const create = (over: object) =>
    TaskCreateRequestSchema.safeParse({ title: 'Write', ...over }).success
  const when = { kind: 'wait', at }
  expect(create({ when })).toBe(true)
  expect(create({ when, start: 'now' })).toBe(false)
  expect(create({ when, dependsOn: [] })).toBe(false)
  expect(create({ when: { ...when, kind: 'now' } })).toBe(false)
  expect(create({ when: { kind: 'wait', after: [] } })).toBe(false)
  const ids = Array.from({ length: 21 }, (_, n) => `st_${n}`)
  expect(create({ when: { kind: 'wait', after: ids.slice(1) } })).toBe(true)
  expect(create({ when: { kind: 'wait', after: ids } })).toBe(false)
  expect(create({ when: { kind: 'wait', after: ['st_1', 'st_1'] } })).toBe(false)
  const patch = (change: object) => TaskPatchRequestSchema.safeParse(change).success
  expect(patch({ seen: at })).toBe(false)
  expect(patch({ seen: at, when })).toBe(true)
})
