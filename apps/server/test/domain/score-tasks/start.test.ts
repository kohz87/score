import { beforeEach, expect, test } from 'vitest'
import type { TaskWhen } from '@score/contract'
import type { ScoreDb } from '../../../src/db/index.ts'
import { migrate } from '../../../src/db/index.ts'
import { taskAction } from '../../../src/domain/score-tasks/actions.ts'
import { getTask, isOpen, nextReady } from '../../../src/domain/score-tasks/rows.ts'
import { comeDue, dueTasks, startNow, timeWords } from '../../../src/domain/score-tasks/start.ts'
import type { TaskMove } from '../../../src/domain/score-tasks/states.ts'
import { moveTask, patchTask, type MoveFacts } from '../../../src/domain/score-tasks/store.ts'
import { readProjectedTask } from '../../../src/domain/tasks.ts'
import { migrationDir, open } from '../../db-helpers.ts'
import { at, make, statusOf } from './helpers.ts'

// Decision 229: a task starts not before a time, after other tasks, or both.

let db: ScoreDb
beforeEach(() => {
  db = open()
  migrate(db, migrationDir)
})
const HOUR = 3600
const wait = (when: Omit<Extract<TaskWhen, { kind: 'wait' }>, 'kind'>): TaskWhen => ({
  kind: 'wait',
  ...when,
})
const move = (id: string, to: TaskMove, seconds = 1, facts: MoveFacts = {}) =>
  db.tx((sqlite) => moveTask(sqlite, id, to, at(seconds), facts))
const change = (id: string, when: TaskWhen, seconds = 1) =>
  db.tx((sqlite) => patchTask(sqlite, id, { when }, at(seconds)).task)
/** What the runner does at a tick. */
const tick = (seconds: number) =>
  db.tx((sqlite) => dueTasks(sqlite, at(seconds)).flatMap((id) => comeDue(sqlite, id, at(seconds))))
const task = (id: string) => readProjectedTask(db.sqlite, id)!
const status = (id: string) => statusOf(db.sqlite, id)
const began = (id: string) =>
  db.sqlite.prepare('SELECT began FROM score_tasks WHERE id = ?').get(id)?.['began']
const run = (id: string) => {
  move(id, 'start')
  move(id, 'begin', 2, { work: { jobId: 'job', messageId: 'message' } })
}

test('a time and other tasks: it goes when both are there, in either order, and never before', () => {
  for (const timeFirst of [true, false]) {
    const before = make(db)
    const { id } = make(db, {
      wanted: true,
      when: { at: at(60), timezone: 'Europe/Berlin', after: [before.id] },
    })
    expect(task(id).start).toEqual({
      ...{ wanted: true, at: at(60), timezone: 'Europe/Berlin', by: 'you', rule: 'done' },
      ...{ after: [{ id: before.id, key: before.key, state: 'idle' }], late: null },
    })
    const steps = [() => void tick(60), () => void move(before.id, 'complete', 60)]
    tick(59)
    ;(timeFirst ? steps : steps.toReversed()).forEach((step, i) => {
      expect(status(id)).toBe('todo')
      step()
      if (i === 0) expect(isOpen(db.sqlite, id)).toBe(true)
    })
    expect(status(id)).toBe('ready')
    // Nobody is taken to be watching when it runs, whoever chose the time.
    expect(began(id)).toBe('schedule')
  }
})

test('“ended” takes any end, but no question and no “couldn’t” until the person leaves it; “done” only a good one', () => {
  const ends: [string, (id: string) => void, { done: string; ended: string }][] = [
    ['failed', (id) => (run(id), move(id, 'fail', 3, { text: 'It broke.', author: 'builder', need: 'failed' })), { done: 'todo', ended: 'ready' }], // prettier-ignore
    ['asks', (id) => (run(id), move(id, 'fail', 3, { text: 'Which?', author: 'builder', need: 'question' })), { done: 'todo', ended: 'todo' }], // prettier-ignore
    ['couldn’t', (id) => (run(id), move(id, 'fail', 3, { text: 'No.', author: 'builder', need: 'couldnt' })), { done: 'todo', ended: 'todo' }], // prettier-ignore
    ['asks, then left', (id) => (run(id), move(id, 'fail', 3, { author: 'builder', need: 'question' }), move(id, 'leave', 4)), { done: 'todo', ended: 'ready' }], // prettier-ignore
    ['couldn’t, then left', (id) => (run(id), move(id, 'fail', 3, { author: 'builder', need: 'couldnt' }), move(id, 'leave', 4)), { done: 'todo', ended: 'ready' }], // prettier-ignore
    ['handed in', (id) => (run(id), move(id, 'finish', 3)), { done: 'todo', ended: 'ready' }],
    ['done', (id) => move(id, 'complete'), { done: 'ready', ended: 'ready' }],
    [
      'stopped',
      (id) => (run(id), move(id, 'stop', 3, { author: 'you' })),
      { done: 'todo', ended: 'ready' },
    ],
    ['couldn’t start', (id) => (move(id, 'start'), move(id, 'block', 3, { text: 'No key.' })), { done: 'todo', ended: 'todo' }], // prettier-ignore
  ]
  for (const [what, end, leads] of ends)
    for (const rule of ['done', 'ended'] as const) {
      const before = make(db)
      const { id } = make(db, { wanted: true, when: { after: [before.id], rule } })
      end(before.id)
      expect(status(id), `${what}, ${rule}`).toBe(leads[rule])
      // Put away afterwards it still has ended.
      if (leads.ended === 'ready') {
        move(before.id, 'archive', 4)
        expect(status(id), `${what}, ${rule}, archived`).toBe(rule === 'ended' || what === 'done' ? 'ready' : 'blocked') // prettier-ignore
      }
    }
})

