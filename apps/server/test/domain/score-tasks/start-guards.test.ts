import { beforeEach, expect, test } from 'vitest'
import type { TaskWhen } from '@score/contract'
import type { ScoreDb } from '../../../src/db/index.ts'
import { migrate } from '../../../src/db/index.ts'
import { needTask } from '../../../src/domain/score-tasks/rows.ts'
import { comeDue, dueTasks, startNow } from '../../../src/domain/score-tasks/start.ts'
import type { TaskMove } from '../../../src/domain/score-tasks/states.ts'
import {
  moveTask,
  patchTask,
  unwantTask,
  type MoveFacts,
} from '../../../src/domain/score-tasks/store.ts'
import { openingOf } from '../../../src/domain/score-tasks/waiting.ts'
import { migrationDir, open } from '../../db-helpers.ts'
import { at, make, statusOf } from './helpers.ts'

// Decision 229: each small rule of when a task starts, by itself. Every one was seen failing with its guard taken out.

let db: ScoreDb
beforeEach(() => {
  db = open()
  migrate(db, migrationDir)
})
const HOUR = 3600
const you = { author: 'you' }
const move = (id: string, to: TaskMove, seconds = 1, facts: MoveFacts = {}) =>
  db.tx((sqlite) => moveTask(sqlite, id, to, at(seconds), facts))
const change = (id: string, when: TaskWhen, seconds = 1) =>
  db.tx((sqlite) => patchTask(sqlite, id, { when }, at(seconds)).task)
const now = (id: string, seconds = 1) => db.tx((sqlite) => startNow(sqlite, id, at(seconds)).task)
const tick = (seconds: number) =>
  db.tx((sqlite) => dueTasks(sqlite, at(seconds)).flatMap((id) => comeDue(sqlite, id, at(seconds))))
const row = (id: string) => needTask(db.sqlite, id)
const status = (id: string) => statusOf(db.sqlite, id)
const run = (id: string) => {
  move(id, 'start')
  move(id, 'begin', 2, { work: { jobId: 'job', messageId: 'message' } })
}
const fail = (id: string) => {
  run(id)
  move(id, 'fail', 3, { text: 'It broke.', author: 'builder' })
}

test('what came from outside stays so when its time comes', () => {
  const { id } = make(db, { wanted: true, began: 'outside', when: { at: at(60) } })
  tick(60)
  expect([status(id), row(id).began]).toEqual(['ready', 'outside'])
})

test('another choice, and Start now on one that is ready, make it the person’s', () => {
  const timed = () => {
    const { id } = make(db, { wanted: true, when: { at: at(60) } })
    tick(60)
    expect(row(id)).toMatchObject({ status: 'ready', began: 'schedule', due_at: at(60) })
    return id
  }
  const [chosen, pressed] = [timed(), timed()]
  change(chosen, { kind: 'now' }, 61)
  now(pressed, 61)
  for (const id of [chosen, pressed])
    expect(row(id)).toMatchObject({ status: 'ready', began: null, due_at: null })
})

test('late is only what nothing else holds and somebody started', () => {
  const before = make(db)
  const { id } = make(db, { wanted: true, when: { at: at(60), after: [before.id] } })
  const idle = make(db, { when: { at: at(60) }, createdBy: 'lead', origin: 'agent' })
  tick(40 * HOUR)
  expect([status(id), status(idle.id)]).toEqual(['todo', 'todo'])
  // It waited for the other task, so it is due when that is done.
  move(before.id, 'complete', 50 * HOUR)
  expect(row(id)).toMatchObject({ status: 'ready', due_at: at(50 * HOUR), late_at: null })
})

test('a paused task stays paused with another choice, and goes at Resume', () => {
  const { id } = make(db, { wanted: true })
  move(id, 'park')
  change(id, { kind: 'now' })
  expect(status(id)).toBe('scheduled')
  move(id, 'unpark', 2)
  expect(status(id)).toBe('ready')
})

test('Reopen and Skip drop the time: nobody wants it any more', () => {
  const [reopened, skipped] = [1, 2].map(() => make(db, { wanted: true, when: { at: at(60) } }).id)
  move(reopened!, 'block', 1, you)
  expect(row(reopened!).start_at).toBe(at(60))
  move(reopened!, 'reopen', 2, you)
  db.tx((sqlite) => unwantTask(sqlite, skipped!, at(2)))
  for (const id of [reopened!, skipped!])
    expect(row(id)).toMatchObject({ status: 'todo', wanted: false, start_at: null })
})

test('a task that ended stays one of those before it when it is archived, and is told as not done', () => {
  const before = make(db, { title: 'Look it up' })
  const { id } = make(db, { wanted: true, when: { after: [before.id], rule: 'ended' } })
  fail(before.id)
  move(before.id, 'archive', 4)
  expect(now(id, 5).dependsOn).toEqual([before.id])
  const opening = openingOf(db.sqlite, row(id), false)
  expect(opening).toContain('> (It ended without being done.)\n> It broke.')
  const good = make(db)
  const next = make(db, { wanted: true, dependsOn: [good.id] })
  move(good.id, 'complete', 6, { text: 'All there.' })
  expect(openingOf(db.sqlite, row(next.id), false)).not.toContain('without being done')
})

test('Start now remembers a task that failed, for one that takes any end', () => {
  const [failed, open] = [make(db), make(db)]
  const { id } = make(db, { wanted: true, when: { after: [failed.id, open.id], rule: 'ended' } })
  fail(failed.id)
  expect(now(id, 5)).toMatchObject({ hermesStatus: 'ready', dependsOn: [failed.id] })
  expect(openingOf(db.sqlite, row(id), false)).toContain('It broke.')
})

test('only the tasks that are chosen count for the most, not the finished ones it knows', () => {
  const many = Array.from({ length: 20 }, () => make(db).id)
  const { id } = make(db, { wanted: true, dependsOn: many })
  for (const one of many) move(one, 'complete')
  const more = Array.from({ length: 20 }, () => make(db).id)
  expect(change(id, { kind: 'wait', after: more }).start!.after).toHaveLength(20)
  const over = [...more, make(db).id]
  expect(() => change(id, { kind: 'wait', after: over })).toThrow('at most 20')
})

test('no task waits for an archived one that will never be done', () => {
  const before = make(db)
  const { id } = make(db, { wanted: true, when: { at: at(60), after: [before.id], rule: 'ended' } })
  fail(before.id)
  move(before.id, 'archive', 4)
  const after = [before.id]
  expect(() => change(id, { kind: 'wait', at: at(60), after, rule: 'done' })).toThrow('T-1 is archived.') // prettier-ignore
  // It has ended, which is all that this rule asks.
  expect(change(id, { kind: 'wait', at: at(70), after, rule: 'ended' }).start!.at).toBe(at(70))
})

test('a link, an end, or a pause of the other task is no change of this one', () => {
  const [before, other] = [make(db), make(db)]
  const { id } = make(db, { dependsOn: [before.id, other.id] })
  const was = [row(id), row(before.id)]
  const next = make(db, { dependsOn: [id, before.id] })
  move(other.id, 'complete')
  db.tx((sqlite) => patchTask(sqlite, next.id, { dependsOn: [] }, at(2)))
  expect([row(id), row(before.id)]).toEqual(was)
})