test('one that waits always says how the other stands, also while nothing of its own changes', () => {
  const before = make(db)
  const { id } = make(db, { wanted: true, dependsOn: [before.id] })
  const state = () => task(id).start!.after[0]?.state
  expect(state()).toBe('idle')
  move(before.id, 'start')
  expect(state()).toBe('open')
  move(before.id, 'begin', 2, { work: { jobId: 'job', messageId: 'message' } })
  expect(state()).toBe('open')
  move(before.id, 'fail', 3, { text: 'It broke.', author: 'builder' })
  expect(state()).toBe('stuck')
  move(before.id, 'unblock', 4)
  expect(state()).toBe('open')
  move(before.id, 'request_review', 5)
  expect(state()).toBe('look')
  move(before.id, 'archive', 6)
  // It never waits for what will not come, and starts nothing by accident.
  expect(task(id)).toMatchObject({
    ...{ hermesStatus: 'blocked', column: 'needs_you' },
    note: `${before.key} was archived. Start this one without it, or choose when it starts.`,
  })
})

test('news of the task it waits for is no change of its own: only its picture is drawn anew', () => {
  const before = make(db)
  const { id } = make(db, { wanted: true, dependsOn: [before.id] })
  const row = () => db.sqlite.prepare('SELECT * FROM score_tasks WHERE id = ?').get(id)
  const was = row()
  move(before.id, 'start')
  expect(task(id).start!.after[0]!.state).toBe('open')
  move(before.id, 'block', 2)
  expect(task(id).start!.after[0]!.state).toBe('stuck')
  expect(row()).toEqual(was)
})

test('a time that passed while Score was off: within 12 hours it goes, later the person is asked', () => {
  const zone = 'Asia/Singapore'
  const made = (seconds: number) =>
    make(db, { wanted: true, when: { at: at(seconds), timezone: zone } }).id
  const [late, early] = [made(60), made(61)]
  tick(60 + 12 * HOUR + 1)
  expect(status(early)).toBe('ready')
  expect(task(late)).toMatchObject({
    ...{ hermesStatus: 'blocked', column: 'needs_you' },
    note: 'It was due Wed 23 Dec, 16:01 (Asia/Singapore). Score couldn’t start it then. Start now?',
    start: { at: null, late: at(60), timezone: zone },
  })
  tick(99 * HOUR)
  expect(status(late)).toBe('blocked')
  move(late, 'unblock', 99 * HOUR, { author: 'you' })
  expect([status(late), task(late).start!.late, began(late)]).toEqual(['ready', null, null])
})

test('the database itself takes no task that is ready, runs or is over with a time to come', () => {
  const { id } = make(db, { wanted: true, when: { at: at(60) } })
  const put = db.sqlite.prepare('UPDATE score_tasks SET status = ? WHERE id = ?')
  for (const status of ['ready', 'running', 'review', 'done', 'archived'])
    expect(() => put.run(status, id), status).toThrow('CHECK constraint failed')
  for (const status of ['scheduled', 'blocked', 'todo']) put.run(status, id)
})

test('a time that was put off between the look and the start doesn’t come yet', () => {
  const { id } = make(db, { wanted: true, when: { at: at(60) } })
  expect(db.tx((sqlite) => comeDue(sqlite, id, at(59)))).toEqual([])
  expect([status(id), task(id).start!.at]).toEqual(['todo', at(60)])
})

test('the time of a paused, a blocked or an unwanted task passes, and it starts nothing', () => {
  const when = { at: at(60) }
  const [paused, blocked, idle] = [
    make(db, { wanted: true, when }).id,
    make(db, { wanted: true, when }).id,
    make(db, { when, createdBy: 'lead', origin: 'agent' }).id,
  ]
  move(paused, 'park')
  move(blocked, 'block', 1, { text: 'Not yet.', author: 'you' })
  expect(task(idle).start).toMatchObject({ wanted: false, at: at(60), by: 'lead' })
  tick(90)
  expect([paused, blocked, idle].map(status)).toEqual(['scheduled', 'blocked', 'todo'])
  expect(nextReady(db.sqlite, [])).toEqual([])
  expect(task(idle).start!.at).toBeNull()
  move(paused, 'unpark', 91)
  expect(status(paused)).toBe('ready')
  // Started before its time it keeps the time: the person said yes to what they read.
  const agreed = make(db, { when: { at: at(200) }, origin: 'agent', createdBy: 'lead' }).id
  move(agreed, 'start', 100, { author: 'you' })
  expect([status(agreed), task(agreed).start!.at]).toEqual(['todo', at(200)])
})

test('Start now drops what it waits for, once; the others lose nothing', () => {
  const [done, open] = [make(db), make(db)]
  move(done.id, 'complete')
  const { id } = make(db, {
    wanted: true,
    when: { at: at(60), after: [done.id, open.id] },
  })
  const start = () => db.tx((sqlite) => startNow(sqlite, id, at(5)))
  expect(start().task).toMatchObject({ hermesStatus: 'ready', dependsOn: [done.id] })
  expect(start().task.activity.map(({ text }) => text)).toEqual([
    `Started without waiting for ${open.key}`,
    'Created',
  ])
  expect(began(id)).toBeNull()
  tick(99)
  move(id, 'begin', 100, { work: { jobId: 'job', messageId: 'message' } })
  expect(start).toThrow('This task is already being worked on.')
})

test('another choice takes the place of the one before, and only one that has not begun has one', () => {
  const [a, b] = [make(db), make(db)]
  const { id } = make(db, { wanted: true, dependsOn: [a.id] })
  expect(change(id, wait({ at: at(60), after: [b.id], rule: 'ended' }))).toMatchObject({
    dependsOn: [b.id],
    start: { at: at(60), rule: 'ended' },
  })
  expect(task(a.id).blocks).toEqual([])
  expect(change(id, { kind: 'myself' })).toMatchObject({
    dependsOn: [],
    hermesStatus: 'todo',
    start: { wanted: false, at: null, by: null, rule: 'done' },
  })
  tick(99 * HOUR)
  expect(status(id)).toBe('todo')
  expect(change(id, { kind: 'now' }).hermesStatus).toBe('ready')
  move(id, 'begin', 2, { work: { jobId: 'job', messageId: 'message' } })
  for (const when of [{ kind: 'now' }, { kind: 'myself' }, wait({ at: at(60) })] as TaskWhen[])
    expect(() => change(id, when)).toThrow('This task is already being worked on.')
})

test('what can’t be is refused in words, and nothing is written', () => {
  const { id } = make(db)
  const before = JSON.stringify(task(id))
  const nobody = make(db, { assignee: undefined }).id
  for (const [when, words] of [
    [wait({ at: at(1) }), 'That time has passed. Choose a later one.'],
    [wait({ at: at(3 * 365 * 24 * HOUR) }), 'too far ahead'],
    [wait({ at: at(60), timezone: 'Mars/Olympus' }), 'doesn’t know that time zone'],
    [wait({ after: [id] }), 'wait for each other'],
    [wait({ after: ['st_gone'] }), 'Couldn’t find a task'],
  ] as const)
    expect(() => change(id, when), words).toThrow(words)
  expect(() => change(nobody, wait({ at: at(60) }))).toThrow('Choose who does this task first.')
  expect(() => make(db, { assignee: undefined, when: { at: at(60) } })).toThrow('Choose who')
  expect(JSON.stringify(task(id))).toBe(before)
  // The database holds the first rule by itself.
  expect(
    () =>
    db.sqlite.prepare("UPDATE score_tasks SET start_at = ?, status = 'ready' WHERE id = ?").run(at(9), id), // prettier-ignore
  ).toThrow('CHECK')
})

test('an edit of what somebody changed since is refused, also when both were in one millisecond', () => {
  const made = make(db)
  const edit = (seen: string, title: string) =>
    db.tx((sqlite) => patchTask(sqlite, made.id, { title, seen }, at(0)).task)
  const first = edit(made.updatedAt, 'First')
  expect(() => edit(made.updatedAt, 'Second')).toThrow('changed since you read it')
  expect(task(made.id).title).toBe('First')
  expect(edit(first.updatedAt, 'Second').title).toBe('Second')
})

test('the same create sent again after its time has passed is still the same task', () => {
  const req = { wanted: true, key: 'k', when: { at: at(60) } }
  const { id } = make(db, req)
  expect(make(db, req, at(90)).id).toBe(id)
  expect(() => make(db, { ...req, when: { at: at(61) } }, at(90))).toThrow('already used')
})

test('the action of the menu is the same start', () => {
  const { id } = make(db, { wanted: true, when: { at: at(60) } })
  const act = (from: 'planned' | 'working') =>
    db.tx((sqlite) => taskAction(sqlite, { taskId: id, action: 'start_now', from }, at(1)))
  expect(() => act('working')).toThrow('changed in the meantime')
  expect(act('planned').answer.hermesStatus).toBe('ready')
  expect(getTask(db.sqlite, id, at(1))!.start!.at).toBeNull()
})

test('a time is written as the clock on the wall of its zone, also on the day the clocks change', () => {
  expect(timeWords('2027-03-28T00:59:00.000Z', 'Europe/Berlin')).toBe('Sun 28 Mar, 01:59 (Europe/Berlin)') // prettier-ignore
  expect(timeWords('2027-03-28T01:00:00.000Z', 'Europe/Berlin')).toBe('Sun 28 Mar, 03:00 (Europe/Berlin)') // prettier-ignore
})
